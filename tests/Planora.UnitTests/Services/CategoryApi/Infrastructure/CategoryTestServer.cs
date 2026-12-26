using System.Net;
using System.Security.Claims;
using System.Text.Encodings.Web;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Server.Kestrel.Core;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;
using Planora.BuildingBlocks.Application.Context;
using Planora.BuildingBlocks.Application.Messaging;
using Planora.BuildingBlocks.Infrastructure.Context;
using Planora.BuildingBlocks.Infrastructure.Filters;
using Planora.BuildingBlocks.Infrastructure.Grpc;
using Planora.BuildingBlocks.Infrastructure.Messaging;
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
        services.AddScoped<IDomainEventDispatcher, DomainEventDispatcher>();
        services.AddSingleton(new Viewer(viewer));
        services.AddAuthentication("Test").AddScheme<AuthenticationSchemeOptions, TestPrincipal>("Test", _ => { });
        services.AddHttpContextAccessor();
        services.AddScoped<ICurrentUserContext, CurrentUserContext>();
        services.AddControllers(o => o.Filters.Add<ResultToActionResultFilter>())
            .AddApplicationPart(typeof(CategoriesController).Assembly);
        services.AddSingleton<ServiceKeyServerInterceptor>();
        services.AddGrpc(o => o.Interceptors.Add<ServiceKeyServerInterceptor>());
        var app = builder.Build();
        app.UseRouting();
        app.UseAuthentication();
        app.UseAuthorization();
        app.MapControllers();
        app.MapGrpcService<CategoryGrpcService>();
        return app;
    }

    private sealed record Viewer(Guid Id);

    // Keep service RPCs anonymous unless the test explicitly supplies a principal.
    // Use the normal challenge and forbid paths when exercising HTTP controllers.
    private sealed class TestPrincipal(IOptionsMonitor<AuthenticationSchemeOptions> options,
        ILoggerFactory logger, UrlEncoder encoder, Viewer viewer)
        : AuthenticationHandler<AuthenticationSchemeOptions>(options, logger, encoder)
    {
        protected override Task<AuthenticateResult> HandleAuthenticateAsync()
        {
            var identity = Request.Headers["test-viewer"].ToString();
            if (identity == "anonymous" || (identity.Length == 0 && !Request.Path.StartsWithSegments("/api")))
                return Task.FromResult(AuthenticateResult.NoResult());

            var id = Guid.TryParse(identity, out var other) ? other : viewer.Id;
            var user = new ClaimsPrincipal(new ClaimsIdentity([new Claim("sub", id.ToString())], Scheme.Name));
            return Task.FromResult(AuthenticateResult.Success(new AuthenticationTicket(user, Scheme.Name)));
        }
    }
}
