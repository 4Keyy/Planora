namespace Planora.Auth.Application.Common.Interfaces
{
    // Identifies the login shown in the device list. This is not an authorization credential.
    public readonly record struct SessionReference(Guid Id, int LoginCount)
    {
        public const string IdClaim = "refresh_row_id";
        public const string LoginCountClaim = "refresh_generation";

        public static SessionReference From(RefreshToken row) => new(row.Id, row.LoginCount);
    }

    public interface ICurrentUserService
    {
        Guid? UserId { get; }

        SessionReference? CurrentSession { get; }

        string? Email { get; }

        string? IpAddress { get; }

        string? UserAgent { get; }

        bool IsAuthenticated { get; }

        IEnumerable<string> Roles { get; }

        IDictionary<string, string> Claims { get; }
    }
}
