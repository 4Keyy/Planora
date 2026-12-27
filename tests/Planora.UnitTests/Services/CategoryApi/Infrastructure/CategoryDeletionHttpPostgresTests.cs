using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Grpc.Core;
using Grpc.Net.Client;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Planora.BuildingBlocks.Application.Messaging.Events;
using Planora.Category.Infrastructure.Persistence;
using Planora.GrpcContracts;
using Planora.UnitTests.BuildingBlocks.Retention.Postgres;
using CategoryEntity = Planora.Category.Domain.Entities.Category;

namespace Planora.UnitTests.Services.CategoryApi.Infrastructure;

[Trait("TestType", "Security")]
public sealed class CategoryDeletionHttpPostgresTests
{
    [PostgresFact]
    public async Task RejectedOutboxInsert_KeepsCategoryVisibleAndAllowsOneSuccessfulDelete()
    {
        await using var database = await TemporaryDatabase.CreateAsync();
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(45));
        var token = timeout.Token;
        var owner = Guid.NewGuid();
        await using var app = CategoryTestServer.Build(database, Guid.NewGuid().ToString("N"), owner);
        await using var scope = app.Services.CreateAsyncScope();
        var observer = scope.ServiceProvider.GetRequiredService<CategoryDbContext>();
        await observer.Database.MigrateAsync(token);
        var category = CategoryEntity.Create(owner, "Private", null, "#123456", null, 0);
        observer.Categories.Add(category);
        await observer.SaveChangesAsync(token);
        observer.ChangeTracker.Clear();
        await app.StartAsync(token);
        using var http = CreateClient(app.Urls.Single());
        var route = $"/api/v1/categories/{category.Id}";

        // Reject the actual outbox INSERT inside the HTTP request's save.
        await observer.Database.ExecuteSqlRawAsync(
            """ALTER TABLE "OutboxMessages" ADD CONSTRAINT reject_delete_event CHECK (false)""", token);
        using var failed = await http.DeleteAsync(route, token);
        Assert.True(await observer.Categories.AnyAsync(c => c.Id == category.Id, token));
        Assert.False(await observer.OutboxMessages.AnyAsync(token));
        Assert.Equal(HttpStatusCode.BadRequest, failed.StatusCode);
        var error = await failed.Content.ReadFromJsonAsync<JsonElement>(token);
        Assert.Equal("DELETE_FAILED", error.GetProperty("code").GetString());
        Assert.Equal("Failed to delete the category.", error.GetProperty("message").GetString());

        await observer.Database.ExecuteSqlRawAsync(
            """ALTER TABLE "OutboxMessages" DROP CONSTRAINT reject_delete_event""", token);
        using var retry = await http.DeleteAsync(route, token);
        Assert.Equal(HttpStatusCode.NoContent, retry.StatusCode);
        using var replay = await http.DeleteAsync(route, token);
        Assert.Equal(HttpStatusCode.NotFound, replay.StatusCode);
        Assert.False(await observer.Categories.AnyAsync(token));
        var message = await observer.OutboxMessages.SingleAsync(token);
        Assert.Equal(typeof(CategoryDeletedIntegrationEvent).AssemblyQualifiedName, message.Type);
        var deleted = JsonSerializer.Deserialize<CategoryDeletedIntegrationEvent>(message.Content);
        Assert.NotNull(deleted);
        Assert.Equal(category.Id, deleted.CategoryId);
        Assert.Equal(owner, deleted.UserId);
    }

    [PostgresFact]
    public async Task OnlyOwnerCanDelete_AndNeitherHttpNorRpcReturnsDeletedCategory()
    {
        await using var database = await TemporaryDatabase.CreateAsync();
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(45));
        var token = timeout.Token;
        var key = Guid.NewGuid().ToString("N");
        var owner = Guid.NewGuid();
        var other = Guid.NewGuid();
        await using var app = CategoryTestServer.Build(database, key, owner);
        await using var scope = app.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<CategoryDbContext>();
        await db.Database.MigrateAsync(token);
        var target = CategoryEntity.Create(owner, "Private", null, "#123456", null, 0);
        var separate = CategoryEntity.Create(other, "Private", null, "#654321", null, 0);
        db.Categories.AddRange(target, separate);
        await db.SaveChangesAsync(token);
        db.ChangeTracker.Clear();
        await app.StartAsync(token);

        var address = app.Urls.Single();
        using var http = CreateClient(address);
        const string list = "/api/v1/categories";
        var route = $"{list}/{target.Id}";
        http.DefaultRequestHeaders.Add("test-viewer", "anonymous");
        using var challenge = await http.DeleteAsync(route, token);
        Assert.Equal(HttpStatusCode.Unauthorized, challenge.StatusCode);
        http.DefaultRequestHeaders.Remove("test-viewer");

        // Category has no friendship lookup. A different principal cannot inherit
        // access through a shared task, even with an identically named category.
        http.DefaultRequestHeaders.Add("test-viewer", other.ToString());
        var personal = await http.GetFromJsonAsync<JsonElement>(list, token);
        Assert.Equal(separate.Id, Assert.Single(personal.GetProperty("value").EnumerateArray()).GetProperty("id").GetGuid());
        using var forbidden = await http.DeleteAsync(route, token);
        Assert.Equal(HttpStatusCode.Forbidden, forbidden.StatusCode);
        http.DefaultRequestHeaders.Remove("test-viewer");
        Assert.Equal(2, await db.Categories.CountAsync(token));
        Assert.False(await db.OutboxMessages.AnyAsync(token));

        using var channel = GrpcChannel.ForAddress(address, new GrpcChannelOptions { HttpClient = http });
        var rpc = new CategoryService.CategoryServiceClient(channel);
        var service = new Metadata { { "x-service-key", key } };
        Task<GetCategoryByIdResponse> Get(string user) => rpc.GetCategoryByIdAsync(
            new GetCategoryByIdRequest { CategoryId = target.Id.ToString(), UserId = user },
            service, cancellationToken: token).ResponseAsync;
        Assert.Equal(owner, Guid.Parse((await Get(owner.ToString())).Category.UserId));
        var missing = await Assert.ThrowsAsync<RpcException>(() => Get(""));
        Assert.Equal(StatusCode.Unauthenticated, missing.StatusCode);
        var foreign = await Assert.ThrowsAsync<RpcException>(() => Get(other.ToString()));
        Assert.Equal(StatusCode.NotFound, foreign.StatusCode);

        using var removed = await http.DeleteAsync(route, token);
        Assert.Equal(HttpStatusCode.NoContent, removed.StatusCode);
        using var replay = await http.DeleteAsync(route, token);
        Assert.Equal(HttpStatusCode.NotFound, replay.StatusCode);
        var error = await replay.Content.ReadFromJsonAsync<JsonElement>(token);
        Assert.Equal("CATEGORY_NOT_FOUND", error.GetProperty("code").GetString());
        var remaining = await http.GetFromJsonAsync<JsonElement>(list, token);
        Assert.Empty(remaining.GetProperty("value").EnumerateArray());
        var deleted = await Assert.ThrowsAsync<RpcException>(() => Get(owner.ToString()));
        Assert.Equal(StatusCode.NotFound, deleted.StatusCode);
        Assert.Equal(separate.Id, await db.Categories.Select(c => c.Id).SingleAsync(token));
        Assert.True(await db.Categories.IgnoreQueryFilters().Where(c => c.Id == target.Id)
            .Select(c => c.IsDeleted).SingleAsync(token));
        var message = await db.OutboxMessages.SingleAsync(token);
        Assert.Equal(typeof(CategoryDeletedIntegrationEvent).AssemblyQualifiedName, message.Type);
    }

    private static HttpClient CreateClient(string address) => new(new SocketsHttpHandler { UseProxy = false })
    {
        BaseAddress = new Uri(address),
        DefaultRequestVersion = HttpVersion.Version20,
        DefaultVersionPolicy = HttpVersionPolicy.RequestVersionExact
    };
}
