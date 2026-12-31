using System.Globalization;
using AutoMapper;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging.Abstractions;
using Moq;
using Planora.BuildingBlocks.Application.Context;
using Planora.BuildingBlocks.Domain;
using Planora.Todo.Application.DTOs;
using Planora.Todo.Application.Features.Focus;
using Planora.Todo.Application.Features.Todos.Commands.UpdateTodo;
using Planora.Todo.Application.Interfaces;
using Planora.Todo.Application.Services;
using Planora.Todo.Domain.Entities;
using Planora.Todo.Infrastructure.Persistence;
using Planora.Todo.Infrastructure.Persistence.Repositories;

namespace Planora.UnitTests.Services.TodoApi.Handlers;

public sealed class TodoFocusJournalTests : IDisposable
{
    private readonly TodoDbContext _db = new(new DbContextOptionsBuilder<TodoDbContext>()
        .UseInMemoryDatabase(Guid.NewGuid().ToString()).Options);
    private readonly Guid _owner = Guid.NewGuid();
    private readonly TodoItem _a;
    private readonly TodoItem _b;
    private readonly Clock _time = new();
    private readonly FocusJournalStore _store;

    private sealed class Clock : TimeProvider
    {
        public DateTimeOffset Value { get; set; } = new(2026, 3, 10, 12, 0, 0, TimeSpan.Zero);
        public override DateTimeOffset GetUtcNow() => Value;
    }

    public TodoFocusJournalTests()
    {
        _a = TodoItem.Create(_owner, "A");
        _b = TodoItem.Create(_owner, "B");
        _db.AddRange(_a, _b);
        _db.SaveChanges();
        _store = new FocusJournalStore(_db, _time);
    }

    public void Dispose() => _db.Dispose();

    private static FocusAction Command(string action, long revision, Guid? task = null, Guid? session = null,
        Guid[]? tasks = null) => new(Guid.NewGuid(), revision, action, task, session, tasks);

    private Task<Result<FocusAcknowledgement>> Do(FocusAction action, TimeZoneInfo? zone = null) =>
        _store.ApplyAsync(_owner, action, zone ?? TimeZoneInfo.Utc, default);

    private async Task Commit(FocusAction action, TimeZoneInfo? zone = null)
    {
        var result = await Do(action, zone);
        Assert.True(result.IsSuccess, result.Error?.Code);
        Assert.Equal(action.ExpectedRevision + 1, result.Value!.Revision);
        Assert.False(result.Value.Replayed);
    }

    private async Task<FocusReport> Read(TimeZoneInfo? zone = null, int days = 7)
    {
        var result = await _store.ReadAsync(_owner, days, zone ?? TimeZoneInfo.Utc, default);
        Assert.True(result.IsSuccess, result.Error?.Code);
        return result.Value!.Report;
    }

    [Fact]
    public async Task Switch_pause_resume_and_stop_count_only_recorded_seconds()
    {
        var empty = await Read();
        Assert.Null(empty.Active);
        Assert.Equal(0, empty.Revision);
        await Commit(Command("start", 0, _a.Id));
        _time.Value = _time.Value.AddSeconds(5);
        var started = (await Read()).Active!;
        Assert.Equal("running", started.Status);
        Assert.Equal(5m, started.Seconds);
        await Commit(Command("pause", 1, session: started.Id));
        _time.Value = _time.Value.AddMinutes(6);
        Assert.Equal("paused", (await Read()).Active!.Status);
        Assert.Equal(5m, (await Read()).TotalSeconds);
        await Commit(Command("resume", 2, session: started.Id));
        _time.Value = _time.Value.AddSeconds(4);
        await Commit(Command("switch", 3, _b.Id, started.Id));
        var switched = await Read();
        var stopped = Assert.Single(switched.Sessions);
        Assert.Equal(9m, stopped.Seconds);
        Assert.Equal(stopped.EndedAtUtc, switched.Active!.StartedAtUtc);
        Assert.Equal(_b.Id, switched.Active.TaskId);
        _time.Value = _time.Value.AddSeconds(12);
        await Commit(Command("stop", 4, session: switched.Active.Id));
        var final = await Read();
        Assert.Null(final.Active);
        Assert.Equal(21m, final.TotalSeconds);
        Assert.Equal(final.TotalSeconds, final.Days.Sum(d => d.Seconds));
        Assert.Equal(2, final.Sessions.Count);
        Assert.Empty(_db.OutboxMessages);
        var delete = Command("delete", 5, session: stopped.Id);
        await Commit(delete);
        Assert.True((await Do(delete)).Value!.Replayed);
        Assert.Equal(12m, (await Read()).TotalSeconds);
    }

    [Fact]
    public async Task Only_one_expected_revision_wins_and_replay_cannot_switch_targets()
    {
        var request = Command("start", 0, _a.Id);
        await Commit(request);
        Assert.True((await Do(request)).Value!.Replayed);
        Assert.Equal(ErrorType.Conflict, (await Do(request with { TaskId = _b.Id })).Error!.Type);
        Assert.Equal(ErrorType.Conflict, (await Do(Command("start", 0, _b.Id))).Error!.Type);
        Assert.Equal(ErrorType.Conflict, (await Do(Command("start", 1, _b.Id))).Error!.Type);
        var active = (await Read()).Active!;
        Assert.Equal(ErrorType.Conflict, (await Do(Command("switch", 1, _a.Id, active.Id))).Error!.Type);
        Assert.Equal(ErrorType.NotFound, (await Do(Command("switch", 1, Guid.NewGuid(), active.Id))).Error!.Type);
        Assert.Equal(ErrorType.NotFound, (await Do(Command("stop", 1, session: Guid.NewGuid()))).Error!.Type);
        Assert.Equal(_a.Id, (await Read()).Active!.TaskId);
        await Commit(Command("delete", 1, session: active.Id));
        Assert.Null((await Read()).Active);
        Assert.False((await Do(request)).IsSuccess);
        Assert.Equal(2, (await Read()).Revision);
    }

    [Fact]
    public async Task Equal_or_reversed_clock_refuses_invalid_intervals_and_does_not_consume_a_key()
    {
        await Commit(Command("start", 0, _a.Id));
        var id = (await Read()).Active!.Id;
        var pause = Command("pause", 1, session: id);
        Assert.Equal("FOCUS_CLOCK", (await Do(pause)).Error!.Code);
        _time.Value = _time.Value.AddSeconds(10);
        await Commit(pause);
        await Commit(Command("stop", 2, session: id));
        _time.Value = _time.Value.AddSeconds(-5);
        var start = Command("start", 3, _b.Id);
        Assert.Equal("FOCUS_CLOCK", (await Do(start)).Error!.Code);
        _time.Value = _time.Value.AddSeconds(5);
        await Commit(start);
        Assert.Equal(10m, (await Read()).TotalSeconds);
    }

    [Theory]
    [InlineData("2026-03-08T05:00Z", "2026-03-09T04:00Z", 23)]
    [InlineData("2026-11-01T04:00Z", "2026-11-02T05:00Z", 25)]
    public async Task Report_splits_actual_instants_at_the_viewer_midnight(string start, string end, int hours)
    {
        var ny = TimeZoneInfo.FindSystemTimeZoneById("America/New_York");
        _time.Value = DateTimeOffset.Parse(start, CultureInfo.InvariantCulture).AddTicks(-10);
        await Commit(Command("start", 0, _a.Id));
        _time.Value = DateTimeOffset.Parse(end, CultureInfo.InvariantCulture).AddTicks(10);
        var page = await Read(ny);
        Assert.Equal(0.000001m, page.Days[^3].Seconds);
        Assert.Equal(hours * 3600m, page.Days[^2].Seconds);
        Assert.Equal(0.000001m, page.Days[^1].Seconds);
        Assert.Equal(page.Active!.Seconds, page.TotalSeconds);
        Assert.Equal(0.000001m, (await Read(ny, 1)).TotalSeconds);
    }

    [Fact]
    public async Task Rejects_other_owners_subtasks_hidden_completed_and_detached_receipts()
    {
        var other = TodoItem.Create(Guid.NewGuid(), "foreign", isPublic: true);
        var child = TodoItem.CreateSubtask(_a, _owner, "child", null);
        var hidden = TodoItem.Create(_owner, "hidden", isPublic: true);
        var done = TodoItem.Create(_owner, "done");
        done.MarkAsDone(_owner);
        _db.AddRange(other, child, hidden, done, new UserTodoViewPreference
            { ViewerId = _owner, TodoItemId = hidden.Id, HiddenByViewer = true });
        await _db.SaveChangesAsync();

        foreach (var task in new[] { other, child, hidden, done })
            Assert.Equal(ErrorType.NotFound, (await Do(Command("start", 0, task.Id))).Error!.Type);

        var request = Command("start", 0, _a.Id);
        await Commit(request);
        _time.Value = _time.Value.AddSeconds(4);
        var lifecycle = new FocusLifecycle(_db, _time);
        var tracked = await _db.TodoItems.SingleAsync(t => t.Id == _a.Id);
        tracked.SetHidden(true, _owner);
        await lifecycle.SaveHiddenTaskAsync(_owner, _a.Id, default);
        Assert.Equal(ErrorType.NotFound, (await Do(request)).Error!.Type);
        var report = await Read();
        Assert.Null(report.Active);
        Assert.Empty(report.Sessions);
        Assert.Equal(0, report.TotalSeconds);
        _time.Value = _time.Value.AddMinutes(3);
        (await _db.TodoItems.SingleAsync(t => t.Id == _a.Id)).SetHidden(false, _owner);
        await _db.SaveChangesAsync();
        Assert.Equal(4m, (await Read()).TotalSeconds);
    }

    [Theory]
    [InlineData(true, true)]
    [InlineData(false, true)]
    [InlineData(false, false)]
    public async Task Sharing_again_stops_focus_only_when_the_owner_preference_hides_the_task(
        bool allFriends, bool hidden)
    {
        var friend = Guid.NewGuid();
        _a.SetPublic(true, _owner);
        _db.UserTodoViewPreferences.Add(new() { ViewerId = _owner, TodoItemId = _a.Id, HiddenByViewer = hidden });
        await _db.SaveChangesAsync();

        var friends = new Mock<IFriendshipService>();
        friends.Setup(f => f.GetFriendshipsAsync(_owner, It.IsAny<CancellationToken>()))
            .ReturnsAsync([new FriendshipInfo(friend, null)]);
        var mapper = new MapperConfiguration(c => c.AddProfile<TodoItemMappingProfile>(),
            NullLoggerFactory.Instance).CreateMapper();
        var handler = new UpdateTodoCommandHandler(
            new TodoRepository(_db), new TodoUnitOfWork(_db), mapper, NullLogger<UpdateTodoCommandHandler>.Instance,
            Mock.Of<ICurrentUserContext>(u => u.UserId == _owner), Mock.Of<ICategoryGrpcClient>(), friends.Object,
            new UserTodoViewPreferenceRepository(_db), new OutboxRepository(_db), new ViewerWriteScope(_db),
            focus: new FocusLifecycle(_db, _time));

        var makePrivate = new UpdateTodoCommand(_a.Id, IsPublic: false, SharedWithUserIds: []);
        Assert.True((await handler.Handle(makePrivate, default)).IsSuccess);
        await Commit(Command("start", 0, _a.Id));
        _time.Value = _time.Value.AddSeconds(4).AddTicks(10);
        var share = new UpdateTodoCommand(_a.Id, IsPublic: allFriends, SharedWithUserIds: allFriends ? [] : [friend]);
        var result = await handler.Handle(share, default);
        Assert.True(result.IsSuccess);
        Assert.Equal(hidden, result.Value!.Hidden);

        _time.Value = _time.Value.AddMinutes(3);
        var shared = await Read();
        Assert.Equal(hidden ? 0m : 184.000001m, shared.TotalSeconds);
        Assert.True((await handler.Handle(makePrivate, default)).IsSuccess);
        var visible = await Read();
        if (hidden)
        {
            Assert.Null(visible.Active);
            Assert.Equal(2, visible.Revision);
            Assert.Equal(4.000001m, Assert.Single(visible.Sessions).Seconds);
            Assert.Equal(4.000001m, visible.TotalSeconds);
        }
        else
        {
            Assert.Equal(1, visible.Revision);
            Assert.Equal(184.000001m, visible.Active!.Seconds);
        }
    }

    [Fact]
    public async Task Undelivered_plan_does_not_roll_into_the_next_local_week_or_consume_the_command()
    {
        var ny = TimeZoneInfo.FindSystemTimeZoneById("America/New_York");
        var monday = new DateOnly(2026, 3, 9);
        _time.Value = new DateTimeOffset(2026, 3, 9, 4, 0, 0, TimeSpan.Zero);
        var command = Command("plan", 0, tasks: [_a.Id]) with { ExpectedWeekStart = monday.AddDays(-7) };
        Assert.Equal("FOCUS_CONFLICT", (await Do(command, ny)).Error!.Code);
        var empty = await Read(ny);
        Assert.Equal(0, empty.Revision);
        Assert.Null(empty.Plan);
        Assert.Empty(_db.Set<FocusReceipt>());
        await Commit(command with { ExpectedWeekStart = monday }, ny);
        Assert.Equal(monday, (await Read(ny)).Plan!.From);
    }

    [Fact]
    public async Task Accepted_plan_replays_after_local_midnight_only_with_the_original_week()
    {
        var ny = TimeZoneInfo.FindSystemTimeZoneById("America/New_York");
        var monday = new DateOnly(2026, 3, 2);
        _time.Value = new DateTimeOffset(2026, 3, 9, 3, 59, 0, TimeSpan.Zero);
        var command = Command("plan", 0, tasks: [_a.Id]) with { ExpectedWeekStart = monday };
        await Commit(command, ny);
        _time.Value = _time.Value.AddMinutes(1);
        var result = await Do(command, ny);
        Assert.Equal(new FocusAcknowledgement(1, true), result.Value);
        Assert.Equal(ErrorType.Conflict, (await Do(command with { ExpectedWeekStart = monday.AddDays(7) }, ny)).Error!.Type);
        Assert.Equal(ErrorType.Conflict, (await Do(command with { ExpectedWeekStart = null }, ny)).Error!.Type);
        Assert.Null((await Read(ny)).Plan);
        Assert.Equal(monday, Assert.Single(_db.Set<FocusPlan>()).From);
        Assert.Single(_db.Set<FocusReceipt>());
    }

    [Theory]
    [InlineData("resume")]
    [InlineData("stop")]
    [InlineData("switch")]
    public async Task Paused_session_tracks_resume_eligibility_when_its_task_is_completed_or_reopened(string action)
    {
        await Commit(Command("start", 0, _a.Id));
        var running = (await Read()).Active!;
        Assert.False(running.CanResume);
        _time.Value = _time.Value.AddSeconds(3);
        await Commit(Command("pause", 1, session: running.Id));
        Assert.True((await Read()).Active!.CanResume);
        (await _db.TodoItems.SingleAsync(t => t.Id == _a.Id)).MarkAsDone(_owner);
        await _db.SaveChangesAsync();
        var paused = (await Read()).Active!;
        Assert.Equal("paused", paused.Status);
        Assert.False(paused.CanResume);
        Assert.Equal(ErrorType.NotFound, (await Do(Command("resume", 2, session: paused.Id))).Error!.Type);
        if (action == "resume")
        {
            (await _db.TodoItems.SingleAsync(t => t.Id == _a.Id)).MarkAsTodo(_owner);
            await _db.SaveChangesAsync();
            Assert.True((await Read()).Active!.CanResume);
        }
        await Commit(Command(action, 2, action == "switch" ? _b.Id : null, paused.Id));
        var report = await Read();
        if (action != "resume") Assert.False(Assert.Single(report.Sessions).CanResume);
        if (action == "stop") Assert.Null(report.Active);
        else Assert.Equal("running", report.Active!.Status);
    }

    [Fact]
    public async Task Weekly_cohort_is_fixed_in_original_zone_and_missing_access_hides_whole_plan()
    {
        var ny = TimeZoneInfo.FindSystemTimeZoneById("America/New_York");
        _time.Value = new DateTimeOffset(2026, 3, 9, 2, 0, 0, TimeSpan.Zero);
        var action = Command("plan", 0, tasks: [_a.Id, _b.Id]);
        await Commit(action, ny);
        Assert.True((await Do(action with { TaskIds = [_b.Id, _a.Id] }, ny)).Value!.Replayed);
        Assert.Equal(ErrorType.Conflict, (await Do(Command("plan", 1, tasks: [_a.Id]), ny)).Error!.Type);
        var current = (await Read()).Plan!;
        Assert.Equal(new DateOnly(2026, 3, 2), current.From);
        Assert.Equal(2, current.Total);
        Assert.Equal(0, current.Completed);
        var a = await _db.TodoItems.SingleAsync(t => t.Id == _a.Id);
        a.MarkAsDone(_owner);
        await _db.SaveChangesAsync();
        Assert.Equal(1, (await Read()).Plan!.Completed);
        a.MarkAsTodo(_owner);
        await _db.SaveChangesAsync();
        Assert.Equal(0, (await Read()).Plan!.Completed);
        a.SetHidden(true, _owner);
        await _db.SaveChangesAsync();
        Assert.Null((await Read()).Plan);
        Assert.Equal(ErrorType.NotFound, (await Do(action, ny)).Error!.Type);
        _time.Value = _time.Value.AddHours(3);
        await Commit(Command("plan", 1, tasks: [_b.Id]));
        Assert.Equal(1, (await Read()).Plan!.Total);
        await Commit(Command("deletePlan", 2));
        Assert.Null((await Read()).Plan);
    }

    [Fact]
    public async Task Task_and_owner_cleanup_commit_the_callers_unit_of_work()
    {
        await Commit(Command("plan", 0, tasks: [_a.Id]));
        await Commit(Command("start", 1, _a.Id));
        var lifecycle = new FocusLifecycle(_db, _time);
        await lifecycle.SaveDeletedTaskAsync(_owner, _a.Id, default);
        Assert.False(_db.ChangeTracker.HasChanges());
        var report = await Read();
        Assert.Null(report.Active);
        Assert.Null(report.Plan);
        Assert.Equal(3, report.Revision);
        await lifecycle.SaveDeletedOwnerAsync(_owner, default);
        Assert.False(_db.ChangeTracker.HasChanges());
        Assert.Empty(_db.Set<FocusJournal>());
    }

    [Fact]
    public void Validator_accepts_only_the_closed_command_shapes()
    {
        var validator = new FocusCommandValidator();
        foreach (var invalid in new[]
        {
            Command("unknown", 0), Command("start", -1, _a.Id), Command("stop", 1),
            Command("start", 0, Guid.Empty), Command("switch", 1, _a.Id),
            Command("plan", 0, tasks: []), Command("plan", 0, tasks: [_a.Id, _a.Id]),
            Command("start", 0, _a.Id) with { ExpectedWeekStart = new DateOnly(2026, 3, 9) },
            Command("plan", 0, tasks: [_a.Id]) with { ExpectedWeekStart = new DateOnly(2026, 3, 10) },
            Command("plan", 0, tasks: Enumerable.Range(0, 51).Select(_ => Guid.NewGuid()).ToArray()),
            Command("deletePlan", 2, _b.Id), Command("delete", 0, _a.Id, Guid.NewGuid())
        })
            Assert.False(validator.Validate(new FocusCommand(invalid, "UTC")).IsValid);
        Assert.True(validator.Validate(new FocusCommand(Command("start", 0, _a.Id), "UTC")).IsValid);
    }
}
