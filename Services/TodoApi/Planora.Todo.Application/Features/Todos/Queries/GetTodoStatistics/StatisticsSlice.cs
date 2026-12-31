using System.Security.Cryptography;
using System.Text;
using Planora.Todo.Domain.Enums;

namespace Planora.Todo.Application.Features.Todos.Queries.GetTodoStatistics;

internal readonly record struct StatisticsPosition(long Time, Guid Id) : IComparable<StatisticsPosition>
{
    public int CompareTo(StatisticsPosition other)
    {
        var order = Time.CompareTo(other.Time);
        return order != 0 ? order : Id.CompareTo(other.Id);
    }
}

/// <summary>
/// Fold one statement into a summary or a cursor page. Retain at most limit + 1 titles.
/// Rechecking the entire projection is deliberate until all writers share a durable revision.
/// </summary>
internal sealed class StatisticsSlice : IDisposable
{
    private readonly DateTime _asOfUtc;
    private readonly TimeZoneInfo _zone;
    private readonly DateOnly _today;
    private readonly DateOnly _from;
    private readonly int[] _daily;
    private readonly int[] _upcoming = new int[7];
    private int _early, _onDay, _late, _withoutDue, _older, _beyondWeek;
    private readonly StatisticsSelection? _selection;
    private readonly StatisticsPosition? _after;
    private readonly SortedDictionary<StatisticsPosition, StatisticsItem> _page;
    private readonly IncrementalHash _hash = IncrementalHash.CreateHash(HashAlgorithmName.SHA256);
    private readonly MemoryStream _buffer = new();
    private readonly BinaryWriter _writer;
    private int _undated, _overdue, _todayDue, _later, _closedToday, _noTime, _total;

    public bool Inconsistent { get; private set; }

    public StatisticsSlice(DateTime asOfUtc, TimeZoneInfo zone, int days, StatisticsSelection? selection,
        StatisticsPosition? after)
    {
        _asOfUtc = asOfUtc;
        _zone = zone;
        _today = LocalDay(asOfUtc, zone);
        _from = _today.AddDays(-days);
        _daily = new int[days];
        _selection = selection;
        _after = after;
        var descending = selection?.Bucket.StartsWith("closed", StringComparison.Ordinal) == true;
        _page = new SortedDictionary<StatisticsPosition, StatisticsItem>(
            Comparer<StatisticsPosition>.Create((a, b) => descending ? b.CompareTo(a) : a.CompareTo(b)));
        _writer = new BinaryWriter(_buffer, Encoding.UTF8, leaveOpen: true);
    }

    public static DateOnly LocalDay(DateTime utc, TimeZoneInfo zone) =>
        DateOnly.FromDateTime(TimeZoneInfo.ConvertTimeFromUtc(utc, zone));

    public void Include(StatisticsRow row)
    {
        // Fixed-size IDs/ticks plus a length-prefixed title. No delimiter ambiguity.
        _buffer.Position = 0;
        _writer.Write(row.Id.ToByteArray());
        _writer.Write((int)row.Status);
        _writer.Write(row.DueDate?.Ticks ?? -1);
        _writer.Write(row.DueDateStart?.Ticks ?? -1);
        _writer.Write(row.CompletedAt?.Ticks ?? -1);
        _writer.Write(row.CategoryId.HasValue);
        if (row.CategoryId is Guid category) _writer.Write(category.ToByteArray());
        _writer.Write(row.Title);
        _hash.AppendData(_buffer.GetBuffer(), 0, checked((int)_buffer.Position));

        if (row.Status is not (TodoStatus.Done or TodoStatus.Todo or TodoStatus.InProgress) ||
            row.Status != TodoStatus.Done && row.CompletedAt.HasValue ||
            row.CompletedAt > _asOfUtc ||
            row.DueDateStart is { } start && (!row.DueDate.HasValue || start > row.DueDate))
        {
            Inconsistent = true;
            return;
        }

        // Create and update accept UTC times on both range bounds. Validate their exact order
        // above, but group by the end's UTC calendar label. Only CompletedAt is localized.
        DateOnly? due = row.DueDate is DateTime value ? DateOnly.FromDateTime(value) : null;
        if (row.Status == TodoStatus.Done)
        {
            if (row.CompletedAt is not DateTime completed)
            {
                _noTime++;
                if (_selection?.Bucket != "closedWithoutTime") return;
            }
            else
            {
                var day = LocalDay(completed, _zone);
                var index = day.DayNumber - _from.DayNumber;
                string? timing = null;
                if (day == _today) _closedToday++;
                else if (index >= 0 && index < _daily.Length)
                {
                    _daily[index]++;
                    // Closed cohorts use the current end of the due range. Never infer an original plan.
                    if (due == null) { _withoutDue++; timing = "closedUndated"; }
                    else if (day < due) { _early++; timing = "closedEarly"; }
                    else if (day == due) { _onDay++; timing = "closedOnDay"; }
                    else { _late++; timing = "closedLate"; }
                }
                else return;
                if (_selection == null) return;
                if (_selection.Bucket == "closedWindow")
                {
                    if (day == _today || _selection.WeekIndex is int week && index / 7 != week) return;
                }
                else if (_selection.Bucket == "closedDay")
                {
                    if (_selection.Date != day) return;
                }
                else if (_selection.Bucket != timing) return;
            }
        }
        else
        {
            string bucket;
            if (due == null) { _undated++; bucket = "undated"; }
            else if (due < _today) { _overdue++; bucket = "overdue"; }
            else if (due == _today) { _todayDue++; bucket = "today"; }
            else { _later++; bucket = "later"; }
            string? detail = null;
            if (due.HasValue)
            {
                var distance = due.Value.DayNumber - _today.DayNumber;
                if (distance <= -7) { _older++; detail = "overdueOlder"; }
                else if (distance < 0) detail = "overdueRecent";
                else if (distance > 7) { _beyondWeek++; detail = "beyondWeek"; }
                else if (distance > 0) { _upcoming[distance - 1]++; detail = "dueDay"; }
            }
            if (_selection == null || _selection.Bucket != bucket &&
                (_selection.Bucket != detail || detail == "dueDay" && _selection.Date != due)) return;
        }

        _total++;
        var key = new StatisticsPosition(row.Status == TodoStatus.Done
            ? row.CompletedAt?.Ticks ?? 0 : due?.DayNumber ?? 0, row.Id);
        if (_after.HasValue && _page.Comparer.Compare(key, _after.Value) <= 0) return;
        _page.Add(key, new StatisticsItem(row.Id, row.Title, due, row.CompletedAt));
        if (_page.Count > _selection!.Limit + 1) _page.Remove(_page.Last().Key);
    }

    public string FinishDigest() => Convert.ToHexString(_hash.GetHashAndReset());

    public TodoStatisticsDto Summary(string snapshot) =>
        new(_asOfUtc, _zone.Id, _from, _today,
            new OpenStatistics(_overdue, _todayDue, _later, _undated),
            _daily.Sum(), _closedToday, _noTime,
            _daily.Select((n, i) => new DayStatistics(_from.AddDays(i), n)).ToArray(), snapshot,
            new DeadlineStatistics(_early, _onDay, _late, _withoutDue, _overdue - _older, _older, _beyondWeek,
                _upcoming.Select((n, i) => new DueDayStatistics(_today.AddDays(i + 1), n)).ToArray()));

    public TodoStatisticsPageDto Page(Func<StatisticsPosition, string> continuation)
    {
        var s = _selection!;
        var items = _page.Take(s.Limit).ToArray();
        return new TodoStatisticsPageDto(s.Snapshot, s.Bucket, s.Date, s.WeekIndex, _total,
            items.Select(pair => pair.Value).ToArray(),
            _page.Count > items.Length ? continuation(items[^1].Key) : null);
    }

    public void Dispose()
    {
        _writer.Dispose();
        _buffer.Dispose();
        _hash.Dispose();
    }
}
