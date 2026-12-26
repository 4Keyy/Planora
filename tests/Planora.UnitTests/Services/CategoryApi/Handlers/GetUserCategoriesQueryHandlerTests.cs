using AutoMapper;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging;
using Moq;
using Planora.BuildingBlocks.Application.Context;
using Planora.BuildingBlocks.Application.Messaging;
using Planora.Category.Application.DTOs;
using Planora.Category.Application.Features.Categories.Queries.GetUserCategories;
using Planora.Category.Domain.Repositories;
using Planora.Category.Infrastructure.Persistence.Repositories;
using Planora.Category.Infrastructure.Persistence;
using CategoryEntity = Planora.Category.Domain.Entities.Category;

namespace Planora.UnitTests.Services.CategoryApi.Handlers;

public sealed class GetUserCategoriesQueryHandlerTests
{
    [Fact]
    [Trait("TestType", "Functional")]
    [Trait("TestType", "Regression")]
    public async Task Handle_ShouldUseExplicitUserFilterDeletedCategoriesSortAndMapDtos()
    {
        var requestedUserId = Guid.NewGuid();
        var currentUserId = Guid.NewGuid();
        var ownedLate = CategoryEntity.Create(requestedUserId, "Later", null, "#111111", "late", 20);
        var ownedFirst = CategoryEntity.Create(requestedUserId, "First", null, "#222222", "first", 1);
        var deleted = CategoryEntity.Create(requestedUserId, "Deleted", null, "#333333", "deleted", 0);
        deleted.MarkAsDeleted(requestedUserId);
        var foreign = CategoryEntity.Create(Guid.NewGuid(), "Foreign", null, "#444444", "foreign", 2);
        var fixture = new Fixture(currentUserId);
        var options = new DbContextOptionsBuilder<CategoryDbContext>()
            .UseInMemoryDatabase(Guid.NewGuid().ToString("N")).Options;
        await using var db = new CategoryDbContext(options, Mock.Of<IDomainEventDispatcher>());
        db.Categories.AddRange(ownedLate, deleted, foreign, ownedFirst);
        await db.SaveChangesAsync();
        db.ChangeTracker.Clear();

        var result = await fixture.CreateHandler(new CategoryRepository(db)).Handle(
            new GetUserCategoriesQuery(requestedUserId),
            CancellationToken.None);

        Assert.True(result.IsSuccess);
        Assert.Equal(new[] { "First", "Later" }, result.Value!.Select(category => category.Name));
        Assert.All(result.Value, category => Assert.Equal(requestedUserId, category.UserId));
    }

    [Fact]
    [Trait("TestType", "Functional")]
    [Trait("TestType", "Regression")]
    public async Task Handle_ShouldFallBackToCurrentUserAndReturnAuthRequired_WhenMissing()
    {
        var currentUserId = Guid.NewGuid();
        var category = CategoryEntity.Create(currentUserId, "Inbox", null, "#123456", "inbox", 0);
        var fixture = new Fixture(currentUserId);
        fixture.Repository
            .Setup(x => x.GetByUserIdAsync(currentUserId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new[] { category });

        var success = await fixture.CreateHandler().Handle(new GetUserCategoriesQuery(), CancellationToken.None);

        Assert.True(success.IsSuccess);
        Assert.Equal("Inbox", Assert.Single(success.Value!).Name);

        var missingUser = new Fixture(Guid.Empty);
        var authRequired = await missingUser.CreateHandler().Handle(new GetUserCategoriesQuery(), CancellationToken.None);

        Assert.True(authRequired.IsFailure);
        Assert.Equal("AUTH_REQUIRED", authRequired.Error!.Code);
        missingUser.Repository.Verify(
            x => x.GetByUserIdAsync(It.IsAny<Guid>(), It.IsAny<CancellationToken>()),
            Times.Never);
    }

    [Fact]
    [Trait("TestType", "Resilience")]
    [Trait("TestType", "Regression")]
    public async Task Handle_ShouldReturnQueryFailed_WhenRepositoryThrows()
    {
        var fixture = new Fixture(Guid.NewGuid());
        fixture.Repository
            .Setup(x => x.GetByUserIdAsync(It.IsAny<Guid>(), It.IsAny<CancellationToken>()))
            .ThrowsAsync(new InvalidOperationException("database unavailable"));

        var result = await fixture.CreateHandler().Handle(new GetUserCategoriesQuery(), CancellationToken.None);

        Assert.True(result.IsFailure);
        Assert.Equal("QUERY_FAILED", result.Error!.Code);
        // The internal exception message must NOT leak to the client; a safe generic message is returned.
        Assert.Equal("Failed to load categories.", result.Error.Message);
        Assert.DoesNotContain("database unavailable", result.Error.Message);
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    [Trait("TestType", "Resilience")]
    public async Task Handle_PropagatesOnlyCallerCancellation(bool callerCancelled)
    {
        using var caller = new CancellationTokenSource();
        var fixture = new Fixture(Guid.NewGuid());
        fixture.Repository
            .Setup(x => x.GetByUserIdAsync(It.IsAny<Guid>(), caller.Token))
            .Callback(() => { if (callerCancelled) caller.Cancel(); })
            .ThrowsAsync(new OperationCanceledException("internal detail", caller.Token));

        var handler = fixture.CreateHandler();
        if (callerCancelled)
        {
            var cancelled = await Assert.ThrowsAnyAsync<OperationCanceledException>(
                () => handler.Handle(new GetUserCategoriesQuery(), caller.Token));
            Assert.Equal(caller.Token, cancelled.CancellationToken);
        }
        else
        {
            var result = await handler.Handle(new GetUserCategoriesQuery(), caller.Token);
            Assert.Equal("QUERY_FAILED", result.Error!.Code);
            Assert.DoesNotContain("internal detail", result.Error.Message);
        }
    }

    private sealed class Fixture
    {
        public Fixture(Guid currentUserId)
        {
            CurrentUserContext.SetupGet(x => x.UserId).Returns(currentUserId);
            Mapper
                .Setup(x => x.Map<CategoryDto>(It.IsAny<CategoryEntity>()))
                .Returns((CategoryEntity source) => new CategoryDto
                {
                    Id = source.Id,
                    UserId = source.UserId,
                    Name = source.Name,
                    Description = source.Description,
                    Color = source.Color,
                    Icon = source.Icon,
                    DisplayOrder = source.Order,
                    CreatedAt = source.CreatedAt,
                    UpdatedAt = source.UpdatedAt
                });
        }

        public Mock<ICategoryRepository> Repository { get; } = new();
        public Mock<IMapper> Mapper { get; } = new();
        public Mock<ICurrentUserContext> CurrentUserContext { get; } = new();

        public GetUserCategoriesQueryHandler CreateHandler(ICategoryRepository? repository = null)
            => new(
                repository ?? Repository.Object,
                Mapper.Object,
                Mock.Of<ILogger<GetUserCategoriesQueryHandler>>(),
                CurrentUserContext.Object);
    }
}
