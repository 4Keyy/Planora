using System.IdentityModel.Tokens.Jwt;
using System.Security.Claims;
using System.Text;
using Microsoft.AspNetCore.Http;
using Planora.Auth.Application.Common.Interfaces;
using Planora.Auth.Infrastructure.Services.Common;
using Planora.Auth.Domain.Entities;
using Planora.Auth.Domain.ValueObjects;
using Planora.Auth.Infrastructure.Security;
using Planora.Auth.Infrastructure.Services.Authentication;
using Microsoft.Extensions.Options;
using Moq;
using Microsoft.IdentityModel.Tokens;

namespace Planora.UnitTests.Services.AuthApi.Infrastructure.Authentication;

public class TokenServiceTests
{
    [Fact]
    public async Task GenerateAccessToken_ShouldContainExpectedIdentityClaims_AndValidateBackToUserId()
    {
        var service = CreateService();
        var user = User.Create(Email.Create("user@example.com"), "hash", "Ada", "Lovelace");
        user.VerifyEmail();
        AddRole(user, "Admin");

        var token = service.GenerateAccessToken(user);

        var principal = await service.GetPrincipalFromTokenAsync(token);
        Assert.NotNull(principal);
        Assert.Equal(user.Id.ToString(), principal!.FindFirstValue(JwtRegisteredClaimNames.Sub));
        Assert.Equal("user@example.com", principal.FindFirstValue(JwtRegisteredClaimNames.Email));
        Assert.Equal("Ada", principal.FindFirstValue("firstName"));
        Assert.Equal("Lovelace", principal.FindFirstValue("lastName"));
        Assert.Equal("true", principal.FindFirstValue("email_verified"));
        Assert.Null(principal.FindFirstValue("emailVerified"));
        Assert.Contains(principal.Claims, claim => claim.Type == ClaimTypes.Role && claim.Value == "Admin");
        var validated = await service.ValidateAccessTokenAsync(token);
        Assert.NotNull(validated);
        Assert.Equal(user.Id, validated.UserId);
        Assert.Equal(new JwtSecurityTokenHandler().ReadJwtToken(token).ValidTo, validated.ExpiresAt);
    }

    [Fact]
    public async Task DeviceLabelUsesOnlyTheSignedRowAndLoginCountEvenWithMultipleRoles()
    {
        var service = CreateService();
        var user = User.Create(Email.Create("device@example.com"), "hash", "Ada", "Lovelace");
        AddRole(user, "Member");
        AddRole(user, "Admin");
        var row = user.AddRefreshToken("initial", "127.0.0.1", DateTime.UtcNow.AddDays(1));
        row.UpdateForReLogin("replacement-token", DateTime.UtcNow.AddDays(2), false, "127.0.0.1");
        var token = service.GenerateAccessToken(user, SessionReference.From(row));
        var principal = await service.GetPrincipalFromTokenAsync(token);
        Assert.NotNull(principal);
        Assert.DoesNotContain(principal.Claims, c => c.Value == row.Token || c.Value == "replacement-token");
        var context = new DefaultHttpContext { User = principal };
        var current = new CurrentUserService(Mock.Of<IHttpContextAccessor>(a => a.HttpContext == context));
        Assert.Equal(new SessionReference(row.Id, 2), current.CurrentSession);
        Assert.Equal(2, current.Roles.Count());

        context.User = (await service.GetPrincipalFromTokenAsync(service.GenerateAccessToken(user)))!;
        Assert.Null(current.CurrentSession);
    }

    [Theory]
    [InlineData("bad-id", "1")]
    [InlineData("00000000-0000-0000-0000-000000000000", "1")]
    [InlineData("902b3c23-1fb7-43ce-ad33-02a054211e99", "0")]
    [InlineData("902b3c23-1fb7-43ce-ad33-02a054211e99", "-2")]
    [InlineData("902b3c23-1fb7-43ce-ad33-02a054211e99", "broken")]
    public void InvalidDisplayMetadataDoesNotIdentifyADevice(string id, string generation)
    {
        var context = new DefaultHttpContext
        {
            User = new ClaimsPrincipal(new ClaimsIdentity(new[]
            {
                new Claim(SessionReference.IdClaim, id),
                new Claim(SessionReference.LoginCountClaim, generation)
            }, "test"))
        };
        var current = new CurrentUserService(Mock.Of<IHttpContextAccessor>(a => a.HttpContext == context));
        Assert.Null(current.CurrentSession);
    }

    [Fact]
    public async Task ValidateAccessToken_ShouldRejectInvalidExpiredAndWrongIssuerTokens()
    {
        var validSettings = CreateSettings();
        var service = new TokenService(Options.Create(validSettings));

        Assert.Null(await service.ValidateAccessTokenAsync("not-a-jwt"));
        Assert.Null(await service.GetPrincipalFromTokenAsync("not-a-jwt"));

        var expiredSettings = CreateSettings();
        expiredSettings.AccessTokenExpirationMinutes = -1;
        var expiredToken = new TokenService(Options.Create(expiredSettings))
            .GenerateAccessToken(User.Create(Email.Create("expired@example.com"), "hash", "Expired", "User"));
        Assert.Null(await service.ValidateAccessTokenAsync(expiredToken));

        var wrongIssuerSettings = CreateSettings();
        wrongIssuerSettings.Issuer = "https://issuer.other.example";
        var wrongIssuerToken = new TokenService(Options.Create(wrongIssuerSettings))
            .GenerateAccessToken(User.Create(Email.Create("issuer@example.com"), "hash", "Issuer", "User"));
        Assert.Null(await service.ValidateAccessTokenAsync(wrongIssuerToken));

        var tokenWithoutUserId = CreateSignedTokenWithoutUserId(validSettings);
        Assert.Null(await service.ValidateAccessTokenAsync(tokenWithoutUserId));
    }

    [Fact]
    public void GenerateRefreshToken_ShouldBeHighEntropyBase64_AndDifferentEachTime()
    {
        var service = CreateService();

        var first = service.GenerateRefreshToken();
        var second = service.GenerateRefreshToken();

        Assert.NotEqual(first, second);
        Assert.Equal(64, Convert.FromBase64String(first).Length);
        Assert.Equal(64, Convert.FromBase64String(second).Length);
    }

    [Fact]
    public void TokenLifetimes_ShouldReflectJwtSettings()
    {
        var settings = CreateSettings();
        settings.AccessTokenExpirationMinutes = 42;
        settings.RefreshTokenExpirationDays = 21;
        var service = new TokenService(Options.Create(settings));

        Assert.Equal(TimeSpan.FromMinutes(42), service.GetAccessTokenLifetime());
        Assert.Equal(TimeSpan.FromDays(21), service.GetRefreshTokenLifetime());
    }

    private static TokenService CreateService()
        => new(Options.Create(CreateSettings()));

    private static JwtSettings CreateSettings()
        => new()
        {
            Secret = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
            Issuer = "https://auth.example.com",
            Audience = "planora-tests",
            AccessTokenExpirationMinutes = 15,
            RefreshTokenExpirationDays = 7
        };

    private static string CreateSignedTokenWithoutUserId(JwtSettings settings)
    {
        var key = new SymmetricSecurityKey(Encoding.UTF8.GetBytes(settings.Secret));
        var descriptor = new SecurityTokenDescriptor
        {
            Subject = new ClaimsIdentity(new[]
            {
                new Claim(JwtRegisteredClaimNames.Email, "missing-id@example.com")
            }),
            Expires = DateTime.UtcNow.AddMinutes(5),
            Issuer = settings.Issuer,
            Audience = settings.Audience,
            SigningCredentials = new SigningCredentials(key, SecurityAlgorithms.HmacSha256)
        };
        var handler = new JwtSecurityTokenHandler();
        return handler.WriteToken(handler.CreateToken(descriptor));
    }

    private static void AddRole(User user, string roleName)
    {
        var role = Role.Create(roleName);
        var userRole = UserRole.Create(user.Id, role.Id);
        typeof(UserRole)
            .GetProperty(nameof(UserRole.Role))!
            .SetValue(userRole, role);

        var field = typeof(User).GetField("_userRoles", System.Reflection.BindingFlags.Instance | System.Reflection.BindingFlags.NonPublic);
        var roles = Assert.IsType<List<UserRole>>(field!.GetValue(user));
        roles.Add(userRole);
    }
}
