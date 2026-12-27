using System.Reflection;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging.Abstractions;
using Moq;
using Planora.Auth.Application.Common.Interfaces;
using Planora.Auth.Application.Features.Friendships.Commands.RemoveFriend;
using Planora.Auth.Application.Features.Users.Commands.DeleteUser;
using Planora.Auth.Application.Features.Users.Handlers.DeleteUser;
using Planora.Auth.Domain.Entities;
using Planora.Auth.Domain.Enums;
using Planora.Auth.Domain.Repositories;
using Planora.Auth.Domain.ValueObjects;
using Planora.Auth.Infrastructure;
using Planora.Auth.Infrastructure.Persistence;
using Planora.BuildingBlocks.Application.Messaging;
using Planora.BuildingBlocks.Application.Messaging.Events;
using Planora.BuildingBlocks.Application.Outbox;
using Planora.BuildingBlocks.Domain.Interfaces;
using Planora.BuildingBlocks.Infrastructure.Outbox;
using Planora.UnitTests.BuildingBlocks.Retention.Postgres;

namespace Planora.UnitTests.Services.AuthApi.Infrastructure;

[Trait("TestType", "Integration")]
[Trait("TestType", "Security")]
public sealed class AuthDeletionOutboxTests
{
    [Fact]
    public void AuthInfrastructure_RegistersCanonicalOutboxWithScopedContextAndImmediateDispatch()
    {
        var services = new ServiceCollection();
        services.AddAuthInfrastructure(Configuration("Host=localhost;Database=unused;Username=postgres"));

        Assert.Contains(services, descriptor => descriptor.ServiceType == typeof(IOutboxRepository)
            && descriptor.ImplementationType == typeof(Planora.BuildingBlocks.Infrastructure.Persistence.OutboxRepository<AuthDbContext>)
            && descriptor.Lifetime == ServiceLifetime.Scoped);
        Assert.Contains(services, descriptor => descriptor.ServiceType == typeof(OutboxSignal)
            && descriptor.Lifetime == ServiceLifetime.Singleton);
        Assert.Contains(services, descriptor => descriptor.ServiceType == typeof(OutboxNotifyInterceptor)
            && descriptor.Lifetime == ServiceLifetime.Scoped);
        Assert.Contains(services, descriptor => descriptor.ServiceType == typeof(IHostedService)
            && descriptor.ImplementationType == typeof(OutboxProcessor));
    }

    [PostgresFact]
    public async Task SecurityStampFailure_RollsBackDeletionAndCleanupEvent_AndRetainsAvatar()
    {
        await using var database = await TemporaryDatabase.CreateAsync();
        await using var fixture = new Fixture(database);
        await fixture.SeedAsync();
        fixture.SecurityStamp.Setup(x => x.SetStampAsync(fixture.UserId, It.IsAny<CancellationToken>()))
            .ThrowsAsync(new IOException("Redis unavailable"));

        await using (var scope = fixture.Services.CreateAsyncScope())
        {
            var context = scope.ServiceProvider.GetRequiredService<AuthDbContext>();
            Assert.Same(context, scope.ServiceProvider.GetRequiredService<DbContext>());
            var options = scope.ServiceProvider.GetRequiredService<DbContextOptions<AuthDbContext>>();
            Assert.Contains(options.FindExtension<CoreOptionsExtension>()!.Interceptors!, interceptor => interceptor is OutboxNotifyInterceptor);
            await Assert.ThrowsAsync<IOException>(() => fixture.Handler(scope.ServiceProvider).Handle(
                new DeleteUserCommand { Password = "valid-test-password" }, CancellationToken.None));
        }

        await using var verification = fixture.Services.CreateAsyncScope();
        var saved = verification.ServiceProvider.GetRequiredService<AuthDbContext>();
        var user = await saved.Users.IgnoreQueryFilters().SingleAsync(x => x.Id == fixture.UserId);
        Assert.False(user.IsDeleted);
        Assert.True(user.IsActive);
        Assert.Empty(await saved.OutboxMessages.ToListAsync());
        fixture.Avatars.Verify(x => x.DeleteAsync(fixture.UserId, It.IsAny<CancellationToken>()), Times.Never);
        fixture.EventBus.Verify(x => x.PublishAsync(It.IsAny<UserDeletedIntegrationEvent>(), It.IsAny<CancellationToken>()), Times.Never);
    }

    [PostgresFact]
    public async Task CancellationDuringStampWrite_RollsBackDeletionWithoutAvatarCleanup()
    {
        await using var database = await TemporaryDatabase.CreateAsync();
        await using var fixture = new Fixture(database);
        await fixture.SeedAsync();
        using var request = new CancellationTokenSource();
        fixture.SecurityStamp.Setup(x => x.SetStampAsync(fixture.UserId, request.Token))
            .Callback(request.Cancel)
            .ThrowsAsync(new OperationCanceledException(request.Token));

        await using (var scope = fixture.Services.CreateAsyncScope())
        {
            await Assert.ThrowsAnyAsync<OperationCanceledException>(() => fixture.Handler(scope.ServiceProvider).Handle(
                new DeleteUserCommand { Password = "valid-test-password" }, request.Token));
        }

        await using var verification = fixture.Services.CreateAsyncScope();
        var saved = verification.ServiceProvider.GetRequiredService<AuthDbContext>();
        Assert.False(await saved.Users.IgnoreQueryFilters()
            .Where(x => x.Id == fixture.UserId).Select(x => x.IsDeleted).SingleAsync());
        Assert.Empty(await saved.OutboxMessages.ToListAsync());
        fixture.Avatars.Verify(x => x.DeleteAsync(fixture.UserId, It.IsAny<CancellationToken>()), Times.Never);
    }

    [PostgresFact]
    public async Task CancellationAfterDeletionCommit_DoesNotCancelAvatarCleanup()
    {
        await using var database = await TemporaryDatabase.CreateAsync();
        await using var fixture = new Fixture(database);
        await fixture.SeedAsync();
        using var request = new CancellationTokenSource();
        fixture.DomainEvents.Setup(x => x.DispatchAsync(It.IsAny<IDomainEvent>(), It.IsAny<CancellationToken>()))
            .Callback(request.Cancel).Returns(Task.CompletedTask);
        bool? cleanupCancelled = null;
        fixture.Avatars.Setup(x => x.DeleteAsync(fixture.UserId, It.IsAny<CancellationToken>()))
            .Callback<Guid, CancellationToken>((_, token) => cleanupCancelled = token.IsCancellationRequested)
            .Returns(Task.CompletedTask);

        await using (var scope = fixture.Services.CreateAsyncScope())
        {
            var result = await fixture.Handler(scope.ServiceProvider).Handle(
                new DeleteUserCommand { Password = "valid-test-password" }, request.Token);
            Assert.True(result.IsSuccess);
        }

        Assert.True(request.IsCancellationRequested);
        await using var verification = fixture.Services.CreateAsyncScope();
        var saved = verification.ServiceProvider.GetRequiredService<AuthDbContext>();
        Assert.True(await saved.Users.IgnoreQueryFilters()
            .Where(x => x.Id == fixture.UserId).Select(x => x.IsDeleted).SingleAsync());
        Assert.Single(await saved.OutboxMessages.ToListAsync());
        fixture.Avatars.Verify(x => x.DeleteAsync(fixture.UserId, It.IsAny<CancellationToken>()), Times.Once);
        Assert.False(cleanupCancelled);
    }

    [PostgresFact]
    public async Task BrokerFailure_DoesNotFailDeletion_AndProcessorRetriesPersistedCleanupEvent()
    {
        await using var database = await TemporaryDatabase.CreateAsync();
        await using var fixture = new Fixture(database);
        await fixture.SeedAsync();
        fixture.EventBus.Setup(x => x.PublishAsync(It.IsAny<UserDeletedIntegrationEvent>(), It.IsAny<CancellationToken>()))
            .ThrowsAsync(new IOException("Broker unavailable"));

        await using (var scope = fixture.Services.CreateAsyncScope())
        {
            var result = await fixture.Handler(scope.ServiceProvider).Handle(
                new DeleteUserCommand { Password = "valid-test-password" }, CancellationToken.None);
            Assert.True(result.IsSuccess);
        }

        fixture.EventBus.Verify(x => x.PublishAsync(It.IsAny<UserDeletedIntegrationEvent>(), It.IsAny<CancellationToken>()), Times.Never);
        await ProcessOnePassAsync(fixture.Services);

        Guid messageId;
        Guid eventId;
        await using (var verification = fixture.Services.CreateAsyncScope())
        {
            var context = verification.ServiceProvider.GetRequiredService<AuthDbContext>();
            var message = await context.OutboxMessages.SingleAsync();
            messageId = message.Id;
            Assert.Equal(typeof(UserDeletedIntegrationEvent).AssemblyQualifiedName, message.Type);
            var payload = JsonSerializer.Deserialize<UserDeletedIntegrationEvent>(message.Content)!;
            eventId = payload.Id;
            Assert.NotEqual(Guid.Empty, eventId);
            Assert.Equal(fixture.UserId, payload.UserId);
            Assert.Equal(fixture.UserEmail, payload.Email);
            Assert.Equal(OutboxMessageStatus.Pending, message.Status);
            Assert.Equal(1, message.RetryCount);
            Assert.NotNull(message.NextRetryUtc);
            Assert.Null(message.ProcessedOnUtc);
            Assert.True(await context.Users.IgnoreQueryFilters().Where(x => x.Id == fixture.UserId).Select(x => x.IsDeleted).SingleAsync());
        }

        fixture.EventBus.Setup(x => x.PublishAsync(It.IsAny<UserDeletedIntegrationEvent>(), It.IsAny<CancellationToken>()))
            .Returns(Task.CompletedTask);
        await ProcessOnePassAsync(fixture.Services);
        fixture.EventBus.Verify(x => x.PublishAsync(It.IsAny<UserDeletedIntegrationEvent>(), It.IsAny<CancellationToken>()), Times.Once);

        await using (var retryDue = fixture.Services.CreateAsyncScope())
        {
            var context = retryDue.ServiceProvider.GetRequiredService<AuthDbContext>();
            var message = await context.OutboxMessages.SingleAsync();
            context.Entry(message).Property(nameof(OutboxMessage.NextRetryUtc)).CurrentValue = DateTime.UtcNow.AddSeconds(-1);
            await context.SaveChangesAsync();
        }
        await ProcessOnePassAsync(fixture.Services);

        await using var finalVerification = fixture.Services.CreateAsyncScope();
        var delivered = await finalVerification.ServiceProvider.GetRequiredService<AuthDbContext>().OutboxMessages.SingleAsync();
        Assert.Equal(messageId, delivered.Id);
        Assert.Equal(OutboxMessageStatus.Processed, delivered.Status);
        Assert.NotNull(delivered.ProcessedOnUtc);
        fixture.EventBus.Verify(x => x.PublishAsync(
            It.Is<UserDeletedIntegrationEvent>(e => e.Id == eventId && e.UserId == fixture.UserId && e.Email == fixture.UserEmail),
            It.IsAny<CancellationToken>()), Times.Exactly(2));
    }

    [PostgresFact]
    public async Task RejectedOutboxInsert_RollsBackDeletion_WithoutExternalSideEffects()
    {
        await using var database = await TemporaryDatabase.CreateAsync();
        await using var fixture = new Fixture(database);
        await fixture.SeedAsync();
        await using (var scope = fixture.Services.CreateAsyncScope())
        {
            var context = scope.ServiceProvider.GetRequiredService<AuthDbContext>();
            await context.Database.ExecuteSqlRawAsync("""
                ALTER TABLE "OutboxMessages" ADD CONSTRAINT reject_cleanup
                CHECK ("Type" NOT LIKE '%UserDeletedIntegrationEvent%')
                """);

            await Assert.ThrowsAsync<DbUpdateException>(() => fixture.Handler(scope.ServiceProvider).Handle(
                new DeleteUserCommand { Password = "valid-test-password" }, CancellationToken.None));
        }

        await using var verification = fixture.Services.CreateAsyncScope();
        var saved = verification.ServiceProvider.GetRequiredService<AuthDbContext>();
        var user = await saved.Users.SingleAsync(x => x.Id == fixture.UserId);
        Assert.False(user.IsDeleted);
        Assert.True(user.IsActive);
        Assert.Empty(await saved.OutboxMessages.ToListAsync());
        fixture.SecurityStamp.Verify(x => x.SetStampAsync(It.IsAny<Guid>(), It.IsAny<CancellationToken>()), Times.Never);
        fixture.Avatars.Verify(x => x.DeleteAsync(It.IsAny<Guid>(), It.IsAny<CancellationToken>()), Times.Never);
    }

    [PostgresFact]
    public async Task RemovalCommitsBothDirectionsAndRetriesOneCleanupAfterBrokerFailure()
    {
        await using var database = await TemporaryDatabase.CreateAsync();
        await using var fixture = new Fixture(database);
        await fixture.SeedAsync();
        var friendId = await SeedReciprocalFriendsAsync(fixture);
        fixture.EventBus.Setup(x => x.PublishAsync(It.IsAny<FriendshipRemovedIntegrationEvent>(), It.IsAny<CancellationToken>()))
            .ThrowsAsync(new IOException("Broker unavailable"));
        await using (var scope = fixture.Services.CreateAsyncScope())
        {
            var handler = ActivatorUtilities.CreateInstance<RemoveFriendCommandHandler>(scope.ServiceProvider);
            var result = await handler.Handle(new RemoveFriendCommand(friendId), CancellationToken.None);
            Assert.True(result.IsSuccess);
        }

        fixture.EventBus.Verify(x => x.PublishAsync(It.IsAny<FriendshipRemovedIntegrationEvent>(),
            It.IsAny<CancellationToken>()), Times.Never);
        await using (var verify = fixture.Services.CreateAsyncScope())
        {
            var context = verify.ServiceProvider.GetRequiredService<AuthDbContext>();
            Assert.Equal(2, await context.Friendships.CountAsync(f => f.Status == FriendshipStatus.Removed));
            Assert.Equal(1, await context.Friendships.CountAsync(f => f.Status == FriendshipStatus.Rejected));
            var repository = verify.ServiceProvider.GetRequiredService<IFriendshipRepository>();
            Assert.False(await repository.AreFriendsAsync(fixture.UserId, friendId));
            Assert.Empty(await repository.GetFriendIdsAsync(friendId));
            var repeated = await ActivatorUtilities.CreateInstance<RemoveFriendCommandHandler>(verify.ServiceProvider)
                .Handle(new RemoveFriendCommand(friendId), CancellationToken.None);
            Assert.Equal("NOT_FRIENDS", repeated.Error?.Code);
        }

        await ProcessOnePassAsync(fixture.Services);
        Guid eventId;
        await using (var retry = fixture.Services.CreateAsyncScope())
        {
            var context = retry.ServiceProvider.GetRequiredService<AuthDbContext>();
            var message = await context.OutboxMessages.SingleAsync();
            Assert.Equal(OutboxMessageStatus.Pending, message.Status);
            Assert.Equal(1, message.RetryCount);
            Assert.NotNull(message.NextRetryUtc);
            var payload = JsonSerializer.Deserialize<FriendshipRemovedIntegrationEvent>(message.Content)!;
            Assert.Equal(fixture.UserId, payload.UserId);
            Assert.Equal(friendId, payload.FriendId);
            eventId = payload.Id;
            context.Entry(message).Property(nameof(OutboxMessage.NextRetryUtc)).CurrentValue = DateTime.UtcNow.AddSeconds(-1);
            await context.SaveChangesAsync();
        }

        fixture.EventBus.Setup(x => x.PublishAsync(It.IsAny<FriendshipRemovedIntegrationEvent>(),
            It.IsAny<CancellationToken>())).Returns(Task.CompletedTask);
        await ProcessOnePassAsync(fixture.Services);
        await ProcessOnePassAsync(fixture.Services);
        await using var final = fixture.Services.CreateAsyncScope();
        var delivered = await final.ServiceProvider.GetRequiredService<AuthDbContext>().OutboxMessages.SingleAsync();
        Assert.Equal(OutboxMessageStatus.Processed, delivered.Status);
        fixture.EventBus.Verify(x => x.PublishAsync(It.Is<FriendshipRemovedIntegrationEvent>(e => e.Id == eventId),
            It.IsAny<CancellationToken>()), Times.Exactly(2));
    }

    [PostgresFact]
    public async Task ConcurrentReciprocalRemovalsCommitOnlyOneCleanup()
    {
        await using var database = await TemporaryDatabase.CreateAsync();
        await using var fixture = new Fixture(database);
        await fixture.SeedAsync();
        var friendId = await SeedReciprocalFriendsAsync(fixture);
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(30));
        var bothStaged = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var arrivals = 0;

        async Task<bool> RemoveAsync(Guid caller, Guid other)
        {
            await using var scope = fixture.Services.CreateAsyncScope();
            var services = scope.ServiceProvider;
            var outbox = services.GetRequiredService<IOutboxRepository>();
            var gate = new Mock<IOutboxRepository>(MockBehavior.Strict);
            gate.Setup(x => x.StageAsync(It.IsAny<OutboxMessage>(), timeout.Token))
                .Returns(async (OutboxMessage message, CancellationToken token) =>
                {
                    await outbox.StageAsync(message, token);
                    if (Interlocked.Increment(ref arrivals) == 2)
                        bothStaged.TrySetResult();
                    await bothStaged.Task.WaitAsync(token);
                });

            var handler = new RemoveFriendCommandHandler(
                services.GetRequiredService<IFriendshipRepository>(), services.GetRequiredService<IAuthUnitOfWork>(),
                Mock.Of<ICurrentUserService>(x => x.UserId == caller), gate.Object,
                NullLogger<RemoveFriendCommandHandler>.Instance);
            var result = await handler.Handle(new RemoveFriendCommand(other), timeout.Token);
            return result.IsSuccess;
        }

        var results = await Task.WhenAll(RemoveAsync(fixture.UserId, friendId), RemoveAsync(friendId, fixture.UserId));
        Assert.Equal(2, arrivals);
        Assert.Single(results, committed => committed);
        await using var verify = fixture.Services.CreateAsyncScope();
        var saved = verify.ServiceProvider.GetRequiredService<AuthDbContext>();
        Assert.Equal(2, await saved.Friendships.CountAsync(f => f.Status == FriendshipStatus.Removed));
        Assert.Single(await saved.OutboxMessages.ToListAsync());
    }

    [PostgresFact]
    public async Task RejectedFriendshipOutboxInsertRollsBackBothDirections()
    {
        await using var database = await TemporaryDatabase.CreateAsync();
        await using var fixture = new Fixture(database);
        await fixture.SeedAsync();
        var friendId = await SeedReciprocalFriendsAsync(fixture);
        await using (var scope = fixture.Services.CreateAsyncScope())
        {
            var context = scope.ServiceProvider.GetRequiredService<AuthDbContext>();
            await context.Database.ExecuteSqlRawAsync("""
                ALTER TABLE "OutboxMessages" ADD CONSTRAINT reject_removal
                CHECK ("Type" NOT LIKE '%FriendshipRemovedIntegrationEvent%')
                """);
            var handler = ActivatorUtilities.CreateInstance<RemoveFriendCommandHandler>(scope.ServiceProvider);
            var result = await handler.Handle(new RemoveFriendCommand(friendId), CancellationToken.None);
            Assert.Equal("REMOVE_FAILED", result.Error?.Code);
        }

        await using var verify = fixture.Services.CreateAsyncScope();
        var saved = verify.ServiceProvider.GetRequiredService<AuthDbContext>();
        Assert.Equal(2, await saved.Friendships.CountAsync(f => f.Status == FriendshipStatus.Accepted));
        Assert.Empty(await saved.OutboxMessages.ToListAsync());
        fixture.EventBus.Verify(x => x.PublishAsync(It.IsAny<FriendshipRemovedIntegrationEvent>(),
            It.IsAny<CancellationToken>()), Times.Never);
    }

    private static async Task<Guid> SeedReciprocalFriendsAsync(Fixture fixture)
    {
        await using var scope = fixture.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<AuthDbContext>();
        var friend = User.Create(Email.Create("friend@example.test"), "test-hash", "Friend", "Test");
        friend.ClearDomainEvents();
        db.Users.Add(friend);
        var incoming = Friendship.Create(friend.Id, fixture.UserId);
        incoming.Accept(fixture.UserId);
        var outgoing = Friendship.Create(fixture.UserId, friend.Id);
        outgoing.Accept(friend.Id);
        var rejected = Friendship.Create(friend.Id, fixture.UserId);
        rejected.Reject(fixture.UserId);
        db.Friendships.AddRange(incoming, outgoing, rejected);
        await db.SaveChangesAsync();
        return friend.Id;
    }

    private static IConfiguration Configuration(string connectionString) => new ConfigurationBuilder()
        .AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["ConnectionStrings:AuthDatabase"] = connectionString,
            ["ConnectionStrings:Redis"] = "127.0.0.1:1,abortConnect=false,connectTimeout=1,syncTimeout=1,connectRetry=0",
            ["JwtSettings:Secret"] = new string('x', 48),
            ["JwtSettings:Issuer"] = "Planora.Test",
            ["JwtSettings:Audience"] = "Planora.Test",
            ["IsDevelopment"] = "true",
        }).Build();

    // Exercise one deterministic pass of the production processor without starting RabbitMQ's
    // separate hosted connection manager or waiting for its five-second background polling loop.
    private static async Task ProcessOnePassAsync(IServiceProvider services)
    {
        using var processor = new OutboxProcessor(services, NullLogger<OutboxProcessor>.Instance);
        var method = typeof(OutboxProcessor).GetMethod("ProcessOutboxMessagesAsync", BindingFlags.Instance | BindingFlags.NonPublic)!;
        await (Task<int>)method.Invoke(processor, [CancellationToken.None])!;
    }

    private sealed class Fixture : IAsyncDisposable
    {
        private readonly User _user;
        public ServiceProvider Services { get; }
        public Guid UserId => _user.Id;
        public string UserEmail => _user.Email.Value;
        public Mock<ISecurityStampService> SecurityStamp { get; } = new();
        public Mock<IAvatarStorage> Avatars { get; } = new();
        public Mock<IEventBus> EventBus { get; } = new();
        public Mock<IDomainEventDispatcher> DomainEvents { get; } = new();

        public Fixture(TemporaryDatabase database)
        {
            _user = User.Create(Email.Create($"outbox-{Guid.NewGuid():N}@example.test"), "test-hash", "Outbox", "Test");
            _user.VerifyEmail();
            _user.ClearDomainEvents();
            var configuration = Configuration(database.ConnectionString);
            var services = new ServiceCollection();
            services.AddLogging();
            services.AddSingleton(configuration);
            services.AddSingleton(DomainEvents.Object);
            services.AddAuthInfrastructure(configuration);
            services.AddSingleton(SecurityStamp.Object);
            services.AddSingleton(Avatars.Object);
            services.AddSingleton(EventBus.Object);
            services.AddSingleton(Mock.Of<ICurrentUserService>(x => x.UserId == _user.Id));
            services.AddSingleton(Mock.Of<IPasswordHasher>(x => x.VerifyPassword("valid-test-password", _user.PasswordHash) == true));
            Services = services.BuildServiceProvider(validateScopes: true);
        }

        public async Task SeedAsync()
        {
            await using var scope = Services.CreateAsyncScope();
            var context = scope.ServiceProvider.GetRequiredService<AuthDbContext>();
            await context.Database.EnsureCreatedAsync();
            context.Users.Add(_user);
            await context.SaveChangesAsync();
        }

        public DeleteUserCommandHandler Handler(IServiceProvider services) => new(
            services.GetRequiredService<IAuthUnitOfWork>(),
            services.GetRequiredService<IPasswordHasher>(),
            services.GetRequiredService<ICurrentUserService>(),
            services.GetRequiredService<IOutboxRepository>(),
            SecurityStamp.Object,
            Avatars.Object,
            NullLogger<DeleteUserCommandHandler>.Instance);

        public ValueTask DisposeAsync() => Services.DisposeAsync();
    }
}
