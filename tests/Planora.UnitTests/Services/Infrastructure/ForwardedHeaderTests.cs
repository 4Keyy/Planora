using System.Net;
using System.Security.Claims;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Planora.BuildingBlocks.Infrastructure.Extensions;
using Limits = Planora.BuildingBlocks.Infrastructure.Extensions.ServiceCollectionExtensions;

namespace Planora.UnitTests.Services.Infrastructure;

public sealed class ForwardedHeaderTests
{
    private const string Key = "ForwardedHeaders:KnownProxies";
    private const string Peer = "192.0.2.10";
    private const string Client = "198.51.100.11";

    [Theory]
    [InlineData("")]
    [InlineData("  ")]
    [InlineData("192.0.2.0/24")]
    [InlineData("invalid-proxy")]
    [InlineData("192.0.2.1:8080")]
    [InlineData("10.1")]
    [InlineData(" 192.0.2.10")]
    [InlineData("[2001:db8::1]:443")]
    public void InvalidEntryStopsRegistrationEvenInAMixedList(string invalid)
    {
        foreach (var list in new[] { new[] { invalid }, new[] { Peer, invalid } })
        {
            var services = new ServiceCollection();
            var error = Assert.Throws<InvalidOperationException>(() => services.AddPlanoraForwardedHeaders(Config(list)));
            Assert.Contains(Key, error.Message);
            if (!string.IsNullOrWhiteSpace(invalid)) Assert.DoesNotContain(invalid, error.Message);
        }
    }

    [Fact]
    public void ScalarConfigurationCannotAccidentallyDisableForwarding()
    {
        var config = new ConfigurationBuilder().AddInMemoryCollection(
            new Dictionary<string, string?> { [Key] = Peer }).Build();
        Assert.Throws<InvalidOperationException>(() => new ServiceCollection().AddPlanoraForwardedHeaders(config));
    }

    [Theory]
    [InlineData(null, Peer, false)]
    [InlineData(Peer, Peer, true)]
    [InlineData(Peer, "192.0.2.11", false)]
    [InlineData(Peer, "127.0.0.1", false)]
    [InlineData("2001:db8::1", "2001:db8::1", true)]
    public async Task OnlyConfiguredPeerSuppliesOneHop(string? allowed, string peer, bool trusted)
    {
        var services = new ServiceCollection().AddLogging();
        var enabled = services.AddPlanoraForwardedHeaders(allowed is null ? Config() : Config(allowed));
        Assert.Equal(allowed != null, enabled);
        await using var provider = services.BuildServiceProvider();
        var app = new ApplicationBuilder(provider);
        if (enabled) app.UseForwardedHeaders();
        app.Run(_ => Task.CompletedTask);
        var context = Request(provider, peer, "203.0.113.1, " + Client);
        await app.Build()(context);
        Assert.Equal(trusted ? Client : peer, context.Connection.RemoteIpAddress!.ToString());
        Assert.Equal(trusted ? "https" : "http", context.Request.Scheme);
        Assert.Equal(trusted ? "example.test" : "internal.test", context.Request.Host.Host);
    }

    [Theory]
    [InlineData("127.0.0.1", true)]
    [InlineData("::1", true)]
    [InlineData(Peer, true)]
    [InlineData("192.0.2.11", false)]
    public async Task AuthKeepsItsLocalGatewayAndExplicitPeers(string peer, bool trusted)
    {
        var services = new ServiceCollection().AddLogging();
        Assert.True(services.AddPlanoraForwardedHeaders(Config(Peer), includeLoopback: true));
        await using var provider = services.BuildServiceProvider();
        var app = new ApplicationBuilder(provider);
        app.UseForwardedHeaders();
        app.Run(_ => Task.CompletedTask);
        var context = Request(provider, peer, Client);
        await app.Build()(context);
        Assert.Equal(trusted ? Client : peer, context.Connection.RemoteIpAddress!.ToString());
    }

    [Fact]
    public async Task ClientAllowancesRemainSeparateAndSignedInUsersTakePrecedence()
    {
        var services = new ServiceCollection().AddLogging().AddMetrics();
        Assert.True(services.AddPlanoraForwardedHeaders(Config(Peer)));
        services.AddConfiguredRateLimiting(Config());
        await using var provider = services.BuildServiceProvider();
        var app = new ApplicationBuilder(provider);
        app.UseForwardedHeaders();
        app.UseRateLimiter();
        app.Run(_ => Task.CompletedTask);
        var run = app.Build();
        for (var i = 0; i < Limits.GlobalPermitsPerMinute; i++)
        {
            var first = Request(provider, Peer, Client);
            await run(first);
            Assert.Equal(200, first.Response.StatusCode);
        }
        var over = Request(provider, Peer, Client);
        await run(over);
        Assert.Equal(429, over.Response.StatusCode);
        Assert.True(int.TryParse(over.Response.Headers.RetryAfter, out var seconds));
        Assert.InRange(seconds, 1, 60);

        var second = Request(provider, Peer, "198.51.100.12");
        await run(second);
        Assert.Equal(200, second.Response.StatusCode);
        var user = Request(provider, Peer, Client);
        user.User = new ClaimsPrincipal(new ClaimsIdentity([new Claim("sub", "alice")], "fixture"));
        await run(user);
        Assert.Equal(200, user.Response.StatusCode);
    }

    private static IConfiguration Config(params string[] addresses) => new ConfigurationBuilder()
        .AddInMemoryCollection(addresses.Select((value, i) => new KeyValuePair<string, string?>($"{Key}:{i}", value)))
        .Build();

    private static DefaultHttpContext Request(IServiceProvider services, string peer, string client)
    {
        var context = new DefaultHttpContext { RequestServices = services };
        context.Connection.RemoteIpAddress = IPAddress.Parse(peer);
        context.Request.Scheme = "http";
        context.Request.Host = new HostString("internal.test");
        context.Request.Headers["X-Forwarded-For"] = client;
        context.Request.Headers["X-Forwarded-Host"] = "example.test";
        context.Request.Headers["X-Forwarded-Proto"] = "https";
        return context;
    }
}
