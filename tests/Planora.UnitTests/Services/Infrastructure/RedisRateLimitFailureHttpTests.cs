using System.Net;
using System.Text.Encodings.Web;
using System.Text.Json;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Hosting.Server.Features;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;
using Moq;
using Planora.BuildingBlocks.Infrastructure.Extensions;
using Planora.BuildingBlocks.Infrastructure.Middleware;
using RedisRateLimiting;
using StackExchange.Redis;
using RateLimits = Planora.BuildingBlocks.Infrastructure.Extensions.ServiceCollectionExtensions;

namespace Planora.UnitTests.Services.Infrastructure;

public sealed class RedisRateLimitFailureHttpTests
{
    [Theory]
    [InlineData(0)]
    [InlineData(17)]
    [InlineData(60)]
    public async Task RedisRejection_UsesTheStoredExpiryForTheResponse(int seconds)
    {
        // The fixed-window Lua script returns { current, expires_at, allowed }.
        // A false Lua value is represented by a null bulk reply.
        var database = new Mock<IDatabase>();
        database.Setup(db => db.ScriptEvaluateAsync(It.IsAny<LuaScript>(), It.IsAny<object>(),
            It.IsAny<CommandFlags>())).ReturnsAsync(() => RedisResult.Create(new RedisValue[]
            {
                RateLimits.GlobalPermitsPerMinute, DateTimeOffset.UtcNow.ToUnixTimeSeconds() + seconds, RedisValue.Null
            }));
        var redis = new Mock<IConnectionMultiplexer>();
        redis.SetupGet(connection => connection.IsConnected).Returns(true);
        redis.Setup(connection => connection.GetDatabase(It.IsAny<int>(), It.IsAny<object>())).Returns(database.Object);

        var services = new ServiceCollection();
        services.AddSingleton(redis.Object);
        services.AddConfiguredRateLimiting(new ConfigurationBuilder().AddInMemoryCollection(
            new Dictionary<string, string?> { ["RateLimiting:Backend"] = "Redis" }).Build());
        await using var provider = services.BuildServiceProvider();
        using var limiter = provider.GetRequiredService<IOptions<RateLimiterOptions>>().Value.GlobalLimiter!;
        var context = new DefaultHttpContext { RequestServices = provider };
        context.Response.Body = new MemoryStream();
        using var lease = await limiter.AcquireAsync(context);
        Assert.False(lease.IsAcquired);
        await RateLimits.WriteRateLimitRejectionAsync(context, lease);
        Assert.Equal(429, context.Response.StatusCode);
        var retry = int.Parse(context.Response.Headers.RetryAfter.ToString(), System.Globalization.CultureInfo.InvariantCulture);
        // Redis still rejects at expires_at. The first admissible second is expires_at + 1.
        Assert.True(lease.TryGetMetadata(RateLimitMetadataName.RetryAfter, out var remaining));
        Assert.InRange(remaining, seconds, seconds + 1);
        Assert.Equal(remaining + 1, retry);
        context.Response.Body.Position = 0;
        using var body = await JsonDocument.ParseAsync(context.Response.Body);
        Assert.Equal(retry, body.RootElement.GetProperty("retryAfter").GetInt32());
    }

    [Fact]
    public async Task CachedPartition_SkipsDisconnectedCommandsAndResumesOnTheSameConnection()
    {
        var database = new Mock<IDatabase>();
        database.Setup(db => db.ScriptEvaluateAsync(It.IsAny<LuaScript>(), It.IsAny<object>(),
            It.IsAny<CommandFlags>())).ReturnsAsync(() => RedisResult.Create(new RedisValue[]
            {
                1, DateTimeOffset.UtcNow.ToUnixTimeSeconds() + 60, 1
            }));
        var redis = new Mock<IConnectionMultiplexer>();
        var connected = true;
        redis.SetupGet(connection => connection.IsConnected).Returns(() => connected);
        redis.Setup(connection => connection.GetDatabase(It.IsAny<int>(), It.IsAny<object>())).Returns(database.Object);

        var services = new ServiceCollection();
        services.AddSingleton(redis.Object);
        services.AddConfiguredRateLimiting(new ConfigurationBuilder().AddInMemoryCollection(
            new Dictionary<string, string?> { ["RateLimiting:Backend"] = "Redis" }).Build());
        await using var provider = services.BuildServiceProvider();
        using var limiter = provider.GetRequiredService<IOptions<RateLimiterOptions>>().Value.GlobalLimiter!;
        var context = new DefaultHttpContext { RequestServices = provider };
        using var first = await limiter.AcquireAsync(context);
        Assert.True(first.IsAcquired);

        connected = false;
        await Assert.ThrowsAsync<RedisConnectionException>(async () => await limiter.AcquireAsync(context));

        connected = true;
        using var next = await limiter.AcquireAsync(context);
        Assert.True(next.IsAcquired);
        database.Verify(db => db.ScriptEvaluateAsync(It.IsAny<LuaScript>(), It.IsAny<object>(),
            It.IsAny<CommandFlags>()), Times.Exactly(2));
    }

    [Theory]
    [InlineData("disconnected", false, HttpStatusCode.ServiceUnavailable, "INFRASTRUCTURE.EXTERNAL_SERVICE_UNAVAILABLE")]
    [InlineData("disconnected", true, HttpStatusCode.ServiceUnavailable, "INFRASTRUCTURE.EXTERNAL_SERVICE_UNAVAILABLE")]
    [InlineData("connection", false, HttpStatusCode.ServiceUnavailable, "INFRASTRUCTURE.EXTERNAL_SERVICE_UNAVAILABLE")]
    [InlineData("connection", true, HttpStatusCode.ServiceUnavailable, "INFRASTRUCTURE.EXTERNAL_SERVICE_UNAVAILABLE")]
    [InlineData("timeout", false, HttpStatusCode.ServiceUnavailable, "INFRASTRUCTURE.TIMEOUT")]
    [InlineData("timeout", true, HttpStatusCode.ServiceUnavailable, "INFRASTRUCTURE.TIMEOUT")]
    [InlineData("server", false, HttpStatusCode.InternalServerError, "SYSTEM.UNEXPECTED_EXCEPTION")]
    [InlineData("command", false, HttpStatusCode.InternalServerError, "SYSTEM.UNEXPECTED_EXCEPTION")]
    public async Task RedisLimiterFailure_IsFailClosedWithTypedHttpStatus_AfterAuthenticationFailure(
        string failure, bool allowAnonymous, HttpStatusCode expectedStatus, string expectedCode)
    {
        const string sensitiveDiagnostic = "synthetic-private-redis-host:6379 synthetic-private-diagnostic";
        Exception error = failure switch
        {
            "connection" or "disconnected" => new RedisConnectionException(ConnectionFailureType.SocketFailure, sensitiveDiagnostic),
            "timeout" => new RedisTimeoutException(sensitiveDiagnostic, CommandStatus.Sent),
            "server" => new RedisServerException(sensitiveDiagnostic),
            "command" => new RedisCommandException(sensitiveDiagnostic),
            _ => throw new ArgumentOutOfRangeException(nameof(failure))
        };
        var database = new Mock<IDatabase>();
        database.Setup(db => db.ScriptEvaluateAsync(It.IsAny<string>(), It.IsAny<RedisKey[]>(),
                It.IsAny<RedisValue[]>(), It.IsAny<CommandFlags>())).ThrowsAsync(error);
        database.Setup(db => db.ScriptEvaluateAsync(It.IsAny<byte[]>(), It.IsAny<RedisKey[]>(),
                It.IsAny<RedisValue[]>(), It.IsAny<CommandFlags>())).ThrowsAsync(error);
        database.Setup(db => db.ScriptEvaluateAsync(It.IsAny<LuaScript>(), It.IsAny<object>(),
                It.IsAny<CommandFlags>())).ThrowsAsync(error);
        database.Setup(db => db.ScriptEvaluateAsync(It.IsAny<LoadedLuaScript>(), It.IsAny<object>(),
                It.IsAny<CommandFlags>())).ThrowsAsync(error);
        var redis = new Mock<IConnectionMultiplexer>();
        redis.SetupGet(connection => connection.IsConnected).Returns(failure != "disconnected");
        redis.Setup(connection => connection.GetDatabase(It.IsAny<int>(), It.IsAny<object>())).Returns(database.Object);

        var builder = WebApplication.CreateBuilder(new WebApplicationOptions { EnvironmentName = "Testing" });
        builder.Configuration.Sources.Clear();
        builder.Configuration.AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["RateLimiting:Backend"] = "Redis",
            ["RateLimiting:Scope"] = "synthetic-outage-http"
        });
        builder.Logging.ClearProviders();
        builder.WebHost.UseUrls("http://127.0.0.1:0");
        builder.Services.AddSingleton(redis.Object);
        builder.Services.AddConfiguredRateLimiting(builder.Configuration);
        builder.Services.AddAuthentication("SyntheticBearer")
            .AddScheme<AuthenticationSchemeOptions, RejectedAuthenticationHandler>("SyntheticBearer", _ => { });
        builder.Services.AddAuthorization();

        await using var app = builder.Build();
        app.UseRouting();
        app.UseEnhancedGlobalExceptionHandling();
        app.UseAuthentication();
        app.UseRateLimiter();
        app.UseAuthorization();
        var endpointCalls = 0;
        var endpoint = app.MapGet("/synthetic-resource", () =>
        {
            Interlocked.Increment(ref endpointCalls);
            return Results.Ok(new { data = "must never be returned during limiter failure" });
        });
        if (allowAnonymous)
            endpoint.AllowAnonymous();
        else
            endpoint.RequireAuthorization();

        await app.StartAsync();
        try
        {
            var addresses = app.Services.GetRequiredService<Microsoft.AspNetCore.Hosting.Server.IServer>()
                .Features.Get<IServerAddressesFeature>()!;
            using var client = new HttpClient
            {
                BaseAddress = new Uri(Assert.Single(addresses.Addresses)), Timeout = TimeSpan.FromSeconds(10)
            };
            var response = await client.GetAsync("/synthetic-resource");
            var body = await response.Content.ReadAsStringAsync();

            if (failure == "disconnected")
                Assert.Empty(database.Invocations);
            else
                Assert.Contains(database.Invocations, invocation => invocation.Method.Name == nameof(IDatabase.ScriptEvaluateAsync));
            Assert.Equal(expectedStatus, response.StatusCode);
            Assert.Equal(0, endpointCalls);
            using var json = JsonDocument.Parse(body);
            Assert.False(json.RootElement.GetProperty("success").GetBoolean());
            Assert.Equal(expectedCode, json.RootElement.GetProperty("error").GetProperty("code").GetString());
            Assert.DoesNotContain(sensitiveDiagnostic, body);
            Assert.DoesNotContain("StackExchange.Redis", body);
            Assert.DoesNotContain("must never be returned", body);
        }
        finally
        {
            await app.StopAsync();
        }
    }

    private sealed class RejectedAuthenticationHandler(
        IOptionsMonitor<AuthenticationSchemeOptions> options, ILoggerFactory logger, UrlEncoder encoder)
        : AuthenticationHandler<AuthenticationSchemeOptions>(options, logger, encoder)
    {
        protected override Task<AuthenticateResult> HandleAuthenticateAsync() =>
            Task.FromResult(AuthenticateResult.Fail("Synthetic security-stamp lookup failure"));
    }
}
