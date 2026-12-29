using System.Text.Json;
using AutoMapper;
using Grpc.Core;
using MediatR;
using Microsoft.AspNetCore.SignalR;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;
using Moq;
using Planora.BuildingBlocks.Application.Context;
using Planora.BuildingBlocks.Application.Messaging.Events;
using Planora.BuildingBlocks.Application.Outbox;
using Planora.BuildingBlocks.Domain.Interfaces;
using Planora.GrpcContracts;
using Planora.Realtime.Application.Handlers;
using Planora.Realtime.Application.Interfaces;
using Planora.Realtime.Application.Response;
using Planora.Realtime.Domain.Entities;
using Planora.Realtime.Infrastructure;
using Planora.Realtime.Infrastructure.Grpc;
using Planora.Realtime.Infrastructure.Hubs;
using Planora.Realtime.Infrastructure.Services;
using Planora.Todo.Api.Grpc;
using Planora.Todo.Application.DTOs;
using Planora.Todo.Application.Features.Todos.Commands.JoinTodo;
using Planora.Todo.Application.Services;
using Planora.Todo.Domain.Entities;
using Planora.Todo.Domain.Repositories;
using Planora.UnitTests.Shared;
using Limits = Planora.BuildingBlocks.Infrastructure.Extensions.ServiceCollectionExtensions;

namespace Planora.UnitTests.Services.RealtimeApi.Infrastructure;

public sealed class NotificationAccessTests
{
    [Theory]
    [InlineData(1)]
    [InlineData(12)]
    [InlineData(123)]
    [InlineData(124)]
    [InlineData(125)]
    [InlineData(247)]
    [InlineData(248)]
    [Trait("TestType", "Regression")]
    public async Task JoinThroughOutbox_EachDeliveryUsesOneCurrentSnapshot(int recipientCount)
    {
        var owner = Guid.NewGuid();
        var friends = Enumerable.Range(0, recipientCount).Select(_ => Guid.NewGuid()).ToArray();
        var actor = friends[0];
        var task = recipientCount <= TodoItem.MaxSharedUsers
            ? TodoItem.Create(owner, "Shared", sharedWithUserIds: friends)
            : TodoItem.Create(owner, "All friends", isPublic: true, sharedWithUserIds: friends,
                allFriendsSnapshotAt: DateTime.UtcNow);
        var access = new Lookup(task);
        access.Accept(friends);
        access.Repo.Setup(r => r.GetByIdWithIncludesTrackedAsync(task.Id, It.IsAny<CancellationToken>())).ReturnsAsync(task);
        var staged = new List<OutboxMessage>();
        var outbox = new Mock<IOutboxRepository>(MockBehavior.Strict);
        outbox.Setup(o => o.StageAsync(It.IsAny<OutboxMessage>(), It.IsAny<CancellationToken>()))
            .Callback<OutboxMessage, CancellationToken>((message, _) => staged.Add(message)).Returns(Task.CompletedTask);
        var mapper = new MapperConfiguration(c => c.AddProfile<TodoItemMappingProfile>(), NullLoggerFactory.Instance).CreateMapper();
        var join = new JoinTodoCommandHandler(access.Repo.Object, Mock.Of<IUnitOfWork>(), mapper,
            Mock.Of<ICurrentUserContext>(c => c.UserId == actor && c.Name == "Participant"), access.Friends.Object,
            outbox.Object, NullLogger<JoinTodoCommandHandler>.Instance);

        Assert.True((await join.Handle(new JoinTodoCommand(task.Id), default)).IsSuccess);
        var notices = staged.Where(m => m.Type == typeof(NotificationEvent).AssemblyQualifiedName)
            .Select(m => JsonSerializer.Deserialize<NotificationEvent>(m.Content)!).ToArray();
        Assert.Equal(recipientCount, notices.Length);
        Assert.Equal(friends.Skip(1).Append(owner).Order(), notices.Select(e => e.UserId).Order());
        Assert.All(notices, e => Assert.Equal(actor, e.ActorId));
        var sync = JsonSerializer.Deserialize<RealtimeSyncIntegrationEvent>(
            Assert.Single(staged, m => m.Type == typeof(RealtimeSyncIntegrationEvent).AssemblyQualifiedName).Content)!;
        var hub = new Mock<IHubContext<NotificationHub>>();
        hub.Setup(h => h.Clients.Groups(It.IsAny<IReadOnlyList<string>>())).Returns(Mock.Of<IClientProxy>());
        var broadcaster = new RealtimeBroadcaster(hub.Object, NullLogger<RealtimeBroadcaster>.Instance, access.Authorizer);
        await new RealtimeSyncEventHandler(NullLogger<RealtimeSyncEventHandler>.Instance, broadcaster).HandleAsync(sync);
        foreach (var notice in notices)
            await access.Handler.HandleAsync(notice);

        access.Push.Verify(s => s.SendToUserAsync(It.IsAny<NotificationPayload>(), It.IsAny<CancellationToken>()),
            Times.Exactly(recipientCount));
        access.Repo.Verify(r => r.GetByIdWithIncludesAsync(task.Id, It.IsAny<CancellationToken>()),
            Times.Exactly(recipientCount + 1));
        // Producer checks the actor and lists accepted friends. One independent list
        // per branch signal and per notice. Reproduce the demand inside one fixed window.
        var demand = access.Friends.Invocations.Count;
        var partition = Limits.LocalWindow("synthetic", Limits.GlobalPermitsPerMinute, TimeSpan.FromMinutes(1));
        using var window = partition.Factory(partition.PartitionKey);
        var rejected = 0;
        for (var i = 0; i < demand; i++)
        {
            using var lease = window.AttemptAcquire();
            if (!lease.IsAcquired) rejected++;
        }
        var expected = recipientCount + 3;
        Assert.Equal((expected, Math.Max(0, expected - Limits.GlobalPermitsPerMinute)), (demand, rejected));
        access.Friends.Verify(f => f.GetFriendshipsAsync(owner, It.IsAny<CancellationToken>()),
            Times.Exactly(recipientCount + 2));
        access.Friends.Verify(f => f.AreFriendsAsync(actor, owner, It.IsAny<CancellationToken>()), Times.Once);
    }

    [Fact]
    public async Task RevokedActor_CannotUseEarlierPairCheckToNotifyOtherCurrentViewers()
    {
        var owner = Guid.NewGuid();
        var actor = Guid.NewGuid();
        var viewer = Guid.NewGuid();
        var task = TodoItem.Create(owner, "Shared", sharedWithUserIds: [actor, viewer]);
        var access = new Lookup(task);
        access.Accept(actor, viewer);
        var evt = new NotificationEvent(viewer, "Title", "Private", NotificationType.CommentAdded, task.Id, actor);
        // Membership changed between the old pair lookup and the current content snapshot.
        access.Friends.Setup(f => f.GetFriendshipsAsync(owner, It.IsAny<CancellationToken>()))
            .ReturnsAsync([new FriendshipInfo(viewer, null)]);

        await access.Handler.HandleAsync(evt);

        access.Store.VerifyNoOtherCalls();
        access.Push.VerifyNoOtherCalls();
        var denied = await access.Authorizer.GetAudienceAsync(task.Id, actor);
        Assert.Empty(denied!);
    }

    [Fact]
    public async Task PendingRetryAfterLostConfirmation_RechecksRecipientAndActorBeforeReusingPayload()
    {
        var owner = Guid.NewGuid();
        var actor = Guid.NewGuid();
        var viewer = Guid.NewGuid();
        var task = TodoItem.Create(owner, "Shared", sharedWithUserIds: [actor, viewer]);
        var access = new Lookup(task);
        var evt = new NotificationEvent(viewer, "Title", "Private", NotificationType.CommentAdded, task.Id, actor);
        access.Accept(actor, viewer);
        access.Store.SetupSequence(s => s.CompletePushAsync(It.IsAny<Guid>(), viewer, It.IsAny<CancellationToken>()))
            .ThrowsAsync(new IOException("Lost confirmation")).Returns(Task.CompletedTask);
        await Assert.ThrowsAsync<IOException>(() => access.Handler.HandleAsync(evt));

        access.Accept(actor);
        await access.Handler.HandleAsync(evt);
        access.Accept(viewer);
        await access.Handler.HandleAsync(evt);
        access.Store.Verify(s => s.PreparePushAsync(It.IsAny<Notification>(), It.IsAny<CancellationToken>()), Times.Once);
        access.Push.Verify(s => s.SendToUserAsync(It.IsAny<NotificationPayload>(), It.IsAny<CancellationToken>()), Times.Once);
        access.Friends.Verify(f => f.GetFriendshipsAsync(owner, It.IsAny<CancellationToken>()), Times.Exactly(3));
    }

    [Fact]
    public async Task EmptyFrozenAudience_DoesNotLoadFriendsEvenForAnOldNotice()
    {
        var owner = Guid.NewGuid();
        var viewer = Guid.NewGuid();
        var task = TodoItem.Create(owner, "Frozen", isPublic: true, allFriendsSnapshotAt: DateTime.UtcNow);
        var access = new Lookup(task);
        access.Accept(viewer);

        await access.Handler.HandleAsync(new NotificationEvent(viewer, "Late", "Private",
            NotificationType.TaskCompleted, task.Id, owner));

        access.Friends.VerifyNoOtherCalls();
        access.Store.VerifyNoOtherCalls();
        access.Push.VerifyNoOtherCalls();
    }

    [Fact]
    public async Task CancellationDuringSnapshot_PreventsFurtherAuthorizationAndPersistence()
    {
        using var stop = new CancellationTokenSource();
        var owner = Guid.NewGuid();
        var actor = Guid.NewGuid();
        var task = TodoItem.Create(owner, "Shared", sharedWithUserIds: [actor]);
        var access = new Lookup(task);
        access.Accept(actor);
        access.Friends.Setup(f => f.GetFriendshipsAsync(owner, stop.Token))
            .Callback(() => stop.Cancel()).ReturnsAsync(Array.Empty<FriendshipInfo>());

        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => access.Handler.HandleAsync(
            new NotificationEvent(owner, "Done", "Private", NotificationType.TaskReview, task.Id, actor), stop.Token));

        access.Friends.Verify(f => f.AreFriendsAsync(It.IsAny<Guid>(), owner, It.IsAny<CancellationToken>()), Times.Never);
        access.Store.VerifyNoOtherCalls();
        access.Push.VerifyNoOtherCalls();
    }

    [Fact]
    public async Task ShareRemovedBeforeDelivery_NoFriendLookupForTheFormerActor()
    {
        var owner = Guid.NewGuid();
        var viewer = Guid.NewGuid();
        var actor = Guid.NewGuid();
        var task = TodoItem.Create(owner, "Frozen", isPublic: true, sharedWithUserIds: [viewer],
            allFriendsSnapshotAt: DateTime.UtcNow);
        var access = new Lookup(task);
        access.Accept(actor, viewer);

        await access.Handler.HandleAsync(new NotificationEvent(viewer, "Late", "Private",
            NotificationType.CommentAdded, task.Id, actor));

        access.Friends.VerifyNoOtherCalls();
        access.Store.VerifyNoOtherCalls();
        access.Push.VerifyNoOtherCalls();
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task OwnerDelivery_OnlyRechecksTheRecipientWhenTheOwnerIsAlone(bool stillFriends)
    {
        var owner = Guid.NewGuid();
        var viewer = Guid.NewGuid();
        var task = TodoItem.Create(owner, "Shared", sharedWithUserIds: [viewer]);
        var access = new Lookup(task);
        access.Accept(stillFriends ? [viewer] : []);

        await access.Handler.HandleAsync(new NotificationEvent(viewer, "Title", "Private",
            NotificationType.TaskCompleted, task.Id, owner));

        access.Repo.Verify(r => r.GetByIdWithIncludesAsync(task.Id, It.IsAny<CancellationToken>()),
            Times.Exactly(stillFriends ? 1 : 2));
        access.Friends.Verify(f => f.GetFriendshipsAsync(owner, It.IsAny<CancellationToken>()),
            Times.Exactly(stillFriends ? 1 : 2));
        access.Friends.Verify(f => f.AreFriendsAsync(viewer, owner, It.IsAny<CancellationToken>()),
            stillFriends ? Times.Never() : Times.Once());
        access.Push.Verify(s => s.SendToUserAsync(It.IsAny<NotificationPayload>(), It.IsAny<CancellationToken>()),
            stillFriends ? Times.Once() : Times.Never());
        if (!stillFriends) access.Store.VerifyNoOtherCalls();
    }

    [Fact]
    public async Task CancelledDelivery_DoesNotStartAnyTaskOrFriendshipQuery()
    {
        using var stop = new CancellationTokenSource();
        var task = TodoItem.Create(Guid.NewGuid(), "Shared");
        var access = new Lookup(task);
        stop.Cancel();

        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => access.Handler.HandleAsync(
            new NotificationEvent(Guid.NewGuid(), "Title", "Private", NotificationType.CommentAdded,
                task.Id, task.UserId), stop.Token));

        access.Repo.VerifyNoOtherCalls();
        access.Friends.VerifyNoOtherCalls();
        access.Push.VerifyNoOtherCalls();
        access.Store.VerifyNoOtherCalls();
    }

    [Fact]
    public void EventBusResolution_UsesScopedHandlersAndTodoAuthority()
    {
        var config = new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["GrpcSettings:ServiceKey"] = Guid.NewGuid().ToString("N")
        }).Build();
        var services = new ServiceCollection().AddLogging().AddSingleton<IConfiguration>(config);
        services.AddSingleton(Mock.Of<IHubContext<NotificationHub>>());
        services.AddRealtimeInfrastructure(config);
        using var provider = services.BuildServiceProvider(validateScopes: true);
        using var first = provider.CreateScope();
        using var second = provider.CreateScope();
        var resolved = first.ServiceProvider.GetRequiredService<NotificationEventHandler>();
        Assert.Same(resolved, first.ServiceProvider.GetRequiredService<NotificationEventHandler>());
        Assert.NotSame(resolved, second.ServiceProvider.GetRequiredService<NotificationEventHandler>());
        Assert.IsType<TaskBranchAuthorizer>(first.ServiceProvider.GetRequiredService<ITaskBranchAuthorizer>());
        Assert.IsType<NullNotificationStore>(first.ServiceProvider.GetRequiredService<INotificationStore>());
        Assert.NotNull(first.ServiceProvider.GetRequiredService<RealtimeSyncEventHandler>());
    }

    private sealed class Lookup
    {
        public Mock<IFriendshipService> Friends { get; } = new(MockBehavior.Strict);
        public Mock<ITodoRepository> Repo { get; } = new(MockBehavior.Strict);
        public Mock<INotificationStore> Store { get; } = new();
        public Mock<INotificationService> Push { get; } = new();
        public TaskBranchAuthorizer Authorizer { get; }
        public NotificationEventHandler Handler { get; }
        private readonly Guid _owner;

        public Lookup(TodoItem task)
        {
            _owner = task.UserId;
            Repo.Setup(r => r.GetByIdWithIncludesAsync(task.Id, It.IsAny<CancellationToken>())).ReturnsAsync(task);
            var service = new TodoGrpcService(Mock.Of<IMediator>(), Repo.Object, Friends.Object, NullLogger<TodoGrpcService>.Instance);
            var client = new Mock<TodoService.TodoServiceClient>(MockBehavior.Strict);
            client.Setup(c => c.CheckTaskCommentAccessAsync(It.IsAny<CheckTaskCommentAccessRequest>(), null, null,
                    It.IsAny<CancellationToken>()))
                .Returns((CheckTaskCommentAccessRequest request, Metadata? _, DateTime? _, CancellationToken token) =>
                    new AsyncUnaryCall<CheckTaskCommentAccessResponse>(
                        service.CheckTaskCommentAccess(request, new FakeServerCallContext(token)),
                        Task.FromResult(new Metadata()), () => Status.DefaultSuccess, () => new Metadata(), () => { }));
            Authorizer = new TaskBranchAuthorizer(client.Object, NullLogger<TaskBranchAuthorizer>.Instance);
            Store.Setup(s => s.PreparePushAsync(It.IsAny<Notification>(), It.IsAny<CancellationToken>()))
                .ReturnsAsync((Notification note, CancellationToken _) => NotificationPayload.From(note));
            Handler = new NotificationEventHandler(NullLogger<NotificationEventHandler>.Instance, Store.Object, Push.Object, Authorizer);
        }

        public void Accept(params Guid[] ids)
        {
            Friends.Setup(f => f.GetFriendshipsAsync(_owner, It.IsAny<CancellationToken>()))
                .ReturnsAsync(ids.Select(id => new FriendshipInfo(id, null)).ToArray());
            Friends.Setup(f => f.AreFriendsAsync(It.IsAny<Guid>(), _owner, It.IsAny<CancellationToken>()))
                .ReturnsAsync((Guid id, Guid _, CancellationToken _) => ids.Contains(id));
        }
    }
}
