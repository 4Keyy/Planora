using Planora.BuildingBlocks.Infrastructure;
using Planora.BuildingBlocks.Infrastructure.Configuration;
using Planora.BuildingBlocks.Infrastructure.Extensions;
using Planora.BuildingBlocks.Infrastructure.Filters;
using Planora.BuildingBlocks.Infrastructure.Grpc;
using Planora.BuildingBlocks.Infrastructure.Logging;
using Planora.BuildingBlocks.Infrastructure.Middleware;
using Planora.BuildingBlocks.Infrastructure.Persistence;
using Planora.BuildingBlocks.Infrastructure.Resilience;
using Planora.BuildingBlocks.Infrastructure.Security;
using StackExchange.Redis;
using Planora.Messaging.Api.Grpc;
using Planora.Messaging.Application;
using Planora.BuildingBlocks.Application.Messaging;
using Planora.BuildingBlocks.Application.Messaging.Events;
using Planora.Messaging.Infrastructure.Services;
using Planora.Messaging.Infrastructure.Persistence;
using Serilog;
using Serilog.Events;
using Microsoft.AspNetCore.Authentication.JwtBearer;
using Microsoft.IdentityModel.Tokens;
using System.IdentityModel.Tokens.Jwt;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Diagnostics.HealthChecks;
using Microsoft.AspNetCore.Diagnostics.HealthChecks;
using Npgsql;

namespace Planora.Messaging.Api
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
                title: "Planora Messaging API",
                description: "Direct messages between users; messaging outbox/inbox for cross-service delivery.");
        }

        public static async Task Main(string[] args)
        {
            var builder = WebApplication.CreateBuilder(args);

            // ✨ Enterprise-Grade Unified Serilog Configuration
            builder.ConfigureEnterpriseLogging("messaging-api");

            // OpenTelemetry — traces + metrics. No-op when OTEL_EXPORTER_OTLP_ENDPOINT is unset.
            builder.Services.AddPlanoraTelemetry(builder.Configuration, defaultServiceName: "MessagingService");

            builder.Services.AddAuthentication(JwtBearerDefaults.AuthenticationScheme)
                .AddJwtBearer(options =>
                {
                    var secret = builder.Configuration["JwtSettings:Secret"];
                    if (string.IsNullOrWhiteSpace(secret) || secret.Length < 32)
                        throw new InvalidOperationException("JwtSettings:Secret must be at least 32 characters long.");
                    var issuer = builder.Configuration["JwtSettings:Issuer"];
                    var audience = builder.Configuration["JwtSettings:Audience"];
                    options.RequireHttpsMetadata = !builder.Environment.IsDevelopment();
                    options.TokenValidationParameters = new TokenValidationParameters
                    {
                        ValidateIssuer = true,
                        ValidIssuer = issuer,
                        ValidateAudience = true,
                        ValidAudience = audience,
                        ValidateLifetime = true,
                        ValidateIssuerSigningKey = true,
                        IssuerSigningKey = new SymmetricSecurityKey(System.Text.Encoding.UTF8.GetBytes(secret!)),
                        ClockSkew = TimeSpan.FromSeconds(SecurityConstants.SecurityPolicies.TokenClockSkewSeconds),
                        NameClaimType = "sub"
                    };
                    options.Events = new JwtBearerEvents
                    {
                        OnTokenValidated = async context =>
                        {
                            // SECURITY: reject tokens issued before the user's last password change.
                            var redis = context.HttpContext.RequestServices.GetService<IConnectionMultiplexer>();
                            if (await SecurityStampValidator.IsTokenRevokedAsync(redis, context.Principal))
                            {
                                context.Fail("Token revoked by a security event");
                            }
                        }
                    };
                });

            builder.Services.AddAuthorization();

            // Messaging Application (MediatR behaviors, validators, AutoMapper profiles)
            builder.Services.AddMessagingApplication();

            // BuildingBlocks Infrastructure (Redis, RabbitMQ, Caching)
            builder.Services.AddBuildingBlocksInfrastructure(builder.Configuration, "MessagingDatabase");

            // Messaging Infrastructure (DbContext, Repositories, Services, JWT)
            builder.Services.AddMessagingInfrastructure(builder.Configuration);

            // JWT already configured above (lines 31-48) - do not duplicate

            // API Filters
            builder.Services.AddApiFilters();

            // Response Compression
            builder.Services.AddConfiguredResponseCompression();

            // Rate Limiting
            builder.Services.AddConfiguredRateLimiting(builder.Configuration);

            // CORS — always use explicit origin list; AllowAnyOrigin is incompatible with withCredentials
            builder.Services.AddCors(options =>
            {
                var origins = builder.Configuration.GetSection("Cors:AllowedOrigins").Get<string[]>() ?? Array.Empty<string>();
                options.AddPolicy("AllowConfigured", policy =>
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
                options.EnableDetailedErrors = builder.Configuration.GetValue<bool>("Grpc:EnableDetailedErrors", false);
                options.MaxReceiveMessageSize = 4 * 1024 * 1024;
                options.MaxSendMessageSize = 4 * 1024 * 1024;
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
                    var connectionString = builder.Configuration.GetConnectionString("MessagingDatabase");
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
                    var db = provider.GetRequiredService<MessagingDbContext>();
                    var migrationRetries = 0;
                    const int maxMigrationRetries = 5;

                    while (migrationRetries < maxMigrationRetries)
                    {
                        try
                        {
                            await MessagingDatabaseStartup.EnsureReadyAsync(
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

                    await provider.GetRequiredService<IEventBus>()
                        .SubscribeAsync<UserDeletedIntegrationEvent, ChatUserDeletedConsumer>(
                            "messaging.user-deleted", app.Lifetime.ApplicationStopping);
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
                app.UseCors("AllowConfigured");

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

                // Swagger UI in Development / Staging only
                app.UsePlanoraSwagger(app.Environment, documentTitle: "Planora Messaging API");

                // Routes
                app.MapControllers();
                app.MapGrpcService<MessagingGrpcService>();

                // Health Checks — /health/live, /health/ready, /health (aggregate)
                app.MapPlanoraHealthEndpoints();

                var appLogger = app.Services.GetRequiredService<ILogger<Program>>();
                appLogger.LogInformation("🚀 MessagingApi started successfully");
                await app.RunAsync();
            }
            catch (Exception ex)
            {
                Log.Fatal(ex, "❌ MessagingApi terminated unexpectedly");
                Environment.Exit(1);
            }
            finally
            {
                await Log.CloseAndFlushAsync();
            }
        }
    }
}
