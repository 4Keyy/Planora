using Planora.Realtime.Domain.Entities;
using Planora.Realtime.Application.Response;

namespace Planora.Realtime.Application.Interfaces;

/// <summary>
/// Write side of the notification log. The durable implementation persists before fan-out and
/// deduplicates on <see cref="Notification.SourceEventId"/> while the row exists.
/// </summary>
public interface INotificationStore
{
    /// <summary>
    /// Commits the notification and a pending dispatch, or resumes the original pending dispatch.
    /// Returns null for a closed dispatch, a legacy duplicate, or a deleted recipient or task.
    /// </summary>
    Task<NotificationPayload?> PreparePushAsync(Notification notification, CancellationToken cancellationToken = default);

    /// <summary>Close a pending dispatch after SignalR accepted the send.</summary>
    Task CompletePushAsync(Guid notificationId, Guid userId, CancellationToken cancellationToken = default);

    /// <summary>
    /// Marks the task deleted and hard-deletes its notifications and delivery rows atomically.
    /// Idempotent. Returns the number of notification rows removed by the completed attempt.
    /// </summary>
    Task<int> DeleteByTaskIdAsync(Guid taskId, CancellationToken cancellationToken = default);

    /// <summary>Remove and prevent delivery for exactly one child of this parent task.</summary>
    Task<int> DeleteBySubtaskAsync(Guid parentTaskId, Guid subtaskId, CancellationToken cancellationToken = default);

    /// <summary>
    /// Marks the recipient deleted and hard-deletes their notifications and delivery rows atomically.
    /// Idempotent. Returns the number of notification rows removed by the completed attempt.
    /// </summary>
    Task<int> DeleteByUserIdAsync(Guid userId, CancellationToken cancellationToken = default);
}
