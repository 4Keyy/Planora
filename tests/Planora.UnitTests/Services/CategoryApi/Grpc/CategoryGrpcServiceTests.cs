using Grpc.Core;
using Planora.BuildingBlocks.Domain;
using Planora.UnitTests.Shared;
using Planora.Category.Api.Grpc;
using Planora.Category.Application.DTOs;
using Planora.Category.Application.Features.Categories.Commands.CreateCategory;
using Planora.Category.Application.Features.Categories.Commands.DeleteCategory;
using Planora.Category.Application.Features.Categories.Commands.UpdateCategory;
using Planora.Category.Application.Features.Categories.Queries.GetCategoryById;
using Planora.Category.Application.Features.Categories.Queries.GetCategoryLabels;
using Planora.Category.Application.Features.Categories.Queries.GetUserCategories;
using Planora.GrpcContracts;
using MediatR;
using Microsoft.Extensions.Logging;
using Moq;
using ApplicationResult = Planora.BuildingBlocks.Application.Models.Result;
using CategoryAppResult = Planora.BuildingBlocks.Application.Models.Result<Planora.Category.Application.DTOs.CategoryDto>;
using CategoryDomainResult = Planora.BuildingBlocks.Domain.Result<Planora.Category.Application.DTOs.CategoryDto>;
using CategoryListResult = Planora.BuildingBlocks.Application.Models.Result<System.Collections.Generic.IReadOnlyList<Planora.Category.Application.DTOs.CategoryDto>>;

namespace Planora.UnitTests.Services.CategoryApi.Grpc;

public class CategoryGrpcServiceTests
{
    [Fact]
    public async Task GetCategoryLabels_InternalErrorDoesNotExposeStorageDetails()
    {
        var mediator = new Mock<IMediator>();
        mediator.Setup(m => m.Send(It.IsAny<GetCategoryLabelsQuery>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(ApplicationResult.Failure<IReadOnlyList<CategoryDto>>("QUERY_FAILED", "storage detail"));
        var request = new GetCategoryLabelsRequest
        {
            Lookups = { new GetCategoryByIdRequest { UserId = Guid.NewGuid().ToString(), CategoryId = Guid.NewGuid().ToString() } }
        };

        var error = await Assert.ThrowsAsync<RpcException>(() =>
            CreateService(mediator).GetCategoryLabels(request, CreateContext()));

        Assert.Equal(StatusCode.Internal, error.StatusCode);
        Assert.DoesNotContain("storage detail", error.Status.Detail);
    }

    [Fact]
    public async Task GetCategoryLabels_RequiresExactPairsAndDoesNotIncludeDescriptions()
    {
        var owner = Guid.NewGuid();
        var requested = CategoryDto(owner, "Work", "#111111", "folder") with { Description = "Personal" };
        var foreign = CategoryDto(Guid.NewGuid(), "Foreign", "#222222", "folder");
        var mediator = new Mock<IMediator>();
        mediator.Setup(m => m.Send(It.IsAny<GetCategoryLabelsQuery>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(ApplicationResult.Success<IReadOnlyList<CategoryDto>>(
                [requested, foreign, CategoryDto(owner, "Other", "#333333", null)]));
        var lookup = new GetCategoryByIdRequest { UserId = owner.ToString(), CategoryId = requested.Id.ToString() };
        var request = new GetCategoryLabelsRequest
        {
            Lookups =
            {
                lookup, lookup,
                new GetCategoryByIdRequest { UserId = owner.ToString(), CategoryId = foreign.Id.ToString() },
                new GetCategoryByIdRequest { UserId = foreign.UserId.ToString(), CategoryId = requested.Id.ToString() }
            }
        };

        using var caller = new CancellationTokenSource();
        var response = await CreateService(mediator).GetCategoryLabels(request, new FakeServerCallContext(caller.Token));

        mediator.Verify(m => m.Send(It.Is<GetCategoryLabelsQuery>(q => q.Keys.Count == 3), caller.Token), Times.Once);
        Assert.Equal(1, response.TotalCount);
        var row = Assert.Single(response.Categories);
        Assert.Equal(requested.Id.ToString(), row.Id);
        Assert.Empty(row.Description);
    }

    [Theory]
    [InlineData("bad", 1, true, StatusCode.InvalidArgument)]
    [InlineData("00000000-0000-0000-0000-000000000000", 1, true, StatusCode.InvalidArgument)]
    [InlineData("aaaa1111-2222-4333-8444-111111111111", 101, true, StatusCode.InvalidArgument)]
    [InlineData("aaaa1111-2222-4333-8444-111111111111", 0, true, StatusCode.InvalidArgument)]
    [InlineData("aaaa1111-2222-4333-8444-111111111111", 1, false, StatusCode.Unauthenticated)]
    public async Task GetCategoryLabels_RejectsInvalidOrOversizedBatchBeforeQuery(
        string id, int count, bool validOwner, StatusCode expected)
    {
        var mediator = new Mock<IMediator>(MockBehavior.Strict);
        var item = new GetCategoryByIdRequest { CategoryId = id, UserId = validOwner ? Guid.NewGuid().ToString() : "" };
        var request = new GetCategoryLabelsRequest();
        request.Lookups.AddRange(Enumerable.Repeat(item, count));

        var error = await Assert.ThrowsAsync<RpcException>(() =>
            CreateService(mediator).GetCategoryLabels(request, CreateContext()));

        Assert.Equal(expected, error.StatusCode);
        mediator.VerifyNoOtherCalls();
    }

    [Fact]
    public async Task GetUserCategories_ShouldMapCategoriesAndInternalFailure()
    {
        var mediator = new Mock<IMediator>();
        var service = CreateService(mediator);
        var userId = Guid.NewGuid();
        mediator
            .Setup(x => x.Send(It.IsAny<GetUserCategoriesQuery>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(ApplicationResult.Success<IReadOnlyList<CategoryDto>>(new[]
            {
                CategoryDto(userId, "Work", "#111111", "briefcase")
            }));

        using var cancellation = new CancellationTokenSource();
        var response = await service.GetUserCategories(
            new GetUserCategoriesRequest { UserId = userId.ToString() },
            new FakeServerCallContext(cancellation.Token));
        mediator.Verify(x => x.Send(It.IsAny<GetUserCategoriesQuery>(), cancellation.Token), Times.Once);

        Assert.Equal(1, response.TotalCount);
        var category = Assert.Single(response.Categories);
        Assert.Equal("Work", category.Name);
        Assert.Equal(userId.ToString(), category.UserId);

        mediator
            .Setup(x => x.Send(It.IsAny<GetUserCategoriesQuery>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(ApplicationResult.Failure<IReadOnlyList<CategoryDto>>("QUERY_FAILED", "db down"));

        var ex = await Assert.ThrowsAsync<RpcException>(() =>
            service.GetUserCategories(new GetUserCategoriesRequest { UserId = userId.ToString() }, CreateContext()));
        Assert.Equal(StatusCode.Internal, ex.StatusCode);
    }

    [Fact]
    public async Task GetCategoryById_ShouldValidateIdsAndMapDomainFailures()
    {
        var service = CreateService(new Mock<IMediator>());
        var invalidCategory = await Assert.ThrowsAsync<RpcException>(() =>
            service.GetCategoryById(new GetCategoryByIdRequest { CategoryId = "bad", UserId = Guid.NewGuid().ToString() }, CreateContext()));
        Assert.Equal(StatusCode.InvalidArgument, invalidCategory.StatusCode);

        var missingUser = await Assert.ThrowsAsync<RpcException>(() =>
            service.GetCategoryById(new GetCategoryByIdRequest { CategoryId = Guid.NewGuid().ToString(), UserId = "" }, CreateContext()));
        Assert.Equal(StatusCode.Unauthenticated, missingUser.StatusCode);

        var mediator = new Mock<IMediator>();
        service = CreateService(mediator);
        mediator
            .Setup(x => x.Send(It.IsAny<GetCategoryByIdQuery>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(CategoryDomainResult.Failure(Error.NotFound("CATEGORY_NOT_FOUND", "missing")));
        var notFound = await Assert.ThrowsAsync<RpcException>(() =>
            service.GetCategoryById(
                new GetCategoryByIdRequest { CategoryId = Guid.NewGuid().ToString(), UserId = Guid.NewGuid().ToString() },
                CreateContext()));
        Assert.Equal(StatusCode.NotFound, notFound.StatusCode);

        mediator
            .Setup(x => x.Send(It.IsAny<GetCategoryByIdQuery>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(CategoryDomainResult.Failure(Error.Unauthorized("AUTH_REQUIRED", "auth required")));
        var unauthorized = await Assert.ThrowsAsync<RpcException>(() =>
            service.GetCategoryById(
                new GetCategoryByIdRequest { CategoryId = Guid.NewGuid().ToString(), UserId = Guid.NewGuid().ToString() },
                CreateContext()));
        Assert.Equal(StatusCode.Unauthenticated, unauthorized.StatusCode);
    }

    [Fact]
    public async Task GetCategoryById_ShouldReturnCategoryOrEmptyResponse()
    {
        var mediator = new Mock<IMediator>();
        var logger = new Mock<ILogger<CategoryGrpcService>>();
        var service = new CategoryGrpcService(mediator.Object, logger.Object);
        var userId = Guid.NewGuid();
        var categoryId = Guid.NewGuid();
        mediator
            .Setup(x => x.Send(It.Is<GetCategoryByIdQuery>(q => q.CategoryId == categoryId && q.UserId == userId), It.IsAny<CancellationToken>()))
            .ReturnsAsync(CategoryDomainResult.Success(CategoryDto(userId, "Inbox", "#ffffff", null, categoryId)));

        using var cancellation = new CancellationTokenSource();
        var response = await service.GetCategoryById(
            new GetCategoryByIdRequest { CategoryId = categoryId.ToString(), UserId = userId.ToString() },
            new FakeServerCallContext(cancellation.Token));
        mediator.Verify(x => x.Send(It.IsAny<GetCategoryByIdQuery>(), cancellation.Token), Times.Once);

        Assert.Equal(categoryId.ToString(), response.Category.Id);
        Assert.Equal("Inbox", response.Category.Name);
        Assert.Equal("", response.Category.Icon);
        Assert.DoesNotContain(logger.Invocations, call => call.Method.Name == "Log" &&
            call.Arguments[2].ToString()!.Contains(response.Category.Name, StringComparison.Ordinal));

        mediator
            .Setup(x => x.Send(It.IsAny<GetCategoryByIdQuery>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(CategoryDomainResult.Success(null!));
        var empty = await service.GetCategoryById(
            new GetCategoryByIdRequest { CategoryId = Guid.NewGuid().ToString(), UserId = userId.ToString() },
            CreateContext());
        Assert.Null(empty.Category);
    }

    [Fact]
    public async Task GetUserCategories_ShouldRejectMissingUser()
    {
        var service = CreateService(new Mock<IMediator>());

        var ex = await Assert.ThrowsAsync<RpcException>(() =>
            service.GetUserCategories(new GetUserCategoriesRequest { UserId = "" }, CreateContext()));

        Assert.Equal(StatusCode.Unauthenticated, ex.StatusCode);
    }

    [Fact]
    public async Task CreateCategory_ShouldMapSuccess_RejectMissingUser_AndMapFailure()
    {
        var mediator = new Mock<IMediator>();
        var service = CreateService(mediator);
        var userId = Guid.NewGuid();
        var categoryId = Guid.NewGuid();
        mediator
            .Setup(x => x.Send(It.IsAny<CreateCategoryCommand>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(ApplicationResult.Success(CategoryDto(userId, "Created", "#111111", "plus", categoryId)));

        using var cancellation = new CancellationTokenSource();
        var create = await service.CreateCategory(
            new CreateCategoryRequest { UserId = userId.ToString(), Name = "Created" },
            new FakeServerCallContext(cancellation.Token));
        mediator.Verify(x => x.Send(It.IsAny<CreateCategoryCommand>(), cancellation.Token), Times.Once);
        Assert.Equal(categoryId.ToString(), create.Id);

        // An empty/invalid owner is rejected before the handler runs (no orphan category).
        var missingUser = await Assert.ThrowsAsync<RpcException>(() =>
            service.CreateCategory(new CreateCategoryRequest { UserId = "", Name = "x" }, CreateContext()));
        Assert.Equal(StatusCode.Unauthenticated, missingUser.StatusCode);

        mediator
            .Setup(x => x.Send(It.IsAny<CreateCategoryCommand>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(ApplicationResult.Failure<CategoryDto>("CREATE_FAILED", "create failed"));
        var createFailed = await Assert.ThrowsAsync<RpcException>(() =>
            service.CreateCategory(new CreateCategoryRequest { UserId = userId.ToString(), Name = "Bad" }, CreateContext()));
        Assert.Equal(StatusCode.Internal, createFailed.StatusCode);
    }

    [Fact]
    public async Task UpdateAndDeleteCategory_ShouldBeRefusedOverGrpc()
    {
        var mediator = new Mock<IMediator>();
        var service = CreateService(mediator);

        // Mutations carry no owner identity over gRPC, so the surface refuses them outright.
        var update = await Assert.ThrowsAsync<RpcException>(() =>
            service.UpdateCategory(new UpdateCategoryRequest { Id = Guid.NewGuid().ToString(), Name = "x" }, CreateContext()));
        Assert.Equal(StatusCode.PermissionDenied, update.StatusCode);

        var delete = await Assert.ThrowsAsync<RpcException>(() =>
            service.DeleteCategory(new DeleteCategoryRequest { Id = Guid.NewGuid().ToString() }, CreateContext()));
        Assert.Equal(StatusCode.PermissionDenied, delete.StatusCode);

        // The refused mutations must never reach the handler.
        mediator.Verify(x => x.Send(It.IsAny<UpdateCategoryCommand>(), It.IsAny<CancellationToken>()), Times.Never);
        mediator.Verify(x => x.Send(It.IsAny<DeleteCategoryCommand>(), It.IsAny<CancellationToken>()), Times.Never);
    }

    private static CategoryGrpcService CreateService(Mock<IMediator> mediator)
        => new(mediator.Object, Mock.Of<ILogger<CategoryGrpcService>>());

    private static ServerCallContext CreateContext() => new FakeServerCallContext();

    private static CategoryDto CategoryDto(
        Guid userId,
        string name,
        string color,
        string? icon,
        Guid? id = null)
        => new()
        {
            Id = id ?? Guid.NewGuid(),
            UserId = userId,
            Name = name,
            Description = null,
            Color = color,
            Icon = icon,
            DisplayOrder = 0,
            CreatedAt = DateTime.UtcNow
        };
}
