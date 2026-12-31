namespace Planora.Todo.Domain.Entities;

/// <summary>A delayed command cannot re-create an erased journal, even with revision zero.</summary>
public sealed class ErasedFocusOwner
{
    public Guid OwnerId { get; init; }
}

/// <summary>One optimistic revision for all personal focus commands, including plan edits.</summary>
public sealed class FocusJournal
{
    public Guid OwnerId { get; init; }
    public long Revision { get; set; }
    public DateTime LastCommandUtc { get; set; }
}

public sealed class FocusSession
{
    public Guid Id { get; init; } = Guid.NewGuid();
    public Guid OwnerId { get; init; }
    public Guid TaskId { get; init; }
    public DateTime StartedAtUtc { get; init; }
    public DateTime? RunningSinceUtc { get; private set; }
    public DateTime? EndedAtUtc { get; private set; }
    public Guid? OpenOwnerId { get; private set; }

    public static FocusSession Start(Guid owner, Guid task, DateTime now) => new()
    {
        OwnerId = owner, OpenOwnerId = owner, TaskId = task, StartedAtUtc = now, RunningSinceUtc = now
    };

    public void Resume(DateTime now)
    {
        if (EndedAtUtc != null || RunningSinceUtc != null || now < StartedAtUtc)
            throw new InvalidOperationException("The focus session cannot resume.");
        RunningSinceUtc = now;
    }

    public void AbandonPending(DateTime now)
    {
        RunningSinceUtc = null;
        OpenOwnerId = null;
        EndedAtUtc = now < StartedAtUtc ? StartedAtUtc : now;
    }

    public FocusInterval? CloseSegment(DateTime now, bool stop)
    {
        if (EndedAtUtc != null || now < StartedAtUtc || RunningSinceUtc >= now)
            throw new InvalidOperationException("The focus interval has invalid boundaries.");
        FocusInterval? interval = null;
        if (RunningSinceUtc is DateTime start)
            interval = new FocusInterval { SessionId = Id, StartedAtUtc = start, EndedAtUtc = now };
        RunningSinceUtc = null;
        if (stop)
        {
            EndedAtUtc = now;
            OpenOwnerId = null;
        }
        return interval;
    }
}

public sealed class FocusInterval
{
    public Guid SessionId { get; init; }
    public DateTime StartedAtUtc { get; init; }
    public DateTime EndedAtUtc { get; init; }
}

public sealed class FocusReceipt
{
    public Guid OwnerId { get; init; }
    public Guid CommandId { get; init; }
    public required string Fingerprint { get; init; }
    public long Revision { get; init; }
    public DateTime AcceptedAtUtc { get; init; }
    public Guid? SessionId { get; init; }
    public Guid? PreviousSessionId { get; init; }
    public Guid? PlanId { get; init; }
}

public sealed class FocusPlan
{
    public Guid Id { get; init; } = Guid.NewGuid();
    public Guid OwnerId { get; init; }
    public DateOnly From { get; init; }
    public required string TimeZone { get; init; }
    public int OriginalCount { get; init; }
}

public sealed class FocusPlanItem
{
    public Guid PlanId { get; init; }
    public Guid TaskId { get; init; }
}
