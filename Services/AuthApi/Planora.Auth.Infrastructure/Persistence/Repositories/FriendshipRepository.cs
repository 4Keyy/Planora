using System.Data;
using Planora.Auth.Domain.Enums;
using Planora.Auth.Infrastructure.Persistence.Configurations;

namespace Planora.Auth.Infrastructure.Persistence.Repositories
{
    public sealed class FriendshipRepository : AuthRepository<Friendship>, IFriendshipRepository
    {
        public FriendshipRepository(AuthDbContext context) : base(context)
        {
        }

        public Task<bool> IsContactBlockedAsync(Guid first, Guid second, CancellationToken token) =>
            ContactBlock.Between(Context, first, second).AnyAsync(token);

        public async Task<FriendshipStatus?> TryCreatePendingAsync(
            Friendship candidate,
            CancellationToken cancellationToken = default)
        {
            var first = candidate.RequesterId;
            var second = candidate.AddresseeId;
            if (first.CompareTo(second) > 0)
                (first, second) = (second, first);

            var lockName = PairLock(first, second);
            try
            {
                return await Context.Database.CreateExecutionStrategy().ExecuteInTransactionAsync(
                    Context,
                    async (context, token) =>
                    {
                        await context.Database.ExecuteSqlInterpolatedAsync(
                            $"SELECT pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended({lockName}, 0))", token);
                        // Read in a separate statement so it sees the preceding lock holder's commit.
                        if (await IsContactBlockedAsync(first, second, token))
                            throw new ContactUnavailableException();
                        var existingStatus = await ForPair(first, second)
                            .Where(f => f.Status == FriendshipStatus.Accepted || f.Status == FriendshipStatus.Pending)
                            .OrderByDescending(f => f.Status == FriendshipStatus.Accepted)
                            .Select(f => (FriendshipStatus?)f.Status)
                            .FirstOrDefaultAsync(token);
                        if (existingStatus.HasValue)
                            return existingStatus;

                        context.Friendships.Add(candidate);
                        await context.SaveChangesAsync(acceptAllChangesOnSuccess: false, token);
                        return null;
                    },
                    (context, token) => context.Friendships.IgnoreQueryFilters()
                        .AnyAsync(f => f.Id == candidate.Id, token),
                    IsolationLevel.ReadCommitted,
                    cancellationToken);
            }
            finally
            {
                Context.Entry(candidate).State = EntityState.Detached;
            }
        }

        internal static string PairLock(Guid first, Guid second) =>
            first.CompareTo(second) < 0 ? $"planora.auth.friendship:{first:N}:{second:N}"
                : $"planora.auth.friendship:{second:N}:{first:N}";

        private IQueryable<Friendship> ForPair(Guid first, Guid second) =>
            Context.Friendships.Where(f =>
                (f.RequesterId == first && f.AddresseeId == second) ||
                (f.RequesterId == second && f.AddresseeId == first));

        public async Task<IReadOnlyList<Friendship>> GetAcceptedForRemovalAsync(
            Guid userId, Guid friendId, CancellationToken cancellationToken) =>
            await ForPair(userId, friendId)
                .AsTracking()
                .Where(f => f.Status == FriendshipStatus.Accepted)
                .OrderBy(f => f.Id)
                .ToListAsync(cancellationToken);

        public async Task<IReadOnlyList<Friendship>> GetAcceptedPairAsync(
            Guid userId, Guid friendId, CancellationToken cancellationToken) =>
            await ForPair(userId, friendId)
                .AsNoTracking()
                .Where(f => f.Status == FriendshipStatus.Accepted)
                .ToListAsync(cancellationToken);

        public Task<Friendship?> GetFriendshipAsync(Guid userId1, Guid userId2, CancellationToken cancellationToken = default) =>
            ForPair(userId1, userId2)
                .OrderByDescending(f => f.Status == FriendshipStatus.Accepted)
                .ThenByDescending(f => f.Status == FriendshipStatus.Pending)
                .ThenByDescending(f => f.CreatedAt)
                .ThenBy(f => f.Id)
                .FirstOrDefaultAsync(cancellationToken);

        public async Task<IReadOnlyList<Friendship>> GetFriendshipsForUserAsync(
            Guid userId,
            FriendshipStatus? status = null,
            CancellationToken cancellationToken = default)
        {
            // Read-only: consumed by the GetFriends / GetFriendRequests query handlers, which only
            // project to DTOs. Mutations use separate tracked queries.
            var query = Context.Friendships
                .AsNoTracking()
                .Where(f => f.RequesterId == userId || f.AddresseeId == userId);

            if (status.HasValue)
            {
                query = query.Where(f => f.Status == status.Value);
            }

            return await query.ToListAsync(cancellationToken);
        }

        public async Task<bool> AreFriendsAsync(Guid userId1, Guid userId2, CancellationToken cancellationToken = default)
        {
            return await Context.Friendships
                .AnyAsync(f =>
                    ((f.RequesterId == userId1 && f.AddresseeId == userId2) ||
                     (f.RequesterId == userId2 && f.AddresseeId == userId1)) &&
                    f.Status == FriendshipStatus.Accepted,
                    cancellationToken);
        }

        public async Task<IReadOnlyList<Guid>> GetFriendIdsAsync(Guid userId, CancellationToken cancellationToken = default)
        {
            return await Context.Friendships
                .Where(f =>
                    (f.RequesterId == userId || f.AddresseeId == userId) &&
                    f.Status == FriendshipStatus.Accepted)
                .Select(f => f.RequesterId == userId ? f.AddresseeId : f.RequesterId)
                .Distinct()
                .ToListAsync(cancellationToken);
        }
    }
}

