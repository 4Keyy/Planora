using Planora.BuildingBlocks.Infrastructure.Configuration;
using Planora.BuildingBlocks.Infrastructure.Logging;

namespace Planora.BuildingBlocks.Infrastructure.Middleware;

/// <summary>
/// Middleware for setting correlation ID and span ID for distributed tracing.
/// </summary>
public class CorrelationIdMiddleware
{
    private readonly RequestDelegate _next;
    private readonly ILogger<CorrelationIdMiddleware> _logger;

    public CorrelationIdMiddleware(RequestDelegate next, ILogger<CorrelationIdMiddleware> logger)
    {
        _next = next;
        _logger = logger;
    }

    public async Task InvokeAsync(HttpContext context)
    {
        // Direct service requests may not have passed through the gateway.
        const string header = SecurityConstants.SecurityHeaders.CorrelationIdHeader;
        var suppliedId = LogSanitizer.Clean(context.Request.Headers[header].FirstOrDefault());
        var correlationId = suppliedId.Length > 0 ? suppliedId : CorrelationIdContext.GetOrGenerateCorrelationId();

        CorrelationIdContext.SetCorrelationId(correlationId);
        SpanIdContext.SetSpanId(SpanIdContext.GetOrGenerateSpanId());

        // Add to response headers
        context.Response.Headers[header] = correlationId;

        // Set operation from request path
        var operation = GetOperationFromPath(context.Request.Path);
        OperationContext.SetOperation(operation);

        // SECURITY (cs/log-forging): method + path are attacker-controlled — neutralize CR/LF.
        var safeMethod = LogSanitizer.Clean(context.Request.Method);
        var safePath = LogSanitizer.Clean(context.Request.Path.ToString());

        // Log incoming request
        _logger.LogInformation("HTTP {Method} {Path} started", safeMethod, safePath);

        await _next(context);

        // Log response
        _logger.LogInformation("HTTP {Method} {Path} completed with {StatusCode}",
            safeMethod,
            safePath,
            context.Response.StatusCode);
    }

    private string GetOperationFromPath(PathString path)
    {
        var pathValue = path.Value?.TrimStart('/');
        if (string.IsNullOrEmpty(pathValue))
            return "Unknown";

        // Extract operation from path, e.g., /api/users -> users
        var segments = pathValue.Split('/', StringSplitOptions.RemoveEmptyEntries);
        return segments.Length > 1 ? segments[1] : segments.FirstOrDefault() ?? "Unknown";
    }
}

/// <summary>
/// Extension methods for adding correlation ID middleware.
/// </summary>
public static class CorrelationIdMiddlewareExtensions
{
    public static IApplicationBuilder UseCorrelationId(this IApplicationBuilder builder)
    {
        return builder.UseMiddleware<CorrelationIdMiddleware>();
    }
}