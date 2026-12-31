using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging.Abstractions;
using Moq;
using Planora.BuildingBlocks.Application.Messaging.Events;
using Planora.BuildingBlocks.Domain.Exceptions;
using Planora.Collaboration.Application.Features.IntegrationEvents;
using Planora.Collaboration.Domain.Enums;
using Planora.Collaboration.Infrastructure.Persistence;
using Planora.Collaboration.Infrastructure.Persistence.Repositories;
using Planora.BuildingBlocks.Application.Context;
using Planora.Collaboration.Application.DTOs;
using Planora.Collaboration.Application.Features.Comments.Queries.GetComments;
using Planora.Collaboration.Application.Services;
using Planora.Collaboration.Domain.Entities;
using Planora.Collaboration.Domain.Repositories;

namespace Planora.UnitTests.Services.CollaborationApi.Queries;

public sealed class CommentActivityIdentityQueryTests
{
    [Fact]
    public async Task GetComments_PreservesMarkdownVersionAndRedactsDeletedAndFormattedQuotes()
    {
        var task = Guid.NewGuid();
        var viewer = Guid.NewGuid();
        var source = Comment.Create(task, viewer, "Alice", "before", Comment.MarkdownV1);
        source.UpdateContent("    https://example.org  ", viewer);
        Comment Reply(Guid target) => Comment.CreateReply(task, viewer, "Alice", "reply",
            ReplyTargetType.Comment, target, viewer, "Alice", "private old snapshot");
        var liveReply = Reply(source.Id);
        var deletedReply = Reply(Guid.NewGuid());
        var comments = new Mock<ICommentRepository>();
        comments.Setup(repo => repo.GetSliceByTaskIdAsync(task, 0, 50, It.IsAny<CancellationToken>()))
            .ReturnsAsync((new[] { source, liveReply, deletedReply }, 3));
        comments.Setup(repo => repo.GetLiveByIdsAsync(task, It.IsAny<IReadOnlyCollection<Guid>>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(new Dictionary<Guid, Comment> { [source.Id] = source });
        var current = new Mock<ICurrentUserContext>();
        current.SetupGet(context => context.UserId).Returns(viewer);
        var access = new Mock<ITaskAccessService>();
        access.Setup(service => service.CheckCommentAccessAsync(task, viewer, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new TaskAccessResult(true, true, viewer, [viewer], string.Empty, DateTime.UtcNow));
        var users = new Mock<IUserService>();
        users.Setup(service => service.GetUserProfilesAsync(It.IsAny<IEnumerable<Guid>>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(new Dictionary<Guid, UserProfile>());
        var handler = new GetCommentsQueryHandler(comments.Object, current.Object, access.Object, users.Object);
        var result = await handler.Handle(new GetCommentsQuery(task), default);
        var rows = result.Value!.Items.ToDictionary(row => row.Id);
        Assert.Equal(Comment.MarkdownV1, rows[source.Id].Format);
        Assert.Equal(1, rows[source.Id].Revision);
        Assert.Equal("    https://example.org  ", rows[source.Id].Content);
        Assert.Equal(Comment.Plain, rows[liveReply.Id].Format);
        Assert.Null(rows[liveReply.Id].ReplyToPreview);
        Assert.False(rows[liveReply.Id].ReplyToDeleted);
        Assert.Null(rows[deletedReply.Id].ReplyToPreview);
        Assert.True(rows[deletedReply.Id].ReplyToDeleted);
    }

    [Fact]
    public async Task GetComments_ProjectsSourceIdentityWithoutChangingTextOrLegacyRows()
    {
        var task = Guid.NewGuid();
        var viewer = Guid.NewGuid();
        var source = Guid.NewGuid();
        const string text = "Synthetic Actor completed a subtask: Same title";
        var activity = Comment.CreateSystem(task, text, source);
        var legacy = Comment.CreateSystem(task, text);
        var regular = Comment.Create(task, viewer, "Synthetic Actor", "Regular message");
        var comments = new Mock<ICommentRepository>();
        comments.Setup(repo => repo.GetSliceByTaskIdAsync(task, 0, 49, It.IsAny<CancellationToken>()))
            .ReturnsAsync((new[] { activity, legacy, regular }, 3));
        var currentUser = new Mock<ICurrentUserContext>();
        currentUser.SetupGet(context => context.UserId).Returns(viewer);
        var access = new Mock<ITaskAccessService>();
        access.Setup(service => service.CheckCommentAccessAsync(task, viewer, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new TaskAccessResult(true, true, viewer, new[] { viewer }, "Pinned note", DateTime.UtcNow));
        var users = new Mock<IUserService>();
        users.Setup(service => service.GetUserProfilesAsync(It.IsAny<IEnumerable<Guid>>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(new Dictionary<Guid, UserProfile>());
        var handler = new GetCommentsQueryHandler(comments.Object, currentUser.Object, access.Object, users.Object);

        var result = await handler.Handle(new GetCommentsQuery(task), CancellationToken.None);

        Assert.True(result.IsSuccess);
        var items = result.Value!.Items;
        Assert.Equal(4, items.Count());
        var mapped = Assert.Single(items, item => item.Id == activity.Id);
        Assert.Equal(text, mapped.Content);
        Assert.True(mapped.IsSystemComment);
        var json = JsonSerializer.SerializeToElement(mapped, new JsonSerializerOptions(JsonSerializerDefaults.Web));
        Assert.True(json.TryGetProperty("sourceSubtaskId", out var identity));
        Assert.Equal(source, identity.GetGuid());
        foreach (var other in items.Where(item => item.Id != activity.Id))
        {
            var otherJson = JsonSerializer.SerializeToElement(other, new JsonSerializerOptions(JsonSerializerDefaults.Web));
            Assert.True(otherJson.TryGetProperty("sourceSubtaskId", out var absentIdentity));
            Assert.Equal(JsonValueKind.Null, absentIdentity.ValueKind);
        }
        Assert.Equal(text, Assert.Single(items, item => item.Id == legacy.Id).Content);
    }

    [Fact]
    [Trait("TestType", "Security")]
    public async Task RepeatedErasure_RemovesQuoteAndActorBeforeRead_AndRevokedViewerCannotReadAgain()
    {
        var task = Guid.NewGuid();
        var owner = Guid.NewGuid();
        var viewer = Guid.NewGuid();
        var erased = Guid.NewGuid();
        var child = Guid.NewGuid();
        await using var db = new CollaborationDbContext(new DbContextOptionsBuilder<CollaborationDbContext>()
            .UseInMemoryDatabase(Guid.NewGuid().ToString()).Options);
        var original = Comment.Create(task, erased, "Former", "Old message");
        var reply = Comment.CreateReply(task, viewer, "Viewer", "Keep reply",
            ReplyTargetType.Comment, original.Id, erased, original.AuthorName, original.Content);
        var activity = Comment.CreateSystemActivity(task, erased, "Former", "completed a subtask: Draft",
            Guid.NewGuid(), child);
        db.Comments.AddRange(original, reply, activity);
        await db.SaveChangesAsync();
        db.ChangeTracker.Clear();

        var comments = new CommentRepository(db);
        var consumer = new UserDeletedEventConsumer(comments, NullLogger<UserDeletedEventConsumer>.Instance);
        var deletion = new UserDeletedIntegrationEvent(erased, "synthetic@example.test");
        await consumer.HandleAsync(deletion, CancellationToken.None);
        db.ChangeTracker.Clear();
        await consumer.HandleAsync(deletion, CancellationToken.None);

        var access = new Mock<ITaskAccessService>();
        access.SetupSequence(a => a.CheckCommentAccessAsync(task, viewer, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new TaskAccessResult(true, true, owner, [owner, viewer], "", null))
            .ReturnsAsync(new TaskAccessResult(true, false, owner, [], "", null));
        var users = new Mock<IUserService>(MockBehavior.Strict);
        users.Setup(u => u.GetUserProfilesAsync(It.Is<IEnumerable<Guid>>(ids => ids.SequenceEqual(new[] { viewer })),
                It.IsAny<CancellationToken>()))
            .ReturnsAsync(new Dictionary<Guid, UserProfile>());
        var handler = new GetCommentsQueryHandler(comments,
            Mock.Of<ICurrentUserContext>(u => u.UserId == viewer), access.Object, users.Object);

        var page = await handler.Handle(new GetCommentsQuery(task), CancellationToken.None);
        var items = page.Value!.Items.ToArray();
        Assert.Equal(2, items.Length);
        var remaining = Assert.Single(items, i => i.Id == reply.Id);
        Assert.Equal("Keep reply", remaining.Content);
        Assert.Null(remaining.ReplyToId);
        Assert.Null(remaining.ReplyToAuthorId);
        Assert.Null(remaining.ReplyToAuthorName);
        Assert.Null(remaining.ReplyToPreview);
        var note = Assert.Single(items, i => i.Id == activity.Id);
        Assert.Equal("Someone completed a subtask: Draft", note.Content);
        Assert.Equal(child, note.SourceSubtaskId);
        Assert.Equal(Guid.Empty, note.AuthorId);

        await Assert.ThrowsAsync<ForbiddenException>(() =>
            handler.Handle(new GetCommentsQuery(task), CancellationToken.None));
        Assert.Single(users.Invocations);
    }

    [Fact]
    public void CommentDto_PreIdentityPayloadRemainsReadableWithNoSourceIdentity()
    {
        var original = new CommentDto(Guid.NewGuid(), Guid.NewGuid(), Guid.Empty, string.Empty, null,
            "Legacy activity", DateTime.UtcNow, null, false, false, IsSystemComment: true);
        var options = new JsonSerializerOptions(JsonSerializerDefaults.Web);
        var payload = JsonSerializer.SerializeToNode(original, options)!.AsObject();
        payload.Remove("sourceSubtaskId");

        var restored = JsonSerializer.Deserialize<CommentDto>(payload.ToJsonString(), options)!;

        Assert.Equal(original.Id, restored.Id);
        Assert.Equal(original.Content, restored.Content);
        Assert.True(restored.IsSystemComment);
        var json = JsonSerializer.SerializeToElement(restored, options);
        Assert.True(json.TryGetProperty("sourceSubtaskId", out var source));
        Assert.Equal(JsonValueKind.Null, source.ValueKind);
    }
}
