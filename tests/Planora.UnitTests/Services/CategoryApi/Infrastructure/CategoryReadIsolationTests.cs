using System.Security.Claims;
using Microsoft.AspNetCore.Http;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Moq;
using Planora.BuildingBlocks.Application.Messaging;
using Planora.BuildingBlocks.Application.Persistence;
using Planora.Category.Application.Features.Categories.Queries.GetUserCategories;
using Planora.Category.Infrastructure;
using Planora.Category.Infrastructure.Persistence;
using Planora.Category.Infrastructure.Persistence.Repositories;
using Planora.UnitTests.BuildingBlocks.Retention.Postgres;
using CategoryEntity = Planora.Category.Domain.Entities.Category;

namespace Planora.UnitTests.Services.CategoryApi.Infrastructure;

[Trait("TestType", "Security")]
public sealed class CategoryReadIsolationTests
{
    [PostgresFact]
    public async Task List_LoadsOnlyTheOwnersCategoriesInDisplayOrderWithoutTrackingThem()
    {
        await using var database = await TemporaryDatabase.CreateAsync();
        var owner = Guid.NewGuid();
        await using var app = CategoryTestServer.Build(database, Guid.NewGuid().ToString("N"), owner);
        await using var scope = app.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<CategoryDbContext>();
        await db.Database.MigrateAsync();
        var owned = Enumerable.Range(0, 120)
            .Select(i => CategoryEntity.Create(owner, $"Item {i}", null, "#123456", null, i % 4))
            .ToArray();
        owned[10].Archive();
        var removed = CategoryEntity.Create(owner, "Removed", null, "#234567", null, 0);
        removed.Delete(owner);
        db.Categories.AddRange(owned);
        db.Categories.AddRange(removed, CategoryEntity.Create(Guid.NewGuid(), "Other", null, "#345678", null, 0));
        await db.SaveChangesAsync();
        db.ChangeTracker.Clear();

        // The previous list used a stable sort after materialization. Equal
        // display orders must keep their relative order within this read.
        var prior = await db.Categories.AsNoTracking().Where(c => c.UserId == owner && !c.IsDeleted)
            .ToListAsync();
        var expected = prior.OrderBy(c => c.Order).Select(c => c.Id).ToArray();
        var handler = ActivatorUtilities.CreateInstance<GetUserCategoriesQueryHandler>(scope.ServiceProvider);
        var result = await handler.Handle(new GetUserCategoriesQuery(owner), CancellationToken.None);

        Assert.True(result.IsSuccess);
        Assert.Equal(owned.Length, result.Value!.Count);
        Assert.Contains(result.Value, c => c.Id == owned[10].Id);
        Assert.All(result.Value, c => Assert.Equal(owner, c.UserId));
        Assert.Equal(expected, result.Value.Select(c => c.Id));
        Assert.Empty(db.ChangeTracker.Entries<CategoryEntity>());
    }

    [Fact]
    public async Task GetByIdAndUserId_OnlyReturnsTheLiveCategoryToItsOwner()
    {
        var owner = Guid.NewGuid();
        var other = Guid.NewGuid();
        var category = CategoryEntity.Create(owner, "Work", null, "#123456", null, 0);
        var options = new DbContextOptionsBuilder<CategoryDbContext>()
            .UseInMemoryDatabase(Guid.NewGuid().ToString("N")).Options;
        await using var context = new CategoryDbContext(options, Mock.Of<IDomainEventDispatcher>());
        context.Categories.AddRange(category, CategoryEntity.Create(other, "Work", null, "#123456", null, 0));
        await context.SaveChangesAsync();
        context.ChangeTracker.Clear();
        var repository = new CategoryRepository(context);

        Assert.Null(await repository.GetByIdAndUserIdAsync(category.Id, other));
        var found = await repository.GetByIdAndUserIdAsync(category.Id, owner);
        Assert.NotNull(found);
        Assert.Equal(category.Id, found.Id);
        Assert.Equal(owner, found.UserId);
        Assert.Empty(context.ChangeTracker.Entries());
    }

    [Theory]
    [InlineData(ClaimTypes.NameIdentifier, ClaimTypes.Email)]
    [InlineData("sub", "email")]
    public void RegisteredCurrentUser_ReadsIdentityFromRequest(string idClaim, string emailClaim)
    {
        var owner = Guid.NewGuid();
        var context = new DefaultHttpContext
        {
            User = new ClaimsPrincipal(new ClaimsIdentity(
            [
                new Claim(idClaim, owner.ToString()),
                new Claim(emailClaim, "owner@example.test"),
                new Claim(ClaimTypes.Role, "Member")
            ], "Test"))
        };
        using var provider = CreateProvider(context);
        using var scope = provider.CreateScope();
        var user = scope.ServiceProvider.GetRequiredService<ICurrentUserService>();

        Assert.True(user.IsAuthenticated);
        Assert.Equal(owner, user.UserId);
        Assert.Equal("owner@example.test", user.Email);
        Assert.Equal("Member", Assert.Single(user.Roles));
    }

    [Fact]
    public void RegisteredCurrentUser_WithoutRequestHasNoIdentity()
    {
        using var provider = CreateProvider(null);
        using var scope = provider.CreateScope();
        var user = scope.ServiceProvider.GetRequiredService<ICurrentUserService>();

        Assert.False(user.IsAuthenticated);
        Assert.Null(user.UserId);
        Assert.Null(user.Email);
        Assert.Empty(user.Roles);
    }

    [Theory]
    [InlineData(ClaimTypes.NameIdentifier)]
    [InlineData("sub")]
    public void RegisteredCurrentUser_RejectsMalformedId(string idClaim)
    {
        var context = new DefaultHttpContext
        {
            User = new ClaimsPrincipal(new ClaimsIdentity([new Claim(idClaim, "invalid")], "Test"))
        };
        using var provider = CreateProvider(context);
        using var scope = provider.CreateScope();

        Assert.Null(scope.ServiceProvider.GetRequiredService<ICurrentUserService>().UserId);
    }

    private static ServiceProvider CreateProvider(HttpContext? context)
    {
        var configuration = new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["ConnectionStrings:CategoryDatabase"] = "Database=category_claims_fixture"
        }).Build();
        var services = new ServiceCollection();
        services.AddSingleton(Mock.Of<IHttpContextAccessor>(a => a.HttpContext == context));
        services.AddCategoryInfrastructure(configuration);
        return services.BuildServiceProvider(validateScopes: true);
    }
}
