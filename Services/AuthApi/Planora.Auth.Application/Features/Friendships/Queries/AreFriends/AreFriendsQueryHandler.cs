using Planora.Auth.Application.Common.Interfaces;
using Planora.BuildingBlocks.Application.Models;
using MediatR;

namespace Planora.Auth.Application.Features.Friendships.Queries.AreFriends
{
    public sealed class AreFriendsQueryHandler : IRequestHandler<AreFriendsQuery, Result<bool>>
    {
        private readonly IFriendshipRepository _friendshipRepository;

        public AreFriendsQueryHandler(IFriendshipRepository friendshipRepository)
        {
            _friendshipRepository = friendshipRepository;
        }

        public async Task<Result<bool>> Handle(AreFriendsQuery request, CancellationToken cancellationToken)
        {
            var isFriend = await _friendshipRepository.AreFriendsAsync(
                request.UserId1, request.UserId2, cancellationToken);
            return Result.Success(isFriend);
        }
    }
}