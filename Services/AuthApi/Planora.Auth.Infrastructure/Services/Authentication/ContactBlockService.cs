using System.Data;
using System.Text.Json;
using Planora.Auth.Domain.Enums;
using Planora.Auth.Infrastructure.Persistence.Configurations;
using Planora.BuildingBlocks.Application.Messaging.Events;

namespace Planora.Auth.Infrastructure.Services.Authentication;

public sealed class ContactBlockService(AuthDbContext db, TimeProvider? clock = null) : IContactBlockService
{
    public async Task<IReadOnlyList<BlockedContact>> ListAsync(Guid owner, CancellationToken token) =>
        await (from block in db.Set<ContactBlock>().AsNoTracking()
               where block.OwnerId == owner
               join user in db.Users.Where(user => user.Status == UserStatus.Active && !user.IsDeleted)
                   on block.TargetId equals user.Id into targets
               from target in targets.DefaultIfEmpty()
               orderby block.BlockedAt descending, block.TargetId
               select new BlockedContact(block.TargetId,
                   target == null ? "Unavailable account" : (target.FirstName + " " + target.LastName).Trim(),
                   block.BlockedAt)).ToListAsync(token);

    public async Task<bool> SetAsync(Guid owner, Guid target, bool blocked, CancellationToken token)
    {
        if (owner == Guid.Empty || target == Guid.Empty || owner == target) return false;
        var key = FriendshipRepository.PairLock(owner, target);
        var blocks = db.Set<ContactBlock>();
        var existing = blocks.Where(row => row.OwnerId == owner && row.TargetId == target);
        return await db.Database.CreateExecutionStrategy().ExecuteInTransactionAsync(
            db, async (context, ct) =>
            {
                await context.Database.ExecuteSqlInterpolatedAsync(
                    $"SELECT pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended({key}, 0))", ct);
                if (!blocked)
                {
                    await existing.ExecuteDeleteAsync(ct);
                    return true;
                }
                if (await existing.AnyAsync(ct)) return true;

                // Pending acceptance, rejection and removal use xmin. Lock every row
                // in the pair before inspecting state, including reciprocal duplicates.
                await context.Database.ExecuteSqlInterpolatedAsync($"""
                    SELECT "Id" FROM "Friendships"
                    WHERE ("RequesterId" = {owner} AND "AddresseeId" = {target})
                       OR ("RequesterId" = {target} AND "AddresseeId" = {owner})
                    ORDER BY "Id" FOR UPDATE
                    """, ct);
                var pair = context.Friendships.Where(f =>
                    (f.RequesterId == owner && f.AddresseeId == target) ||
                    (f.RequesterId == target && f.AddresseeId == owner));
                // An arbitrary GUID or a one-sided outgoing request is not permission
                // to learn a person's name through the block list.
                if (!await pair.AnyAsync(f => f.AddresseeId == owner ||
                    f.Status == FriendshipStatus.Accepted || f.Status == FriendshipStatus.Removed, ct))
                    return false;

                var active = await pair.AsTracking()
                    .Where(f => f.Status == FriendshipStatus.Pending || f.Status == FriendshipStatus.Accepted)
                    .ToArrayAsync(ct);
                var block = new ContactBlock
                {
                    OwnerId = owner, TargetId = target,
                    BlockedAt = (clock ?? TimeProvider.System).GetUtcNow()
                };
                var events = new List<OutboxMessage>();
                try
                {
                    foreach (var epoch in active.Where(f => f.IsActive).Select(f => f.AccessEpoch).Distinct())
                    {
                        var removed = new FriendshipRemovedIntegrationEvent(owner, target) { AccessEpoch = epoch };
                        events.Add(new OutboxMessage(typeof(FriendshipRemovedIntegrationEvent).AssemblyQualifiedName!,
                            JsonSerializer.Serialize(removed), removed.OccurredOn));
                    }
                    foreach (var friendship in active)
                    {
                        if (friendship.IsActive) friendship.Remove(owner);
                        else if (friendship.RequesterId == owner) friendship.Cancel(owner);
                        else friendship.Reject(owner);
                    }
                    blocks.Add(block);
                    context.OutboxMessages.AddRange(events);
                    await context.SaveChangesAsync(acceptAllChangesOnSuccess: false, ct);
                    return true;
                }
                finally
                {
                    // Retry from fresh database state after a failed commit.
                    foreach (var row in active) context.Entry(row).State = EntityState.Detached;
                    foreach (var message in events) context.Entry(message).State = EntityState.Detached;
                    context.Entry(block).State = EntityState.Detached;
                }
            },
            async (_, ct) => await existing.AnyAsync(ct) == blocked,
            IsolationLevel.ReadCommitted, token);
    }
}
