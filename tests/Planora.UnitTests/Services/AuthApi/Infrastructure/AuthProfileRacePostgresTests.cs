using System.Text.Json;
using AutoMapper;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging.Abstractions;
using Moq;
using Planora.Auth.Application.Common.DTOs;
using Planora.Auth.Application.Common.Interfaces;
using Planora.Auth.Application.Features.Users.Commands.UpdateUser;
using Planora.Auth.Application.Features.Users.Handlers.UpdateUser;
using Planora.Auth.Domain.Entities;
using Planora.Auth.Domain.ValueObjects;
using Planora.Auth.Infrastructure.Persistence;
using Planora.BuildingBlocks.Application.Messaging;
using Planora.UnitTests.BuildingBlocks.Retention.Postgres;

namespace Planora.UnitTests.Services.AuthApi.Infrastructure;

public sealed class AuthProfileRacePostgresTests
{
    [PostgresFact]
    public async Task ReplacedPhotoCannotBeRestoredOrRemovedByAStaleNameForm()
    {
        await using var database = await TemporaryDatabase.CreateAsync();
        await using var stale = Open(database);
        var original = await SeedAsync(stale);
        var first = original.ProfilePictureUrl;
        var replacement = first!.Replace("aaaaaaaaaaaaaaaa", "bbbbbbbbbbbbbbbb", StringComparison.Ordinal);
        await using (var upload = Open(database))
        {
            var current = await upload.Users.SingleAsync();
            current.UpdateProfile(current.FirstName, current.LastName, replacement, current.Id);
            await upload.SaveChangesAsync();
        }

        foreach (var requested in new[] { first, null })
        {
            var result = await Handler(stale, original.Id).Handle(
                Form(original, "Changed", requested), CancellationToken.None);
            Assert.Equal("PROFILE_CHANGED", result.Error?.Code);
        }

        await using var check = Open(database);
        var saved = await check.Users.SingleAsync();
        Assert.Equal("Test", saved.FirstName);
        Assert.Equal(replacement, saved.ProfilePictureUrl);
        var remove = await Handler(check, saved.Id).Handle(Form(saved, "Test", null), CancellationToken.None);
        Assert.True(remove.IsSuccess);
        await using var final = Open(database);
        Assert.Null((await final.Users.SingleAsync()).ProfilePictureUrl);
    }

    [PostgresFact]
    public async Task SimultaneousNameChangeAndRemovalCannotUndoEachOther()
    {
        await using var database = await TemporaryDatabase.CreateAsync();
        await using var a = Open(database);
        var user = await SeedAsync(a);
        await using var b = Open(database);
        var results = await Task.WhenAll(
            Handler(a, user.Id).Handle(Form(user, "Changed", user.ProfilePictureUrl), CancellationToken.None),
            Handler(b, user.Id).Handle(Form(user, "Test", null), CancellationToken.None));
        Assert.Single(results, item => item.IsSuccess);
        Assert.Single(results, item => item.Error?.Code == "PROFILE_CHANGED");
        await using var check = Open(database);
        var saved = await check.Users.SingleAsync();
        Assert.Equal(results[0].IsSuccess ? "Changed" : "Test", saved.FirstName);
        Assert.Equal(results[0].IsSuccess ? user.ProfilePictureUrl : null, saved.ProfilePictureUrl);
    }

    [PostgresFact]
    public async Task LegacyNameUpdateDoesNotReplaceNewerAccountState()
    {
        await using var database = await TemporaryDatabase.CreateAsync();
        await using var stale = Open(database);
        var original = await SeedAsync(stale);
        await using (var other = Open(database))
        {
            var current = await other.Users.SingleAsync();
            current.VerifyEmail();
            current.UpdateProfile(current.FirstName, current.LastName, null, current.Id);
            await other.SaveChangesAsync();
        }

        // A legacy full PUT supplied the same photo as the tracked entity. It must not
        // write that unchanged column (or any of the account security fields) back.
        var result = await Handler(stale, original.Id).Handle(new UpdateUserCommand
        {
            FirstName = "Changed", LastName = original.LastName, ProfilePictureUrl = original.ProfilePictureUrl
        }, CancellationToken.None);
        Assert.True(result.IsSuccess);
        await using var check = Open(database);
        var saved = await check.Users.SingleAsync();
        Assert.Equal("Changed", saved.FirstName);
        Assert.True(saved.IsEmailVerified);
        Assert.Null(saved.ProfilePictureUrl);
    }

    private static UpdateUserCommand Form(User original, string firstName, string? photo)
    {
        var json = JsonSerializer.Serialize(new
        {
            firstName, lastName = original.LastName, profilePictureUrl = photo,
            expectedProfile = new { original.FirstName, original.LastName, original.ProfilePictureUrl }
        }, JsonSerializerOptions.Web);
        return JsonSerializer.Deserialize<UpdateUserCommand>(json, JsonSerializerOptions.Web)!;
    }

    private static async Task<User> SeedAsync(AuthDbContext db)
    {
        await db.Database.EnsureCreatedAsync();
        var user = User.Create(Email.Create("owner@example.test"), "hash", "Test", "Owner");
        user.UpdateProfile("Test", "Owner", $"/avatars/{user.Id:N}/aaaaaaaaaaaaaaaa/128.webp", user.Id);
        db.Users.Add(user);
        await db.SaveChangesAsync();
        return user;
    }

    private static AuthDbContext Open(TemporaryDatabase db) =>
        new(db.Options<AuthDbContext>(), Mock.Of<IDomainEventDispatcher>());

    private static UpdateUserCommandHandler Handler(AuthDbContext db, Guid id) =>
        new(new AuthUnitOfWork(db), Mock.Of<ICurrentUserService>(x => x.UserId == id),
            Mock.Of<IMapper>(x => x.Map<UserDto>(It.IsAny<User>()) == new UserDto { Id = id }),
            NullLogger<UpdateUserCommandHandler>.Instance);
}
