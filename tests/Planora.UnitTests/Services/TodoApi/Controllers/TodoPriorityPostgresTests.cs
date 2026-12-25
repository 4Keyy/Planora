using System.Net;
using System.Net.Http.Json;
using System.Security.Claims;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Logging.Abstractions;
using Moq;
using Planora.BuildingBlocks.Application.Context;
using Planora.BuildingBlocks.Application.Outbox;
using Planora.BuildingBlocks.Domain.Interfaces;
using Planora.BuildingBlocks.Infrastructure.Filters;
using Planora.BuildingBlocks.Infrastructure.Middleware;
using Planora.Todo.Api.Controllers;
using Planora.Todo.Application;
using Planora.Todo.Application.Interfaces;
using Planora.Todo.Application.Services;
using Planora.Todo.Domain.Entities;
using Planora.Todo.Domain.Enums;
using Planora.Todo.Domain.Repositories;
using Planora.Todo.Infrastructure.Persistence;
using Planora.Todo.Infrastructure.Persistence.Repositories;
using Planora.UnitTests.BuildingBlocks.Retention.Postgres;

namespace Planora.UnitTests.Services.TodoApi.Controllers;

[Trait("TestType", "Integration")]
public sealed class TodoPriorityPostgresTests
{
    private const string Todos = "/api/v1/todos";

    [PostgresFact]
    public async Task NumericPriority_RejectsUnknownValuesBeforeAnyTaskOrOutboxWrite()
    {
        await using var database = await TemporaryDatabase.CreateAsync();
        var user = Guid.NewGuid();
        await using var db = new TodoDbContext(database.Options<TodoDbContext>());
        var parent = await SeedAsync(db, user);
        await using var app = await StartAsync(database, user);
        using var client = Client(app);
        var before = await db.TodoItems.AsNoTracking().Select(t => t.UpdatedAt).SingleAsync();
        foreach (var priority in new[] { -1, 0, 6, int.MaxValue })
        {
            var body = new { title = "invalid", priority };
            using var create = await client.PostAsJsonAsync(Todos, body);
            using var child = await client.PostAsJsonAsync($"{Todos}/{parent}/subtasks", body);
            using var update = await client.PutAsJsonAsync($"{Todos}/{parent}", body);
            foreach (var response in new[] { create, child, update })
            {
                Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
                Assert.Contains("priority", await response.Content.ReadAsStringAsync(), StringComparison.OrdinalIgnoreCase);
            }
        }

        var row = await db.TodoItems.AsNoTracking().SingleAsync();
        Assert.Equal(("parent", TodoPriority.High, before), (row.Title, row.Priority, row.UpdatedAt));
        Assert.False(await db.OutboxMessages.AnyAsync());
    }

    [PostgresFact]
    public async Task NumericPriority_RoundTripsEverySupportedValueAndPreservesOmissionDefaults()
    {
        await using var database = await TemporaryDatabase.CreateAsync();
        var user = Guid.NewGuid();
        await using var db = new TodoDbContext(database.Options<TodoDbContext>());
        var parent = await SeedAsync(db, user);
        await using var app = await StartAsync(database, user);
        using var client = Client(app);
        foreach (var raw in new int?[] { null, 1, 2, 3, 4, 5 })
        {
            var title = $"test-{raw}";
            object body = raw.HasValue ? new { title, priority = raw.Value } : new { title };
            using var create = await client.PostAsJsonAsync(Todos, body);
            using var child = await client.PostAsJsonAsync($"{Todos}/{parent}/subtasks", body);
            using var update = await client.PutAsJsonAsync($"{Todos}/{parent}", new { priority = raw });
            Assert.Equal(HttpStatusCode.Created, create.StatusCode);
            Assert.Equal(HttpStatusCode.Created, child.StatusCode);
            Assert.Equal(HttpStatusCode.OK, update.StatusCode);
            var pair = await db.TodoItems.AsNoTracking().Where(t => t.Title == title).ToListAsync();
            Assert.Equal(2, pair.Count);
            Assert.Single(pair, t => t.ParentTodoId == parent);
            Assert.All(pair, t => Assert.Equal((TodoPriority)(raw ?? 3), t.Priority));
            var stored = await db.TodoItems.AsNoTracking().SingleAsync(t => t.Id == parent);
            Assert.Equal((TodoPriority)(raw ?? 4), stored.Priority);
        }

        var (sorted, count) = await new TodoRepository(db).GetPagedWithIncludesAsync(
            t => t.UserId == user && t.Id != parent && t.ParentTodoId == null, 1, 10, false, user);
        Assert.Equal(6, count);
        Assert.Equal(new[] { 5, 4, 3, 3, 2, 1 }, sorted.Select(t => (int)t.Priority));
    }

    [PostgresFact]
    public async Task LegacyPriority_RemainsReadableUntilExplicitlyRepairedAndCannotBeCopied()
    {
        await using var database = await TemporaryDatabase.CreateAsync();
        var user = Guid.NewGuid();
        await using var db = new TodoDbContext(database.Options<TodoDbContext>());
        var parent = await SeedAsync(db, user);
        await db.TodoItems.Where(t => t.Id == parent)
            .ExecuteUpdateAsync(setters => setters.SetProperty(t => t.Priority, (TodoPriority)6));
        await using var app = await StartAsync(database, user);
        using var client = Client(app);
        var path = $"{Todos}/{parent}";
        var legacy = await client.GetFromJsonAsync<System.Text.Json.JsonElement>(path);
        Assert.Equal("6", legacy.GetProperty("priority").GetString());
        using var edit = await client.PutAsJsonAsync(path, new { title = "edited" });
        Assert.Equal(HttpStatusCode.OK, edit.StatusCode);
        var stored = await db.TodoItems.AsNoTracking().SingleAsync();
        Assert.Equal(("edited", (TodoPriority)6), (stored.Title, stored.Priority));
        var events = await db.OutboxMessages.CountAsync();
        using var copy = await client.PostAsync($"{path}/duplicate", null);
        Assert.Equal(HttpStatusCode.BadRequest, copy.StatusCode);
        Assert.Contains("PRIORITY", await copy.Content.ReadAsStringAsync(), StringComparison.OrdinalIgnoreCase);
        Assert.Equal(1, await db.TodoItems.CountAsync());
        Assert.Equal(events, await db.OutboxMessages.CountAsync());
        using var repair = await client.PutAsJsonAsync(path, new { priority = 3 });
        Assert.Equal(HttpStatusCode.OK, repair.StatusCode);
        Assert.Equal(TodoPriority.Medium, (await db.TodoItems.AsNoTracking().SingleAsync()).Priority);
    }

    private static async Task<Guid> SeedAsync(TodoDbContext db, Guid user)
    {
        await TodoDatabaseStartup.EnsureReadyAsync(db, NullLogger.Instance, CancellationToken.None);
        var parent = TodoItem.Create(user, "parent", priority: TodoPriority.High);
        db.Add(parent);
        await db.SaveChangesAsync();
        return parent.Id;
    }

    private static HttpClient Client(WebApplication app) =>
        new() { BaseAddress = new Uri(app.Urls.Single()), Timeout = TimeSpan.FromSeconds(15) };

    private static async Task<WebApplication> StartAsync(TemporaryDatabase database, Guid user)
    {
        var builder = WebApplication.CreateBuilder(new WebApplicationOptions { EnvironmentName = "Testing" });
        builder.Configuration.Sources.Clear();
        builder.Configuration.AddInMemoryCollection();
        builder.Logging.ClearProviders();
        builder.WebHost.UseUrls("http://127.0.0.1:0");
        var services = builder.Services;
        services.AddControllers(o => o.Filters.Add<ResultToActionResultFilter>())
            .AddApplicationPart(typeof(TodosController).Assembly);
        services.AddTodoApplication();
        services.AddScoped(_ => new TodoDbContext(database.Options<TodoDbContext>()));
        services.AddScoped<IUnitOfWork, TodoUnitOfWork>();
        services.AddScoped<IViewerWriteScope, ViewerWriteScope>();
        services.AddScoped<ITodoRepository, TodoRepository>();
        services.AddScoped<IRepository<TodoItem>, TodoRepository>();
        services.AddScoped<IUserTodoViewPreferenceRepository, UserTodoViewPreferenceRepository>();
        services.AddScoped<IOutboxRepository, OutboxRepository>();
        services.AddSingleton(Mock.Of<ICurrentUserContext>(c => c.UserId == user));
        services.AddSingleton(Mock.Of<ICategoryGrpcClient>());
        services.AddSingleton(Mock.Of<IFriendshipService>());
        var app = builder.Build();
        app.UseEnhancedGlobalExceptionHandling();
        app.UseRouting();
        app.Use((context, next) =>
        {
            context.User = new ClaimsPrincipal(new ClaimsIdentity("Test"));
            return next(context);
        });
        app.UseAuthorization();
        app.MapControllers();
        await app.StartAsync();
        return app;
    }
}
