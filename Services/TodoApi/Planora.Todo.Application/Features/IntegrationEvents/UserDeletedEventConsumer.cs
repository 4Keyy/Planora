using Planora.BuildingBlocks.Application.Messaging;
using Planora.BuildingBlocks.Application.Messaging.Events;
using Planora.Todo.Domain.Repositories;
using Planora.Todo.Application.Features.Focus;

namespace Planora.Todo.Application.Features.IntegrationEvents
{
    /// <summary>
    /// Soft-deletes all todos owned by a user when that user is permanently deleted in AuthApi.
    /// Prevents orphaned todos from accumulating in the database after account deletion.
    /// </summary>
    public sealed class UserDeletedEventConsumer : IIntegrationEventHandler<UserDeletedIntegrationEvent>
    {
        private readonly ITodoRepository _todoRepository;
        private readonly IUnitOfWork _unitOfWork;
        private readonly ILogger<UserDeletedEventConsumer> _logger;
        private readonly IFocusLifecycle? _focus;

        public UserDeletedEventConsumer(
            ITodoRepository todoRepository,
            IUnitOfWork unitOfWork,
            ILogger<UserDeletedEventConsumer> logger,
            IFocusLifecycle? focus = null)
        {
            _focus = focus;
            _todoRepository = todoRepository;
            _unitOfWork = unitOfWork;
            _logger = logger;
        }

        public async Task HandleAsync(UserDeletedIntegrationEvent @event, CancellationToken cancellationToken)
        {
            try
            {
                // Tracked soft-delete so the xmin concurrency token is captured; the previous
                // AsNoTracking load + Update issued `WHERE xmin = 0` and silently cleaned up nothing.
                var affected = await _todoRepository.SoftDeleteByUserIdAsync(
                    @event.UserId, @event.UserId, cancellationToken);

                // What the account left on other people's tasks — the shares naming it, its worker
                // rows, its per-viewer preferences. Deleting an account emits no FriendshipRemoved, so
                // nothing else removes them: they stayed for good as a deleted person's data.
                var leftOnOthers = await _todoRepository.RemoveUserFromOthersTodosAsync(
                    @event.UserId, cancellationToken);

                if (affected == 0 && leftOnOthers == 0 && _focus == null)
                {
                    _logger.LogInformation(
                        "No todos found for deleted user {UserId} — nothing to clean up",
                        @event.UserId);
                    return;
                }

                if (_focus != null)
                    await _focus.SaveDeletedOwnerAsync(@event.UserId, cancellationToken);
                else
                    await _unitOfWork.SaveChangesAsync(cancellationToken);

                _logger.LogInformation(
                    "Soft-deleted {Count} todos and removed {Left} share/worker/preference rows for deleted user {UserId}",
                    affected,
                    leftOnOthers,
                    @event.UserId);
            }
            catch (Exception ex)
            {
                _logger.LogError(ex,
                    "Failed to soft-delete todos for deleted user {UserId}",
                    @event.UserId);
                throw;
            }
        }
    }
}
