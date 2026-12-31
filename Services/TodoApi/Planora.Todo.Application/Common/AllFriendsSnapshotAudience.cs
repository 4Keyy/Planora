using Planora.Todo.Application.Services;
using Planora.Todo.Domain.Entities;

namespace Planora.Todo.Application.Common;

/// <summary>Builds materialised All friends audiences from uncached, accepted friendship records.</summary>
public static class AllFriendsSnapshotAudience
{
    public static Guid[] Current(IReadOnlyList<FriendshipInfo> friendships, IEnumerable<Guid>? existingShares = null) =>
        friendships.Select(friend => friend.FriendId)
            .Concat(existingShares ?? Array.Empty<Guid>())
            .Where(id => id != Guid.Empty).Distinct().ToArray();

    public static IReadOnlyDictionary<Guid, Guid?> Epochs(IReadOnlyList<FriendshipInfo> friendships) =>
        friendships.GroupBy(friend => friend.FriendId)
            .ToDictionary(group => group.Key, group => group.Select(friend => friend.AccessEpoch).Distinct().Single());

    public static Guid[] ForLegacy(TodoItem todo, IReadOnlyList<FriendshipInfo> friendships) =>
        Current(friendships.Where(friend => friend.AccessEpoch == null &&
                (friend.AcceptedAt == null || friend.AcceptedAt <= todo.CreatedAt)).ToArray(),
            todo.SharedWith.Select(share => share.SharedWithUserId));
}
