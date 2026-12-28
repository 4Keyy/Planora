using Planora.BuildingBlocks.Infrastructure;
using Planora.BuildingBlocks.Application.Messaging;
using Planora.BuildingBlocks.Application.Messaging.Events;
using Planora.Category.Application.Features.IntegrationEvents;
using Planora.BuildingBlocks.Infrastructure.Configuration;
using Planora.BuildingBlocks.Infrastructure.Extensions;
using Planora.BuildingBlocks.Infrastructure.Filters;
using Planora.BuildingBlocks.Infrastructure.Grpc;
using Planora.BuildingBlocks.Infrastructure.Middleware;
using Planora.BuildingBlocks.Infrastructure.Logging;
using Planora.BuildingBlocks.Infrastructure.Persistence;
using Planora.BuildingBlocks.Infrastructure.Resilience;
using Planora.Category.Api.Grpc;
using Planora.Category.Application;
using Planora.Category.Infrastructure;
using Planora.Category.Infrastructure.Persistence;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Diagnostics.HealthChecks;
using Npgsql;
using StackExchange.Redis;
using Serilog;

namespace Planora.Category.Api
{
    internal static class SwaggerHostFactory
    {
        public static IHost CreateHost() => PlanoraSwaggerExtensions.CreateDocumentHost<Program>(Program.RegisterHttpApi);
    }

    public class Program
    {
        internal static void RegisterHttpApi(IServiceCollection services)
        {
            services.AddControllers(options =>
            {
                options.Filters.Add<ResultToActionResultFilter>();
            });

            // OpenAPI / Swagger
            services.AddPlanoraSwaggerGen(
                title: "Planora Category API",
                description: "User-owned category CRUD + Category gRPC for cross-service metadata lookup.");
        }

        public static async Task Main(string[] args)
        {
            // ✅ Enable HTTP/2 without TLS for gRPC in Docker
            AppContext.SetSwitch("System.Net.Http.SocketsHttpHandler.Http2UnencryptedSupport", true);

            var builder = WebApplication.CreateBuilder(args);

            // ✨ Enterprise-Grade Unified Serilog Configuration
            builder.ConfigureEnterpriseLogging("category-api");

            // OpenTelemetry — traces + metrics. No-op when OTEL_EXPORTER_OTLP_ENDPOINT is unset.
            builder.Services.AddPlanoraTelemetry(builder.Configuration, defaultServiceName: "CategoryService");

            // Category Application (MediatR behaviors, validators, AutoMapper profiles)
            builder.Services.AddCategoryApplication();

            // BuildingBlocks Infrastructure (Redis, RabbitMQ, Caching)
            builder.Services.AddBuildingBlocksInfrastructure(builder.Configuration, "CategoryDatabase");

            // Category Infrastructure (DbContext, Repositories, Services, JWT)
            builder.Services.AddCategoryInfrastructure(builder.Configuration);

            // ✅ JWT Authentication (Critical для защищенных endpoints)
            builder.Services.AddJwtAuthenticationForConsumer(builder.Configuration);

            // API Filters
            builder.Services.AddApiFilters();

            // Response Compression
            builder.Services.AddConfiguredResponseCompression();

            // Rate Limiting
            builder.Services.AddConfiguredRateLimiting(builder.Configuration);

            // CORS
            builder.Services.AddCors(options =>
            {
                var origins = builder.Configuration.GetSection("Cors:AllowedOrigins").Get<string[]>() ?? Array.Empty<string>();
                var devOrigins = origins.Length > 0
                    ? origins
                    : ["http://localhost:3000", "http://127.0.0.1:3000"];

                options.AddPolicy("AllowAll", policy =>
                    policy.WithOrigins(devOrigins)
                        .AllowAnyMethod()
                        .AllowAnyHeader()
                        .WithExposedHeaders("Retry-After")
                        .AllowCredentials());

                options.AddPolicy("Production", policy =>
                    policy.WithOrigins(origins)
                        .AllowAnyMethod()
                        .AllowAnyHeader()
                        .WithExposedHeaders("Retry-After")
                        .AllowCredentials());
            });

            // gRPC — service-key authentication on inter-service channels
            builder.Services.AddSingleton<ServiceKeyServerInterceptor>();
            builder.Services.AddGrpc(options =>
            {
                options.Interceptors.Add<ServiceKeyServerInterceptor>();
            });

            RegisterHttpApi(builder.Services);

            var app = builder.Build();

            try
            {
                // GRACEFUL STARTUP WITH RETRY
                using (var scope = app.Services.CreateScope())
                {
                    var provider = scope.ServiceProvider;
                    var logger = provider.GetRequiredService<ILogger<Program>>();

                    // Wait for Database
                    logger.LogInformation("🔄 Waiting for database...");
                    var connectionString = builder.Configuration.GetConnectionString("CategoryDatabase");
                    await DependencyWaiter.WaitForPostgresWithDatabaseCreationAsync(
                        connectionString,
                        logger,
                        app.Lifetime.ApplicationStopping);

                    // Wait for Redis
                    logger.LogInformation("🔄 Waiting for Redis...");
                    await DependencyWaiter.WaitForRedisAsync(
                        provider.GetRequiredService<IConnectionMultiplexer>(),
                        logger,
                        app.Lifetime.ApplicationStopping);

                    // Apply pending migrations with retry
                    logger.LogInformation("🔄 Checking and applying pending migrations...");
                    var db = provider.GetRequiredService<CategoryDbContext>();
                    var migrationRetries = 0;
                    const int maxMigrationRetries = 5;

                    while (migrationRetries < maxMigrationRetries)
                    {
                        try
                        {
                            await CategoryDatabaseStartup.EnsureReadyAsync(
                                db,
                                logger,
                                app.Lifetime.ApplicationStopping);
                            break;
                        }
                        catch (OperationCanceledException)
                        {
                            throw;
                        }
                        catch (Exception mex)
                        {
                            migrationRetries++;
                            logger.LogError(mex, "❌ Migration attempt {Attempt}/{Max} failed", migrationRetries, maxMigrationRetries);
                            if (migrationRetries >= maxMigrationRetries)
                            {
                                logger.LogCritical("💥 All migration attempts exhausted — service cannot start in broken state");
                                throw;
                            }
                            await Task.Delay(TimeSpan.FromSeconds(5 * migrationRetries), app.Lifetime.ApplicationStopping);
                        }
                    }

                    // Subscribe to Integration Events
                    logger.LogInformation("🔄 Subscribing to integration events...");
                    var eventBus = provider.GetRequiredService<IEventBus>();
                    await eventBus.SubscribeAsync<UserDeletedIntegrationEvent, UserDeletedEventConsumer>("category.user-deleted", app.Lifetime.ApplicationStopping);
                    logger.LogInformation("✅ Subscribed to UserDeletedIntegrationEvent");
                }

                // MIDDLEWARE PIPELINE
                if (!app.Environment.IsProduction())
                {
                    app.UseDeveloperExceptionPage();
                }
                else
                {
                    app.UseExceptionHandler("/error");
                    app.UseHsts();
                }

                app.ConfigureWebAppLogging();

                // ✨ HTTP Request/Response Logging with Sanitization
                Planora.BuildingBlocks.Infrastructure.Logging.HttpLoggingMiddlewareExtensions.UseHttpLogging(app);

                app.UseResponseCompression();
                app.UseCors(app.Environment.IsDevelopment() ? "AllowAll" : "Production");

                app.UseCorrelationId();
                app.UseEnhancedGlobalExceptionHandling();

                app.UseSecurityHeaders();

                app.UseAuthentication();
                // After authentication: the limiter partitions by the signed-in user. Ahead of it every
                // request looked anonymous and carried the gateway's address, so all users shared one bucket.
                app.UseRateLimiter();
                app.UseAuthorization();

                // Double-submit CSRF check for browser cookie flows. Internal gRPC
                // (application/grpc over HTTP/2) is exempt inside the middleware.
                app.UseCsrfProtection();

                // Swagger UI in Development / Staging only (production never exposes it)
                app.UsePlanoraSwagger(app.Environment, documentTitle: "Planora Category API");

                // Routes
                app.MapControllers();
                app.MapGrpcService<CategoryGrpcService>();

                // Health Checks — /health/live, /health/ready, /health (aggregate)
                app.MapPlanoraHealthEndpoints();

                var appLogger = app.Services.GetRequiredService<ILogger<Program>>();
                appLogger.LogInformation("🚀 CategoryApi started successfully");
                await app.RunAsync();
            }
            catch (Exception ex)
            {
                Log.Fatal(ex, "❌ CategoryApi terminated unexpectedly");
                Environment.Exit(1);
            }
            finally
            {
                await Log.CloseAndFlushAsync();
            }
        }
    }
}
