using System.Text.Json;
using MediatR;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc.Infrastructure;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;
using Moq;
using Planora.BuildingBlocks.Application.Context;
using Planora.BuildingBlocks.Application.Validation;
using Planora.BuildingBlocks.Domain.Interfaces;
using Planora.BuildingBlocks.Infrastructure.Middleware;
using Planora.Category.Api.Controllers;
using Planora.Category.Application;
using Planora.Category.Application.Features.Categories.Commands.CreateCategory;
using Planora.Category.Application.Features.Categories.Commands.UpdateCategory;
using Planora.Category.Application.Features.Categories.Queries.GetCategoryById;
using Planora.Category.Domain.Repositories;
using CategoryEntity = Planora.Category.Domain.Entities.Category;

namespace Planora.UnitTests.Services.CategoryApi.Handlers;

public sealed class CategoryPipelineTests
{
    private readonly Guid _owner = Guid.NewGuid();
    private readonly Mock<ICategoryRepository> _repository = new();
    private readonly Mock<IUnitOfWork> _unitOfWork = new();

    [Fact]
    [Trait("TestType", "Regression")]
    public async Task Create_EmptyColorReturnsValidationErrorInsteadOfStorageFailure()
    {
        using var provider = CreateProvider();
        var controller = new CategoriesController(provider.GetRequiredService<IMediator>(),
            NullLogger<CategoriesController>.Instance);
        var command = JsonSerializer.Deserialize<CreateCategoryCommand>(
            """{"name":"Work","color":""}""", JsonSerializerOptions.Web)!;
        var context = new DefaultHttpContext { RequestServices = provider };
        using var body = new MemoryStream();
        context.Response.Body = body;
        int? actionStatus = null;
        var middleware = new EnhancedGlobalExceptionHandlerMiddleware(async _ =>
        {
            var response = await controller.CreateCategory(command);
            actionStatus = (response.Result as IStatusCodeActionResult)?.StatusCode;
        }, NullLogger<EnhancedGlobalExceptionHandlerMiddleware>.Instance);

        await middleware.InvokeAsync(context);

        Assert.Equal(StatusCodes.Status400BadRequest, actionStatus ?? context.Response.StatusCode);
        body.Position = 0;
        using var json = await JsonDocument.ParseAsync(body);
        var error = json.RootElement.GetProperty("error");
        Assert.Equal("VALIDATION.INVALID_INPUT", error.GetProperty("code").GetString());
        Assert.Contains(nameof(command.Color), error.GetProperty("message").GetString());
    }

    [Theory]
    [InlineData("")]
    [InlineData(" ")]
    [InlineData("#12345G")]
    [Trait("TestType", "Regression")]
    public async Task Create_InvalidColorFailsValidationBeforePersistence(string color)
    {
        using var provider = CreateProvider();
        var command = new CreateCategoryCommand(null, "Work", null, color, null);

        var error = await Assert.ThrowsAsync<ValidationException>(() =>
            provider.GetRequiredService<ISender>().Send(command));

        Assert.Equal(nameof(command.Color), Assert.Single(error.Errors).Key);
        _repository.VerifyNoOtherCalls();
        _unitOfWork.VerifyNoOtherCalls();
    }

    [Theory]
    [InlineData("""{"name":"Work"}""", "#000000")]
    [InlineData("""{"name":"Work","color":null}""", "#000000")]
    [InlineData("""{"name":"Work","color":"#007BFF"}""", "#007BFF")]
    [InlineData("""{"name":"Work","color":"#aBC123"}""", "#aBC123")]
    public async Task Create_OnlyMissingOrNullColorUsesDefault(string json, string expected)
    {
        using var provider = CreateProvider();
        var command = JsonSerializer.Deserialize<CreateCategoryCommand>(json, JsonSerializerOptions.Web)!;

        var result = await provider.GetRequiredService<ISender>().Send(command);

        Assert.True(result.IsSuccess);
        Assert.Equal(expected, result.Value!.Color);
        _repository.Verify(r => r.AddAsync(It.Is<CategoryEntity>(c => c.Color == expected && c.UserId == _owner),
            It.IsAny<CancellationToken>()), Times.Once);
        _unitOfWork.Verify(u => u.SaveChangesAsync(It.IsAny<CancellationToken>()), Times.Once);
    }

    [Fact]
    public async Task Update_EmptyColorStillPreservesStoredColor()
    {
        using var provider = CreateProvider();
        var category = OwnedCategory();

        var result = await provider.GetRequiredService<ISender>().Send(
            new UpdateCategoryCommand(category.Id, Name: "Renamed", Color: ""));

        Assert.True(result.IsSuccess);
        Assert.Equal("Renamed", result.Value!.Name);
        Assert.Equal("#123456", result.Value.Color);
        Assert.Equal("calendar", result.Value.Icon);
    }

    [Fact]
    [Trait("TestType", "Regression")]
    public async Task Update_SaveFailureReturnsSafeErrorWithoutDto()
    {
        using var provider = CreateProvider();
        var category = OwnedCategory();
        using var cancellation = new CancellationTokenSource();
        _unitOfWork.Setup(u => u.SaveChangesAsync(cancellation.Token))
            .ThrowsAsync(new InvalidOperationException("private storage detail"));

        var result = await provider.GetRequiredService<ISender>().Send(
            new UpdateCategoryCommand(category.Id, Name: "Renamed"), cancellation.Token);

        _repository.Verify(r => r.Update(category), Times.Once);
        _unitOfWork.Verify(u => u.SaveChangesAsync(cancellation.Token), Times.Once);
        Assert.True(result.IsFailure);
        Assert.Equal("UPDATE_FAILED", result.Error!.Code);
        Assert.Equal("Failed to update the category.", result.Error.Message);
        Assert.Throws<InvalidOperationException>(() => result.Value);
    }

    [Fact]
    [Trait("TestType", "Security")]
    public async Task GetById_WithoutExplicitOwnerUsesCurrentUserAndRequestedId()
    {
        using var provider = CreateProvider();
        var category = CategoryEntity.Create(_owner, "Work", null, "#123456", null, 0);
        using var cancellation = new CancellationTokenSource();
        _repository.Setup(r => r.GetByIdAndUserIdAsync(category.Id, _owner, cancellation.Token))
            .ReturnsAsync(category);

        var result = await provider.GetRequiredService<ISender>().Send(
            new GetCategoryByIdQuery(category.Id), cancellation.Token);

        Assert.True(result.IsSuccess);
        Assert.Equal(category.Id, result.Value!.Id);
        Assert.Equal(_owner, result.Value.UserId);
        _repository.Verify(r => r.GetByIdAndUserIdAsync(category.Id, _owner, cancellation.Token), Times.Once);
        _repository.VerifyNoOtherCalls();
    }

    private CategoryEntity OwnedCategory()
    {
        var category = CategoryEntity.Create(_owner, "Work", null, "#123456", "calendar", 0);
        _repository.Setup(r => r.GetByIdAsync(category.Id, It.IsAny<CancellationToken>())).ReturnsAsync(category);
        return category;
    }

    private ServiceProvider CreateProvider() => new ServiceCollection()
        .AddLogging()
        .AddCategoryApplication()
        .AddSingleton(Mock.Of<ICurrentUserContext>(c => c.UserId == _owner))
        .AddSingleton(_repository.Object)
        .AddSingleton<IRepository<CategoryEntity>>(_repository.Object)
        .AddSingleton(_unitOfWork.Object)
        .BuildServiceProvider();
}
