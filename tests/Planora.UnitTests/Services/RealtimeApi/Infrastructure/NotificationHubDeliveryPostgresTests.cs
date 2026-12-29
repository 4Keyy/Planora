using System.Net.WebSockets;
using System.Runtime.CompilerServices;
using System.Text;
using System.Text.Json;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.SignalR;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Logging.Abstractions;
using Moq;
using Planora.BuildingBlocks.Application.Messaging;
using Planora.BuildingBlocks.Application.Messaging.Events;
using Planora.Realtime.Application.Handlers;
using Planora.Realtime.Application.Interfaces;
using Planora.Realtime.Domain.Entities;
using Planora.Realtime.Infrastructure.Hubs;
using Planora.Realtime.Infrastructure.Persistence;
using Planora.Realtime.Infrastructure.Services;
using Planora.UnitTests.BuildingBlocks.Retention.Postgres;

namespace Planora.UnitTests.Services.RealtimeApi.Infrastructure;

[Trait("TestType", "Integration")]
public sealed class NotificationHubDeliveryPostgresTests
{
    [PostgresFact]
    public async Task Redelivery_OnlyOriginalRecipientGetsStoredReadPayloadAndCleanupBlocksLatePush()
    {
        await using var database = await TemporaryDatabase.CreateAsync();
        var user = Guid.NewGuid();
        var other = Guid.NewGuid();
        var task = Guid.NewGuid();
        var evt = new NotificationEvent(user, "Title", "Body", NotificationType.CommentAdded, task);
        var note = new Notification(user, evt.Title, evt.Message, evt.Type, evt.OccurredOn, evt.Id, task);
        await using (var seed = Context())
        {
            await seed.Database.MigrateAsync();
            Assert.NotNull(await Store(seed).PreparePushAsync(note));
            await new NotificationReadStore(seed).MarkReadAsync(user, false, null, [note.Id]);
        }

        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(20));
        var token = timeout.Token;
        var access = new Mock<ITaskBranchAuthorizer>(MockBehavior.Strict);
        access.Setup(a => a.GetAudienceAsync(task, user, token)).ReturnsAsync(Array.Empty<Guid>());
        await using var app = await StartAsync(user, other, access.Object, token);
        await using var recipient = await Peer.ConnectAsync(app, user, token);
        await using var stranger = await Peer.ConnectAsync(app, other, token);

        // A pending message is not a grant. Neither replay nor a first late arrival
        // should be pushed or reserved while the recipient has lost access.
        await DispatchAsync(evt);
        await DispatchAsync(new NotificationEvent(user, "Title", "Late", NotificationType.CommentAdded, task));
        Assert.Empty(await recipient.DrainAsync());
        Assert.Empty(await stranger.DrainAsync());
        await using (var denied = Context())
        {
            Assert.Equal(note.Id, (await denied.Notifications.AsNoTracking().SingleAsync(token)).Id);
            Assert.Equal(1, (await denied.NotificationDeliveries.AsNoTracking().SingleAsync(token)).AttemptCount);
        }

        access.Setup(a => a.GetAudienceAsync(task, user, token)).ReturnsAsync([user]);
        await DispatchAsync(evt);
        await DispatchAsync(evt);

        var message = Assert.Single(await recipient.DrainAsync());
        Assert.Equal("ReceiveNotification", message.GetProperty("target").GetString());
        var payload = message.GetProperty("arguments")[0];
        Assert.Equal(note.Id, payload.GetProperty("id").GetGuid());
        Assert.Equal(user, payload.GetProperty("userId").GetGuid());
        Assert.True(payload.GetProperty("isReplay").GetBoolean());
        Assert.True(payload.GetProperty("isRead").GetBoolean());
        Assert.Empty(await stranger.DrainAsync());

        await using var check = Context();
        var delivered = await check.NotificationDeliveries.AsNoTracking().SingleAsync(token);
        Assert.NotNull(delivered.DeliveredAtUtc);
        Assert.Equal(2, delivered.AttemptCount);
        Assert.Equal(1, await Store(check).DeleteByTaskIdAsync(task, token));
        await DispatchAsync(evt);
        await DispatchAsync(new NotificationEvent(user, "Title", "Late", NotificationType.CommentAdded, task));
        Assert.Empty(await recipient.DrainAsync());
        Assert.Empty(await stranger.DrainAsync());
        Assert.Empty(await check.Notifications.IgnoreQueryFilters().ToListAsync(token));
        Assert.Empty(await check.NotificationDeliveries.ToListAsync(token));

        RealtimeDbContext Context() => new(database.Options<RealtimeDbContext>(), Mock.Of<IDomainEventDispatcher>());
        static NotificationStore Store(RealtimeDbContext db) => new(db, NullLogger<NotificationStore>.Instance);
        async Task DispatchAsync(NotificationEvent notification)
        {
            await using var db = Context();
            var handler = new NotificationEventHandler(NullLogger<NotificationEventHandler>.Instance, Store(db),
                app.Services.GetRequiredService<NotificationService>(), access.Object);
            await handler.HandleAsync(notification, token);
        }
    }

    [Fact]
    public async Task JoinedViewer_AfterRevocation_GetsNeitherBranchChangesNorTypingOnOpenSocket()
    {
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(20));
        var token = timeout.Token;
        var owner = Guid.NewGuid();
        var viewer = Guid.NewGuid();
        var task = Guid.NewGuid();
        var access = new Mock<ITaskBranchAuthorizer>();
        access.Setup(a => a.CanAccessBranchAsync(task, It.IsAny<Guid>(), It.IsAny<CancellationToken>())).ReturnsAsync(true);
        access.Setup(a => a.GetAudienceAsync(task, owner, It.IsAny<CancellationToken>())).ReturnsAsync([owner, viewer]);
        await using var app = await StartAsync(owner, viewer, access.Object, token);
        await using var actor = await Peer.ConnectAsync(app, owner, token);
        await using var observer = await Peer.ConnectAsync(app, viewer, token);
        Assert.Empty(await actor.InvokeAsync("JoinTask", task.ToString()));
        Assert.Empty(await observer.InvokeAsync("JoinTask", task.ToString()));
        var broadcaster = app.Services.GetRequiredService<RealtimeBroadcaster>();

        await broadcaster.BranchChangedAsync(task, "comment.added", Guid.NewGuid(), owner, token);
        Assert.Single(await actor.InvokeAsync("StartTyping", task.ToString()));
        var before = await observer.DrainAsync();
        Assert.Equal(new[] { "BranchChanged", "UserTyping" }, before.Select(m => m.GetProperty("target").GetString()));

        access.Setup(a => a.GetAudienceAsync(task, owner, It.IsAny<CancellationToken>())).ReturnsAsync([owner]);
        await broadcaster.BranchChangedAsync(task, "comment.added", Guid.NewGuid(), owner, token);
        var received = Assert.Single(await actor.InvokeAsync("StartTyping", task.ToString()));
        Assert.Equal("BranchChanged", received.GetProperty("target").GetString());
        Assert.Empty(await observer.DrainAsync());
    }

    private static async Task<WebApplication> StartAsync(Guid first, Guid second, ITaskBranchAuthorizer access,
        CancellationToken token)
    {
        var builder = WebApplication.CreateBuilder(new WebApplicationOptions { EnvironmentName = "Testing" });
        builder.Configuration.Sources.Clear();
        builder.Configuration.AddInMemoryCollection();
        builder.Logging.ClearProviders();
        builder.WebHost.UseUrls("http://127.0.0.1:0");
        builder.Services.AddAuthorization();
        builder.Services.AddSignalR();
        builder.Services.AddSingleton(access);
        builder.Services.AddSingleton<IConnectionManager, ConnectionManager>();
        builder.Services.AddSingleton(sp => RealtimeSessionMonitorTests.CreateMonitor(
            manager: sp.GetRequiredService<IConnectionManager>(), hubContext: sp.GetRequiredService<IHubContext<NotificationHub>>()));
        builder.Services.AddSingleton<NotificationService>();
        builder.Services.AddSingleton<RealtimeBroadcaster>();
        var app = builder.Build();
        app.UseRouting();
        app.Use((context, next) =>
        {
            if (Guid.TryParse(context.Request.Headers["X-Test-Viewer"], out var user) && (user == first || user == second))
            {
                var now = DateTimeOffset.UtcNow;
                context.User = RealtimeSessionMonitorTests.Principal(user, now.AddMinutes(-1), now.AddMinutes(2));
            }
            return next(context);
        });
        app.UseAuthorization();
        app.MapHub<NotificationHub>("/hubs/notifications");
        await app.StartAsync(token);
        return app;
    }

    // A hub completion fences earlier sends on this socket. No sleep or "quiet for N ms" assertion.
    private sealed class Peer : IAsyncDisposable
    {
        private readonly ClientWebSocket _socket = new();
        private readonly IAsyncEnumerator<JsonElement> _frames;
        private readonly CancellationToken _token;

        private Peer(CancellationToken token)
        {
            _token = token;
            _frames = FramesAsync(token).GetAsyncEnumerator();
        }

        public static async Task<Peer> ConnectAsync(WebApplication app, Guid user, CancellationToken token)
        {
            var peer = new Peer(token);
            try
            {
                peer._socket.Options.SetRequestHeader("X-Test-Viewer", user.ToString());
                var uri = new UriBuilder(app.Urls.Single()) { Scheme = "ws", Path = "/hubs/notifications" };
                await peer._socket.ConnectAsync(uri.Uri, token);
                await peer.SendAsync(new { protocol = "json", version = 1 });
                Assert.True(await peer._frames.MoveNextAsync());
                Assert.Empty(peer._frames.Current.EnumerateObject());
                Assert.Empty(await peer.DrainAsync());
                return peer;
            }
            catch
            {
                await peer.DisposeAsync();
                throw;
            }
        }

        public Task<List<JsonElement>> DrainAsync() => InvokeAsync("Subscribe", "system");

        public async Task<List<JsonElement>> InvokeAsync(string target, string argument)
        {
            var invocationId = Guid.NewGuid().ToString("N");
            await SendAsync(new { type = 1, invocationId, target, arguments = new[] { argument } });
            var events = new List<JsonElement>();
            while (await _frames.MoveNextAsync())
            {
                var frame = _frames.Current;
                var type = frame.GetProperty("type").GetInt32();
                if (type == 6) continue; // SignalR ping
                if (type == 3)
                {
                    Assert.Equal(invocationId, frame.GetProperty("invocationId").GetString());
                    Assert.False(frame.TryGetProperty("error", out _));
                    return events;
                }
                Assert.Equal(1, type);
                events.Add(frame);
            }
            throw new EndOfStreamException("Hub closed before invocation completed.");
        }

        private Task SendAsync(object value) => _socket.SendAsync(
            new ArraySegment<byte>(Encoding.UTF8.GetBytes(JsonSerializer.Serialize(value) + "\u001e")),
            WebSocketMessageType.Text, true, _token);

        private async IAsyncEnumerable<JsonElement> FramesAsync([EnumeratorCancellation] CancellationToken token)
        {
            var buffer = new byte[4096];
            using var frame = new MemoryStream();
            while (true)
            {
                var result = await _socket.ReceiveAsync(buffer.AsMemory(), token);
                if (result.MessageType == WebSocketMessageType.Close) yield break;
                for (var i = 0; i < result.Count; i++)
                {
                    if (buffer[i] != 0x1e)
                    {
                        frame.WriteByte(buffer[i]);
                        continue;
                    }
                    yield return JsonSerializer.Deserialize<JsonElement>(frame.ToArray());
                    frame.SetLength(0);
                }
            }
        }

        public async ValueTask DisposeAsync()
        {
            _socket.Dispose();
            await _frames.DisposeAsync();
        }
    }
}
