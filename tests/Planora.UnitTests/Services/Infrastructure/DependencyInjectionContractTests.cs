using AutoMapper;
using FluentValidation;
using Grpc.AspNetCore.Server;
using Planora.Auth.Application.Common.Interfaces;
using Planora.Auth.Application.Common.Options;
using Planora.Auth.Application.Features.Authentication.Commands.ResetPassword;
using Planora.Auth.Application.Features.Authentication.Validators.ResetPassword;
using Planora.Auth.Infrastructure;
using Planora.Auth.Infrastructure.Persistence;
using Planora.Auth.Infrastructure.Persistence.Repositories;
using Planora.Auth.Infrastructure.Services.Authentication;
using Planora.Auth.Infrastructure.Services.Common;
using Planora.Auth.Infrastructure.Services.Messaging;
using Planora.BuildingBlocks.Infrastructure.Messaging;
using Planora.Auth.Infrastructure.Services.Security;
using Planora.Auth.Infrastructure.Security;
using Planora.Auth.Domain.Repositories;
using Planora.BuildingBlocks.Application.Behaviors;
using Planora.BuildingBlocks.Application.Services;
using Planora.BuildingBlocks.Application.Context;
using Planora.BuildingBlocks.Application.Messaging;
using Planora.BuildingBlocks.Application.Outbox;
using Planora.BuildingBlocks.Infrastructure.Persistence;
using Planora.BuildingBlocks.Infrastructure.Services;
using Planora.Category.Domain.Repositories;
using Planora.Category.Infrastructure;
using Planora.Category.Infrastructure.Persistence;
using Planora.Category.Infrastructure.Persistence.Repositories;
using Planora.Realtime.Application.Interfaces;
using Planora.Realtime.Infrastructure.Services;
using Planora.Todo.Application.Interfaces;
using Planora.Todo.Application.Services;
using Planora.Todo.Domain.Entities;
using Planora.Todo.Domain.Repositories;
using Planora.Todo.Infrastructure;
using Planora.Todo.Infrastructure.Persistence;
using Planora.Todo.Infrastructure.Persistence.Repositories;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Microsoft.EntityFrameworkCore;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Authentication.JwtBearer;
using Microsoft.Extensions.Caching.StackExchangeRedis;
using Microsoft.Extensions.Options;
using StackExchange.Redis;
using AuthCurrentUserService = Planora.Auth.Application.Common.Interfaces.ICurrentUserService;
using AuthCurrentUserServiceImpl = Planora.Auth.Infrastructure.Services.Common.CurrentUserService;
using AuthDateTimeService = Planora.Auth.Application.Common.Interfaces.IDateTime;
using AuthDomainEventDispatcher = Planora.BuildingBlocks.Application.Messaging.IDomainEventDispatcher;
using AuthUnitOfWork = Planora.Auth.Domain.Repositories.IAuthUnitOfWork;
using AuthUnitOfWorkImpl = Planora.Auth.Infrastructure.Persistence.AuthUnitOfWork;
using CategoryEntity = Planora.Category.Domain.Entities.Category;
using CategoryUserDeletedEventConsumer = Planora.Category.Application.Features.IntegrationEvents.UserDeletedEventConsumer;
using CategoryCurrentUserServiceImpl = Planora.BuildingBlocks.Infrastructure.Persistence.CurrentUserService;
// T2.3 — Category now registers the canonical `OutboxRepository<CategoryDbContext>`
// directly. The legacy adapter at `Category.Infrastructure.Persistence.Repositories.OutboxRepository`
// is `[Obsolete]` and no longer wired through DI.
using CategoryOutboxRepository = Planora.BuildingBlocks.Infrastructure.Persistence.OutboxRepository<Planora.Category.Infrastructure.Persistence.CategoryDbContext>;
using CategoryRepositoryInterface = Planora.BuildingBlocks.Domain.Interfaces.IRepository<Planora.Category.Domain.Entities.Category>;
using GenericTodoRepository = Planora.BuildingBlocks.Domain.Interfaces.IRepository<Planora.Todo.Domain.Entities.TodoItem>;
using MediatR;
using Moq;
using RealtimeDependencyInjection = Planora.Realtime.Infrastructure.DependencyInjection;
using TodoCurrentUserContext = Planora.BuildingBlocks.Application.Context.ICurrentUserContext;
using TodoCurrentUserContextImpl = Planora.BuildingBlocks.Infrastructure.Context.CurrentUserContext;
using TodoCategoryDeletedEventHandler = Planora.Todo.Application.Features.Todos.Events.CategoryDeletedEventHandler;
using TodoUnitOfWork = Planora.BuildingBlocks.Domain.Interfaces.IUnitOfWork;
using TodoUnitOfWorkImpl = Planora.Todo.Infrastructure.Persistence.Repositories.TodoUnitOfWork;
using TodoUserDeletedEventConsumer = Planora.Todo.Application.Features.IntegrationEvents.UserDeletedEventConsumer;

namespace Planora.UnitTests.Services.Infrastructure;

public class DependencyInjectionContractTests
{
    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    [Trait("TestType", "Integration")]
    [Trait("TestType", "Module")]
    [Trait("TestType", "Security")]
    public void AddAuthInfrastructure_ShouldRegisterSecurityPersistenceMessagingAndHealthServices(bool named)
    {
        const string redisEndpoint = "127.0.0.1:1,abortConnect=false,connectRetry=0,connectTimeout=100,syncTimeout=100";
        var services = new ServiceCollection();
        services.AddLogging();
        services.AddSingleton(Mock.Of<AuthDomainEventDispatcher>());

        services.AddAuthInfrastructure(CreateConfiguration(new Dictionary<string, string?>
        {
            ["ConnectionStrings:AuthDatabase"] = "Host=postgres;Port=5432;Database=auth;Username=postgres;Password=secret",
            ["ConnectionStrings:Redis"] = named ? redisEndpoint : null,
            ["Redis:Configuration"] = named ? "127.0.0.1:2,connectRetry=0,connectTimeout=100" : redisEndpoint,
            ["JwtSettings:Secret"] = new string('a', 48),
            ["JwtSettings:Issuer"] = "Planora.Auth",
            ["JwtSettings:Audience"] = "Planora.Clients",
            ["Grpc:EnableDetailedErrors"] = "true",
            ["IsDevelopment"] = "true",
            ["Frontend:BaseUrl"] = "http://localhost:3000",
            ["RabbitMq:HostName"] = "rabbitmq",
            ["RabbitMq:UserName"] = "guest",
            ["RabbitMq:Password"] = "guest"
        }));

        Assert.Contains(services, descriptor => descriptor.ServiceType == typeof(AuthDbContext));
        AssertScoped<AuthUnitOfWork, AuthUnitOfWorkImpl>(services);
        AssertScoped<IUserRepository, UserRepository>(services);
        AssertScoped<IFriendshipRepository, FriendshipRepository>(services);
        AssertScoped<IRefreshTokenRepository, RefreshTokenRepository>(services);
        AssertScoped<ILoginHistoryRepository, LoginHistoryRepository>(services);
        AssertScoped<IPasswordHistoryRepository, PasswordHistoryRepository>(services);
        AssertScoped<ITokenService, TokenService>(services);
        AssertScoped<IPasswordHasher, PasswordHasher>(services);
        AssertScoped<IPasswordValidator, PasswordValidator>(services);
        AssertScoped<ITwoFactorService, TwoFactorService>(services);
        AssertScoped<ITokenBlacklistService, TokenBlacklistService>(services);
        AssertScoped<AuthCurrentUserService, AuthCurrentUserServiceImpl>(services);
        AssertScoped<AuthDateTimeService, DateTimeService>(services);
        AssertScoped<IEmailService, EmailService>(services);
        AssertScoped<IEmailMessageSender, SmtpEmailMessageSender>(services);
        Assert.Contains(services, descriptor => descriptor.ServiceType == typeof(IConnectionMultiplexer)
            && descriptor.Lifetime == ServiceLifetime.Singleton);
        Assert.Contains(services, descriptor => descriptor.ServiceType == typeof(IHostedService)
            && descriptor.ImplementationType == typeof(RabbitMqStartupHostedService));

        using var provider = services.BuildServiceProvider();
        var frontendOptions = provider.GetRequiredService<Microsoft.Extensions.Options.IOptions<FrontendOptions>>().Value;
        Assert.Equal("http://localhost:3000", frontendOptions.BaseUrl);
        var emailOptions = provider.GetRequiredService<IOptions<EmailOptions>>().Value;
        Assert.Equal(EmailOptions.LogProvider, emailOptions.Provider);
        Assert.Equal("smtp.gmail.com", emailOptions.SmtpHost);
        Assert.Same(
            provider.GetRequiredService<AuthDbContext>(),
            provider.GetRequiredService<IApplicationDbContext>());

        var redisOptions = provider.GetRequiredService<IOptions<RedisCacheOptions>>().Value;
        Assert.Equal(redisEndpoint, redisOptions.Configuration);
        Assert.Equal("PlanoraAuth:TokenBlacklist:", redisOptions.InstanceName);

        var grpcOptions = provider.GetRequiredService<IOptions<GrpcServiceOptions>>().Value;
        Assert.True(grpcOptions.EnableDetailedErrors);
        Assert.Equal(4 * 1024 * 1024, grpcOptions.MaxReceiveMessageSize);
        Assert.Equal(4 * 1024 * 1024, grpcOptions.MaxSendMessageSize);

        var authenticationOptions = provider.GetRequiredService<IOptions<AuthenticationOptions>>().Value;
        Assert.Equal(JwtBearerDefaults.AuthenticationScheme, authenticationOptions.DefaultAuthenticateScheme);
        Assert.Equal(JwtBearerDefaults.AuthenticationScheme, authenticationOptions.DefaultChallengeScheme);

        var jwtOptions = provider.GetRequiredService<IOptionsMonitor<JwtBearerOptions>>()
            .Get(JwtBearerDefaults.AuthenticationScheme);
        Assert.True(jwtOptions.SaveToken);
        Assert.False(jwtOptions.RequireHttpsMetadata);
        Assert.True(jwtOptions.TokenValidationParameters.ValidateIssuerSigningKey);
        Assert.Equal("Planora.Auth", jwtOptions.TokenValidationParameters.ValidIssuer);
        Assert.Equal("Planora.Clients", jwtOptions.TokenValidationParameters.ValidAudience);
        Assert.Equal(
            TimeSpan.FromSeconds(Planora.BuildingBlocks.Infrastructure.Configuration.SecurityConstants.SecurityPolicies.TokenClockSkewSeconds),
            jwtOptions.TokenValidationParameters.ClockSkew);
        Assert.IsType<RabbitMqConnectionManager>(provider.GetRequiredService<IRabbitMqConnectionManager>());
    }

    [Fact]
    [Trait("TestType", "Integration")]
    [Trait("TestType", "Regression")]
    public void AddAuthInfrastructure_ShouldFailFastWhenAuthDatabaseConnectionIsMissing()
    {
        var services = new ServiceCollection();

        var exception = Assert.Throws<InvalidOperationException>(() =>
            services.AddAuthInfrastructure(CreateConfiguration(new Dictionary<string, string?>
            {
                ["ConnectionStrings:Redis"] = "redis:6379,password=secret,abortConnect=false",
                ["JwtSettings:Secret"] = new string('a', 48),
                ["JwtSettings:Issuer"] = "Planora.Auth",
                ["JwtSettings:Audience"] = "Planora.Clients"
            })));

        Assert.Contains("AuthDatabase", exception.Message, StringComparison.Ordinal);
    }

    [Fact]
    [Trait("TestType", "Integration")]
    [Trait("TestType", "Resilience")]
    [Trait("TestType", "Regression")]
    public void AddAuthInfrastructure_RedisFactory_ShouldReturnDisconnectedMultiplexer_WhenLoopbackRedisIsUnavailable()
    {
        var services = new ServiceCollection();
        services.AddLogging();
        services.AddSingleton(Mock.Of<AuthDomainEventDispatcher>());

        services.AddAuthInfrastructure(CreateConfiguration(new Dictionary<string, string?>
        {
            ["ConnectionStrings:AuthDatabase"] = "Host=postgres;Port=5432;Database=auth;Username=postgres;Password=secret",
            ["ConnectionStrings:Redis"] = "127.0.0.1:1,abortConnect=false,connectRetry=0,connectTimeout=250,syncTimeout=250",
            ["JwtSettings:Secret"] = new string('a', 48),
            ["JwtSettings:Issuer"] = "Planora.Auth",
            ["JwtSettings:Audience"] = "Planora.Clients",
            ["RabbitMq:HostName"] = "rabbitmq",
            ["RabbitMq:UserName"] = "guest",
            ["RabbitMq:Password"] = "guest"
        }));

        using var provider = services.BuildServiceProvider();
        var elapsed = System.Diagnostics.Stopwatch.StartNew();
        var multiplexer = provider.GetRequiredService<IConnectionMultiplexer>();

        Assert.False(multiplexer.IsConnected);
        Assert.True(elapsed.Elapsed < TimeSpan.FromSeconds(10));
    }

    [Fact]
    [Trait("TestType", "Integration")]
    [Trait("TestType", "Module")]
    public void AddTodoInfrastructure_ShouldRegisterRepositoriesCurrentUserAndGrpcClients()
    {
        var services = new ServiceCollection();

        services.AddTodoInfrastructure(CreateConfiguration(new Dictionary<string, string?>
        {
            ["ConnectionStrings:TodoDatabase"] = "Host=postgres;Port=5432;Database=todo;Username=postgres;Password=secret",
            ["GrpcServices:AuthApi"] = "http://auth-api:80",
            ["GrpcServices:CategoryApi"] = "http://category-api:81"
        }));

        Assert.Contains(services, descriptor => descriptor.ServiceType == typeof(TodoDbContext));
        AssertScoped<TodoUnitOfWork, TodoUnitOfWorkImpl>(services);
        AssertScoped<ITodoRepository, TodoRepository>(services);
        AssertScoped<GenericTodoRepository, TodoRepository>(services);
        AssertScoped<IUserTodoViewPreferenceRepository, UserTodoViewPreferenceRepository>(services);
        AssertScoped<TodoCurrentUserContext, TodoCurrentUserContextImpl>(services);
        // IFriendshipService is the caching decorator over the gRPC client (factory registration),
        // so it has no ImplementationType — assert the concrete inner is scoped and the public
        // service resolves through a scoped factory.
        AssertScoped<Planora.Todo.Infrastructure.Services.FriendshipGrpcService,
            Planora.Todo.Infrastructure.Services.FriendshipGrpcService>(services);
        Assert.Contains(services, d =>
            d.ServiceType == typeof(IFriendshipService)
            && d.Lifetime == ServiceLifetime.Scoped
            && d.ImplementationFactory is not null);
        AssertScoped<ICategoryGrpcClient, Planora.Todo.Infrastructure.Grpc.CategoryGrpcClient>(services);

        using var provider = services.BuildServiceProvider();
        Assert.NotNull(provider.GetRequiredService<DbContextOptions<TodoDbContext>>());
        var context = provider.GetRequiredService<TodoDbContext>();
        Assert.NotNull(context);
        Assert.NotNull(context.TodoItemShares);
    }

    [Theory]
    [InlineData("Auth")]
    [InlineData("Category")]
    [InlineData("Collaboration")]
    [InlineData("Todo")]
    [InlineData("Messaging")]
    public void RequiredServiceDatabase_RejectsMissingAndBlankConnections(string service)
    {
        Func<IServiceCollection, IConfiguration, IServiceCollection> register = service switch
        {
            "Auth" => Planora.Auth.Infrastructure.DependencyInjection.AddAuthInfrastructure,
            "Category" => Planora.Category.Infrastructure.DependencyInjection.AddCategoryInfrastructure,
            "Collaboration" => Planora.Collaboration.Infrastructure.DependencyInjection.AddCollaborationInfrastructure,
            "Todo" => Planora.Todo.Infrastructure.DependencyInjection.AddTodoInfrastructure,
            "Messaging" => Planora.Messaging.Infrastructure.DependencyInjection.AddMessagingInfrastructure,
            _ => throw new ArgumentOutOfRangeException(nameof(service))
        };
        foreach (var value in new[] { null, "", " " })
        {
            var configuration = CreateConfiguration(new Dictionary<string, string?>
            {
                [$"ConnectionStrings:{service}Database"] = value
            });
            var error = Assert.Throws<InvalidOperationException>(() => register(new ServiceCollection(), configuration));
            Assert.Contains($"{service}Database", error.Message);
        }
    }

    [Fact]
    [Trait("TestType", "Integration")]
    [Trait("TestType", "Module")]
    public void AddCategoryInfrastructure_ShouldRegisterRepositoryUnitOfWorkOutboxAndCurrentUser()
    {
        var services = new ServiceCollection();
        services.AddSingleton(Mock.Of<Planora.BuildingBlocks.Application.Messaging.IDomainEventDispatcher>());

        services.AddCategoryInfrastructure(CreateConfiguration(new Dictionary<string, string?>
        {
            ["ConnectionStrings:CategoryDatabase"] = "Host=postgres;Port=5432;Database=category;Username=postgres;Password=secret"
        }));

        Assert.Contains(services, descriptor => descriptor.ServiceType == typeof(CategoryDbContext));
        Assert.Contains(services, descriptor => descriptor.ServiceType == typeof(DbContext)
            && descriptor.Lifetime == ServiceLifetime.Scoped);
        AssertScoped<ICategoryRepository, CategoryRepository>(services);
        AssertScoped<CategoryRepositoryInterface, CategoryRepository>(services);
        AssertScoped<Planora.BuildingBlocks.Domain.Interfaces.IUnitOfWork, UnitOfWork>(services);
        AssertScoped<IOutboxRepository, CategoryOutboxRepository>(services);
        AssertScoped<Planora.BuildingBlocks.Application.Persistence.ICurrentUserService, CategoryCurrentUserServiceImpl>(services);
        Assert.Contains(services, descriptor => descriptor.ServiceType == typeof(IHostedService)
            && descriptor.ImplementationType == typeof(Planora.BuildingBlocks.Infrastructure.Outbox.OutboxProcessor));

        using var provider = services.BuildServiceProvider();
        Assert.NotNull(provider.GetRequiredService<DbContextOptions<CategoryDbContext>>());
        Assert.NotNull(provider.GetRequiredService<CategoryDbContext>());
    }

    [Fact]
    [Trait("TestType", "Integration")]
    [Trait("TestType", "Module")]
    public void ApplicationDependencyInjection_ShouldRegisterMediatRPipelinesValidatorsMapperAndBusinessServices()
    {
        var authServices = new ServiceCollection();
        Planora.Auth.Application.DependencyInjection.AddAuthApplication(authServices);
        AssertApplicationPipeline(authServices);
        Assert.Contains(authServices, descriptor => descriptor.ServiceType == typeof(IValidator<ResetPasswordCommand>)
            && descriptor.ImplementationType == typeof(ResetPasswordCommandValidator));
        Assert.Contains(authServices, descriptor => descriptor.ServiceType == typeof(IMapper));

        var todoServices = new ServiceCollection();
        Planora.Todo.Application.DependencyInjection.AddTodoApplication(todoServices);
        AssertApplicationPipeline(todoServices);
        AssertScoped<TodoCategoryDeletedEventHandler, TodoCategoryDeletedEventHandler>(todoServices);
        AssertScoped<TodoUserDeletedEventConsumer, TodoUserDeletedEventConsumer>(todoServices);
        Assert.Contains(todoServices, descriptor => descriptor.ServiceType == typeof(IMapper));

        var categoryServices = new ServiceCollection();
        Planora.Category.Application.DependencyInjection.AddCategoryApplication(categoryServices);
        AssertApplicationPipeline(categoryServices);
        AssertScoped<CategoryUserDeletedEventConsumer, CategoryUserDeletedEventConsumer>(categoryServices);
        Assert.Contains(categoryServices, descriptor => descriptor.ServiceType == typeof(IMapper));

        var messagingServices = new ServiceCollection();
        Planora.Messaging.Application.DependencyInjection.AddMessagingApplication(messagingServices);
        AssertApplicationPipeline(messagingServices);
        Assert.Contains(messagingServices, descriptor => descriptor.ServiceType == typeof(IMapper));
    }

    [Fact]
    [Trait("TestType", "Integration")]
    [Trait("TestType", "Module")]
    public void AddRealtimeInfrastructure_ShouldRegisterConnectionNotificationEventBusAndConcreteHandlers()
    {
        var services = new ServiceCollection();
        services.AddLogging();

        RealtimeDependencyInjection.AddRealtimeInfrastructure(
            services,
            CreateConfiguration(new Dictionary<string, string?>
            {
                ["RabbitMq:HostName"] = "rabbitmq",
                ["RabbitMq:UserName"] = "guest",
                ["RabbitMq:Password"] = "guest"
            }));

        AssertSingleton<IConnectionManager, ConnectionManager>(services);
        AssertSingleton<INotificationService, NotificationService>(services);
        Assert.Contains(services, descriptor => descriptor.ServiceType == typeof(IRabbitMqConnectionManager)
            && descriptor.Lifetime == ServiceLifetime.Singleton);
        Assert.Contains(services, descriptor => descriptor.ServiceType == typeof(IEventBus)
            && descriptor.Lifetime == ServiceLifetime.Singleton);

        // Regression (notifications silently dropped): integration-event handlers MUST be registered
        // by their CONCRETE type, because RabbitMqEventBus resolves them via GetService(typeof(THandler)).
        // An interface-only registration made GetService(concreteType) return null, so the bus skipped
        // the handler and ACKed the message — nothing was ever persisted or pushed.
        AssertScoped<Planora.Realtime.Application.Handlers.NotificationEventHandler,
            Planora.Realtime.Application.Handlers.NotificationEventHandler>(services);
        AssertScoped<Planora.Realtime.Application.Handlers.RealtimeSyncEventHandler,
            Planora.Realtime.Application.Handlers.RealtimeSyncEventHandler>(services);

        using var provider = services.BuildServiceProvider();
        Assert.IsType<RabbitMqConnectionManager>(provider.GetRequiredService<IRabbitMqConnectionManager>());
        Assert.IsType<RabbitMqEventBus>(provider.GetRequiredService<IEventBus>());
    }

    private static IConfiguration CreateConfiguration(Dictionary<string, string?> values)
    {
        return new ConfigurationBuilder()
            .AddInMemoryCollection(values)
            .Build();
    }

    private static void AssertScoped<TService, TImplementation>(IServiceCollection services)
    {
        Assert.Contains(services, descriptor => descriptor.ServiceType == typeof(TService)
            && descriptor.ImplementationType == typeof(TImplementation)
            && descriptor.Lifetime == ServiceLifetime.Scoped);
    }

    private static void AssertSingleton<TService, TImplementation>(IServiceCollection services)
    {
        Assert.Contains(services, descriptor => descriptor.ServiceType == typeof(TService)
            && descriptor.ImplementationType == typeof(TImplementation)
            && descriptor.Lifetime == ServiceLifetime.Singleton);
    }

    private static void AssertApplicationPipeline(IServiceCollection services)
    {
        // UnhandledExceptionBehavior removed — LoggingBehavior already catches and logs all
        // unhandled exceptions, making the separate UnhandledExceptionBehavior redundant.
        Assert.DoesNotContain(services, descriptor => descriptor.ServiceType == typeof(IPipelineBehavior<,>)
            && descriptor.ImplementationType == typeof(UnhandledExceptionBehavior<,>));
        Assert.Contains(services, descriptor => descriptor.ServiceType == typeof(IPipelineBehavior<,>)
            && descriptor.ImplementationType == typeof(LoggingBehavior<,>));
        Assert.Contains(services, descriptor => descriptor.ServiceType == typeof(IPipelineBehavior<,>)
            && descriptor.ImplementationType == typeof(ValidationBehavior<,>));
        Assert.Contains(services, descriptor => descriptor.ServiceType == typeof(IPipelineBehavior<,>)
            && descriptor.ImplementationType == typeof(PerformanceBehavior<,>));
    }
}
