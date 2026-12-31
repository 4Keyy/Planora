using System.Text.Json.Serialization;
using Planora.BuildingBlocks.Domain;
using Planora.Todo.Domain.Enums;

namespace Planora.Todo.Application.Features.Todos.Queries.GetTodoStatistics;

// Opaque headers and the full result must stay out of MediatR's debug payloads.
public sealed record GetTodoStatisticsQuery(
    int Days,
    string TimeZone,
    [property: JsonIgnore] string Session,
    [property: JsonIgnore] StatisticsSelection? Selection = null)
    : IQuery<Result<StatisticsRead>>;

public sealed record StatisticsSelection(
    string Bucket, DateOnly? Date, int? WeekIndex, int Limit, string Snapshot, string? Cursor);

public sealed class GetTodoStatisticsQueryValidator : AbstractValidator<GetTodoStatisticsQuery>
{
    public GetTodoStatisticsQueryValidator()
    {
        RuleFor(q => q.Days).Must(n => n is 7 or 28);
        RuleFor(q => q.TimeZone).Must(id => Common.ViewerCalendar.TryResolve(id, out _));
        RuleFor(q => q.Selection).Must((query, selection) => selection == null ||
            (selection.Limit is >= 1 and <= 50 &&
             !string.IsNullOrWhiteSpace(selection.Snapshot) &&
             selection.Bucket switch
             {
                 "closedDay" or "dueDay" => selection.Date.HasValue && !selection.WeekIndex.HasValue,
                 "closedWindow" => !selection.Date.HasValue &&
                     (selection.WeekIndex == null || query.Days == 28 && selection.WeekIndex is >= 0 and <= 3),
                 "overdue" or "today" or "later" or "undated" or "closedWithoutTime" or
                 "closedEarly" or "closedOnDay" or "closedLate" or "closedUndated" or
                 "overdueRecent" or "overdueOlder" or "beyondWeek" =>
                     !selection.Date.HasValue && !selection.WeekIndex.HasValue,
                 _ => false
             }));
    }
}

public sealed record StatisticsRead(
    [property: JsonIgnore] TodoStatisticsDto? Summary = null,
    [property: JsonIgnore] TodoStatisticsPageDto? Page = null);

public sealed record TodoStatisticsDto(
    DateTime AsOfUtc, string TimeZone, DateOnly From, DateOnly UntilExclusive,
    OpenStatistics Open, int ClosedInWindow, int ClosedToday, int ClosedWithoutTime,
    IReadOnlyList<DayStatistics> Days, string Snapshot, DeadlineStatistics Deadlines)
{
    internal const string Version = "owner-stock.v2";
    public string MetricVersion => Version;
    public string Basis => "currentState";
    public string Coverage => "snapshot";
    public string Scope => "ownedVisibleRoots";
}

public sealed record OpenStatistics(int Overdue, int Today, int Later, int Undated);
public sealed record DayStatistics(DateOnly Date, int Closed);
public sealed record DueDayStatistics(DateOnly Date, int Due);
public sealed record DeadlineStatistics(
    int ClosedEarly, int ClosedOnDay, int ClosedLate, int ClosedUndated,
    int OverdueRecent, int OverdueOlder, int BeyondWeek, IReadOnlyList<DueDayStatistics> Upcoming);

public sealed record TodoStatisticsPageDto(
    string Snapshot, string Bucket, DateOnly? Date, int? WeekIndex, int Total,
    IReadOnlyList<StatisticsItem> Items, string? NextCursor);

public sealed record StatisticsItem(Guid Id, string DisplayTitle, DateOnly? DueDay, DateTime? CompletedAt);

public sealed record StatisticsRow(
    Guid Id, TodoStatus Status, DateTime? DueDate, DateTime? DueDateStart, DateTime? CompletedAt,
    Guid? CategoryId, string Title);

public interface ITodoStatisticsReader
{
    // One ordered, authorized statement. The digest includes the exact title displayed on drill-down.
    IAsyncEnumerable<StatisticsRow> ReadVisibleRoots(Guid owner);
}
