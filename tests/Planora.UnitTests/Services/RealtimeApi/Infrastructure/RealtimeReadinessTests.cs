using System.Net;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Diagnostics.HealthChecks;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;
using Moq;
using Planora.BuildingBlocks.Infrastructure.Extensions;
using Planora.BuildingBlocks.Infrastructure.Messaging;
using Planora.Realtime.Infrastructure;
using Planora.UnitTests.BuildingBlocks.Retention.Postgres;

namespace Planora.UnitTests.Services.RealtimeApi.Infrastructure;

[Trait("TestType", "Integration")]
public sealed class RealtimeReadinessTests
{
    [Theory]
    [InlineData(null, false)]
    [InlineData("  ", false)]
    [InlineData("Host=unused.invalid;Database=synthetic", true)]
    public void OnlyConfiguredDatabaseGatesTraffic(string? connectionString, bool durable)
    {
        using var provider = CreateProvider(connectionString);
        var checks = provider.GetRequiredService<IOptions<HealthCheckServiceOptions>>().Value.Registrations;
        Assert.DoesNotContain(checks, check => check.Tags.Contains(HealthCheckExtensions.LiveTag));
        var broker = Assert.Single(checks, check => check.Name == "rabbitmq");
        Assert.Equal(HealthStatus.Degraded, broker.FailureStatus);
        var ready = checks.Where(check => check.Tags.Contains(HealthCheckExtensions.ReadyTag));
        if (durable)
        {
            var database = Assert.Single(ready);
            Assert.Equal("realtime-dbcontext", database.Name);
            Assert.Equal(HealthStatus.Unhealthy, database.FailureStatus);
        }
        else
        {
            Assert.Empty(ready);
            Assert.DoesNotContain(checks, check => check.Name == "realtime-dbcontext");
        }
    }

    [PostgresFact]
    public async Task LosingDurableStoreHoldsTrafficButKeepsProcessLive()
    {
        string connectionString;
        await using (var database = await TemporaryDatabase.CreateAsync())
        {
            connectionString = database.ConnectionString;
            await AssertProbesAsync(connectionString, HttpStatusCode.OK, "Degraded");
        }

        // The server is still up but the configured database no longer exists.
        await AssertProbesAsync(connectionString, HttpStatusCode.ServiceUnavailable, "Unhealthy");
    }

    private static ServiceProvider CreateProvider(string? connectionString)
    {
        var configuration = new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["ConnectionStrings:RealtimeDatabase"] = connectionString
        }).Build();
        var services = new ServiceCollection();
        services.AddLogging();
        services.AddRealtimeInfrastructure(configuration);
        services.AddSingleton(Mock.Of<IRabbitMqConnectionManager>());
        return services.BuildServiceProvider();
    }

    private static async Task AssertProbesAsync(string connectionString, HttpStatusCode expectedReady, string aggregate)
    {
        await using var provider = CreateProvider(connectionString);
        var builder = WebApplication.CreateBuilder(new WebApplicationOptions { EnvironmentName = "Testing" });
        builder.Configuration.Sources.Clear();
        builder.Configuration.AddInMemoryCollection();
        builder.Logging.ClearProviders();
        builder.WebHost.UseUrls("http://127.0.0.1:0");
        // Use the real probes without starting session monitoring or retention workers.
        builder.Services.AddSingleton(provider.GetRequiredService<HealthCheckService>());
        await using var app = builder.Build();
        app.MapPlanoraHealthEndpoints();
        await app.StartAsync();
        try
        {
            using var client = new HttpClient { BaseAddress = new Uri(Assert.Single(app.Urls)) };
            using var live = await client.GetAsync("/health/live");
            using var ready = await client.GetAsync("/health/ready");
            using var report = await client.GetAsync("/health");
            Assert.Equal(HttpStatusCode.OK, live.StatusCode);
            Assert.Equal(expectedReady, ready.StatusCode);
            Assert.True(ready.Headers.CacheControl?.NoStore);
            Assert.Equal(expectedReady, report.StatusCode);
            Assert.Equal(aggregate, await report.Content.ReadAsStringAsync());
        }
        finally
        {
            await app.StopAsync();
        }
    }
}
