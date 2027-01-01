using Microsoft.AspNetCore.SignalR;
using Planora.Realtime.Application.Interfaces;
using Planora.Realtime.Infrastructure.Hubs;

namespace Planora.Realtime.Infrastructure.Services
{
    /// <summary>
    /// SignalR implementation of <see cref="IRealtimeBroadcaster"/>. Pushes data-sync signals
    /// through the unified hub's group routing. The Redis backplane (configured in Program) makes
    /// these group sends fan out across every RealtimeApi instance, so a recipient connected to a
    /// different node still receives the push.
    /// </summary>
    public sealed class RealtimeBroadcaster : IRealtimeBroadcaster
    {
        private readonly IHubContext<NotificationHub> _hubContext;
        private readonly ILogger<RealtimeBroadcaster> _logger;
        private readonly ITaskBranchAuthorizer _branchAuthorizer;

        public RealtimeBroadcaster(
            IHubContext<NotificationHub> hubContext,
            ILogger<RealtimeBroadcaster> logger,
            ITaskBranchAuthorizer branchAuthorizer)
        {
            _hubContext = hubContext;
            _logger = logger;
            _branchAuthorizer = branchAuthorizer;
        }

        private static string[] PersonalGroups(IReadOnlyList<Guid> ids) =>
            ids.Where(id => id != Guid.Empty).Distinct().Select(id => $"user:{id}").ToArray();

        public Task ChatChangedAsync(IReadOnlyList<Guid> userIds, CancellationToken cancellationToken = default)
        {
            var groups = PersonalGroups(userIds);
            return groups.Length == 0 ? Task.CompletedTask
                : _hubContext.Clients.Groups(groups).SendAsync("ChatChanged", new { }, cancellationToken);
        }

        public async Task FeedChangedAsync(
            IReadOnlyList<Guid> userIds,
            string action,
            Guid taskId,
            Guid actorId,
            CancellationToken cancellationToken = default)
        {
            if (userIds is null || userIds.Count == 0)
                return;

            var groups = PersonalGroups(userIds);

            if (groups.Length == 0)
                return;

            var payload = new
            {
                action,
                taskId,
                actorId,
                timestamp = DateTime.UtcNow,
            };

            await _hubContext.Clients.Groups(groups).SendAsync("TaskFeedChanged", payload, cancellationToken);

            _logger.LogDebug(
                "📡 TaskFeedChanged '{Action}' for task {TaskId} fanned out to {Count} recipient group(s)",
                action, taskId, groups.Length);
        }

        public async Task BranchChangedAsync(
            Guid branchTaskId,
            string action,
            Guid entityId,
            Guid actorId,
            CancellationToken cancellationToken = default)
        {
            if (branchTaskId == Guid.Empty)
                return;

            // Event delivery can lag behind a share/friendship revocation. Never address the
            // old room wholesale: Todo resolves the live audience, and per-user rooms keep the
            // Redis backplane working even when a subscriber is connected to another instance.
            var audience = await _branchAuthorizer.GetAudienceAsync(branchTaskId, actorId, cancellationToken);
            if (audience is null || audience.Count == 0)
                return;

            var payload = new
            {
                action,
                taskId = branchTaskId,
                entityId,
                actorId,
                timestamp = DateTime.UtcNow,
            };

            await _hubContext.Clients
                .Groups(audience.Select(userId => NotificationHub.UserBranchGroup(branchTaskId, userId)).ToArray())
                .SendAsync("BranchChanged", payload, cancellationToken);

            _logger.LogDebug(
                "📡 BranchChanged '{Action}' pushed to branch room task:{TaskId}",
                action, branchTaskId);
        }
    }
}
