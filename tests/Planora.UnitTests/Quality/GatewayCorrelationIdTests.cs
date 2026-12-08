using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.Logging.Abstractions;
using Planora.ApiGateway.Middleware;

namespace Planora.UnitTests.Quality;

public class GatewayCorrelationIdTests
{
    [Theory]
    [InlineData(null, null)]
    [InlineData("", null)]
    [InlineData("  ", null)]
    [InlineData("order-42", "order-42")]
    [InlineData("  order  42 ", "order 42")]
    public async Task NextMiddlewareReceivesTheSameIdAsTheResponse(string? incoming, string? expected)
    {
        const string header = "X-Correlation-ID";
        var context = new DefaultHttpContext();
        if (incoming is not null)
            context.Request.Headers[header] = incoming;

        string? forwarded = null;
        var middleware = new CorrelationIdMiddleware(next =>
        {
            forwarded = Assert.Single(next.Request.Headers[header]);
            Assert.Equal(next.Items[header], forwarded);
            return Task.CompletedTask;
        }, NullLogger<CorrelationIdMiddleware>.Instance);

        await middleware.InvokeAsync(context);

        Assert.Equal(Assert.Single(context.Response.Headers[header]), forwarded);
        if (expected is null)
            Assert.True(Guid.TryParseExact(forwarded, "N", out _));
        else
            Assert.Equal(expected, forwarded);
    }
}
