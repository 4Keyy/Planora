using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging.Abstractions;
using Moq;
using Planora.BuildingBlocks.Application.Context;
using Planora.BuildingBlocks.Application.Messaging.Events;
using Planora.Todo.Application.Features.Todos.Commands.SetViewerPreference;
using Planora.Todo.Application.Interfaces;
using Planora.Todo.Application.Services;
using Planora.Todo.Domain.Entities;
using Planora.Todo.Infrastructure.Persistence;
using Planora.Todo.Infrastructure.Persistence.Repositories;
using Planora.UnitTests.BuildingBlocks.Retention.Postgres;

namespace Planora.UnitTests.Services.TodoApi.Infrastructure;

public sealed class ViewerWritePostgresTests
{
    [PostgresFact]
    public async Task SimultaneousFirstWrites_MergeIndependentFieldsAndDoNotDuplicateCompletion()
    {
        await using var database = await TemporaryDatabase.CreateAsync();
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(30));
        var token = timeout.Token;
        var owner = Guid.NewGuid();
        var viewer = Guid.NewGuid();
        var category = Guid.NewGuid();
        var task = TodoItem.Create(owner, "Shared", sharedWithUserIds: [viewer]);
        task.AddWorker(viewer);
        await using var db = new TodoDbContext(database.Options<TodoDbContext>());
        await db.Database.EnsureCreatedAsync(token);
        db.TodoItems.Add(task);
        await db.SaveChangesAsync(token);

        var ready = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var count = 0;
        var friends = new Mock<IFriendshipService>();
        friends.Setup(f => f.AreFriendsAsync(viewer, owner, It.IsAny<CancellationToken>()))
            .Returns(async () =>
            {
                if (Interlocked.Increment(ref count) == 4) ready.TrySetResult();
                await ready.Task.WaitAsync(token);
                return true;
            });
        friends.Setup(f => f.GetFriendshipsAsync(owner, It.IsAny<CancellationToken>()))
            .ReturnsAsync([new FriendshipInfo(viewer, null)]);
        var categories = new Mock<ICategoryGrpcClient>();
        categories.Setup(c => c.GetCategoryInfoAsync(category, viewer, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new CategoryInfo(category, viewer, "Travel", "#123456", "map"));

        async Task Save(SetViewerPreferenceCommand command)
        {
            await using var context = new TodoDbContext(database.Options<TodoDbContext>());
            var user = Mock.Of<ICurrentUserContext>(u => u.UserId == viewer);
            var handler = new SetViewerPreferenceCommandHandler(new TodoRepository(context),
                new TodoUnitOfWork(context), user, new UserTodoViewPreferenceRepository(context),
                friends.Object, categories.Object, NullLogger<SetViewerPreferenceCommandHandler>.Instance,
                new OutboxRepository(context), new ViewerWriteScope(context));
            Assert.True((await handler.Handle(command, token)).IsSuccess);
        }

        await Task.WhenAll(
            Save(new(task.Id, HiddenByViewer: true)),
            Save(new(task.Id, ViewerCategoryId: category, UpdateViewerCategory: true)),
            Save(new(task.Id, CompletedByViewer: true)),
            Save(new(task.Id, CompletedByViewer: true)));
        var saved = await db.UserTodoViewPreferences.AsNoTracking().SingleAsync(token);
        Assert.True(saved.HiddenByViewer);
        Assert.Equal(category, saved.ViewerCategoryId);
        Assert.True(saved.CompletedByViewer);
        Assert.NotNull(saved.CompletedByViewerAt);
        Assert.Empty(await db.Set<TodoItemWorker>().AsNoTracking().ToListAsync(token));
        var events = await db.OutboxMessages.AsNoTracking().ToListAsync(token);
        Assert.Single(events, m => m.Type.Contains(nameof(TaskActivityIntegrationEvent)));
        Assert.Single(events, m => m.Content.Contains("task.review"));
    }

    [PostgresFact]
    public async Task ConcurrentLastViewers_ProduceASingleMilestone_AndRepeatedCompletionAddsNothing()
    {
        await using var database = await TemporaryDatabase.CreateAsync();
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(30));
        var token = timeout.Token;
        var owner = Guid.NewGuid();
        var a = Guid.NewGuid();
        var b = Guid.NewGuid();
        var task = TodoItem.Create(owner, "Shared", sharedWithUserIds: [a, b]);
        await using var db = new TodoDbContext(database.Options<TodoDbContext>());
        await db.Database.EnsureCreatedAsync(token);
        db.TodoItems.Add(task);
        await db.SaveChangesAsync(token);
        var ready = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var count = 0;
        var friends = new Mock<IFriendshipService>();
        friends.Setup(f => f.AreFriendsAsync(It.IsAny<Guid>(), owner, It.IsAny<CancellationToken>()))
            .ReturnsAsync(true);
        friends.Setup(f => f.GetFriendshipsAsync(owner, It.IsAny<CancellationToken>()))
            .Returns(async () =>
            {
                if (Interlocked.Increment(ref count) == 2) ready.TrySetResult();
                await ready.Task.WaitAsync(token);
                return new[] { new FriendshipInfo(a, null), new FriendshipInfo(b, null) };
            });

        async Task Complete(Guid id)
        {
            await using var context = new TodoDbContext(database.Options<TodoDbContext>());
            var user = Mock.Of<ICurrentUserContext>(u => u.UserId == id);
            var handler = new SetViewerPreferenceCommandHandler(new TodoRepository(context),
                new TodoUnitOfWork(context), user, new UserTodoViewPreferenceRepository(context),
                friends.Object, Mock.Of<ICategoryGrpcClient>(), NullLogger<SetViewerPreferenceCommandHandler>.Instance,
                new OutboxRepository(context), new ViewerWriteScope(context));
            var result = await handler.Handle(new SetViewerPreferenceCommand(task.Id, CompletedByViewer: true), token);
            Assert.True(result.IsSuccess);
        }

        await Task.WhenAll(Complete(a), Complete(b));
        await Task.WhenAll(Complete(a), Complete(a));
        var events = await db.OutboxMessages.AsNoTracking().ToListAsync(token);
        Assert.Equal(2, events.Count(m => m.Type.Contains(nameof(TaskActivityIntegrationEvent))));
        var milestone = Assert.Single(events, m => m.Content.Contains("task.review"));
        Assert.Contains($"\"UserId\":\"{owner}\"", milestone.Content);
        Assert.Equal(2, await db.UserTodoViewPreferences.CountAsync(p => p.CompletedByViewer, token));
    }
}
