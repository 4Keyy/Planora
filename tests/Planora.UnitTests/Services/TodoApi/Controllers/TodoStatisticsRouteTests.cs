using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Routing;
using Microsoft.Extensions.DependencyInjection;
using Planora.Todo.Api.Controllers;

namespace Planora.UnitTests.Services.TodoApi.Controllers;

public sealed class TodoStatisticsRouteTests
{
    [Theory]
    [InlineData("api/v1/todos/statistics")]
    [InlineData("api/v1/todos/statistics/items")]
    [InlineData("api/v1/todos/focus")]
    public async Task Statistics_is_an_authorized_literal_get_route(string path)
    {
        var builder = WebApplication.CreateEmptyBuilder(new WebApplicationOptions { EnvironmentName = "Testing" });
        builder.WebHost.UseKestrel();
        builder.Services.AddControllers().AddApplicationPart(typeof(TodosController).Assembly);
        await using var app = builder.Build();
        app.MapControllers();
        var routes = ((IEndpointRouteBuilder)app).DataSources.SelectMany(s => s.Endpoints)
            .OfType<RouteEndpoint>().Where(e => string.Equals(e.RoutePattern.RawText, path,
                StringComparison.OrdinalIgnoreCase));
        var endpoint = Assert.Single(routes);
        Assert.NotNull(endpoint.Metadata.GetMetadata<IAuthorizeData>());
        Assert.Null(endpoint.Metadata.GetMetadata<IAllowAnonymous>());
        Assert.Equal(["GET"], endpoint.Metadata.GetRequiredMetadata<IHttpMethodMetadata>().HttpMethods);
    }
}
