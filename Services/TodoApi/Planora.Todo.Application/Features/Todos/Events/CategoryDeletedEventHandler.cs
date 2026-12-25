using Planora.BuildingBlocks.Application.Messaging;
using Planora.BuildingBlocks.Application.Messaging.Events;
using Planora.Todo.Domain.Repositories;

namespace Planora.Todo.Application.Features.Todos.Events
{
    public sealed class CategoryDeletedEventHandler : IIntegrationEventHandler<CategoryDeletedIntegrationEvent>
    {
        private readonly ITodoRepository _todoRepository;
        private readonly ILogger<CategoryDeletedEventHandler> _logger;

        public CategoryDeletedEventHandler(
            ITodoRepository todoRepository,
            ILogger<CategoryDeletedEventHandler> logger)
        {
            _todoRepository = todoRepository;
            _logger = logger;
        }

        public async Task HandleAsync(CategoryDeletedIntegrationEvent @event, CancellationToken cancellationToken)
        {
            try
            {
                var (owned, shared) = await _todoRepository.ClearDeletedCategoryAsync(
                    @event.UserId, @event.CategoryId, cancellationToken);
                _logger.LogInformation(
                    "Cleared deleted category {CategoryId} from {OwnedCount} tasks and {SharedCount} viewer preferences",
                    @event.CategoryId, owned, shared);
            }
            catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
            {
                throw;
            }
            catch (Exception ex)
            {
                _logger.LogError(ex,
                    "Failed to update todos after category {CategoryId} deletion",
                    @event.CategoryId);
                throw;
            }
        }
    }
}

