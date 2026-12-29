using Grpc.Core;
using MediatR;
using Microsoft.Extensions.Logging.Abstractions;
using Planora.GrpcContracts;
using Planora.Realtime.Infrastructure.Grpc;
using Planora.Todo.Api.Grpc;
using Planora.Todo.Application.Services;
using Planora.Todo.Domain.Entities;
using Planora.Todo.Domain.Repositories;
using Planora.UnitTests.Shared;
using Planora.Realtime.Application.Handlers;
using Planora.Realtime.Application.Interfaces;
using Planora.Realtime.Application.Response;
using Planora.Realtime.Domain.Entities;
using Planora.BuildingBlocks.Application.Messaging.Events;
using Microsoft.Extensions.Logging;
using Moq;
using Xunit;

namespace Planora.UnitTests.Services.RealtimeApi.Handlers;

/// <summary>
/// The realtime consumer persists each notification to the durable log (idempotent on the event id)
/// and pushes the persisted shape over SignalR. These tests pin: persist-then-push on a new event,
/// no push on a duplicate, and a malformed event is dropped rather than thrown.
/// </summary>
public class NotificationEventHandlerTests
{
    private readonly Mock<INotificationStore> _storeMock = new();
    private readonly Mock<INotificationService> _notificationServiceMock = new();
    private readonly Mock<ITaskBranchAuthorizer> _access = new(MockBehavior.Strict);
    private readonly NotificationEventHandler _handler;

    public NotificationEventHandlerTests()
    {
        _handler = new NotificationEventHandler(
            Mock.Of<ILogger<NotificationEventHandler>>(),
            _storeMock.Object,
            _notificationServiceMock.Object,
            _access.Object);
    }

    private void Allow(NotificationEvent evt) =>
        _access.Setup(a => a.GetAudienceAsync(evt.TaskId, evt.ActorId, It.IsAny<CancellationToken>()))
            .ReturnsAsync([evt.ActorId, evt.UserId]);

    [Theory]
    [Trait("TestType", "Security")]
    [InlineData(true)]
    [InlineData(false)]
    public async Task LateNotification_DeniedActorOrRemovedRecipient_NeverEntersTheLog(bool deniedActor)
    {
        var evt = new NotificationEvent(Guid.NewGuid(), "Added", "Private title", NotificationType.SubtaskAdded,
            Guid.NewGuid(), Guid.NewGuid(), Guid.NewGuid());
        _access.Setup(a => a.GetAudienceAsync(evt.TaskId, evt.ActorId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(deniedActor ? Array.Empty<Guid>() : new[] { evt.ActorId, Guid.NewGuid() });

        await _handler.HandleAsync(evt);
        await _handler.HandleAsync(evt);

        _storeMock.VerifyNoOtherCalls();
        _notificationServiceMock.VerifyNoOtherCalls();
    }

    [Fact]
    [Trait("TestType", "Security")]
    public async Task Redelivery_AfterFailedSendAndRevocation_DoesNotRetryTheStoredPayload()
    {
        var evt = new NotificationEvent(Guid.NewGuid(), "Reply", "Private", NotificationType.CommentReply,
            Guid.NewGuid(), Guid.NewGuid(), Guid.NewGuid());
        Allow(evt);
        _storeMock.Setup(s => s.PreparePushAsync(It.IsAny<Notification>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync((Notification note, CancellationToken _) => NotificationPayload.From(note));
        _notificationServiceMock.Setup(s => s.SendToUserAsync(It.IsAny<NotificationPayload>(), It.IsAny<CancellationToken>()))
            .ThrowsAsync(new IOException("Offline"));
        await Assert.ThrowsAsync<IOException>(() => _handler.HandleAsync(evt));

        _access.Setup(a => a.GetAudienceAsync(evt.TaskId, evt.ActorId, It.IsAny<CancellationToken>()))
            .ReturnsAsync([evt.ActorId]);
        _access.Setup(a => a.GetAudienceAsync(evt.TaskId, evt.UserId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(Array.Empty<Guid>());
        await _handler.HandleAsync(evt);

        _storeMock.Verify(s => s.PreparePushAsync(It.Is<Notification>(n =>
            n.SourceEventId == evt.Id && n.SourceSubtaskId == evt.SourceSubtaskId), It.IsAny<CancellationToken>()), Times.Once);
        _storeMock.VerifyNoOtherCalls();
        Assert.Single(_notificationServiceMock.Invocations);
    }

    [Fact]
    [Trait("TestType", "Resilience")]
    public async Task UnavailableAuthority_FailsForRetry_ThenRechecksTheLegacyRecipient()
    {
        var evt = new NotificationEvent(Guid.NewGuid(), "T", "M", NotificationType.TaskCompleted, Guid.NewGuid());
        _access.SetupSequence(a => a.GetAudienceAsync(evt.TaskId, evt.UserId, It.IsAny<CancellationToken>()))
            .ReturnsAsync((IReadOnlyList<Guid>?)null)
            .ReturnsAsync([evt.UserId]);
        _storeMock.Setup(s => s.PreparePushAsync(It.IsAny<Notification>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync((Notification note, CancellationToken _) => NotificationPayload.From(note));

        await Assert.ThrowsAsync<InvalidOperationException>(() => _handler.HandleAsync(evt));
        _storeMock.VerifyNoOtherCalls();
        _notificationServiceMock.VerifyNoOtherCalls();
        await _handler.HandleAsync(evt);
        _notificationServiceMock.Verify(s => s.SendToUserAsync(It.Is<NotificationPayload>(p =>
            p.TaskId == evt.TaskId && p.UserId == evt.UserId), It.IsAny<CancellationToken>()), Times.Once);
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    [Trait("TestType", "Resilience")]
    public async Task OwnerOnlyFallback_DoesNotAcknowledgeAValidNotificationDuringAuthOutage(bool legacy)
    {
        var owner = Guid.NewGuid();
        var viewer = Guid.NewGuid();
        var task = TodoItem.Create(owner, "Private", sharedWithUserIds: [viewer]);
        var repo = new Mock<ITodoRepository>(MockBehavior.Strict);
        repo.Setup(r => r.GetByIdWithIncludesAsync(task.Id, It.IsAny<CancellationToken>())).ReturnsAsync(task);
        var friends = new Mock<IFriendshipService>(MockBehavior.Strict);
        friends.Setup(f => f.AreFriendsAsync(viewer, owner, It.IsAny<CancellationToken>())).ReturnsAsync(true);
        friends.Setup(f => f.GetFriendshipsAsync(owner, It.IsAny<CancellationToken>()))
            .ThrowsAsync(new IOException("Snapshot unavailable"));

        var handler = WithTodo(repo.Object, friends.Object);
        var evt = new NotificationEvent(viewer, "Done", "Private", NotificationType.TaskCompleted, task.Id,
            legacy ? Guid.Empty : owner);
        _storeMock.Setup(s => s.PreparePushAsync(It.IsAny<Notification>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync((Notification note, CancellationToken _) => NotificationPayload.From(note));

        await Assert.ThrowsAsync<InvalidOperationException>(() => handler.HandleAsync(evt));
        _storeMock.VerifyNoOtherCalls();
        _notificationServiceMock.VerifyNoOtherCalls();

        friends.Setup(f => f.GetFriendshipsAsync(owner, It.IsAny<CancellationToken>()))
            .ReturnsAsync([new FriendshipInfo(viewer, null)]);
        await handler.HandleAsync(evt);
        _storeMock.Verify(s => s.PreparePushAsync(It.Is<Notification>(n => n.SourceEventId == evt.Id),
            It.IsAny<CancellationToken>()), Times.Once);
        _notificationServiceMock.Verify(s => s.SendToUserAsync(It.Is<NotificationPayload>(n =>
            n.UserId == viewer && n.TaskId == task.Id), It.IsAny<CancellationToken>()), Times.Once);
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    [Trait("TestType", "Security")]
    public async Task MissingTaskOrRevokedRecipient_IsFinalEvenWhenTheOwnerIsTheOnlyParticipant(bool deleted)
    {
        var owner = Guid.NewGuid();
        var viewer = Guid.NewGuid();
        var task = TodoItem.Create(owner, "Private", sharedWithUserIds: [viewer]);
        var repo = new Mock<ITodoRepository>(MockBehavior.Strict);
        repo.Setup(r => r.GetByIdWithIncludesAsync(task.Id, It.IsAny<CancellationToken>()))
            .ReturnsAsync(deleted ? null : task);
        var friends = new Mock<IFriendshipService>(MockBehavior.Strict);
        friends.Setup(f => f.GetFriendshipsAsync(owner, It.IsAny<CancellationToken>())).ReturnsAsync([]);
        friends.Setup(f => f.AreFriendsAsync(viewer, owner, It.IsAny<CancellationToken>())).ReturnsAsync(false);
        var handler = WithTodo(repo.Object, friends.Object);
        var evt = new NotificationEvent(viewer, "Reply", "Private", NotificationType.CommentReply, task.Id, owner);

        await handler.HandleAsync(evt);

        _storeMock.VerifyNoOtherCalls();
        _notificationServiceMock.VerifyNoOtherCalls();
        friends.Verify(f => f.AreFriendsAsync(viewer, owner, It.IsAny<CancellationToken>()),
            deleted ? Times.Never() : Times.Once());
    }

    [Theory]
    [InlineData(NotificationType.TaskReview)]
    [InlineData(NotificationType.TaskParticipantsDone)]
    public async Task OwnerMilestones_RemainDeliverableWhenActorHasAccessButFriendListIsUnavailable(string type)
    {
        var owner = Guid.NewGuid();
        var actor = Guid.NewGuid();
        var task = TodoItem.Create(owner, "Shared", sharedWithUserIds: [actor]);
        var repo = new Mock<ITodoRepository>(MockBehavior.Strict);
        repo.Setup(r => r.GetByIdWithIncludesAsync(task.Id, It.IsAny<CancellationToken>())).ReturnsAsync(task);
        var friends = new Mock<IFriendshipService>(MockBehavior.Strict);
        friends.Setup(f => f.AreFriendsAsync(actor, owner, It.IsAny<CancellationToken>())).ReturnsAsync(true);
        friends.Setup(f => f.GetFriendshipsAsync(owner, It.IsAny<CancellationToken>()))
            .ThrowsAsync(new IOException("Snapshot unavailable"));
        var handler = WithTodo(repo.Object, friends.Object);
        _storeMock.Setup(s => s.PreparePushAsync(It.IsAny<Notification>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync((Notification note, CancellationToken _) => NotificationPayload.From(note));

        await handler.HandleAsync(new NotificationEvent(owner, "Done", "Milestone", type, task.Id, actor));

        _notificationServiceMock.Verify(s => s.SendToUserAsync(It.Is<NotificationPayload>(n =>
            n.UserId == owner && n.Type == type), It.IsAny<CancellationToken>()), Times.Once);
    }

    private NotificationEventHandler WithTodo(ITodoRepository repo, IFriendshipService friends)
    {
        // Exercise the real Todo fallback and Realtime mapping, with no network or database.
        var todo = new TodoGrpcService(Mock.Of<IMediator>(), repo, friends, NullLogger<TodoGrpcService>.Instance);
        var client = new Mock<TodoService.TodoServiceClient>(MockBehavior.Strict);
        client.Setup(c => c.CheckTaskCommentAccessAsync(It.IsAny<CheckTaskCommentAccessRequest>(), null, null,
                It.IsAny<CancellationToken>()))
            .Returns((CheckTaskCommentAccessRequest request, Metadata? _, DateTime? _, CancellationToken token) =>
                new AsyncUnaryCall<CheckTaskCommentAccessResponse>(
                    todo.CheckTaskCommentAccess(request, new FakeServerCallContext(token)),
                    Task.FromResult(new Metadata()), () => Status.DefaultSuccess, () => new Metadata(), () => { }));
        var access = new TaskBranchAuthorizer(client.Object, NullLogger<TaskBranchAuthorizer>.Instance);
        return new NotificationEventHandler(NullLogger<NotificationEventHandler>.Instance, _storeMock.Object,
            _notificationServiceMock.Object, access);
    }

    [Fact]
    [Trait("TestType", "Resilience")]
    public async Task OwnerOnlyAudience_UnavailableRecipientCheckFailsWithoutDisclosingContent()
    {
        var evt = new NotificationEvent(Guid.NewGuid(), "New", "Private", NotificationType.CommentAdded,
            Guid.NewGuid(), Guid.NewGuid());
        _access.Setup(a => a.GetAudienceAsync(evt.TaskId, evt.ActorId, It.IsAny<CancellationToken>()))
            .ReturnsAsync([evt.ActorId]);
        _access.Setup(a => a.GetAudienceAsync(evt.TaskId, evt.UserId, It.IsAny<CancellationToken>()))
            .ReturnsAsync((IReadOnlyList<Guid>?)null);

        await Assert.ThrowsAsync<InvalidOperationException>(() => _handler.HandleAsync(evt));

        _storeMock.VerifyNoOtherCalls();
        _notificationServiceMock.VerifyNoOtherCalls();
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    [Trait("TestType", "Security")]
    public async Task RecipientLookupAlone_NeverGrantsDelivery_EvenWhenAccessReturns(bool cancelled)
    {
        using var stop = new CancellationTokenSource();
        var evt = new NotificationEvent(Guid.NewGuid(), "New", "Private", NotificationType.CommentAdded,
            Guid.NewGuid(), Guid.NewGuid());
        _access.Setup(a => a.GetAudienceAsync(evt.TaskId, evt.ActorId, stop.Token))
            .ReturnsAsync([evt.ActorId]);
        _access.Setup(a => a.GetAudienceAsync(evt.TaskId, evt.UserId, stop.Token))
            .Callback(() => { if (cancelled) stop.Cancel(); })
            .ReturnsAsync([evt.ActorId, evt.UserId]);

        if (cancelled)
            await Assert.ThrowsAnyAsync<OperationCanceledException>(() => _handler.HandleAsync(evt, stop.Token));
        else
            await Assert.ThrowsAsync<InvalidOperationException>(() => _handler.HandleAsync(evt, stop.Token));

        _access.Verify(a => a.GetAudienceAsync(evt.TaskId, evt.UserId, stop.Token), Times.Once);
        _storeMock.VerifyNoOtherCalls();
        _notificationServiceMock.VerifyNoOtherCalls();
    }

    [Fact]
    public async Task GeneralNotification_DoesNotRequireTaskAccess()
    {
        var evt = new NotificationEvent(Guid.NewGuid(), "T", "M", "general");
        _storeMock.Setup(s => s.PreparePushAsync(It.IsAny<Notification>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync((Notification note, CancellationToken _) => NotificationPayload.From(note));
        await _handler.HandleAsync(evt);
        _access.VerifyNoOtherCalls();
        _notificationServiceMock.Verify(s => s.SendToUserAsync(It.Is<NotificationPayload>(p =>
            p.UserId == evt.UserId && p.TaskId == Guid.Empty), It.IsAny<CancellationToken>()), Times.Once);
    }

    [Fact]
    [Trait("TestType", "Resilience")]
    public async Task CancellationDuringAccessCheck_PreventsReservationEvenIfTheLookupReturns()
    {
        using var stop = new CancellationTokenSource();
        var evt = new NotificationEvent(Guid.NewGuid(), "T", "M", NotificationType.CommentAdded,
            Guid.NewGuid(), Guid.NewGuid());
        _access.Setup(a => a.GetAudienceAsync(evt.TaskId, evt.ActorId, stop.Token))
            .Callback(() => stop.Cancel())
            .ReturnsAsync([evt.ActorId, evt.UserId]);

        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => _handler.HandleAsync(evt, stop.Token));

        _storeMock.VerifyNoOtherCalls();
        _notificationServiceMock.VerifyNoOtherCalls();
    }

    [Fact]
    [Trait("TestType", "Resilience")]
    public async Task CancellationAfterReservation_DoesNotStartOrCompleteAPush()
    {
        using var stop = new CancellationTokenSource();
        var evt = new NotificationEvent(Guid.NewGuid(), "T", "M", NotificationType.CommentAdded,
            Guid.NewGuid(), Guid.NewGuid());
        Allow(evt);
        _storeMock.Setup(s => s.PreparePushAsync(It.IsAny<Notification>(), stop.Token))
            .ReturnsAsync((Notification note, CancellationToken _) =>
            {
                stop.Cancel();
                return NotificationPayload.From(note);
            });

        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => _handler.HandleAsync(evt, stop.Token));

        _notificationServiceMock.VerifyNoOtherCalls();
        _storeMock.Verify(s => s.CompletePushAsync(It.IsAny<Guid>(), It.IsAny<Guid>(), It.IsAny<CancellationToken>()),
            Times.Never);
    }

    [Fact]
    [Trait("TestType", "Functional")]
    public async Task HandleAsync_PersistsThenPushes_WhenEventIsNewAndValid()
    {
        var userId = Guid.NewGuid();
        var taskId = Guid.NewGuid();
        var actorId = Guid.NewGuid();
        var evt = new NotificationEvent(userId, "Title", "Message", NotificationType.CommentReply, taskId, actorId);
        Allow(evt);

        _storeMock.Setup(x => x.PreparePushAsync(It.IsAny<Notification>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync((Notification note, CancellationToken _) => NotificationPayload.From(note));

        NotificationPayload? pushed = null;
        _notificationServiceMock
            .Setup(x => x.SendToUserAsync(It.IsAny<NotificationPayload>(), It.IsAny<CancellationToken>()))
            .Callback<NotificationPayload, CancellationToken>((p, _) => pushed = p)
            .Returns(Task.CompletedTask);

        await _handler.HandleAsync(evt);

        _storeMock.Verify(x => x.PreparePushAsync(
            It.Is<Notification>(n => n.UserId == userId && n.TaskId == taskId && n.ActorId == actorId
                                     && n.Type == NotificationType.CommentReply && n.SourceEventId == evt.Id),
            It.IsAny<CancellationToken>()), Times.Once);

        Assert.NotNull(pushed);
        Assert.Equal(userId, pushed!.UserId);
        Assert.Equal(taskId, pushed.TaskId);
        Assert.Equal(NotificationType.CommentReply, pushed.Type);
        Assert.False(pushed.IsRead);
        _storeMock.Verify(x => x.CompletePushAsync(pushed.Id, userId, It.IsAny<CancellationToken>()), Times.Once);
    }

    [Fact]
    [Trait("TestType", "Resilience")]
    [Trait("TestType", "Regression")]
    public async Task HandleAsync_DoesNotPush_WhenEventIsDuplicate()
    {
        var evt = new NotificationEvent(Guid.NewGuid(), "T", "M", NotificationType.CommentAdded, Guid.NewGuid(), Guid.NewGuid());
        Allow(evt);
        _storeMock.Setup(x => x.PreparePushAsync(It.IsAny<Notification>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync((NotificationPayload?)null); // already completed

        await _handler.HandleAsync(evt);

        _notificationServiceMock.Verify(
            x => x.SendToUserAsync(It.IsAny<NotificationPayload>(), It.IsAny<CancellationToken>()), Times.Never);
    }

    [Theory]
    [Trait("TestType", "Security")]
    [InlineData(true, "msg", "type")]   // empty user
    [InlineData(false, "", "type")]      // empty message
    [InlineData(false, "msg", "")]       // empty type
    public async Task HandleAsync_DropsMalformedEvent_WithoutPersistingOrPushing(bool emptyUser, string message, string type)
    {
        var evt = new NotificationEvent(emptyUser ? Guid.Empty : Guid.NewGuid(), "T", message, type);

        await _handler.HandleAsync(evt);

        _storeMock.Verify(x => x.PreparePushAsync(It.IsAny<Notification>(), It.IsAny<CancellationToken>()), Times.Never);
        _notificationServiceMock.Verify(
            x => x.SendToUserAsync(It.IsAny<NotificationPayload>(), It.IsAny<CancellationToken>()), Times.Never);
    }

    [Fact]
    [Trait("TestType", "Resilience")]
    public async Task HandleAsync_PropagatesPushFailures()
    {
        var evt = new NotificationEvent(Guid.NewGuid(), "T", "M", NotificationType.TaskStarted, Guid.NewGuid(), Guid.NewGuid());
        Allow(evt);
        _storeMock.Setup(x => x.PreparePushAsync(It.IsAny<Notification>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync((Notification note, CancellationToken _) => NotificationPayload.From(note));
        _notificationServiceMock
            .Setup(x => x.SendToUserAsync(It.IsAny<NotificationPayload>(), It.IsAny<CancellationToken>()))
            .ThrowsAsync(new InvalidOperationException("hub down"));

        await Assert.ThrowsAsync<InvalidOperationException>(() => _handler.HandleAsync(evt));
        _storeMock.Verify(x => x.CompletePushAsync(It.IsAny<Guid>(), It.IsAny<Guid>(), It.IsAny<CancellationToken>()), Times.Never);
    }
}
