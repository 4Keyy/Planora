namespace Planora.Todo.Application.Services
{
    public interface IFriendshipService
    {
        Task<IReadOnlyList<Guid>> GetFriendIdsAsync(Guid userId, CancellationToken cancellationToken = default);
        /// <summary>Fresh accepted friendships for materialized audiences; never cached.</summary>
        Task<IReadOnlyList<FriendshipInfo>> GetFriendshipsAsync(Guid userId, CancellationToken cancellationToken = default);
        /// <summary>Checks an unversioned legacy grant only. A new friendship cannot reactivate one.</summary>
        Task<bool> AreFriendsAsync(Guid userId1, Guid userId2, CancellationToken cancellationToken = default);
        Task<bool> AreFriendsInEpochAsync(Guid userId1, Guid userId2, Guid expectedEpoch, CancellationToken cancellationToken = default);
    }
}

