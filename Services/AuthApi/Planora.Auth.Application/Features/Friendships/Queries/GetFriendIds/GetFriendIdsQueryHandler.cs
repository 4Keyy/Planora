using Planora.Auth.Application.Common.Interfaces;
using Planora.BuildingBlocks.Application.Models;
using MediatR;

namespace Planora.Auth.Application.Features.Friendships.Queries.GetFriendIds
{
    public sealed class GetFriendIdsQueryHandler : IRequestHandler<GetFriendIdsQuery, Result<List<Guid>>>
    {
        private readonly IFriendshipRepository _friendshipRepository;

        public GetFriendIdsQueryHandler(IFriendshipRepository friendshipRepository)
        {
            _friendshipRepository = friendshipRepository;
        }

        public async Task<Result<List<Guid>>> Handle(GetFriendIdsQuery request, CancellationToken cancellationToken)
        {
            var friendIds = await _friendshipRepository.GetFriendIdsAsync(request.UserId, cancellationToken);
            return Result.Success(friendIds.ToList());
        }
    }
}