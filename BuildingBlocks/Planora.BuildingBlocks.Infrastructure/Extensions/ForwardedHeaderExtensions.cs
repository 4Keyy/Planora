using System.Net;
using System.Net.Sockets;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.HttpOverrides;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;

namespace Planora.BuildingBlocks.Infrastructure.Extensions;

public static class ForwardedHeaderExtensions
{
    private const string Key = "ForwardedHeaders:KnownProxies";

    /// <summary>Validate the entire list before registering one-hop forwarding.</summary>
    public static bool AddPlanoraForwardedHeaders(
        this IServiceCollection services, IConfiguration configuration, bool includeLoopback = false)
    {
        var section = configuration.GetSection(Key);
        if (section.Value is not null)
            throw new InvalidOperationException($"{Key} must be a numbered array of individual IP addresses.");

        var proxies = new HashSet<IPAddress>();
        foreach (var entry in section.GetChildren())
        {
            var raw = entry.Value;
            if (!uint.TryParse(entry.Key, out _) || string.IsNullOrWhiteSpace(raw) ||
                raw != raw.Trim() || raw.StartsWith('[') || !IPAddress.TryParse(raw, out var address) ||
                (address.AddressFamily == AddressFamily.InterNetwork && address.ToString() != raw))
            {
                throw new InvalidOperationException(
                    $"{Key} contains an invalid entry. Use a single IPv4 or IPv6 address per index, without CIDR or port.");
            }
            proxies.Add(address);
        }

        if (proxies.Count == 0 && !includeLoopback) return false;

        services.Configure<ForwardedHeadersOptions>(options =>
        {
            options.ForwardedHeaders = ForwardedHeaders.XForwardedFor |
                ForwardedHeaders.XForwardedProto | ForwardedHeaders.XForwardedHost;
            options.ForwardLimit = 1;
            // Auth accepts its local gateway via the framework loopback defaults.
            // The public gateway trusts only the explicitly configured peers.
            if (!includeLoopback)
            {
                options.KnownProxies.Clear();
                options.KnownIPNetworks.Clear();
            }
            foreach (var proxy in proxies) options.KnownProxies.Add(proxy);
        });
        return true;
    }
}
