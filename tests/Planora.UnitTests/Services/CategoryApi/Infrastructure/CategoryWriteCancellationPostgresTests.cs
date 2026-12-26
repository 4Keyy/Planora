using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Diagnostics;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Moq;
using Planora.BuildingBlocks.Application.Context;
using Planora.BuildingBlocks.Application.Messaging;
using Planora.BuildingBlocks.Application.Messaging.Events;
using Planora.BuildingBlocks.Infrastructure.Messaging;
using Planora.Category.Application;
using Planora.Category.Application.Features.Categories.Commands.CreateCategory;
using Planora.Category.Application.Features.Categories.Commands.DeleteCategory;
using Planora.Category.Application.Features.Categories.Commands.UpdateCategory;
using Planora.Category.Infrastructure;
using Planora.Category.Infrastructure.Persistence;
using Planora.UnitTests.BuildingBlocks.Retention.Postgres;
using CategoryEntity = Planora.Category.Domain.Entities.Category;

namespace Planora.UnitTests.Services.CategoryApi.Infrastructure;

public sealed class CategoryWriteCancellationPostgresTests
{
    [PostgresFact]
    public Task Create_CallerCancelsAtSave() => VerifyCancellation((services, _, token) =>
        ActivatorUtilities.CreateInstance<CreateCategoryCommandHandler>(services)
            .Handle(new CreateCategoryCommand(null, "New", null, "#123456", null), token));

    [PostgresFact]
    public Task Update_CallerCancelsAtSave() => VerifyCancellation((services, id, token) =>
        ActivatorUtilities.CreateInstance<UpdateCategoryCommandHandler>(services)
            .Handle(new UpdateCategoryCommand(id, Name: "Changed"), token));

    [PostgresFact]
    public Task Delete_CallerCancelsAtSave_AnotherRequestCommitsExactlyOneEvent() =>
        VerifyCancellation((services, id, token) =>
            ActivatorUtilities.CreateInstance<DeleteCategoryCommandHandler>(services)
                .Handle(new DeleteCategoryCommand(id), token), retryDelete: true);

    private static async Task VerifyCancellation(
        Func<IServiceProvider, Guid, CancellationToken, Task> write, bool retryDelete = false)
    {
        await using var database = await TemporaryDatabase.CreateAsync();
        using var request = new CancellationTokenSource();
        var owner = Guid.NewGuid();
        var configuration = new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["ConnectionStrings:CategoryDatabase"] = database.ConnectionString
        }).Build();
        var services = new ServiceCollection();
        services.AddLogging();
        services.AddCategoryApplication();
        services.AddCategoryInfrastructure(configuration);
        services.AddScoped<IDomainEventDispatcher, DomainEventDispatcher>();
        services.AddSingleton(Mock.Of<ICurrentUserContext>(user => user.UserId == owner));
        services.ConfigureDbContext<CategoryDbContext>(options => options.AddInterceptors(new CancelAtSave(request)));
        await using var provider = services.BuildServiceProvider(validateScopes: true);

        await using var observer = new CategoryDbContext(database.Options<CategoryDbContext>(), Mock.Of<IDomainEventDispatcher>());
        await observer.Database.MigrateAsync();
        var category = CategoryEntity.Create(owner, "Original", null, "#123456", null, 0);
        observer.Categories.Add(category);
        await observer.SaveChangesAsync();
        observer.ChangeTracker.Clear();

        await using (var scope = provider.CreateAsyncScope())
        {
            var cancelled = await Assert.ThrowsAnyAsync<OperationCanceledException>(
                () => write(scope.ServiceProvider, category.Id, request.Token));
            Assert.True(request.IsCancellationRequested);
            Assert.Equal(request.Token, cancelled.CancellationToken);
        }

        var original = await observer.Categories.AsNoTracking().IgnoreQueryFilters().SingleAsync();
        Assert.Equal(category.Id, original.Id);
        Assert.Equal("Original", original.Name);
        Assert.False(original.IsDeleted);
        Assert.False(await observer.OutboxMessages.AnyAsync());

        if (!retryDelete) return;

        await using var retry = provider.CreateAsyncScope();
        var handler = ActivatorUtilities.CreateInstance<DeleteCategoryCommandHandler>(retry.ServiceProvider);
        var command = new DeleteCategoryCommand(category.Id);
        Assert.True((await handler.Handle(command, CancellationToken.None)).IsSuccess);
        Assert.True(await observer.Categories.IgnoreQueryFilters().Select(c => c.IsDeleted).SingleAsync());
        Assert.Equal("CATEGORY_NOT_FOUND", (await handler.Handle(command, CancellationToken.None)).Error!.Code);
        var message = await observer.OutboxMessages.SingleAsync();
        Assert.Equal(typeof(CategoryDeletedIntegrationEvent).AssemblyQualifiedName, message.Type);
        var deleted = JsonSerializer.Deserialize<CategoryDeletedIntegrationEvent>(message.Content);
        Assert.NotNull(deleted);
        Assert.Equal(category.Id, deleted.CategoryId);
        Assert.Equal(owner, deleted.UserId);
    }

    private sealed class CancelAtSave(CancellationTokenSource request) : SaveChangesInterceptor
    {
        public override ValueTask<InterceptionResult<int>> SavingChangesAsync(
            DbContextEventData eventData, InterceptionResult<int> result, CancellationToken cancellationToken = default)
        {
            // Let the provider observe cancellation before sending the write.
            if (cancellationToken == request.Token) request.Cancel();
            return ValueTask.FromResult(result);
        }
    }
}
