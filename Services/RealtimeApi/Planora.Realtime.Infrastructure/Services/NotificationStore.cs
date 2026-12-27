using System.Data;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Storage;
using Npgsql;
using Planora.Realtime.Application.Interfaces;
using Planora.Realtime.Application.Response;
using Planora.Realtime.Domain.Entities;
using Planora.Realtime.Domain.Enums;
using Planora.Realtime.Infrastructure.Persistence;
using Planora.Realtime.Infrastructure.Persistence.Configurations;

namespace Planora.Realtime.Infrastructure.Services;

/// <summary>
/// Postgres-backed notification log with source-event deduplication and deletion guards.
/// </summary>
public sealed class NotificationStore : INotificationStore
{
    private readonly RealtimeDbContext _db;
    private readonly ILogger<NotificationStore> _logger;

    public NotificationStore(RealtimeDbContext db, ILogger<NotificationStore> logger)
    {
        _db = db;
        _logger = logger;
    }

    public async Task<NotificationPayload?> PreparePushAsync(Notification notification, CancellationToken cancellationToken = default)
    {
        Guid? reservedId = null;
        string? replayVersion = null;
        try
        {
            return await _db.Database.CreateExecutionStrategy().ExecuteInTransactionAsync(
                notification,
                async (note, token) =>
                {
                    reservedId = null;
                    replayVersion = null;
                    // Always lock recipient before task. Cleanup takes only the affected scope.
                    await LockScopeAsync(NotificationDeletionScope.Recipient, note.UserId, token);
                    if (note.TaskId != Guid.Empty)
                        await LockScopeAsync(NotificationDeletionScope.Task, note.TaskId, token);

                    Guid? childKey = note.SourceSubtaskId is Guid child
                        ? NotificationDeletion.SubtaskKey(note.TaskId, child) : null;

                    // Query after acquiring the locks to see any cleanup that committed while waiting.
                    if (await _db.NotificationDeletions.AnyAsync(d =>
                            (d.Scope == NotificationDeletionScope.Recipient && d.ScopeId == note.UserId) ||
                            (d.Scope == NotificationDeletionScope.Task && d.ScopeId == note.TaskId) ||
                            (d.Scope == NotificationDeletionScope.Subtask && d.ScopeId == childKey), token))
                        return null;

                    var stored = await _db.Notifications.AsNoTracking().IgnoreQueryFilters()
                        .SingleOrDefaultAsync(n => n.SourceEventId == note.SourceEventId, token);
                    if (stored is not null)
                    {
                        if (stored.UserId != note.UserId || stored.TaskId != note.TaskId ||
                            stored.SourceSubtaskId != note.SourceSubtaskId) return null;
                        // Redelivery constructs a new note ID. Capture the version we actually
                        // wrote on the original delivery in the same round trip as the increment.
                        var versions = await _db.Database.SqlQuery<string>($"""
                            UPDATE "NotificationDeliveries"
                            SET "AttemptCount" = "AttemptCount" + 1
                            WHERE "NotificationId" = {stored.Id} AND "UserId" = {stored.UserId}
                              AND "Status" = {nameof(NotificationDeliveryStatus.Pending)}
                            RETURNING xmin::text AS "Value"
                            """).ToListAsync(token);
                        replayVersion = versions.SingleOrDefault();
                        if (replayVersion is null) return null;
                        reservedId = stored.Id;
                        return NotificationPayload.From(stored) with { IsReplay = true };
                    }

                    var delivery = new NotificationDelivery(note.Id, note.UserId);
                    delivery.BeginDispatch();
                    _db.Notifications.Add(note);
                    _db.NotificationDeliveries.Add(delivery);
                    try
                    {
                        await _db.SaveChangesAsync(token);
                        reservedId = note.Id;
                        return NotificationPayload.From(note);
                    }
                    finally
                    {
                        // Each retry must start without a tracked row from a rolled-back attempt.
                        _db.Entry(note).State = EntityState.Detached;
                        _db.Entry(delivery).State = EntityState.Detached;
                    }
                },
                (note, token) => VerifyReservationAsync(reservedId, note.UserId, replayVersion, token),
                IsolationLevel.ReadCommitted,
                cancellationToken);
        }
        catch (DbUpdateException ex) when (ex.InnerException is PostgresException
        {
            SqlState: PostgresErrorCodes.UniqueViolation,
            ConstraintName: NotificationConfiguration.SourceEventIndex
        })
        {
            _logger.LogDebug(
                "Notification for source event {SourceEventId} already stored by a concurrent consumer",
                notification.SourceEventId);
            return null;
        }
    }

    private Task<bool> VerifyReservationAsync(Guid? notificationId, Guid userId, string? replayVersion,
        CancellationToken token)
    {
        // Only reached when the outcome of COMMIT is unknown. A no-op needs no retry.
        if (notificationId is not Guid id) return Task.FromResult(true);
        if (replayVersion is null) return Pending(id, userId).AnyAsync(token);

        // A pending row existed before the replay. Only its new version proves that
        // this reservation committed. A rollback must run the increment again.
        return _db.Database.SqlQuery<bool>($"""
            SELECT EXISTS (
                SELECT 1 FROM "NotificationDeliveries"
                WHERE "NotificationId" = {id} AND "UserId" = {userId}
                  AND "Status" = {nameof(NotificationDeliveryStatus.Pending)}
                  AND xmin::text = {replayVersion}
            ) AS "Value"
            """).SingleAsync(token);
    }

    private IQueryable<NotificationDelivery> Pending(Guid notificationId, Guid userId) =>
        _db.NotificationDeliveries.Where(d => d.NotificationId == notificationId && d.UserId == userId &&
            d.Status == NotificationDeliveryStatus.Pending);

    // A concurrent cleanup or completion may already have removed the pending marker.
    // Never recreate it, even if the send succeeded after a task was deleted.
    public Task CompletePushAsync(Guid notificationId, Guid userId, CancellationToken cancellationToken = default)
    {
        var acceptedAt = DateTime.UtcNow;
        return Pending(notificationId, userId).ExecuteUpdateAsync(setters => setters
            .SetProperty(d => d.Status, NotificationDeliveryStatus.Delivered)
            .SetProperty(d => d.DeliveredAtUtc, acceptedAt), cancellationToken);
    }

    public Task<int> DeleteByTaskIdAsync(Guid taskId, CancellationToken cancellationToken = default) =>
        DeleteAsync(NotificationDeletionScope.Task, taskId, cancellationToken);

    public Task<int> DeleteByUserIdAsync(Guid userId, CancellationToken cancellationToken = default) =>
        DeleteAsync(NotificationDeletionScope.Recipient, userId, cancellationToken);

    public Task<int> DeleteBySubtaskAsync(Guid parentTaskId, Guid subtaskId, CancellationToken cancellationToken = default) =>
        subtaskId == Guid.Empty
            ? Task.FromResult(0)
            : DeleteAsync(NotificationDeletionScope.Task, parentTaskId, cancellationToken, subtaskId);

    private async Task<int> DeleteAsync(NotificationDeletionScope scope, Guid id, CancellationToken cancellationToken,
        Guid? subtaskId = null)
    {
        if (id == Guid.Empty)
            return 0; // Guid.Empty is the absence sentinel for task scope.

        return await _db.Database.CreateExecutionStrategy().ExecuteAsync(async token =>
        {
            await using var transaction = await _db.Database.BeginTransactionAsync(IsolationLevel.ReadCommitted, token);
            // Child cleanup uses the same parent lock as notification creation and full task deletion.
            await LockScopeAsync(scope, id, token);
            var markerScope = subtaskId.HasValue ? NotificationDeletionScope.Subtask : scope;
            var markerId = subtaskId is Guid child ? NotificationDeletion.SubtaskKey(id, child) : id;
            await _db.Database.ExecuteSqlInterpolatedAsync($"""
                INSERT INTO "NotificationDeletions" ("Scope", "ScopeId")
                VALUES ({(int)markerScope}, {markerId}) ON CONFLICT ("Scope", "ScopeId") DO NOTHING
                """, token);

            var byTask = scope == NotificationDeletionScope.Task;
            var notifications = _db.Notifications.IgnoreQueryFilters();
            var affected = byTask
                ? notifications.Where(n => n.TaskId == id)
                : notifications.Where(n => n.UserId == id);
            if (subtaskId.HasValue)
                affected = affected.Where(n => n.SourceSubtaskId == subtaskId);

            // The delivery table has no FK. Keep dependent cleanup in the same transaction.
            var affectedIds = affected.Select(n => n.Id);
            var deliveries = byTask
                ? _db.NotificationDeliveries.Where(d => affectedIds.Contains(d.NotificationId))
                : _db.NotificationDeliveries.Where(d => d.UserId == id);
            await deliveries.ExecuteDeleteAsync(token);
            var removed = await affected.ExecuteDeleteAsync(token);
            await transaction.CommitAsync(token);
            return removed;
        }, cancellationToken);
    }

    private Task LockScopeAsync(NotificationDeletionScope scope, Guid id, CancellationToken cancellationToken)
    {
        // Distinct first keys keep task and recipient locks in disjoint namespaces.
        // A hash collision within one scope only serializes two unrelated operations.
        var lockNamespace = 742810640 + (int)scope;
        return _db.Database.ExecuteSqlInterpolatedAsync(
            $"SELECT pg_catalog.pg_advisory_xact_lock({lockNamespace}, pg_catalog.hashtext({id.ToString("N")}))",
            cancellationToken);
    }
}

/// <summary>
/// No-op store used when the Realtime service runs without a configured database (test hosts,
/// ephemeral local runs — see <c>AddRealtimeInfrastructure</c>). It performs no dedupe or
/// persistence and always reports "newly stored" so the consumer still pushes the notification over
/// SignalR (ephemeral best-effort delivery), preserving the pre-persistence behavior.
/// </summary>
public sealed class NullNotificationStore : INotificationStore
{
    public Task<NotificationPayload?> PreparePushAsync(Notification notification, CancellationToken cancellationToken = default)
        => Task.FromResult<NotificationPayload?>(NotificationPayload.From(notification));

    public Task CompletePushAsync(Guid notificationId, Guid userId, CancellationToken cancellationToken = default)
        => Task.CompletedTask;

    public Task<int> DeleteByTaskIdAsync(Guid taskId, CancellationToken cancellationToken = default)
        => Task.FromResult(0);

    public Task<int> DeleteBySubtaskAsync(Guid parentTaskId, Guid subtaskId, CancellationToken cancellationToken = default)
        => Task.FromResult(0);

    public Task<int> DeleteByUserIdAsync(Guid userId, CancellationToken cancellationToken = default)
        => Task.FromResult(0);
}
