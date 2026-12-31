using System.Data;
using Npgsql;
using Planora.BuildingBlocks.Domain;
using Planora.Todo.Application.Common;
using Planora.Todo.Application.Features.Focus;
using Planora.Todo.Domain.Enums;

namespace Planora.Todo.Infrastructure.Persistence.Repositories;

public sealed partial class FocusJournalStore
{
    private IQueryable<FocusSession> VisibleSessions(Guid owner)
    {
        var roots = Roots(owner);
        return db.Set<FocusSession>().AsNoTracking()
            .Where(s => s.OwnerId == owner && roots.Any(t => t.Id == s.TaskId));
    }

    private IQueryable<FocusPlanTask> PlanItems(Guid owner, Guid planId) =>
        from item in db.Set<FocusPlanItem>().AsNoTracking()
        join task in Roots(owner) on item.TaskId equals task.Id
        where item.PlanId == planId
        orderby item.TaskId
        select new FocusPlanTask(task.Id, task.Title, task.Status == TodoStatus.Done);

    private static DateOnly LocalDay(DateTime utc, TimeZoneInfo zone) =>
        DateOnly.FromDateTime(TimeZoneInfo.ConvertTimeFromUtc(utc, zone));

    private static bool IsCurrentWeek(FocusPlan plan, DateTime now)
    {
        if (!ViewerCalendar.TryResolve(plan.TimeZone, out var zone)) return false;
        var day = LocalDay(now, zone);
        return day >= plan.From && day < plan.From.AddDays(7);
    }

    public async Task<Result<FocusRead>> ReadAsync(Guid owner, int days, TimeZoneInfo zone, CancellationToken token)
    {
        try
        {
            return await db.Database.CreateExecutionStrategy().ExecuteAsync(async () =>
            {
                if (!db.Database.IsNpgsql()) return await ReadCore(owner, days, zone, token);
                await using var tx = await db.Database.BeginTransactionAsync(IsolationLevel.RepeatableRead, token);
                var result = await ReadCore(owner, days, zone, token);
                await tx.CommitAsync(token);
                return result;
            });
        }
        catch (Exception e) when (e is NpgsqlException or RetryLimitExceededException or TimeoutException)
        {
            token.ThrowIfCancellationRequested();
            return Result<FocusRead>.Failure(Unavailable);
        }
    }

    private async Task<Result<FocusRead>> ReadCore(Guid owner, int days, TimeZoneInfo zone, CancellationToken token)
    {
        var journal = await db.Set<FocusJournal>().AsNoTracking().SingleOrDefaultAsync(j => j.OwnerId == owner, token);
        var now = Now(clock);
        if (journal?.LastCommandUtc > now) return Result<FocusRead>.Failure(ClockError);
        var today = LocalDay(now, zone);
        var from = today.AddDays(1 - days);
        var edges = new DateTime[days + 1];
        for (var i = 0; i < days; i++)
        {
            if (StartOfDay(from.AddDays(i), zone) is not DateTime start)
                return Result<FocusRead>.Failure(Error.Validation("FOCUS_INVALID_DAY", "The date does not exist in this zone."));
            edges[i] = start;
        }
        edges[days] = now;
        var sessions = VisibleSessions(owner);
        var named = from session in sessions
                    join task in db.TodoItems.AsNoTracking() on session.TaskId equals task.Id
                    select new { Session = session, task.Title, task.Status };
        var active = await named.SingleOrDefaultAsync(s => s.Session.OpenOwnerId == owner, token);
        var since = edges[0];
        var recent = await named.Where(s => s.Session.EndedAtUtc >= since)
            .OrderByDescending(s => s.Session.EndedAtUtc).ThenByDescending(s => s.Session.Id)
            .Take(51).ToListAsync(token);
        var shown = recent.Take(50).Select(s => s.Session.Id).ToList();
        if (active != null) shown.Add(active.Session.Id);
        var ticks = new long[days];
        var totals = new Dictionary<Guid, long>();
        var lastEnd = since;
        var spans = db.Set<FocusInterval>().AsNoTracking()
            .Where(i => (i.EndedAtUtc > since || shown.Contains(i.SessionId)) &&
                        sessions.Any(s => s.Id == i.SessionId))
            .OrderBy(i => i.StartedAtUtc).ThenBy(i => i.EndedAtUtc);
        await foreach (var span in spans.AsAsyncEnumerable().WithCancellation(token))
        {
            if (span.EndedAtUtc > now || span.EndedAtUtc <= span.StartedAtUtc)
                return Result<FocusRead>.Failure(ClockError);
            Accumulate(span.SessionId, span.StartedAtUtc, span.EndedAtUtc);
        }
        if (active?.Session.RunningSinceUtc is DateTime running)
        {
            if (running > now) return Result<FocusRead>.Failure(ClockError);
            Accumulate(active.Session.Id, running, now);
        }

        // At most one timer can run. Clip each ordered segment to the report window
        // and count the union if historical segments happen to overlap.
        void Accumulate(Guid id, DateTime start, DateTime end)
        {
            if (shown.Contains(id)) totals[id] = totals.GetValueOrDefault(id) + (end - start).Ticks;
            if (end <= lastEnd) return;
            if (start < lastEnd) start = lastEnd;
            lastEnd = end;
            for (var i = 0; i < days && start < end; i++)
            {
                if (start >= edges[i + 1]) continue;
                var until = end < edges[i + 1] ? end : edges[i + 1];
                ticks[i] += (until - start).Ticks;
                start = until;
            }
        }

        FocusSessionDto Dto(FocusSession s, string title, TodoStatus status) =>
            new(s.Id, s.TaskId, title, s.EndedAtUtc.HasValue ? "stopped" :
                s.RunningSinceUtc.HasValue ? "running" : "paused",
                s.StartedAtUtc, s.RunningSinceUtc, s.EndedAtUtc, Seconds(totals.GetValueOrDefault(s.Id)),
                s.OpenOwnerId == owner && !s.RunningSinceUtc.HasValue && status != TodoStatus.Done);

        FocusPlanDto? weekly = null;
        var plan = await db.Set<FocusPlan>().AsNoTracking().SingleOrDefaultAsync(p => p.OwnerId == owner, token);
        if (plan != null && IsCurrentWeek(plan, now))
        {
            var items = await PlanItems(owner, plan.Id).ToArrayAsync(token);
            // Never silently shrink the original denominator or reveal a hidden task.
            if (items.Length == plan.OriginalCount)
                weekly = new FocusPlanDto(plan.Id, plan.From, plan.From.AddDays(7), plan.TimeZone,
                    items, items.Count(t => t.Completed), plan.OriginalCount);
        }

        var daily = ticks.Select((n, i) => new FocusDay(from.AddDays(i), Seconds(n))).ToArray();
        return Result<FocusRead>.Success(new(new FocusReport(journal?.Revision ?? 0, now, zone.Id, from,
            today.AddDays(1), active == null ? null : Dto(active.Session, active.Title, active.Status),
            recent.Take(50).Select(s => Dto(s.Session, s.Title, s.Status)).ToArray(), recent.Count > 50,
            daily, daily.Sum(d => d.Seconds), weekly)));
    }

    private static decimal Seconds(long ticks) => (decimal)ticks / TimeSpan.TicksPerSecond;

    private static DateTime? StartOfDay(DateOnly date, TimeZoneInfo zone)
    {
        var local = date.ToDateTime(TimeOnly.MinValue);
        for (var minute = 0; minute < 1440; minute++, local = local.AddMinutes(1))
        {
            if (zone.IsInvalidTime(local)) continue;
            var utc = zone.IsAmbiguousTime(local)
                ? new DateTimeOffset(local, zone.GetAmbiguousTimeOffsets(local).Max()).UtcDateTime
                : TimeZoneInfo.ConvertTimeToUtc(local, zone);
            if (LocalDay(utc, zone) == date) return utc;
        }
        return null;
    }
}
