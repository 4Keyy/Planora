using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Routing;
using Microsoft.Extensions.DependencyInjection;
using Planora.Messaging.Api.Controllers;

namespace Planora.UnitTests.Services.MessagingApi;

public sealed class DirectChatRouteTests
{
    [Theory]
    [InlineData("api/v1/chats", "GET")]
    [InlineData("api/v1/chats/{friendId:guid}", "GET")]
    [InlineData("api/v1/chats/{friendId:guid}/context", "GET")]
    [InlineData("api/v1/chats/{friendId:guid}", "POST")]
    [InlineData("api/v1/chats/{friendId:guid}/read", "POST")]
    [InlineData("api/v1/chats/{friendId:guid}/{seq:long}", "DELETE")]
    public async Task Private_routes_require_authentication(string route, string method)
    {
        var builder = WebApplication.CreateEmptyBuilder(new WebApplicationOptions { EnvironmentName = "Testing" });
        builder.WebHost.UseKestrel();
        builder.Services.AddControllers().AddApplicationPart(typeof(MessagesController).Assembly);
        await using var app = builder.Build();
        app.MapControllers();
        var endpoint = Assert.Single(((IEndpointRouteBuilder)app).DataSources.SelectMany(s => s.Endpoints)
            .OfType<RouteEndpoint>(), e => e.RoutePattern.RawText == route &&
                e.Metadata.GetRequiredMetadata<IHttpMethodMetadata>().HttpMethods.Contains(method));
        Assert.NotNull(endpoint.Metadata.GetMetadata<IAuthorizeData>());
        Assert.Null(endpoint.Metadata.GetMetadata<IAllowAnonymous>());
    }
}
