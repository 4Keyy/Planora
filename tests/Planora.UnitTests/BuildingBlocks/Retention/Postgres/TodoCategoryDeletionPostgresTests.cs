using AutoMapper;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Diagnostics;
using Microsoft.Extensions.Logging.Abstractions;
using Moq;
using Planora.BuildingBlocks.Application.Context;
using Planora.BuildingBlocks.Application.Messaging.Events;
using Planora.Todo.Application.DTOs;
using Planora.Todo.Application.Features.Todos.Events;
using Planora.Todo.Application.Features.Todos.Queries.GetCategoryTaskCounts;
using Planora.Todo.Application.Features.Todos.Queries.GetUserTodos;
using Planora.Todo.Application.Interfaces;
using Planora.Todo.Application.Services;
using Planora.Todo.Domain.Entities;
using Planora.Todo.Infrastructure.Persistence;
using Planora.Todo.Infrastructure.Persistence.Repositories;

namespace Planora.UnitTests.BuildingBlocks.Retention.Postgres;

[Trait("TestType", "Integration")]
public sealed class TodoCategoryDeletionPostgresTests
{
    private readonly Guid _viewer = Guid.NewGuid();
    private readonly Guid _friend = Guid.NewGuid();
    private readonly Guid _deleted = Guid.NewGuid();
    private readonly Guid _kept = Guid.NewGuid();

    private Task DeliverAsync(TodoDbContext db, CancellationToken ct = default) =>
        new CategoryDeletedEventHandler(new TodoRepository(db),
            NullLogger<CategoryDeletedEventHandler>.Instance)
            .HandleAsync(new CategoryDeletedIntegrationEvent(_deleted, _viewer), ct);

    [PostgresFact]
    public async Task OwnerCleanup_ClearsRootAndChildWithoutTouchingOtherAccountsOrCategories()
    {
        await using var database = await TemporaryDatabase.CreateAsync();
        var options = database.Options<TodoDbContext>();
        var root = TodoItem.Create(_viewer, "root", categoryId: _deleted);
        var child = TodoItem.CreateSubtask(root, _viewer, "child", null);
        var unrelated = TodoItem.Create(_viewer, "same user", categoryId: _kept);
        var other = TodoItem.Create(_friend, "other account", categoryId: _deleted);
        DateTime? otherUpdatedAt;
        await using (var seed = new TodoDbContext(options))
        {
            await TodoDatabaseStartup.EnsureReadyAsync(seed, NullLogger.Instance, CancellationToken.None);
            seed.AddRange(root, child, unrelated, other);
            await seed.SaveChangesAsync();
            otherUpdatedAt = await seed.TodoItems.AsNoTracking().Where(t => t.Id == other.Id)
                .Select(t => t.UpdatedAt).SingleAsync();
        }

        await using (var consumer = new TodoDbContext(options))
            await DeliverAsync(consumer);

        await using var verify = new TodoDbContext(options);
        var rows = await verify.TodoItems.AsNoTracking().ToDictionaryAsync(t => t.Id);
        Assert.Equal(4, rows.Count);
        Assert.Null(rows[root.Id].CategoryId);
        Assert.Null(rows[child.Id].CategoryId);
        Assert.Equal(_viewer, rows[root.Id].UpdatedBy);
        Assert.Equal(root.Id, rows[child.Id].ParentTodoId);
        Assert.Equal(_kept, rows[unrelated.Id].CategoryId);
        Assert.Equal(_deleted, rows[other.Id].CategoryId);
        Assert.Equal(otherUpdatedAt, rows[other.Id].UpdatedAt);

        await using (var replay = new TodoDbContext(options))
            await DeliverAsync(replay);
        var after = await verify.TodoItems.AsNoTracking().SingleAsync(t => t.Id == root.Id);
        Assert.Equal(rows[root.Id].UpdatedAt, after.UpdatedAt);
    }

    [PostgresFact]
    public async Task ViewerOnlyCleanup_RemovesFilterAndCountsButKeepsTheTaskAndPersonalFlags()
    {
        await using var database = await TemporaryDatabase.CreateAsync();
        var options = database.Options<TodoDbContext>();
        TodoItem Shared(string title) =>
            TodoItem.Create(_friend, title, categoryId: _kept, sharedWithUserIds: [_viewer]);
        var active = Shared("shared");
        var completed = Shared("personally completed");
        var kept = Shared("filed separately");
        var completedAt = new DateTime(2026, 12, 1, 0, 0, 0, DateTimeKind.Utc);
        var another = Guid.NewGuid();
        await using (var seed = new TodoDbContext(options))
        {
            await TodoDatabaseStartup.EnsureReadyAsync(seed, NullLogger.Instance, CancellationToken.None);
            seed.AddRange(active, completed, kept);
            await seed.SaveChangesAsync();
            seed.UserTodoViewPreferences.AddRange(
                new() { ViewerId = _viewer, TodoItemId = active.Id, ViewerCategoryId = _deleted },
                new() { ViewerId = _viewer, TodoItemId = completed.Id, ViewerCategoryId = _deleted,
                    HiddenByViewer = true, CompletedByViewer = true, CompletedByViewerAt = completedAt },
                new() { ViewerId = _viewer, TodoItemId = kept.Id, ViewerCategoryId = _kept },
                new() { ViewerId = another, TodoItemId = active.Id, ViewerCategoryId = _deleted });
            await seed.SaveChangesAsync();
        }

        await CheckListsAsync(options, active.Id, true);
        await using (var consumer = new TodoDbContext(options))
            await DeliverAsync(consumer);
        await using (var replay = new TodoDbContext(options))
            await DeliverAsync(replay);
        await CheckListsAsync(options, active.Id, false);

        await using var verify = new TodoDbContext(options);
        var prefs = await verify.UserTodoViewPreferences.AsNoTracking()
            .ToDictionaryAsync(p => (p.ViewerId, p.TodoItemId));
        Assert.Equal(4, prefs.Count);
        Assert.Null(prefs[(_viewer, active.Id)].ViewerCategoryId);
        var finished = prefs[(_viewer, completed.Id)];
        Assert.Null(finished.ViewerCategoryId);
        Assert.True(finished.HiddenByViewer);
        Assert.True(finished.CompletedByViewer);
        Assert.Equal(completedAt, finished.CompletedByViewerAt);
        Assert.Equal(_kept, prefs[(_viewer, kept.Id)].ViewerCategoryId);
        Assert.Equal(_deleted, prefs[(another, active.Id)].ViewerCategoryId);
        Assert.All(await verify.TodoItems.ToListAsync(), t => Assert.Equal(_kept, t.CategoryId));
    }

    [PostgresFact]
    public async Task TransientRetry_RereadsAssignmentsBeforeClearingOtherTasks()
    {
        await using var database = await TemporaryDatabase.CreateAsync();
        var options = database.Options<TodoDbContext>();
        var moved = TodoItem.Create(_viewer, "moved", categoryId: _deleted);
        var other = TodoItem.Create(_viewer, "still assigned", categoryId: _deleted);
        await using (var seed = new TodoDbContext(options))
        {
            await TodoDatabaseStartup.EnsureReadyAsync(seed, NullLogger.Instance, CancellationToken.None);
            seed.AddRange(moved, other);
            await seed.SaveChangesAsync();
        }

        var attempts = 0;
        var failOnce = new BeforeSave(async _ =>
        {
            if (++attempts != 1) return;
            await using var writer = new TodoDbContext(options);
            var current = await writer.TodoItems.SingleAsync(t => t.Id == moved.Id);
            current.UpdateCategory(_kept, _viewer);
            await writer.SaveChangesAsync();
            throw new TimeoutException("Transient failure after the first read");
        });
        var retrying = new DbContextOptionsBuilder<TodoDbContext>(options)
            .UseNpgsql(o => o.EnableRetryOnFailure()).AddInterceptors(failOnce).Options;
        await using (var reader = new TodoDbContext(retrying))
            await DeliverAsync(reader);

        Assert.Equal(2, attempts);
        await using var verify = new TodoDbContext(options);
        var rows = await verify.TodoItems.AsNoTracking().ToDictionaryAsync(t => t.Id);
        Assert.Equal(_kept, rows[moved.Id].CategoryId);
        Assert.Null(rows[other.Id].CategoryId);
    }

    [PostgresFact]
    public Task Conflict_RollsBackViewerCleanupAndPreservesConcurrentMoveOnReplay() =>
        CheckRollbackAsync(cancel: false);

    [PostgresFact]
    public Task Cancellation_RollsBackViewerCleanupAndCanBeRetried() =>
        CheckRollbackAsync(cancel: true);

    private async Task CheckRollbackAsync(bool cancel)
    {
        await using var database = await TemporaryDatabase.CreateAsync();
        var options = database.Options<TodoDbContext>();
        var own = TodoItem.Create(_viewer, "original", categoryId: _deleted);
        var shared = TodoItem.Create(_friend, "shared", sharedWithUserIds: [_viewer]);
        await using (var seed = new TodoDbContext(options))
        {
            await TodoDatabaseStartup.EnsureReadyAsync(seed, NullLogger.Instance, CancellationToken.None);
            seed.AddRange(own, shared);
            await seed.SaveChangesAsync();
            seed.UserTodoViewPreferences.Add(new UserTodoViewPreference
                { ViewerId = _viewer, TodoItemId = shared.Id, ViewerCategoryId = _deleted });
            await seed.SaveChangesAsync();
        }

        using var stop = new CancellationTokenSource();
        var barrier = new BeforeSave(async db =>
        {
            var entry = db.ChangeTracker.Entries<TodoItem>().Single();
            Assert.NotEqual(0u, entry.Property<uint>("xmin").OriginalValue);
            Assert.Null(await db.UserTodoViewPreferences.AsNoTracking().Select(p => p.ViewerCategoryId).SingleAsync());
            if (cancel)
            {
                stop.Cancel();
                return;
            }

            await using var writer = new TodoDbContext(options);
            var current = await writer.TodoItems.SingleAsync(t => t.Id == own.Id);
            current.UpdateTitle("newer edit", _viewer);
            current.UpdateCategory(_kept, _viewer);
            await writer.SaveChangesAsync();
        });
        var readOptions = new DbContextOptionsBuilder<TodoDbContext>(options)
            .UseNpgsql(o => o.EnableRetryOnFailure()).AddInterceptors(barrier).Options;
        await using (var reader = new TodoDbContext(readOptions))
        {
            if (cancel)
                await Assert.ThrowsAnyAsync<OperationCanceledException>(() => DeliverAsync(reader, stop.Token));
            else
                await Assert.ThrowsAsync<DbUpdateConcurrencyException>(() => DeliverAsync(reader, stop.Token));
        }

        await using var verify = new TodoDbContext(options);
        var before = await verify.UserTodoViewPreferences.AsNoTracking().SingleAsync();
        Assert.Equal(_deleted, before.ViewerCategoryId);
        var original = await verify.TodoItems.AsNoTracking().SingleAsync(t => t.Id == own.Id);
        Assert.Equal(cancel ? _deleted : _kept, original.CategoryId);
        await using (var retry = new TodoDbContext(options))
            await DeliverAsync(retry);

        var after = await verify.TodoItems.AsNoTracking().SingleAsync(t => t.Id == own.Id);
        Assert.Equal(cancel ? "original" : "newer edit", after.Title);
        Assert.Equal(cancel ? (Guid?)null : _kept, after.CategoryId);
        Assert.Null((await verify.UserTodoViewPreferences.AsNoTracking().SingleAsync()).ViewerCategoryId);
    }

    private sealed class BeforeSave(Func<TodoDbContext, Task> action) : SaveChangesInterceptor
    {
        public override async ValueTask<InterceptionResult<int>> SavingChangesAsync(
            DbContextEventData eventData, InterceptionResult<int> result,
            CancellationToken cancellationToken = default)
        {
            await action((TodoDbContext)eventData.Context!);
            return result;
        }
    }

    private async Task CheckListsAsync(DbContextOptions<TodoDbContext> options, Guid activeId, bool assigned)
    {
        await using var db = new TodoDbContext(options);
        var repository = new TodoRepository(db);
        var prefs = new UserTodoViewPreferenceRepository(db);
        var viewer = new Mock<ICurrentUserContext>();
        viewer.SetupGet(c => c.UserId).Returns(_viewer);
        var friends = new Mock<IFriendshipService>();
        friends.Setup(f => f.GetFriendshipsAsync(_viewer, It.IsAny<CancellationToken>()))
            .ReturnsAsync([new FriendshipInfo(_friend, null)]);
        var counts = await new GetCategoryTaskCountsQueryHandler(repository, prefs, friends.Object,
                viewer.Object, NullLogger<GetCategoryTaskCountsQueryHandler>.Instance)
            .Handle(new GetCategoryTaskCountsQuery(), CancellationToken.None);
        Assert.Equal(assigned ? 1 : 0, counts.Where(c => c.CategoryId == _deleted).Sum(c => c.OpenCount));
        Assert.Equal(1, counts.Single(c => c.CategoryId == _kept).OpenCount);
        var mapper = new MapperConfiguration(cfg => cfg.AddProfile<TodoItemMappingProfile>(), NullLoggerFactory.Instance).CreateMapper();
        var labels = new Dictionary<CategoryLookup, CategoryInfo>
        {
            [new(_viewer, _kept)] = new(_kept, _viewer, "Kept", null, null),
            [new(_friend, _kept)] = new(_kept, _friend, "Author hint", null, null)
        };
        if (assigned)
            labels[new(_viewer, _deleted)] = new(_deleted, _viewer, "Personal", null, null);

        var categories = new Mock<ICategoryGrpcClient>();
        categories.Setup(c => c.GetCategoryInfoAsync(It.IsAny<Guid>(), It.IsAny<Guid>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync((Guid id, Guid owner, CancellationToken _) => labels.GetValueOrDefault(new(owner, id)));
        categories.Setup(c => c.GetCategoryInfosAsync(It.IsAny<IReadOnlyCollection<CategoryLookup>>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync((IReadOnlyCollection<CategoryLookup> keys, CancellationToken _) =>
                (IReadOnlyDictionary<CategoryLookup, CategoryInfo>)labels
                    .Where(entry => keys.Contains(entry.Key)).ToDictionary(entry => entry.Key, entry => entry.Value));
        var list = new GetUserTodosQueryHandler(repository, mapper, NullLogger<GetUserTodosQueryHandler>.Instance,
            viewer.Object, categories.Object, friends.Object, prefs);
        var filtered = await list.Handle(new GetUserTodosQuery(null, CategoryId: _deleted, IsCompleted: false), CancellationToken.None);
        Assert.Equal(assigned ? 1 : 0, filtered.TotalCount);
        var all = await list.Handle(new GetUserTodosQuery(null, IsCompleted: false), CancellationToken.None);
        var active = all.Items.Single(t => t.Id == activeId);
        Assert.Equal(assigned ? _deleted : (Guid?)null, active.CategoryId);
        Assert.Equal(assigned ? "Personal" : null, active.CategoryName);
        Assert.Equal("Author hint", active.AuthorCategoryName);
        Assert.Equal("Kept", all.Items.Single(t => t.CategoryId == _kept).CategoryName);
    }
}
