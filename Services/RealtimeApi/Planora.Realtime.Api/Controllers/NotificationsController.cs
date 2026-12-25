using System.Security.Claims;
using Planora.Realtime.Application.Requests;
using Planora.Realtime.Application.Interfaces;
using Planora.Realtime.Application.Response;
using Planora.BuildingBlocks.Infrastructure.Logging;

namespace Planora.Realtime.Api.Controllers
{
    [ApiController]
    [Route("api/v1/[controller]")]
    [Authorize]
    [Produces("application/json")]
    public sealed class NotificationsController : ControllerBase
    {
        private const int DefaultPageSize = 30;

        private readonly INotificationService _notificationService;
        private readonly INotificationReadStore _readStore;
        private readonly ILogger<NotificationsController> _logger;

        // SECURITY: only server-defined notification types are allowed to prevent client-controlled
        // strings from being injected into connected sessions. Security-sensitive types
        // (PasswordChanged, AccountLocked, NewLogin, ForceLogout, SuspiciousActivity) are deliberately
        // NOT in this set: they must only ever originate server-side (Auth -> gRPC/bus), never from a
        // client call, so a user cannot spoof a fake security alert into their own session.
        private static readonly IReadOnlySet<string> AllowedNotificationTypes =
            new HashSet<string>(StringComparer.OrdinalIgnoreCase)
            {
                "info", "success", "warning", "error",
                "TodoCreated", "TodoUpdated", "TodoDeleted",
                "FriendRequest", "FriendAccepted",
            };

        public NotificationsController(
            INotificationService notificationService,
            INotificationReadStore readStore,
            ILogger<NotificationsController> logger)
        {
            _notificationService = notificationService;
            _readStore = readStore;
            _logger = logger;
        }

        /// <summary>
        /// The compact unread summary (total + per-task breakdown) the client loads on startup and
        /// after each mark-read. Drives every inline indicator: card dots, branch badges, bell count.
        /// </summary>
        [HttpGet("summary")]
        [ProducesResponseType(typeof(NotificationSummary), StatusCodes.Status200OK)]
        public async Task<IActionResult> GetSummary(CancellationToken cancellationToken)
        {
            if (!TryGetUserId(out var userId))
                return Unauthorized(new { error = "USER_NOT_AUTHENTICATED" });

            var summary = await _readStore.GetSummaryAsync(userId, cancellationToken);
            return Ok(summary);
        }

        /// <summary>
        /// A page of the caller's notifications, newest first. Pass X-Next-Cursor as
        /// <paramref name="cursor"/> for older rows. Legacy before excludes the entire timestamp.
        /// </summary>
        [HttpGet]
        [ProducesResponseType(typeof(IReadOnlyList<NotificationPayload>), StatusCodes.Status200OK)]
        [ProducesResponseType(StatusCodes.Status400BadRequest)]
        public async Task<IActionResult> GetList(
            [FromQuery] int take = DefaultPageSize,
            [FromQuery] DateTime? before = null,
            [FromQuery] string? cursor = null,
            CancellationToken cancellationToken = default)
        {
            if (!TryGetUserId(out var userId))
                return Unauthorized(new { error = "USER_NOT_AUTHENTICATED" });

            Guid? beforeId = null;
            if (cursor is not null || Request.Query.ContainsKey("cursor"))
            {
                if (before.HasValue || Request.Query.ContainsKey("before") || Request.Query["cursor"].Count > 1 ||
                    !NotificationCursor.TryDecode(cursor, out var time, out var id))
                    return BadRequest(new { error = "INVALID_NOTIFICATION_CURSOR" });
                before = time;
                beforeId = id;
            }
            else if (before is { Kind: DateTimeKind.Unspecified } legacy)
            {
                before = DateTime.SpecifyKind(legacy, DateTimeKind.Utc);
            }

            var page = await _readStore.GetPageAsync(userId, take, before, beforeId, cancellationToken);
            if (page.HasMore && page.Items.Count > 0)
            {
                var last = page.Items[^1];
                Response.Headers[NotificationCursor.Header] = NotificationCursor.Encode(last.OccurredOnUtc, last.Id);
            }
            return Ok(page.Items);
        }

        /// <summary>
        /// Marks the caller's matching unread notifications read and returns the fresh summary so the
        /// client can reconcile every indicator in one round trip. Scoped to the caller — a user can
        /// only ever mark their own notifications read.
        /// </summary>
        [HttpPost("read")]
        [ProducesResponseType(typeof(NotificationSummary), StatusCodes.Status200OK)]
        public async Task<IActionResult> MarkRead(
            [FromBody] MarkNotificationsReadRequest request,
            CancellationToken cancellationToken)
        {
            if (!TryGetUserId(out var userId))
                return Unauthorized(new { error = "USER_NOT_AUTHENTICATED" });

            var summary = await _readStore.MarkReadAsync(
                userId, request.All, request.TaskId, request.Ids, cancellationToken);
            return Ok(summary);
        }

        /// <summary>
        /// Resolves the caller's subject id from the JWT. The default inbound claim mapping
        /// (<c>JwtBearerOptions.MapInboundClaims</c> = true) remaps the token's <c>sub</c> to
        /// <see cref="ClaimTypes.NameIdentifier"/>, so BOTH must be checked — this is the same
        /// fallback every other Planora consumer uses (<c>CurrentUserContext</c>,
        /// <c>CurrentUserService</c>, the rate-limit <c>PartitionKey</c>). Reading only <c>sub</c>
        /// returns null against a real token and 401s every notification call.
        /// </summary>
        private string? GetUserSubject() =>
            User.FindFirst("sub")?.Value ?? User.FindFirst(ClaimTypes.NameIdentifier)?.Value;

        /// <summary>Extracts the authenticated user id from the JWT subject claim.</summary>
        private bool TryGetUserId(out Guid userId)
        {
            userId = Guid.Empty;
            var sub = GetUserSubject();
            return !string.IsNullOrEmpty(sub) && Guid.TryParse(sub, out userId);
        }

        // Admin-only: the production notification path is the server-to-server gRPC channel
        // (RealtimeGrpcService) and the integration-event bus. This manual REST trigger is an
        // operator/diagnostic tool, not a client capability, so it is locked to the Admin role and
        // cannot send security-sensitive types (see AllowedNotificationTypes).
        [HttpPost("send")]
        [Authorize(Roles = "Admin")]
        [ProducesResponseType(StatusCodes.Status200OK)]
        [ProducesResponseType(StatusCodes.Status400BadRequest)]
        public async Task<IActionResult> SendNotification(
            [FromBody] SendNotificationRequest request)
        {
            var userId = GetUserSubject();

            if (string.IsNullOrEmpty(userId))
            {
                return Unauthorized(new { error = "USER_NOT_AUTHENTICATED" });
            }

            if (!AllowedNotificationTypes.Contains(request.Type ?? string.Empty))
            {
                _logger.LogWarning(
                    "User {UserId} supplied an invalid notification type '{Type}'",
                    userId,
                    LogSanitizer.Clean(request.Type)); // cs/log-forging: client-supplied
                return BadRequest(new { error = "INVALID_NOTIFICATION_TYPE" });
            }

            await _notificationService.SendNotificationAsync(
                userId,
                request.Message,
                request.Type!);

            _logger.LogInformation(
                "Notification sent to user {UserId}: {Message}",
                userId,
                LogSanitizer.Clean(request.Message)); // cs/log-forging: client-supplied

            return Ok(new { success = true, message = "Notification sent" });
        }

        [HttpPost("broadcast")]
        [Authorize(Roles = "Admin")]
        [ProducesResponseType(StatusCodes.Status200OK)]
        public async Task<IActionResult> BroadcastNotification(
            [FromBody] BroadcastNotificationRequest request)
        {
            await _notificationService.SendToAllAsync(
                request.Message,
                request.Type);

            _logger.LogInformation(
                "Broadcast notification sent: {Message}",
                LogSanitizer.Clean(request.Message)); // cs/log-forging: client-supplied

            return Ok(new { success = true, message = "Broadcast sent" });
        }
    }
}
