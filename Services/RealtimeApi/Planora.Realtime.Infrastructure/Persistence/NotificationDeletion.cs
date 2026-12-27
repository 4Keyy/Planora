namespace Planora.Realtime.Infrastructure.Persistence;

// Values are persisted and also select the PostgreSQL advisory lock namespace.
internal enum NotificationDeletionScope
{
    Recipient = 1,
    Task = 2,
    Subtask = 3,
}

internal sealed class NotificationDeletion
{
    public NotificationDeletionScope Scope { get; init; }
    public Guid ScopeId { get; init; }

    // Reuse the durable two-column key without treating a child ID as globally unique.
    // The parent task lock serializes changes. Row deletion always checks both raw IDs.
    public static Guid SubtaskKey(Guid taskId, Guid childId)
    {
        Span<byte> pair = stackalloc byte[32];
        taskId.TryWriteBytes(pair);
        childId.TryWriteBytes(pair[16..]);
        return new Guid(System.Security.Cryptography.SHA256.HashData(pair).AsSpan(0, 16));
    }
}
