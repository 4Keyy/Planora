namespace Planora.Auth.Infrastructure.Persistence.Repositories
{
    public sealed class LoginHistoryRepository : AuthRepository<LoginHistory>, ILoginHistoryRepository
    {
        public LoginHistoryRepository(AuthDbContext context) : base(context)
        {
        }

        public async Task<IReadOnlyList<LoginHistory>> GetByUserIdAsync(
            Guid userId,
            int count = 50,
            CancellationToken cancellationToken = default)
        {
            // Read-only: login history is append-only and these rows are only read (display /
            // lockout checks), never mutated — so no change tracking is needed.
            return await Context.LoginHistory
                .AsNoTracking()
                .Where(lh => lh.UserId == userId)
                .OrderByDescending(lh => lh.LoginAt)
                .Take(count)
                .ToListAsync(cancellationToken);
        }

        public async Task<(IReadOnlyList<LoginHistory> Items, int TotalCount)> GetPagedByUserIdAsync(
            Guid userId,
            int pageNumber,
            int pageSize,
            CancellationToken cancellationToken = default)
        {
            // Read-only display query: count and page both run in SQL so the total is exact and the
            // page never materialises more than `pageSize` rows, regardless of history size.
            var baseQuery = Context.LoginHistory
                .AsNoTracking()
                .Where(lh => lh.UserId == userId &&
                    (lh.User.LoginHistoryClearedThrough == null ||
                     lh.LoginAt > lh.User.LoginHistoryClearedThrough ||
                     (lh.LoginAt == lh.User.LoginHistoryClearedThrough &&
                      lh.User.LoginHistoryClearedThroughId.HasValue &&
                      lh.Id.CompareTo(lh.User.LoginHistoryClearedThroughId.Value) < 0)));

            var totalCount = await baseQuery.CountAsync(cancellationToken);
            var offset = Math.Max(0L, ((long)pageNumber - 1) * pageSize);
            if (offset > int.MaxValue)
            {
                // The offset exceeds both Skip's range and the exact count returned above.
                return (Array.Empty<LoginHistory>(), totalCount);
            }

            var items = await baseQuery
                .OrderByDescending(lh => lh.LoginAt)
                .ThenBy(lh => lh.Id)
                .Skip((int)offset)
                .Take(pageSize)
                .ToListAsync(cancellationToken);

            return (items, totalCount);
        }

        public async Task<bool> TryClearProfileThroughAsync(
            Guid userId,
            Guid throughEventId,
            CancellationToken cancellationToken)
        {
            // Only a stored event can establish a boundary. Never accept a client timestamp.
            var through = await Context.LoginHistory
                .AsNoTracking()
                .Where(entry => entry.UserId == userId && entry.Id == throughEventId)
                .Select(entry => (DateTime?)entry.LoginAt)
                .SingleOrDefaultAsync(cancellationToken);
            if (through is null) return false;

            // Compare and advance in one statement so a late request cannot undo a newer one.
            // For equal times the lower ID comes first in the profile's page order.
            await Context.Users
                .Where(user => user.Id == userId &&
                    (user.LoginHistoryClearedThrough == null ||
                     user.LoginHistoryClearedThrough < through ||
                     (user.LoginHistoryClearedThrough == through &&
                      user.LoginHistoryClearedThroughId.HasValue &&
                      user.LoginHistoryClearedThroughId.Value.CompareTo(throughEventId) > 0)))
                .ExecuteUpdateAsync(setters => setters
                    .SetProperty(user => user.LoginHistoryClearedThrough, through)
                    .SetProperty(user => user.LoginHistoryClearedThroughId, throughEventId), cancellationToken);

            return true;
        }

        public async Task<IReadOnlyList<LoginHistory>> GetRecentFailedAttemptsAsync(
            Guid userId,
            TimeSpan timeWindow,
            CancellationToken cancellationToken = default)
        {
            var since = DateTime.UtcNow.Subtract(timeWindow);

            return await Context.LoginHistory
                .AsNoTracking()
                .Where(lh => lh.UserId == userId && !lh.IsSuccessful && lh.LoginAt >= since)
                .OrderByDescending(lh => lh.LoginAt)
                .ToListAsync(cancellationToken);
        }

        public async Task DeleteOldHistoryAsync(DateTime olderThan, CancellationToken cancellationToken = default)
        {
            var oldHistory = await Context.LoginHistory
                .Where(lh => lh.LoginAt < olderThan)
                .ToListAsync(cancellationToken);

            Context.LoginHistory.RemoveRange(oldHistory);
            await Context.SaveChangesAsync(cancellationToken);
        }
    }
}
