using System.Net;
using System.Net.Http.Json;
using System.Security.Claims;
using System.Text.Json;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.AspNetCore.Hosting;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;
using Moq;
using Planora.BuildingBlocks.Application.Context;
using Planora.BuildingBlocks.Application.Messaging.Events;
using Planora.BuildingBlocks.Domain;
using Planora.BuildingBlocks.Infrastructure.Context;
using Planora.BuildingBlocks.Infrastructure.Filters;
using Planora.BuildingBlocks.Infrastructure.Middleware;
using Planora.BuildingBlocks.Infrastructure.Outbox;
using Planora.Messaging.Api.Controllers;
using Planora.Messaging.Application;
using Planora.Messaging.Application.Features.Chats;
using Planora.Messaging.Domain.Entities;
using Planora.Messaging.Infrastructure.Persistence;
using Planora.Messaging.Infrastructure.Persistence.Repositories;
using Planora.Messaging.Infrastructure.Services;
using Planora.Todo.Domain.Entities;
using Planora.Todo.Infrastructure.Persistence;
using Planora.Todo.Infrastructure.Persistence.Repositories;
using Planora.UnitTests.BuildingBlocks.Retention.Postgres;
using IFriendshipService = Planora.Todo.Application.Services.IFriendshipService;

namespace Planora.UnitTests.Services.MessagingApi;

public sealed class DirectChatPostgresTests
{
    private sealed class Directory(Guid[] members) : IDirectChatAccess
    {
        public Guid Epoch { get; set; } = Guid.NewGuid();
        public bool Revoked { get; set; }
        public bool Unsupported { get; set; }
        public Guid? AllowedTask { get; set; }
        public Func<Task>? BeforeCards { get; set; }

        public Task<IReadOnlyDictionary<Guid, Guid>> FriendshipsAsync(Guid user, CancellationToken token)
        {
            if (Unsupported) throw new HttpRequestException("Unsupported");
            return Task.FromResult<IReadOnlyDictionary<Guid, Guid>>(members
                .Where(id => id != user && !Revoked).ToDictionary(id => id, _ => Epoch));
        }

        public async Task<IReadOnlyDictionary<Guid, string>> CardsAsync(Guid owner, Guid friend, Guid epoch,
            IReadOnlyList<Guid> taskIds, CancellationToken token)
        {
            if (BeforeCards != null) await BeforeCards();
            return taskIds.Where(id => id == AllowedTask && epoch == Epoch)
                .ToDictionary(id => id, _ => "private title");
        }
    }

    private static ChatRequest Send(Guid recipient, string text, long? reply = null, Guid? task = null) =>
        new(ChatOperation.Send, recipient, Send: new SendChat(Guid.NewGuid(), text, reply, task));

    private static async Task<T> Data<T>(Task<Result<ChatEnvelope>> result)
    {
        var received = await result;
        Assert.True(received.IsSuccess, received.Error?.Code);
        return Assert.IsType<T>(received.Value!.Data);
    }

    [Theory]
    [InlineData(false, null)]
    [InlineData(true, null)]
    [InlineData(false, "invalid")]
    public async Task Empty_index_validates_the_cursor_without_a_second_friendship_lookup(bool hasFriend, string? cursor)
    {
        await using var db = new MessagingDbContext(new DbContextOptionsBuilder<MessagingDbContext>()
            .UseInMemoryDatabase(Guid.NewGuid().ToString()).Options);
        var user = Guid.NewGuid();
        var friends = new Dictionary<Guid, Guid>();
        if (hasFriend) friends.Add(Guid.NewGuid(), Guid.NewGuid());
        var access = new Mock<IDirectChatAccess>();
        access.SetupSequence(x => x.FriendshipsAsync(user, It.IsAny<CancellationToken>()))
            .ReturnsAsync(friends)
            .ThrowsAsync(new HttpRequestException("Auth unavailable"));
        var store = new DirectChatStore(db, access.Object, new EphemeralDataProtectionProvider(), TimeProvider.System);

        var result = await store.ExecuteAsync(user, new(ChatOperation.List, Cursor: cursor), default);

        access.Verify(x => x.FriendshipsAsync(user, It.IsAny<CancellationToken>()), Times.Once);
        if (cursor != null)
        {
            Assert.Equal(ErrorType.Conflict, result.Error!.Type);
            return;
        }
        var page = Assert.IsType<ChatIndex>(result.Value!.Data);
        Assert.Empty(page.Items);
        Assert.Null(page.NextCursor);
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task Nonempty_index_rechecks_the_friendship_before_returning_rows(bool revoked)
    {
        await using var db = new MessagingDbContext(new DbContextOptionsBuilder<MessagingDbContext>()
            .UseInMemoryDatabase(Guid.NewGuid().ToString()).Options);
        var (user, friend) = (Guid.NewGuid(), Guid.NewGuid());
        var (first, second) = user.CompareTo(friend) < 0 ? (user, friend) : (friend, user);
        var epoch = Guid.NewGuid();
        db.Add(new DirectChat { FirstId = first, SecondId = second, Epoch = epoch, LastSeq = 1, LastAtUtc = DateTime.UtcNow });
        await db.SaveChangesAsync();
        var friends = new Dictionary<Guid, Guid> { [friend] = epoch };
        var access = new Mock<IDirectChatAccess>();
        access.SetupSequence(x => x.FriendshipsAsync(user, It.IsAny<CancellationToken>()))
            .ReturnsAsync(friends)
            .ReturnsAsync(revoked ? new Dictionary<Guid, Guid>() : friends);
        var store = new DirectChatStore(db, access.Object, new EphemeralDataProtectionProvider(), TimeProvider.System);

        var result = await store.ExecuteAsync(user, new(ChatOperation.List), default);

        access.Verify(x => x.FriendshipsAsync(user, It.IsAny<CancellationToken>()), Times.Exactly(2));
        if (revoked) Assert.Equal(ErrorType.Conflict, result.Error!.Type);
        else Assert.Equal(friend, Assert.Single(Assert.IsType<ChatIndex>(result.Value!.Data).Items).FriendId);
    }

    [Fact]
    public async Task Chat_signals_are_content_free_and_emitted_only_for_changed_participants()
    {
        await using var db = new MessagingDbContext(new DbContextOptionsBuilder<MessagingDbContext>()
            .UseInMemoryDatabase(Guid.NewGuid().ToString()).Options);
        var (sender, recipient, third) = (Guid.NewGuid(), Guid.NewGuid(), Guid.NewGuid());
        var directory = new Directory([sender, recipient, third]) { AllowedTask = Guid.NewGuid() };
        var signal = new OutboxSignal();
        var store = new DirectChatStore(db, directory, new EphemeralDataProtectionProvider(), TimeProvider.System, signal);
        var writer = await Data<ChatContext>(store.ExecuteAsync(sender, new(ChatOperation.Context, recipient), default));
        var reader = await Data<ChatContext>(store.ExecuteAsync(recipient, new(ChatOperation.Context, sender), default));
        var send = Send(recipient, "sensitive", task: directory.AllowedTask) with { Context = writer.Context };
        var pulse = signal.WaitAsync(TimeSpan.FromSeconds(30), default);
        var receipt = await Data<ChatSent>(store.ExecuteAsync(sender, send, default));
        Assert.True(pulse.IsCompletedSuccessfully || await Task.WhenAny(pulse, Task.Delay(1000)) == pulse);
        Assert.True((await Data<ChatSent>(store.ExecuteAsync(sender, send, default))).Replayed);
        var read = new ChatRequest(ChatOperation.Read, sender, Context: reader.Context, Sequence: receipt.Seq);
        await Data<ChatReadAck>(store.ExecuteAsync(recipient, read, default));
        await Data<ChatReadAck>(store.ExecuteAsync(recipient, read, default));
        var remove = new ChatRequest(ChatOperation.Delete, recipient, Context: writer.Context, Sequence: receipt.Seq);
        Assert.True((await store.ExecuteAsync(sender, remove, default)).IsSuccess);
        Assert.True((await store.ExecuteAsync(sender, remove, default)).IsSuccess);

        var rows = await db.OutboxMessages.ToListAsync();
        Assert.Equal(4, rows.Count);
        Assert.All(rows, row =>
        {
            Assert.DoesNotContain("sensitive", row.Content);
            Assert.DoesNotContain(directory.AllowedTask!.Value.ToString(), row.Content);
            Assert.DoesNotContain(receipt.Id.ToString(), row.Content);
            Assert.DoesNotContain(third.ToString(), row.Content);
        });
        var notification = Assert.Single(rows, row => row.Type == typeof(NotificationEvent).AssemblyQualifiedName);
        Assert.Equal(recipient, JsonSerializer.Deserialize<NotificationEvent>(notification.Content)!.UserId);
        var signals = rows.Where(row => row.Type == typeof(RealtimeSyncIntegrationEvent).AssemblyQualifiedName)
            .Select(row => JsonSerializer.Deserialize<RealtimeSyncIntegrationEvent>(row.Content)!).ToArray();
        Assert.All(signals, item =>
        {
            Assert.Equal(RealtimeSyncAction.ChatChanged, item.Action);
            Assert.Equal(Guid.Empty, item.ActorId);
            Assert.Equal(Guid.Empty, item.EntityId);
            Assert.Equal(Guid.Empty, item.BranchTaskId);
        });
        Assert.Single(signals, item => item.AudienceUserIds.SequenceEqual([sender]));
        Assert.Single(signals, item => item.AudienceUserIds.SequenceEqual([recipient]));
        Assert.Single(signals, item => item.AudienceUserIds.SequenceEqual([sender, recipient]));
    }

    [PostgresFact]
    public async Task New_pair_retries_threads_reads_delete_authority_and_account_erasure()
    {
        await using var database = await TemporaryDatabase.CreateAsync();
        await using var first = new MessagingDbContext(database.Options<MessagingDbContext>());
        await using var second = new MessagingDbContext(database.Options<MessagingDbContext>());
        await MessagingDatabaseStartup.EnsureReadyAsync(first, NullLogger.Instance);
        Assert.Contains("20261231095824_AddDirectChats", await first.Database.GetAppliedMigrationsAsync());
        var a = Guid.NewGuid();
        var b = Guid.NewGuid();
        var c = Guid.NewGuid();
        var task = Guid.NewGuid();
        var directory = new Directory([a, b, c]) { AllowedTask = task };
        var keys = new EphemeralDataProtectionProvider();
        var left = new DirectChatStore(first, directory, keys, TimeProvider.System);
        var right = new DirectChatStore(second, directory, keys, TimeProvider.System);
        var empty = await Data<ChatPage>(left.ExecuteAsync(a, new(ChatOperation.History, b), default));
        var ab = empty.Context;
        var ba = (await Data<ChatContext>(right.ExecuteAsync(b, new(ChatOperation.Context, a), default))).Context;
        var ac = (await Data<ChatContext>(left.ExecuteAsync(a, new(ChatOperation.Context, c), default))).Context;
        var request = Send(b, "confidential **message**", task: task) with { Context = ab };
        foreach (var invalid in new[] { ba, ac, ab + "invalid", null })
            Assert.Equal(ErrorType.Conflict, (await left.ExecuteAsync(a, request with { Context = invalid }, default)).Error!.Type);
        var differentKeys = new DirectChatStore(first, directory, new EphemeralDataProtectionProvider(), TimeProvider.System);
        Assert.Equal(ErrorType.Conflict, (await differentKeys.ExecuteAsync(a, request, default)).Error!.Type);
        Assert.Empty(await first.Set<DirectChat>().ToListAsync());

        var results = await Task.WhenAll(Data<ChatSent>(left.ExecuteAsync(a, request, default)),
            Data<ChatSent>(right.ExecuteAsync(a, request, default)));
        Assert.Single(results, r => r.Replayed);
        Assert.Equal(results[0].Id, results[1].Id);
        Assert.Equal(1, results[0].Seq);
        Assert.Single(await first.Set<DirectChat>().ToListAsync());
        var outbox = await first.OutboxMessages.ToListAsync();
        Assert.Equal(2, outbox.Count);
        var stored = Assert.Single(outbox, item => item.Type == typeof(NotificationEvent).AssemblyQualifiedName);
        Assert.DoesNotContain("confidential", stored.Content);
        Assert.DoesNotContain("private title", stored.Content);
        Assert.DoesNotContain(task.ToString(), stored.Content);
        var changed = request with { Send = request.Send! with { Body = "changed" } };
        Assert.Equal(ErrorType.Conflict, (await left.ExecuteAsync(a, changed, default)).Error!.Type);
        Assert.Equal(ErrorType.Conflict, (await left.ExecuteAsync(a, request with { FriendId = c }, default)).Error!.Type);

        var asB = new ChatRequest(ChatOperation.History, a, Context: ba);
        var initial = await Data<ChatPage>(right.ExecuteAsync(b, asB, default));
        Assert.Equal(ba, initial.Context);
        Assert.Equal("private title", Assert.Single(initial.Items).Task!.DisplayTitle);
        var list = new ChatRequest(ChatOperation.List);
        var inbox = await Data<ChatIndex>(right.ExecuteAsync(b, list, default));
        Assert.Equal(1, Assert.Single(inbox.Items).Unread);
        directory.AllowedTask = null;
        var hidden = Assert.Single((await Data<ChatPage>(right.ExecuteAsync(b, asB, default))).Items);
        Assert.Equal("task", hidden.Kind);
        Assert.Null(hidden.Task);
        Assert.Equal(ErrorType.NotFound, (await left.ExecuteAsync(a, request, default)).Error!.Type);
        Assert.Equal(ErrorType.NotFound, (await left.ExecuteAsync(a, Send(b, "", task: task) with { Context = ab }, default)).Error!.Type);

        var two = await Data<ChatSent>(right.ExecuteAsync(b, Send(a, "response", 1) with { Context = ba }, default));
        var three = await Data<ChatSent>(left.ExecuteAsync(a, Send(b, "another thread") with { Context = ab }, default));
        var four = await Data<ChatSent>(right.ExecuteAsync(b, Send(a, "nested", two.Seq) with { Context = ba }, default));
        Assert.Equal(4, four.Seq);
        var thread = await Data<ChatPage>(right.ExecuteAsync(b, asB with { ThreadSeq = two.Seq }, default));
        Assert.Equal([1L, 2L, 4L], thread.Items.Select(i => i.Seq));
        Assert.All(thread.Items, i => Assert.Equal(1, i.RootSeq));
        var latest = await Data<ChatPage>(right.ExecuteAsync(b, asB with { Limit = 2 }, default));
        Assert.True(latest.HasMore);
        Assert.Equal([3L, 4L], latest.Items.Select(i => i.Seq));
        var older = await Data<ChatPage>(right.ExecuteAsync(b, asB with { BeforeSeq = three.Seq, Limit = 2 }, default));
        Assert.False(older.HasMore);
        Assert.Equal([1L, 2L], older.Items.Select(i => i.Seq));
        var next = await Data<ChatPage>(right.ExecuteAsync(b, asB with { AfterSeq = 2, Limit = 1 }, default));
        Assert.Equal(3, Assert.Single(next.Items).Seq);
        Assert.True(next.HasMore);
        var ack = new ChatRequest(ChatOperation.Read, a, Sequence: 4, Context: ba);
        Assert.Equal(4, (await Data<ChatReadAck>(right.ExecuteAsync(b, ack, default))).ReadThroughSeq);
        Assert.Equal(4, (await Data<ChatReadAck>(right.ExecuteAsync(b, ack with { Sequence = 1 }, default))).ReadThroughSeq);
        Assert.Equal(0, Assert.Single((await Data<ChatIndex>(right.ExecuteAsync(b, list, default))).Items).Unread);
        Assert.Equal(ErrorType.Conflict, (await right.ExecuteAsync(b, ack with { Sequence = 5 }, default)).Error!.Type);
        Assert.Equal(ErrorType.NotFound, (await right.ExecuteAsync(b, new(ChatOperation.Delete, a, Sequence: 1, Context: ba), default)).Error!.Type);
        Assert.True((await left.ExecuteAsync(a, new(ChatOperation.Delete, b, Sequence: 1, Context: ab), default)).IsSuccess);
        var tombstone = (await Data<ChatPage>(right.ExecuteAsync(b, asB, default))).Items[0];
        Assert.True(tombstone.Deleted);
        Assert.Empty(tombstone.Body);
        Assert.Null(tombstone.Task);
        Assert.Equal(ErrorType.NotFound, (await right.ExecuteAsync(b, Send(a, "reply", 1) with { Context = ba }, default)).Error!.Type);

        await Data<ChatSent>(left.ExecuteAsync(a, Send(c, "second conversation") with { Context = ac }, default));
        var index = await Data<ChatIndex>(left.ExecuteAsync(a, list with { Limit = 1 }, default));
        Assert.NotNull(index.NextCursor);
        var continuation = list with { Limit = 1, Cursor = index.NextCursor };
        var more = await Data<ChatIndex>(left.ExecuteAsync(a, continuation, default));
        Assert.Null(more.NextCursor);
        Assert.NotEqual(Assert.Single(index.Items).FriendId, Assert.Single(more.Items).FriendId);
        Assert.Equal(ErrorType.Conflict, (await right.ExecuteAsync(b, continuation, default)).Error!.Type);

        directory.Revoked = true;
        Assert.Equal(ErrorType.NotFound, (await right.ExecuteAsync(b, asB, default)).Error!.Type);
        Assert.Empty((await Data<ChatIndex>(right.ExecuteAsync(b, list, default))).Items);
        directory.Revoked = false;
        directory.Epoch = Guid.NewGuid();
        var reconnected = await Data<ChatPage>(right.ExecuteAsync(b, asB with { Context = null }, default));
        Assert.Empty(reconnected.Items);
        Assert.Empty((await Data<ChatIndex>(right.ExecuteAsync(b, list, default))).Items);
        var fresh = Send(a, "new generation") with { Context = reconnected.Context };
        Assert.Equal(1, (await Data<ChatSent>(right.ExecuteAsync(b, fresh, default))).Seq);
        foreach (var stale in new[] { asB, asB with { ThreadSeq = 1 }, asB with { BeforeSeq = 1 },
            asB with { AfterSeq = 0 }, Send(a, "old reply", 1) with { Context = ba },
            ack with { Sequence = 1 }, new ChatRequest(ChatOperation.Delete, a, Sequence: 1, Context: ba) })
            Assert.Equal(ErrorType.Conflict, (await right.ExecuteAsync(b, stale, default)).Error!.Type);
        var refreshed = await Data<ChatPage>(right.ExecuteAsync(b, asB with { Context = reconnected.Context }, default));
        Assert.Equal("new generation", Assert.Single(refreshed.Items).Body);
        Assert.Equal(0, refreshed.ReadThroughSeq);
        directory.Unsupported = true;
        Assert.Equal(ErrorType.Failure, (await right.ExecuteAsync(b, asB, default)).Error!.Type);
        var erased = new ChatUserDeletedConsumer(first);
        await erased.HandleAsync(new UserDeletedIntegrationEvent(a, "fixture@example.invalid"), default);
        await erased.HandleAsync(new UserDeletedIntegrationEvent(a, "fixture@example.invalid"), default);
        Assert.Empty(await second.Set<DirectChat>().AsNoTracking().ToListAsync());
        Assert.Empty(await second.Set<DirectChatEntry>().AsNoTracking().ToListAsync());
        directory.Unsupported = false;
        var notices = await second.OutboxMessages.CountAsync();
        Assert.Equal(ErrorType.NotFound, (await right.ExecuteAsync(b, fresh, default)).Error!.Type);
        Assert.Equal(notices, await second.OutboxMessages.CountAsync());
        Assert.Empty(await second.Set<DirectChat>().AsNoTracking().ToListAsync());
        Assert.Single(await second.Set<ErasedChatParticipant>().AsNoTracking().ToListAsync());
    }

    [PostgresFact]
    public async Task Deleting_a_participant_after_authorization_fences_the_first_send_and_its_retry()
    {
        await using var database = await TemporaryDatabase.CreateAsync();
        await using var writer = new MessagingDbContext(database.Options<MessagingDbContext>());
        await using var eraser = new MessagingDbContext(database.Options<MessagingDbContext>());
        await writer.Database.EnsureCreatedAsync();
        var a = Guid.NewGuid();
        var b = Guid.NewGuid();
        var task = Guid.NewGuid();
        var directory = new Directory([a, b]) { AllowedTask = task };
        var store = new DirectChatStore(writer, directory, new EphemeralDataProtectionProvider(), TimeProvider.System);
        var context = await Data<ChatContext>(store.ExecuteAsync(a, new(ChatOperation.Context, b), default));
        var send = Send(b, "uncommitted", task: task) with { Context = context.Context };
        var deletion = new ChatUserDeletedConsumer(eraser);
        // The outstanding card lookup returns an already authorized response after erasure.
        // Auth intentionally remains stale to prove this barrier is local to Messaging.
        directory.BeforeCards = () => deletion.HandleAsync(new UserDeletedIntegrationEvent(b, "b@example.invalid"), default);
        Assert.Equal(ErrorType.NotFound, (await store.ExecuteAsync(a, send, default)).Error!.Type);
        directory.BeforeCards = null;
        Assert.Equal(ErrorType.NotFound, (await store.ExecuteAsync(a, send, default)).Error!.Type);
        Assert.Empty(await writer.Set<DirectChat>().ToListAsync());
        Assert.Empty(await writer.Set<DirectChatEntry>().ToListAsync());
        Assert.Empty(await writer.OutboxMessages.ToListAsync());
        Assert.Equal(b, (await writer.Set<ErasedChatParticipant>().SingleAsync()).UserId);
    }

    [PostgresFact]
    public async Task Task_card_requires_live_epoch_existing_grant_visible_owner_and_visible_friend()
    {
        await using var database = await TemporaryDatabase.CreateAsync();
        await using var db = new TodoDbContext(database.Options<TodoDbContext>());
        await db.Database.EnsureCreatedAsync();
        var owner = Guid.NewGuid();
        var friend = Guid.NewGuid();
        var epoch = Guid.NewGuid();
        var granted = TodoItem.Create(owner, "visible", sharedWithUserIds: [friend]);
        granted.BindFriendshipEpochs(new Dictionary<Guid, Guid?> { [friend] = epoch });
        var hidden = TodoItem.Create(owner, "hidden", sharedWithUserIds: [friend]);
        hidden.BindFriendshipEpochs(new Dictionary<Guid, Guid?> { [friend] = epoch });
        hidden.SetHidden(true, owner);
        var old = TodoItem.Create(owner, "old", sharedWithUserIds: [friend]);
        var unrelated = TodoItem.Create(owner, "private");
        var child = TodoItem.CreateSubtask(granted, owner, "child", null);
        db.AddRange(granted, hidden, old, unrelated, child);
        await db.SaveChangesAsync();

        var auth = new Mock<IFriendshipService>();
        auth.Setup(s => s.AreFriendsInEpochAsync(owner, friend, epoch, It.IsAny<CancellationToken>())).ReturnsAsync(true);
        var cards = new ChatTaskCards(db, auth.Object);
        Guid[] ids = [granted.Id, hidden.Id, old.Id, unrelated.Id, child.Id];
        var visible = await cards.ResolveAsync(owner, friend, epoch, ids, default);
        Assert.Equal(granted.Id, Assert.Single(visible).Key);
        Assert.Empty(await cards.ResolveAsync(owner, friend, Guid.NewGuid(), ids, default));
        db.Add(new UserTodoViewPreference { ViewerId = friend, TodoItemId = granted.Id, HiddenByViewer = true });
        await db.SaveChangesAsync();
        Assert.Empty(await cards.ResolveAsync(owner, friend, epoch, ids, default));
    }

    [Fact]
    public async Task Http_contract_context_send_read_delete_and_revocation()
    {
        var a = Guid.NewGuid();
        var b = Guid.NewGuid();
        var directory = new Directory([a, b]);
        var builder = WebApplication.CreateEmptyBuilder(new WebApplicationOptions { EnvironmentName = "Testing" });
        builder.WebHost.UseKestrel().UseUrls("http://127.0.0.1:0");
        var dbName = Guid.NewGuid().ToString();
        builder.Services.AddControllers(o => o.Filters.Add<ResultToActionResultFilter>())
            .AddApplicationPart(typeof(ChatsController).Assembly);
        builder.Services.AddMessagingApplication();
        builder.Services.AddHttpContextAccessor();
        builder.Services.AddDataProtection().UseEphemeralDataProtectionProvider();
        builder.Services.AddSingleton(TimeProvider.System);
        builder.Services.AddScoped<ICurrentUserContext, CurrentUserContext>();
        builder.Services.AddDbContext<MessagingDbContext>(o => o.UseInMemoryDatabase(dbName));
        builder.Services.AddSingleton<IDirectChatAccess>(directory);
        builder.Services.AddScoped<IDirectChatStore, DirectChatStore>();
        await using var app = builder.Build();
        app.UseEnhancedGlobalExceptionHandling();
        app.UseRouting();
        app.Use((ctx, next) =>
        {
            ctx.User = new ClaimsPrincipal(new ClaimsIdentity([new Claim("sub", a.ToString())], "Fixture"));
            return next(ctx);
        });
        app.UseAuthorization();
        app.MapControllers();
        await app.StartAsync();
        try
        {
            using var client = new HttpClient { BaseAddress = new Uri(app.Urls.Single()), Timeout = TimeSpan.FromSeconds(30) };
            var pair = "/api/v1/chats/" + b;
            using var lookup = await client.GetAsync(pair + "/context");
            Assert.Equal(HttpStatusCode.OK, lookup.StatusCode);
            Assert.True(lookup.Headers.CacheControl?.NoStore);
            var context = (await lookup.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("context").GetString();
            var command = new { commandId = Guid.NewGuid(), body = "hello" };
            using var missing = await client.PostAsJsonAsync(pair, command);
            Assert.Equal(HttpStatusCode.Conflict, missing.StatusCode);
            using var skipped = await client.GetAsync(pair + "?afterSeq=0");
            Assert.Equal(HttpStatusCode.Conflict, skipped.StatusCode);
            client.DefaultRequestHeaders.Add("X-Chat-Context", context);
            using var invalid = await client.PostAsJsonAsync(pair, new { command.commandId, command.body, userId = b });
            Assert.Equal(HttpStatusCode.BadRequest, invalid.StatusCode);
            using var sent = await client.PostAsJsonAsync(pair, command);
            Assert.Equal(HttpStatusCode.OK, sent.StatusCode);
            var history = await client.GetFromJsonAsync<JsonElement>(pair + "?threadSeq=1");
            Assert.Equal(context, history.GetProperty("context").GetString());
            Assert.Equal("hello", history.GetProperty("items")[0].GetProperty("body").GetString());
            Assert.Equal(JsonValueKind.Null, history.GetProperty("items")[0].GetProperty("task").ValueKind);
            using var read = await client.PostAsJsonAsync(pair + "/read", new { throughSeq = 1 });
            Assert.Equal(HttpStatusCode.OK, read.StatusCode);
            using var deleted = await client.DeleteAsync(pair + "/1");
            Assert.Equal(HttpStatusCode.NoContent, deleted.StatusCode);
            directory.Revoked = true;
            using var revoked = await client.GetAsync(pair);
            Assert.Equal(HttpStatusCode.NotFound, revoked.StatusCode);
        }
        finally { await app.StopAsync(); }
    }

    [Fact]
    public void Strict_input_shape_sequence_limits_and_private_log_payloads()
    {
        var friend = Guid.NewGuid();
        var valid = Send(friend, "sensitive message");
        var validator = new ChatRequestValidator();
        Assert.True(validator.Validate(valid).IsValid);
        Assert.DoesNotContain("sensitive", JsonSerializer.Serialize(valid));
        Assert.DoesNotContain("secret", JsonSerializer.Serialize(new ChatEnvelope("secret")));
        foreach (var request in new[]
        {
            Send(friend, " "), Send(friend, new string('a', 2001)), Send(friend, "zero\0byte"),
            Send(friend, "post", 0), Send(Guid.Empty, "post"),
            new ChatRequest(ChatOperation.List, Limit: 51),
            new ChatRequest(ChatOperation.History, friend, BeforeSeq: 2, AfterSeq: 1),
            new ChatRequest(ChatOperation.Read, friend, Sequence: 9007199254740992L)
        })
            Assert.False(validator.Validate(request).IsValid);
    }
}
