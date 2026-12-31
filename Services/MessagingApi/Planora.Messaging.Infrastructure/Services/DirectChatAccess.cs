using Planora.GrpcContracts;
using Planora.Messaging.Application.Features.Chats;

namespace Planora.Messaging.Infrastructure.Services;

public sealed class DirectChatAccess(AuthService.AuthServiceClient auth, TodoService.TodoServiceClient todos)
    : IDirectChatAccess
{
    public async Task<IReadOnlyDictionary<Guid, Guid>> FriendshipsAsync(Guid user, CancellationToken token)
    {
        var response = await auth.GetFriendshipsAsync(new GetFriendshipsRequest { UserId = user.ToString("D") },
            deadline: DateTime.UtcNow.AddSeconds(4), cancellationToken: token);
        if (!response.SupportsAccessEpochs)
            throw new HttpRequestException("Auth does not support friendship epochs.");

        var grants = new Dictionary<Guid, Guid>();
        foreach (var item in response.Friendships)
        {
            var epoch = Guid.Empty;
            if (!Guid.TryParse(item.FriendId, out var friend) || friend == Guid.Empty || user == friend ||
                item.AccessEpoch.Length > 0 && (!Guid.TryParse(item.AccessEpoch, out epoch) || epoch == Guid.Empty) ||
                !grants.TryAdd(friend, epoch))
                throw new HttpRequestException("Invalid friendship response.");
        }
        return grants;
    }

    public async Task<IReadOnlyDictionary<Guid, string>> CardsAsync(Guid owner, Guid friend, Guid epoch,
        IReadOnlyList<Guid> taskIds, CancellationToken token)
    {
        var request = new ResolveChatTaskCardsRequest
        {
            OwnerId = owner.ToString("D"), FriendId = friend.ToString("D"),
            AccessEpoch = epoch == Guid.Empty ? "" : epoch.ToString("D")
        };
        request.TaskIds.AddRange(taskIds.Select(id => id.ToString("D")));
        var response = await todos.ResolveChatTaskCardsAsync(request, deadline: DateTime.UtcNow.AddSeconds(4),
            cancellationToken: token);
        var cards = new Dictionary<Guid, string>();
        foreach (var card in response.Cards)
            if (Guid.TryParse(card.TaskId, out var id) && taskIds.Contains(id))
                cards[id] = card.DisplayTitle;
        return cards;
    }
}
