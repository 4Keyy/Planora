using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.Logging;
using Planora.BuildingBlocks.Infrastructure.Logging;

namespace Planora.ApiGateway.Middleware;

public sealed class CorrelationIdMiddleware
{
    private const string CorrelationIdHeaderName = "X-Correlation-ID";
    private const string CorrelationIdLogPropertyName = "CorrelationId";
    private readonly RequestDelegate _next;
    private readonly ILogger<CorrelationIdMiddleware> _logger;

    public CorrelationIdMiddleware(
        RequestDelegate next,
        ILogger<CorrelationIdMiddleware> logger)
    {
        _next = next;
        _logger = logger;
    }

    public async Task InvokeAsync(HttpContext context)
    {
        var correlationId = GetOrGenerateCorrelationId(context);

        // Add to response headers
        context.Response.Headers[CorrelationIdHeaderName] = correlationId;

        // Add to log context
        using (_logger.BeginScope(new Dictionary<string, object>
        {
            [CorrelationIdLogPropertyName] = correlationId
        }))
        {
            // Store in HttpContext.Items for downstream services
            context.Items[CorrelationIdHeaderName] = correlationId;

            // Downstream services read this header, including when the supplied ID needed normalization.
            context.Request.Headers[CorrelationIdHeaderName] = correlationId;

            await _next(context);
        }
    }

    private static string GetOrGenerateCorrelationId(HttpContext context)
    {
        // Try to get from request headers first.
        // SECURITY (cs/log-forging + response-splitting): the inbound X-Correlation-ID header is
        // attacker-controlled and flows into the response header, the log scope and downstream
        // request headers. Strip CR/LF and control characters here so every consumer receives a
        // single-line, well-behaved value.
        if (context.Request.Headers.TryGetValue(CorrelationIdHeaderName, out var correlationId) &&
            !string.IsNullOrWhiteSpace(correlationId))
        {
            var cleaned = LogSanitizer.Clean(correlationId.ToString());
            if (!string.IsNullOrWhiteSpace(cleaned))
            {
                return cleaned;
            }
        }

        // Generate new correlation ID
        return Guid.NewGuid().ToString("N");
    }
}
