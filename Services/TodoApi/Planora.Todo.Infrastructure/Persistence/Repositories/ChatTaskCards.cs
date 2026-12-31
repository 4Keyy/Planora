using Planora.Todo.Application.Common;
using Planora.Todo.Application.Services;

namespace Planora.Todo.Infrastructure.Persistence.Repositories;

public sealed class ChatTaskCards(TodoDbContext db, IFriendshipService friends) : IChatTaskCards
{
    public async Task<IReadOnlyDictionary<Guid, string>> ResolveAsync(Guid owner, Guid friend, Guid? epoch,
        IReadOnlyList<Guid> taskIds, CancellationToken token)
    {
        if (owner == friend || owner == Guid.Empty || friend == Guid.Empty || taskIds.Count is 0 or > 50)
            return new Dictionary<Guid, string>();

        var accepted = epoch is Guid current
            ? await friends.AreFriendsInEpochAsync(owner, friend, current, token)
            : await friends.AreFriendsAsync(owner, friend, token);
        if (!accepted) return new Dictionary<Guid, string>();

        var requested = taskIds.ToArray();
        return await TodoStatisticsReader.VisibleRoots(db, owner)
            .Where(TodoAccessPolicy.VisibleToFriends(friend, [new FriendshipInfo(owner, null, epoch)]))
            .Where(t => requested.Contains(t.Id) && !db.UserTodoViewPreferences.Any(p =>
                p.TodoItemId == t.Id && p.ViewerId == friend && p.HiddenByViewer))
            .Select(t => new { t.Id, t.Title })
            .ToDictionaryAsync(t => t.Id, t => t.Title, token);
    }
}
