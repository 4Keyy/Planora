using Planora.BuildingBlocks.Infrastructure.Configuration;
using Planora.BuildingBlocks.Domain.Interfaces;
using Planora.BuildingBlocks.Application.Context;
using Planora.BuildingBlocks.Application.Outbox;
using Planora.BuildingBlocks.Infrastructure.Grpc;
using Planora.BuildingBlocks.Infrastructure.Persistence;
using Planora.GrpcContracts;
using Planora.Messaging.Application.Services;
using Planora.Messaging.Application.Features.Chats;
using Planora.Messaging.Domain;
using Planora.Messaging.Infrastructure.Persistence;
using Planora.Messaging.Infrastructure.Services;
using Planora.BuildingBlocks.Infrastructure.Extensions;
using Planora.BuildingBlocks.Infrastructure.Retention;
using Planora.BuildingBlocks.Infrastructure.Retention.Policies;

namespace Planora.Messaging.Infrastructure
{
    public static class DependencyInjection
    {
        public static IServiceCollection AddMessagingInfrastructure(
            this IServiceCollection services,
            IConfiguration configuration)
        {
            var connectionString = ConfigurationValidator.GetRequiredDatabaseConnection(configuration, "MessagingDatabase");

            services.AddDbContext<MessagingDbContext>(options =>
                options.UseNpgsql(connectionString, npgsqlOptions =>
                {
                    npgsqlOptions.EnableRetryOnFailure(
                        maxRetryCount: 3,
                        maxRetryDelay: TimeSpan.FromSeconds(5),
                        errorCodesToAdd: null);
                })
                    .EnableSensitiveDataLogging(false));

            // Register MessagingDbContext as DbContext for the shared OutboxProcessor.
            services.AddScoped<DbContext>(sp => sp.GetRequiredService<MessagingDbContext>());

            // Repositories & Unit of Work
            services.AddScoped<IUnitOfWork, UnitOfWork>();
            services.AddScoped<IMessageRepository, MessageRepository>();
            services.AddScoped<IOutboxRepository, OutboxRepository<MessagingDbContext>>();

            // Outbox Processor — ships the message NotificationEvent to RabbitMQ (INV-COMM-3) instead of
            // SendMessageHandler publishing straight to the broker, so a notification survives a broker blip.
            services.AddSingleton<Planora.BuildingBlocks.Infrastructure.Outbox.OutboxSignal>();
            services.AddHostedService<Planora.BuildingBlocks.Infrastructure.Outbox.OutboxProcessor>();

            // Retention: purge processed outbox/inbox rows past their configured window. Safety-gated
            // (advisory lock + tripwire) and on by default (RetentionOptions).
            services.AddRetention(configuration)
                .AddRetentionPolicy<ProcessedMessagePurgePolicy>()
                .AddRetentionPolicy<Retention.MessageRetentionPurgePolicy>();

            // Services
            services.AddHttpContextAccessor();
            services.AddScoped<ICurrentUserContext, Planora.BuildingBlocks.Infrastructure.Context.CurrentUserContext>();
            services.AddSingleton<ServiceKeyClientInterceptor>();
            var authGrpcUrl = configuration["GrpcServices:AuthApi"]
                ?? configuration["Services:Auth:Url"]
                ?? "http://localhost:5031";
            services.AddGrpcClient<AuthService.AuthServiceClient>(options =>
                    options.Address = new Uri(authGrpcUrl))
                .AddInterceptor<ServiceKeyClientInterceptor>();
            services.AddScoped<IFriendshipService, FriendshipGrpcService>();
            var todoGrpcUrl = configuration["GrpcServices:TodoApi"]
                ?? configuration["Services:Todo:Url"]
                ?? "http://localhost:5101";
            services.AddGrpcClient<TodoService.TodoServiceClient>(options =>
                    options.Address = new Uri(todoGrpcUrl))
                .AddInterceptor<ServiceKeyClientInterceptor>();
            services.AddDataProtection();
            services.AddSingleton(TimeProvider.System);
            services.AddScoped<IDirectChatAccess, DirectChatAccess>();
            services.AddScoped<IDirectChatStore, DirectChatStore>();
            services.AddScoped<ChatUserDeletedConsumer>();

            services.AddHealthChecks()
                .AddDbContextCheck<MessagingDbContext>(
                    "messaging-dbcontext", tags: new[] { HealthCheckExtensions.ReadyTag });

            return services;
        }
    }
}
