namespace Planora.Auth.Application.Common.Interfaces;

public sealed record ValidatedAccessToken(Guid UserId, DateTime ExpiresAt);

public interface ITokenService
{
    string GenerateAccessToken(User user);
    string GenerateRefreshToken();
    Task<ValidatedAccessToken?> ValidateAccessTokenAsync(string token);
    Task<ClaimsPrincipal?> GetPrincipalFromTokenAsync(string token);
    TimeSpan GetAccessTokenLifetime();
    TimeSpan GetRefreshTokenLifetime();
}