using System.Collections.Concurrent;
using System.Net;
using System.Security.Claims;
using Grpc.Core;
using Grpc.Net.Client;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Server.Kestrel.Core;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using Moq;
using Planora.BuildingBlocks.Infrastructure.Grpc;
using Planora.GrpcContracts;
using Planora.Realtime.Api.Controllers;
using Planora.Realtime.Api.Grpc;
using Planora.Realtime.Application.Interfaces;
using HttpRequests = Planora.Realtime.Application.Requests;

namespace Planora.UnitTests.Services.RealtimeApi.Infrastructure;

[Trait("TestType", "Regression")]
public sealed class NotificationLogPrivacyTests
{
    private const string Marker = "synthetic-private-notification";
    private const string Body = Marker + "\r\nsecond line";
    private const string Recipient = "11111111-1111-4111-8111-111111111111";

    [Theory]
    [InlineData(true, false)]
    [InlineData(false, false)]
    [InlineData(true, true)]
    [InlineData(false, true)]
    public async Task Grpc_DeliversOriginalBodyAndLogsOnlyOutcome(bool broadcast, bool reject)
    {
        var key = Guid.NewGuid().ToString("N");
        var builder = WebApplication.CreateBuilder();
        builder.Configuration.Sources.Clear();
        builder.Configuration.AddInMemoryCollection();
        builder.WebHost.ConfigureKestrel(server =>
            server.Listen(IPAddress.Loopback, 0, port => port.Protocols = HttpProtocols.Http2));
        builder.Configuration["GrpcSettings:ServiceKey"] = key;
        var logs = new CaptureLogger<RealtimeGrpcService>();
        var service = Delivery(broadcast, reject);
        builder.Logging.ClearProviders();
        builder.Services.AddSingleton<ILogger<RealtimeGrpcService>>(logs);
        builder.Services.AddSingleton(service.Object);
        builder.Services.AddSingleton<ServiceKeyServerInterceptor>();
        builder.Services.AddGrpc(options => options.Interceptors.Add<ServiceKeyServerInterceptor>());
        await using var app = builder.Build();
        app.MapGrpcService<RealtimeGrpcService>();
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(15));
        await app.StartAsync(timeout.Token);
        using var channel = GrpcChannel.ForAddress(app.Urls.Single(), new GrpcChannelOptions
        {
            HttpHandler = new SocketsHttpHandler { UseProxy = false }
        });
        var client = new RealtimeService.RealtimeServiceClient(channel);
        async Task InvokeAsync(Metadata headers)
        {
            if (broadcast)
            {
                var response = await client.BroadcastNotificationAsync(
                    new BroadcastNotificationRequest { Message = Body, Type = "info" }, headers,
                    cancellationToken: timeout.Token);
                Assert.True(response.Success);
            }
            else
            {
                var response = await client.SendNotificationAsync(
                    new SendNotificationRequest { Message = Body, UserId = Recipient, Type = "info" }, headers,
                    cancellationToken: timeout.Token);
                Assert.True(response.Success);
            }
        }

        var denied = await Assert.ThrowsAsync<RpcException>(() => InvokeAsync(new Metadata()));
        Assert.Equal(StatusCode.Unauthenticated, denied.StatusCode);
        service.VerifyNoOtherCalls();
        var authenticated = new Metadata { { "x-service-key", key } };
        if (reject)
        {
            var error = await Assert.ThrowsAsync<RpcException>(() => InvokeAsync(authenticated));
            Assert.Equal(StatusCode.Unknown, error.StatusCode);
        }
        else await InvokeAsync(authenticated);

        VerifyDelivery(service, broadcast);
        logs.AssertPrivate();
        Assert.Contains(logs.Entries, entry => entry.Level == (reject ? LogLevel.Error : LogLevel.Information));
    }

    [Theory]
    [InlineData(false, false)]
    [InlineData(true, false)]
    [InlineData(false, true)]
    public async Task AdminController_LogsNeitherContentNorRejectedInput(bool broadcast, bool invalidType)
    {
        var logs = new CaptureLogger<NotificationsController>();
        var service = Delivery(broadcast, false);
        var controller = new NotificationsController(service.Object, Mock.Of<INotificationReadStore>(), logs)
        {
            ControllerContext = new ControllerContext
            {
                HttpContext = new DefaultHttpContext
                {
                    User = new ClaimsPrincipal(new ClaimsIdentity([new Claim("sub", Recipient)], "fixture"))
                }
            }
        };
        var result = broadcast
            ? await controller.BroadcastNotification(new HttpRequests.BroadcastNotificationRequest { Message = Body, Type = "info" })
            : await controller.SendNotification(new HttpRequests.SendNotificationRequest { Message = Body, Type = invalidType ? Body : "info" });
        if (invalidType)
        {
            Assert.IsType<BadRequestObjectResult>(result);
            service.VerifyNoOtherCalls();
        }
        else
        {
            Assert.IsType<OkObjectResult>(result);
            VerifyDelivery(service, broadcast);
        }
        logs.AssertPrivate();
    }

    private static Mock<INotificationService> Delivery(bool broadcast, bool reject)
    {
        var service = new Mock<INotificationService>(MockBehavior.Strict);
        var call = broadcast
            ? service.Setup(s => s.SendToAllAsync(Body, "info", It.IsAny<CancellationToken>()))
            : service.Setup(s => s.SendNotificationAsync(Recipient, Body, "info", It.IsAny<CancellationToken>()));
        if (reject) call.ThrowsAsync(new InvalidOperationException("Synthetic delivery failure " + Body));
        else call.Returns(Task.CompletedTask);
        return service;
    }

    private static void VerifyDelivery(Mock<INotificationService> service, bool broadcast)
    {
        if (broadcast)
            service.Verify(s => s.SendToAllAsync(Body, "info", It.IsAny<CancellationToken>()), Times.Once);
        else
            service.Verify(s => s.SendNotificationAsync(Recipient, Body, "info", It.IsAny<CancellationToken>()), Times.Once);
        service.VerifyNoOtherCalls();
    }

    private sealed class CaptureLogger<T> : ILogger<T>
    {
        public ConcurrentQueue<(LogLevel Level, string Text)> Entries { get; } = new();
        public bool IsEnabled(LogLevel level) => true;
        public IDisposable? BeginScope<TState>(TState state) where TState : notnull => null;

        public void Log<TState>(LogLevel level, EventId id, TState state, Exception? error, Func<TState, Exception?, string> format)
        {
            Entries.Enqueue((level, format(state, error)));
            if (state is IEnumerable<KeyValuePair<string, object?>> fields)
                foreach (var field in fields) Entries.Enqueue((level, field.Value?.ToString() ?? ""));
            if (error is not null) Entries.Enqueue((level, error.ToString()));
        }

        public void AssertPrivate()
        {
            Assert.NotEmpty(Entries);
            Assert.All(Entries, entry => Assert.DoesNotContain(Marker, entry.Text));
        }
    }
}
