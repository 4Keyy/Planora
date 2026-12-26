namespace Planora.BuildingBlocks.Infrastructure.Configuration;

public static class RedisConfiguration
{
    // Only Realtime historically accepts REDIS_CONNECTION between these two keys.
    public static string? GetConfiguredRedis(this IConfiguration configuration, string? realtimeOverride = null)
        => configuration.GetConnectionString("Redis") ?? realtimeOverride ?? configuration["Redis:Configuration"];
}
