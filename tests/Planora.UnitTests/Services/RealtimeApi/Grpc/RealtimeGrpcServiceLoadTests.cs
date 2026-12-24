using Planora.Realtime.Api.Grpc;
using Planora.Realtime.Application.Interfaces;
using Planora.GrpcContracts;
using Microsoft.Extensions.Logging;
using Moq;
using Planora.UnitTests.Shared;
using Xunit;

namespace Planora.UnitTests.Services.RealtimeApi.Grpc;

public class RealtimeGrpcServiceLoadTests
{
    [Fact]
    public async Task SendNotification_ShouldHandleHighConcurrency()
    {
        var recipients = Enumerable.Range(0, 200).Select(_ => Guid.NewGuid().ToString()).ToArray();
        var pending = recipients.ToDictionary(id => id,
            _ => new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously));
        var notifications = new Mock<INotificationService>(MockBehavior.Strict);
        notifications
            .Setup(x => x.SendNotificationAsync(It.IsAny<string>(), "LoadTest", "Info", It.IsAny<CancellationToken>()))
            .Returns((string id, string _, string _, CancellationToken token) => pending[id].Task.WaitAsync(token));
        var service = new RealtimeGrpcService(notifications.Object, Mock.Of<ILogger<RealtimeGrpcService>>());

        var calls = recipients.Select(id => service.SendNotification(
            new SendNotificationRequest { UserId = id, Message = "LoadTest", Type = "Info" },
            new FakeServerCallContext())).ToArray();

        // All 200 calls must have reached the service before any reply is allowed.
        Assert.All(calls, call => Assert.False(call.IsCompleted));
        Assert.Equal(recipients.Order(), notifications.Invocations.Select(x => (string)x.Arguments[0]).Order());

        foreach (var id in recipients.Reverse())
            pending[id].SetResult();

        var replies = await Task.WhenAll(calls).WaitAsync(TimeSpan.FromSeconds(10));
        Assert.All(replies, reply => Assert.True(reply.Success));
    }

    [Fact]
    public async Task SendNotification_CancellingOneCallLeavesTheOtherPending()
    {
        var release = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var notifications = new Mock<INotificationService>();
        notifications
            .Setup(x => x.SendNotificationAsync(It.IsAny<string>(), "LoadTest", "Info", It.IsAny<CancellationToken>()))
            .Returns((string _, string _, string _, CancellationToken token) => release.Task.WaitAsync(token));
        var service = new RealtimeGrpcService(notifications.Object, Mock.Of<ILogger<RealtimeGrpcService>>());
        using var cancellation = new CancellationTokenSource();
        var request = new SendNotificationRequest { UserId = Guid.NewGuid().ToString(), Message = "LoadTest", Type = "Info" };
        var first = service.SendNotification(request, new FakeServerCallContext(cancellation.Token));
        var second = service.SendNotification(request.Clone(), new FakeServerCallContext());

        cancellation.Cancel();
        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => first.WaitAsync(TimeSpan.FromSeconds(5)));
        Assert.False(second.IsCompleted);
        release.SetResult();
        Assert.True((await second.WaitAsync(TimeSpan.FromSeconds(5))).Success);
    }
}
