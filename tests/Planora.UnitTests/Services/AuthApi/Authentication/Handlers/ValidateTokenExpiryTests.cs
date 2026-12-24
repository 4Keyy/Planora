using System.Globalization;
using System.Security.Cryptography;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;
using Moq;
using Planora.Auth.Application.Common.Interfaces;
using Planora.Auth.Application.Features.Authentication.Handlers.ValidateToken;
using Planora.Auth.Application.Features.Authentication.Queries.ValidateToken;
using Planora.Auth.Domain.Entities;
using Planora.Auth.Domain.Repositories;
using Planora.Auth.Domain.ValueObjects;
using Planora.Auth.Infrastructure.Security;
using Planora.Auth.Infrastructure.Services.Authentication;

namespace Planora.UnitTests.Services.AuthApi.Authentication.Handlers;

public sealed class ValidateTokenExpiryTests
{
    [Fact]
    public async Task RepeatedValidation_ReturnsOriginalExpiryEvenWhenConfiguredLifetimeChanges()
    {
        var user = User.Create(Email.Create("expiry@example.test"), "test-hash", "Test", "User");
        var users = new Mock<IUserRepository>();
        users.Setup(x => x.GetByIdAsync(user.Id, CancellationToken.None)).ReturnsAsync(user);
        var key = Convert.ToBase64String(RandomNumberGenerator.GetBytes(64));
        var token = CreateService(key, 5).GenerateAccessToken(user);
        var validator = CreateService(key, 30);
        var principal = await validator.GetPrincipalFromTokenAsync(token);
        Assert.NotNull(principal);
        var exp = Assert.Single(principal.FindAll("exp"));
        var expected = DateTimeOffset.FromUnixTimeSeconds(long.Parse(exp.Value, CultureInfo.InvariantCulture)).UtcDateTime;
        var handler = new ValidateTokenQueryHandler(validator, users.Object, NullLogger<ValidateTokenQueryHandler>.Instance);
        var query = new ValidateTokenQuery { Token = token };

        var first = await handler.Handle(query, CancellationToken.None);
        var second = await handler.Handle(query, CancellationToken.None);

        foreach (var result in new[] { first, second })
        {
            Assert.True(result.IsSuccess);
            Assert.True(result.Value!.IsValid);
            Assert.Equal(user.Id, result.Value.UserId);
            Assert.Equal(user.Email.Value, result.Value.Email);
            Assert.Equal(expected, result.Value.ExpiresAt);
            Assert.Equal(DateTimeKind.Utc, result.Value.ExpiresAt!.Value.Kind);
        }
    }

    [Fact]
    public async Task RejectedToken_WithReadableExpiry_ReturnsNoExpiryAndSkipsUserLookup()
    {
        var user = User.Create(Email.Create("expiry@example.test"), "test-hash", "Test", "User");
        var token = CreateService(Convert.ToBase64String(RandomNumberGenerator.GetBytes(64)), 5)
            .GenerateAccessToken(user);
        var validator = new Mock<ITokenService>();
        validator.Setup(x => x.ValidateAccessTokenAsync(token)).ReturnsAsync((ValidatedAccessToken?)null);
        var users = new Mock<IUserRepository>();
        var handler = new ValidateTokenQueryHandler(validator.Object, users.Object, NullLogger<ValidateTokenQueryHandler>.Instance);

        var result = await handler.Handle(new ValidateTokenQuery { Token = token }, CancellationToken.None);

        Assert.True(result.IsSuccess);
        Assert.False(result.Value!.IsValid);
        Assert.Null(result.Value.ExpiresAt);
        validator.Verify(x => x.ValidateAccessTokenAsync(token), Times.Once);
        validator.VerifyNoOtherCalls();
        users.VerifyNoOtherCalls();
    }

    [Fact]
    public async Task ValidationError_PreservesFailureContract()
    {
        var validator = new Mock<ITokenService>();
        validator.Setup(x => x.ValidateAccessTokenAsync(It.IsAny<string>())).ThrowsAsync(new InvalidOperationException());
        var users = new Mock<IUserRepository>();
        var handler = new ValidateTokenQueryHandler(validator.Object, users.Object, NullLogger<ValidateTokenQueryHandler>.Instance);

        var result = await handler.Handle(new ValidateTokenQuery { Token = "test" }, CancellationToken.None);

        Assert.True(result.IsFailure);
        Assert.Equal("TOKEN_VALIDATION_ERROR", result.Error!.Code);
        users.VerifyNoOtherCalls();
    }

    private static TokenService CreateService(string key, int minutes) => new(Options.Create(new JwtSettings
    {
        Secret = key,
        Issuer = "expiry-tests",
        Audience = "expiry-tests",
        AccessTokenExpirationMinutes = minutes
    }));
}
