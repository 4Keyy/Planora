using Planora.Realtime.Infrastructure.Services;
using Microsoft.Extensions.Logging;
using Moq;

namespace Planora.UnitTests.Services.RealtimeApi.Infrastructure;

public class ConnectionManagerTests
{
    [Fact]
    [Trait("TestType", "System")]
    [Trait("TestType", "Functional")]
    public async Task ConnectionManager_ShouldTrackMultipleConnectionsAndCleanupEmptyUsers()
    {
        var manager = new ConnectionManager(Mock.Of<ILogger<ConnectionManager>>());

        await manager.AddConnectionAsync("user-1", "conn-1");
        await manager.AddConnectionAsync("user-1", "conn-2");
        await manager.AddConnectionAsync("user-2", "conn-3");
        await manager.AddConnectionAsync("user-1", "conn-1");

        Assert.Equal(3, manager.GetTotalConnections());
        Assert.Equal(new[] { "conn-1", "conn-2" }.OrderBy(x => x), manager.GetUserConnections("user-1").OrderBy(x => x));

        await manager.RemoveConnectionAsync("user-1", "conn-1");
        Assert.Single(manager.GetUserConnections("user-1"));
        Assert.Equal(2, manager.GetTotalConnections());

        await manager.RemoveConnectionAsync("user-1", "conn-2");
        Assert.Empty(manager.GetUserConnections("user-1"));
        Assert.Equal(1, manager.GetTotalConnections());

        await manager.RemoveConnectionAsync("missing", "conn");
        Assert.Equal(1, manager.GetTotalConnections());
    }

    [Fact]
    [Trait("TestType", "Load")]
    [Trait("TestType", "Regression")]
    public async Task ConnectionManager_ShouldHandleConcurrentConnectAndDisconnectBursts()
    {
        var manager = new ConnectionManager(Mock.Of<ILogger<ConnectionManager>>());
        const int users = 25;
        const int connectionsPerUser = 20;
        var connections = (from user in Enumerable.Range(0, users)
                           from index in Enumerable.Range(0, connectionsPerUser)
                           select (User: $"user-{user}", Id: $"conn-{user}-{index}")).ToArray();

        await RunTogether(connections.Select(c =>
            (Func<Task>)(() => manager.AddConnectionAsync(c.User, c.Id))).ToArray());

        Assert.Equal(users * connectionsPerUser, manager.GetTotalConnections());
        foreach (var group in connections.GroupBy(c => c.User))
            Assert.Equal(group.Select(c => c.Id).Order(), manager.GetUserConnections(group.Key).Order());

        await RunTogether(connections.Select(c =>
            (Func<Task>)(() => manager.RemoveConnectionAsync(c.User, c.Id))).ToArray());

        Assert.Equal(0, manager.GetTotalConnections());
        foreach (var user in connections.Select(c => c.User).Distinct())
            Assert.Empty(manager.GetUserConnections(user));
    }

    [Fact]
    [Trait("TestType", "Load")]
    [Trait("TestType", "Regression")]
    public async Task ConnectionManager_ConcurrentLastRemoveAndNewAdd_DoesNotOrphanTheNewConnection()
    {
        var manager = new ConnectionManager(Mock.Of<ILogger<ConnectionManager>>());
        const string user = "race-user";

        for (var i = 0; i < 500; i++)
        {
            var next = $"new-{i}";
            await manager.AddConnectionAsync(user, "seed");

            await RunTogether(
                () => manager.RemoveConnectionAsync(user, "seed"),
                () => manager.AddConnectionAsync(user, next));

            Assert.Equal(new[] { next }, manager.GetUserConnections(user));
            Assert.Equal(1, manager.GetTotalConnections());

            await manager.RemoveConnectionAsync(user, next);
            Assert.Equal(0, manager.GetTotalConnections());
        }
    }

    // The manager mutates synchronously. Queue the calls themselves and release them
    // only once every worker is ready, without blocking pool threads at the gate.
    private static async Task RunTogether(params Func<Task>[] operations)
    {
        var start = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var remaining = operations.Length;
        var workers = operations.Select(operation => Task.Run(async () =>
        {
            if (Interlocked.Decrement(ref remaining) == 0)
                start.SetResult();

            await start.Task;
            await operation();
        })).ToArray();

        await Task.WhenAll(workers).WaitAsync(TimeSpan.FromSeconds(10));
    }
}
