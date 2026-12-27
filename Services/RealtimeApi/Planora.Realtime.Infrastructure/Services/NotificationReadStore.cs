using Microsoft.EntityFrameworkCore;
using Planora.Realtime.Application.Interfaces;
using Planora.Realtime.Application.Response;
using Planora.Realtime.Infrastructure.Persistence;

namespace Planora.Realtime.Infrastructure.Services;

/// <summary>
/// Postgres-backed read side of the notification log. All queries are <c>AsNoTracking</c> and filter
/// on the recipient id supplied by the caller (the JWT subject), so they are both fast and
/// IDOR-safe. Mark-read uses a single bulk <c>ExecuteUpdate</c> — no entities are loaded into the
/// change tracker.
/// </summary>
public sealed class NotificationReadStore : INotificationReadStore
{
    // Caps the per-task breakdown scan. A user's unread set is naturally small (they read them); the
    // cap only bounds a pathological backlog, and the exact total is still counted separately.
    private const int SummaryScanCap = 1000;
    private const int MaxPageSize = 100;

    private readonly RealtimeDbContext _db;

    public NotificationReadStore(RealtimeDbContext db) => _db = db;

    public async Task<NotificationSummary> GetSummaryAsync(Guid userId, CancellationToken cancellationToken = default)
    {
        var recipient = _db.Notifications.AsNoTracking().Where(n => n.UserId == userId && !n.IsRead);
        // The uncorrelated count and the bounded task window must share one PostgreSQL
        // statement snapshot. Keep the count even for a recipient with only general notices.
        var unread = await recipient
            .Where(n => n.TaskId != Guid.Empty)
            .OrderByDescending(n => n.OccurredOnUtc)
            .ThenByDescending(n => n.Id)
            .Take(SummaryScanCap + 1)
            .DefaultIfEmpty()
            .Select(n => new
            {
                Total = recipient.Count(),
                TaskId = n == null ? Guid.Empty : n.TaskId,
                Type = n == null ? string.Empty : n.Type,
                OccurredOnUtc = n == null ? DateTime.UnixEpoch : n.OccurredOnUtc
            })
            .ToListAsync(cancellationToken);

        var totalUnread = unread[0].Total;
        if (totalUnread == 0)
            return NotificationSummary.Empty;
        if (unread[0].TaskId == Guid.Empty)
            return new NotificationSummary(totalUnread, []);

        var truncated = unread.Count > SummaryScanCap;
        if (truncated)
            unread.RemoveAt(SummaryScanCap);

        var perTask = unread
            .GroupBy(x => x.TaskId)
            .Select(g =>
            {
                // Per-type breakdown, newest type first — the card renders one disc per type.
                var groups = g
                    .GroupBy(x => x.Type)
                    .Select(tg => new TaskUnreadGroup(tg.Key, tg.Count(), tg.Max(x => x.OccurredOnUtc)))
                    .OrderByDescending(tg => tg.LatestOccurredOnUtc)
                    .ToList();
                // groups is never empty (the task has ≥1 unread); Groups[0].Type is the latest type.
                return new TaskUnread(g.Key, g.Count(), groups[0].Type, groups);
            })
            .ToList();

        return new NotificationSummary(totalUnread, perTask) { PerTaskTruncated = truncated };
    }

    public async Task<IReadOnlyList<NotificationPayload>> GetListAsync(
        Guid userId, int take, DateTime? before, CancellationToken cancellationToken = default)
        => (await GetPageAsync(userId, take, before, null, cancellationToken)).Items;

    public async Task<NotificationPage> GetPageAsync(Guid userId, int take, DateTime? before, Guid? beforeId,
        CancellationToken cancellationToken = default)
    {
        take = Math.Clamp(take, 1, MaxPageSize);

        var query = _db.Notifications.AsNoTracking().Where(n => n.UserId == userId);
        if (before is { } time)
        {
            query = beforeId is { } id
                ? query.Where(n => n.OccurredOnUtc < time || (n.OccurredOnUtc == time && n.Id.CompareTo(id) < 0))
                : query.Where(n => n.OccurredOnUtc < time);
        }

        var rows = await query
            .OrderByDescending(n => n.OccurredOnUtc)
            .ThenByDescending(n => n.Id)
            .Take(take + 1)
            .Select(n => new NotificationPayload(
                n.Id, n.UserId, n.TaskId, n.ActorId, n.Type, n.Title, n.Message, n.OccurredOnUtc, n.IsRead))
            .ToListAsync(cancellationToken);
        var more = rows.Count > take;
        if (more) rows.RemoveAt(take);
        return new NotificationPage(rows, more);
    }

    public async Task<NotificationSummary> MarkReadAsync(
        Guid userId,
        bool all,
        Guid? taskId,
        IReadOnlyList<Guid>? ids,
        CancellationToken cancellationToken = default)
    {
        var query = _db.Notifications.Where(n => n.UserId == userId && !n.IsRead);

        if (all)
        {
            // whole unread set
        }
        else if (taskId.HasValue)
        {
            query = query.Where(n => n.TaskId == taskId.Value);
        }
        else if (ids is { Count: > 0 })
        {
            query = query.Where(n => ids.Contains(n.Id));
        }
        else
        {
            // No selector → nothing to mark; just report current state.
            return await GetSummaryAsync(userId, cancellationToken);
        }

        var now = DateTime.UtcNow;
        await query.ExecuteUpdateAsync(
            s => s.SetProperty(n => n.IsRead, true).SetProperty(n => n.ReadAtUtc, now),
            cancellationToken);

        return await GetSummaryAsync(userId, cancellationToken);
    }
}

/// <summary>
/// Empty read side for hosts without a configured database (test / ephemeral runs). Returns an empty
/// summary / list and treats mark-read as a no-op, so the notification endpoints degrade gracefully
/// instead of failing to resolve.
/// </summary>
public sealed class NullNotificationReadStore : INotificationReadStore
{
    public Task<NotificationSummary> GetSummaryAsync(Guid userId, CancellationToken cancellationToken = default)
        => Task.FromResult(NotificationSummary.Empty);

    public Task<IReadOnlyList<NotificationPayload>> GetListAsync(
        Guid userId, int take, DateTime? before, CancellationToken cancellationToken = default)
        => Task.FromResult<IReadOnlyList<NotificationPayload>>(System.Array.Empty<NotificationPayload>());

    public Task<NotificationPage> GetPageAsync(Guid userId, int take, DateTime? before, Guid? beforeId,
        CancellationToken cancellationToken = default)
        => Task.FromResult(new NotificationPage([], false));

    public Task<NotificationSummary> MarkReadAsync(
        Guid userId, bool all, Guid? taskId, IReadOnlyList<Guid>? ids, CancellationToken cancellationToken = default)
        => Task.FromResult(NotificationSummary.Empty);
}
