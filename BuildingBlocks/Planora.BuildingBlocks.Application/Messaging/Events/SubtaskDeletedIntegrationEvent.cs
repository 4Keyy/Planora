namespace Planora.BuildingBlocks.Application.Messaging.Events
{
    /// <summary>
    /// A single subtask was deleted. Collaboration uses the parent and subtask IDs
    /// to remove the matching activity and mark replies to that child as deleted.
    /// Realtime removes notifications for that same pair and stops late deliveries.
    /// Legacy activity and notifications without a source ID survive even when titles match.
    /// Deleting the entire branch emits <see cref="TaskDeletedIntegrationEvent"/> instead.
    /// </summary>
    public sealed class SubtaskDeletedIntegrationEvent : IntegrationEvent
    {
        /// <summary>The parent task whose branch carries the announcement comments.</summary>
        public Guid ParentTaskId { get; init; }

        /// <summary>The source ID used to distinguish siblings in the parent branch.</summary>
        public Guid SubtaskId { get; init; }

        public Guid ActorId { get; init; }

        /// <summary>The title at deletion time, retained for event compatibility.</summary>
        public string Title { get; init; } = string.Empty;

        public SubtaskDeletedIntegrationEvent(Guid parentTaskId, Guid subtaskId, Guid actorId, string title)
        {
            ParentTaskId = parentTaskId;
            SubtaskId = subtaskId;
            ActorId = actorId;
            Title = title;
        }
    }
}
