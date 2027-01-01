using AutoMapper;
using Planora.Auth.Application.Common.DTOs;
using Planora.Auth.Application.Common.Interfaces;
using Planora.Auth.Application.Features.Authentication.Commands.Logout;
using Planora.Auth.Application.Features.Authentication.Handlers.Logout;
using Planora.Auth.Application.Features.Users.Commands.ClearLoginHistory;
using Planora.Auth.Application.Features.Users.Commands.RevokeSession;
using Planora.Auth.Application.Features.Users.Handlers.ClearLoginHistory;
using Planora.Auth.Application.Features.Users.Handlers.GetLoginHistory;
using Planora.Auth.Application.Features.Users.Handlers.RevokeSession;
using Planora.Auth.Application.Features.Users.Queries.GetLoginHistory;
using Planora.Auth.Application.Features.Users.Validators.ClearLoginHistory;
using Planora.Auth.Domain.Entities;
using Planora.Auth.Domain.Repositories;
using Microsoft.Extensions.Logging;
using Moq;
using RefreshTokenEntity = Planora.Auth.Domain.Entities.RefreshToken;

namespace Planora.UnitTests.Services.AuthApi.Authentication.Handlers;

public class AuthSessionHandlerTests
{
    [Fact]
    public async Task ClearHistory_RequiresAnEventAndUsesOnlyTheCurrentAccount()
    {
        var validator = new ClearLoginHistoryCommandValidator();
        Assert.False(validator.Validate(new ClearLoginHistoryCommand()).IsValid);
        var command = new ClearLoginHistoryCommand { ThroughEventId = Guid.NewGuid() };
        Assert.True(validator.Validate(command).IsValid);
        var fixture = new SessionFixture(null);
        var handler = new ClearLoginHistoryCommandHandler(fixture.LoginHistory.Object, fixture.CurrentUser.Object);
        var denied = await handler.Handle(command, CancellationToken.None);
        Assert.Equal("NOT_AUTHENTICATED", denied.Error?.Code);
        fixture.LoginHistory.VerifyNoOtherCalls();

        var owner = Guid.NewGuid();
        fixture.CurrentUser.SetupGet(user => user.UserId).Returns(owner);
        using var source = new CancellationTokenSource();
        fixture.LoginHistory.SetupSequence(history => history.TryClearProfileThroughAsync(
            owner, command.ThroughEventId, source.Token))
            .ReturnsAsync(false).ReturnsAsync(true).ThrowsAsync(new OperationCanceledException(source.Token));
        Assert.Equal("LOGIN_EVENT_NOT_FOUND", (await handler.Handle(command, source.Token)).Error?.Code);
        Assert.True((await handler.Handle(command, source.Token)).IsSuccess);
        source.Cancel();
        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => handler.Handle(command, source.Token));
    }

    [Fact]
    public async Task LogoutPropagatesCancellationDuringTokenLookup()
    {
        using var source = new CancellationTokenSource();
        var fixture = new SessionFixture(Guid.NewGuid());
        fixture.RefreshTokens.Setup(x => x.GetByTokenAsync("cancel", source.Token))
            .Callback(() => source.Cancel())
            .ThrowsAsync(new OperationCanceledException(source.Token));
        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => fixture.CreateLogoutHandler()
            .Handle(new LogoutCommand { RefreshToken = "cancel" }, source.Token));
    }

    [Fact]
    public async Task GetLoginHistory_PropagatesRequestCancellation()
    {
        var userId = Guid.NewGuid();
        var fixture = new SessionFixture(userId);
        using var cancellation = new CancellationTokenSource();
        fixture.LoginHistory.Setup(x => x.GetPagedByUserIdAsync(userId, 1, 10, cancellation.Token))
            .Callback(() => cancellation.Cancel())
            .ThrowsAsync(new OperationCanceledException(cancellation.Token));

        var error = await Assert.ThrowsAnyAsync<OperationCanceledException>(() =>
            fixture.CreateGetLoginHistoryHandler().Handle(new GetLoginHistoryQuery(), cancellation.Token));

        Assert.Equal(cancellation.Token, error.CancellationToken);
    }

    [Fact]
    [Trait("TestType", "Functional")]
    [Trait("TestType", "Security")]
    [Trait("TestType", "Regression")]
    public async Task Logout_ShouldRevokeActiveRefreshTokenAndPersist()
    {
        var userId = Guid.NewGuid();
        var token = CreateRefreshToken(userId, "refresh-token");
        var fixture = new SessionFixture(userId);
        fixture.RefreshTokens
            .Setup(x => x.GetByTokenAsync("refresh-token", It.IsAny<CancellationToken>()))
            .ReturnsAsync(token);
        fixture.RefreshTokens.Setup(x => x.TryRevokeAsync(token, "127.0.0.1", "Logged out", It.IsAny<CancellationToken>()))
            .ReturnsAsync(true);

        var result = await fixture.CreateLogoutHandler().Handle(
            new LogoutCommand { RefreshToken = "refresh-token" },
            CancellationToken.None);

        Assert.True(result.IsSuccess);
        fixture.RefreshTokens.Verify(x => x.TryRevokeAsync(
            token, "127.0.0.1", "Logged out", It.IsAny<CancellationToken>()), Times.Once);
    }

    [Fact]
    [Trait("TestType", "Functional")]
    [Trait("TestType", "Regression")]
    public async Task Logout_ShouldBeIdempotentForMissingOrInvalidToken()
    {
        var fixture = new SessionFixture(Guid.NewGuid());

        var withoutToken = await fixture.CreateLogoutHandler().Handle(new LogoutCommand(), CancellationToken.None);
        Assert.True(withoutToken.IsSuccess);

        fixture.RefreshTokens
            .Setup(x => x.GetByTokenAsync("missing", It.IsAny<CancellationToken>()))
            .ReturnsAsync((RefreshTokenEntity?)null);

        var invalidToken = await fixture.CreateLogoutHandler().Handle(
            new LogoutCommand { RefreshToken = "missing" },
            CancellationToken.None);

        Assert.True(invalidToken.IsSuccess);
        fixture.UnitOfWork.Verify(x => x.SaveChangesAsync(It.IsAny<CancellationToken>()), Times.Never);
    }

    [Fact]
    [Trait("TestType", "Resilience")]
    [Trait("TestType", "Regression")]
    public async Task Logout_ShouldReturnFailureWhenRepositoryThrows()
    {
        var fixture = new SessionFixture(Guid.NewGuid());
        fixture.RefreshTokens
            .Setup(x => x.GetByTokenAsync("boom", It.IsAny<CancellationToken>()))
            .ThrowsAsync(new InvalidOperationException("store unavailable"));

        var result = await fixture.CreateLogoutHandler().Handle(
            new LogoutCommand { RefreshToken = "boom" },
            CancellationToken.None);

        Assert.True(result.IsFailure);
        Assert.Equal("LOGOUT_ERROR", result.Error!.Code);
    }

    [Fact]
    [Trait("TestType", "Security")]
    [Trait("TestType", "Functional")]
    public async Task RevokeSession_ShouldRejectUnauthenticatedMissingForeignAndInactiveTokens()
    {
        var tokenId = Guid.NewGuid();
        var unauthenticated = new SessionFixture(null);
        var unauthenticatedResult = await unauthenticated.CreateRevokeSessionHandler().Handle(
            new RevokeSessionCommand { TokenId = tokenId },
            CancellationToken.None);
        Assert.Equal("NOT_AUTHENTICATED", unauthenticatedResult.Error!.Code);

        var userId = Guid.NewGuid();
        var fixture = new SessionFixture(userId);
        fixture.RefreshTokens
            .Setup(x => x.GetByIdAsync(tokenId, It.IsAny<CancellationToken>()))
            .ReturnsAsync((RefreshTokenEntity?)null);
        var missing = await fixture.CreateRevokeSessionHandler().Handle(
            new RevokeSessionCommand { TokenId = tokenId },
            CancellationToken.None);
        Assert.Equal("TOKEN_NOT_FOUND", missing.Error!.Code);

        var foreign = CreateRefreshToken(Guid.NewGuid(), "foreign-token");
        fixture.RefreshTokens
            .Setup(x => x.GetByIdAsync(foreign.Id, It.IsAny<CancellationToken>()))
            .ReturnsAsync(foreign);
        var denied = await fixture.CreateRevokeSessionHandler().Handle(
            new RevokeSessionCommand { TokenId = foreign.Id },
            CancellationToken.None);
        Assert.Equal("ACCESS_DENIED", denied.Error!.Code);

        var inactive = CreateRefreshToken(userId, "inactive-token");
        inactive.Revoke("127.0.0.1", "already revoked");
        fixture.RefreshTokens
            .Setup(x => x.GetByIdAsync(inactive.Id, It.IsAny<CancellationToken>()))
            .ReturnsAsync(inactive);
        var inactiveResult = await fixture.CreateRevokeSessionHandler().Handle(
            new RevokeSessionCommand { TokenId = inactive.Id },
            CancellationToken.None);
        Assert.Equal("SESSION_INACTIVE", inactiveResult.Error!.Code);
    }

    [Fact]
    [Trait("TestType", "Security")]
    [Trait("TestType", "Regression")]
    public async Task RevokeSession_ShouldRevokeOwnActiveToken()
    {
        var userId = Guid.NewGuid();
        var token = CreateRefreshToken(userId, "own-token");
        var fixture = new SessionFixture(userId);
        fixture.RefreshTokens
            .Setup(x => x.GetByIdAsync(token.Id, It.IsAny<CancellationToken>()))
            .ReturnsAsync(token);
        fixture.RefreshTokens.Setup(x => x.TryRevokeAsync(token, "127.0.0.1", "Revoked by user", It.IsAny<CancellationToken>()))
            .ReturnsAsync(true);

        var result = await fixture.CreateRevokeSessionHandler().Handle(
            new RevokeSessionCommand { TokenId = token.Id },
            CancellationToken.None);

        Assert.True(result.IsSuccess);
        fixture.RefreshTokens.Verify(x => x.TryRevokeAsync(
            token, "127.0.0.1", "Revoked by user", It.IsAny<CancellationToken>()), Times.Once);
    }

    [Fact]
    [Trait("TestType", "Functional")]
    [Trait("TestType", "Regression")]
    public async Task GetLoginHistory_ShouldPageCurrentUsersHistory()
    {
        var userId = Guid.NewGuid();
        var history = new[]
        {
            new LoginHistory(userId, "10.0.0.1", "Chrome", true),
            new LoginHistory(userId, "10.0.0.2", "Firefox", false, "bad password"),
            new LoginHistory(userId, "10.0.0.3", "Edge", true)
        };
        var fixture = new SessionFixture(userId);
        // Pagination now happens in SQL: the repo returns just the requested page plus the true total.
        fixture.LoginHistory
            .Setup(x => x.GetPagedByUserIdAsync(userId, 2, 1, It.IsAny<CancellationToken>()))
            .ReturnsAsync((new List<LoginHistory> { history[1] }, 3));

        var result = await fixture.CreateGetLoginHistoryHandler().Handle(
            new GetLoginHistoryQuery { PageNumber = 2, PageSize = 1 },
            CancellationToken.None);

        Assert.True(result.IsSuccess);
        Assert.Equal(3, result.Value!.TotalCount);
        Assert.Single(result.Value.Items);
        Assert.Equal("10.0.0.2", result.Value.Items.Single().IpAddress);
    }

    [Fact]
    [Trait("TestType", "Security")]
    [Trait("TestType", "Resilience")]
    public async Task GetLoginHistory_ShouldReturnFailuresForUnauthenticatedOrRepositoryException()
    {
        var unauthenticated = new SessionFixture(null);
        var notAuthenticated = await unauthenticated.CreateGetLoginHistoryHandler().Handle(
            new GetLoginHistoryQuery(),
            CancellationToken.None);
        Assert.Equal("NOT_AUTHENTICATED", notAuthenticated.Error!.Code);

        var userId = Guid.NewGuid();
        var fixture = new SessionFixture(userId);
        fixture.LoginHistory
            .Setup(x => x.GetPagedByUserIdAsync(userId, It.IsAny<int>(), It.IsAny<int>(), It.IsAny<CancellationToken>()))
            .ThrowsAsync(new InvalidOperationException("history store unavailable"));

        var failure = await fixture.CreateGetLoginHistoryHandler().Handle(
            new GetLoginHistoryQuery(),
            CancellationToken.None);

        Assert.True(failure.IsFailure);
        Assert.Equal("GET_HISTORY_ERROR", failure.Error!.Code);
    }

    private static RefreshTokenEntity CreateRefreshToken(Guid userId, string token)
    {
        return new RefreshTokenEntity(userId, token, "127.0.0.1", DateTime.UtcNow.AddDays(7));
    }

    private sealed class SessionFixture
    {
        public SessionFixture(Guid? userId)
        {
            UnitOfWork.SetupGet(x => x.RefreshTokens).Returns(RefreshTokens.Object);
            UnitOfWork.SetupGet(x => x.LoginHistory).Returns(LoginHistory.Object);
            UnitOfWork.Setup(x => x.SaveChangesAsync(It.IsAny<CancellationToken>())).ReturnsAsync(1);

            CurrentUser.SetupGet(x => x.UserId).Returns(userId);
            CurrentUser.SetupGet(x => x.IpAddress).Returns("127.0.0.1");

            Mapper
                .Setup(x => x.Map<List<LoginHistoryPagedDto>>(It.IsAny<List<LoginHistory>>()))
                .Returns((List<LoginHistory> source) => source.Select(item => new LoginHistoryPagedDto
                {
                    Id = item.Id,
                    IpAddress = item.IpAddress,
                    UserAgent = item.UserAgent,
                    IsSuccessful = item.IsSuccessful,
                    FailureReason = item.FailureReason,
                    LoginAt = item.LoginAt
                }).ToList());
        }

        public Mock<IAuthUnitOfWork> UnitOfWork { get; } = new();
        public Mock<IRefreshTokenRepository> RefreshTokens { get; } = new();
        public Mock<ILoginHistoryRepository> LoginHistory { get; } = new();
        public Mock<ICurrentUserService> CurrentUser { get; } = new();
        public Mock<IMapper> Mapper { get; } = new();

        public LogoutCommandHandler CreateLogoutHandler()
        {
            return new LogoutCommandHandler(
                UnitOfWork.Object,
                CurrentUser.Object,
                Mock.Of<ILogger<LogoutCommandHandler>>());
        }

        public RevokeSessionCommandHandler CreateRevokeSessionHandler()
        {
            return new RevokeSessionCommandHandler(
                UnitOfWork.Object,
                CurrentUser.Object,
                Mock.Of<ILogger<RevokeSessionCommandHandler>>());
        }

        public GetLoginHistoryQueryHandler CreateGetLoginHistoryHandler()
        {
            return new GetLoginHistoryQueryHandler(
                LoginHistory.Object,
                CurrentUser.Object,
                Mapper.Object,
                Mock.Of<ILogger<GetLoginHistoryQueryHandler>>());
        }
    }
}
