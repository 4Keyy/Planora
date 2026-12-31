namespace Planora.Messaging.Domain.Entities;

/// <summary>Minimal permanent barrier against delayed writes after account deletion.</summary>
public sealed class ErasedChatParticipant
{
    public Guid UserId { get; init; }
}

/// <summary>A new acceptance epoch starts an empty conversation. Empty epoch denotes a legacy grant.</summary>
public sealed class DirectChat
{
    public Guid Id { get; init; } = Guid.NewGuid();
    public Guid FirstId { get; init; }
    public Guid SecondId { get; init; }
    public Guid Epoch { get; init; }
    public long LastSeq { get; set; }
    public DateTime LastAtUtc { get; set; }
    public long FirstReadSeq { get; set; }
    public long SecondReadSeq { get; set; }
}

public sealed class DirectChatEntry
{
    public Guid Id { get; init; } = Guid.NewGuid();
    public Guid ChatId { get; init; }
    public Guid SenderId { get; init; }
    public Guid CommandId { get; init; }
    public long Seq { get; init; }
    public long? ReplyToSeq { get; init; }
    public long RootSeq { get; init; }
    public DateTime CreatedAtUtc { get; init; }
    public required string Body { get; set; }
    public Guid? TaskId { get; set; }
    public bool Deleted { get; set; }

    public void Erase()
    {
        Body = string.Empty;
        TaskId = null;
        Deleted = true;
    }
}
