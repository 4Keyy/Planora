using System.Buffers.Binary;
using System.Security.Cryptography;
using System.Text;
using Planora.BuildingBlocks.Domain.Exceptions;
using Planora.BuildingBlocks.Infrastructure.Inbox;
using Planora.Collaboration.Domain.Enums;

namespace Planora.Collaboration.Infrastructure.Persistence;

// The Todo snapshot and the caller's claims can both predate a completed erasure.
// Serialize only the local commit with cleanup. No locks span a service call.
internal static class AccountErasure
{
    private const int LockNamespace = 0x43414343;
    private const string ReceiptType = "Collaboration.AccountErasure.v1";

    // A separate local receipt, independent of the broker's (event, handler)
    // dedup key. This pseudonymous key follows the existing processed-inbox
    // lifecycle. Do not copy the raw user ID or the deletion event into this row.
    private static Guid ReceiptId(Guid accountId)
    {
        var seed = Encoding.UTF8.GetBytes($"{ReceiptType}:{accountId:N}");
        return new Guid(SHA256.HashData(seed).AsSpan(0, 16));
    }

    private static int LockKey(Guid id) => BinaryPrimitives.ReadInt32LittleEndian(id.ToByteArray());

    public static async Task RecordAsync(CollaborationDbContext db, Guid accountId, CancellationToken token)
    {
        var id = ReceiptId(accountId);
        await db.Database.ExecuteSqlInterpolatedAsync(
            $"SELECT pg_catalog.pg_advisory_xact_lock({LockNamespace}, {LockKey(id)})", token);

        if (await db.InboxMessages.AnyAsync(row => row.Id == id && row.Type == ReceiptType, token))
            return;

        var receipt = new InboxMessage(id, ReceiptType, "{}", DateTime.UtcNow);
        receipt.MarkAsProcessed();
        db.InboxMessages.Add(receipt);
    }

    public static async Task<bool> IsErasedAsync(CollaborationDbContext db, Guid accountId, CancellationToken token)
    {
        var id = ReceiptId(accountId);
        await db.Database.ExecuteSqlInterpolatedAsync(
            $"SELECT pg_catalog.pg_advisory_xact_lock_shared({LockNamespace}, {LockKey(id)})", token);
        // READ COMMITTED must take a fresh snapshot after waiting for cleanup.
        return await db.InboxMessages.AnyAsync(row => row.Id == id && row.Type == ReceiptType, token);
    }

    public static async Task CheckWritesAsync(
        CollaborationDbContext db, IReadOnlyList<Comment> comments, CancellationToken token)
    {
        var authors = comments.Select(c => c.AuthorId);
        var targets = comments.Where(c => c.ReplyToType == ReplyTargetType.Subtask);
        var ids = authors.Concat(targets.Select(c => c.ReplyToAuthorId ??
                throw new EntityNotFoundException("Subtask", c.ReplyToId!.Value)))
            .Distinct().ToDictionary(id => id, ReceiptId);
        var receipts = ids.Values.ToArray();
        var keys = receipts.Select(LockKey).Distinct().Order().ToArray();
        await db.Database.ExecuteSqlInterpolatedAsync($"""
            SELECT pg_catalog.pg_advisory_xact_lock_shared({LockNamespace}, k)
            FROM unnest({keys}) AS account(k) ORDER BY k
            """, token);

        // A separate READ COMMITTED statement sees an erasure committed while waiting.
        var erased = await db.InboxMessages.Where(row => receipts.Contains(row.Id) && row.Type == ReceiptType)
            .Select(row => row.Id).ToListAsync(token);
        if (erased.Count == 0)
            return;
        if (authors.Any(author => erased.Contains(ids[author])))
            throw new UnauthorizedAccessException("User context is no longer available");
        foreach (var target in targets)
        {
            if (erased.Contains(ids[target.ReplyToAuthorId!.Value]))
                throw new EntityNotFoundException("Subtask", target.ReplyToId!.Value);
        }
    }
}
