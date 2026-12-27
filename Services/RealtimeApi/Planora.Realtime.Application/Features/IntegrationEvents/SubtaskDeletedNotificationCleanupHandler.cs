using Planora.BuildingBlocks.Application.Messaging;
using Planora.BuildingBlocks.Application.Messaging.Events;
using Planora.Realtime.Application.Interfaces;

namespace Planora.Realtime.Application.Features.IntegrationEvents;

public sealed class SubtaskDeletedNotificationCleanupHandler(
    INotificationStore store,
    ILogger<SubtaskDeletedNotificationCleanupHandler> logger) : IIntegrationEventHandler<SubtaskDeletedIntegrationEvent>
{
    public async Task HandleAsync(SubtaskDeletedIntegrationEvent @event, CancellationToken cancellationToken = default)
    {
        var removed = await store.DeleteBySubtaskAsync(@event.ParentTaskId, @event.SubtaskId, cancellationToken);
        if (removed > 0)
            logger.LogInformation("Removed {Count} notifications for subtask {SubtaskId} in task {TaskId}",
                removed, @event.SubtaskId, @event.ParentTaskId);
    }
}
