using System.Net;
using System.Security.Claims;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Server.Kestrel.Core;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;
using Moq;
using Planora.BuildingBlocks.Application.Context;
using Planora.BuildingBlocks.Application.Messaging;
using Planora.BuildingBlocks.Infrastructure.Context;
using Planora.BuildingBlocks.Infrastructure.Filters;
using Planora.BuildingBlocks.Infrastructure.Grpc;
using Planora.Category.Api.Controllers;
using Planora.Category.Api.Grpc;
using Planora.Category.Application;
using Planora.Category.Infrastructure;
using Planora.UnitTests.BuildingBlocks.Retention.Postgres;

namespace Planora.UnitTests.Services.CategoryApi.Infrastructure;

internal static class CategoryTestServer
{
    public static WebApplication Build(TemporaryDatabase database, string key, Guid viewer)
    {
        var builder = WebApplication.CreateBuilder(new WebApplicationOptions { EnvironmentName = "Testing" });
        builder.Configuration.Sources.Clear();
        builder.Configuration.AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["ConnectionStrings:CategoryDatabase"] = database.ConnectionString,
            ["GrpcSettings:ServiceKey"] = key
        });
        builder.Logging.ClearProviders();
        builder.WebHost.ConfigureKestrel(server =>
            server.Listen(IPAddress.Loopback, 0, port => port.Protocols = HttpProtocols.Http2));
        var services = builder.Services;
        services.AddCategoryApplication();
        services.AddCategoryInfrastructure(builder.Configuration);
        services.RemoveAll<IHostedService>();
        services.AddSingleton(Mock.Of<IDomainEventDispatcher>());
        services.AddHttpContextAccessor();
        services.AddScoped<ICurrentUserContext, CurrentUserContext>();
        services.AddControllers(o => o.Filters.Add<ResultToActionResultFilter>())
            .AddApplicationPart(typeof(CategoriesController).Assembly);
        services.AddSingleton<ServiceKeyServerInterceptor>();
        services.AddGrpc(o => o.Interceptors.Add<ServiceKeyServerInterceptor>());
        var app = builder.Build();
        app.UseRouting();
        app.Use((ctx, next) =>
        {
            // Stand in for a validated HTTP principal. The normal service RPC has no bearer token.
            if (ctx.Request.Path.StartsWithSegments("/api") || ctx.Request.Headers.ContainsKey("test-viewer"))
                ctx.User = new ClaimsPrincipal(new ClaimsIdentity([new Claim("sub", viewer.ToString())], "Test"));
            return next(ctx);
        });
        app.UseAuthorization();
        app.MapControllers();
        app.MapGrpcService<CategoryGrpcService>();
        return app;
    }
}
