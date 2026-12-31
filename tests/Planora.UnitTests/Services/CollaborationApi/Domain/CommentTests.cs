using Planora.BuildingBlocks.Domain.Exceptions;
using Planora.Collaboration.Domain.Entities;
using Planora.Collaboration.Domain.Enums;
using Planora.Collaboration.Domain.Events;

namespace Planora.UnitTests.Services.CollaborationApi.Domain;

public class CommentTests
{
    private static readonly Guid _taskId = Guid.NewGuid();
    private static readonly Guid _authorId = Guid.NewGuid();

    // ─── Create ───────────────────────────────────────────────────────────────

    [Fact]
    public void Markdown_PreservesIndentationAndLineBreaks_AndVersionsEachEdit()
    {
        var comment = Comment.Create(_taskId, _authorId, "Alice", "    https://example.org  \r\nnext\r", "markdown-v1");
        Assert.Equal("markdown-v1", comment.Format);
        Assert.Equal("    https://example.org  \nnext\n", comment.Content);
        Assert.Equal(0, comment.Revision);
        Assert.Null(comment.GetQuotePreview());
        comment.UpdateContent("    **literal**  ", _authorId);
        Assert.Equal("    **literal**  ", comment.Content);
        Assert.Equal(1, comment.Revision);
    }

    [Fact]
    public void Markdown_ValidatesNormalizedLength_AndRejectsUnknownFormats()
    {
        var content = new string('x', 1999) + "\r\n";
        var comment = Comment.Create(_taskId, _authorId, "Alice", content, "markdown-v1");
        Assert.Equal(2000, comment.Content.Length);
        Assert.Throws<InvalidValueObjectException>(() => comment.UpdateContent(content + "!", _authorId));
        Assert.Throws<InvalidValueObjectException>(() => Comment.Create(_taskId, _authorId, "Alice", "a", "unknown"));
        var plain = Comment.Create(_taskId, _authorId, "Alice", "   **plain**  ");
        Assert.Null(plain.Format);
        Assert.Equal("**plain**", plain.GetQuotePreview());
    }

    [Fact]
    public void Create_ShouldProduceValidComment()
    {
        var comment = Comment.Create(_taskId, _authorId, "Alice", "Hello world");

        Assert.NotEqual(Guid.Empty, comment.Id);
        Assert.Equal(_taskId, comment.TaskId);
        Assert.Equal(_authorId, comment.AuthorId);
        Assert.Equal("Alice", comment.AuthorName);
        Assert.Equal("Hello world", comment.Content);
        Assert.NotEqual(default, comment.CreatedAt);
        Assert.Null(comment.UpdatedAt);
        Assert.False(comment.IsEdited);
        Assert.False(comment.IsSystemComment);
        Assert.False(comment.IsGenesisComment);
        Assert.Contains(comment.DomainEvents,
            e => e is CommentAddedDomainEvent ev && ev.CommentId == comment.Id && ev.TaskId == _taskId);
    }

    [Fact]
    public void Create_ShouldTrimWhitespace()
    {
        var comment = Comment.Create(_taskId, _authorId, "  Bob  ", "  Hi  ");

        Assert.Equal("Bob", comment.AuthorName);
        Assert.Equal("Hi", comment.Content);
    }

    [Fact]
    public void Create_WithEmptyContent_ShouldThrow()
    {
        Assert.Throws<InvalidValueObjectException>(() =>
            Comment.Create(_taskId, _authorId, "Author", ""));
        Assert.Throws<InvalidValueObjectException>(() =>
            Comment.Create(_taskId, _authorId, "Author", "   "));
    }

    [Fact]
    public void Create_WithContentOver2000Chars_ShouldThrow()
    {
        var longContent = new string('x', 2001);
        Assert.Throws<InvalidValueObjectException>(() =>
            Comment.Create(_taskId, _authorId, "Author", longContent));
    }

    [Fact]
    public void Create_WithExactly2000Chars_ShouldSucceed()
    {
        var maxContent = new string('x', 2000);
        var comment = Comment.Create(_taskId, _authorId, "Author", maxContent);
        Assert.Equal(2000, comment.Content.Length);
    }

    [Fact]
    public void Create_WithEmptyAuthorName_ShouldThrow()
    {
        Assert.Throws<InvalidValueObjectException>(() =>
            Comment.Create(_taskId, _authorId, " ", "Valid content"));
    }

    [Fact]
    public void Create_WithEmptyTaskId_ShouldThrow()
    {
        Assert.Throws<InvalidValueObjectException>(() =>
            Comment.Create(Guid.Empty, _authorId, "Author", "Content"));
    }

    [Fact]
    public void Create_WithEmptyAuthorId_ShouldThrow()
    {
        Assert.Throws<InvalidValueObjectException>(() =>
            Comment.Create(_taskId, Guid.Empty, "Author", "Content"));
    }

    // ─── System / Genesis ───────────────────────────────────────────────────────

    [Fact]
    public void CreateSystem_ShouldMarkSystemAndRaiseNoDomainEvent()
    {
        var comment = Comment.CreateSystem(_taskId, "Alice created the task");

        Assert.True(comment.IsSystemComment);
        Assert.False(comment.IsGenesisComment);
        Assert.Equal(Guid.Empty, comment.AuthorId);
        Assert.Empty(comment.DomainEvents);
    }

    [Fact]
    public void SystemActivity_WithoutActorId_CannotReintroduceAnUnlinkedNameOnReplay()
    {
        var source = Guid.NewGuid();
        var child = Guid.NewGuid();
        Comment Replay() => Comment.CreateSystemActivity(_taskId, Guid.Empty, "Old actor",
            "completed a subtask: Draft", source, child);

        var first = Replay();
        first.RemoveSystemActor(_authorId);
        var replay = Replay();

        Assert.Equal("Someone completed a subtask: Draft", first.Content);
        Assert.Equal(first.Content, replay.Content);
        Assert.Equal(first.Id, replay.Id);
        Assert.Equal(child, replay.SourceSubtaskId);
        Assert.Null(replay.SystemActorId);
        Assert.Null(replay.SystemActorNameLength);
    }

    [Fact]
    public void SystemActivity_ErasureOnlyRemovesTheLinkedPrefixOnce()
    {
        const string activity = "completed a subtask: Same 🧪";
        var entry = Comment.CreateSystemActivity(_taskId, _authorId, " Same 🧪 ", activity, Guid.NewGuid());
        entry.RemoveSystemActor(Guid.NewGuid());
        Assert.Equal($"Same 🧪 {activity}", entry.Content);
        Assert.Equal(_authorId, entry.SystemActorId);

        entry.RemoveSystemActor(_authorId);
        entry.RemoveSystemActor(_authorId);
        Assert.Equal($"Someone {activity}", entry.Content);
        Assert.Null(entry.SystemActorId);
        Assert.Null(entry.SystemActorNameLength);
    }

    // Note: the genesis comment (task description) is no longer a stored Comment — it is the
    // single-source-of-truth TodoItem.Description, synthesised into the timeline on read. The
    // former CreateGenesis / UpdateGenesisContent domain methods were removed with that change.

    // ─── UpdateContent ────────────────────────────────────────────────────────

    [Fact]
    public void UpdateContent_ByAuthor_ShouldUpdateAndMarkModified()
    {
        var comment = Comment.Create(_taskId, _authorId, "Alice", "Original");

        comment.UpdateContent("Updated content", _authorId);

        Assert.Equal("Updated content", comment.Content);
        Assert.NotNull(comment.UpdatedAt);
        Assert.Equal(_authorId, comment.UpdatedBy);
    }

    [Fact]
    public void UpdateContent_ByNonAuthor_ShouldThrowForbidden()
    {
        var comment = Comment.Create(_taskId, _authorId, "Alice", "Original");

        Assert.Throws<ForbiddenException>(() =>
            comment.UpdateContent("Hacked content", Guid.NewGuid()));
    }

    [Fact]
    public void UpdateContent_WithContentOver2000Chars_ShouldThrow()
    {
        var comment = Comment.Create(_taskId, _authorId, "Alice", "Original");
        var longContent = new string('x', 2001);

        Assert.Throws<InvalidValueObjectException>(() =>
            comment.UpdateContent(longContent, _authorId));
    }

    // ─── Replies ──────────────────────────────────────────────────────────────

    [Fact]
    public void CreateReply_ShouldCarryTargetSnapshot()
    {
        var targetId = Guid.NewGuid();
        var targetAuthor = Guid.NewGuid();

        var reply = Comment.CreateReply(
            _taskId, _authorId, "Alice", "Sounds good",
            ReplyTargetType.Comment, targetId, targetAuthor, "  Bob  ", "Quoted text");

        Assert.True(reply.IsReply);
        Assert.Equal(ReplyTargetType.Comment, reply.ReplyToType);
        Assert.Equal(targetId, reply.ReplyToId);
        Assert.Equal(targetAuthor, reply.ReplyToAuthorId);
        Assert.Equal("Bob", reply.ReplyToAuthorName);
        Assert.Equal("Quoted text", reply.ReplyToPreview);
        Assert.False(reply.ReplyToDeleted);
        // A reply is still a regular comment underneath — domain event included.
        Assert.Contains(reply.DomainEvents, e => e is CommentAddedDomainEvent);
    }

    [Fact]
    public void CreateReply_WithEmptyTargetId_ShouldThrow()
    {
        Assert.Throws<InvalidValueObjectException>(() =>
            Comment.CreateReply(
                _taskId, _authorId, "Alice", "x",
                ReplyTargetType.Comment, Guid.Empty, Guid.NewGuid(), "Bob", "q"));
    }

    [Theory]
    [InlineData(297, "😀xyz", "😀…")]
    [InlineData(298, "😀x", "…")]
    [InlineData(298, "😀", "😀")]
    [InlineData(299, "😀", "…")]
    [InlineData(297, " 😀x", "…")]
    public void TruncatePreview_KeepsCompleteUnicodeScalarsAtTheLimit(int prefixLength, string tail, string expected)
    {
        var prefix = new string('a', prefixLength);
        var preview = Comment.TruncatePreview(prefix + tail);
        Assert.Equal(prefix + expected, preview);
        Assert.Equal(preview, Comment.TruncatePreview(preview));
    }

    [Fact]
    public void TruncatePreview_ShouldFlattenNewlinesAndCapLength()
    {
        var multiline = "first line\r\nsecond line\n\nthird";
        Assert.Equal("first line second line third", Comment.TruncatePreview(multiline));

        var oversized = new string('a', Comment.ReplyPreviewMaxLength + 50);
        var truncated = Comment.TruncatePreview(oversized)!;
        Assert.Equal(Comment.ReplyPreviewMaxLength, truncated.Length);
        Assert.EndsWith("…", truncated);

        Assert.Null(Comment.TruncatePreview("   "));
        Assert.Null(Comment.TruncatePreview(null));
    }

    [Fact]
    public void MarkReplyTargetDeleted_ShouldFlagWithoutTouchingUpdatedAt()
    {
        var reply = Comment.CreateReply(
            _taskId, _authorId, "Alice", "x",
            ReplyTargetType.Subtask, Guid.NewGuid(), Guid.NewGuid(), "Bob", "Step title");

        reply.MarkReplyTargetDeleted();

        Assert.True(reply.ReplyToDeleted);
        // Not an author edit: the timeline must never show "edited" because of the cascade.
        Assert.Null(reply.UpdatedAt);
        Assert.False(reply.IsEdited);
    }

    [Fact]
    public void MarkReplyTargetDeleted_OnPlainComment_ShouldThrow()
    {
        var comment = Comment.Create(_taskId, _authorId, "Alice", "plain");
        Assert.Throws<InvalidValueObjectException>(() => comment.MarkReplyTargetDeleted());
    }

    // ─── SoftDelete ───────────────────────────────────────────────────────────

    [Fact]
    public void MarkAsDeleted_ShouldSetIsDeletedAndTimestamp()
    {
        var comment = Comment.Create(_taskId, _authorId, "Alice", "Hello");
        var deleterId = Guid.NewGuid();

        comment.MarkAsDeleted(deleterId);

        Assert.True(comment.IsDeleted);
        Assert.NotNull(comment.DeletedAt);
        Assert.Equal(deleterId, comment.DeletedBy);
    }
}
