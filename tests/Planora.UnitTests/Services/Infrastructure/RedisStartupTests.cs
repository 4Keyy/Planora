using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging.Abstractions;
using Moq;
using Planora.BuildingBlocks.Infrastructure.Configuration;
using Planora.BuildingBlocks.Infrastructure.Resilience;
using StackExchange.Redis;

namespace Planora.UnitTests.Services.Infrastructure;

public sealed class RedisStartupTests
{
    [Theory]
    [InlineData("primary", "realtime", "legacy", "primary")]
    [InlineData("primary", null, null, "primary")]
    [InlineData(null, "realtime", "legacy", "realtime")]
    [InlineData(null, null, "legacy", "legacy")]
    [InlineData(null, null, null, null)]
    public void Resolution_PreservesConfigurationOrder(
        string? named, string? realtime, string? legacy, string? expected)
    {
        var config = new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["ConnectionStrings:Redis"] = named,
            ["Redis:Configuration"] = legacy
        }).Build();

        Assert.Equal(expected, config.GetConfiguredRedis(realtime));
        if (named is null && legacy is null)
            Assert.Throws<InvalidOperationException>(() => ConfigurationValidator.ValidateRedisConfiguration(config));
        else
            ConfigurationValidator.ValidateRedisConfiguration(config);
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task Readiness_RequiresReplyAndHonorsCancellation(bool reply)
    {
        var database = new Mock<IDatabase>(MockBehavior.Strict);
        var pong = new TaskCompletionSource<TimeSpan>(TaskCreationOptions.RunContinuationsAsynchronously);
        database.Setup(db => db.PingAsync(CommandFlags.None)).Returns(pong.Task);
        var connection = new Mock<IConnectionMultiplexer>(MockBehavior.Strict);
        connection.SetupGet(m => m.IsConnected).Returns(true);
        connection.Setup(m => m.GetDatabase(-1, null)).Returns(database.Object);
        using var cts = new CancellationTokenSource(TimeSpan.FromSeconds(5));
        var ready = DependencyWaiter.WaitForRedisAsync(connection.Object, NullLogger.Instance, cts.Token);
        Assert.False(ready.IsCompleted);
        database.Verify(db => db.PingAsync(CommandFlags.None), Times.Once);
        if (reply)
        {
            pong.SetResult(TimeSpan.FromMilliseconds(1));
            await ready;
        }
        else
        {
            cts.Cancel();
            await Assert.ThrowsAnyAsync<OperationCanceledException>(() => ready.WaitAsync(TimeSpan.FromSeconds(2)));
        }
        connection.Verify(m => m.Dispose(), Times.Never);
    }

    [Fact]
    public async Task DisconnectedClient_CannotReportReady()
    {
        var connection = new Mock<IConnectionMultiplexer>(MockBehavior.Strict);
        connection.SetupGet(m => m.IsConnected).Returns(false);
        using var cts = new CancellationTokenSource();
        var ready = DependencyWaiter.WaitForRedisAsync(connection.Object, NullLogger.Instance, cts.Token);
        connection.VerifyGet(m => m.IsConnected, Times.Once);
        Assert.False(ready.IsCompleted);
        cts.Cancel();
        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => ready);
        connection.Verify(m => m.GetDatabase(It.IsAny<int>(), It.IsAny<object>()), Times.Never);
    }
}
