using System.Data;
using System.Security.Cryptography;
using System.Text.Json;
using Grpc.Core;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.EntityFrameworkCore.Storage;
using Npgsql;
using Planora.BuildingBlocks.Application.Messaging.Events;
using Planora.BuildingBlocks.Domain;
using Planora.BuildingBlocks.Infrastructure.Outbox;
using Planora.Messaging.Application.Features.Chats;

namespace Planora.Messaging.Infrastructure.Persistence.Repositories;

public sealed class DirectChatStore(
    MessagingDbContext db, IDirectChatAccess access, IDataProtectionProvider protection,
    TimeProvider clock, OutboxSignal? signal = null) : IDirectChatStore
{
    private readonly IDataProtector _cursor = protection.CreateProtector("Planora.Messaging.DirectChat.Page.v1");
    private readonly IDataProtector _context = protection.CreateProtector("Planora.Messaging.DirectChat.Context.v1");
    private sealed record Position(Guid Owner, DateTime Before, Guid Id, int Limit, DateTime IssuedAt);

    private static Result<ChatEnvelope> Ok(object? data) => Result<ChatEnvelope>.Success(new ChatEnvelope(data));
    private static Result<ChatEnvelope> Missing() =>
        Result<ChatEnvelope>.Failure(Error.NotFound("CHAT_NOT_FOUND", "This conversation or item is unavailable."));
    private static Result<ChatEnvelope> Conflict() =>
        Result<ChatEnvelope>.Failure(Error.Conflict("CHAT_CONFLICT", "Refresh this conversation and retry."));
    private static Result<ChatEnvelope> Unavailable() =>
        Result<ChatEnvelope>.Failure("CHAT_UNAVAILABLE", "Unable to verify or load this conversation.");

    private DateTime Now()
    {
        var ticks = clock.GetUtcNow().UtcTicks;
        return new DateTime(ticks - ticks % 10, DateTimeKind.Utc);
    }

    public async Task<Result<ChatEnvelope>> ExecuteAsync(Guid user, ChatRequest request, CancellationToken token)
    {
        try
        {
            var friends = await access.FriendshipsAsync(user, token);
            if (request.Operation == ChatOperation.List) return await List(user, friends, request, token);
            var friend = request.FriendId;
            if (user == friend || !friends.TryGetValue(friend, out var epoch)) return Missing();
            // Sequence numbers restart in each friendship. A stale tab must never apply an old
            // reply, deletion or read receipt to the same sequence in a new relationship.
            var binding = $"{user:D}:{friend:D}:{epoch:D}";
            if (request.Operation == ChatOperation.Context) return Ok(new ChatContext(_context.Protect(binding)));
            if (request.Context == null)
            {
                if (request.Operation != ChatOperation.History || request.AfterSeq.HasValue ||
                    request.BeforeSeq.HasValue || request.ThreadSeq.HasValue) return Conflict();
                request = request with { Context = _context.Protect(binding) };
            }
            else
            {
                if (request.Context.Length > 1024) return Conflict();
                try
                {
                    if (_context.Unprotect(request.Context) != binding) return Conflict();
                }
                catch (Exception e) when (e is CryptographicException or FormatException) { return Conflict(); }
            }
            if (request.Send?.TaskId is Guid task)
            {
                var targets = await access.CardsAsync(user, friend, epoch, [task], token);
                if (!targets.ContainsKey(task)) return Missing();
            }

            // Auth and Todo requests are never made while holding the conversation lock.
            var result = request.Operation == ChatOperation.History
                ? await History(user, friend, epoch, request, token)
                : await Write(user, friend, epoch, request, token);

            // A revocation racing the request may leave a committed entry in the old epoch,
            // but no later friendship can see it or attach its replies to the new conversation.
            var current = await access.FriendshipsAsync(user, token);
            return current.TryGetValue(friend, out var latest) && latest == epoch ? result : Missing();
        }
        catch (DbUpdateException e) when (e.InnerException is PostgresException
               { SqlState: PostgresErrorCodes.UniqueViolation or PostgresErrorCodes.ForeignKeyViolation })
        {
            return Conflict();
        }
        catch (Exception ex) when (ex is RpcException or HttpRequestException or NpgsqlException or
               TimeoutException or RetryLimitExceededException || ex.InnerException is NpgsqlException)
        {
            token.ThrowIfCancellationRequested();
            return Unavailable();
        }
    }

    private async Task<Result<ChatEnvelope>> List(Guid user, IReadOnlyDictionary<Guid, Guid> friends,
        ChatRequest request, CancellationToken token)
    {
        var now = Now();
        var query = db.Set<DirectChat>().AsNoTracking().Where(c => c.FirstId == user || c.SecondId == user);
        if (request.Cursor != null)
        {
            if (request.Cursor.Length > 1024) return Conflict();
            Position? pos;
            try
            {
                pos = JsonSerializer.Deserialize<Position>(_cursor.Unprotect(request.Cursor));
            }
            catch (Exception e) when (e is CryptographicException or JsonException or FormatException)
            {
                return Conflict();
            }
            if (pos == null || pos.Owner != user || pos.Limit != request.Limit ||
                pos.IssuedAt > now || now - pos.IssuedAt >= TimeSpan.FromMinutes(10)) return Conflict();
            query = query.Where(c => c.LastAtUtc < pos.Before ||
                c.LastAtUtc == pos.Before && c.Id.CompareTo(pos.Id) < 0);
        }

        if (friends.Count == 0) return Ok(new ChatIndex([], null));

        // Old epochs can remain after a friendship is re-established. Match each peer to its
        // own current epoch before paginating; a pair of independent IN filters is not equivalent.
        var grants = friends.Select(pair => $"{pair.Key}:{pair.Value}").ToArray();
        var rows = await query
            .Where(c => grants.Contains((c.FirstId == user ? c.SecondId : c.FirstId).ToString() + ":" + c.Epoch.ToString()))
            .OrderByDescending(c => c.LastAtUtc).ThenByDescending(c => c.Id)
            .Select(c => new
            {
                c.Id, c.Epoch, c.LastSeq, c.LastAtUtc, Friend = c.FirstId == user ? c.SecondId : c.FirstId,
                Unread = db.Set<DirectChatEntry>().LongCount(e => e.ChatId == c.Id && e.SenderId != user &&
                    !e.Deleted && e.Seq > (c.FirstId == user ? c.FirstReadSeq : c.SecondReadSeq))
            }).Take(request.Limit + 1).ToListAsync(token);
        if (rows.Count == 0) return Ok(new ChatIndex([], null));

        var latest = await access.FriendshipsAsync(user, token);
        if (rows.Any(r => !latest.TryGetValue(r.Friend, out var epoch) || epoch != r.Epoch)) return Conflict();
        var page = rows.Take(request.Limit).Select(r =>
            new ChatSummary(r.Friend, r.LastSeq, r.LastAtUtc, r.Unread)).ToArray();
        var next = rows.Count > page.Length
            ? _cursor.Protect(JsonSerializer.Serialize(new Position(user, page[^1].LastAtUtc,
                rows[page.Length - 1].Id, request.Limit, now)))
            : null;
        return Ok(new ChatIndex(page, next));
    }

    private IQueryable<DirectChat> Pair(Guid user, Guid friend, Guid epoch)
    {
        var (first, second) = user.CompareTo(friend) < 0 ? (user, friend) : (friend, user);
        return db.Set<DirectChat>().Where(c => c.FirstId == first && c.SecondId == second && c.Epoch == epoch);
    }

    private async Task<Result<ChatEnvelope>> History(Guid user, Guid friend, Guid epoch,
        ChatRequest request, CancellationToken token)
    {
        var chat = await Pair(user, friend, epoch).AsNoTracking().SingleOrDefaultAsync(token);
        if (chat == null) return request.ThreadSeq.HasValue ? Missing() : Ok(new ChatPage([], false, 0, 0, request.Context!));
        var entries = db.Set<DirectChatEntry>().AsNoTracking()
            .Where(m => m.ChatId == chat.Id && m.Seq <= chat.LastSeq);
        if (request.ThreadSeq is long thread)
        {
            var root = await entries.Where(m => m.Seq == thread).Select(m => (long?)m.RootSeq).SingleOrDefaultAsync(token);
            if (!root.HasValue) return Missing();
            entries = entries.Where(m => m.RootSeq == root.Value);
        }
        if (request.BeforeSeq is long before) entries = entries.Where(m => m.Seq < before);
        if (request.AfterSeq is long after) entries = entries.Where(m => m.Seq > after);
        var ascending = request.AfterSeq.HasValue;
        var ordered = ascending ? entries.OrderBy(m => m.Seq) : entries.OrderByDescending(m => m.Seq);
        var rows = await ordered.Take(request.Limit + 1).ToListAsync(token);
        var more = rows.Count > request.Limit;
        if (more) rows.RemoveAt(request.Limit);
        if (!ascending) rows.Reverse();

        var cards = new Dictionary<(Guid, Guid), string>();
        foreach (var group in rows.Where(m => !m.Deleted && m.TaskId.HasValue).GroupBy(m => m.SenderId))
        {
            var other = group.Key == user ? friend : user;
            var ids = group.Select(m => m.TaskId!.Value).Distinct().ToArray();
            var allowed = await access.CardsAsync(group.Key, other, epoch, ids, token);
            foreach (var (id, title) in allowed) cards[(group.Key, id)] = title;
        }

        var messages = rows.Select(m => new ChatItem(m.Id, m.Seq, m.SenderId,
            m.Deleted ? "" : m.Body, m.CreatedAtUtc, m.ReplyToSeq, m.RootSeq,
            m.TaskId.HasValue && !m.Deleted ? "task" : "text",
            !m.Deleted && m.TaskId is Guid id && cards.TryGetValue((m.SenderId, id), out var title)
                ? new ChatCard(id, title) : null, m.Deleted)).ToArray();
        return Ok(new ChatPage(messages, more, chat.LastSeq,
            user == chat.FirstId ? chat.FirstReadSeq : chat.SecondReadSeq, request.Context!));
    }

    private async Task<Result<ChatEnvelope>> Write(Guid user, Guid friend, Guid epoch,
        ChatRequest request, CancellationToken token)
    {
        if (db.ChangeTracker.HasChanges()) throw new InvalidOperationException("Chat writes require a clean unit of work.");
        var result = await db.Database.CreateExecutionStrategy().ExecuteAsync(async () =>
        {
            db.ChangeTracker.Clear();
            if (!db.Database.IsNpgsql()) return await WriteCore(user, friend, epoch, request, token);
            await using var tx = await db.Database.BeginTransactionAsync(IsolationLevel.ReadCommitted, token);
            var (first, second) = user.CompareTo(friend) < 0 ? (user, friend) : (friend, user);
            // Write/write contention is per pair. Shared participant locks allow concurrent
            // conversations but exclude account erasure, even before a first message exists.
            foreach (var member in new[] { first, second })
                await db.Database.ExecuteSqlInterpolatedAsync(
                    $"SELECT pg_advisory_xact_lock_shared(hashtextextended({member.ToString("D")}, 5610184))", token);
            var pair = $"{first}:{second}";
            await db.Database.ExecuteSqlInterpolatedAsync(
                $"SELECT pg_advisory_xact_lock(hashtextextended({pair}, 5610183))", token);
            var written = await WriteCore(user, friend, epoch, request, token);
            if (written.IsSuccess) await tx.CommitAsync(token);
            return written;
        });
        // SaveChanges runs *inside* the explicit pair transaction. Only wake the
        // processor once the rows are visible to its independent connection.
        if (result.IsSuccess && db.OutboxMessages.Local.Count != 0) signal?.Notify();
        return result;
    }

    private void InvalidateChat(IReadOnlyList<Guid> audience)
    {
        var sync = new RealtimeSyncIntegrationEvent(RealtimeSyncAction.ChatChanged,
            Guid.Empty, Guid.Empty, audienceUserIds: audience);
        db.OutboxMessages.Add(new OutboxMessage(typeof(RealtimeSyncIntegrationEvent).AssemblyQualifiedName!,
            JsonSerializer.Serialize(sync), Now()));
    }

    private async Task<Result<ChatEnvelope>> WriteCore(Guid user, Guid friend, Guid epoch,
        ChatRequest request, CancellationToken token)
    {
        if (await db.Set<ErasedChatParticipant>().AsNoTracking()
            .AnyAsync(m => m.UserId == user || m.UserId == friend, token)) return Missing();
        var chat = await Pair(user, friend, epoch).AsTracking().SingleOrDefaultAsync(token);
        var entries = db.Set<DirectChatEntry>();
        if (request.Operation == ChatOperation.Send)
        {
            var send = request.Send!;
            var previous = await entries.AsNoTracking().SingleOrDefaultAsync(
                m => m.SenderId == user && m.CommandId == send.CommandId, token);
            if (previous != null)
                return !previous.Deleted && previous.ChatId == chat?.Id && previous.Body == send.Body &&
                       previous.ReplyToSeq == send.ReplyToSeq && previous.TaskId == send.TaskId
                    ? Ok(new ChatSent(previous.Id, previous.Seq, true)) : Conflict();

            if (chat == null)
            {
                if (send.ReplyToSeq.HasValue) return Missing();
                var (first, second) = user.CompareTo(friend) < 0 ? (user, friend) : (friend, user);
                chat = new DirectChat { FirstId = first, SecondId = second, Epoch = epoch };
                db.Add(chat);
            }

            if (chat.LastSeq >= ChatRequestValidator.MaxSeq) return Conflict();
            var seq = chat.LastSeq + 1;
            var root = seq;
            if (send.ReplyToSeq is long parent)
            {
                var target = await entries.AsNoTracking().SingleOrDefaultAsync(
                    m => m.ChatId == chat.Id && m.Seq == parent && !m.Deleted, token);
                if (target == null) return Missing();
                root = target.RootSeq;
            }
            var now = Now();
            if (now < chat.LastAtUtc) now = chat.LastAtUtc;
            chat.LastSeq = seq;
            chat.LastAtUtc = now;
            var entry = new DirectChatEntry
            {
                SenderId = user, ChatId = chat.Id, CommandId = send.CommandId,
                Body = send.Body, TaskId = send.TaskId, CreatedAtUtc = now,
                Seq = seq, RootSeq = root, ReplyToSeq = send.ReplyToSeq
            };
            db.Add(entry);
            var notice = new NotificationEvent(friend, "New message", "You have a new message.", "MessageReceived");
            db.OutboxMessages.Add(new OutboxMessage(typeof(NotificationEvent).AssemblyQualifiedName!,
                JsonSerializer.Serialize(notice), now));
            // MessageReceived already wakes the recipient. Reconcile other devices of the sender too.
            InvalidateChat([user]);
            await db.SaveChangesAsync(token);
            return Ok(new ChatSent(entry.Id, seq, false));
        }

        if (chat == null) return Missing();
        var sequence = request.Sequence!.Value;
        if (request.Operation == ChatOperation.Read)
        {
            if (sequence > chat.LastSeq) return Conflict();
            var previous = user == chat.FirstId ? chat.FirstReadSeq : chat.SecondReadSeq;
            if (sequence <= previous) return Ok(new ChatReadAck(previous));
            if (user == chat.FirstId) chat.FirstReadSeq = sequence;
            else chat.SecondReadSeq = sequence;
            InvalidateChat([user]);
            await db.SaveChangesAsync(token);
            return Ok(new ChatReadAck(user == chat.FirstId ? chat.FirstReadSeq : chat.SecondReadSeq));
        }

        var message = await entries.AsTracking().SingleOrDefaultAsync(
            m => m.ChatId == chat.Id && m.SenderId == user && m.Seq == sequence, token);
        if (message == null) return Missing();
        if (message.Deleted) return Ok(null);
        message.Erase();
        InvalidateChat([user, friend]);
        await db.SaveChangesAsync(token);
        return Ok(null);
    }
}
