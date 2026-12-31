using Microsoft.AspNetCore.DataProtection;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;
using Moq;
using Planora.Auth.Application.Common.Interfaces;
using Planora.Auth.Application.Common.Options;
using Planora.Auth.Domain.Entities;
using Planora.Auth.Domain.Enums;
using Planora.Auth.Domain.ValueObjects;
using Planora.Auth.Infrastructure.Persistence;
using Planora.Auth.Infrastructure.Services.Authentication;
using Planora.BuildingBlocks.Application.Messaging;
using Planora.UnitTests.BuildingBlocks.Retention.Postgres;

namespace Planora.UnitTests.Services.AuthApi.Infrastructure;

public sealed class FriendCodeTests
{
    private readonly EphemeralDataProtectionProvider _keys = new();
    private readonly Clock _time = new();

    [PostgresFact]
    public async Task RevokeOfShownCodeCannotInvalidateAConcurrentReplacement()
    {
        await using var database = await TemporaryDatabase.CreateAsync();
        var users = await Seed(database);
        await using var db = Create(database);
        var service = Service(db);
        var shown = await service.IssueAsync(users[0], default);
        var code = Extract(shown);
        var preview = await service.PreviewAsync(users[1], "session", code, default);
        await using var revoke = Create(database);
        await using var issue = Create(database);
        var replacement = Service(issue).IssueAsync(users[0], default);
        await Task.WhenAll(replacement, Service(revoke).RevokeAsync(users[0], shown!.Version, default));
        Assert.False(await service.SendAsync(users[1], "session", code, preview!.Proof, default));
        Assert.NotNull(await service.PreviewAsync(users[1], "session", Extract(await replacement), default));
        Assert.Empty(await db.Friendships.ToListAsync());
    }

    [PostgresFact]
    public async Task ConcurrentScanAndBlock_CannotLeaveAPendingRequestOrRestoreTheOldFriendship()
    {
        await using var database = await TemporaryDatabase.CreateAsync();
        var users = await Seed(database);
        var owner = users[0];
        var viewer = users[1];
        await using var db = Create(database);
        var old = Friendship.Create(owner, viewer);
        old.Accept(viewer);
        old.Remove(owner);
        db.Friendships.Add(old);
        await db.SaveChangesAsync();
        db.ChangeTracker.Clear();
        var codes = Service(db);
        var code = Extract(await codes.IssueAsync(owner, default));
        var preview = await codes.PreviewAsync(viewer, "session", code, default);
        await using var scan = Create(database);
        await using var block = Create(database);
        var blocks = new ContactBlockService(block);
        var results = await Task.WhenAll(
            Service(scan).SendAsync(viewer, "session", code, preview!.Proof, default),
            blocks.SetAsync(owner, viewer, true, default));
        Assert.True(results[1]);
        Assert.False(await db.Friendships.AnyAsync(f =>
            f.Status == FriendshipStatus.Pending || f.Status == FriendshipStatus.Accepted));
        Assert.False(await codes.SendAsync(viewer, "session", code, preview.Proof, default));
        var fresh = Extract(await codes.IssueAsync(owner, default));
        Assert.Null(await codes.PreviewAsync(viewer, "session", fresh, default));
        Assert.NotNull(await codes.PreviewAsync(users[2], "other", fresh, default));
        Assert.True(await blocks.SetAsync(owner, viewer, false, default));
        Assert.False(await db.Friendships.AnyAsync(f =>
            f.Status == FriendshipStatus.Pending || f.Status == FriendshipStatus.Accepted));
        var after = await codes.PreviewAsync(viewer, "session", fresh, default);
        Assert.True(await codes.SendAsync(viewer, "session", fresh, after!.Proof, default));
        Assert.Single(await db.Friendships.Where(f => f.Status == FriendshipStatus.Pending).ToListAsync());
    }


    [PostgresFact]
    public async Task ParallelScans_ConsumeOnce_LeaveOnePendingAndNeverGrantAccess()
    {
        await using var database = await TemporaryDatabase.CreateAsync();
        var users = await Seed(database);
        await using var db = Create(database);
        var issuer = Service(db);
        var issued = await issuer.IssueAsync(users[0], default);
        var code = Extract(issued);
        Assert.Null(await issuer.PreviewAsync(users[0], "issuer", code, default));
        var previews = await Task.WhenAll(users.Skip(1).Take(2).Select(async id =>
        {
            await using var reader = Create(database);
            return await Service(reader).PreviewAsync(id, "tab", code, default);
        }));
        Assert.All(previews, p => Assert.Equal("Test Owner", p!.DisplayName));
        Assert.False(await issuer.SendAsync(users[1], "other", code, previews[0]!.Proof, default));
        Assert.False(await issuer.SendAsync(users[1], "tab", code, previews[1]!.Proof, default));
        var results = await Task.WhenAll(Enumerable.Range(0, 2).Select(async i =>
        {
            await using var writer = Create(database);
            return await Service(writer).SendAsync(users[i + 1], "tab", code, previews[i]!.Proof, default);
        }));
        Assert.Single(results, x => x);
        Assert.Null(await issuer.PreviewAsync(users[2], "tab", code, default));
        var pending = Assert.Single(await db.Friendships.AsNoTracking().ToListAsync());
        Assert.Equal(users[0], pending.AddresseeId);
        Assert.Equal(FriendshipStatus.Pending, pending.Status);
        Assert.Equal(users[results[0] ? 1 : 2], pending.RequesterId);
    }

    [PostgresFact]
    public async Task Rotation_Expiry_Revocation_AndExistingRequest_AreRecheckedAtConfirmation()
    {
        await using var database = await TemporaryDatabase.CreateAsync();
        var users = await Seed(database);
        await using var db = Create(database);
        var service = Service(db);
        Assert.Null(await service.IssueAsync(users[3], default));
        var first = await service.IssueAsync(users[0], default);
        var old = Extract(first);
        var preview = await service.PreviewAsync(users[1], "session", old, default);
        var next = await service.IssueAsync(users[0], default);
        Assert.False(await service.SendAsync(users[1], "session", old, preview!.Proof, default));
        await service.RevokeAsync(users[0], first!.Version, default);
        Assert.NotNull(await service.PreviewAsync(users[1], "session", Extract(next), default));
        Assert.Null(await service.PreviewAsync(users[3], "session", Extract(next), default));
        await service.RevokeAsync(users[0], next!.Version, default);
        Assert.Null(await service.PreviewAsync(users[1], "session", Extract(next), default));
        var code = Extract(await service.IssueAsync(users[0], default));
        var valid = await service.PreviewAsync(users[1], "session", code, default);
        _time.Now = _time.Now.AddMinutes(6);
        Assert.False(await service.SendAsync(users[1], "session", code, valid!.Proof, default));
        code = Extract(await service.IssueAsync(users[0], default));
        valid = await service.PreviewAsync(users[1], "session", code, default);
        db.Friendships.Add(Friendship.Create(users[0], users[1]));
        await db.SaveChangesAsync();
        Assert.False(await service.SendAsync(users[1], "session", code, valid!.Proof, default));
        Assert.Single(await db.Friendships.ToListAsync());
    }

    private static string Extract(IssuedFriendCode? issued)
    {
        Assert.StartsWith("https://example.test/connect#", issued!.Image);
        return new Uri(issued.Image).Fragment[1..];
    }

    private FriendCodeService Service(AuthDbContext db) =>
        new(db, _keys, Options.Create(new FrontendOptions { BaseUrl = "https://example.test/" }), new Capture(), _time);

    private sealed class Capture : IFriendCodeRenderer
    {
        public string Render(string link) => link;
    }

    private sealed class Clock : TimeProvider
    {
        public DateTimeOffset Now { get; set; } = DateTimeOffset.UtcNow;
        public override DateTimeOffset GetUtcNow() => Now;
    }

    private static AuthDbContext Create(TemporaryDatabase database) =>
        new(database.Options<AuthDbContext>(), Mock.Of<IDomainEventDispatcher>());

    private static async Task<Guid[]> Seed(TemporaryDatabase database)
    {
        await using var db = Create(database);
        await AuthDatabaseStartup.EnsureReadyAsync(db, NullLogger.Instance);
        var users = new[] { "Owner", "Alice", "Bob", "Unverified" }.Select(name =>
            User.Create(Email.Create(name + "@example.test"), "synthetic-hash", "Test", name)).ToArray();
        foreach (var user in users.Take(3)) user.VerifyEmail();
        db.Users.AddRange(users);
        await db.SaveChangesAsync();
        return users.Select(u => u.Id).ToArray();
    }
}
