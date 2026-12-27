using Planora.Collaboration.Domain.Entities;

namespace Planora.Collaboration.Application.Services;

public enum TimelineAppendResult
{
    Added,
    TaskDeleted,
    SubtaskDeleted,
    AlreadyAdded,
    ActorErased
}

public interface IBranchTimeline
{
    /// <summary>Appends an entry and optionally stages its outbox events in the same transaction.</summary>
    Task<TimelineAppendResult> AppendAsync(Comment comment, CancellationToken cancellationToken,
        Func<CancellationToken, Task>? stageOutbox = null);

    /// <summary>The source actor is checked at commit time, never stored as the system author's ID.</summary>
    Task<TimelineAppendResult> AppendSystemAsync(Comment comment, Guid actorId, CancellationToken cancellationToken);

    Task DeleteTaskAsync(Guid taskId, Guid actorId, CancellationToken cancellationToken);
    Task DeleteSubtaskAsync(Guid taskId, Guid subtaskId, Guid actorId, CancellationToken cancellationToken);
}
