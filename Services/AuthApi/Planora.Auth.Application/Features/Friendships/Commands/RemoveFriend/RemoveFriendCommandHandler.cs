using Planora.BuildingBlocks.Application.Models;
using Planora.Auth.Application.Common.Interfaces;
using Planora.Auth.Domain.Repositories;
using Planora.BuildingBlocks.Application.Outbox;
using System.Text.Json;
using Planora.BuildingBlocks.Application.Messaging.Events;

namespace Planora.Auth.Application.Features.Friendships.Commands.RemoveFriend
{
    public sealed class RemoveFriendCommandHandler : IRequestHandler<RemoveFriendCommand, Result>
    {
        private readonly IFriendshipRepository _friendshipRepository;
        private readonly IAuthUnitOfWork _unitOfWork;
        private readonly ICurrentUserService _currentUserService;
        private readonly IOutboxRepository _outbox;
        private readonly ILogger<RemoveFriendCommandHandler> _logger;

        public RemoveFriendCommandHandler(
            IFriendshipRepository friendshipRepository,
            IAuthUnitOfWork unitOfWork,
            ICurrentUserService currentUserService,
            IOutboxRepository outbox,
            ILogger<RemoveFriendCommandHandler> logger)
        {
            _friendshipRepository = friendshipRepository;
            _unitOfWork = unitOfWork;
            _currentUserService = currentUserService;
            _outbox = outbox;
            _logger = logger;
        }

        public async Task<Result> Handle(RemoveFriendCommand request, CancellationToken cancellationToken)
        {
            if (!_currentUserService.UserId.HasValue)
                return Result.Failure("AUTH_REQUIRED", "User context is not available");

            var userId = _currentUserService.UserId.Value;

            try
            {
                var accepted = await _friendshipRepository.GetAcceptedForRemovalAsync(
                    userId, request.FriendId, cancellationToken);
                if (accepted.Count == 0)
                {
                    var existing = await _friendshipRepository.GetFriendshipAsync(userId, request.FriendId, cancellationToken);
                    return existing is null
                        ? Result.Failure("FRIENDSHIP_NOT_FOUND", "Friendship not found")
                        : Result.Failure("NOT_FRIENDS", "Users are not friends");
                }

                foreach (var friendship in accepted)
                    friendship.Remove(userId);

                // One pair, one cleanup event. Both directions and the outbox row commit together.
                var removed = new FriendshipRemovedIntegrationEvent(userId, request.FriendId)
                {
                    AccessEpoch = Friendship.CurrentAccessEpoch(accepted)
                };
                await _outbox.StageAsync(new OutboxMessage(
                    typeof(FriendshipRemovedIntegrationEvent).AssemblyQualifiedName!,
                    JsonSerializer.Serialize(removed), removed.OccurredOn), cancellationToken);
                await _unitOfWork.SaveChangesAsync(cancellationToken);

                _logger.LogInformation("Friendship removed between {UserId} and {FriendId}", userId, request.FriendId);
                return Result.Success();
            }
            catch (Exception ex) when (ex is not OperationCanceledException || !cancellationToken.IsCancellationRequested)
            {
                _logger.LogError(ex, "Failed to remove friendship between {UserId} and {FriendId}", userId, request.FriendId);
                return Result.Failure("REMOVE_FAILED", "An error occurred processing your request");
            }
        }
    }
}
