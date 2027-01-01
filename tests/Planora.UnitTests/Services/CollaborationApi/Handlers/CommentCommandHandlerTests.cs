using System.Text.Json;
using Planora.BuildingBlocks.Application.Context;
using Planora.BuildingBlocks.Application.Messaging.Events;
using Planora.BuildingBlocks.Application.Outbox;
using Planora.BuildingBlocks.Domain.Exceptions;
using Planora.BuildingBlocks.Domain.Interfaces;
using Planora.Collaboration.Application.Features.Comments.Commands.AddComment;
using Planora.Collaboration.Application.Features.Comments.Commands.DeleteComment;
using Planora.Collaboration.Application.Features.Comments.Commands.UpdateComment;
using Planora.Collaboration.Application.Services;
using Planora.Collaboration.Domain.Entities;
using Planora.Collaboration.Domain.Repositories;
using Moq;

namespace Planora.UnitTests.Services.CollaborationApi.Handlers;

/// <summary>
/// Behavioural coverage for the comment command handlers. Mirrors the access matrix the
/// former TodoApi handlers enforced, now delegated to <see cref="ITaskAccessService"/>.
/// </summary>
public sealed class CommentCommandHandlerTests
{
    // ─── AddComment ─────────────────────────────────────────────────────────────

    [Fact]
    public async Task DotIsBoundToTheRequesterAndCannotBeEditedThroughTheOrdinaryRoute()
    {
        var f = new Fixture();
        f.GrantAccess(f.UserId);
        var requestId = Guid.NewGuid();
        var post = new AddCommentCommand(f.TaskId, "Done", DotRequestId: requestId);
        var dto = (await f.AddHandler().Handle(post, default)).Value!;
        Assert.Equal(f.UserId, dto.Agent!.RequestedById);
        Assert.Equal("planora.dot", dto.Agent.Id);
        Assert.True(dto.Agent.Verified);
        var row = Comment.Create(f.TaskId, f.UserId, "Me", "Done");
        row.AttributeToDot(requestId);
        f.Comments.Setup(x => x.GetByIdAsync(row.Id, It.IsAny<CancellationToken>())).ReturnsAsync(row);
        var edit = new UpdateCommentCommand(f.TaskId, row.Id, "Changed", "plain", 0);
        await Assert.ThrowsAsync<ForbiddenException>(() => f.UpdateHandler().Handle(edit, default));
        Assert.Equal("Done", row.Content);
        var updated = (await f.UpdateHandler().Handle(edit with { IsDot = true }, default)).Value!;
        Assert.Equal(1, updated.Revision);
        Assert.Equal(f.UserId, updated.Agent!.RequestedById);
        f.DenyAccess();
        await Assert.ThrowsAsync<ForbiddenException>(() => f.AddHandler().Handle(post, default));
    }

    [Fact]
    public async Task Markdown_RepliesPreserveSourceWithoutCopyingQuotedUrlsIntoSnapshots()
    {
        var fixture = new Fixture();
        fixture.GrantAccess(fixture.UserId);
        var quoted = Comment.Create(fixture.TaskId, Guid.NewGuid(), "Ada", "[Guide](https://example.org/doc?q=private)", Comment.MarkdownV1);
        fixture.Comments.Setup(x => x.GetByIdAsync(quoted.Id, It.IsAny<CancellationToken>())).ReturnsAsync(quoted);
        var result = await fixture.AddHandler().Handle(
            new AddCommentCommand(fixture.TaskId, "    example  \r\nnext", "comment", quoted.Id, Comment.MarkdownV1),
            CancellationToken.None);
        Assert.True(result.IsSuccess);
        Assert.Equal("    example  \nnext", result.Value!.Content);
        Assert.Equal(Comment.MarkdownV1, result.Value.Format);
        Assert.Equal(0, result.Value.Revision);
        Assert.Null(result.Value.ReplyToPreview);
        Assert.False(result.Value.ReplyToDeleted);
    }

    [Fact]
    public async Task Markdown_RejectsLegacyDowngradeAndStaleRevisionsBeforeWriting()
    {
        var fixture = new Fixture();
        fixture.GrantAccess(fixture.UserId);
        var row = Comment.Create(fixture.TaskId, fixture.UserId, "Me", "**text**", Comment.MarkdownV1);
        fixture.Comments.Setup(x => x.GetByIdAsync(row.Id, It.IsAny<CancellationToken>())).ReturnsAsync(row);
        var handler = fixture.UpdateHandler();
        var legacy = new UpdateCommentCommand(fixture.TaskId, row.Id, "changed");
        var current = legacy with { Content = "    code  ", Format = Comment.MarkdownV1, ExpectedRevision = 0 };
        foreach (var request in new[] { legacy, current with { Format = Comment.Plain }, current with { ExpectedRevision = null } })
            Assert.Equal("COMMENT_REVISION_CONFLICT", (await handler.Handle(request, default)).Error!.Code);
        Assert.Empty(fixture.OutboxMessages);
        var result = await handler.Handle(current, default);
        Assert.Equal(1, result.Value!.Revision);
        Assert.Equal(Comment.MarkdownV1, result.Value.Format);
        Assert.Equal("    code  ", result.Value.Content);
        var stale = await handler.Handle(current with { Content = "stale" }, default);
        Assert.Equal("COMMENT_REVISION_CONFLICT", stale.Error!.Code);
        Assert.Equal("    code  ", row.Content);
        Assert.Single(fixture.OutboxMessages);
    }

    [Fact]
    public void CommentValidators_CheckFormatAndLengthAfterNewlineNormalization()
    {
        var text = new string('a', 1999) + "\r\n";
        var add = new AddCommentCommand(Guid.NewGuid(), text, Format: Comment.MarkdownV1);
        var edit = new UpdateCommentCommand(add.TaskId, Guid.NewGuid(), text, Comment.MarkdownV1, 0);
        var createValidator = new AddCommentCommandValidator();
        var editValidator = new UpdateCommentCommandValidator();
        Assert.True(createValidator.Validate(add).IsValid);
        Assert.True(editValidator.Validate(edit).IsValid);
        Assert.False(createValidator.Validate(add with { Format = "unsupported" }).IsValid);
        Assert.False(editValidator.Validate(edit with { Content = text + "x" }).IsValid);
        Assert.False(editValidator.Validate(edit with { ExpectedRevision = -1 }).IsValid);
    }

    [Theory]
    [InlineData(null)]
    [InlineData(Comment.Plain)]
    [InlineData(Comment.MarkdownV1)]
    public void CommentValidators_RejectEmbeddedNullButAllowItsLiteralEscape(string? format)
    {
        const string invalid = "first\r\ncode\0sample";
        const string valid = "first\r\ncode\\u0000sample";
        var add = new AddCommentCommand(Guid.NewGuid(), invalid, Format: format);
        var edit = new UpdateCommentCommand(add.TaskId, Guid.NewGuid(), invalid, format, 0);
        var createValidator = new AddCommentCommandValidator();
        var editValidator = new UpdateCommentCommandValidator();

        Assert.Equal(nameof(add.Content), Assert.Single(createValidator.Validate(add).Errors).PropertyName);
        Assert.Equal(nameof(edit.Content), Assert.Single(editValidator.Validate(edit).Errors).PropertyName);
        Assert.True(createValidator.Validate(add with { Content = valid }).IsValid);
        Assert.True(editValidator.Validate(edit with { Content = valid }).IsValid);
    }

    [Fact]
    public async Task EditReplyToDeletedTarget_DoesNotReturnTheStoredPreview()
    {
        var fixture = new Fixture();
        fixture.GrantAccess(fixture.UserId);
        var reply = Comment.CreateReply(
            fixture.TaskId, fixture.UserId, "Me", "reply",
            Planora.Collaboration.Domain.Enums.ReplyTargetType.Comment,
            Guid.NewGuid(), Guid.NewGuid(), "Ada", "stale snapshot");
        fixture.Comments.Setup(x => x.GetByIdAsync(reply.Id, It.IsAny<CancellationToken>())).ReturnsAsync(reply);
        var result = await fixture.UpdateHandler().Handle(
            new UpdateCommentCommand(fixture.TaskId, reply.Id, "edited"), default);
        Assert.True(result.Value!.ReplyToDeleted);
        Assert.Null(result.Value.ReplyToPreview);
    }

    [Fact]
    [Trait("TestType", "Functional")]
    public async Task AddComment_WithAccess_PersistsAndFansOutNotifications()
    {
        var fixture = new Fixture();
        var owner = Guid.NewGuid();
        var author = fixture.UserId;
        fixture.GrantAccess(owner, participants: new[] { owner, author, Guid.NewGuid() });

        var result = await fixture.AddHandler().Handle(
            new AddCommentCommand(fixture.TaskId, "Hello team"), CancellationToken.None);

        Assert.True(result.IsSuccess);
        Assert.Equal("Hello team", result.Value!.Content);
        Assert.True(result.Value.IsOwn);
        fixture.Timeline.Verify(x => x.AppendAsync(It.IsAny<Comment>(), It.IsAny<CancellationToken>(),
            It.IsAny<Func<CancellationToken, Task>>()), Times.Once);
        // Two participant notifications (owner + 1 other, author excluded) plus the live-sync
        // branch event that pushes the new message to anyone viewing the branch = 3 outbox writes.
        fixture.Outbox.Verify(x => x.StageAsync(It.IsAny<OutboxMessage>(), It.IsAny<CancellationToken>()), Times.Exactly(3));
    }

    [Fact]
    [Trait("TestType", "Security")]
    public async Task AddComment_WithoutAccess_ThrowsForbidden()
    {
        var fixture = new Fixture();
        fixture.DenyAccess();

        await Assert.ThrowsAsync<ForbiddenException>(() =>
            fixture.AddHandler().Handle(new AddCommentCommand(fixture.TaskId, "x"), CancellationToken.None));

        fixture.Timeline.Verify(x => x.AppendAsync(It.IsAny<Comment>(), It.IsAny<CancellationToken>(),
            It.IsAny<Func<CancellationToken, Task>>()), Times.Never);
    }

    [Fact]
    [Trait("TestType", "Security")]
    public async Task AddComment_OnMissingTask_ThrowsNotFound()
    {
        var fixture = new Fixture();
        fixture.TaskDoesNotExist();

        await Assert.ThrowsAsync<EntityNotFoundException>(() =>
            fixture.AddHandler().Handle(new AddCommentCommand(fixture.TaskId, "x"), CancellationToken.None));
    }

    [Fact]
    public async Task AddComment_WhenTimelineWasDeletedAfterAccessCheck_ThrowsNotFoundWithoutOutboxWrites()
    {
        var fixture = new Fixture();
        fixture.GrantAccess(owner: Guid.NewGuid());
        fixture.Timeline.Setup(x => x.AppendAsync(It.IsAny<Comment>(), It.IsAny<CancellationToken>(),
                It.IsAny<Func<CancellationToken, Task>>()))
            .ReturnsAsync(TimelineAppendResult.TaskDeleted);

        await Assert.ThrowsAsync<EntityNotFoundException>(() =>
            fixture.AddHandler().Handle(new AddCommentCommand(fixture.TaskId, "Late comment"), CancellationToken.None));

        Assert.Empty(fixture.OutboxMessages);
    }

    // ─── AddComment: replies ────────────────────────────────────────────────────

    [Fact]
    [Trait("TestType", "Functional")]
    public async Task AddComment_ReplyToComment_SnapshotsTargetAndNotifiesQuotedAuthor()
    {
        var fixture = new Fixture();
        var owner = Guid.NewGuid();
        var quotedAuthor = Guid.NewGuid();
        fixture.GrantAccess(owner, participants: new[] { owner, fixture.UserId, quotedAuthor });

        var target = Comment.Create(fixture.TaskId, quotedAuthor, "Anna M", "Original message text");
        fixture.Comments.Setup(x => x.GetByIdAsync(target.Id, It.IsAny<CancellationToken>())).ReturnsAsync(target);

        var result = await fixture.AddHandler().Handle(
            new AddCommentCommand(fixture.TaskId, "Agreed!", "comment", target.Id), CancellationToken.None);

        Assert.True(result.IsSuccess);
        var dto = result.Value!;
        Assert.Equal("comment", dto.ReplyToType);
        Assert.Equal(target.Id, dto.ReplyToId);
        Assert.Equal(quotedAuthor, dto.ReplyToAuthorId);
        Assert.Equal("Anna M", dto.ReplyToAuthorName);
        Assert.Equal("Original message text", dto.ReplyToPreview);
        Assert.All(fixture.OutboxMessages.Where(m => m.Type.Contains("NotificationEvent")),
            m => Assert.Null(JsonSerializer.Deserialize<NotificationEvent>(m.Content)!.SourceSubtaskId));
        Assert.False(dto.ReplyToDeleted);

        // Quoted author gets the dedicated reply notification; the other participant the generic one;
        // plus the live-sync branch event = 3 outbox writes. Qualify by message Type because the
        // comment notification type and the live-sync action now share the "comment.added" string.
        Assert.Equal(3, fixture.OutboxMessages.Count);
        Assert.Single(fixture.OutboxMessages, m => m.Type.Contains("NotificationEvent") && m.Content.Contains("comment.reply"));
        Assert.Single(fixture.OutboxMessages, m => m.Type.Contains("NotificationEvent") && m.Content.Contains("comment.added"));
        Assert.Single(fixture.OutboxMessages, m => m.Type.Contains("RealtimeSyncIntegrationEvent") && m.Content.Contains("comment.added"));
    }

    [Fact]
    [Trait("TestType", "Functional")]
    public async Task AddComment_ReplyToReply_IsAllowed_QuotesTheReplyItself()
    {
        var fixture = new Fixture();
        fixture.GrantAccess(owner: Guid.NewGuid());

        var firstAuthor = Guid.NewGuid();
        var existingReply = Comment.CreateReply(
            fixture.TaskId, firstAuthor, "First", "I answered already",
            Planora.Collaboration.Domain.Enums.ReplyTargetType.Comment,
            Guid.NewGuid(), Guid.NewGuid(), "Root", "root text");
        fixture.Comments.Setup(x => x.GetByIdAsync(existingReply.Id, It.IsAny<CancellationToken>()))
            .ReturnsAsync(existingReply);

        var result = await fixture.AddHandler().Handle(
            new AddCommentCommand(fixture.TaskId, "Chain it", "comment", existingReply.Id), CancellationToken.None);

        Assert.True(result.IsSuccess);
        Assert.Equal(existingReply.Id, result.Value!.ReplyToId);
        Assert.Equal("I answered already", result.Value.ReplyToPreview);
    }

    [Fact]
    [Trait("TestType", "Security")]
    public async Task AddComment_ReplyToCommentFromAnotherTask_ThrowsNotFound()
    {
        var fixture = new Fixture();
        fixture.GrantAccess(owner: Guid.NewGuid());

        var foreign = Comment.Create(Guid.NewGuid(), Guid.NewGuid(), "Other", "other branch");
        fixture.Comments.Setup(x => x.GetByIdAsync(foreign.Id, It.IsAny<CancellationToken>())).ReturnsAsync(foreign);

        await Assert.ThrowsAsync<EntityNotFoundException>(() =>
            fixture.AddHandler().Handle(
                new AddCommentCommand(fixture.TaskId, "x", "comment", foreign.Id), CancellationToken.None));

        fixture.Timeline.Verify(x => x.AppendAsync(It.IsAny<Comment>(), It.IsAny<CancellationToken>(),
            It.IsAny<Func<CancellationToken, Task>>()), Times.Never);
    }

    [Fact]
    [Trait("TestType", "Security")]
    public async Task AddComment_ReplyToSystemComment_IsRejected()
    {
        var fixture = new Fixture();
        fixture.GrantAccess(owner: Guid.NewGuid());

        var system = Comment.CreateSystem(fixture.TaskId, "X completed the task");
        fixture.Comments.Setup(x => x.GetByIdAsync(system.Id, It.IsAny<CancellationToken>())).ReturnsAsync(system);

        await Assert.ThrowsAsync<InvalidValueObjectException>(() =>
            fixture.AddHandler().Handle(
                new AddCommentCommand(fixture.TaskId, "x", "comment", system.Id), CancellationToken.None));
    }

    [Fact]
    [Trait("TestType", "Functional")]
    public async Task AddComment_ReplyToSubtask_ValidatesViaTodoAndSnapshotsTitle()
    {
        var fixture = new Fixture();
        var subtaskId = Guid.NewGuid();
        var subtaskAuthor = Guid.NewGuid();
        fixture.GrantAccess(owner: subtaskAuthor, participants: new[] { subtaskAuthor, fixture.UserId });
        fixture.Access.Setup(x => x.GetSubtaskBriefAsync(fixture.TaskId, subtaskId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new SubtaskBrief(true, "Collect the hiring numbers", subtaskAuthor));

        var result = await fixture.AddHandler().Handle(
            new AddCommentCommand(fixture.TaskId, "On it", "subtask", subtaskId), CancellationToken.None);

        Assert.True(result.IsSuccess);
        var dto = result.Value!;
        Assert.Equal("subtask", dto.ReplyToType);
        Assert.Equal(subtaskId, dto.ReplyToId);
        Assert.Equal(subtaskAuthor, dto.ReplyToAuthorId);
        Assert.Equal("Collect the hiring numbers", dto.ReplyToPreview);
        Assert.Single(fixture.OutboxMessages, m => m.Type.Contains("NotificationEvent") && m.Content.Contains("comment.reply"));
    }

    [Fact]
    [Trait("TestType", "Regression")]
    public async Task AddComment_OnlyTheDirectSubtaskReplyNotificationCarriesTheChildKey()
    {
        var fixture = new Fixture();
        var owner = Guid.NewGuid();
        var creator = Guid.NewGuid();
        var child = Guid.NewGuid();
        fixture.GrantAccess(owner, [owner, creator, fixture.UserId]);
        fixture.Access.Setup(x => x.GetSubtaskBriefAsync(fixture.TaskId, child, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new SubtaskBrief(true, "Draft", creator));

        var result = await fixture.AddHandler().Handle(
            new AddCommentCommand(fixture.TaskId, "Reply", "subtask", child), CancellationToken.None);

        Assert.True(result.IsSuccess);
        Assert.Equal(creator, result.Value!.ReplyToAuthorId);
        var notices = fixture.OutboxMessages.Where(m => m.Type == typeof(NotificationEvent).AssemblyQualifiedName)
            .Select(m => JsonSerializer.Deserialize<NotificationEvent>(m.Content)!).ToArray();
        Assert.Equal(2, notices.Length);
        var direct = Assert.Single(notices, n => n.Type == NotificationType.CommentReply);
        Assert.Equal(creator, direct.UserId);
        Assert.Equal(fixture.TaskId, direct.TaskId);
        Assert.Equal(child, direct.SourceSubtaskId);
        var general = Assert.Single(notices, n => n.Type == NotificationType.CommentAdded);
        Assert.Equal(owner, general.UserId);
        Assert.Equal(fixture.TaskId, general.TaskId);
        Assert.Null(general.SourceSubtaskId);
    }

    [Fact]
    [Trait("TestType", "Security")]
    public async Task AddComment_ReplyToMissingSubtask_ThrowsNotFound()
    {
        var fixture = new Fixture();
        var subtaskId = Guid.NewGuid();
        fixture.GrantAccess(owner: Guid.NewGuid());
        fixture.Access.Setup(x => x.GetSubtaskBriefAsync(fixture.TaskId, subtaskId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new SubtaskBrief(false, string.Empty, Guid.Empty));

        await Assert.ThrowsAsync<EntityNotFoundException>(() =>
            fixture.AddHandler().Handle(
                new AddCommentCommand(fixture.TaskId, "x", "subtask", subtaskId), CancellationToken.None));
    }

    // ─── DeleteComment ──────────────────────────────────────────────────────────

    [Fact]
    [Trait("TestType", "Security")]
    public async Task DeleteComment_SystemComment_ThrowsForbidden()
    {
        var fixture = new Fixture();
        var system = Comment.CreateSystem(fixture.TaskId, "X created the task");
        fixture.Comments.Setup(x => x.GetByIdAsync(system.Id, It.IsAny<CancellationToken>())).ReturnsAsync(system);

        var denied = await Assert.ThrowsAsync<ForbiddenException>(() =>
            fixture.DeleteHandler().Handle(new DeleteCommentCommand(fixture.TaskId, system.Id), CancellationToken.None));
        Assert.Equal("System event comments cannot be deleted", denied.Message);
        fixture.Access.Verify(x => x.CheckCommentAccessAsync(It.IsAny<Guid>(), It.IsAny<Guid>(), It.IsAny<CancellationToken>()), Times.Never);
    }

    [Fact]
    [Trait("TestType", "Functional")]
    public async Task DeleteComment_ByAuthor_SoftDeletes()
    {
        var fixture = new Fixture();
        var comment = Comment.Create(fixture.TaskId, fixture.UserId, "Me", "mine");
        fixture.Comments.Setup(x => x.GetByIdAsync(comment.Id, It.IsAny<CancellationToken>())).ReturnsAsync(comment);
        fixture.GrantAccess(owner: Guid.NewGuid());

        var result = await fixture.DeleteHandler().Handle(
            new DeleteCommentCommand(fixture.TaskId, comment.Id), CancellationToken.None);

        Assert.True(result.IsSuccess);
        Assert.True(comment.IsDeleted);
        fixture.Comments.Verify(x => x.Update(comment), Times.Once);
        AssertDeletePayload(fixture, comment);
    }

    [Fact]
    [Trait("TestType", "Security")]
    public async Task DeleteComment_ByStranger_ThrowsForbidden()
    {
        var fixture = new Fixture();
        var comment = Comment.Create(fixture.TaskId, Guid.NewGuid(), "Other", "theirs");
        fixture.Comments.Setup(x => x.GetByIdAsync(comment.Id, It.IsAny<CancellationToken>())).ReturnsAsync(comment);
        fixture.GrantAccess(owner: Guid.NewGuid()); // viewer is neither author nor owner

        await Assert.ThrowsAsync<ForbiddenException>(() =>
            fixture.DeleteHandler().Handle(new DeleteCommentCommand(fixture.TaskId, comment.Id), CancellationToken.None));
    }

    [Fact]
    [Trait("TestType", "Security")]
    [Trait("TestType", "Regression")]
    public async Task DeleteComment_AuthorWithoutTaskAccess_ThrowsForbiddenWithoutMutation()
    {
        var fixture = new Fixture();
        fixture.DenyAccess();
        var comment = Comment.Create(fixture.TaskId, fixture.UserId, "Me", "formerly accessible");
        fixture.Comments.Setup(x => x.GetByIdAsync(comment.Id, It.IsAny<CancellationToken>())).ReturnsAsync(comment);

        var denied = await Assert.ThrowsAsync<ForbiddenException>(() => fixture.DeleteHandler().Handle(
            new DeleteCommentCommand(fixture.TaskId, comment.Id), CancellationToken.None));

        Assert.Equal("You do not have access to this task", denied.Message);
        Assert.False(comment.IsDeleted);
        fixture.Comments.Verify(x => x.Update(It.IsAny<Comment>()), Times.Never);
        fixture.UnitOfWork.Verify(x => x.SaveChangesAsync(It.IsAny<CancellationToken>()), Times.Never);
        Assert.Empty(fixture.OutboxMessages);
    }

    [Fact]
    [Trait("TestType", "Security")]
    public async Task DeleteComment_OwnerIdentityWithoutTaskAccess_ThrowsForbidden()
    {
        var fixture = new Fixture();
        fixture.Access.Setup(x => x.CheckCommentAccessAsync(fixture.TaskId, fixture.UserId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new TaskAccessResult(true, false, fixture.UserId, Array.Empty<Guid>(), string.Empty, null));
        var comment = Comment.Create(fixture.TaskId, Guid.NewGuid(), "Other", "known comment");
        fixture.Comments.Setup(x => x.GetByIdAsync(comment.Id, It.IsAny<CancellationToken>())).ReturnsAsync(comment);

        var denied = await Assert.ThrowsAsync<ForbiddenException>(() => fixture.DeleteHandler().Handle(
            new DeleteCommentCommand(fixture.TaskId, comment.Id), CancellationToken.None));

        Assert.Equal("You do not have access to this task", denied.Message);
        Assert.False(comment.IsDeleted);
        fixture.Comments.Verify(x => x.Update(It.IsAny<Comment>()), Times.Never);
        fixture.UnitOfWork.Verify(x => x.SaveChangesAsync(It.IsAny<CancellationToken>()), Times.Never);
        Assert.Empty(fixture.OutboxMessages);
    }

    [Theory]
    [InlineData("comment")]
    [InlineData("branch")]
    [InlineData("task")]
    [Trait("TestType", "Security")]
    public async Task DeleteComment_MissingOrMismatchedResource_ThrowsNotFoundWithoutMutation(string missing)
    {
        var fixture = new Fixture();
        var comment = Comment.Create(missing == "branch" ? Guid.NewGuid() : fixture.TaskId, fixture.UserId, "Me", "known comment");
        if (missing != "comment")
            fixture.Comments.Setup(x => x.GetByIdAsync(comment.Id, It.IsAny<CancellationToken>())).ReturnsAsync(comment);
        fixture.TaskDoesNotExist();

        await Assert.ThrowsAsync<EntityNotFoundException>(() => fixture.DeleteHandler().Handle(
            new DeleteCommentCommand(fixture.TaskId, comment.Id), CancellationToken.None));

        Assert.False(comment.IsDeleted);
        fixture.Comments.Verify(x => x.Update(It.IsAny<Comment>()), Times.Never);
        fixture.UnitOfWork.Verify(x => x.SaveChangesAsync(It.IsAny<CancellationToken>()), Times.Never);
        Assert.Empty(fixture.OutboxMessages);
        if (missing != "task")
            fixture.Access.Verify(x => x.CheckCommentAccessAsync(It.IsAny<Guid>(), It.IsAny<Guid>(), It.IsAny<CancellationToken>()), Times.Never);
    }

    [Fact]
    [Trait("TestType", "Functional")]
    public async Task DeleteComment_ByTaskOwner_DeletesAnotherAuthorsCommentWithSamePayload()
    {
        var fixture = new Fixture();
        fixture.GrantAccess(fixture.UserId);
        var comment = Comment.Create(fixture.TaskId, Guid.NewGuid(), "Other", "moderated comment");
        fixture.Comments.Setup(x => x.GetByIdAsync(comment.Id, It.IsAny<CancellationToken>())).ReturnsAsync(comment);

        var result = await fixture.DeleteHandler().Handle(
            new DeleteCommentCommand(fixture.TaskId, comment.Id), CancellationToken.None);

        Assert.True(result.IsSuccess);
        Assert.True(comment.IsDeleted);
        AssertDeletePayload(fixture, comment);
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    [Trait("TestType", "Security")]
    public async Task DeleteComment_LegacyGenesis_RemainsOwnerOnly(bool isOwner)
    {
        var fixture = new Fixture();
        fixture.GrantAccess(isOwner ? fixture.UserId : Guid.NewGuid());
        var genesis = Comment.CreateSystem(fixture.TaskId, "Legacy description");
        // This legacy row shape can still be loaded, but current factories no longer create genesis comments.
        typeof(Comment).GetProperty(nameof(Comment.IsGenesisComment))!.SetValue(genesis, true);
        fixture.Comments.Setup(x => x.GetByIdAsync(genesis.Id, It.IsAny<CancellationToken>())).ReturnsAsync(genesis);

        if (isOwner)
        {
            var result = await fixture.DeleteHandler().Handle(
                new DeleteCommentCommand(fixture.TaskId, genesis.Id), CancellationToken.None);
            Assert.True(result.IsSuccess);
            Assert.True(genesis.IsDeleted);
            AssertDeletePayload(fixture, genesis);
        }
        else
        {
            var denied = await Assert.ThrowsAsync<ForbiddenException>(() => fixture.DeleteHandler().Handle(
                new DeleteCommentCommand(fixture.TaskId, genesis.Id), CancellationToken.None));
            Assert.Equal("Only the task owner can delete the description", denied.Message);
            Assert.False(genesis.IsDeleted);
            Assert.Empty(fixture.OutboxMessages);
            fixture.UnitOfWork.Verify(x => x.SaveChangesAsync(It.IsAny<CancellationToken>()), Times.Never);
        }
    }

    // ─── UpdateComment ──────────────────────────────────────────────────────────

    [Fact]
    [Trait("TestType", "Functional")]
    public async Task UpdateComment_ByAuthor_Updates()
    {
        var fixture = new Fixture();
        fixture.GrantAccess(fixture.UserId);
        var comment = Comment.Create(fixture.TaskId, fixture.UserId, "Me", "old");
        fixture.Comments.Setup(x => x.GetByIdAsync(comment.Id, It.IsAny<CancellationToken>())).ReturnsAsync(comment);
        fixture.Users
            .Setup(x => x.GetUserProfilesAsync(It.IsAny<IEnumerable<Guid>>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(new Dictionary<Guid, UserProfile>());

        var result = await fixture.UpdateHandler().Handle(
            new UpdateCommentCommand(fixture.TaskId, comment.Id, "new content"), CancellationToken.None);

        Assert.True(result.IsSuccess);
        Assert.Equal("new content", comment.Content);
        fixture.Comments.Verify(x => x.Update(comment), Times.Once);
    }

    [Fact]
    [Trait("TestType", "Security")]
    public async Task UpdateComment_AuthorWithoutTaskAccess_ThrowsForbidden()
    {
        var fixture = new Fixture();
        fixture.DenyAccess();
        var comment = Comment.Create(fixture.TaskId, fixture.UserId, "Me", "old");
        fixture.Comments.Setup(x => x.GetByIdAsync(comment.Id, It.IsAny<CancellationToken>())).ReturnsAsync(comment);

        await Assert.ThrowsAsync<ForbiddenException>(() =>
            fixture.UpdateHandler().Handle(
                new UpdateCommentCommand(fixture.TaskId, comment.Id, "x"), CancellationToken.None));

        fixture.Comments.Verify(x => x.Update(It.IsAny<Comment>()), Times.Never);
    }

    [Fact]
    [Trait("TestType", "Security")]
    public async Task UpdateComment_WrongTask_ThrowsNotFound()
    {
        var fixture = new Fixture();
        var comment = Comment.Create(Guid.NewGuid(), fixture.UserId, "Me", "old");
        fixture.Comments.Setup(x => x.GetByIdAsync(comment.Id, It.IsAny<CancellationToken>())).ReturnsAsync(comment);

        await Assert.ThrowsAsync<EntityNotFoundException>(() =>
            fixture.UpdateHandler().Handle(
                new UpdateCommentCommand(fixture.TaskId, comment.Id, "x"), CancellationToken.None));
    }

    [Fact]
    [Trait("TestType", "Functional")]
    public async Task UpdateComment_OfAReply_ReturnsTheReplyBlock()
    {
        var fixture = new Fixture();
        fixture.GrantAccess(fixture.UserId);
        var quotedAuthor = Guid.NewGuid();
        var target = Comment.Create(fixture.TaskId, quotedAuthor, "Anna M", "Original text");
        fixture.Comments.Setup(x => x.GetByIdAsync(target.Id, It.IsAny<CancellationToken>())).ReturnsAsync(target);
        var reply = Comment.CreateReply(
            fixture.TaskId, fixture.UserId, "Me", "old reply",
            Planora.Collaboration.Domain.Enums.ReplyTargetType.Comment,
            target.Id, quotedAuthor, "Anna M", "Earlier text");
        fixture.Comments.Setup(x => x.GetByIdAsync(reply.Id, It.IsAny<CancellationToken>())).ReturnsAsync(reply);

        var result = await fixture.UpdateHandler().Handle(
            new UpdateCommentCommand(fixture.TaskId, reply.Id, "edited reply"), CancellationToken.None);

        Assert.True(result.IsSuccess);
        var dto = result.Value!;
        Assert.Equal("edited reply", dto.Content);
        // The PUT response carries the full reply block, not a bare comment that drops the quote.
        Assert.Equal("comment", dto.ReplyToType);
        Assert.Equal(quotedAuthor, dto.ReplyToAuthorId);
        Assert.Equal("Anna M", dto.ReplyToAuthorName);   // snapshot fallback (no live profile mocked)
        Assert.Equal("Original text", dto.ReplyToPreview);
        Assert.False(dto.ReplyToDeleted);
    }

    // ─── Fixture ────────────────────────────────────────────────────────────────

    private static void AssertDeletePayload(Fixture fixture, Comment comment)
    {
        var message = Assert.Single(fixture.OutboxMessages);
        Assert.Equal(typeof(RealtimeSyncIntegrationEvent).AssemblyQualifiedName, message.Type);
        var sync = JsonSerializer.Deserialize<RealtimeSyncIntegrationEvent>(message.Content)!;
        Assert.Equal(RealtimeSyncAction.CommentDeleted, sync.Action);
        Assert.Equal(comment.Id, sync.EntityId);
        Assert.Equal(fixture.UserId, sync.ActorId);
        Assert.Equal(fixture.TaskId, sync.BranchTaskId);
        Assert.Empty(sync.AudienceUserIds);
        fixture.UnitOfWork.Verify(x => x.SaveChangesAsync(It.IsAny<CancellationToken>()), Times.Once);
    }

    private sealed class Fixture
    {
        public Guid TaskId { get; } = Guid.NewGuid();
        public Guid UserId { get; } = Guid.NewGuid();
        public Mock<ICommentRepository> Comments { get; } = new();
        public Mock<IBranchTimeline> Timeline { get; } = new();
        public Mock<IUnitOfWork> UnitOfWork { get; } = new();
        public Mock<ICurrentUserContext> CurrentUser { get; } = new();
        public Mock<ITaskAccessService> Access { get; } = new();
        public Mock<IOutboxRepository> Outbox { get; } = new();
        public Mock<IUserService> Users { get; } = new();

        public List<OutboxMessage> OutboxMessages { get; } = new();

        public Fixture()
        {
            CurrentUser.SetupGet(x => x.UserId).Returns(UserId);
            CurrentUser.SetupGet(x => x.Name).Returns("Tester");
            CurrentUser.SetupGet(x => x.Email).Returns("tester@planora.dev");
            CurrentUser.SetupGet(x => x.ProfilePictureUrl).Returns((string?)null);
            UnitOfWork.Setup(x => x.SaveChangesAsync(It.IsAny<CancellationToken>())).ReturnsAsync(1);
            Timeline.Setup(x => x.AppendAsync(It.IsAny<Comment>(), It.IsAny<CancellationToken>(),
                    It.IsAny<Func<CancellationToken, Task>>()))
                .Returns(async (Comment _, CancellationToken token, Func<CancellationToken, Task> stage) =>
                {
                    await stage(token);
                    return TimelineAppendResult.Added;
                });
            Outbox.Setup(x => x.StageAsync(It.IsAny<OutboxMessage>(), It.IsAny<CancellationToken>()))
                .Callback<OutboxMessage, CancellationToken>((m, _) => OutboxMessages.Add(m))
                .Returns(Task.CompletedTask);
            // Live profile resolution defaults to "unknown" — handlers must fall back gracefully.
            Users.Setup(x => x.GetUserProfilesAsync(It.IsAny<IEnumerable<Guid>>(), It.IsAny<CancellationToken>()))
                .ReturnsAsync(new Dictionary<Guid, UserProfile>());
        }

        public void GrantAccess(Guid owner, IReadOnlyList<Guid>? participants = null) =>
            Access.Setup(x => x.CheckCommentAccessAsync(TaskId, UserId, It.IsAny<CancellationToken>()))
                .ReturnsAsync(new TaskAccessResult(true, true, owner, participants ?? new[] { owner }, string.Empty, null));

        public void DenyAccess() =>
            Access.Setup(x => x.CheckCommentAccessAsync(TaskId, UserId, It.IsAny<CancellationToken>()))
                .ReturnsAsync(new TaskAccessResult(true, false, Guid.NewGuid(), Array.Empty<Guid>(), string.Empty, null));

        public void TaskDoesNotExist() =>
            Access.Setup(x => x.CheckCommentAccessAsync(TaskId, UserId, It.IsAny<CancellationToken>()))
                .ReturnsAsync(new TaskAccessResult(false, false, Guid.Empty, Array.Empty<Guid>(), string.Empty, null));

        public AddCommentCommandHandler AddHandler() =>
            new(Comments.Object, Timeline.Object, CurrentUser.Object, Access.Object, Outbox.Object, Users.Object);

        public DeleteCommentCommandHandler DeleteHandler() =>
            new(Comments.Object, UnitOfWork.Object, CurrentUser.Object, Access.Object, Outbox.Object);

        public UpdateCommentCommandHandler UpdateHandler() =>
            new(Comments.Object, UnitOfWork.Object, CurrentUser.Object, Users.Object, Access.Object, Outbox.Object);
    }
}
