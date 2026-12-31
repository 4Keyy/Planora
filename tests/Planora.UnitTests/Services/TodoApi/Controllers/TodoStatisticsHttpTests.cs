using System.Net;
using System.Net.Http.Json;
using System.Security.Claims;
using System.Text.Json;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.AspNetCore.Hosting;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Planora.BuildingBlocks.Application.Context;
using Planora.BuildingBlocks.Infrastructure.Context;
using Planora.BuildingBlocks.Infrastructure.Filters;
using Planora.BuildingBlocks.Infrastructure.Middleware;
using Planora.Todo.Api.Controllers;
using Planora.Todo.Application;
using Planora.Todo.Application.Features.Focus;
using Planora.Todo.Application.Features.Todos.Queries.GetTodoStatistics;
using Planora.Todo.Domain.Entities;
using Planora.Todo.Infrastructure.Persistence;
using Planora.Todo.Infrastructure.Persistence.Repositories;

namespace Planora.UnitTests.Services.TodoApi.Controllers;

public sealed class TodoStatisticsHttpTests
{
    [Fact]
    public void Npgsql_translates_one_owner_projection_without_loading_audience_rows()
    {
        // Translation only. No connection is opened.
        using var db = new TodoDbContext(new DbContextOptionsBuilder<TodoDbContext>()
            .UseNpgsql("Host=localhost;Database=translation_only").Options);
        var query = Assert.IsAssignableFrom<IQueryable<StatisticsRow>>(
            new TodoStatisticsReader(db).ReadVisibleRoots(Guid.NewGuid()));
        var sql = query.ToQueryString();
        Assert.Contains("EXISTS", sql);
        Assert.Contains("todo_item_shares", sql);
        Assert.Contains("user_todo_view_preferences", sql);
        Assert.Contains("\"UserId\"", sql);
        Assert.Contains("\"ParentTodoId\" IS NULL", sql);
        Assert.Contains("\"IsDeleted\"", sql);
        Assert.Contains("\"Hidden\"", sql);
        Assert.Contains("ORDER BY", sql);
        Assert.DoesNotContain("JOIN", sql);
        Assert.DoesNotContain("Description", sql);
        Assert.DoesNotContain("todo_item_workers", sql);
        Assert.DoesNotContain("LIMIT", sql);
    }

    [Fact]
    public async Task Http_contract_uses_owner_only_validated_inputs_and_protected_headers()
    {
        var owner = Guid.NewGuid();
        var login = Guid.NewGuid();
        var builder = WebApplication.CreateEmptyBuilder(new WebApplicationOptions { EnvironmentName = "Testing" });
        builder.WebHost.UseKestrel().UseUrls("http://127.0.0.1:0");
        var dbName = Guid.NewGuid().ToString();
        builder.Services.AddControllers(o => o.Filters.Add<ResultToActionResultFilter>())
            .AddApplicationPart(typeof(TodosController).Assembly);
        builder.Services.AddTodoApplication();
        builder.Services.AddHttpContextAccessor();
        builder.Services.AddDataProtection().UseEphemeralDataProtectionProvider();
        builder.Services.AddScoped<ICurrentUserContext, CurrentUserContext>();
        builder.Services.AddDbContext<TodoDbContext>(o => o.UseInMemoryDatabase(dbName));
        builder.Services.AddScoped<ITodoStatisticsReader, TodoStatisticsReader>();
        builder.Services.AddScoped<IFocusJournalStore, FocusJournalStore>();
        await using var app = builder.Build();
        using (var scope = app.Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<TodoDbContext>();
            db.TodoItems.AddRange(TodoItem.Create(owner, "first", description: "private description"),
                TodoItem.Create(owner, "second"), TodoItem.Create(Guid.NewGuid(), "not mine", isPublic: true));
            await db.SaveChangesAsync();
        }

        app.UseEnhancedGlobalExceptionHandling();
        app.UseRouting();
        app.Use((context, next) =>
        {
            context.User = new ClaimsPrincipal(new ClaimsIdentity(
            [
                new Claim("sub", owner.ToString()),
                new Claim("refresh_row_id", login.ToString()),
                new Claim("refresh_generation", "1")
            ], "Fixture"));
            return next(context);
        });
        app.UseAuthorization();
        app.MapControllers();
        await app.StartAsync();
        try
        {
            const string root = "/api/v1/todos/statistics";
            const string page = root + "/items?bucket=undated&limit=1";
            using var client = new HttpClient { BaseAddress = new Uri(app.Urls.Single()), Timeout = TimeSpan.FromSeconds(15) };
            using var summary = await client.GetAsync(root);
            Assert.Equal(HttpStatusCode.OK, summary.StatusCode);
            Assert.True(summary.Headers.CacheControl?.Private);
            Assert.True(summary.Headers.CacheControl?.NoStore);
            var body = await summary.Content.ReadAsStringAsync();
            using var json = JsonDocument.Parse(body);
            var doc = json.RootElement;
            Assert.Equal("owner-stock.v2", doc.GetProperty("metricVersion").GetString());
            Assert.Equal("UTC", doc.GetProperty("timeZone").GetString());
            Assert.Equal(7, doc.GetProperty("days").GetArrayLength());
            Assert.Equal(2, doc.GetProperty("open").GetProperty("undated").GetInt32());
            Assert.DoesNotContain("private description", body);
            Assert.DoesNotContain("not mine", body);

            foreach (var invalid in new[] {
                root + "?days=14", root + "?days=28&days=7", root + "?includeHidden=true",
                root + "?userId=" + owner, root + "?days=", page
            })
            {
                using var bad = await client.GetAsync(invalid);
                Assert.Equal(HttpStatusCode.BadRequest, bad.StatusCode);
            }

            client.DefaultRequestHeaders.Add("X-Time-Zone", "Invalid/Zone");
            using var badZone = await client.GetAsync(root);
            Assert.Equal(HttpStatusCode.BadRequest, badZone.StatusCode);
            client.DefaultRequestHeaders.Remove("X-Time-Zone");
            client.DefaultRequestHeaders.Add("X-Time-Zone", "America/New_York");
            using var ny = await client.GetAsync(root + "?days=28");
            Assert.Equal(HttpStatusCode.OK, ny.StatusCode);
            using var nyBody = JsonDocument.Parse(await ny.Content.ReadAsStringAsync());
            Assert.Equal("America/New_York", nyBody.RootElement.GetProperty("timeZone").GetString());
            Assert.Equal(28, nyBody.RootElement.GetProperty("days").GetArrayLength());
            client.DefaultRequestHeaders.Remove("X-Time-Zone");

            client.DefaultRequestHeaders.Add("X-Statistics-Snapshot", doc.GetProperty("snapshot").GetString());
            foreach (var filter in new[] { "bucket=closedDay", "bucket=closedDay&date=2026-02-31",
                "bucket=closedWindow&weekIndex=2", "bucket=closedWindow&days=28&weekIndex=4",
                "bucket=today&limit=0", "bucket=today&limit=51", "bucket=any",
                "bucket=today&date=2026-03-11", "bucket=undated&weekIndex=0", "bucket=today&bucket=later" })
            {
                using var bad = await client.GetAsync(root + "/items?" + filter);
                Assert.Equal(HttpStatusCode.BadRequest, bad.StatusCode);
            }
            using var one = await client.GetAsync(page);
            Assert.Equal(HttpStatusCode.OK, one.StatusCode);
            var itemBody = await one.Content.ReadAsStringAsync();
            Assert.DoesNotContain("private description", itemBody);
            Assert.DoesNotContain("not mine", itemBody);
            using var first = JsonDocument.Parse(itemBody);
            Assert.Equal(2, first.RootElement.GetProperty("total").GetInt32());
            Assert.Equal(1, first.RootElement.GetProperty("items").GetArrayLength());
            var cursor = first.RootElement.GetProperty("nextCursor").GetString();
            Assert.NotNull(cursor);
            client.DefaultRequestHeaders.Add("X-Statistics-Cursor", cursor);
            using var two = await client.GetAsync(page);
            Assert.Equal(HttpStatusCode.OK, two.StatusCode);
            using var second = JsonDocument.Parse(await two.Content.ReadAsStringAsync());
            Assert.Equal(JsonValueKind.Null, second.RootElement.GetProperty("nextCursor").ValueKind);
            Assert.NotEqual(first.RootElement.GetProperty("items")[0].GetProperty("id").GetGuid(),
                second.RootElement.GetProperty("items")[0].GetProperty("id").GetGuid());

            login = Guid.NewGuid();
            using var stale = await client.GetAsync(page);
            Assert.Equal(HttpStatusCode.Conflict, stale.StatusCode);
            Assert.Contains("STATISTICS_SNAPSHOT_STALE", await stale.Content.ReadAsStringAsync());
            client.DefaultRequestHeaders.Clear();
            await VerifyFocusHttpContract(client, first.RootElement.GetProperty("items")[0].GetProperty("id").GetGuid());
        }
        finally
        {
            await app.StopAsync();
        }
    }

    private static async Task VerifyFocusHttpContract(HttpClient client, Guid taskId)
    {
        const string report = "/api/v1/todos/focus";
        const string commands = report + "/commands";
        using var state = await client.GetAsync(report);
        Assert.Equal(HttpStatusCode.OK, state.StatusCode);
        Assert.True(state.Headers.CacheControl?.NoStore);
        var empty = await state.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal(JsonValueKind.Null, empty.GetProperty("active").ValueKind);
        Assert.Equal(JsonValueKind.Null, empty.GetProperty("plan").ValueKind);
        Assert.Equal(0, empty.GetProperty("revision").GetInt64());

        var commandId = Guid.NewGuid();
        using var missing = await client.PostAsJsonAsync(commands, new { commandId, action = "start", taskId });
        Assert.Equal(HttpStatusCode.BadRequest, missing.StatusCode);
        using var unknown = await client.PostAsJsonAsync(commands,
            new { commandId, action = "start", taskId, expectedRevision = 0, ownerId = Guid.NewGuid() });
        Assert.Equal(HttpStatusCode.BadRequest, unknown.StatusCode);
        var start = new FocusAction(commandId, 0, "start", taskId);
        using var invalid = await client.PostAsJsonAsync(commands, start with { TaskId = Guid.Empty });
        Assert.Equal(HttpStatusCode.BadRequest, invalid.StatusCode);
        foreach (var replayed in new[] { false, true })
        {
            using var response = await client.PostAsJsonAsync(commands, start);
            Assert.Equal(HttpStatusCode.OK, response.StatusCode);
            var result = await response.Content.ReadFromJsonAsync<JsonElement>();
            Assert.Equal(1, result.GetProperty("revision").GetInt64());
            Assert.Equal(replayed, result.GetProperty("replayed").GetBoolean());
        }
        using var conflict = await client.PostAsJsonAsync(commands, start with { CommandId = Guid.NewGuid() });
        Assert.Equal(HttpStatusCode.Conflict, conflict.StatusCode);
        var current = await client.GetFromJsonAsync<JsonElement>(report);
        var active = current.GetProperty("active");
        Assert.Equal("running", active.GetProperty("status").GetString());
        Assert.False(active.GetProperty("canResume").GetBoolean());
        Assert.Equal(taskId, active.GetProperty("taskId").GetGuid());
        Assert.Equal(JsonValueKind.Null, active.GetProperty("endedAtUtc").ValueKind);
        using var pause = await client.PostAsJsonAsync(commands, new FocusAction(Guid.NewGuid(), 1, "pause",
            SessionId: active.GetProperty("id").GetGuid()));
        Assert.Equal(HttpStatusCode.OK, pause.StatusCode);
        var paused = (await client.GetFromJsonAsync<JsonElement>(report)).GetProperty("active");
        Assert.Equal("paused", paused.GetProperty("status").GetString());
        Assert.True(paused.GetProperty("canResume").GetBoolean());
        Assert.Equal(JsonValueKind.Null, paused.GetProperty("runningSinceUtc").ValueKind);
        Assert.Equal(JsonValueKind.Null, paused.GetProperty("endedAtUtc").ValueKind);
        var plan = new { commandId = Guid.NewGuid(), action = "plan", expectedRevision = 2,
            taskIds = new[] { taskId }, expectedWeekStart = "2001-01-01" };
        using var oldWeek = await client.PostAsJsonAsync(commands, plan);
        Assert.Equal(HttpStatusCode.Conflict, oldWeek.StatusCode);
        using var wrongFormat = await client.PostAsJsonAsync(commands, plan with { expectedWeekStart = "2001-01-01T00:00Z" });
        Assert.Equal(HttpStatusCode.BadRequest, wrongFormat.StatusCode);
    }
}
