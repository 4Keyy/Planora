using Planora.Auth.Domain.Enums;
using Planora.BuildingBlocks.Application.Pagination;

namespace Planora.Auth.Application.Features.Users.Queries.GetUsers
{
    public sealed record GetUsersQuery : PaginationQuery, IQuery<Result<PagedResult<UserListDto>>>
    {
        public string? Status { get; init; }
        public DateTime? CreatedFrom { get; init; }

        public DateTime? CreatedTo { get; init; }

        internal const string InvalidStatusMessage = "Unknown user status";

        internal bool TryGetStatus(out UserStatus? status)
        {
            status = null;
            if (string.IsNullOrWhiteSpace(Status))
                return true;

            if (Status.Contains(',') || !Enum.TryParse<UserStatus>(Status, ignoreCase: true, out var parsed)
                || !Enum.IsDefined(parsed))
                return false;

            status = parsed;
            return true;
        }

        internal DateTime? CreatedFromUtc => AsUtc(CreatedFrom);
        internal bool HasCalendarEnd => CreatedTo is { Kind: DateTimeKind.Unspecified, TimeOfDay.Ticks: 0 };
        internal DateTime? CreatedToUtc => HasCalendarEnd
            ? AsUtc(CreatedTo)?.AddTicks(TimeSpan.TicksPerDay - 1)
            : AsUtc(CreatedTo);

        private static DateTime? AsUtc(DateTime? value)
        {
            if (value is not { } date)
                return null;

            return date.Kind == DateTimeKind.Local
                ? date.ToUniversalTime()
                : DateTime.SpecifyKind(date, DateTimeKind.Utc);
        }
    }
}
