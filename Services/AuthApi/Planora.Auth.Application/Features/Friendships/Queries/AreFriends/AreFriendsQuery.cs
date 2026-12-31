using Planora.BuildingBlocks.Application.Models;
using MediatR;

namespace Planora.Auth.Application.Features.Friendships.Queries.AreFriends
{
    public sealed record AreFriendsQuery(Guid UserId1, Guid UserId2,
        bool CheckAccessEpoch = false, Guid? ExpectedAccessEpoch = null) : IQuery<Result<bool>>;
}
