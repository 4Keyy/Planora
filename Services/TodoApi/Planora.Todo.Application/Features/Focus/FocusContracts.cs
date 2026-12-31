using System.Text.Json.Serialization;
using Planora.BuildingBlocks.Application.Context;
using Planora.BuildingBlocks.Domain;
using Planora.Todo.Application.Common;

namespace Planora.Todo.Application.Features.Focus;

[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record FocusAction(
    [property: JsonRequired] Guid CommandId,
    [property: JsonRequired] long ExpectedRevision,
    [property: JsonRequired] string Action,
    Guid? TaskId = null, Guid? SessionId = null, Guid[]? TaskIds = null, DateOnly? ExpectedWeekStart = null);

public sealed record FocusCommand([property: JsonIgnore] FocusAction Action, string TimeZone)
    : IRequest<Result<FocusAcknowledgement>>;
public sealed record GetFocusQuery(int Days, string TimeZone) : IQuery<Result<FocusRead>>;
public sealed record FocusAcknowledgement(long Revision, bool Replayed);
public sealed record FocusRead([property: JsonIgnore] FocusReport Report);
public sealed record FocusReport(long Revision, DateTime AsOfUtc, string TimeZone, DateOnly From, DateOnly UntilExclusive,
    FocusSessionDto? Active, IReadOnlyList<FocusSessionDto> Sessions, bool HasMore,
    IReadOnlyList<FocusDay> Days, decimal TotalSeconds, FocusPlanDto? Plan);
public sealed record FocusDay(DateOnly Date, decimal Seconds);
public sealed record FocusSessionDto(Guid Id, Guid TaskId, string DisplayTitle, string Status, DateTime StartedAtUtc,
    DateTime? RunningSinceUtc, DateTime? EndedAtUtc, decimal Seconds, bool CanResume);
public sealed record FocusPlanDto(Guid Id, DateOnly From, DateOnly UntilExclusive, string TimeZone,
    IReadOnlyList<FocusPlanTask> Items, int Completed, int Total);
public sealed record FocusPlanTask(Guid TaskId, string DisplayTitle, bool Completed);

public sealed class FocusCommandValidator : AbstractValidator<FocusCommand>
{
    public FocusCommandValidator()
    {
        RuleFor(x => x.TimeZone).Must(id => ViewerCalendar.TryResolve(id, out _));
        RuleFor(x => x.Action).Must(IsValid).WithMessage("Invalid focus command or fields.");
    }

    private static bool IsValid(FocusAction a) =>
        a != null && a.CommandId != Guid.Empty && a.ExpectedRevision >= 0 &&
        a.TaskId != Guid.Empty && a.SessionId != Guid.Empty &&
        (a.ExpectedWeekStart == null || a.Action == "plan" && a.ExpectedWeekStart.Value.DayOfWeek == DayOfWeek.Monday) &&
        a.Action switch
        {
            "start" => a.TaskId.HasValue && !a.SessionId.HasValue && a.TaskIds == null,
            "switch" => a.TaskId.HasValue && a.SessionId.HasValue && a.TaskIds == null,
            "pause" or "resume" or "stop" or "delete" => !a.TaskId.HasValue && a.SessionId.HasValue && a.TaskIds == null,
            "plan" => !a.TaskId.HasValue && !a.SessionId.HasValue && a.TaskIds is { Length: > 0 and <= 50 } ids &&
                      !ids.Contains(Guid.Empty) && ids.Distinct().Count() == ids.Length,
            "deletePlan" => !a.TaskId.HasValue && !a.SessionId.HasValue && a.TaskIds == null,
            _ => false
        };
}

public interface IFocusJournalStore
{
    Task<Result<FocusAcknowledgement>> ApplyAsync(Guid owner, FocusAction action, TimeZoneInfo zone, CancellationToken token);
    Task<Result<FocusRead>> ReadAsync(Guid owner, int days, TimeZoneInfo zone, CancellationToken token);
}

/// <summary>Commits the caller's staged Todo changes together with dependent private journal changes.</summary>
public interface IFocusLifecycle
{
    Task SaveHiddenTaskAsync(Guid owner, Guid taskId, CancellationToken token);
    Task SaveDeletedTaskAsync(Guid owner, Guid taskId, CancellationToken token);
    Task SaveDeletedOwnerAsync(Guid owner, CancellationToken token);
}

public sealed class FocusHandler(IFocusJournalStore store, ICurrentUserContext user) :
    IRequestHandler<GetFocusQuery, Result<FocusRead>>,
    IRequestHandler<FocusCommand, Result<FocusAcknowledgement>>
{
    private static readonly Error NoUser = Error.Unauthorized("UNAUTHORIZED", "Sign in to use focus.");
    private static readonly Error Invalid = Error.Validation("FOCUS_INVALID", "Invalid focus request.");

    public Task<Result<FocusRead>> Handle(GetFocusQuery query, CancellationToken cancellationToken)
    {
        if (!user.IsAuthenticated || user.UserId == Guid.Empty)
            return Task.FromResult(Result<FocusRead>.Failure(NoUser));
        if (query.Days is not (1 or 7 or 28) || !ViewerCalendar.TryResolve(query.TimeZone, out var zone))
            return Task.FromResult(Result<FocusRead>.Failure(Invalid));
        return store.ReadAsync(user.UserId, query.Days, zone, cancellationToken);
    }

    public Task<Result<FocusAcknowledgement>> Handle(FocusCommand request, CancellationToken cancellationToken)
    {
        if (!user.IsAuthenticated || user.UserId == Guid.Empty)
            return Task.FromResult(Result<FocusAcknowledgement>.Failure(NoUser));
        if (!ViewerCalendar.TryResolve(request.TimeZone, out var zone))
            return Task.FromResult(Result<FocusAcknowledgement>.Failure(Invalid));
        return store.ApplyAsync(user.UserId, request.Action, zone, cancellationToken);
    }
}
