using System.Globalization;

namespace Planora.Auth.Infrastructure.Services.Common;

public sealed class CurrentUserService : ICurrentUserService
{
    private readonly IHttpContextAccessor _httpContextAccessor;

    public CurrentUserService(IHttpContextAccessor httpContextAccessor)
    {
        _httpContextAccessor = httpContextAccessor;
    }

    public Guid? UserId
    {
        get
        {
            var userIdClaim = _httpContextAccessor.HttpContext?.User?.FindFirstValue(ClaimTypes.NameIdentifier);
            return Guid.TryParse(userIdClaim, out var userId) ? userId : null;
        }
    }

    public SessionReference? CurrentSession
    {
        get
        {
            var principal = _httpContextAccessor.HttpContext?.User;
            if (principal?.Identity?.IsAuthenticated != true ||
                !Guid.TryParseExact(principal.FindFirstValue(SessionReference.IdClaim), "D", out var id) ||
                id == Guid.Empty ||
                !int.TryParse(principal.FindFirstValue(SessionReference.LoginCountClaim),
                    NumberStyles.None, CultureInfo.InvariantCulture, out var loginCount) || loginCount < 1)
                return null;

            return new SessionReference(id, loginCount);
        }
    }

    public string? Email => _httpContextAccessor.HttpContext?.User?.FindFirstValue(ClaimTypes.Email);

    public string? IpAddress => _httpContextAccessor.HttpContext?.Connection?.RemoteIpAddress?.ToString();

    public string? UserAgent => _httpContextAccessor.HttpContext?.Request?.Headers["User-Agent"].ToString();

    public bool IsAuthenticated => _httpContextAccessor.HttpContext?.User?.Identity?.IsAuthenticated ?? false;

    public IEnumerable<string> Roles =>
        _httpContextAccessor.HttpContext?.User?.FindAll(ClaimTypes.Role)?.Select(c => c.Value) ?? Array.Empty<string>();

    public IDictionary<string, string> Claims
    {
        get
        {
            var claims = _httpContextAccessor.HttpContext?.User?.Claims ?? Enumerable.Empty<Claim>();
            return claims.ToDictionary(c => c.Type, c => c.Value);
        }
    }
}