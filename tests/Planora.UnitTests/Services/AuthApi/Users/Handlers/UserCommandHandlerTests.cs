using AutoMapper;
using Planora.Auth.Application.Common.DTOs;
using Planora.Auth.Application.Common.Interfaces;
using Planora.Auth.Application.Features.Users.Commands.Confirm2FA;
using Planora.Auth.Application.Features.Users.Commands.DeleteUser;
using Planora.Auth.Application.Features.Users.Commands.UpdateUser;
using Planora.Auth.Application.Features.Users.Handlers.Confirm2FA;
using Planora.Auth.Application.Features.Users.Handlers.DeleteUser;
using Planora.Auth.Application.Features.Users.Handlers.UpdateUser;
using Planora.Auth.Application.Features.Users.Validators.UpdateUser;
using Planora.Auth.Domain.Entities;
using Planora.Auth.Domain.Repositories;
using Planora.Auth.Domain.ValueObjects;
using Planora.BuildingBlocks.Application.Messaging.Events;
using Microsoft.Extensions.Logging;
using Moq;
using Planora.BuildingBlocks.Application.Outbox;
using System.Text.Json;

namespace Planora.UnitTests.Services.AuthApi.Users.Handlers;

public sealed class UserCommandHandlerTests
{
    [Fact]
    [Trait("TestType", "Functional")]
    [Trait("TestType", "Regression")]
    public async Task UpdateUser_ShouldRequireAuthenticationAndExistingUser()
    {
        var unauthenticated = CreateUpdateFixture(null);

        var unauthenticatedResult = await unauthenticated.Handler.Handle(
            new UpdateUserCommand { FirstName = "Ada", LastName = "Lovelace" },
            CancellationToken.None);

        Assert.True(unauthenticatedResult.IsFailure);
        Assert.Equal("NOT_AUTHENTICATED", unauthenticatedResult.Error!.Code);
        unauthenticated.Users.Verify(x => x.GetByIdAsync(It.IsAny<Guid>(), It.IsAny<CancellationToken>()), Times.Never);

        var missingUserId = Guid.NewGuid();
        var missing = CreateUpdateFixture(missingUserId);
        missing.Users.Setup(x => x.GetByIdAsync(missingUserId, It.IsAny<CancellationToken>())).ReturnsAsync((User?)null);

        var missingResult = await missing.Handler.Handle(
            new UpdateUserCommand { FirstName = "Ada", LastName = "Lovelace" },
            CancellationToken.None);

        Assert.True(missingResult.IsFailure);
        Assert.Equal("USER_NOT_FOUND", missingResult.Error!.Code);
        missing.UnitOfWork.Verify(x => x.SaveChangesAsync(It.IsAny<CancellationToken>()), Times.Never);
    }

    [Fact]
    [Trait("TestType", "Functional")]
    [Trait("TestType", "Regression")]
    public async Task UpdateUser_ShouldTrimProfileFieldsPersistAndMapDto()
    {
        var user = CreateUser("profile@example.com", "Old", "Name");
        var dto = new UserDto { Id = user.Id, Email = user.Email.Value, FirstName = "Ada", LastName = "Lovelace" };
        var fixture = CreateUpdateFixture(user.Id);
        fixture.Users.Setup(x => x.GetByIdAsync(user.Id, It.IsAny<CancellationToken>())).ReturnsAsync(user);
        fixture.UnitOfWork.Setup(x => x.SaveChangesAsync(It.IsAny<CancellationToken>())).ReturnsAsync(1);
        fixture.Mapper.Setup(x => x.Map<UserDto>(user)).Returns(dto);

        var result = await fixture.Handler.Handle(
            new UpdateUserCommand
            {
                FirstName = "  Ada  ",
                LastName = "  Lovelace  ",
                ProfilePictureUrl = " https://example.com/avatar.png "
            },
            CancellationToken.None);

        Assert.True(result.IsSuccess);
        Assert.Same(dto, result.Value);
        Assert.Equal("Ada", user.FirstName);
        Assert.Equal("Lovelace", user.LastName);
        Assert.Equal("https://example.com/avatar.png", user.ProfilePictureUrl);
        fixture.Users.Verify(x => x.Update(user), Times.Never);
        fixture.UnitOfWork.Verify(x => x.SaveChangesAsync(It.IsAny<CancellationToken>()), Times.Once);
    }

    [Fact]
    [Trait("TestType", "Functional")]
    [Trait("TestType", "Regression")]
    public async Task DeleteUser_ShouldRequireAuthenticationExistingUserAndValidPassword()
    {
        var unauthenticated = CreateDeleteFixture(null);

        var unauthenticatedResult = await unauthenticated.Handler.Handle(
            new DeleteUserCommand { Password = "Password123!" },
            CancellationToken.None);

        Assert.True(unauthenticatedResult.IsFailure);
        Assert.Equal("NOT_AUTHENTICATED", unauthenticatedResult.Error!.Code);

        var userId = Guid.NewGuid();
        var missing = CreateDeleteFixture(userId);
        missing.Users.Setup(x => x.GetByIdAsync(userId, It.IsAny<CancellationToken>())).ReturnsAsync((User?)null);

        var missingResult = await missing.Handler.Handle(
            new DeleteUserCommand { Password = "Password123!" },
            CancellationToken.None);

        Assert.True(missingResult.IsFailure);
        Assert.Equal("USER_NOT_FOUND", missingResult.Error!.Code);

        var user = CreateUser("delete@example.com", "Delete", "User");
        var invalidPassword = CreateDeleteFixture(user.Id);
        invalidPassword.Users.Setup(x => x.GetByIdAsync(user.Id, It.IsAny<CancellationToken>())).ReturnsAsync(user);
        invalidPassword.PasswordHasher.Setup(x => x.VerifyPassword("wrong", user.PasswordHash)).Returns(false);

        var invalidPasswordResult = await invalidPassword.Handler.Handle(
            new DeleteUserCommand { Password = "wrong" },
            CancellationToken.None);

        Assert.True(invalidPasswordResult.IsFailure);
        Assert.Equal("INVALID_PASSWORD", invalidPasswordResult.Error!.Code);
        invalidPassword.UnitOfWork.Verify(x => x.SaveChangesAsync(It.IsAny<CancellationToken>()), Times.Never);
        invalidPassword.Outbox.Verify(x => x.StageAsync(It.IsAny<OutboxMessage>(), It.IsAny<CancellationToken>()), Times.Never);
    }

    [Fact]
    [Trait("TestType", "Functional")]
    [Trait("TestType", "Integration")]
    [Trait("TestType", "Regression")]
    public async Task DeleteUser_ShouldSoftDeleteDeactivateAndPersistCleanupEventBeforeExternalCalls()
    {
        var user = CreateUser("delete-success@example.com", "Delete", "Success");
        var fixture = CreateDeleteFixture(user.Id);
        OutboxMessage? stagedMessage = null;
        var committed = false;
        fixture.Users.Setup(x => x.GetByIdAsync(user.Id, It.IsAny<CancellationToken>())).ReturnsAsync(user);
        fixture.PasswordHasher.Setup(x => x.VerifyPassword("Password123!", user.PasswordHash)).Returns(true);
        fixture.Outbox
            .Setup(x => x.StageAsync(It.IsAny<OutboxMessage>(), It.IsAny<CancellationToken>()))
            .Callback<OutboxMessage, CancellationToken>((message, _) => stagedMessage = message)
            .Returns(Task.CompletedTask);
        fixture.UnitOfWork
            .Setup(x => x.TryDeleteUserAsync(user.Id, user.PasswordHash,
                It.IsAny<Func<User, CancellationToken, Task>>(), It.IsAny<Func<CancellationToken, Task>>(), It.IsAny<CancellationToken>()))
            .Returns(async (Guid _, string _, Func<User, CancellationToken, Task> stageDeletion,
                Func<CancellationToken, Task> beforeCommit, CancellationToken token) =>
            {
                user.MarkAsDeleted(user.Id);
                user.Deactivate(user.Id);
                await stageDeletion(user, token);
                await beforeCommit(token);
                committed = true;
                return user;
            });
        fixture.SecurityStamp
            .Setup(x => x.SetStampAsync(user.Id, It.IsAny<CancellationToken>()))
            .Callback(() =>
            {
                Assert.NotNull(stagedMessage);
                Assert.False(committed);
            })
            .Returns(Task.CompletedTask);
        fixture.AvatarStorage.Setup(x => x.DeleteAsync(user.Id, It.IsAny<CancellationToken>()))
            .Callback(() => Assert.True(committed)).Returns(Task.CompletedTask);

        var result = await fixture.Handler.Handle(
            new DeleteUserCommand { Password = "Password123!" },
            CancellationToken.None);

        Assert.True(result.IsSuccess);
        Assert.True(user.IsDeleted);
        Assert.False(user.IsActive);
        Assert.Equal(user.Id, user.DeletedBy);
        fixture.UnitOfWork.Verify(x => x.TryDeleteUserAsync(user.Id, user.PasswordHash,
            It.IsAny<Func<User, CancellationToken, Task>>(), It.IsAny<Func<CancellationToken, Task>>(), It.IsAny<CancellationToken>()), Times.Once);
        Assert.NotNull(stagedMessage);
        Assert.Equal(OutboxMessageStatus.Pending, stagedMessage.Status);
        Assert.Equal(typeof(UserDeletedIntegrationEvent).AssemblyQualifiedName, stagedMessage.Type);
        var cleanupEvent = JsonSerializer.Deserialize<UserDeletedIntegrationEvent>(stagedMessage.Content)!;
        Assert.Equal(user.Id, cleanupEvent.UserId);
        Assert.Equal(user.Email.Value, cleanupEvent.Email);

        // SECURITY: stamp MUST rotate so any outstanding access token issued before
        // the deletion is rejected on its next authenticated request. Without this,
        // a stolen / leaked token could continue to hit endpoints whose handler
        // does not separately check IsDeleted, even though the user is now gone.
        fixture.SecurityStamp.Verify(
            x => x.SetStampAsync(user.Id, It.IsAny<CancellationToken>()),
            Times.Once);

        // PRIVACY: the photo is a public static file; it goes with the account.
        fixture.AvatarStorage.Verify(
            x => x.DeleteAsync(user.Id, It.IsAny<CancellationToken>()),
            Times.Once);
    }

    [Fact]
    [Trait("TestType", "Regression")]
    public async Task DeleteUser_StillSucceeds_WhenTheAvatarCannotBeDeleted()
    {
        var user = CreateUser("delete-avatar-io@example.com", "Delete", "AvatarIo");
        var fixture = CreateDeleteFixture(user.Id);
        fixture.Users.Setup(x => x.GetByIdAsync(user.Id, It.IsAny<CancellationToken>())).ReturnsAsync(user);
        fixture.PasswordHasher.Setup(x => x.VerifyPassword("Password123!", user.PasswordHash)).Returns(true);
        SetupDeleteMutation(fixture, user);
        fixture.AvatarStorage
            .Setup(x => x.DeleteAsync(user.Id, It.IsAny<CancellationToken>()))
            .ThrowsAsync(new IOException("file in use"));

        var result = await fixture.Handler.Handle(
            new DeleteUserCommand { Password = "Password123!" },
            CancellationToken.None);

        // The deletion is already committed; the purge sweeps the avatar tree again later.
        Assert.True(result.IsSuccess);
        Assert.True(user.IsDeleted);
        fixture.Outbox.Verify(
            x => x.StageAsync(It.IsAny<OutboxMessage>(), It.IsAny<CancellationToken>()),
            Times.Once);
    }

    [Fact]
    [Trait("TestType", "Security")]
    [Trait("TestType", "Regression")]
    public async Task DeleteUser_WhenSecurityStampFails_DoesNotRunPostCommitAvatarCleanup()
    {
        var user = CreateUser("delete-redis-down@example.com", "Delete", "RedisDown");
        var fixture = CreateDeleteFixture(user.Id);
        fixture.Users.Setup(x => x.GetByIdAsync(user.Id, It.IsAny<CancellationToken>())).ReturnsAsync(user);
        fixture.PasswordHasher.Setup(x => x.VerifyPassword("Password123!", user.PasswordHash)).Returns(true);
        SetupDeleteMutation(fixture, user);
        fixture.SecurityStamp.Setup(x => x.SetStampAsync(user.Id, It.IsAny<CancellationToken>()))
            .ThrowsAsync(new IOException("Redis unavailable"));

        await Assert.ThrowsAsync<IOException>(() => fixture.Handler.Handle(
            new DeleteUserCommand { Password = "Password123!" }, CancellationToken.None));

        fixture.Outbox.Verify(x => x.StageAsync(It.IsAny<OutboxMessage>(), It.IsAny<CancellationToken>()), Times.Once);
        fixture.UnitOfWork.Verify(x => x.TryDeleteUserAsync(user.Id, user.PasswordHash,
            It.IsAny<Func<User, CancellationToken, Task>>(), It.IsAny<Func<CancellationToken, Task>>(), It.IsAny<CancellationToken>()), Times.Once);
        fixture.AvatarStorage.Verify(x => x.DeleteAsync(user.Id, It.IsAny<CancellationToken>()), Times.Never);
    }

    [Fact]
    [Trait("TestType", "Regression")]
    public async Task DeleteUser_WhenPersistenceFails_DoesNotDeleteAvatarOrRotateStamp()
    {
        var user = CreateUser("delete-db-down@example.com", "Delete", "DbDown");
        var fixture = CreateDeleteFixture(user.Id);
        fixture.Users.Setup(x => x.GetByIdAsync(user.Id, It.IsAny<CancellationToken>())).ReturnsAsync(user);
        fixture.PasswordHasher.Setup(x => x.VerifyPassword("Password123!", user.PasswordHash)).Returns(true);
        fixture.UnitOfWork.Setup(x => x.TryDeleteUserAsync(user.Id, user.PasswordHash,
                It.IsAny<Func<User, CancellationToken, Task>>(), It.IsAny<Func<CancellationToken, Task>>(), It.IsAny<CancellationToken>()))
            .ThrowsAsync(new IOException("Database unavailable"));

        await Assert.ThrowsAsync<IOException>(() => fixture.Handler.Handle(
            new DeleteUserCommand { Password = "Password123!" }, CancellationToken.None));

        fixture.AvatarStorage.Verify(x => x.DeleteAsync(It.IsAny<Guid>(), It.IsAny<CancellationToken>()), Times.Never);
        fixture.SecurityStamp.Verify(x => x.SetStampAsync(It.IsAny<Guid>(), It.IsAny<CancellationToken>()), Times.Never);
    }

    [Fact]
    [Trait("TestType", "Security")]
    [Trait("TestType", "Regression")]
    public async Task DeleteUser_ShouldNotRotateSecurityStamp_OnInvalidPassword()
    {
        var user = CreateUser("delete-wrong-pwd@example.com", "Delete", "WrongPwd");
        var fixture = CreateDeleteFixture(user.Id);
        fixture.Users.Setup(x => x.GetByIdAsync(user.Id, It.IsAny<CancellationToken>())).ReturnsAsync(user);
        fixture.PasswordHasher.Setup(x => x.VerifyPassword(It.IsAny<string>(), user.PasswordHash)).Returns(false);

        var result = await fixture.Handler.Handle(
            new DeleteUserCommand { Password = "wrong" },
            CancellationToken.None);

        Assert.True(result.IsFailure);
        Assert.Equal("INVALID_PASSWORD", result.Error!.Code);
        // A wrong-password deletion attempt must not lock out the legitimate user.
        fixture.SecurityStamp.Verify(
            x => x.SetStampAsync(It.IsAny<Guid>(), It.IsAny<CancellationToken>()),
            Times.Never);
        Assert.False(user.IsDeleted);
    }

    [Fact]
    [Trait("TestType", "Security")]
    [Trait("TestType", "Regression")]
    public async Task Confirm2FA_ShouldRequireAuthenticationExistingUserAndSetup()
    {
        var unauthenticated = CreateConfirm2FaFixture(null);

        var unauthenticatedResult = await unauthenticated.Handler.Handle(
            new Confirm2FACommand { Code = "123456" },
            CancellationToken.None);

        Assert.True(unauthenticatedResult.IsFailure);
        Assert.Equal("NOT_AUTHENTICATED", unauthenticatedResult.Error!.Code);
        unauthenticated.Users.Verify(x => x.GetByIdAsync(It.IsAny<Guid>(), It.IsAny<CancellationToken>()), Times.Never);

        var missingUserId = Guid.NewGuid();
        var missing = CreateConfirm2FaFixture(missingUserId);
        missing.Users.Setup(x => x.GetByIdAsync(missingUserId, It.IsAny<CancellationToken>())).ReturnsAsync((User?)null);

        var missingResult = await missing.Handler.Handle(
            new Confirm2FACommand { Code = "123456" },
            CancellationToken.None);

        Assert.True(missingResult.IsFailure);
        Assert.Equal("USER_NOT_FOUND", missingResult.Error!.Code);

        var userWithoutSetup = CreateUser("no-2fa@example.com", "No", "Setup");
        var notSetup = CreateConfirm2FaFixture(userWithoutSetup.Id);
        notSetup.Users.Setup(x => x.GetByIdAsync(userWithoutSetup.Id, It.IsAny<CancellationToken>())).ReturnsAsync(userWithoutSetup);

        var notSetupResult = await notSetup.Handler.Handle(
            new Confirm2FACommand { Code = "123456" },
            CancellationToken.None);

        Assert.True(notSetupResult.IsFailure);
        Assert.Equal("2FA_NOT_SETUP", notSetupResult.Error!.Code);
        notSetup.TwoFactorService.Verify(x => x.VerifyCodeAsync(It.IsAny<string>(), It.IsAny<string>(), It.IsAny<Guid>(), It.IsAny<CancellationToken>()), Times.Never);
    }

    [Fact]
    [Trait("TestType", "Security")]
    [Trait("TestType", "Regression")]
    public async Task Confirm2FA_ShouldRejectInvalidCodeAndAcceptValidCode()
    {
        var user = CreateUser("confirm-2fa@example.com", "Confirm", "User");
        // Pending enrolment: secret provisioned but 2FA not yet active (the self-lockout fix).
        user.BeginTwoFactorSetup("SECRET");
        var invalid = CreateConfirm2FaFixture(user.Id);
        invalid.Users.Setup(x => x.GetByIdAsync(user.Id, It.IsAny<CancellationToken>())).ReturnsAsync(user);
        invalid.TwoFactorService.Setup(x => x.VerifyCodeAsync("SECRET", "000000", It.IsAny<Guid>(), It.IsAny<CancellationToken>())).ReturnsAsync(false);

        var invalidResult = await invalid.Handler.Handle(
            new Confirm2FACommand { Code = "000000" },
            CancellationToken.None);

        Assert.True(invalidResult.IsFailure);
        Assert.Equal("INVALID_2FA_CODE", invalidResult.Error!.Code);
        // An invalid code must NOT activate 2FA — the user stays pending.
        Assert.True(user.IsTwoFactorPending);

        var valid = CreateConfirm2FaFixture(user.Id);
        valid.Users.Setup(x => x.GetByIdAsync(user.Id, It.IsAny<CancellationToken>())).ReturnsAsync(user);
        var codes = Enumerable.Range(1, 10).Select(i => $"TESTB-{i:D5}").ToArray();
        valid.Recovery.Setup(x => x.TryConfirmWithRecoveryCodesAsync(user.Id, "SECRET", It.IsAny<CancellationToken>()))
            .ReturnsAsync(codes);
        valid.TwoFactorService.Setup(x => x.VerifyCodeAsync("SECRET", "123456", It.IsAny<Guid>(), It.IsAny<CancellationToken>())).ReturnsAsync(true);

        var validResult = await valid.Handler.Handle(
            new Confirm2FACommand { Code = "123456" },
            CancellationToken.None);

        Assert.True(validResult.IsSuccess);
        Assert.Equal(codes, validResult.Value);
        valid.UnitOfWork.Verify(x => x.SaveChangesAsync(It.IsAny<CancellationToken>()), Times.Never);
        invalid.Recovery.VerifyNoOtherCalls();
    }

    [Fact]
    [Trait("TestType", "Resilience")]
    [Trait("TestType", "Regression")]
    public async Task Confirm2FA_ShouldReturnInternalFailure_WhenDependencyThrows()
    {
        var userId = Guid.NewGuid();
        var fixture = CreateConfirm2FaFixture(userId);
        fixture.Users
            .Setup(x => x.GetByIdAsync(userId, It.IsAny<CancellationToken>()))
            .ThrowsAsync(new InvalidOperationException("repository unavailable"));

        var result = await fixture.Handler.Handle(
            new Confirm2FACommand { Code = "123456" },
            CancellationToken.None);

        Assert.True(result.IsFailure);
        Assert.Equal("CONFIRM_2FA_ERROR", result.Error!.Code);
    }

    [Fact]
    [Trait("TestType", "Unit")]
    [Trait("TestType", "Regression")]
    public void UpdateUserCommandValidator_ShouldValidateNamesAndOptionalProfileUrl()
    {
        var validator = new UpdateUserCommandValidator();

        Assert.True(validator.Validate(new UpdateUserCommand
        {
            FirstName = "Ada",
            LastName = "Lovelace",
            ProfilePictureUrl = "https://example.com/avatar.png"
        }).IsValid);

        var invalid = validator.Validate(new UpdateUserCommand
        {
            FirstName = "Ada123",
            LastName = "",
            ProfilePictureUrl = "ftp://example.com/avatar.png"
        });

        Assert.False(invalid.IsValid);
        Assert.Contains(invalid.Errors, error => error.PropertyName == nameof(UpdateUserCommand.FirstName));
        Assert.Contains(invalid.Errors, error => error.PropertyName == nameof(UpdateUserCommand.LastName));
        Assert.Contains(invalid.Errors, error => error.PropertyName == nameof(UpdateUserCommand.ProfilePictureUrl));

        var tooLong = validator.Validate(new UpdateUserCommand
        {
            FirstName = new string('A', 101),
            LastName = "Lovelace",
            ProfilePictureUrl = new string('a', 501)
        });

        Assert.Contains(tooLong.Errors, error => error.PropertyName == nameof(UpdateUserCommand.FirstName));
        Assert.Contains(tooLong.Errors, error => error.PropertyName == nameof(UpdateUserCommand.ProfilePictureUrl));

        var method = typeof(UpdateUserCommandValidator).GetMethod(
            "BeValidUrl",
            System.Reflection.BindingFlags.Instance | System.Reflection.BindingFlags.NonPublic)!;
        Assert.True((bool)method.Invoke(validator, new object?[] { null })!);
    }

    private static UpdateFixture CreateUpdateFixture(Guid? currentUserId)
    {
        var unitOfWork = new Mock<IAuthUnitOfWork>();
        var users = new Mock<IUserRepository>();
        var currentUser = new Mock<ICurrentUserService>();
        var mapper = new Mock<IMapper>();
        unitOfWork.SetupGet(x => x.Users).Returns(users.Object);
        currentUser.SetupGet(x => x.UserId).Returns(currentUserId);

        return new UpdateFixture(
            unitOfWork,
            users,
            mapper,
            new UpdateUserCommandHandler(
                unitOfWork.Object,
                currentUser.Object,
                mapper.Object,
                Mock.Of<ILogger<UpdateUserCommandHandler>>()));
    }

    private static void SetupDeleteMutation(DeleteFixture fixture, User user) =>
        fixture.UnitOfWork.Setup(x => x.TryDeleteUserAsync(user.Id, user.PasswordHash,
                It.IsAny<Func<User, CancellationToken, Task>>(), It.IsAny<Func<CancellationToken, Task>>(), It.IsAny<CancellationToken>()))
            .Returns(async (Guid _, string _, Func<User, CancellationToken, Task> stageDeletion,
                Func<CancellationToken, Task> beforeCommit, CancellationToken token) =>
            {
                user.MarkAsDeleted(user.Id);
                user.Deactivate(user.Id);
                await stageDeletion(user, token);
                await beforeCommit(token);
                return user;
            });

    private static DeleteFixture CreateDeleteFixture(Guid? currentUserId)
    {
        var unitOfWork = new Mock<IAuthUnitOfWork>();
        var users = new Mock<IUserRepository>();
        var passwordHasher = new Mock<IPasswordHasher>();
        var currentUser = new Mock<ICurrentUserService>();
        var outbox = new Mock<IOutboxRepository>();
        var securityStamp = new Mock<ISecurityStampService>();
        var avatarStorage = new Mock<IAvatarStorage>();
        unitOfWork.SetupGet(x => x.Users).Returns(users.Object);
        currentUser.SetupGet(x => x.UserId).Returns(currentUserId);

        return new DeleteFixture(
            unitOfWork,
            users,
            passwordHasher,
            outbox,
            securityStamp,
            avatarStorage,
            new DeleteUserCommandHandler(
                unitOfWork.Object,
                passwordHasher.Object,
                currentUser.Object,
                outbox.Object,
                securityStamp.Object,
                avatarStorage.Object,
                Mock.Of<ILogger<DeleteUserCommandHandler>>()));
    }

    private static Confirm2FaFixture CreateConfirm2FaFixture(Guid? currentUserId)
    {
        var unitOfWork = new Mock<IAuthUnitOfWork>();
        var users = new Mock<IUserRepository>();
        var twoFactorService = new Mock<ITwoFactorService>();
        var currentUser = new Mock<ICurrentUserService>();
        unitOfWork.SetupGet(x => x.Users).Returns(users.Object);
        currentUser.SetupGet(x => x.UserId).Returns(currentUserId);

        var recovery = new Mock<IRecoveryCodeService>();
        return new Confirm2FaFixture(
            unitOfWork,
            recovery,
            users,
            twoFactorService,
            new Confirm2FACommandHandler(
                unitOfWork.Object,
                twoFactorService.Object,
                currentUser.Object,
                recovery.Object,
                Mock.Of<ILogger<Confirm2FACommandHandler>>()));
    }

    private static User CreateUser(string email, string firstName, string lastName)
    {
        var user = User.Create(Email.Create(email), "hashed-password", firstName, lastName);
        user.VerifyEmail();
        user.ClearDomainEvents();
        return user;
    }

    private sealed record UpdateFixture(
        Mock<IAuthUnitOfWork> UnitOfWork,
        Mock<IUserRepository> Users,
        Mock<IMapper> Mapper,
        UpdateUserCommandHandler Handler);

    private sealed record DeleteFixture(
        Mock<IAuthUnitOfWork> UnitOfWork,
        Mock<IUserRepository> Users,
        Mock<IPasswordHasher> PasswordHasher,
        Mock<IOutboxRepository> Outbox,
        Mock<ISecurityStampService> SecurityStamp,
        Mock<IAvatarStorage> AvatarStorage,
        DeleteUserCommandHandler Handler);

    private sealed record Confirm2FaFixture(
        Mock<IAuthUnitOfWork> UnitOfWork,
        Mock<IRecoveryCodeService> Recovery,
        Mock<IUserRepository> Users,
        Mock<ITwoFactorService> TwoFactorService,
        Confirm2FACommandHandler Handler);
}
