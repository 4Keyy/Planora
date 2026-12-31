using System.Text.Json.Serialization;
using Planora.BuildingBlocks.Application.Context;
using Planora.BuildingBlocks.Domain;

namespace Planora.Messaging.Application.Features.Chats;

public sealed record ChatSummary(Guid FriendId, long LastSeq, DateTime LastAtUtc, long Unread);
public sealed record ChatIndex(IReadOnlyList<ChatSummary> Items, string? NextCursor);
public sealed record ChatCard(Guid Id, string DisplayTitle);
public sealed record ChatItem(Guid Id, long Seq, Guid SenderId, string Body, DateTime CreatedAtUtc,
    long? ReplyToSeq, long RootSeq, string Kind, ChatCard? Task, bool Deleted);
public sealed record ChatPage(IReadOnlyList<ChatItem> Items, bool HasMore, long LastSeq, long ReadThroughSeq, string Context);
public sealed record ChatContext(string Context);

[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record SendChat([property: JsonRequired] Guid CommandId, string Body = "",
    long? ReplyToSeq = null, Guid? TaskId = null);

[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record ChatRead([property: JsonRequired] long ThroughSeq);
public sealed record ChatSent(Guid Id, long Seq, bool Replayed);
public sealed record ChatReadAck(long ReadThroughSeq);
public enum ChatOperation { List, History, Send, Read, Delete, Context }

// Private message content, cards and opaque cursors must not appear in debug request/response payloads.
public sealed record ChatRequest(ChatOperation Operation, Guid FriendId = default, int Limit = 30,
    long? BeforeSeq = null, long? AfterSeq = null, long? ThreadSeq = null, long? Sequence = null,
    [property: JsonIgnore] string? Cursor = null,
    [property: JsonIgnore] SendChat? Send = null,
    [property: JsonIgnore] string? Context = null) : IRequest<Result<ChatEnvelope>>;
public sealed record ChatEnvelope([property: JsonIgnore] object? Data);

public sealed class ChatRequestValidator : AbstractValidator<ChatRequest>
{
    public const long MaxSeq = 9_007_199_254_740_991L;

    public ChatRequestValidator()
    {
        RuleFor(r => r.Limit).InclusiveBetween(1, 50);
        RuleFor(r => r).Must(r => r.Operation == ChatOperation.List || r.FriendId != Guid.Empty)
            .WithMessage("A friend is required.");
        RuleFor(r => r).Must(r =>
            r.BeforeSeq is null or > 0 and <= MaxSeq && r.AfterSeq is null or >= 0 and <= MaxSeq &&
            r.ThreadSeq is null or > 0 and <= MaxSeq && !(r.BeforeSeq.HasValue && r.AfterSeq.HasValue) &&
            (r.Operation is not (ChatOperation.Read or ChatOperation.Delete) || r.Sequence is > 0 and <= MaxSeq))
            .WithMessage("Invalid chat sequence.");
        RuleFor(r => r.Send).Must((request, send) => request.Operation != ChatOperation.Send ||
            send != null && send.CommandId != Guid.Empty && send.Body is { Length: <= 2000 } &&
            !send.Body.Contains('\0') && send.TaskId != Guid.Empty &&
            (send.TaskId.HasValue || !string.IsNullOrWhiteSpace(send.Body)) &&
            send.ReplyToSeq is null or > 0 and <= MaxSeq).WithMessage("Invalid message.");
    }
}

public interface IDirectChatAccess
{
    Task<IReadOnlyDictionary<Guid, Guid>> FriendshipsAsync(Guid user, CancellationToken token);
    Task<IReadOnlyDictionary<Guid, string>> CardsAsync(Guid owner, Guid friend, Guid epoch,
        IReadOnlyList<Guid> taskIds, CancellationToken token);
}

public interface IDirectChatStore
{
    Task<Result<ChatEnvelope>> ExecuteAsync(Guid user, ChatRequest request, CancellationToken token);
}

public sealed class ChatHandler(IDirectChatStore store, ICurrentUserContext user)
    : IRequestHandler<ChatRequest, Result<ChatEnvelope>>
{
    public Task<Result<ChatEnvelope>> Handle(ChatRequest request, CancellationToken cancellationToken)
    {
        if (!user.IsAuthenticated || user.UserId == Guid.Empty)
            return Task.FromResult(Result<ChatEnvelope>.Failure(Error.Unauthorized("CHAT_SIGN_IN", "Sign in to use chats.")));
        return store.ExecuteAsync(user.UserId, request, cancellationToken);
    }
}
