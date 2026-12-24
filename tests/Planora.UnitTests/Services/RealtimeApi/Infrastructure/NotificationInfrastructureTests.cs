using Planora.Realtime.Application.Interfaces;
using Planora.Realtime.Infrastructure.Hubs;
using Planora.Realtime.Infrastructure.Services;
using Microsoft.AspNetCore.SignalR;
using Microsoft.Extensions.Logging;
using Moq;

namespace Planora.UnitTests.Services.RealtimeApi.Infrastructure;

public class NotificationInfrastructureTests
{
    [Fact]
    [Trait("TestType", "Functional")]
    [Trait("TestType", "System")]
    [Trait("TestType", "Regression")]
    public async Task NotificationService_SendsToUserAllAndNamedGroup()
    {
        var userProxy = new Mock<IClientProxy>();
        var allProxy = new Mock<IClientProxy>();
        var groupProxy = new Mock<IClientProxy>();
        var clients = new Mock<IHubClients>();
        clients.Setup(x => x.Group("user:user-1")).Returns(userProxy.Object);
        clients.SetupGet(x => x.All).Returns(allProxy.Object);
        clients.Setup(x => x.Group("admins")).Returns(groupProxy.Object);
        var hubContext = new Mock<IHubContext<NotificationHub>>();
        hubContext.SetupGet(x => x.Clients).Returns(clients.Object);
        var service = new NotificationService(hubContext.Object, Mock.Of<ILogger<NotificationService>>());

        await service.SendNotificationAsync("user-1", "Personal", "info");
        await service.SendToAllAsync("Broadcast", "warning");
        await service.SendToGroupAsync("admins", "Grouped", "success");

        VerifyNotification(userProxy, "Personal", "info");
        VerifyNotification(allProxy, "Broadcast", "warning");
        VerifyNotification(groupProxy, "Grouped", "success");
    }

    [Fact]
    [Trait("TestType", "Functional")]
    [Trait("TestType", "Regression")]
    public async Task NotificationService_PropagatesHubSendFailures()
    {
        var userProxy = new Mock<IClientProxy>();
        userProxy
            .Setup(x => x.SendCoreAsync("ReceiveNotification", It.IsAny<object?[]>(), It.IsAny<CancellationToken>()))
            .ThrowsAsync(new InvalidOperationException("user hub down"));
        var allProxy = new Mock<IClientProxy>();
        allProxy
            .Setup(x => x.SendCoreAsync("ReceiveNotification", It.IsAny<object?[]>(), It.IsAny<CancellationToken>()))
            .ThrowsAsync(new InvalidOperationException("broadcast hub down"));
        var groupProxy = new Mock<IClientProxy>();
        groupProxy
            .Setup(x => x.SendCoreAsync("ReceiveNotification", It.IsAny<object?[]>(), It.IsAny<CancellationToken>()))
            .ThrowsAsync(new InvalidOperationException("group hub down"));
        var clients = new Mock<IHubClients>();
        clients.Setup(x => x.Group("user:user-1")).Returns(userProxy.Object);
        clients.SetupGet(x => x.All).Returns(allProxy.Object);
        clients.Setup(x => x.Group("admins")).Returns(groupProxy.Object);
        var hubContext = new Mock<IHubContext<NotificationHub>>();
        hubContext.SetupGet(x => x.Clients).Returns(clients.Object);
        var service = new NotificationService(hubContext.Object, Mock.Of<ILogger<NotificationService>>());

        await Assert.ThrowsAsync<InvalidOperationException>(() =>
            service.SendNotificationAsync("user-1", "Personal", "info"));
        await Assert.ThrowsAsync<InvalidOperationException>(() =>
            service.SendToAllAsync("Broadcast", "warning"));
        await Assert.ThrowsAsync<InvalidOperationException>(() =>
            service.SendToGroupAsync("admins", "Grouped", "success"));
    }

    [Fact]
    [Trait("TestType", "Functional")]
    [Trait("TestType", "System")]
    [Trait("TestType", "Regression")]
    public async Task NotificationHub_TracksUserGroupMembershipAndSubscriptions()
    {
        var groups = new Mock<IGroupManager>();
        var connectionManager = new Mock<IConnectionManager>();
        var hub = new NotificationHub(Mock.Of<ILogger<NotificationHub>>(), connectionManager.Object, Mock.Of<ITaskBranchAuthorizer>(), RealtimeSessionMonitorTests.CreateMonitor())
        {
            Context = HubContext("user-1", "conn-1"),
            Groups = groups.Object
        };

        await hub.OnConnectedAsync();
        await hub.Subscribe("announcements");
        await hub.Unsubscribe("announcements");
        await hub.OnDisconnectedAsync(null);

        groups.Verify(x => x.AddToGroupAsync("conn-1", "user:user-1", It.IsAny<CancellationToken>()), Times.Once);
        groups.Verify(x => x.RemoveFromGroupAsync("conn-1", "user:user-1", It.IsAny<CancellationToken>()), Times.Once);
        groups.Verify(x => x.AddToGroupAsync("conn-1", "announcements", It.IsAny<CancellationToken>()), Times.Once);
        groups.Verify(x => x.RemoveFromGroupAsync("conn-1", "announcements", It.IsAny<CancellationToken>()), Times.Once);
        connectionManager.Verify(x => x.AddConnectionAsync("user-1", "conn-1"), Times.Once);
        connectionManager.Verify(x => x.RemoveConnectionAsync("user-1", "conn-1"), Times.Once);
    }

    [Fact]
    [Trait("TestType", "Security")]
    [Trait("TestType", "Regression")]
    public async Task NotificationHub_RejectsSubscriptionToDisallowedTopics()
    {
        var groups = new Mock<IGroupManager>();
        var connectionManager = new Mock<IConnectionManager>();
        var hub = new NotificationHub(Mock.Of<ILogger<NotificationHub>>(), connectionManager.Object, Mock.Of<ITaskBranchAuthorizer>(), RealtimeSessionMonitorTests.CreateMonitor())
        {
            Context = HubContext("user-1", "conn-1"),
            Groups = groups.Object
        };

        // Attempt to subscribe to arbitrary topics including a user group of another user
        await hub.Subscribe("user:user-2");
        await hub.Subscribe("admin");
        await hub.Subscribe("*");

        // None of the disallowed topics should result in a group add
        groups.Verify(
            x => x.AddToGroupAsync(It.IsAny<string>(), It.IsAny<string>(), It.IsAny<CancellationToken>()),
            Times.Never);
    }

    [Fact]
    [Trait("TestType", "Security")]
    [Trait("TestType", "Regression")]
    public async Task NotificationHub_DoesNotTrackAnonymousConnections()
    {
        var groups = new Mock<IGroupManager>();
        var connectionManager = new Mock<IConnectionManager>();
        var hub = new NotificationHub(Mock.Of<ILogger<NotificationHub>>(), connectionManager.Object, Mock.Of<ITaskBranchAuthorizer>(), RealtimeSessionMonitorTests.CreateMonitor())
        {
            Context = HubContext(userId: null, connectionId: "conn-anon"),
            Groups = groups.Object
        };

        await hub.OnConnectedAsync();
        await hub.OnDisconnectedAsync(null);

        groups.VerifyNoOtherCalls();
        connectionManager.VerifyNoOtherCalls();
    }

    // ── Branch rooms (authorized) + typing presence ──────────────────────────────

    [Fact]
    [Trait("TestType", "Security")]
    public async Task JoinTask_WhenAuthorized_AddsToBranchRoom()
    {
        var userId = Guid.NewGuid();
        var taskId = Guid.NewGuid();
        var groups = new Mock<IGroupManager>();
        var authorizer = new Mock<ITaskBranchAuthorizer>();
        authorizer.Setup(x => x.CanAccessBranchAsync(taskId, userId, It.IsAny<CancellationToken>())).ReturnsAsync(true);

        var hub = new NotificationHub(Mock.Of<ILogger<NotificationHub>>(), Mock.Of<IConnectionManager>(), authorizer.Object, RealtimeSessionMonitorTests.CreateMonitor())
        {
            Context = HubContext(userId.ToString(), "conn-1"),
            Groups = groups.Object,
        };

        await hub.JoinTask(taskId.ToString());

        groups.Verify(x => x.AddToGroupAsync("conn-1", $"task:{taskId}:user:{userId}", It.IsAny<CancellationToken>()), Times.Once);
    }

    [Fact]
    [Trait("TestType", "Security")]
    public async Task JoinTask_WhenDeniedOrMalformed_DoesNotJoin()
    {
        var userId = Guid.NewGuid();
        var taskId = Guid.NewGuid();
        var groups = new Mock<IGroupManager>();
        var authorizer = new Mock<ITaskBranchAuthorizer>();
        authorizer.Setup(x => x.CanAccessBranchAsync(It.IsAny<Guid>(), It.IsAny<Guid>(), It.IsAny<CancellationToken>())).ReturnsAsync(false);

        var hub = new NotificationHub(Mock.Of<ILogger<NotificationHub>>(), Mock.Of<IConnectionManager>(), authorizer.Object, RealtimeSessionMonitorTests.CreateMonitor())
        {
            Context = HubContext(userId.ToString(), "conn-1"),
            Groups = groups.Object,
        };

        await hub.JoinTask(taskId.ToString());   // authorizer denies
        await hub.JoinTask("not-a-guid");          // malformed id

        groups.Verify(x => x.AddToGroupAsync(It.IsAny<string>(), It.IsAny<string>(), It.IsAny<CancellationToken>()), Times.Never);
    }

    [Fact]
    [Trait("TestType", "Functional")]
    public async Task StartTyping_AfterJoin_RelaysToOthersInRoom()
    {
        var userId = Guid.NewGuid();
        var taskId = Guid.NewGuid();
        var othersProxy = new Mock<IClientProxy>();
        var clients = new Mock<IHubCallerClients>();
        clients.Setup(x => x.GroupExcept($"task:{taskId}:user:{userId}", It.IsAny<IReadOnlyList<string>>())).Returns(othersProxy.Object);
        var authorizer = new Mock<ITaskBranchAuthorizer>();
        authorizer.Setup(x => x.CanAccessBranchAsync(taskId, userId, It.IsAny<CancellationToken>())).ReturnsAsync(true);
        authorizer.Setup(x => x.GetAudienceAsync(taskId, userId, It.IsAny<CancellationToken>())).ReturnsAsync(new[] { userId });

        var hub = new NotificationHub(Mock.Of<ILogger<NotificationHub>>(), Mock.Of<IConnectionManager>(), authorizer.Object, RealtimeSessionMonitorTests.CreateMonitor())
        {
            Context = HubContext(userId.ToString(), "conn-1"),
            Groups = Mock.Of<IGroupManager>(),
            Clients = clients.Object,
        };

        await hub.JoinTask(taskId.ToString());
        await hub.StartTyping(taskId.ToString());

        othersProxy.Verify(
            x => x.SendCoreAsync("UserTyping", It.Is<object?[]>(a => a.Length == 1), It.IsAny<CancellationToken>()),
            Times.Once);
    }

    [Fact]
    [Trait("TestType", "Security")]
    public async Task StartTyping_WithoutJoiningRoom_IsIgnored()
    {
        var userId = Guid.NewGuid();
        var taskId = Guid.NewGuid();
        var othersProxy = new Mock<IClientProxy>();
        var clients = new Mock<IHubCallerClients>();
        var group = $"task:{taskId}:user:{userId}";
        clients.Setup(x => x.GroupExcept(group, It.Is<IReadOnlyList<string>>(ids =>
            ids.Count == 1 && ids[0] == "conn-1"))).Returns(othersProxy.Object);
        var authorizer = new Mock<ITaskBranchAuthorizer>();
        authorizer.Setup(x => x.CanAccessBranchAsync(taskId, userId, It.IsAny<CancellationToken>())).ReturnsAsync(true);
        authorizer.Setup(x => x.GetAudienceAsync(taskId, userId, It.IsAny<CancellationToken>())).ReturnsAsync(new[] { userId });

        var hub = new NotificationHub(Mock.Of<ILogger<NotificationHub>>(), Mock.Of<IConnectionManager>(), authorizer.Object, RealtimeSessionMonitorTests.CreateMonitor())
        {
            Context = HubContext(userId.ToString(), "conn-1"),
            Groups = Mock.Of<IGroupManager>(),
            Clients = clients.Object,
        };

        await hub.StartTyping(taskId.ToString()); // never joined → must not relay typing noise

        authorizer.VerifyNoOtherCalls();
        clients.VerifyNoOtherCalls();
        othersProxy.VerifyNoOtherCalls();

        // The same session and audience must deliver once the connection joins.
        await hub.JoinTask(taskId.ToString());
        await hub.StartTyping(taskId.ToString());

        authorizer.Verify(x => x.GetAudienceAsync(taskId, userId, It.IsAny<CancellationToken>()), Times.Once);
        othersProxy.Verify(x => x.SendCoreAsync("UserTyping", It.IsAny<object?[]>(), It.IsAny<CancellationToken>()), Times.Once);
    }

    [Fact]
    [Trait("TestType", "Functional")]
    public async Task OnDisconnected_ClearsTypingForJoinedRooms()
    {
        var userId = Guid.NewGuid();
        var taskId = Guid.NewGuid();
        var othersProxy = new Mock<IClientProxy>();
        var clients = new Mock<IHubCallerClients>();
        clients.Setup(x => x.GroupExcept($"task:{taskId}:user:{userId}", It.IsAny<IReadOnlyList<string>>())).Returns(othersProxy.Object);
        var authorizer = new Mock<ITaskBranchAuthorizer>();
        authorizer.Setup(x => x.CanAccessBranchAsync(taskId, userId, It.IsAny<CancellationToken>())).ReturnsAsync(true);
        authorizer.Setup(x => x.GetAudienceAsync(taskId, userId, It.IsAny<CancellationToken>())).ReturnsAsync(new[] { userId });

        var hub = new NotificationHub(Mock.Of<ILogger<NotificationHub>>(), Mock.Of<IConnectionManager>(), authorizer.Object, RealtimeSessionMonitorTests.CreateMonitor())
        {
            Context = HubContext(userId.ToString(), "conn-1"),
            Groups = Mock.Of<IGroupManager>(),
            Clients = clients.Object,
        };

        await hub.JoinTask(taskId.ToString());
        await hub.OnDisconnectedAsync(null);

        othersProxy.Verify(
            x => x.SendCoreAsync("UserStoppedTyping", It.Is<object?[]>(a => a.Length == 1), It.IsAny<CancellationToken>()),
            Times.Once);
    }

    private static void VerifyNotification(Mock<IClientProxy> proxy, string message, string type)
    {
        proxy.Verify(
            x => x.SendCoreAsync(
                "ReceiveNotification",
                It.Is<object?[]>(args => args.Length == 1
                    && args[0]!.ToString()!.Contains(message, StringComparison.Ordinal)
                    && args[0]!.ToString()!.Contains(type, StringComparison.Ordinal)),
                It.IsAny<CancellationToken>()),
            Times.Once);
    }

    private static HubCallerContext HubContext(string? userId, string connectionId)
    {
        var context = new Mock<HubCallerContext>();
        context.SetupGet(x => x.UserIdentifier).Returns(userId);
        context.SetupGet(x => x.ConnectionId).Returns(connectionId);
        // The hub stores per-connection branch-room membership in Context.Items (for typing authz
        // and disconnect cleanup); back it with a real dictionary so those paths don't NRE.
        context.SetupGet(x => x.Items).Returns(new Dictionary<object, object?>());
        context.SetupGet(x => x.User).Returns(RealtimeSessionMonitorTests.Principal(
            Guid.TryParse(userId, out var userGuid) ? userGuid : Guid.NewGuid(),
            DateTimeOffset.UtcNow.AddMinutes(-5), DateTimeOffset.UtcNow.AddMinutes(10)));
        return context.Object;
    }
}
