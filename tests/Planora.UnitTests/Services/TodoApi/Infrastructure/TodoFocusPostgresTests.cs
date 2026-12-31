using System.Diagnostics;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging.Abstractions;
using Moq;
using Planora.BuildingBlocks.Application.Context;
using Planora.BuildingBlocks.Domain;
using Planora.Todo.Application.Features.Focus;
using Planora.Todo.Application.Features.Todos.Queries.GetTodoStatistics;
using Planora.Todo.Domain.Entities;
using Planora.Todo.Infrastructure.Persistence;
using Planora.Todo.Infrastructure.Persistence.Repositories;
using Planora.UnitTests.BuildingBlocks.Retention.Postgres;
using Xunit.Abstractions;

namespace Planora.UnitTests.Services.TodoApi.Infrastructure;

public sealed class TodoFocusPostgresTests(ITestOutputHelper output)
{
    private sealed class Clock : TimeProvider
    {
        public DateTimeOffset Value { get; set; } = new(2026, 3, 10, 12, 0, 0, TimeSpan.Zero);
        public override DateTimeOffset GetUtcNow() => Value;
    }

    [PostgresFact]
    public async Task Statistics_complete_id_set_matches_for_microsecond_ties_and_rejects_replaced_id()
    {
        await using var database = await TemporaryDatabase.CreateAsync();
        await using var db = new TodoDbContext(database.Options<TodoDbContext>());
        await db.Database.EnsureCreatedAsync();
        var owner = Guid.NewGuid();
        var user = Mock.Of<ICurrentUserContext>(u => u.UserId == owner && u.IsAuthenticated);
        var clock = new Clock();
        var keys = new EphemeralDataProtectionProvider();
        var handler = new GetTodoStatisticsQueryHandler(new TodoStatisticsReader(db), user, keys, clock);
        var summary = new GetTodoStatisticsQuery(7, "America/New_York", "test");
        var expected = new List<(Guid Id, DateTime At)>();
        for (var i = 0; i < 501; i++)
        {
            var task = TodoItem.Create(owner, "root", dueDate: clock.Value.UtcDateTime.AddDays(-1),
                dueDateStart: clock.Value.UtcDateTime.AddDays(-2), isPublic: true);
            task.MarkAsDone(owner);
            db.Add(task);
            var at = clock.Value.UtcDateTime.AddDays(-1).AddTicks(i % 5 * 10);
            db.Entry(task).Property(t => t.CompletedAt).CurrentValue = at;
            expected.Add((task.Id, at));
        }
        var excluded = TodoItem.Create(owner, "initially hidden", isPublic: true);
        excluded.MarkAsDone(owner);
        db.Add(excluded);
        db.Entry(excluded).Property(t => t.CompletedAt).CurrentValue = expected[0].At;
        db.Add(new UserTodoViewPreference { ViewerId = owner, TodoItemId = excluded.Id, HiddenByViewer = true });
        db.AddRange(Enumerable.Range(0, 500).Select(i => TodoItem.Create(owner, $"open {i}")));
        db.AddRange(Enumerable.Range(0, 100).Select(i => TodoItem.Create(Guid.NewGuid(), $"foreign {i}", isPublic: true)));
        await db.SaveChangesAsync();
        db.ChangeTracker.Clear();
        var first = (await handler.Handle(summary, default)).Value!.Summary!;
        Assert.Equal(501, first.ClosedInWindow);
        Assert.Equal(501, first.Deadlines.ClosedOnDay);
        Assert.Equal(500, first.Open.Undated);
        var times = new List<double>();
        for (var i = 0; i < 20; i++)
        {
            var start = Stopwatch.GetTimestamp();
            var report = await handler.Handle(summary, default);
            times.Add(Stopwatch.GetElapsedTime(start).TotalMilliseconds);
            Assert.Equal(501, report.Value!.Summary!.ClosedInWindow);
        }
        times.Sort();
        output.WriteLine($"Warm summary, 1001 authorized rows, 20 samples, handler incl. connection: " +
            $"median={(times[9]+times[10])/2:F2}ms sample-p95={times[18]:F2}ms max={times[^1]:F2}ms");

        var selection = new StatisticsSelection("closedWindow", null, null, 20, first.Snapshot, null);
        var actual = new List<Guid>();
        do
        {
            var page = (await handler.Handle(summary with { Selection = selection }, default)).Value!.Page!;
            Assert.All(page.Items, item => Assert.Equal(new DateOnly(2026, 3, 9), item.DueDay));
            actual.AddRange(page.Items.Select(i => i.Id));
            Assert.True(actual.Count <= expected.Count);
            selection = selection with { Cursor = page.NextCursor };
        } while (selection.Cursor != null);
        Assert.Equal(expected.OrderByDescending(row => row.At).ThenByDescending(row => row.Id).Select(row => row.Id), actual);

        var preference = await db.UserTodoViewPreferences.SingleAsync();
        preference.HiddenByViewer = false;
        db.Add(new UserTodoViewPreference { ViewerId = owner, TodoItemId = expected[0].Id, HiddenByViewer = true });
        await db.SaveChangesAsync();
        var stale = await handler.Handle(summary with { Selection = selection }, default);
        Assert.Equal(ErrorType.Conflict, stale.Error!.Type);
        Assert.Equal(501, (await handler.Handle(summary, default)).Value!.Summary!.ClosedInWindow);
    }

    [PostgresFact]
    public async Task First_start_races_with_hide_and_erasure_without_leaving_a_timer_or_resurrecting_a_journal()
    {
        await using var database = await TemporaryDatabase.CreateAsync();
        await using var writer = new TodoDbContext(database.Options<TodoDbContext>());
        await using var cleaner = new TodoDbContext(database.Options<TodoDbContext>());
        await writer.Database.EnsureCreatedAsync();
        var clock = new Clock();
        var journal = new FocusJournalStore(writer, clock);
        var lifecycle = new FocusLifecycle(cleaner, clock);
        foreach (var erase in new[] { false, true })
        {
            var owner = Guid.NewGuid();
            var task = TodoItem.Create(owner, "private");
            cleaner.Add(task);
            await cleaner.SaveChangesAsync();
            var start = new FocusAction(Guid.NewGuid(), 0, "start", TaskId: task.Id);
            if (!erase) task.SetHidden(true, owner);
            var outstanding = journal.ApplyAsync(owner, start, TimeZoneInfo.Utc, default);
            await Task.WhenAll(outstanding, erase
                ? lifecycle.SaveDeletedOwnerAsync(owner, default)
                : lifecycle.SaveHiddenTaskAsync(owner, task.Id, default));
            var outcome = await outstanding;
            Assert.True(outcome.IsSuccess || outcome.Error?.Type == ErrorType.NotFound);
            Assert.False(await writer.Set<FocusSession>().AnyAsync(s => s.OpenOwnerId == owner));
            Assert.Equal(ErrorType.NotFound, (await journal.ApplyAsync(owner, start, TimeZoneInfo.Utc, default)).Error!.Type);
            if (erase)
            {
                Assert.False(await writer.Set<FocusJournal>().AnyAsync(s => s.OwnerId == owner));
                Assert.False(await writer.Set<FocusReceipt>().AnyAsync(s => s.OwnerId == owner));
                Assert.True(await writer.Set<ErasedFocusOwner>().AnyAsync(s => s.OwnerId == owner));
            }
        }
    }

    [PostgresFact]
    public async Task Migration_same_revision_race_switch_retry_frozen_week_and_account_erasure()
    {
        await using var database = await TemporaryDatabase.CreateAsync();
        await using var first = new TodoDbContext(database.Options<TodoDbContext>());
        await using var second = new TodoDbContext(database.Options<TodoDbContext>());
        await TodoDatabaseStartup.EnsureReadyAsync(first, NullLogger.Instance, default);
        Assert.Contains("20261231094534_AddPersonalFocusJournal", await first.Database.GetAppliedMigrationsAsync());
        Assert.Contains("20261231101749_AddFocusEraseBarrier", await first.Database.GetAppliedMigrationsAsync());
        var owner = Guid.NewGuid();
        var a = TodoItem.Create(owner, "A");
        var b = TodoItem.Create(owner, "B");
        first.AddRange(a, b);
        await first.SaveChangesAsync();
        var clock = new Clock();
        var left = new FocusJournalStore(first, clock);
        var right = new FocusJournalStore(second, clock);
        var zone = TimeZoneInfo.Utc;
        var startA = new FocusAction(Guid.NewGuid(), 0, "start", TaskId: a.Id);
        var startB = new FocusAction(Guid.NewGuid(), 0, "start", TaskId: b.Id);
        var outcomes = await Task.WhenAll(left.ApplyAsync(owner, startA, zone, default),
            right.ApplyAsync(owner, startB, zone, default));
        Assert.Single(outcomes, o => o.IsSuccess);
        Assert.Equal(ErrorType.Conflict, Assert.Single(outcomes, o => o.IsFailure).Error!.Type);
        Assert.Equal(1, await first.Set<FocusSession>().CountAsync(x => x.OpenOwnerId == owner));

        async Task<FocusReport> Read() => (await right.ReadAsync(owner, 7, zone, default)).Value!.Report;
        var current = (await Read()).Active!;
        var target = current.TaskId == a.Id ? b.Id : a.Id;
        clock.Value = clock.Value.AddSeconds(12);
        var change = new FocusAction(Guid.NewGuid(), 1, "switch", TaskId: target, SessionId: current.Id);
        var retry = await Task.WhenAll(left.ApplyAsync(owner, change, zone, default), right.ApplyAsync(owner, change, zone, default));
        Assert.All(retry, r => Assert.True(r.IsSuccess, r.Error?.Code));
        Assert.Single(retry, r => r.Value!.Replayed);
        var switched = await Read();
        Assert.Equal(2, switched.Revision);
        Assert.Equal(12m, switched.TotalSeconds);
        Assert.Equal(switched.Active!.StartedAtUtc, Assert.Single(switched.Sessions).EndedAtUtc);
        Assert.Equal(target, switched.Active.TaskId);
        var plan = new FocusAction(Guid.NewGuid(), 2, "plan", TaskIds: [a.Id, b.Id]);
        Assert.True((await left.ApplyAsync(owner, plan, zone, default)).IsSuccess);
        var tracked = await first.TodoItems.SingleAsync(t => t.Id == current.TaskId);
        tracked.MarkAsDone(owner);
        await first.SaveChangesAsync();
        var planned = await Read();
        Assert.Equal(2, planned.Plan!.Total);
        Assert.Equal(1, planned.Plan.Completed);

        var lifecycle = new FocusLifecycle(first, clock);
        await lifecycle.SaveDeletedTaskAsync(owner, current.TaskId, default);
        var removed = await Read();
        Assert.Null(removed.Plan);
        Assert.Empty(removed.Sessions);
        Assert.Empty(await second.Set<FocusInterval>().AsNoTracking().ToListAsync());
        Assert.Empty(await second.Set<FocusReceipt>().AsNoTracking().ToListAsync());
        await lifecycle.SaveDeletedOwnerAsync(owner, default);
        await lifecycle.SaveDeletedOwnerAsync(owner, default);
        Assert.Empty(await second.Set<FocusSession>().AsNoTracking().ToListAsync());
        Assert.Empty(await second.Set<FocusJournal>().AsNoTracking().ToListAsync());
        var late = new FocusAction(Guid.NewGuid(), 0, "start", TaskId: target);
        Assert.Equal(ErrorType.NotFound, (await right.ApplyAsync(owner, late, zone, default)).Error!.Type);
        Assert.Empty(await second.Set<FocusJournal>().AsNoTracking().ToListAsync());
        Assert.Single(await second.Set<ErasedFocusOwner>().AsNoTracking().ToListAsync());
        Assert.Empty(await second.OutboxMessages.ToListAsync());
    }
}
