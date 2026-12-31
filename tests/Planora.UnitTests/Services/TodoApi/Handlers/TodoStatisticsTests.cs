using System.Globalization;
using System.Text.Json;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.EntityFrameworkCore;
using Moq;
using Planora.BuildingBlocks.Application.Context;
using Planora.BuildingBlocks.Domain;
using Planora.Todo.Application.Features.Todos.Queries.GetTodoStatistics;
using Planora.Todo.Domain.Entities;
using Planora.Todo.Infrastructure.Persistence;
using Planora.Todo.Infrastructure.Persistence.Repositories;

namespace Planora.UnitTests.Services.TodoApi.Handlers;

public sealed class TodoStatisticsTests : IDisposable
{
    private static readonly Guid Owner = Guid.NewGuid();
    private static readonly Guid Other = Guid.NewGuid();
    private static readonly DateOnly Today = new(2026, 3, 11);
    private static readonly GetTodoStatisticsQuery Summary = new(7, "America/New_York", "login-1");
    private readonly TodoDbContext _db = new(new DbContextOptionsBuilder<TodoDbContext>()
        .UseInMemoryDatabase(Guid.NewGuid().ToString()).Options);
    private readonly IDataProtectionProvider _keys = new EphemeralDataProtectionProvider();
    private readonly Clock _clock = new();

    private sealed class Clock : TimeProvider
    {
        public DateTimeOffset Now { get; set; } = new(2026, 3, 11, 16, 0, 0, TimeSpan.Zero);
        public override DateTimeOffset GetUtcNow() => Now;
    }

    private GetTodoStatisticsQueryHandler Handler(Guid? owner = null)
    {
        var user = Mock.Of<ICurrentUserContext>(u => u.UserId == (owner ?? Owner) && u.IsAuthenticated);
        return new GetTodoStatisticsQueryHandler(new TodoStatisticsReader(_db), user, _keys, _clock);
    }

    private static DateTime Utc(string text) =>
        DateTimeOffset.Parse(text, CultureInfo.InvariantCulture).UtcDateTime;

    private TodoItem Completed(DateTime? time, string title = "completed")
    {
        var item = TodoItem.Create(Owner, title);
        item.MarkAsDone(Owner);
        _db.TodoItems.Add(item);
        _db.Entry(item).Property(t => t.CompletedAt).CurrentValue = time;
        return item;
    }

    private static GetTodoStatisticsQuery Page(TodoStatisticsDto dto, string bucket, DateOnly? date = null,
        int limit = 20, string? cursor = null, int? weekIndex = null) =>
        new(dto.Days.Count, dto.TimeZone, Summary.Session,
            new StatisticsSelection(bucket, date, weekIndex, limit, dto.Snapshot, cursor));

    private async Task<StatisticsRead> Read(GetTodoStatisticsQuery query)
    {
        var result = await Handler().Handle(query, default);
        Assert.True(result.IsSuccess, result.Error?.Code);
        return Assert.IsType<StatisticsRead>(result.Value);
    }

    [Fact]
    public async Task Empty_dataset_has_every_calendar_day_and_zeroes()
    {
        var dto = (await Read(Summary)).Summary!;
        Assert.Equal("owner-stock.v2", dto.MetricVersion);
        Assert.Equal(Today.AddDays(-7), dto.From);
        Assert.Equal(Today, dto.UntilExclusive);
        Assert.Equal(Enumerable.Range(-7, 7).Select(Today.AddDays), dto.Days.Select(d => d.Date));
        Assert.All(dto.Days, d => Assert.Equal(0, d.Closed));
        Assert.Equal(new OpenStatistics(0, 0, 0, 0), dto.Open);
        Assert.Equal(0, dto.ClosedInWindow + dto.ClosedToday + dto.ClosedWithoutTime);
        var page = (await Read(Page(dto, "closedWindow"))).Page!;
        Assert.Empty(page.Items);
        Assert.Null(page.NextCursor);
    }

    [Fact]
    public async Task Deadline_slices_partition_the_same_snapshot_in_viewer_calendar_days()
    {
        var due = Utc("2026-03-09T00:00Z");
        foreach (var time in new[] { "2026-03-09T03:59Z", "2026-03-09T04:00Z", "2026-03-10T04:00Z",
                     "2026-03-11T04:00Z", "2026-03-01T04:00Z" })
            _db.Entry(Completed(Utc(time))).Property(t => t.DueDate).CurrentValue = due;
        Completed(Utc("2026-03-09T04:00Z"));
        Completed(null);
        foreach (var offset in new[] { -30, -7, -6, -1, 0, 1, 7, 7, 8 })
            _db.TodoItems.Add(TodoItem.Create(Owner, $"Due {offset}", dueDate: due.AddDays(2 + offset)));
        await _db.SaveChangesAsync();

        var dto = (await Read(Summary)).Summary!;
        var d = dto.Deadlines;
        Assert.Equal(4, dto.ClosedInWindow);
        Assert.Equal(1, dto.ClosedToday);
        Assert.Equal(1, dto.ClosedWithoutTime);
        Assert.Equal((1, 1, 1, 1), (d.ClosedEarly, d.ClosedOnDay, d.ClosedLate, d.ClosedUndated));
        Assert.Equal((2, 2, 1), (d.OverdueRecent, d.OverdueOlder, d.BeyondWeek));
        Assert.Equal(Enumerable.Range(1, 7).Select(Today.AddDays), d.Upcoming.Select(x => x.Date));
        Assert.Equal([1, 0, 0, 0, 0, 0, 2], d.Upcoming.Select(x => x.Due));
        var validator = new GetTodoStatisticsQueryValidator();
        foreach (var (bucket, expected) in new Dictionary<string, int>
        {
            ["closedEarly"] = 1, ["closedOnDay"] = 1, ["closedLate"] = 1, ["closedUndated"] = 1,
            ["overdueRecent"] = 2, ["overdueOlder"] = 2, ["beyondWeek"] = 1
        })
        {
            var query = Page(dto, bucket);
            Assert.True(validator.Validate(query).IsValid);
            Assert.False(validator.Validate(Page(dto, bucket, Today)).IsValid);
            var page = (await Read(query)).Page!;
            Assert.Equal(expected, page.Total);
            Assert.Equal(expected, page.Items.Count);
        }
        Assert.False(validator.Validate(Page(dto, "dueDay")).IsValid);
        foreach (var day in d.Upcoming)
        {
            var query = Page(dto, "dueDay", day.Date);
            Assert.True(validator.Validate(query).IsValid);
            var page = (await Read(query)).Page!;
            Assert.Equal(day.Due, page.Total);
            Assert.All(page.Items, i => Assert.Equal(day.Date, i.DueDay));
        }
        foreach (var offset in new[] { -1, 0, 8 })
            Assert.Equal("STATISTICS_INVALID_REQUEST",
                (await Handler().Handle(Page(dto, "dueDay", Today.AddDays(offset)), default)).Error!.Code);
    }

    [Fact]
    public async Task Counts_owned_visible_roots_once_with_owner_preference_only_while_shared()
    {
        var past = TodoItem.Create(Owner, "past", dueDate: Utc("2026-03-10T00:00Z"));
        past.MarkAsInProgress(Owner);
        var today = TodoItem.Create(Owner, "today", dueDate: Utc("2026-03-11T00:00Z"),
            dueDateStart: Utc("2026-03-06T00:00Z"), sharedWithUserIds: [Other, Guid.NewGuid()]);
        var future = TodoItem.Create(Owner, "future", dueDate: Utc("2026-03-12T00:00Z"));
        var privateAgain = TodoItem.Create(Owner, "now private");
        var hiddenPrivate = TodoItem.Create(Owner, "hidden");
        hiddenPrivate.SetHidden(true, Owner);
        var hiddenLegacy = TodoItem.Create(Owner, "legacy", isPublic: true);
        hiddenLegacy.SetHidden(true, Owner);
        var publicTask = TodoItem.Create(Owner, "public", isPublic: true);
        var shared = TodoItem.Create(Owner, "direct", sharedWithUserIds: [Other]);
        var deleted = TodoItem.Create(Owner, "removed");
        deleted.MarkAsDeleted(Owner);
        var foreign = TodoItem.Create(Other, "not mine", sharedWithUserIds: [Owner]);
        _db.TodoItems.AddRange(past, today, future, privateAgain, hiddenPrivate, hiddenLegacy, publicTask,
            shared, deleted, foreign, TodoItem.CreateSubtask(today, Other, "child", null));
        foreach (var task in new[] { publicTask, shared, privateAgain })
            _db.UserTodoViewPreferences.Add(new() { ViewerId = Owner, TodoItemId = task.Id, HiddenByViewer = true });
        _db.UserTodoViewPreferences.Add(new() { ViewerId = Other, TodoItemId = today.Id, HiddenByViewer = true });
        _db.UserTodoViewPreferences.Add(new() { ViewerId = Owner, TodoItemId = foreign.Id, CompletedByViewer = true });
        await _db.SaveChangesAsync();
        _db.ChangeTracker.Clear();

        var dto = (await Read(Summary)).Summary!;
        Assert.Equal(new OpenStatistics(1, 1, 1, 1), dto.Open);
        foreach (var (bucket, item) in new[] { ("overdue", past), ("today", today), ("later", future), ("undated", privateAgain) })
        {
            var page = (await Read(Page(dto, bucket))).Page!;
            Assert.Equal(item.Id, Assert.Single(page.Items).Id);
        }
        Assert.Equal(0, dto.ClosedToday + dto.ClosedInWindow);
        Assert.Empty(_db.ChangeTracker.Entries());
    }

    [Fact]
    public async Task Separates_today_unknown_and_complete_days_across_spring_dst()
    {
        var first = Utc("2026-03-04T05:00Z");
        Completed(first.AddTicks(-10));
        Completed(first);
        Completed(Utc("2026-03-08T04:59:59.999999Z"));
        Completed(Utc("2026-03-08T05:00Z"));
        Completed(Utc("2026-03-09T03:59:59.999999Z"));
        Completed(Utc("2026-03-09T04:00Z"));
        Completed(Utc("2026-03-11T03:59:59.999999Z"));
        Completed(Utc("2026-03-11T04:00Z"));
        Completed(_clock.Now.UtcDateTime);
        var unknown = Completed(null);
        await _db.SaveChangesAsync();

        var dto = (await Read(Summary)).Summary!;
        Assert.Equal([1, 0, 0, 1, 2, 1, 1], dto.Days.Select(d => d.Closed));
        Assert.Equal(6, dto.ClosedInWindow);
        Assert.Equal(2, dto.ClosedToday);
        Assert.Equal(1, dto.ClosedWithoutTime);
        Assert.Equal(6, (await Read(Page(dto, "closedWindow"))).Page!.Total);
        Assert.Equal(2, (await Read(Page(dto, "closedDay", Today))).Page!.Total);
        Assert.Equal(unknown.Id, Assert.Single((await Read(Page(dto, "closedWithoutTime"))).Page!.Items).Id);
        foreach (var day in dto.Days)
            Assert.Equal(day.Closed, (await Read(Page(dto, "closedDay", day.Date))).Page!.Total);
        foreach (var invalid in new[] { Today.AddDays(-8), Today.AddDays(1) })
            Assert.Equal(ErrorType.Validation, (await Handler().Handle(Page(dto, "closedDay", invalid), default)).Error!.Type);
    }

    [Theory]
    [InlineData("America/New_York", "2026-11-02T18:00Z", "2026-11-01T04:00Z", "2026-11-02T05:00Z")]
    [InlineData("Australia/Lord_Howe", "2026-04-06T10:00Z", "2026-04-04T13:00Z", "2026-04-05T13:30Z")]
    [InlineData("Asia/Kathmandu", "2026-07-01T05:00Z", "2026-06-29T18:15Z", "2026-06-30T18:15Z")]
    [InlineData("Pacific/Kiritimati", "2026-12-31T12:00Z", "2026-12-30T10:00Z", "2026-12-31T10:00Z")]
    public async Task Local_days_are_not_24_hour_offsets(string zone, string now, string start, string end)
    {
        _clock.Now = Utc(now);
        Completed(Utc(start).AddTicks(-10));
        Completed(Utc(start));
        Completed(Utc(end).AddTicks(-10));
        Completed(Utc(end));
        await _db.SaveChangesAsync();
        var dto = (await Read(Summary with { TimeZone = zone })).Summary!;
        Assert.Equal(1, dto.Days[^2].Closed);
        Assert.Equal(2, dto.Days[^1].Closed);
        Assert.Equal(1, dto.ClosedToday);
    }

    [Fact]
    public async Task Week_index_is_chronological_and_window_excludes_today()
    {
        for (var day = 0; day <= 29; day++)
            Completed(_clock.Now.UtcDateTime.AddDays(-day), $"day {day}");
        await _db.SaveChangesAsync();
        var dto = (await Read(Summary with { Days = 28 })).Summary!;
        Assert.Equal(28, dto.ClosedInWindow);
        for (var week = 0; week < 4; week++)
        {
            var page = (await Read(Page(dto, "closedWindow", weekIndex: week))).Page!;
            Assert.Equal(7, page.Total);
            Assert.Equal(Enumerable.Range(22 - 7 * week, 7).Select(n => $"day {n}"),
                page.Items.Select(item => item.DisplayTitle));
        }
    }

    [Theory]
    [InlineData(1)]
    [InlineData(20)]
    [InlineData(101)]
    [InlineData(201)]
    [InlineData(501)]
    public async Task Cursor_preserves_microseconds_and_ties_without_repeated_or_skipped_ids(int size)
    {
        var instant = Utc("2026-03-08T05:00:00.123456Z");
        var rows = Enumerable.Range(0, size).Select(i => Completed(instant.AddTicks(i % 3 * 10))).ToList();
        await _db.SaveChangesAsync();
        var dto = (await Read(Summary)).Summary!;
        var actual = new List<Guid>();
        string? cursor = null;
        do
        {
            var page = (await Read(Page(dto, "closedDay", new DateOnly(2026, 3, 8), cursor: cursor))).Page!;
            Assert.Equal(size, page.Total);
            Assert.InRange(page.Items.Count, 1, 20);
            actual.AddRange(page.Items.Select(i => i.Id));
            Assert.True(actual.Count <= size);
            cursor = page.NextCursor;
        } while (cursor != null);
        Assert.Equal(rows.OrderByDescending(t => t.CompletedAt).ThenByDescending(t => t.Id).Select(t => t.Id), actual);
    }

    [Fact]
    public async Task Same_count_different_visible_ids_or_renamed_title_invalidates_the_snapshot()
    {
        var first = TodoItem.Create(Owner, "one", isPublic: true);
        var second = TodoItem.Create(Owner, "two", isPublic: true);
        var p1 = new UserTodoViewPreference { ViewerId = Owner, TodoItemId = first.Id, HiddenByViewer = true };
        var p2 = new UserTodoViewPreference { ViewerId = Owner, TodoItemId = second.Id };
        _db.AddRange(first, second, p1, p2);
        await _db.SaveChangesAsync();
        var old = (await Read(Summary)).Summary!;
        p1.HiddenByViewer = false;
        p2.HiddenByViewer = true;
        await _db.SaveChangesAsync();
        var updated = (await Read(Summary)).Summary!;
        Assert.Equal(old.Open, updated.Open);
        await Stale(Page(old, "undated"));
        Assert.Equal(first.Id, Assert.Single((await Read(Page(updated, "undated"))).Page!.Items).Id);
        first.UpdateTitle("new", Owner);
        await _db.SaveChangesAsync();
        await Stale(Page(updated, "undated"));
    }

    [Fact]
    public async Task Protected_headers_cannot_move_across_subject_session_query_or_page()
    {
        Completed(Utc("2026-03-06T06:00Z"));
        Completed(Utc("2026-03-06T07:00Z"));
        await _db.SaveChangesAsync();
        var dto = (await Read(Summary)).Summary!;
        var initial = Page(dto, "closedWindow", limit: 1);
        var page = (await Read(initial)).Page!;
        var next = initial with { Selection = initial.Selection! with { Cursor = page.NextCursor } };
        Assert.NotNull(page.NextCursor);
        Assert.Single((await Read(next)).Page!.Items);
        await Stale(next, Other);
        await Stale(next with { Session = "other" });
        await Stale(next with { Days = 28 });
        await Stale(next with { TimeZone = "UTC" });
        await Stale(next with { Selection = next.Selection! with { Limit = 2 } });
        await Stale(next with { Selection = next.Selection! with { Bucket = "today" } });
        await Stale(next with { Selection = next.Selection! with { Cursor = dto.Snapshot } });
        await Stale(next with { Selection = next.Selection! with { Cursor = page.NextCursor + "!" } });
        await Stale(next with { Selection = next.Selection! with { Snapshot = new string('A', 2049) } });
        var fresh = (await Read(Summary)).Summary!;
        await Stale(next with { Selection = next.Selection! with { Snapshot = fresh.Snapshot } });
        _clock.Now = _clock.Now.AddMinutes(5);
        await Stale(initial);
    }

    [Fact]
    public async Task A_new_local_day_expires_the_snapshot_even_before_five_minutes()
    {
        _clock.Now = Utc("2026-03-11T03:59:59.999999Z");
        var dto = (await Read(Summary)).Summary!;
        _clock.Now = _clock.Now.AddTicks(10);
        await Stale(Page(dto, "today"));
    }

    [Fact]
    public async Task Bad_source_data_inside_scope_fails_closed_and_hidden_anomalies_are_ignored()
    {
        var impossible = Completed(_clock.Now.UtcDateTime.AddTicks(10));
        await _db.SaveChangesAsync();
        Assert.Equal("STATISTICS_DATA_INCONSISTENT", (await Handler().Handle(Summary, default)).Error!.Code);
        impossible.SetHidden(true, Owner);
        await _db.SaveChangesAsync();
        Assert.Equal(0, (await Read(Summary)).Summary!.ClosedToday);
        var invalid = TodoItem.Create(Owner, "orphan start");
        _db.TodoItems.Add(invalid);
        _db.Entry(invalid).Property(t => t.DueDateStart).CurrentValue = Utc("2026-03-11T12:00Z");
        await _db.SaveChangesAsync();
        Assert.Equal("STATISTICS_DATA_INCONSISTENT", (await Handler().Handle(Summary, default)).Error!.Code);
        _db.Entry(invalid).Property(t => t.DueDate).CurrentValue = Utc("2026-03-11T11:59Z");
        await _db.SaveChangesAsync();
        Assert.Equal("STATISTICS_DATA_INCONSISTENT", (await Handler().Handle(Summary, default)).Error!.Code);
    }

    [Theory]
    [InlineData(7)]
    [InlineData(28)]
    public async Task Timed_due_dates_keep_their_utc_calendar_label_for_open_closed_and_archived_tasks(int days)
    {
        var noon = Utc("2026-03-11T12:00Z");
        var open = TodoItem.Create(Owner, "noon", dueDate: noon, dueDateStart: noon.AddDays(-2));
        var upcoming = TodoItem.Create(Owner, "updated");
        _db.AddRange(open, upcoming);
        var closed = Completed(Utc("2026-03-11T03:59Z"));
        closed.UpdateDueDate(Utc("2026-03-10T01:00Z"), Owner);
        var archived = Completed(noon.AddYears(-1));
        archived.SetDueRange(noon.AddYears(-1).AddDays(-1), noon.AddYears(-1), Owner);
        await _db.SaveChangesAsync();
        upcoming.SetDueRange(noon, Utc("2026-03-12T01:00Z"), Owner);
        await _db.SaveChangesAsync();

        var dto = (await Read(Summary with { Days = days })).Summary!;
        Assert.Equal(new OpenStatistics(0, 1, 1, 0), dto.Open);
        Assert.Equal(1, dto.ClosedInWindow);
        Assert.Equal(1, dto.Deadlines.ClosedOnDay);
        Assert.Equal(1, dto.Deadlines.Upcoming[0].Due);
        Assert.Equal(open.Id, Assert.Single((await Read(Page(dto, "today"))).Page!.Items).Id);
        var next = Assert.Single((await Read(Page(dto, "dueDay", Today.AddDays(1)))).Page!.Items);
        Assert.Equal(upcoming.Id, next.Id);
        Assert.Equal(Today.AddDays(1), next.DueDay);
        var done = Assert.Single((await Read(Page(dto, "closedOnDay"))).Page!.Items);
        Assert.Equal(closed.Id, done.Id);
        Assert.Equal(Today.AddDays(-1), done.DueDay);

        open.SetDueRange(noon.AddDays(-2), noon.AddMinutes(1), Owner);
        await _db.SaveChangesAsync();
        await Stale(Page(dto, "today"));
    }

    [Fact]
    public async Task No_identity_and_cancellation_stop_before_read()
    {
        Assert.Equal(ErrorType.Unauthorized, (await Handler(Guid.Empty).Handle(Summary, default)).Error!.Type);
        await Assert.ThrowsAnyAsync<OperationCanceledException>(() =>
            Handler().Handle(Summary, new CancellationToken(canceled: true)));
    }

    [Fact]
    public async Task MediatR_debug_serialization_does_not_expose_headers_or_titles()
    {
        _db.TodoItems.Add(TodoItem.Create(Owner, "personal title"));
        await _db.SaveChangesAsync();
        var dto = (await Read(Summary)).Summary!;
        var query = Page(dto, "undated");
        var result = await Read(query);
        Assert.DoesNotContain(Summary.Session, JsonSerializer.Serialize(query));
        Assert.DoesNotContain(dto.Snapshot, JsonSerializer.Serialize(query));
        Assert.DoesNotContain(dto.Snapshot, JsonSerializer.Serialize(result));
        Assert.DoesNotContain("personal title", JsonSerializer.Serialize(result));
        Assert.Equal("personal title", Assert.Single(result.Page!.Items).DisplayTitle);
    }

    private async Task Stale(GetTodoStatisticsQuery query, Guid? owner = null)
    {
        var result = await Handler(owner).Handle(query, default);
        Assert.Equal("STATISTICS_SNAPSHOT_STALE", result.Error!.Code);
        Assert.Equal(ErrorType.Conflict, result.Error.Type);
        Assert.Null(result.Value);
    }

    public void Dispose() => _db.Dispose();
}
