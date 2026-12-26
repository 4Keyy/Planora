using Planora.BuildingBlocks.Application.Messaging.Events;
using Planora.BuildingBlocks.Domain.Interfaces;
using Planora.Collaboration.Application.Features.IntegrationEvents;
using Planora.Collaboration.Application.Services;
using Planora.Collaboration.Domain.Entities;
using Planora.Collaboration.Domain.Repositories;
using Microsoft.Extensions.Logging;
using Moq;

namespace Planora.UnitTests.Services.CollaborationApi.IntegrationEvents;

/// <summary>
/// Covers the Inbox side: task-lifecycle integration events from TodoApi are
/// materialised into the timeline. Replays must be idempotent (INV-COMM-4).
/// </summary>
public sealed class IntegrationEventConsumerTests
{
    // ─── TaskCreated ────────────────────────────────────────────────────────────

    [Theory]
    [Trait("TestType", "Integration")]
    [InlineData("My description")]
    [InlineData(null)]
    public async Task TaskCreated_WritesOnlyTheCreatedSystemComment(string? description)
    {
        // The description ("Author's Note") is no longer copied into a genesis comment — it stays
        // a single source of truth in Todo and is synthesised on read. So task creation only ever
        // materialises the "created the task" system comment, regardless of the description.
        var taskId = Guid.NewGuid();
        var timeline = new Mock<IBranchTimeline>();
        var added = new List<Comment>();
        timeline.Setup(x => x.AppendAsync(It.IsAny<Comment>(), It.IsAny<CancellationToken>(), null))
            .Callback((Comment comment, CancellationToken _, Func<CancellationToken, Task>? _) => added.Add(comment))
            .ReturnsAsync(TimelineAppendResult.Added);

        var consumer = new TaskCreatedEventConsumer(timeline.Object,
            Mock.Of<ILogger<TaskCreatedEventConsumer>>());

        await consumer.HandleAsync(
            new TaskCreatedIntegrationEvent(taskId, Guid.NewGuid(), "Alice", description), CancellationToken.None);

        Assert.Single(added);
        Assert.True(added[0].IsSystemComment && !added[0].IsGenesisComment);
        Assert.Contains("created the task", added[0].Content);
    }

    // ─── TaskActivity ───────────────────────────────────────────────────────────

    [Theory]
    [Trait("TestType", "Functional")]
    [InlineData(TaskActivityType.Completed, "completed the task")]
    [InlineData(TaskActivityType.StartedWorking, "started working on the task")]
    [InlineData(TaskActivityType.Left, "left the task")]
    public async Task TaskActivity_WritesExpectedSystemComment(string activity, string expectedFragment)
    {
        var taskId = Guid.NewGuid();
        var timeline = new Mock<IBranchTimeline>();
        Comment? captured = null;
        timeline.Setup(x => x.AppendAsync(It.IsAny<Comment>(), It.IsAny<CancellationToken>(), null))
            .Callback((Comment comment, CancellationToken _, Func<CancellationToken, Task>? _) => captured = comment)
            .ReturnsAsync(TimelineAppendResult.Added);

        var consumer = new TaskActivityEventConsumer(timeline.Object,
            Mock.Of<ILogger<TaskActivityEventConsumer>>());

        await consumer.HandleAsync(
            new TaskActivityIntegrationEvent(taskId, Guid.NewGuid(), "Carol", activity, sourceSubtaskId: Guid.NewGuid()), CancellationToken.None);

        Assert.NotNull(captured);
        Assert.True(captured!.IsSystemComment);
        Assert.Contains(expectedFragment, captured.Content);
        Assert.Contains("Carol", captured.Content);
        Assert.Null(captured.SourceSubtaskId);
    }

    [Theory]
    [Trait("TestType", "Functional")]
    [InlineData(TaskActivityType.SubtaskCreated, "added a subtask: Draft outline")]
    [InlineData(TaskActivityType.SubtaskCompleted, "completed a subtask: Draft outline")]
    public async Task SubtaskActivity_WritesSystemCommentWithTitle(string activity, string expectedFragment)
    {
        var parentId = Guid.NewGuid();
        var sourceSubtaskId = Guid.NewGuid();
        var timeline = new Mock<IBranchTimeline>();
        Comment? captured = null;
        timeline.Setup(x => x.AppendAsync(It.IsAny<Comment>(), It.IsAny<CancellationToken>(), null))
            .Callback((Comment comment, CancellationToken _, Func<CancellationToken, Task>? _) => captured = comment)
            .ReturnsAsync(TimelineAppendResult.Added);

        var consumer = new TaskActivityEventConsumer(timeline.Object,
            Mock.Of<ILogger<TaskActivityEventConsumer>>());

        await consumer.HandleAsync(
            new TaskActivityIntegrationEvent(parentId, Guid.NewGuid(), "Dave", activity, "Draft outline", sourceSubtaskId),
            CancellationToken.None);

        Assert.NotNull(captured);
        Assert.True(captured!.IsSystemComment);
        Assert.Equal(parentId, captured.TaskId); // posted to the PARENT's branch
        Assert.Equal(sourceSubtaskId, captured.SourceSubtaskId);
        Assert.Contains("Dave", captured.Content);
        Assert.Contains(expectedFragment, captured.Content);
    }

    [Fact]
    [Trait("TestType", "Resilience")]
    public async Task TaskActivity_UnknownType_IsSkippedSilently()
    {
        var timeline = new Mock<IBranchTimeline>();
        var consumer = new TaskActivityEventConsumer(timeline.Object,
            Mock.Of<ILogger<TaskActivityEventConsumer>>());

        await consumer.HandleAsync(
            new TaskActivityIntegrationEvent(Guid.NewGuid(), Guid.NewGuid(), "X", "BogusType"), CancellationToken.None);

        timeline.Verify(x => x.AppendAsync(It.IsAny<Comment>(), It.IsAny<CancellationToken>(), null), Times.Never);
    }

    // ─── TaskDeleted ────────────────────────────────────────────────────────────

    [Fact]
    [Trait("TestType", "Integration")]
    public async Task TaskDeleted_CascadeSoftDeletesTimeline()
    {
        var taskId = Guid.NewGuid();
        var actor = Guid.NewGuid();
        var timeline = new Mock<IBranchTimeline>();

        var consumer = new TaskDeletedEventConsumer(timeline.Object,
            Mock.Of<ILogger<TaskDeletedEventConsumer>>());

        await consumer.HandleAsync(new TaskDeletedIntegrationEvent(taskId, actor), CancellationToken.None);

        timeline.Verify(x => x.DeleteTaskAsync(taskId, actor, It.IsAny<CancellationToken>()), Times.Once);
    }

    // ─── SubtaskDeleted ─────────────────────────────────────────────────────────

    [Fact]
    [Trait("TestType", "Integration")]
    public async Task SubtaskDeleted_SoftDeletesOnlyTheSubtaskAnnouncementsInParentBranch()
    {
        var parentId = Guid.NewGuid();
        var subtaskId = Guid.NewGuid();
        var actor = Guid.NewGuid();
        var timeline = new Mock<IBranchTimeline>();

        var consumer = new SubtaskDeletedEventConsumer(timeline.Object,
            Mock.Of<ILogger<SubtaskDeletedEventConsumer>>());

        await consumer.HandleAsync(
            new SubtaskDeletedIntegrationEvent(parentId, subtaskId, actor, "Draft outline"),
            CancellationToken.None);

        // Identity scopes deletion even when two subtasks have the same display title.
        timeline.Verify(x => x.DeleteSubtaskAsync(
            parentId, subtaskId, actor, It.IsAny<CancellationToken>()), Times.Once);
        timeline.Verify(x => x.DeleteTaskAsync(
            It.IsAny<Guid>(), It.IsAny<Guid>(), It.IsAny<CancellationToken>()), Times.Never);
    }

    // ─── UserDeleted ────────────────────────────────────────────────────────────

    [Theory]
    [InlineData(0)]
    [InlineData(2)]
    [Trait("TestType", "Integration")]
    public async Task UserDeleted_RunsAccountCleanupOnce(int affected)
    {
        var userId = Guid.NewGuid();
        using var cancellation = new CancellationTokenSource();
        var comments = new Mock<ICommentRepository>(MockBehavior.Strict);
        comments.Setup(x => x.EraseAccountCommentsAsync(userId, cancellation.Token)).ReturnsAsync(affected);
        var consumer = new UserDeletedEventConsumer(comments.Object, Mock.Of<ILogger<UserDeletedEventConsumer>>());

        await consumer.HandleAsync(new UserDeletedIntegrationEvent(userId, "u@planora.dev"), cancellation.Token);

        comments.Verify(x => x.EraseAccountCommentsAsync(userId, cancellation.Token), Times.Once);
    }
}
