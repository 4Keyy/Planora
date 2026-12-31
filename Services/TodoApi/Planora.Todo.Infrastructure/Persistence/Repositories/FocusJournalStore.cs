using System.Data;
using System.Security.Cryptography;
using System.Text.Json;
using Npgsql;
using Planora.BuildingBlocks.Domain;
using Planora.Todo.Application.Features.Focus;
using Planora.Todo.Domain.Enums;

namespace Planora.Todo.Infrastructure.Persistence.Repositories;

public sealed partial class FocusJournalStore(TodoDbContext db, TimeProvider clock) : IFocusJournalStore
{
    private static readonly Error Missing = Error.NotFound("FOCUS_NOT_FOUND", "This focus item is unavailable.");
    private static readonly Error Conflict = Error.Conflict("FOCUS_CONFLICT", "Refresh the focus journal and retry.");
    private static readonly Error ClockError = Error.Conflict("FOCUS_CLOCK", "The clock has not advanced.");
    private static readonly Error Unavailable = Error.Failure("FOCUS_UNAVAILABLE", "The focus journal is unavailable.");

    // PostgreSQL timestamptz stores microseconds. Compare the same precision before and after a retry.
    internal static DateTime Now(TimeProvider provider)
    {
        var ticks = provider.GetUtcNow().UtcTicks;
        return new DateTime(ticks - ticks % 10, DateTimeKind.Utc);
    }

    private IQueryable<TodoItem> Roots(Guid owner) => TodoStatisticsReader.VisibleRoots(db, owner);

    public async Task<Result<FocusAcknowledgement>> ApplyAsync(Guid owner, FocusAction action,
        TimeZoneInfo zone, CancellationToken token)
    {
        if (db.ChangeTracker.HasChanges()) throw new InvalidOperationException("Focus requires its own unit of work.");
        try
        {
            return await db.Database.CreateExecutionStrategy().ExecuteAsync(async () =>
            {
                db.ChangeTracker.Clear();
                if (!db.Database.IsNpgsql()) return await ApplyCore(owner, action, zone, token);
                await using var tx = await db.Database.BeginTransactionAsync(IsolationLevel.ReadCommitted, token);
                // Serializes the first write too, before the owner has a revision row.
                await db.Database.ExecuteSqlInterpolatedAsync(
                    $"SELECT pg_advisory_xact_lock(hashtextextended({owner.ToString("D")}, 5610182))", token);
                var result = await ApplyCore(owner, action, zone, token);
                if (result.IsSuccess) await tx.CommitAsync(token);
                return result;
            });
        }
        catch (DbUpdateConcurrencyException) { return Result<FocusAcknowledgement>.Failure(Conflict); }
        catch (DbUpdateException e) when (e.InnerException is PostgresException
               { SqlState: PostgresErrorCodes.UniqueViolation or PostgresErrorCodes.ForeignKeyViolation })
        {
            return Result<FocusAcknowledgement>.Failure(Conflict);
        }
        catch (Exception e) when (e is NpgsqlException or RetryLimitExceededException or TimeoutException)
        {
            token.ThrowIfCancellationRequested();
            return Result<FocusAcknowledgement>.Failure(Unavailable);
        }
    }

    private async Task<Result<FocusAcknowledgement>> ApplyCore(Guid owner, FocusAction command,
        TimeZoneInfo zone, CancellationToken token)
    {
        if (await db.Set<ErasedFocusOwner>().AsNoTracking().AnyAsync(m => m.OwnerId == owner, token))
            return Result<FocusAcknowledgement>.Failure(Missing);
        var now = Now(clock);
        var receipts = db.Set<FocusReceipt>().Where(r => r.OwnerId == owner);
        var key = Fingerprint(command, zone);
        var receipt = await receipts.AsNoTracking().SingleOrDefaultAsync(r => r.CommandId == command.CommandId, token);
        if (receipt != null)
        {
            if (!await CanReplay(owner, receipt, token)) return Result<FocusAcknowledgement>.Failure(Missing);
            if (receipt.Fingerprint != key || receipt.AcceptedAtUtc < now.AddDays(-7))
                return Result<FocusAcknowledgement>.Failure(Conflict);
            return Result<FocusAcknowledgement>.Success(new(receipt.Revision, true));
        }

        var journal = await db.Set<FocusJournal>().AsTracking().SingleOrDefaultAsync(j => j.OwnerId == owner, token);
        if ((journal?.Revision ?? 0) != command.ExpectedRevision)
            return Result<FocusAcknowledgement>.Failure(Conflict);
        if (journal?.LastCommandUtc > now)
            return Result<FocusAcknowledgement>.Failure(ClockError);

        var sessions = db.Set<FocusSession>().AsTracking().Where(s => s.OwnerId == owner);
        Guid? recordedSession = null, previousSession = null, recordedPlan = null;
        switch (command.Action)
        {
            case "plan":
            case "deletePlan":
            {
                var old = await db.Set<FocusPlan>().AsTracking().SingleOrDefaultAsync(p => p.OwnerId == owner, token);
                if (command.Action == "deletePlan")
                {
                    if (old == null) return Result<FocusAcknowledgement>.Failure(Missing);
                    db.Remove(old);
                    break;
                }

                // A receipt above wins even after midnight. An undelivered Sunday draft must
                // never silently become a new Monday plan when its original week was supplied.
                var today = LocalDay(now, zone);
                var monday = today.AddDays(-(((int)today.DayOfWeek + 6) % 7));
                if (command.ExpectedWeekStart is DateOnly expected && expected != monday)
                    return Result<FocusAcknowledgement>.Failure(Conflict);
                var ids = command.TaskIds!;
                if (await Roots(owner).CountAsync(t => ids.Contains(t.Id) && t.Status != TodoStatus.Done, token) != ids.Length)
                    return Result<FocusAcknowledgement>.Failure(Missing);
                if (old != null)
                {
                    if (IsCurrentWeek(old, now) && await PlanItems(owner, old.Id).CountAsync(token) == old.OriginalCount)
                        return Result<FocusAcknowledgement>.Failure(Conflict);
                    db.Remove(old);
                }
                var plan = new FocusPlan
                {
                    From = monday,
                    OwnerId = owner, TimeZone = zone.Id, OriginalCount = ids.Length
                };
                db.Add(plan);
                foreach (var task in ids) db.Add(new FocusPlanItem { PlanId = plan.Id, TaskId = task });
                recordedPlan = plan.Id;
                break;
            }
            case "delete":
            {
                var session = await sessions.SingleOrDefaultAsync(s => s.Id == command.SessionId, token);
                if (session == null || !await Roots(owner).AnyAsync(t => t.Id == session.TaskId, token))
                    return Result<FocusAcknowledgement>.Failure(Missing);
                db.Remove(session);
                break;
            }
            case "start":
            case "switch":
            case "pause":
            case "resume":
            case "stop":
            {
                var current = await sessions.SingleOrDefaultAsync(s => s.OpenOwnerId == owner, token);
                if (command.Action is "start" or "switch")
                {
                    if (!await Roots(owner).AnyAsync(t => t.Id == command.TaskId && t.Status != TodoStatus.Done, token))
                        return Result<FocusAcknowledgement>.Failure(Missing);
                }

                if (command.Action == "start")
                {
                    if (current != null)
                    {
                        if (await Roots(owner).AnyAsync(t => t.Id == current.TaskId, token))
                            return Result<FocusAcknowledgement>.Failure(Conflict);
                        // A now-inaccessible task must neither block a new timer nor accrue unseen time.
                        current.AbandonPending(now);
                    }
                }
                else
                {
                    if (current == null || current.Id != command.SessionId ||
                        !await Roots(owner).AnyAsync(t => t.Id == current.TaskId &&
                            (command.Action != "resume" || t.Status != TodoStatus.Done), token))
                        return Result<FocusAcknowledgement>.Failure(Missing);
                    if (command.TaskId == current.TaskId || command.Action == "pause" && !current.RunningSinceUtc.HasValue ||
                        command.Action == "resume" && current.RunningSinceUtc.HasValue)
                        return Result<FocusAcknowledgement>.Failure(Conflict);
                    if (now < current.StartedAtUtc || current.RunningSinceUtc >= now)
                        return Result<FocusAcknowledgement>.Failure(ClockError);
                    if (command.Action == "resume") current.Resume(now);
                    else
                    {
                        var interval = current.CloseSegment(now, stop: command.Action != "pause");
                        if (interval != null) db.Add(interval);
                    }
                    if (command.Action == "switch") previousSession = current.Id;
                    else recordedSession = current.Id;
                }

                if (command.Action is "start" or "switch")
                {
                    var next = FocusSession.Start(owner, command.TaskId!.Value, now);
                    db.Add(next);
                    recordedSession = next.Id;
                }
                break;
            }
            default:
                return Result<FocusAcknowledgement>.Failure(Error.Validation("FOCUS_INVALID", "Unknown focus command."));
        }

        if (journal == null)
        {
            journal = new FocusJournal { OwnerId = owner };
            db.Add(journal);
        }
        journal.Revision++;
        journal.LastCommandUtc = now;
        var cutoff = now.AddDays(-7);
        var expired = await receipts.AsTracking().Where(r => r.AcceptedAtUtc < cutoff)
            .OrderBy(r => r.AcceptedAtUtc).Take(100).ToListAsync(token);
        db.RemoveRange(expired);
        db.Add(new FocusReceipt
        {
            OwnerId = owner, CommandId = command.CommandId, Revision = journal.Revision, AcceptedAtUtc = now,
            Fingerprint = key, SessionId = recordedSession, PreviousSessionId = previousSession, PlanId = recordedPlan
        });
        await db.SaveChangesAsync(token);
        return Result<FocusAcknowledgement>.Success(new(journal.Revision, false));
    }

    private async Task<bool> CanReplay(Guid owner, FocusReceipt receipt, CancellationToken token)
    {
        foreach (var id in new[] { receipt.SessionId, receipt.PreviousSessionId })
        {
            if (id == null) continue;
            if (!await VisibleSessions(owner).AnyAsync(s => s.Id == id, token)) return false;
        }
        if (receipt.PlanId is not Guid planId) return true;
        var plan = await db.Set<FocusPlan>().AsNoTracking()
            .SingleOrDefaultAsync(p => p.Id == planId && p.OwnerId == owner, token);
        return plan != null && await PlanItems(owner, planId).CountAsync(token) == plan.OriginalCount;
    }

    private static string Fingerprint(FocusAction command, TimeZoneInfo zone)
    {
        var payload = new
        {
            command.Action, command.ExpectedRevision, command.TaskId, command.SessionId,
            TaskIds = command.TaskIds?.Order().ToArray(),
            Zone = command.Action == "plan" ? zone.Id : null
        };
        // Keep the original receipt bytes for clients that did not send a week.
        var bytes = command.ExpectedWeekStart == null
            ? JsonSerializer.SerializeToUtf8Bytes(payload)
            : JsonSerializer.SerializeToUtf8Bytes(new { payload, command.ExpectedWeekStart });
        return Convert.ToHexString(SHA256.HashData(bytes));
    }
}
