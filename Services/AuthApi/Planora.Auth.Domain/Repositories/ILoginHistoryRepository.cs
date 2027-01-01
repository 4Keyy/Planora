using Planora.Auth.Domain.Entities;

namespace Planora.Auth.Domain.Repositories
{
    public interface ILoginHistoryRepository : IRepository<LoginHistory>
    {
        Task<IReadOnlyList<LoginHistory>> GetByUserIdAsync(
            Guid userId,
            int count = 50,
            CancellationToken cancellationToken = default);

        /// <summary>
        /// Returns one page of sign-ins still visible in the profile and their total count.
        /// <see cref="GetByUserIdAsync"/> remains independent of this presentation filter.
        /// </summary>
        Task<(IReadOnlyList<LoginHistory> Items, int TotalCount)> GetPagedByUserIdAsync(
            Guid userId,
            int pageNumber,
            int pageSize,
            CancellationToken cancellationToken = default);

        /// <summary>
        /// Advance the profile cursor through an event owned by the caller. A stale or repeated
        /// request is a successful no-op. Unknown and foreign events both return false.
        /// </summary>
        Task<bool> TryClearProfileThroughAsync(Guid userId, Guid throughEventId, CancellationToken cancellationToken);

        Task<IReadOnlyList<LoginHistory>> GetRecentFailedAttemptsAsync(
            Guid userId,
            TimeSpan timeWindow,
            CancellationToken cancellationToken = default);

        Task DeleteOldHistoryAsync(DateTime olderThan, CancellationToken cancellationToken = default);
    }
}
