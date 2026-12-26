using System.Net;
using System.Net.Http.Json;
using Grpc.Core;
using Grpc.Net.Client;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Planora.Category.Infrastructure.Persistence;
using Planora.GrpcContracts;
using Planora.UnitTests.BuildingBlocks.Retention.Postgres;

namespace Planora.UnitTests.Services.CategoryApi.Infrastructure;

[Trait("TestType", "Security")]
public sealed class CategoryCreationPostgresTests
{
    [PostgresFact]
    public async Task Create_OnlyServiceCanSpecifyOwner_AndConflictingIdentitiesCannotWrite()
    {
        await using var database = await TemporaryDatabase.CreateAsync();
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(45));
        var token = timeout.Token;
        var key = Guid.NewGuid().ToString("N");
        var viewer = Guid.NewGuid();
        var owner = Guid.NewGuid();
        await using var app = CategoryTestServer.Build(database, key, viewer);
        await using var scope = app.Services.CreateAsyncScope();
        var context = scope.ServiceProvider.GetRequiredService<CategoryDbContext>();
        await context.Database.MigrateAsync(token);
        await app.StartAsync(token);

        using var http = new HttpClient(new SocketsHttpHandler { UseProxy = false })
        {
            BaseAddress = new Uri(app.Urls.Single()),
            DefaultRequestVersion = HttpVersion.Version20,
            DefaultVersionPolicy = HttpVersionPolicy.RequestVersionExact
        };
        // Request body identity and a field resembling internal metadata are both untrusted.
        using var post = await http.PostAsJsonAsync("/api/v1/categories",
            new { name = "Personal", userId = owner, serviceOwnerId = owner }, token);
        Assert.Equal(HttpStatusCode.Created, post.StatusCode);
        var personal = await context.Categories.AsNoTracking().SingleAsync(token);
        Assert.Equal(viewer, personal.UserId);
        Assert.Equal("Personal", personal.Name);

        using var channel = GrpcChannel.ForAddress(http.BaseAddress, new GrpcChannelOptions { HttpClient = http });
        var client = new CategoryService.CategoryServiceClient(channel);
        var service = new Metadata { { "x-service-key", key } };
        Task<CreateCategoryResponse> Create(string userId, Metadata headers) =>
            client.CreateCategoryAsync(new CreateCategoryRequest { Name = "Internal", UserId = userId },
                headers, cancellationToken: token).ResponseAsync;

        var denied = await Assert.ThrowsAsync<RpcException>(() => Create(owner.ToString(), new Metadata()));
        Assert.Equal(StatusCode.Unauthenticated, denied.StatusCode);
        foreach (var invalid in new[] { "", "invalid", Guid.Empty.ToString() })
        {
            var error = await Assert.ThrowsAsync<RpcException>(() => Create(invalid, service));
            Assert.Equal(StatusCode.Unauthenticated, error.StatusCode);
        }
        Assert.Equal(1, await context.Categories.CountAsync(token));

        var created = await Create(owner.ToString(), service);
        var id = Guid.Parse(created.Id);
        var stored = await context.Categories.AsNoTracking().SingleAsync(c => c.Id == id, token);
        Assert.Equal(owner, stored.UserId);
        Assert.Equal("Internal", stored.Name);
        var found = await client.GetCategoryByIdAsync(new GetCategoryByIdRequest
            { UserId = owner.ToString(), CategoryId = created.Id }, service, cancellationToken: token);
        Assert.Equal(owner, Guid.Parse(found.Category.UserId));
        var foreign = await Assert.ThrowsAsync<RpcException>(() =>
            client.GetCategoryByIdAsync(new GetCategoryByIdRequest
                { UserId = viewer.ToString(), CategoryId = created.Id }, service, cancellationToken: token).ResponseAsync);
        Assert.Equal(StatusCode.NotFound, foreign.StatusCode);
        var mixed = new Metadata { { "x-service-key", key }, { "test-viewer", "present" } };
        var forbidden = await Assert.ThrowsAsync<RpcException>(() => Create(owner.ToString(), mixed));
        Assert.Equal(StatusCode.PermissionDenied, forbidden.StatusCode);
        Assert.Equal(2, await context.Categories.CountAsync(token));
    }
}
