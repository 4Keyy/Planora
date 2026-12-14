using System.Security.Claims;
using Microsoft.AspNetCore.Http;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Moq;
using Planora.BuildingBlocks.Application.Messaging;
using Planora.BuildingBlocks.Application.Persistence;
using Planora.Category.Infrastructure;
using Planora.Category.Infrastructure.Persistence;
using Planora.Category.Infrastructure.Persistence.Repositories;
using CategoryEntity = Planora.Category.Domain.Entities.Category;

namespace Planora.UnitTests.Services.CategoryApi.Infrastructure;

[Trait("TestType", "Security")]
public sealed class CategoryReadIsolationTests
{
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
