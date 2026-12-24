using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging.Abstractions;
using Moq;
using Planora.Auth.Application.Common.Interfaces;
using Planora.Auth.Application.Features.Users.Commands.Confirm2FA;
using Planora.Auth.Application.Features.Users.Handlers.Confirm2FA;
using Planora.Auth.Domain.Entities;
using Planora.Auth.Domain.ValueObjects;
using Planora.Auth.Infrastructure.Persistence;
using Planora.Auth.Infrastructure.Services.Security;
using Planora.BuildingBlocks.Application.Messaging;
using Planora.UnitTests.BuildingBlocks.Retention.Postgres;

namespace Planora.UnitTests.Services.AuthApi.Infrastructure;

public sealed class AuthTwoFactorEnrollmentPostgresTests
{
    [PostgresFact]
    public async Task FailedCodeInsertLeavesPendingSetupAndOriginalCodesIntact()
    {
        await using var database = await TemporaryDatabase.CreateAsync();
        var id = await SeedAsync(database);
        await using var context = Open(database);
        using var unit = new AuthUnitOfWork(context);
        // Deliberately exceed the column limit after the batch is prepared.
        var handler = CreateHandler(unit, id, () => Task.FromResult(true), _ => new string('x', 501));
        var result = await handler.Handle(new Confirm2FACommand { Code = "123456" }, CancellationToken.None);

        Assert.Equal("CONFIRM_2FA_ERROR", result.Error?.Code);
        await using var check = Open(database);
        Assert.True((await check.Users.SingleAsync()).IsTwoFactorPending);
        Assert.Equal("original", (await check.UserRecoveryCodes.SingleAsync()).CodeHash);
    }

    [PostgresFact]
    public async Task ConcurrentConfirmationsReturnOnlyTheCommittedBatch()
    {
        await using var database = await TemporaryDatabase.CreateAsync();
        var id = await SeedAsync(database);
        await using var left = Open(database);
        await using var right = Open(database);
        using var first = new AuthUnitOfWork(left);
        using var second = new AuthUnitOfWork(right);
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(30));
        var gate = new TaskCompletionSource<bool>(TaskCreationOptions.RunContinuationsAsynchronously);
        var arrivals = 0;
        Task<bool> WaitForBoth()
        {
            if (Interlocked.Increment(ref arrivals) == 2) gate.TrySetResult(true);
            return gate.Task.WaitAsync(timeout.Token);
        }

        var command = new Confirm2FACommand { Code = "123456" };
        var results = await Task.WhenAll(
            CreateHandler(first, id, WaitForBoth).Handle(command, timeout.Token),
            CreateHandler(second, id, WaitForBoth).Handle(command, timeout.Token));

        var codes = Assert.Single(results, x => x.IsSuccess).Value!;
        Assert.Equal("2FA_SETUP_CHANGED", Assert.Single(results, x => x.IsFailure).Error?.Code);
        Assert.Equal(10, codes.Distinct().Count());
        await using var check = Open(database);
        var user = await check.Users.SingleAsync();
        Assert.True(user.IsTwoFactorEnabled && user.TwoFactorEnabled);
        var stored = await check.UserRecoveryCodes.Select(row => row.CodeHash).ToArrayAsync();
        Assert.True(codes.Select(TestHash).Order().SequenceEqual(stored.Order()));
    }

    [PostgresFact]
    public async Task SetupReplacedDuringProofCannotActivateTheNewSecret()
    {
        await using var database = await TemporaryDatabase.CreateAsync();
        var id = await SeedAsync(database);
        await using var context = Open(database);
        using var unit = new AuthUnitOfWork(context);
        var handler = CreateHandler(unit, id, async () =>
        {
            await using var replacement = Open(database);
            (await replacement.Users.SingleAsync()).BeginTwoFactorSetup("replacement");
            await replacement.SaveChangesAsync();
            return true;
        });

        var result = await handler.Handle(new Confirm2FACommand { Code = "123456" }, CancellationToken.None);
        Assert.True(result.IsFailure);
        Assert.Equal("2FA_SETUP_CHANGED", result.Error!.Code);
        await using var check = Open(database);
        var user = await check.Users.SingleAsync();
        Assert.True(user.IsTwoFactorPending && user.TwoFactorSecret == "replacement");
        Assert.Equal("original", (await check.UserRecoveryCodes.SingleAsync()).CodeHash);
    }

    [PostgresFact]
    public async Task HashFailureDoesNotPublishCodesOrActivateTheAccount()
    {
        await using var database = await TemporaryDatabase.CreateAsync();
        var id = await SeedAsync(database);
        await using var context = Open(database);
        using var unit = new AuthUnitOfWork(context);
        var handler = CreateHandler(unit, id, () => Task.FromResult(true),
            _ => throw new InvalidOperationException("fixture failure"));
        var result = await handler.Handle(new Confirm2FACommand { Code = "123456" }, CancellationToken.None);
        Assert.Equal("CONFIRM_2FA_ERROR", result.Error?.Code);
        await using var check = Open(database);
        Assert.True((await check.Users.SingleAsync()).IsTwoFactorPending);
        Assert.Equal("original", (await check.UserRecoveryCodes.SingleAsync()).CodeHash);
    }

    [PostgresFact]
    public async Task LateSetupCannotReplaceAConfirmedEnrollment()
    {
        await using var database = await TemporaryDatabase.CreateAsync();
        var id = await SeedAsync(database);
        await using var stale = Open(database);
        using var staleUnit = new AuthUnitOfWork(stale);
        Assert.True((await stale.Users.SingleAsync()).IsTwoFactorPending);

        await using var context = Open(database);
        using var unit = new AuthUnitOfWork(context);
        var handler = CreateHandler(unit, id, () => Task.FromResult(true));
        var result = await handler.Handle(new Confirm2FACommand { Code = "123456" }, CancellationToken.None);
        Assert.True(result.IsSuccess);
        Assert.Null(await staleUnit.TryBeginTwoFactorSetupAsync(id, "replacement"));
        await using var check = Open(database);
        var user = await check.Users.SingleAsync();
        Assert.True(user.IsTwoFactorEnabled && user.TwoFactorEnabled && user.TwoFactorSecret == "pending");
        Assert.Equal(10, await check.UserRecoveryCodes.CountAsync());
    }

    [PostgresFact]
    public async Task StartingSetupKeepsLoginSingleFactorUntilConfirmation()
    {
        await using var database = await TemporaryDatabase.CreateAsync();
        await using var setup = Open(database);
        await AuthDatabaseStartup.EnsureReadyAsync(setup, NullLogger.Instance);
        var user = User.Create(Email.Create("setup@example.test"), "fixture", "Test", "User");
        setup.Users.Add(user);
        await setup.SaveChangesAsync();

        using var unit = new AuthUnitOfWork(setup);
        var pending = await unit.TryBeginTwoFactorSetupAsync(user.Id, "first");
        Assert.True(pending?.IsTwoFactorPending);
        var replacement = await unit.TryBeginTwoFactorSetupAsync(user.Id, "pending");
        Assert.True(replacement?.IsTwoFactorPending);
        await using (var before = Open(database))
        {
            var stored = await before.Users.SingleAsync();
            Assert.True(stored.IsTwoFactorPending && stored.TwoFactorSecret == "pending");
            Assert.Empty(await before.UserRecoveryCodes.ToListAsync());
        }

        var handler = CreateHandler(unit, user.Id, () => Task.FromResult(true));
        var result = await handler.Handle(new Confirm2FACommand { Code = "123456" }, CancellationToken.None);
        Assert.True(result.IsSuccess);
        await using var after = Open(database);
        Assert.True((await after.Users.SingleAsync()).IsTwoFactorEnabled);
        Assert.Equal(10, await after.UserRecoveryCodes.CountAsync());
    }

    private static AuthDbContext Open(TemporaryDatabase database) =>
        new(database.Options<AuthDbContext>(), Mock.Of<IDomainEventDispatcher>());

    private static async Task<Guid> SeedAsync(TemporaryDatabase database)
    {
        await using var context = Open(database);
        await AuthDatabaseStartup.EnsureReadyAsync(context, NullLogger.Instance);
        var user = User.Create(Email.Create("enrollment@example.test"), "fixture", "Test", "User");
        user.BeginTwoFactorSetup("pending");
        context.Users.Add(user);
        context.UserRecoveryCodes.Add(new UserRecoveryCode(user.Id, "original"));
        await context.SaveChangesAsync();
        return user.Id;
    }

    private static string TestHash(string value) => "fixture-" + value;

    private static Confirm2FACommandHandler CreateHandler(
        AuthUnitOfWork unit, Guid id, Func<Task<bool>> verify, Func<string, string>? hash = null)
    {
        var proof = new Mock<ITwoFactorService>();
        proof.Setup(x => x.VerifyCodeAsync("pending", "123456", id, It.IsAny<CancellationToken>())).Returns(verify);
        var hasher = new Mock<IPasswordHasher>();
        hasher.Setup(x => x.HashPassword(It.IsAny<string>())).Returns(hash ?? TestHash);
        var codes = new RecoveryCodeService(unit, hasher.Object, NullLogger<RecoveryCodeService>.Instance);
        return new Confirm2FACommandHandler(unit, proof.Object, Mock.Of<ICurrentUserService>(x => x.UserId == id),
            codes, NullLogger<Confirm2FACommandHandler>.Instance);
    }
}
