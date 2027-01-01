using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;
using Microsoft.Extensions.Logging.Abstractions;
using Moq;
using Planora.Auth.Application.Features.Users.Queries.GetLoginHistory;
using Planora.Auth.Domain.Entities;
using Planora.Auth.Domain.ValueObjects;
using Planora.Auth.Infrastructure.Persistence;
using Planora.Auth.Infrastructure.Persistence.Repositories;
using Planora.BuildingBlocks.Application.Messaging;
using Planora.UnitTests.BuildingBlocks.Retention.Postgres;

namespace Planora.UnitTests.Services.AuthApi.Infrastructure;

public sealed class LoginHistoryPaginationTests
{
    [Fact]
    public async Task ProfileCursor_UsesPageOrderWithoutHidingSecurityRecords()
    {
        var options = new DbContextOptionsBuilder<AuthDbContext>()
            .UseInMemoryDatabase($"history-cursor-{Guid.NewGuid():N}").Options;
        await using var db = new AuthDbContext(options, Mock.Of<IDomainEventDispatcher>());
        var owner = User.Create(Email.Create("owner@example.test"), "fixture", "Test", "Owner");
        var other = User.Create(Email.Create("other@example.test"), "fixture", "Test", "Other");
        var stamp = DateTime.UtcNow.AddMinutes(-2);
        var tied = Enumerable.Range(0, 3).Select(_ => new LoginHistory(owner.Id, "192.0.2.1", "Tie", false))
            .OrderBy(item => item.Id).ToArray();
        foreach (var item in tied)
            RetentionTestKit.Set(item, nameof(LoginHistory.LoginAt), stamp);
        var newer = new LoginHistory(owner.Id, "192.0.2.1", "New", true);
        var older = new LoginHistory(owner.Id, "192.0.2.1", "Old", false);
        var foreign = new LoginHistory(other.Id, "192.0.2.2", "Other", true);
        RetentionTestKit.Set(older, nameof(LoginHistory.LoginAt), stamp.AddMinutes(-1));
        RetentionTestKit.Set(owner, nameof(User.LoginHistoryClearedThrough), stamp);
        RetentionTestKit.Set(owner, nameof(User.LoginHistoryClearedThroughId), tied[1].Id);
        db.Users.AddRange(owner, other);
        db.LoginHistory.AddRange(tied);
        db.LoginHistory.AddRange(newer, older, foreign);
        await db.SaveChangesAsync();
        db.ChangeTracker.Clear();

        var repository = new LoginHistoryRepository(db);
        Assert.False(await repository.TryClearProfileThroughAsync(owner.Id, foreign.Id, CancellationToken.None));
        Assert.False(await repository.TryClearProfileThroughAsync(owner.Id, Guid.NewGuid(), CancellationToken.None));
        var first = await repository.GetPagedByUserIdAsync(owner.Id, 1, 1);
        Assert.Equal(2, first.TotalCount);
        Assert.Equal(newer.Id, Assert.Single(first.Items).Id);
        Assert.Equal(tied[0].Id, Assert.Single((await repository.GetPagedByUserIdAsync(owner.Id, 2, 1)).Items).Id);
        Assert.Equal(foreign.Id, Assert.Single((await repository.GetPagedByUserIdAsync(other.Id, 1, 10)).Items).Id);
        Assert.Equal(5, (await repository.GetByUserIdAsync(owner.Id)).Count);
        Assert.Equal(4, (await repository.GetRecentFailedAttemptsAsync(owner.Id, TimeSpan.FromHours(1))).Count);
    }

    [PostgresFact]
    public async Task ClearProfileThrough_OnPostgres_CannotRegressOrEraseTheAudit()
    {
        await using var database = await TemporaryDatabase.CreateAsync();
        await using var db = new AuthDbContext(database.Options<AuthDbContext>(), Mock.Of<IDomainEventDispatcher>());
        await db.GetService<IMigrator>().MigrateAsync(AuthDatabaseStartup.ContactBlocksMigrationId);
        await AuthDatabaseStartup.EnsureReadyAsync(db, NullLogger.Instance);
        Assert.Contains(AuthDatabaseStartup.LoginHistoryVisibilityMigrationId, await db.Database.GetAppliedMigrationsAsync());
        var owner = User.Create(Email.Create("owner@example.test"), "fixture", "Test", "Owner");
        var tied = Enumerable.Range(0, 2).Select(_ => new LoginHistory(owner.Id, "192.0.2.1", "Tie", false))
            .OrderBy(item => item.Id).ToArray();
        var stamp = DateTime.UtcNow.AddMinutes(-2);
        foreach (var item in tied)
            RetentionTestKit.Set(item, nameof(LoginHistory.LoginAt), stamp);
        var newer = new LoginHistory(owner.Id, "192.0.2.1", "New", true);
        db.Users.Add(owner);
        db.LoginHistory.AddRange(tied);
        db.LoginHistory.Add(newer);
        await db.SaveChangesAsync();

        var repository = new LoginHistoryRepository(db);
        Task<bool> Clear(LoginHistory item) => repository.TryClearProfileThroughAsync(owner.Id, item.Id, CancellationToken.None);
        Assert.True(await Clear(tied[1]));
        var visible = await repository.GetPagedByUserIdAsync(owner.Id, 1, 10);
        Assert.Equal(new[] { newer.Id, tied[0].Id }, visible.Items.Select(item => item.Id));
        Assert.True(await Clear(tied[0]));
        Assert.True(await Clear(tied[0]));
        Assert.True(await Clear(tied[1]));
        // A broad update to the stale User instance must not write its old, empty cursor.
        new UserRepository(db).Update(owner);
        await db.SaveChangesAsync();
        db.ChangeTracker.Clear();
        var remaining = await repository.GetPagedByUserIdAsync(owner.Id, 1, 10);
        Assert.Equal(newer.Id, Assert.Single(remaining.Items).Id);
        Assert.True(await Clear(newer));
        Assert.True(await Clear(tied[0]));
        await AuthDatabaseStartup.EnsureReadyAsync(db, NullLogger.Instance);
        Assert.Equal(0, (await repository.GetPagedByUserIdAsync(owner.Id, 1, 10)).TotalCount);
        Assert.Equal(3, (await repository.GetByUserIdAsync(owner.Id)).Count);
        Assert.Equal(2, (await repository.GetRecentFailedAttemptsAsync(owner.Id, TimeSpan.FromHours(1))).Count);
    }

    [Fact]
    public async Task LargeAcceptedPages_ReturnEmptyWithCurrentOwnerCount()
    {
        var options = new DbContextOptionsBuilder<AuthDbContext>()
            .UseInMemoryDatabase($"login-history-pagination-{Guid.NewGuid():N}")
            .Options;
        await using var db = new AuthDbContext(options, Mock.Of<IDomainEventDispatcher>());

        await CheckPaginationAsync(db);
    }

    [PostgresFact]
    public async Task LargeAcceptedPages_ReturnEmptyWithCurrentOwnerCount_OnPostgres()
    {
        await using var database = await TemporaryDatabase.CreateAsync();
        await using var db = new AuthDbContext(database.Options<AuthDbContext>(), Mock.Of<IDomainEventDispatcher>());
        await AuthDatabaseStartup.EnsureReadyAsync(db, NullLogger.Instance);

        await CheckPaginationAsync(db);
    }

    private static async Task CheckPaginationAsync(AuthDbContext db)
    {
        var owner = User.Create(Email.Create("history-owner@example.test"), "synthetic-hash", "History", "Owner");
        var other = User.Create(Email.Create("history-other@example.test"), "synthetic-hash", "Other", "Owner");
        var older = new LoginHistory(owner.Id, "192.0.2.10", "Older", true);
        var newer = new LoginHistory(owner.Id, "192.0.2.10", "Newer", true);
        var foreign = new LoginHistory(other.Id, "192.0.2.20", "Other", true);
        RetentionTestKit.Set(older, nameof(LoginHistory.LoginAt), DateTime.UtcNow.AddMinutes(-2));
        RetentionTestKit.Set(newer, nameof(LoginHistory.LoginAt), DateTime.UtcNow.AddMinutes(-1));
        db.Users.AddRange(owner, other);
        db.LoginHistory.AddRange(older, newer, foreign);
        await db.SaveChangesAsync();

        var repository = new LoginHistoryRepository(db);
        var firstPage = await repository.GetPagedByUserIdAsync(owner.Id, 1, 1);
        var secondPage = await repository.GetPagedByUserIdAsync(owner.Id, 2, 1);
        Assert.Equal(2, firstPage.TotalCount);
        Assert.Equal(newer.Id, Assert.Single(firstPage.Items).Id);
        Assert.Equal(2, secondPage.TotalCount);
        Assert.Equal(older.Id, Assert.Single(secondPage.Items).Id);

        var requests = new[]
        {
            new GetLoginHistoryQuery { PageNumber = int.MaxValue, PageSize = 100 },
            new GetLoginHistoryQuery { PageNumber = 1 + int.MaxValue / 100, PageSize = 100 },
            new GetLoginHistoryQuery { PageNumber = 2 + int.MaxValue / 100, PageSize = 100 }
        };
        foreach (var request in requests)
        {
            var page = await repository.GetPagedByUserIdAsync(owner.Id, request.PageNumber, request.PageSize);
            Assert.Equal(2, page.TotalCount);
            Assert.Empty(page.Items);
        }

        // Insert equal timestamps in the opposite order to the ID tie-breaker.
        var tied = new[]
        {
            new LoginHistory(owner.Id, "192.0.2.10", "First tie", true),
            new LoginHistory(owner.Id, "192.0.2.10", "Second tie", true)
        }.OrderByDescending(entry => entry.Id).ToArray();
        var sharedTime = DateTime.UtcNow;
        foreach (var entry in tied)
            RetentionTestKit.Set(entry, nameof(LoginHistory.LoginAt), sharedTime);
        db.LoginHistory.AddRange(tied);
        await db.SaveChangesAsync();
        db.ChangeTracker.Clear();

        var tiedFirst = await repository.GetPagedByUserIdAsync(owner.Id, 1, 1);
        var tiedSecond = await repository.GetPagedByUserIdAsync(owner.Id, 2, 1);
        Assert.Equal(4, tiedFirst.TotalCount);
        Assert.Equal(4, tiedSecond.TotalCount);
        Assert.Equal(tied[1].Id, Assert.Single(tiedFirst.Items).Id);
        Assert.Equal(tied[0].Id, Assert.Single(tiedSecond.Items).Id);

        using var cancelled = new CancellationTokenSource();
        cancelled.Cancel();
        await Assert.ThrowsAnyAsync<OperationCanceledException>(() =>
            repository.GetPagedByUserIdAsync(owner.Id, int.MaxValue, 100, cancelled.Token));
    }
}
