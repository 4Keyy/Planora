using Planora.BuildingBlocks.Application.Messaging;
using Planora.BuildingBlocks.Application.Messaging.Events;
using Planora.Collaboration.Domain.Repositories;

namespace Planora.Collaboration.Application.Features.IntegrationEvents
{
    /// <summary>
    /// Soft-deletes authored comments and removes copies of the deleted account's quotes in
    /// one save. A repeat delivery skips already deleted comments and detached replies.
    /// </summary>
    public sealed class UserDeletedEventConsumer : IIntegrationEventHandler<UserDeletedIntegrationEvent>
    {
        private readonly ICommentRepository _commentRepository;
        private readonly ILogger<UserDeletedEventConsumer> _logger;

        public UserDeletedEventConsumer(
            ICommentRepository commentRepository,
            ILogger<UserDeletedEventConsumer> logger)
        {
            _commentRepository = commentRepository;
            _logger = logger;
        }

        public async Task HandleAsync(UserDeletedIntegrationEvent @event, CancellationToken cancellationToken)
        {
            var affected = await _commentRepository.EraseAccountCommentsAsync(@event.UserId, cancellationToken);

            if (affected == 0)
            {
                _logger.LogInformation(
                    "No comments or quotes to clean up for deleted user {UserId}",
                    @event.UserId);
                return;
            }

            _logger.LogInformation(
                "Updated {Count} comment rows for deleted user {UserId}",
                affected, @event.UserId);
        }
    }
}
