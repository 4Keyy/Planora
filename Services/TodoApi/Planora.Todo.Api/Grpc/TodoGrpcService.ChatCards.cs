using Grpc.Core;
using Planora.GrpcContracts;

namespace Planora.Todo.Api.Grpc;

public partial class TodoGrpcService
{
    public override async Task<ResolveChatTaskCardsResponse> ResolveChatTaskCards(
        ResolveChatTaskCardsRequest request, ServerCallContext context)
    {
        if (_chatTaskCards == null)
            throw new RpcException(new global::Grpc.Core.Status(StatusCode.Unavailable, "Task cards unavailable."));
        if (!Guid.TryParse(request.OwnerId, out var owner) || !Guid.TryParse(request.FriendId, out var friend) ||
            request.TaskIds.Count is 0 or > 50 || request.TaskIds.Any(id => !Guid.TryParse(id, out _)) ||
            request.AccessEpoch.Length > 0 && !Guid.TryParse(request.AccessEpoch, out _))
            throw new RpcException(new global::Grpc.Core.Status(StatusCode.InvalidArgument, "Invalid task card request."));

        var cards = await _chatTaskCards.ResolveAsync(owner, friend,
            request.AccessEpoch.Length == 0 ? null : Guid.Parse(request.AccessEpoch),
            request.TaskIds.Select(Guid.Parse).Distinct().ToArray(), context.CancellationToken);
        var response = new ResolveChatTaskCardsResponse();
        foreach (var (task, title) in cards)
            response.Cards.Add(new ChatTaskCardModel { TaskId = task.ToString("D"), DisplayTitle = title });
        return response;
    }
}
