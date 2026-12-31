using System.Data.Common;
using System.Security.Cryptography;
using System.Text.Json;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.AspNetCore.WebUtilities;
using Planora.BuildingBlocks.Application.Context;
using Planora.BuildingBlocks.Domain;
using Planora.Todo.Application.Common;

namespace Planora.Todo.Application.Features.Todos.Queries.GetTodoStatistics;

public sealed class GetTodoStatisticsQueryHandler(
    ITodoStatisticsReader source,
    ICurrentUserContext user,
    IDataProtectionProvider protection,
    TimeProvider clock) : IRequestHandler<GetTodoStatisticsQuery, Result<StatisticsRead>>
{
    private static readonly Error Stale = Error.Conflict(
        "STATISTICS_SNAPSHOT_STALE", "Refresh statistics before loading more tasks.");
    private static readonly Error Invalid = Error.Validation(
        "STATISTICS_INVALID_REQUEST", "The requested statistics range is invalid.");
    private static readonly Error Inconsistent = Error.Failure(
        "STATISTICS_DATA_INCONSISTENT", "Statistics could not be calculated from the current data.");

    private sealed record Snapshot(Guid Owner, string Session, string Zone, int Days, DateTime AsOfUtc,
        DateOnly Today, string Digest);
    private sealed record Cursor(string Snapshot, string Bucket, DateOnly? Date, int? WeekIndex, int Limit,
        StatisticsPosition Last);

    private readonly IDataProtector _snapshots = protection.CreateProtector(
        "Planora.Todo.Statistics", TodoStatisticsDto.Version, "snapshot");
    private readonly IDataProtector _cursors = protection.CreateProtector(
        "Planora.Todo.Statistics", TodoStatisticsDto.Version, "cursor");

    public async Task<Result<StatisticsRead>> Handle(GetTodoStatisticsQuery request, CancellationToken cancellationToken)
    {
        var owner = user.UserId;
        if (!user.IsAuthenticated || owner == Guid.Empty || string.IsNullOrWhiteSpace(request.Session))
            return Result<StatisticsRead>.Failure(Error.Unauthorized("UNAUTHORIZED", "Sign in to view statistics."));
        if (!ViewerCalendar.TryResolve(request.TimeZone, out var zone) || request.Days is not (7 or 28))
            return Result<StatisticsRead>.Failure(Invalid);

        cancellationToken.ThrowIfCancellationRequested();
        var selection = request.Selection;
        Snapshot? snapshot = null;
        StatisticsPosition? after = null;
        if (selection != null)
        {
            snapshot = Read<Snapshot>(_snapshots, selection.Snapshot);
            if (snapshot == null || snapshot.Owner != owner || snapshot.Session != request.Session ||
                snapshot.Zone != zone.Id || snapshot.Days != request.Days || !IsCurrent(snapshot, zone))
                return Result<StatisticsRead>.Failure(Stale);

            if (selection.Date is DateOnly date && (selection.Bucket == "dueDay"
                ? date <= snapshot.Today || date > snapshot.Today.AddDays(7)
                : date < snapshot.Today.AddDays(-request.Days) || date > snapshot.Today))
                return Result<StatisticsRead>.Failure(Invalid);

            if (selection.Cursor != null)
            {
                var cursor = Read<Cursor>(_cursors, selection.Cursor);
                if (cursor == null || cursor.Snapshot != selection.Snapshot || cursor.Bucket != selection.Bucket ||
                    cursor.Date != selection.Date || cursor.WeekIndex != selection.WeekIndex || cursor.Limit != selection.Limit)
                    return Result<StatisticsRead>.Failure(Stale);
                after = cursor.Last;
            }
        }

        // A newly committed completion might be newer than the clock sampled just before the SQL.
        // Retry the entire initial read once. Never advance the time of a drill-down.
        for (var attempt = 0; attempt < 2; attempt++)
        {
            var asOf = snapshot?.AsOfUtc ?? clock.GetUtcNow().UtcDateTime;
            var today = StatisticsSlice.LocalDay(asOf, zone);
            if (!HasCalendarDays(today, request.Days, zone))
                return Result<StatisticsRead>.Failure(Invalid);
            using var slice = new StatisticsSlice(asOf, zone, request.Days, selection, after);
            try
            {
                await foreach (var row in source.ReadVisibleRoots(owner).WithCancellation(cancellationToken))
                    slice.Include(row);
            }
            catch (Exception ex) when (ex is DbException or TimeoutException || ex.InnerException is DbException)
            {
                cancellationToken.ThrowIfCancellationRequested();
                return Result<StatisticsRead>.Failure("STATISTICS_UNAVAILABLE", "Statistics are temporarily unavailable.");
            }

            var digest = slice.FinishDigest();
            if (snapshot != null)
            {
                if (digest != snapshot.Digest || !IsCurrent(snapshot, zone))
                    return Result<StatisticsRead>.Failure(Stale);
                if (slice.Inconsistent) return Result<StatisticsRead>.Failure(Inconsistent);
                var s = selection!;
                return Result<StatisticsRead>.Success(new StatisticsRead(Page: slice.Page(last =>
                    Write(_cursors, new Cursor(s.Snapshot, s.Bucket, s.Date, s.WeekIndex, s.Limit, last)))));
            }

            if (slice.Inconsistent) continue;
            var issued = new Snapshot(owner, request.Session, zone.Id, request.Days, asOf, today, digest);
            if (!IsCurrent(issued, zone)) continue;
            return Result<StatisticsRead>.Success(new StatisticsRead(Summary: slice.Summary(Write(_snapshots, issued))));
        }
        return Result<StatisticsRead>.Failure(Inconsistent);
    }

    private bool IsCurrent(Snapshot snapshot, TimeZoneInfo zone)
    {
        var now = clock.GetUtcNow().UtcDateTime;
        return now >= snapshot.AsOfUtc && now - snapshot.AsOfUtc < TimeSpan.FromMinutes(5) &&
               StatisticsSlice.LocalDay(now, zone) == snapshot.Today;
    }

    // Buckets use the local date of each instant, so repeated hours and short days need no fixed offset.
    // Refuse a wholly skipped date instead of reporting an invented zero.
    private static bool HasCalendarDays(DateOnly today, int count, TimeZoneInfo zone)
    {
        if (zone.Equals(TimeZoneInfo.Utc)) return true;
        for (var i = 1; i <= count; i++)
        {
            var date = today.AddDays(-i);
            var exists = false;
            for (var hour = 0; hour < 24; hour++)
            {
                var local = date.ToDateTime(new TimeOnly((hour + 12) % 24, 0));
                if (!zone.IsInvalidTime(local) &&
                    StatisticsSlice.LocalDay(TimeZoneInfo.ConvertTimeToUtc(local, zone), zone) == date)
                {
                    exists = true;
                    break;
                }
            }
            if (!exists) return false;
        }
        return true;
    }

    private static string Write<T>(IDataProtector protector, T value) =>
        WebEncoders.Base64UrlEncode(protector.Protect(JsonSerializer.SerializeToUtf8Bytes(value)));

    private static T? Read<T>(IDataProtector protector, string encoded) where T : class
    {
        if (encoded.Length is 0 or > 2048) return null;
        try
        {
            var bytes = WebEncoders.Base64UrlDecode(encoded);
            if (WebEncoders.Base64UrlEncode(bytes) != encoded) return null;
            return JsonSerializer.Deserialize<T>(protector.Unprotect(bytes));
        }
        catch (Exception ex) when (ex is CryptographicException or FormatException or JsonException)
        {
            return null;
        }
    }
}
