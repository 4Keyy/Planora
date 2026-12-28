using AutoMapper;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging;
using Moq;
using Planora.BuildingBlocks.Application.Context;
using Planora.BuildingBlocks.Application.Messaging;
using Planora.Category.Application.DTOs;
using Planora.Category.Application.Features.Categories.Queries.GetCategoryLabels;
using Planora.Category.Application.Features.Categories.Queries.GetUserCategories;
using Planora.Category.Domain.Repositories;
using Planora.Category.Infrastructure.Persistence.Repositories;
using Planora.Category.Infrastructure.Persistence;
using Planora.UnitTests.BuildingBlocks.Retention.Postgres;
using CategoryEntity = Planora.Category.Domain.Entities.Category;

namespace Planora.UnitTests.Services.CategoryApi.Handlers;

public sealed class GetUserCategoriesQueryHandlerTests
{
    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task CategoryLabels_PreservesCallerCancellationAndSanitizesOtherFailures(bool cancel)
    {
        var fixture = new Fixture(Guid.NewGuid());
        using var caller = new CancellationTokenSource();
        var keys = new HashSet<(Guid, Guid)> { (Guid.NewGuid(), Guid.NewGuid()) };
        Exception failure = cancel
            ? new OperationCanceledException(caller.Token)
            : new InvalidOperationException("storage detail");
        fixture.Repository.Setup(r => r.GetByOwnerAndCategoryIdsAsync(keys, caller.Token))
            .Callback(() => { if (cancel) caller.Cancel(); })
            .ThrowsAsync(failure);
        var handler = new GetCategoryLabelsQueryHandler(
            fixture.Repository.Object, fixture.Mapper.Object, Mock.Of<ILogger<GetCategoryLabelsQueryHandler>>());
        var query = new GetCategoryLabelsQuery(keys);

        if (cancel)
        {
            var error = await Assert.ThrowsAnyAsync<OperationCanceledException>(() => handler.Handle(query, caller.Token));
            Assert.Equal(caller.Token, error.CancellationToken);
        }
        else
        {
            var result = await handler.Handle(query, caller.Token);
            Assert.True(result.IsFailure);
            Assert.Equal("QUERY_FAILED", result.Error!.Code);
            Assert.DoesNotContain("storage detail", result.Error.Message);
        }
        fixture.Repository.Verify(r => r.GetByOwnerAndCategoryIdsAsync(keys, caller.Token), Times.Once);
    }

    [PostgresFact]
    [Trait("TestType", "Integration")]
    public async Task CategoryLabels_FullPageMatchesOwnerPairsOnPostgres()
    {
        await using var database = await TemporaryDatabase.CreateAsync();
        await using var db = new CategoryDbContext(
            database.Options<CategoryDbContext>(), Mock.Of<IDomainEventDispatcher>());
        await db.Database.EnsureCreatedAsync();
        var rows = Enumerable.Range(1, 100)
            .Select(i => CategoryEntity.Create(Guid.NewGuid(), $"Category {i}", null, "#123456", "folder", 1))
            .ToArray();
        db.Categories.AddRange(rows);
        await db.SaveChangesAsync();
        db.ChangeTracker.Clear();
        var keys = rows.Select(row => (row.UserId, row.Id)).ToHashSet();
        keys.Remove((rows[0].UserId, rows[0].Id));
        keys.Remove((rows[1].UserId, rows[1].Id));
        keys.Add((rows[0].UserId, rows[1].Id));
        keys.Add((rows[1].UserId, rows[0].Id));

        var repository = new CategoryRepository(db);
        Assert.Empty(await repository.GetByOwnerAndCategoryIdsAsync(new HashSet<(Guid, Guid)>()));
        var labels = await repository.GetByOwnerAndCategoryIdsAsync(keys);

        Assert.Equal(98, labels.Count);
        Assert.All(labels, label => Assert.Contains((label.UserId, label.Id), keys));
        Assert.Empty(db.ChangeTracker.Entries());
    }

    [Fact]
    public async Task Subset_OnlyReturnsRequestedNonDeletedRowsForOwnerIncludingArchived()
    {
        var owner = Guid.NewGuid();
        var foreign = Guid.NewGuid();
        var archived = CategoryEntity.Create(owner, "Archived", null, "#111111", "folder", 1);
        archived.Archive();
        var other = CategoryEntity.Create(foreign, "Foreign", null, "#222222", "folder", 2);
        var deleted = CategoryEntity.Create(owner, "Deleted", null, "#333333", "folder", 3);
        deleted.MarkAsDeleted(owner);
        var unrequested = CategoryEntity.Create(owner, "Other", null, "#444444", "folder", 4);
        var options = new DbContextOptionsBuilder<CategoryDbContext>()
            .UseInMemoryDatabase(Guid.NewGuid().ToString("N")).Options;
        await using var db = new CategoryDbContext(options, Mock.Of<IDomainEventDispatcher>());
        db.Categories.AddRange(archived, other, deleted, unrequested);
        await db.SaveChangesAsync();
        db.ChangeTracker.Clear();

        var handler = new GetCategoryLabelsQueryHandler(
            new CategoryRepository(db), new Fixture(foreign).Mapper.Object, Mock.Of<ILogger<GetCategoryLabelsQueryHandler>>());
        var keys = new HashSet<(Guid, Guid)>
        {
            (owner, archived.Id), (owner, other.Id), (foreign, unrequested.Id), (owner, deleted.Id), (owner, Guid.NewGuid())
        };
        var result = await handler.Handle(new GetCategoryLabelsQuery(keys), CancellationToken.None);

        Assert.True(result.IsSuccess);
        Assert.Equal(archived.Id, Assert.Single(result.Value!).Id);
        Assert.Empty(db.ChangeTracker.Entries());
    }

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
