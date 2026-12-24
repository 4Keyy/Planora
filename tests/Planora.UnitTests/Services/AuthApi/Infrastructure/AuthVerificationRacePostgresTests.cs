using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;
using Moq;
using Planora.Auth.Application.Common.Interfaces;
using Planora.Auth.Application.Common.Options;
using Planora.Auth.Application.Common.Security;
using Planora.Auth.Application.Features.Users.Commands.ResendEmailVerification;
using Planora.Auth.Application.Features.Users.Commands.VerifyEmail;
using Planora.Auth.Application.Features.Users.Handlers.ResendEmailVerification;
using Planora.Auth.Application.Features.Users.Handlers.VerifyEmail;
using Planora.Auth.Domain.Entities;
using Planora.Auth.Domain.ValueObjects;
using Planora.Auth.Infrastructure.Persistence;
using Planora.BuildingBlocks.Application.Messaging;
using Planora.UnitTests.BuildingBlocks.Retention.Postgres;

namespace Planora.UnitTests.Services.AuthApi.Infrastructure;

public sealed class AuthVerificationRacePostgresTests
{
    [PostgresFact]
    public async Task ResendWithAnOlderSnapshotCannotUndoAnotherTabsVerification()
    {
        await using var database = await TemporaryDatabase.CreateAsync();
        await using var stale = Open(database);
        var user = await SeedAsync(stale);
        await using (var other = Open(database))
        {
            var verified = await Verify(other).Handle(new VerifyEmailCommand { Token = "first" }, CancellationToken.None);
            Assert.True(verified.IsSuccess);
        }

        var mail = new Mock<IEmailService>();
        var result = await Resend(stale, user.Id, mail.Object).Handle(new ResendEmailVerificationCommand(), CancellationToken.None);
        await using var check = Open(database);
        var persisted = await check.Users.SingleAsync();
        Assert.True(persisted.IsEmailVerified);
        Assert.NotNull(persisted.EmailVerifiedAt);
        Assert.Null(persisted.EmailVerificationToken);
        mail.VerifyNoOtherCalls();
        Assert.Equal("VERIFICATION_CHANGED", result.Error?.Code);
    }

    [PostgresFact]
    public async Task TwoOverlappingResendsKeepTheFirstCommittedLinkUsableOnce()
    {
        await using var database = await TemporaryDatabase.CreateAsync();
        await using var stale = Open(database);
        var user = await SeedAsync(stale);
        var mail = new Mock<IEmailService>();
        string? link = null;
        mail.Setup(x => x.SendEmailVerificationAsync(user.Email.Value, user.FirstName, It.IsAny<string>(), It.IsAny<CancellationToken>()))
            .Callback<string, string, string, CancellationToken>((_, _, value, _) => link ??= value)
            .Returns(Task.CompletedTask);
        await using (var first = Open(database))
        {
            var sent = await Resend(first, user.Id, mail.Object).Handle(new ResendEmailVerificationCommand(), CancellationToken.None);
            Assert.True(sent.IsSuccess);
        }
        var result = await Resend(stale, user.Id, mail.Object).Handle(new ResendEmailVerificationCommand(), CancellationToken.None);
        Assert.Equal("VERIFICATION_CHANGED", result.Error?.Code);
        mail.Verify(x => x.SendEmailVerificationAsync(user.Email.Value, user.FirstName, It.IsAny<string>(),
            It.IsAny<CancellationToken>()), Times.Once);

        var token = Microsoft.AspNetCore.WebUtilities.QueryHelpers.ParseQuery(new Uri(link!).Query)["token"].ToString();
        await using var check = Open(database);
        Assert.Equal(OpaqueToken.Hash(token), (await check.Users.AsNoTracking().SingleAsync()).EmailVerificationToken);
        var confirm = Verify(check);
        var command = new VerifyEmailCommand { Token = token };
        Assert.True((await confirm.Handle(command, CancellationToken.None)).IsSuccess);
        Assert.Equal("INVALID_TOKEN", (await confirm.Handle(command, CancellationToken.None)).Error?.Code);
    }

    [PostgresFact]
    public async Task EarlierVerificationCannotOverwriteAReplacedAddressOrConsumeItsToken()
    {
        await using var database = await TemporaryDatabase.CreateAsync();
        await using var first = Open(database);
        var original = await SeedAsync(first);
        var nextToken = OpaqueToken.Hash("second");
        await using (var other = Open(database))
        {
            var changed = await new AuthUnitOfWork(other).TryChangeEmailAsync(
                original.Id, original.PasswordHash, Email.Create("next@example.test"), nextToken,
                DateTime.UtcNow.AddHours(1), _ => Task.CompletedTask, CancellationToken.None);
            Assert.NotNull(changed);
        }

        var stale = await new AuthUnitOfWork(first).TryUpdateEmailVerificationAsync(
            original, user => user.VerifyEmail(), CancellationToken.None);

        Assert.Null(stale);
        await using var check = Open(database);
        var current = await check.Users.AsNoTracking().SingleAsync();
        Assert.Equal("next@example.test", current.Email.Value);
        Assert.Equal(nextToken, current.EmailVerificationToken);
        Assert.False(current.IsEmailVerified);
        Assert.True((await Verify(check).Handle(new VerifyEmailCommand { Token = "second" }, CancellationToken.None)).IsSuccess);
    }

    [PostgresFact]
    public async Task ConcurrentChecksCanConsumeTheSameLinkOnlyOnce()
    {
        await using var database = await TemporaryDatabase.CreateAsync();
        await using var first = Open(database);
        var a = await SeedAsync(first);
        await using var second = Open(database);
        var b = await second.Users.SingleAsync();
        var results = await Task.WhenAll(
            new AuthUnitOfWork(first).TryUpdateEmailVerificationAsync(a, user => user.VerifyEmail(), CancellationToken.None),
            new AuthUnitOfWork(second).TryUpdateEmailVerificationAsync(b, user => user.VerifyEmail(), CancellationToken.None));
        Assert.Single(results, user => user is not null);
        await using var check = Open(database);
        var current = await check.Users.SingleAsync();
        Assert.True(current.IsEmailVerified);
        Assert.Null(current.EmailVerificationToken);
    }

    private static async Task<User> SeedAsync(AuthDbContext db)
    {
        await db.Database.EnsureCreatedAsync();
        var user = User.Create(Email.Create("owner@example.test"), "hash", "Test", "Owner");
        user.SetEmailVerificationToken(OpaqueToken.Hash("first"), DateTime.UtcNow.AddHours(1));
        db.Users.Add(user);
        await db.SaveChangesAsync();
        db.ChangeTracker.Clear();
        return await db.Users.SingleAsync();
    }

    private static AuthDbContext Open(TemporaryDatabase db) =>
        new(db.Options<AuthDbContext>(), Mock.Of<IDomainEventDispatcher>());

    private static VerifyEmailCommandHandler Verify(AuthDbContext db) =>
        new(new AuthUnitOfWork(db), NullLogger<VerifyEmailCommandHandler>.Instance);

    private static ResendEmailVerificationCommandHandler Resend(AuthDbContext db, Guid id, IEmailService mail) =>
        new(new AuthUnitOfWork(db), Mock.Of<ICurrentUserService>(x => x.UserId == id), mail,
            Options.Create(new FrontendOptions { BaseUrl = "https://app.example.test/" }),
            NullLogger<ResendEmailVerificationCommandHandler>.Instance);
}
