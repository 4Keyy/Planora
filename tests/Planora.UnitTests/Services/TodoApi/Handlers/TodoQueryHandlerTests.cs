using System.Linq.Expressions;
using AutoMapper;
using Planora.BuildingBlocks.Domain.Exceptions;
using Planora.BuildingBlocks.Domain.Interfaces;
using Planora.BuildingBlocks.Application.Context;
using Planora.Todo.Application.DTOs;
using Planora.Todo.Application.Features.Todos.Queries.GetPublicTodos;
using Planora.Todo.Application.Features.Todos.Queries.GetTodoById;
using Planora.Todo.Application.Features.Todos.Queries.GetUserTodos;
using Planora.Todo.Application.Interfaces;
using Planora.Todo.Application.Services;
using Planora.Todo.Domain.Entities;
using Planora.Todo.Domain.Enums;
using Planora.Todo.Domain.Repositories;
using Planora.Todo.Domain.ValueObjects;
using Microsoft.Extensions.Logging;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;
using Moq;
using Planora.BuildingBlocks.Infrastructure.Retention;
using Planora.Todo.Infrastructure.Persistence;
using Planora.Todo.Infrastructure.Persistence.Repositories;
using Planora.Todo.Infrastructure.Retention;
using Planora.UnitTests.BuildingBlocks.Retention.Postgres;

namespace Planora.UnitTests.Services.TodoApi.Handlers;

public class TodoQueryHandlerTests
{
    private static TodoDbContext CreateInMemoryContext() => new(new DbContextOptionsBuilder<TodoDbContext>()
        .UseInMemoryDatabase(Guid.NewGuid().ToString()).Options);

    [Fact]
    public async Task GetUserTodos_ShouldRejectMissingUserContext()
    {
        var fixture = new TodoQueryFixture(Guid.Empty);

        await Assert.ThrowsAsync<UnauthorizedAccessException>(() =>
            fixture.CreateGetUserTodosHandler().Handle(
                new GetUserTodosQuery(null),
                CancellationToken.None));

        fixture.Repository.Verify(
            x => x.GetPagedWithIncludesAsync(
                It.IsAny<Expression<Func<TodoItem, bool>>>(),
                It.IsAny<int>(),
                It.IsAny<int>(),
                It.IsAny<bool>(),
                It.IsAny<Guid?>(),
                It.IsAny<CancellationToken>()),
            Times.Never);
    }

    [Fact]
    public async Task CompletedArchive_FiltersByMultipleViewerCategoriesBeforeCountingAndPaging()
    {
        var viewer = Guid.NewGuid();
        var friend = Guid.NewGuid();
        var first = Guid.NewGuid();
        var second = Guid.NewGuid();
        var fixture = new TodoQueryFixture(viewer);
        var unrelated = TodoItem.Create(viewer, "Other category", categoryId: Guid.NewGuid());
        var onlyAuthor = TodoItem.Create(friend, "Author category", categoryId: first, sharedWithUserIds: new[] { viewer });
        var own = TodoItem.Create(viewer, "Own category", categoryId: second);
        var shared = TodoItem.Create(friend, "Viewer category", sharedWithUserIds: new[] { viewer });
        var inaccessible = TodoItem.Create(friend, "No access");
        var todos = new[] { unrelated, onlyAuthor, own, shared, inaccessible };
        foreach (var item in todos) item.MarkAsDone(item.UserId);
        var completed = new DateTime(2026, 10, 7, 12, 0, 0, DateTimeKind.Utc);
        SetCompletedAt(own, completed.AddHours(-1));
        SetCompletedAt(shared, completed);
        await using var db = CreateInMemoryContext();
        db.TodoItems.AddRange(todos);
        await db.SaveChangesAsync();
        db.ChangeTracker.Clear();
        fixture.FriendshipService.Setup(x => x.GetFriendIdsAsync(viewer, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new[] { friend });
        fixture.ViewerPreferences.Setup(x => x.GetTodoIdsByViewerCategoriesAsync(viewer,
                It.Is<Guid[]>(ids => ids.Length == 2 && ids.Contains(first) && ids.Contains(second)),
                It.IsAny<CancellationToken>()))
            .ReturnsAsync(new List<Guid> { shared.Id, inaccessible.Id });
        fixture.ViewerPreferences.Setup(x => x.GetByViewerIdForTodosAsync(viewer, It.IsAny<IReadOnlyCollection<Guid>>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(new Dictionary<Guid, UserTodoViewPreference>
            {
                [shared.Id] = new() { ViewerId = viewer, TodoItemId = shared.Id, ViewerCategoryId = first },
            });
        var handler = fixture.CreateGetUserTodosHandler(new TodoRepository(db));
        var query = new GetUserTodosQuery(viewer, PageSize: 1, IsCompleted: true) { CategoryIds = [first, second, second] };
        var page1 = await handler.Handle(query, CancellationToken.None);
        var page2 = await handler.Handle(query with { PageNumber = 2 }, CancellationToken.None);

        Assert.Equal(2, page1.TotalCount);
        Assert.Equal(2, page2.TotalCount);
        Assert.Equal(shared.Id, Assert.Single(page1.Items).Id);
        Assert.Equal(first, page1.Items.Single().CategoryId);
        Assert.Equal(own.Id, Assert.Single(page2.Items).Id);
    }

    [Fact]
    public async Task GetUserTodos_ShouldPageOwnAndFriendTodos_FilterByViewerCategory_AndEnrichOnce()
    {
        var userId = Guid.NewGuid();
        var friendId = Guid.NewGuid();
        var categoryId = Guid.NewGuid();
        var fixture = new TodoQueryFixture(userId);
        var ownTodo = TodoItem.Create(userId, "Own task", categoryId: categoryId);
        var sharedTodo = TodoItem.Create(friendId, "Shared task", isPublic: true, sharedWithUserIds: new[] { userId });
        var strangerTodo = TodoItem.Create(Guid.NewGuid(), "Stranger task", categoryId: categoryId);
        fixture.FriendshipService
            .Setup(x => x.GetFriendIdsAsync(userId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new[] { friendId });
        fixture.ViewerPreferences
            .Setup(x => x.GetTodoIdsByViewerCategoryAsync(userId, categoryId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new List<Guid> { sharedTodo.Id });
        fixture.ViewerPreferences
            .Setup(x => x.GetByViewerIdForTodosAsync(
                userId,
                It.IsAny<IReadOnlyCollection<Guid>>(),
                It.IsAny<CancellationToken>()))
            .ReturnsAsync(new Dictionary<Guid, UserTodoViewPreference>
            {
                [sharedTodo.Id] = new()
                {
                    ViewerId = userId,
                    TodoItemId = sharedTodo.Id,
                    ViewerCategoryId = categoryId,
                    HiddenByViewer = false
                }
            });
        fixture.Repository
            .Setup(x => x.GetPagedWithIncludesAsync(
                It.IsAny<Expression<Func<TodoItem, bool>>>(),
                1,
                10,
                false,
                userId,
                It.IsAny<CancellationToken>()))
            .ReturnsAsync((Expression<Func<TodoItem, bool>> predicate, int page, int size, bool _, Guid? _, CancellationToken _) =>
            {
                var matches = new[] { ownTodo, sharedTodo, strangerTodo }
                    .Where(predicate.Compile())
                    .ToList();
                return (matches.Skip((page - 1) * size).Take(size).ToList(), matches.Count);
            });
        fixture.CategoryGrpcClient
            .Setup(x => x.GetCategoryInfoAsync(categoryId, userId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new CategoryInfo(categoryId, userId, "Work", "#123456", "briefcase"));

        var result = await fixture.CreateGetUserTodosHandler().Handle(
            new GetUserTodosQuery(userId, PageNumber: 1, PageSize: 10, CategoryId: categoryId),
            CancellationToken.None);

        Assert.Equal(2, result.Items.Count);
        Assert.Equal(2, result.TotalCount);
        Assert.All(result.Items, item =>
        {
            Assert.Equal(categoryId, item.CategoryId);
            Assert.Equal("Work", item.CategoryName);
            Assert.Equal("#123456", item.CategoryColor);
            Assert.Equal("briefcase", item.CategoryIcon);
        });
        Assert.DoesNotContain(result.Items, item => item.Id == strangerTodo.Id);
        Assert.DoesNotContain(fixture.ListLogger.Invocations, call => call.Method.Name == "Log" &&
            call.Arguments[2].ToString()!.Contains("briefcase", StringComparison.Ordinal));
        fixture.Repository.Verify(x => x.GetPagedWithIncludesAsync(
            It.IsAny<Expression<Func<TodoItem, bool>>>(), 1, 10, false, userId, CancellationToken.None), Times.Once);
        fixture.CategoryGrpcClient.Verify(
            x => x.GetCategoryInfoAsync(categoryId, userId, It.IsAny<CancellationToken>()),
            Times.Once);
    }

    [Fact]
    [Trait("TestType", "Regression")]
    public async Task GetUserTodos_ShouldIncludePublicFriendTodosWithoutDirectShare()
    {
        var userId = Guid.NewGuid();
        var friendId = Guid.NewGuid();
        var strangerId = Guid.NewGuid();
        var fixture = new TodoQueryFixture(userId);
        var publicFriendTodo = TodoItem.Create(friendId, "Public friend task", isPublic: true);
        var privateFriendTodo = TodoItem.Create(friendId, "Private friend task");
        var publicStrangerTodo = TodoItem.Create(strangerId, "Public stranger task", isPublic: true);

        fixture.FriendshipService
            .Setup(x => x.GetFriendIdsAsync(userId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new[] { friendId });
        fixture.Repository
            .Setup(x => x.GetPagedWithIncludesAsync(
                It.IsAny<Expression<Func<TodoItem, bool>>>(),
                1,
                10,
                It.IsAny<bool>(),
                It.IsAny<Guid?>(),
                It.IsAny<CancellationToken>()))
            .ReturnsAsync((Expression<Func<TodoItem, bool>> predicate, int _, int _, bool _, Guid? _, CancellationToken _) =>
            {
                var matches = new[] { publicFriendTodo, privateFriendTodo, publicStrangerTodo }
                    .Where(predicate.Compile())
                    .ToList();
                return (matches, matches.Count);
            });

        var result = await fixture.CreateGetUserTodosHandler().Handle(
            new GetUserTodosQuery(userId),
            CancellationToken.None);

        var dto = Assert.Single(result.Items);
        Assert.Equal(publicFriendTodo.Id, dto.Id);
        Assert.True(dto.IsPublic);
        Assert.Empty(dto.SharedWithUserIds);
    }

    [Theory]
    [InlineData(false)]
    [InlineData(null)]
    public async Task GetUserTodos_ShouldKeepMinimalHiddenSharedTodoInActiveAndMixedLists(bool? isCompleted)
    {
        var userId = Guid.NewGuid();
        var friendId = Guid.NewGuid();
        var categoryId = Guid.NewGuid();
        var fixture = new TodoQueryFixture(userId);
        var sharedTodo = TodoItem.Create(
            friendId,
            "Hidden shared task",
            description: "Sensitive description",
            categoryId: Guid.NewGuid(),
            priority: TodoPriority.Urgent,
            isPublic: true,
            sharedWithUserIds: new[] { userId });
        sharedTodo.AddTag("secret", friendId);
        bool? sortCompletedByCompletionTime = null;

        fixture.FriendshipService
            .Setup(x => x.GetFriendIdsAsync(userId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new[] { friendId });
        fixture.ViewerPreferences
            .Setup(x => x.GetHiddenTodoIdsAsync(userId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new List<Guid> { sharedTodo.Id });
        fixture.ViewerPreferences
            .Setup(x => x.GetByViewerIdForTodosAsync(
                userId,
                It.IsAny<IReadOnlyCollection<Guid>>(),
                It.IsAny<CancellationToken>()))
            .ReturnsAsync(new Dictionary<Guid, UserTodoViewPreference>
            {
                [sharedTodo.Id] = new()
                {
                    ViewerId = userId,
                    TodoItemId = sharedTodo.Id,
                    HiddenByViewer = true,
                    ViewerCategoryId = categoryId
                }
            });
        fixture.Repository
            .Setup(x => x.GetPagedWithIncludesAsync(
                It.IsAny<Expression<Func<TodoItem, bool>>>(),
                1,
                20,
                It.IsAny<bool>(),
                It.IsAny<Guid?>(),
                It.IsAny<CancellationToken>()))
            .Callback<Expression<Func<TodoItem, bool>>, int, int, bool, Guid?, CancellationToken>(
                (_, _, _, sortFlag, _, _) => sortCompletedByCompletionTime = sortFlag)
            .ReturnsAsync((Expression<Func<TodoItem, bool>> predicate, int _, int _, bool _, Guid? _, CancellationToken _) =>
            {
                var items = new[] { sharedTodo }.Where(predicate.Compile()).ToList();
                return (items, items.Count);
            });
        fixture.CategoryGrpcClient
            .Setup(x => x.GetCategoryInfoAsync(categoryId, userId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new CategoryInfo(categoryId, userId, "Viewer", "#654321", "eye"));

        var result = await fixture.CreateGetUserTodosHandler().Handle(
            new GetUserTodosQuery(userId, PageSize: 20, IsCompleted: isCompleted),
            CancellationToken.None);

        var dto = Assert.Single(result.Items);
        Assert.True(dto.Hidden);
        Assert.Equal("Hidden task", dto.Title);
        Assert.Equal(Guid.Empty, dto.UserId);
        Assert.Null(dto.Description);
        Assert.Empty(dto.Tags);
        Assert.Empty(dto.SharedWithUserIds);
        Assert.Equal("Urgent", dto.Priority);
        Assert.True(dto.IsPublic);
        Assert.True(dto.HasSharedAudience);
        Assert.True(dto.IsVisuallyUrgent);
        Assert.Null(dto.DueDate);
        Assert.Null(dto.ExpectedDate);
        Assert.Null(dto.ActualDate);
        Assert.Null(dto.CompletedAt);
        Assert.Null(dto.IsOnTime);
        Assert.Null(dto.Delay);
        Assert.Equal(categoryId, dto.CategoryId);
        Assert.Equal("Viewer", dto.CategoryName);
        Assert.False(sortCompletedByCompletionTime);
    }

    [Theory]
    [InlineData(true, null)]
    [InlineData(null, "done")]
    [Trait("TestType", "Regression")]
    public async Task GetUserTodos_ShouldExcludeMaskedCompletedTodosBeforeCountAndPaging(
        bool? isCompleted,
        string? status)
    {
        var userId = Guid.NewGuid();
        var friendId = Guid.NewGuid();
        var fixture = new TodoQueryFixture(userId);
        var privateHidden = TodoItem.Create(userId, "Private completed task");
        privateHidden.SetHidden(true, userId);
        var ownVisible = TodoItem.Create(userId, "Visible completed task");
        var ownerLegacyPublic = TodoItem.Create(userId, "Legacy hidden public task", isPublic: true);
        ownerLegacyPublic.SetHidden(true, userId);
        var ownerLegacyShared = TodoItem.Create(userId, "Legacy hidden shared task", sharedWithUserIds: new[] { friendId });
        ownerLegacyShared.SetHidden(true, userId);
        var ownerHiddenPublic = TodoItem.Create(userId, "Viewer-hidden owner public task", isPublic: true);
        var ownerHiddenShared = TodoItem.Create(userId, "Viewer-hidden owner shared task", sharedWithUserIds: new[] { friendId });
        var viewerHiddenPublic = TodoItem.Create(friendId, "Viewer-hidden public task", isPublic: true);
        var viewerHiddenShared = TodoItem.Create(friendId, "Viewer-hidden shared task", sharedWithUserIds: new[] { userId });
        var friendLegacyPublic = TodoItem.Create(friendId, "Friend hidden only for owner", isPublic: true);
        friendLegacyPublic.SetHidden(true, friendId);
        var friendLegacyShared = TodoItem.Create(friendId, "Friend shared hidden only for owner", sharedWithUserIds: new[] { userId });
        friendLegacyShared.SetHidden(true, friendId);
        var privateFriend = TodoItem.Create(friendId, "Inaccessible private friend task");
        var publicStranger = TodoItem.Create(Guid.NewGuid(), "Inaccessible stranger task", isPublic: true);
        // Put hidden rows first: filtering only after paging would leave a short/empty first page
        // and report the wrong archive count even if the frontend later discarded masked DTOs.
        var todos = new[]
        {
            ownerLegacyPublic, ownerLegacyShared, ownerHiddenPublic, ownerHiddenShared,
            viewerHiddenPublic, viewerHiddenShared, privateHidden, ownVisible,
            friendLegacyPublic, friendLegacyShared, privateFriend, publicStranger,
        };
        foreach (var todo in todos)
            todo.MarkAsDone(todo.UserId);

        var hiddenIds = new List<Guid>
        {
            ownerHiddenPublic.Id, ownerHiddenShared.Id, viewerHiddenPublic.Id, viewerHiddenShared.Id,
            // A stray viewer preference does not hide an owner's private task beyond its own Hidden flag.
            privateHidden.Id,
        };
        fixture.FriendshipService
            .Setup(x => x.GetFriendIdsAsync(userId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new[] { friendId });
        fixture.ViewerPreferences
            .Setup(x => x.GetHiddenTodoIdsAsync(userId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(hiddenIds);
        fixture.ViewerPreferences
            .Setup(x => x.GetByViewerIdForTodosAsync(userId, It.IsAny<IReadOnlyCollection<Guid>>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(hiddenIds.ToDictionary(id => id, id => new UserTodoViewPreference
            {
                ViewerId = userId,
                TodoItemId = id,
                HiddenByViewer = true,
            }));
        fixture.Repository
            .Setup(x => x.GetPagedWithIncludesAsync(
                It.IsAny<Expression<Func<TodoItem, bool>>>(),
                It.IsAny<int>(),
                2,
                true,
                It.IsAny<Guid?>(),
                It.IsAny<CancellationToken>()))
            .ReturnsAsync((Expression<Func<TodoItem, bool>> predicate, int page, int size, bool _, Guid? _, CancellationToken _) =>
            {
                var matches = todos.Where(predicate.Compile()).ToList();
                var items = matches.Skip((page - 1) * size).Take(size).ToList();
                return (items, matches.Count);
            });

        var firstPage = await fixture.CreateGetUserTodosHandler().Handle(
            new GetUserTodosQuery(userId, PageSize: 2, Status: status, IsCompleted: isCompleted),
            CancellationToken.None);
        var secondPage = await fixture.CreateGetUserTodosHandler().Handle(
            new GetUserTodosQuery(userId, PageNumber: 2, PageSize: 2, Status: status, IsCompleted: isCompleted),
            CancellationToken.None);

        Assert.Equal(4, firstPage.TotalCount);
        Assert.Equal(4, secondPage.TotalCount);
        Assert.Equal(new[] { privateHidden.Id, ownVisible.Id }, firstPage.Items.Select(item => item.Id));
        Assert.Equal(new[] { friendLegacyPublic.Id, friendLegacyShared.Id }, secondPage.Items.Select(item => item.Id));
        var privateDto = firstPage.Items[0];
        Assert.True(privateDto.Hidden);
        Assert.True(privateDto.IsCompleted);
        Assert.Equal("Private completed task", privateDto.Title);
        Assert.Equal(userId, privateDto.UserId);
        Assert.All(secondPage.Items, item => Assert.False(item.Hidden));
        Assert.DoesNotContain(firstPage.Items.Concat(secondPage.Items), item => item.Title == "Hidden task");
    }

    [Fact]
    [Trait("TestType", "Regression")]
    public async Task GetUserTodos_ShouldKeepExpiredViewerCompletionOutOfCompletedAndActiveLists()
    {
        var userId = Guid.NewGuid();
        var friendId = Guid.NewGuid();
        var fixture = new TodoQueryFixture(userId);
        var expiredPublic = TodoItem.Create(friendId, "Expired public viewer completion", isPublic: true);
        var expiredShared = TodoItem.Create(friendId, "Expired shared viewer completion", sharedWithUserIds: new[] { userId });
        var currentCompletion = TodoItem.Create(friendId, "Visible viewer completion", isPublic: true);
        var todos = new[] { expiredPublic, expiredShared, currentCompletion };
        var preferences = todos.ToDictionary(todo => todo.Id, todo => new UserTodoViewPreference
        {
            ViewerId = userId,
            TodoItemId = todo.Id,
            CompletedByViewer = true,
            CompletedByViewerAt = DateTime.UtcNow.AddDays(todo == currentCompletion ? -1 : -31),
            HiddenByViewer = todo != currentCompletion,
        });

        fixture.FriendshipService
            .Setup(x => x.GetFriendIdsAsync(userId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new[] { friendId });
        fixture.ViewerPreferences
            .Setup(x => x.GetCompletedTodoIdsByViewerAsync(userId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(todos.Select(todo => todo.Id).ToList());
        fixture.ViewerPreferences
            .Setup(x => x.GetHiddenTodoIdsAsync(userId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new List<Guid> { expiredPublic.Id, expiredShared.Id });
        fixture.ViewerPreferences
            .Setup(x => x.GetByViewerIdForTodosAsync(userId, It.IsAny<IReadOnlyCollection<Guid>>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(preferences);
        fixture.Repository
            .Setup(x => x.GetPagedWithIncludesAsync(
                It.IsAny<Expression<Func<TodoItem, bool>>>(),
                It.IsAny<int>(),
                It.IsAny<int>(),
                It.IsAny<bool>(),
                It.IsAny<Guid?>(),
                It.IsAny<CancellationToken>()))
            .ReturnsAsync((Expression<Func<TodoItem, bool>> predicate, int page, int size, bool _, Guid? _, CancellationToken _) =>
            {
                var matches = todos.Where(predicate.Compile()).ToList();
                return (matches.Skip((page - 1) * size).Take(size).ToList(), matches.Count);
            });

        var completed = await fixture.CreateGetUserTodosHandler().Handle(
            new GetUserTodosQuery(userId, IsCompleted: true), CancellationToken.None);
        var active = await fixture.CreateGetUserTodosHandler().Handle(
            new GetUserTodosQuery(userId, IsCompleted: false), CancellationToken.None);
        var mixed = await fixture.CreateGetUserTodosHandler().Handle(
            new GetUserTodosQuery(userId), CancellationToken.None);

        var currentDto = Assert.Single(completed.Items);
        Assert.Equal(1, completed.TotalCount);
        Assert.Equal(currentCompletion.Id, currentDto.Id);
        Assert.True(currentDto.IsCompleted);
        Assert.True(currentDto.IsCompletedByViewer);
        Assert.Equal("Done", currentDto.Status);
        // Completed for this reader when they completed it: the archive's deletion countdown
        // starts there, the same moment the retention pass measures.
        Assert.Equal(preferences[currentCompletion.Id].CompletedByViewerAt, currentDto.CompletedAt);
        Assert.Empty(active.Items);
        Assert.Equal(0, active.TotalCount);
        Assert.Equal(3, mixed.TotalCount);
        Assert.Equal(2, mixed.Items.Count(item => item.Hidden && item.Title == "Hidden task"));
        Assert.All(preferences.Values, preference => Assert.True(preference.CompletedByViewer));
    }

    [Fact]
    [Trait("TestType", "Regression")]
    public async Task GetUserTodos_OrdersAndFiltersTheArchiveByWhenTheViewerCompleted()
    {
        // A friend's task the viewer completed only for themselves has no CompletedAt until its owner
        // closes it. The archive orders it, and its date filter matches it, by the viewer's own time.
        var userId = Guid.NewGuid();
        var friendId = Guid.NewGuid();
        var fixture = new TodoQueryFixture(userId);
        var windowFrom = new DateTime(2026, 10, 1, 0, 0, 0, DateTimeKind.Utc);
        var windowTo = new DateTime(2026, 10, 7, 23, 59, 59, DateTimeKind.Utc);

        var ownInWindow = TodoItem.Create(userId, "Own, done in the window");
        ownInWindow.MarkAsDone(userId);
        var ownBefore = TodoItem.Create(userId, "Own, done before the window");
        ownBefore.MarkAsDone(userId);
        SetCompletedAt(ownInWindow, windowFrom.AddDays(2));
        SetCompletedAt(ownBefore, windowFrom.AddDays(-20));
        var friendInWindow = TodoItem.Create(friendId, "Friend's, I finished it in the window", sharedWithUserIds: new[] { userId });
        var friendBefore = TodoItem.Create(friendId, "Friend's, I finished it before", sharedWithUserIds: new[] { userId });
        var closedByAuthor = TodoItem.Create(friendId, "Completed by both", sharedWithUserIds: [userId]);
        closedByAuthor.MarkAsDone(friendId);
        var authorTime = windowFrom.AddDays(3);
        SetCompletedAt(closedByAuthor, authorTime);
        // Without the viewer's time this task would fall behind both global completions.
        RetentionTestKit.Set(friendInWindow, nameof(TodoItem.CreatedAt), windowFrom.AddDays(-3));
        RetentionTestKit.Set(friendInWindow, nameof(TodoItem.UpdatedAt), windowFrom.AddDays(-2));
        var todos = new[] { ownInWindow, ownBefore, friendInWindow, friendBefore, closedByAuthor };
        await using var db = CreateInMemoryContext();
        db.TodoItems.AddRange(todos);
        var viewerTime = windowFrom.AddDays(4);
        db.UserTodoViewPreferences.AddRange(
            new UserTodoViewPreference
            {
                ViewerId = userId, TodoItemId = closedByAuthor.Id,
                CompletedByViewer = true, CompletedByViewerAt = windowFrom.AddDays(1)
            },
            new UserTodoViewPreference
            {
                ViewerId = userId, TodoItemId = friendInWindow.Id,
                CompletedByViewer = true, CompletedByViewerAt = viewerTime
            },
            new UserTodoViewPreference
            {
                ViewerId = userId, TodoItemId = friendBefore.Id,
                CompletedByViewer = true, CompletedByViewerAt = windowFrom.AddDays(-1)
            });
        await db.SaveChangesAsync();
        db.ChangeTracker.Clear();
        var repository = new TodoRepository(db);
        var preferences = new UserTodoViewPreferenceRepository(db);

        fixture.FriendshipService
            .Setup(x => x.GetFriendIdsAsync(userId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new[] { friendId });
        fixture.ViewerPreferences
            .Setup(x => x.GetCompletedTodoIdsByViewerInWindowAsync(userId, windowFrom, windowTo, It.IsAny<CancellationToken>()))
            .Returns((Guid viewer, DateTime? from, DateTime? to, CancellationToken ct) =>
                preferences.GetCompletedTodoIdsByViewerInWindowAsync(viewer, from, to, ct));
        fixture.ViewerPreferences.Setup(x => x.GetCompletedTodoIdsByViewerAsync(userId, It.IsAny<CancellationToken>()))
            .Returns((Guid viewer, CancellationToken ct) => preferences.GetCompletedTodoIdsByViewerAsync(viewer, ct));
        fixture.ViewerPreferences.Setup(x => x.GetByViewerIdForTodosAsync(userId, It.IsAny<IReadOnlyCollection<Guid>>(), It.IsAny<CancellationToken>()))
            .Returns((Guid viewer, IReadOnlyCollection<Guid> ids, CancellationToken ct) =>
                preferences.GetByViewerIdForTodosAsync(viewer, ids, ct));
        fixture.Repository
            .Setup(x => x.GetPagedWithIncludesAsync(
                It.IsAny<Expression<Func<TodoItem, bool>>>(),
                1, 10, It.IsAny<bool>(), userId, It.IsAny<CancellationToken>()))
            .Returns((Expression<Func<TodoItem, bool>> predicate, int page, int size, bool archive, Guid? viewer, CancellationToken ct) =>
                repository.GetPagedWithIncludesAsync(predicate, page, size, archive, viewer, ct));

        var windowed = await fixture.CreateGetUserTodosHandler().Handle(
            new GetUserTodosQuery(userId, IsCompleted: true, CompletedFrom: windowFrom, CompletedTo: windowTo),
            CancellationToken.None);
        var active = await fixture.CreateGetUserTodosHandler().Handle(
            new GetUserTodosQuery(userId, IsCompleted: false), CancellationToken.None);

        Assert.Equal(3, windowed.TotalCount);
        Assert.Equal(new[] { friendInWindow.Id, closedByAuthor.Id, ownInWindow.Id }, windowed.Items.Select(item => item.Id));
        Assert.Equal(viewerTime, windowed.Items[0].CompletedAt);
        Assert.Equal(authorTime, windowed.Items[1].CompletedAt);
        // Both lists need the viewer: completion times in the archive, hidden ordering when active.
        foreach (var archive in new[] { true, false })
            fixture.Repository.Verify(x => x.GetPagedWithIncludesAsync(
                It.IsAny<Expression<Func<TodoItem, bool>>>(), 1, 10, archive, userId, CancellationToken.None), Times.Once);
        fixture.ViewerPreferences.Verify(
            x => x.GetCompletedTodoIdsByViewerInWindowAsync(It.IsAny<Guid>(), It.IsAny<DateTime?>(), It.IsAny<DateTime?>(), It.IsAny<CancellationToken>()),
            Times.Once);
        Assert.Empty(active.Items);
    }

    private static void SetCompletedAt(TodoItem todo, DateTime value) =>
        RetentionTestKit.Set(todo, nameof(TodoItem.CompletedAt), value);

    [PostgresFact]
    [Trait("TestType", "Integration")]
    [Trait("TestType", "Regression")]
    public async Task CompletedArchive_PagesOnlyMatchingViewerAssignments_OnPostgres()
    {
        await using var database = await TemporaryDatabase.CreateAsync();
        await using var db = new TodoDbContext(database.Options<TodoDbContext>());
        await db.Database.EnsureCreatedAsync();
        var viewer = Guid.NewGuid();
        var author = Guid.NewGuid();
        var home = Guid.NewGuid();
        var work = Guid.NewGuid();
        var own = TodoItem.Create(viewer, "Own", categoryId: home);
        var shared = TodoItem.Create(author, "Filed by viewer", isPublic: true);
        var authorOnly = TodoItem.Create(author, "Filed by author", categoryId: home, isPublic: true);
        var unrelated = TodoItem.Create(viewer, "Different category", categoryId: Guid.NewGuid());
        foreach (var todo in new[] { own, shared, authorOnly, unrelated })
        {
            todo.MarkAsDone(todo.UserId);
            db.TodoItems.Add(todo);
        }
        var completed = new DateTime(2026, 10, 7, 12, 0, 0, DateTimeKind.Utc);
        SetCompletedAt(own, completed.AddHours(-1));
        SetCompletedAt(shared, completed);
        db.UserTodoViewPreferences.Add(new UserTodoViewPreference
        {
            ViewerId = viewer, TodoItemId = shared.Id, ViewerCategoryId = work,
        });
        await db.SaveChangesAsync();
        db.ChangeTracker.Clear();

        var fixture = new TodoQueryFixture(viewer);
        fixture.FriendshipService.Setup(x => x.GetFriendIdsAsync(viewer, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new[] { author });
        var handler = fixture.CreateGetUserTodosHandler(new TodoRepository(db), new UserTodoViewPreferenceRepository(db));
        var query = new GetUserTodosQuery(viewer, PageSize: 1, CategoryId: home, IsCompleted: true)
        {
            CategoryIds = [work, home],
        };
        var first = await handler.Handle(query, CancellationToken.None);
        var second = await handler.Handle(query with { PageNumber = 2 }, CancellationToken.None);
        Assert.Equal(2, first.TotalCount);
        Assert.Equal(2, second.TotalCount);
        var sharedDto = Assert.Single(first.Items);
        Assert.Equal(shared.Id, sharedDto.Id);
        Assert.Equal(work, sharedDto.CategoryId);
        var ownDto = Assert.Single(second.Items);
        Assert.Equal(own.Id, ownDto.Id);
        Assert.Equal(home, ownDto.CategoryId);
        var single = await handler.Handle(query with { CategoryIds = null }, CancellationToken.None);
        Assert.Equal(1, single.TotalCount);
        Assert.Equal(own.Id, Assert.Single(single.Items).Id);
    }

    [PostgresFact]
    [Trait("TestType", "Integration")]
    [Trait("TestType", "Regression")]
    public async Task GetUserTodos_ShouldPageVisibleCompletedTodosAfterViewerRetention_OnPostgres()
    {
        await using var database = await TemporaryDatabase.CreateAsync();
        await using var services = new ServiceCollection()
            .AddScoped(_ => new TodoDbContext(database.Options<TodoDbContext>()))
            .AddScoped<DbContext>(provider => provider.GetRequiredService<TodoDbContext>())
            .BuildServiceProvider();
        await using var scope = services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<TodoDbContext>();
        await db.Database.EnsureCreatedAsync();

        var userId = Guid.NewGuid();
        var friendId = Guid.NewGuid();
        var now = DateTime.UtcNow;
        var expired = TodoItem.Create(friendId, "Expired viewer completion", isPublic: true);
        var recent = TodoItem.Create(friendId, "Recent viewer completion", sharedWithUserIds: new[] { userId });
        var privateHidden = TodoItem.Create(userId, "Readable private completion");
        privateHidden.SetHidden(true, userId);
        var ownerLegacyHidden = TodoItem.Create(userId, "Hidden owner public completion", isPublic: true);
        ownerLegacyHidden.SetHidden(true, userId);
        var friendLegacyHidden = TodoItem.Create(friendId, "Friend completion hidden only for owner", isPublic: true);
        friendLegacyHidden.SetHidden(true, friendId);
        var ownVisible = TodoItem.Create(userId, "Visible owner completion");
        foreach (var todo in new[] { privateHidden, ownerLegacyHidden, friendLegacyHidden, ownVisible })
            todo.MarkAsDone(todo.UserId);
        SetCompletedAt(privateHidden, now.AddHours(-12));
        SetCompletedAt(friendLegacyHidden, now.AddDays(-2));
        SetCompletedAt(ownVisible, now.AddDays(-3));
        db.TodoItems.AddRange(expired, recent, privateHidden, ownerLegacyHidden, friendLegacyHidden, ownVisible);
        db.UserTodoViewPreferences.AddRange(
            new UserTodoViewPreference
            {
                ViewerId = userId,
                TodoItemId = expired.Id,
                CompletedByViewer = true,
                CompletedByViewerAt = now.AddDays(-31),
            },
            new UserTodoViewPreference
            {
                ViewerId = userId,
                TodoItemId = recent.Id,
                CompletedByViewer = true,
                CompletedByViewerAt = now.AddDays(-1),
            });
        await db.SaveChangesAsync();

        var policy = new TodoCompletedViewerHidePolicy(
            new PostgresRetentionLock(), NullLogger<TodoCompletedViewerHidePolicy>.Instance);
        var retention = await RetentionTestKit.RunAsync(policy, scope.ServiceProvider, RetentionTestKit.Live(), now);
        Assert.Equal(1, retention.Deleted);
        db.ChangeTracker.Clear();

        var fixture = new TodoQueryFixture(userId);
        fixture.FriendshipService
            .Setup(x => x.GetFriendIdsAsync(userId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new[] { friendId });
        var repository = new TodoRepository(db);
        var viewerPreferences = new UserTodoViewPreferenceRepository(db);
        var handler = fixture.CreateGetUserTodosHandler(repository, viewerPreferences);

        var firstPage = await handler.Handle(new GetUserTodosQuery(userId, PageSize: 2, IsCompleted: true), CancellationToken.None);
        var secondPage = await handler.Handle(new GetUserTodosQuery(userId, PageNumber: 2, PageSize: 2, IsCompleted: true), CancellationToken.None);
        Assert.Equal(4, firstPage.TotalCount);
        Assert.Equal(4, secondPage.TotalCount);
        Assert.Equal(2, firstPage.Items.Count);
        Assert.Equal(2, secondPage.Items.Count);
        var completedItems = firstPage.Items.Concat(secondPage.Items).ToList();
        Assert.Equal(
            new[] { privateHidden.Id, recent.Id, friendLegacyHidden.Id, ownVisible.Id },
            completedItems.Select(item => item.Id));
        Assert.DoesNotContain(completedItems, item => item.Title == "Hidden task");
        Assert.Equal("Readable private completion", completedItems.Single(item => item.Id == privateHidden.Id).Title);
        Assert.False(completedItems.Single(item => item.Id == friendLegacyHidden.Id).Hidden);

        var active = await handler.Handle(new GetUserTodosQuery(userId, IsCompleted: false), CancellationToken.None);
        Assert.Empty(active.Items);
        Assert.Equal(0, active.TotalCount);
        var mixed = await handler.Handle(new GetUserTodosQuery(userId), CancellationToken.None);
        Assert.Equal(6, mixed.TotalCount);
        Assert.Equal(2, mixed.Items.Count(item => item.Hidden && item.Title == "Hidden task"));
        var expiredPreference = await viewerPreferences.GetAsync(userId, expired.Id);
        Assert.True(expiredPreference!.HiddenByViewer);
        Assert.True(expiredPreference.CompletedByViewer);
    }

    [Theory]
    [InlineData(false, true)]
    [InlineData(true, true)]
    [InlineData(false, false)]
    [InlineData(true, false)]
    public async Task GetUserTodos_OnlyPropagatesCallerCancellationDuringEnrichment(
        bool authorCategory, bool cancelCaller)
    {
        using var caller = new CancellationTokenSource();
        var viewer = Guid.NewGuid();
        var author = Guid.NewGuid();
        var category = Guid.NewGuid();
        var task = TodoItem.Create(author, "Shared", categoryId: authorCategory ? category : null,
            sharedWithUserIds: [viewer]);
        var fixture = new TodoQueryFixture(viewer);
        fixture.FriendshipService.Setup(x => x.GetFriendshipsAsync(viewer, caller.Token))
            .ReturnsAsync([new FriendshipInfo(author, null)]);
        fixture.Repository.Setup(x => x.GetPagedWithIncludesAsync(
                It.IsAny<Expression<Func<TodoItem, bool>>>(), 1, 10, false, viewer, caller.Token))
            .ReturnsAsync((new[] { task }, 1));
        if (!authorCategory)
        {
            fixture.ViewerPreferences.Setup(x => x.GetByViewerIdForTodosAsync(
                    viewer, It.IsAny<IReadOnlyCollection<Guid>>(), caller.Token))
                .ReturnsAsync(new Dictionary<Guid, UserTodoViewPreference>
                {
                    [task.Id] = new() { ViewerId = viewer, TodoItemId = task.Id, ViewerCategoryId = category }
                });
        }

        var categoryOwner = authorCategory ? author : viewer;
        CancellationToken observed = default;
        fixture.CategoryGrpcClient.Setup(x => x.GetCategoryInfoAsync(
                category, categoryOwner, It.Is<CancellationToken>(token => token.CanBeCanceled)))
            .Returns((Guid _, Guid _, CancellationToken token) =>
            {
                observed = token;
                if (cancelCaller) caller.Cancel();
                return Task.FromCanceled<CategoryInfo?>(cancelCaller ? token : new CancellationToken(true));
            });

        var read = fixture.CreateGetUserTodosHandler().Handle(new GetUserTodosQuery(viewer), caller.Token);
        if (cancelCaller)
        {
            var error = await Assert.ThrowsAnyAsync<OperationCanceledException>(() => read);
            Assert.Equal(caller.Token, error.CancellationToken);
        }
        else
        {
            var dto = Assert.Single((await read).Items);
            Assert.Equal(task.Id, dto.Id);
            Assert.Null(dto.CategoryName);
            Assert.Null(dto.AuthorCategoryName);
        }
        Assert.True(observed.CanBeCanceled);
        Assert.Equal(cancelCaller, observed.IsCancellationRequested);
        fixture.CategoryGrpcClient.Verify(x => x.GetCategoryInfoAsync(category, categoryOwner, observed), Times.Once);
        fixture.CategoryGrpcClient.VerifyNoOtherCalls();
    }

    [Fact]
    public async Task GetUserTodos_ShouldKeepTodo_WhenCategoryGrpcFails()
    {
        var userId = Guid.NewGuid();
        var categoryId = Guid.NewGuid();
        var fixture = new TodoQueryFixture(userId);
        var todo = TodoItem.Create(userId, "Own task", categoryId: categoryId);

        fixture.FriendshipService
            .Setup(x => x.GetFriendIdsAsync(userId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(Array.Empty<Guid>());
        fixture.Repository
            .Setup(x => x.GetPagedWithIncludesAsync(
                It.IsAny<Expression<Func<TodoItem, bool>>>(),
                1,
                10,
                It.IsAny<bool>(),
                It.IsAny<Guid?>(),
                It.IsAny<CancellationToken>()))
            .ReturnsAsync(((IReadOnlyList<TodoItem>)new[] { todo }, 1));
        fixture.CategoryGrpcClient
            .Setup(x => x.GetCategoryInfoAsync(categoryId, userId, It.IsAny<CancellationToken>()))
            .ThrowsAsync(new InvalidOperationException("category service unavailable"));

        var result = await fixture.CreateGetUserTodosHandler().Handle(
            new GetUserTodosQuery(userId),
            CancellationToken.None);

        var dto = Assert.Single(result.Items);
        Assert.Equal(todo.Id, dto.Id);
        Assert.Equal(categoryId, dto.CategoryId);
        Assert.Null(dto.CategoryName);
    }

    [Fact]
    [Trait("TestType", "Functional")]
    [Trait("TestType", "Regression")]
    public async Task GetUserTodos_ShouldParseStatusFilterAndReturnHiddenOwnPrivateTodoWithOwnerData()
    {
        var userId = Guid.NewGuid();
        var fixture = new TodoQueryFixture(userId);
        var hiddenTodo = TodoItem.Create(userId, "Hidden own task");
        hiddenTodo.AddTag("private", userId);
        hiddenTodo.SetHidden(true, userId);
        var completedTodo = TodoItem.Create(userId, "Completed task");
        completedTodo.MarkAsDone(userId);
        bool? sortCompletedByCompletionTime = null;

        fixture.FriendshipService
            .Setup(x => x.GetFriendIdsAsync(userId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(Array.Empty<Guid>());
        fixture.Repository
            .Setup(x => x.GetPagedWithIncludesAsync(
                It.IsAny<Expression<Func<TodoItem, bool>>>(),
                1,
                10,
                It.IsAny<bool>(),
                It.IsAny<Guid?>(),
                It.IsAny<CancellationToken>()))
            .Callback<Expression<Func<TodoItem, bool>>, int, int, bool, Guid?, CancellationToken>(
                (_, _, _, sortFlag, _, _) => sortCompletedByCompletionTime = sortFlag)
            .ReturnsAsync((Expression<Func<TodoItem, bool>> predicate, int _, int _, bool _, Guid? _, CancellationToken _) =>
            {
                var items = new[] { hiddenTodo, completedTodo }
                    .Where(predicate.Compile())
                    .ToList();
                return (items, items.Count);
            });

        var result = await fixture.CreateGetUserTodosHandler().Handle(
            new GetUserTodosQuery(null, Status: "todo,unknown"),
            CancellationToken.None);

        var dto = Assert.Single(result.Items);
        Assert.Equal(hiddenTodo.Id, dto.Id);
        Assert.Equal(userId, dto.UserId);
        Assert.Equal("Hidden own task", dto.Title);
        Assert.True(dto.Hidden);
        Assert.Equal("Todo", dto.Status);
        Assert.Equal("Medium", dto.Priority);
        Assert.False(dto.IsPublic);
        Assert.False(dto.IsCompleted);
        Assert.Empty(dto.Tags);
        Assert.Empty(dto.SharedWithUserIds);
        Assert.Null(dto.CategoryId);
        Assert.Null(dto.CategoryName);
        Assert.False(sortCompletedByCompletionTime);
        fixture.CategoryGrpcClient.Verify(
            x => x.GetCategoryInfoAsync(It.IsAny<Guid>(), It.IsAny<Guid>(), It.IsAny<CancellationToken>()),
            Times.Never);
    }

    [Fact]
    [Trait("TestType", "Functional")]
    public async Task GetUserTodos_ShouldFilterByCompletionDateWindow()
    {
        var userId = Guid.NewGuid();
        var fixture = new TodoQueryFixture(userId);
        var completed = TodoItem.Create(userId, "Done task");
        completed.MarkAsDone(userId); // CompletedAt = UtcNow
        var active = TodoItem.Create(userId, "Active task"); // CompletedAt = null
        var now = DateTime.UtcNow;

        fixture.FriendshipService
            .Setup(x => x.GetFriendIdsAsync(userId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(Array.Empty<Guid>());
        fixture.Repository
            .Setup(x => x.GetPagedWithIncludesAsync(
                It.IsAny<Expression<Func<TodoItem, bool>>>(),
                It.IsAny<int>(),
                It.IsAny<int>(),
                It.IsAny<bool>(),
                It.IsAny<Guid?>(),
                It.IsAny<CancellationToken>()))
            .ReturnsAsync((Expression<Func<TodoItem, bool>> predicate, int _, int _, bool _, Guid? _, CancellationToken _) =>
            {
                var items = new[] { completed, active }.Where(predicate.Compile()).ToList();
                return (items, items.Count);
            });

        // A window straddling "now" keeps the finished task; the active one has no CompletedAt to match.
        var inWindow = await fixture.CreateGetUserTodosHandler().Handle(
            new GetUserTodosQuery(userId, IsCompleted: true, CompletedFrom: now.AddDays(-1), CompletedTo: now.AddDays(1)),
            CancellationToken.None);
        var dto = Assert.Single(inWindow.Items);
        Assert.Equal(completed.Id, dto.Id);

        // A future-only window finds nothing — the task was completed before it.
        var future = await fixture.CreateGetUserTodosHandler().Handle(
            new GetUserTodosQuery(userId, IsCompleted: true, CompletedFrom: now.AddDays(1), CompletedTo: now.AddDays(2)),
            CancellationToken.None);
        Assert.Empty(future.Items);
    }

    [Fact]
    public async Task GetTodoById_ShouldReturnOwnerTodoWithCategoryEnrichment()
    {
        var userId = Guid.NewGuid();
        var categoryId = Guid.NewGuid();
        var fixture = new TodoQueryFixture(userId);
        var todo = TodoItem.Create(userId, "Owner task", categoryId: categoryId);
        fixture.Repository.Setup(x => x.GetByIdWithIncludesAsync(todo.Id, It.IsAny<CancellationToken>())).ReturnsAsync(todo);
        fixture.ViewerPreferences.Setup(x => x.GetAsync(userId, todo.Id, It.IsAny<CancellationToken>())).ReturnsAsync((UserTodoViewPreference?)null);
        fixture.CategoryGrpcClient
            .Setup(x => x.GetCategoryInfoAsync(categoryId, userId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new CategoryInfo(categoryId, userId, "Personal", "#abcdef", "home"));

        var result = await fixture.CreateGetTodoByIdHandler().Handle(
            new GetTodoByIdQuery(todo.Id),
            CancellationToken.None);

        Assert.True(result.IsSuccess);
        Assert.Equal("Owner task", result.Value!.Title);
        Assert.False(result.Value.Hidden);
        Assert.Equal("Personal", result.Value.CategoryName);
    }

    [Fact]
    public async Task GetTodoById_ShouldSurfaceOpenSubtaskCount()
    {
        var userId = Guid.NewGuid();
        var fixture = new TodoQueryFixture(userId);
        var todo = TodoItem.Create(userId, "Owner task");
        fixture.Repository.Setup(x => x.GetByIdWithIncludesAsync(todo.Id, It.IsAny<CancellationToken>())).ReturnsAsync(todo);
        fixture.ViewerPreferences.Setup(x => x.GetAsync(userId, todo.Id, It.IsAny<CancellationToken>())).ReturnsAsync((UserTodoViewPreference?)null);
        fixture.Repository
            .Setup(x => x.GetOpenSubtaskCountsAsync(
                It.Is<IReadOnlyCollection<Guid>>(ids => ids.Contains(todo.Id)),
                It.IsAny<CancellationToken>()))
            .ReturnsAsync(new Dictionary<Guid, int> { [todo.Id] = 3 });

        var result = await fixture.CreateGetTodoByIdHandler().Handle(
            new GetTodoByIdQuery(todo.Id),
            CancellationToken.None);

        Assert.True(result.IsSuccess);
        Assert.Equal(3, result.Value!.OpenSubtaskCount);
    }

    [Fact]
    public async Task GetUserTodos_ShouldSurfaceOpenSubtaskCountPerTask()
    {
        var userId = Guid.NewGuid();
        var fixture = new TodoQueryFixture(userId);
        var withOpen = TodoItem.Create(userId, "Has open subtasks");
        var allDone = TodoItem.Create(userId, "All subtasks done");

        fixture.FriendshipService
            .Setup(x => x.GetFriendIdsAsync(userId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(Array.Empty<Guid>());
        fixture.Repository
            .Setup(x => x.GetPagedWithIncludesAsync(
                It.IsAny<Expression<Func<TodoItem, bool>>>(),
                It.IsAny<int>(),
                It.IsAny<int>(),
                It.IsAny<bool>(),
                It.IsAny<Guid?>(),
                It.IsAny<CancellationToken>()))
            .ReturnsAsync((new[] { withOpen, allDone }, 2));
        // Only the first task has open subtasks; the second is absent from the map → reads as 0.
        fixture.Repository
            .Setup(x => x.GetOpenSubtaskCountsAsync(
                It.IsAny<IReadOnlyCollection<Guid>>(),
                It.IsAny<CancellationToken>()))
            .ReturnsAsync(new Dictionary<Guid, int> { [withOpen.Id] = 2 });

        var result = await fixture.CreateGetUserTodosHandler().Handle(
            new GetUserTodosQuery(userId),
            CancellationToken.None);

        Assert.Equal(2, result.Items.Single(i => i.Id == withOpen.Id).OpenSubtaskCount);
        Assert.Equal(0, result.Items.Single(i => i.Id == allDone.Id).OpenSubtaskCount);
    }

    [Fact]
    public async Task GetTodoById_ShouldReturnHiddenSharedTodoWithMinimalData()
    {
        var ownerId = Guid.NewGuid();
        var userId = Guid.NewGuid();
        var categoryId = Guid.NewGuid();
        var fixture = new TodoQueryFixture(userId);
        var todo = TodoItem.Create(ownerId, "Shared task", description: "Private", priority: TodoPriority.Urgent, isPublic: true, sharedWithUserIds: new[] { userId });
        todo.AddTag("private", ownerId);
        fixture.Repository.Setup(x => x.GetByIdWithIncludesAsync(todo.Id, It.IsAny<CancellationToken>())).ReturnsAsync(todo);
        fixture.FriendshipService.Setup(x => x.AreFriendsAsync(userId, ownerId, It.IsAny<CancellationToken>())).ReturnsAsync(true);
        fixture.ViewerPreferences.Setup(x => x.GetAsync(userId, todo.Id, It.IsAny<CancellationToken>())).ReturnsAsync(new UserTodoViewPreference
        {
            ViewerId = userId,
            TodoItemId = todo.Id,
            HiddenByViewer = true,
            ViewerCategoryId = categoryId
        });
        fixture.CategoryGrpcClient
            .Setup(x => x.GetCategoryInfoAsync(categoryId, userId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new CategoryInfo(categoryId, userId, "Archive", "#eeeeee", "archive"));

        var result = await fixture.CreateGetTodoByIdHandler().Handle(
            new GetTodoByIdQuery(todo.Id),
            CancellationToken.None);

        Assert.True(result.IsSuccess);
        Assert.True(result.Value!.Hidden);
        Assert.Equal("Hidden task", result.Value.Title);
        Assert.Equal(Guid.Empty, result.Value.UserId);
        Assert.Null(result.Value.Description);
        Assert.Equal(string.Empty, result.Value.Status);
        Assert.Equal("Urgent", result.Value.Priority);
        Assert.True(result.Value.IsPublic);
        Assert.True(result.Value.HasSharedAudience);
        Assert.True(result.Value.IsVisuallyUrgent);
        Assert.False(result.Value.IsCompleted);
        Assert.Equal(DateTime.MinValue, result.Value.CreatedAt);
        Assert.Empty(result.Value.Tags);
        Assert.Empty(result.Value.SharedWithUserIds);
        Assert.Null(result.Value.DueDate);
        Assert.Null(result.Value.ExpectedDate);
        Assert.Null(result.Value.ActualDate);
        Assert.Null(result.Value.CompletedAt);
        Assert.Null(result.Value.IsOnTime);
        Assert.Null(result.Value.Delay);
        Assert.Equal("Archive", result.Value.CategoryName);
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    [Trait("TestType", "Regression")]
    public async Task GetTodoById_ReportsPersonalCompletionWithoutChangingOwnerStatus(bool done)
    {
        var owner = Guid.NewGuid();
        var viewer = Guid.NewGuid();
        var fixture = new TodoQueryFixture(viewer);
        var todo = TodoItem.Create(owner, "Shared", isPublic: true);
        fixture.Repository.Setup(x => x.GetByIdWithIncludesAsync(todo.Id, It.IsAny<CancellationToken>())).ReturnsAsync(todo);
        fixture.FriendshipService.Setup(x => x.AreFriendsAsync(viewer, owner, It.IsAny<CancellationToken>())).ReturnsAsync(true);
        fixture.ViewerPreferences.Setup(x => x.GetAsync(viewer, todo.Id, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new UserTodoViewPreference { ViewerId = viewer, TodoItemId = todo.Id, CompletedByViewer = done });

        var result = await fixture.CreateGetTodoByIdHandler().Handle(new GetTodoByIdQuery(todo.Id), CancellationToken.None);

        Assert.Equal(done, result.Value!.IsCompletedByViewer);
        Assert.False(result.Value.OwnerCompleted);
        Assert.False(result.Value.IsCompleted);
    }

    [Fact]
    [Trait("TestType", "Regression")]
    public async Task GetTodoById_ShouldReturnPublicFriendTodoWithoutDirectShare()
    {
        var ownerId = Guid.NewGuid();
        var viewerId = Guid.NewGuid();
        var fixture = new TodoQueryFixture(viewerId);
        var todo = TodoItem.Create(ownerId, "Public friend task", isPublic: true);
        fixture.Repository.Setup(x => x.GetByIdWithIncludesAsync(todo.Id, It.IsAny<CancellationToken>())).ReturnsAsync(todo);
        fixture.FriendshipService.Setup(x => x.AreFriendsAsync(viewerId, ownerId, It.IsAny<CancellationToken>())).ReturnsAsync(true);
        fixture.ViewerPreferences.Setup(x => x.GetAsync(viewerId, todo.Id, It.IsAny<CancellationToken>())).ReturnsAsync((UserTodoViewPreference?)null);

        var result = await fixture.CreateGetTodoByIdHandler().Handle(
            new GetTodoByIdQuery(todo.Id),
            CancellationToken.None);

        Assert.True(result.IsSuccess);
        Assert.Equal(todo.Id, result.Value!.Id);
        Assert.True(result.Value.IsPublic);
        Assert.Empty(result.Value.SharedWithUserIds);
        fixture.FriendshipService.Verify(
            x => x.AreFriendsAsync(viewerId, ownerId, It.IsAny<CancellationToken>()),
            Times.Once);
    }

    [Fact]
    [Trait("TestType", "Resilience")]
    [Trait("TestType", "Regression")]
    public async Task GetTodoById_ShouldReturnHiddenSharedTodo_WhenHiddenCategoryGrpcFails()
    {
        var ownerId = Guid.NewGuid();
        var userId = Guid.NewGuid();
        var categoryId = Guid.NewGuid();
        var fixture = new TodoQueryFixture(userId);
        var todo = TodoItem.Create(ownerId, "Hidden shared", isPublic: true, sharedWithUserIds: new[] { userId });
        fixture.Repository.Setup(x => x.GetByIdWithIncludesAsync(todo.Id, It.IsAny<CancellationToken>())).ReturnsAsync(todo);
        fixture.FriendshipService.Setup(x => x.AreFriendsAsync(userId, ownerId, It.IsAny<CancellationToken>())).ReturnsAsync(true);
        fixture.ViewerPreferences.Setup(x => x.GetAsync(userId, todo.Id, It.IsAny<CancellationToken>())).ReturnsAsync(new UserTodoViewPreference
        {
            ViewerId = userId,
            TodoItemId = todo.Id,
            HiddenByViewer = true,
            ViewerCategoryId = categoryId
        });
        fixture.CategoryGrpcClient
            .Setup(x => x.GetCategoryInfoAsync(categoryId, userId, It.IsAny<CancellationToken>()))
            .ThrowsAsync(new InvalidOperationException("category service unavailable"));

        var result = await fixture.CreateGetTodoByIdHandler().Handle(
            new GetTodoByIdQuery(todo.Id),
            CancellationToken.None);

        Assert.True(result.IsSuccess);
        Assert.True(result.Value!.Hidden);
        Assert.Equal("Hidden task", result.Value.Title);
        Assert.Equal(categoryId, result.Value.CategoryId);
        Assert.Null(result.Value.CategoryName);
        Assert.Null(result.Value.CategoryColor);
        Assert.Null(result.Value.CategoryIcon);
    }

    [Fact]
    [Trait("TestType", "Resilience")]
    [Trait("TestType", "Regression")]
    public async Task GetTodoById_ShouldReturnFullTodo_WhenCategoryGrpcFails()
    {
        var userId = Guid.NewGuid();
        var categoryId = Guid.NewGuid();
        var fixture = new TodoQueryFixture(userId);
        var todo = TodoItem.Create(userId, "Owner task", categoryId: categoryId);
        fixture.Repository.Setup(x => x.GetByIdWithIncludesAsync(todo.Id, It.IsAny<CancellationToken>())).ReturnsAsync(todo);
        fixture.ViewerPreferences.Setup(x => x.GetAsync(userId, todo.Id, It.IsAny<CancellationToken>())).ReturnsAsync((UserTodoViewPreference?)null);
        fixture.CategoryGrpcClient
            .Setup(x => x.GetCategoryInfoAsync(categoryId, userId, It.IsAny<CancellationToken>()))
            .ThrowsAsync(new InvalidOperationException("category service unavailable"));

        var result = await fixture.CreateGetTodoByIdHandler().Handle(
            new GetTodoByIdQuery(todo.Id),
            CancellationToken.None);

        Assert.True(result.IsSuccess);
        Assert.Equal("Owner task", result.Value!.Title);
        Assert.Equal(categoryId, result.Value.CategoryId);
        Assert.Null(result.Value.CategoryName);
        Assert.Null(result.Value.CategoryColor);
        Assert.Null(result.Value.CategoryIcon);
    }

    [Fact]
    public async Task GetTodoById_ShouldThrowNotFound_AndForbiddenForNonSharedTodo()
    {
        var userId = Guid.NewGuid();
        var ownerId = Guid.NewGuid();
        var fixture = new TodoQueryFixture(userId);
        var missingId = Guid.NewGuid();
        fixture.Repository.Setup(x => x.GetByIdWithIncludesAsync(missingId, It.IsAny<CancellationToken>()))
            .ReturnsAsync((TodoItem?)null);

        await Assert.ThrowsAsync<EntityNotFoundException>(() =>
            fixture.CreateGetTodoByIdHandler().Handle(new GetTodoByIdQuery(missingId), CancellationToken.None));

        var privateTodo = TodoItem.Create(ownerId, "Private task");
        fixture.Repository.Setup(x => x.GetByIdWithIncludesAsync(privateTodo.Id, It.IsAny<CancellationToken>()))
            .ReturnsAsync(privateTodo);

        await Assert.ThrowsAsync<ForbiddenException>(() =>
            fixture.CreateGetTodoByIdHandler().Handle(new GetTodoByIdQuery(privateTodo.Id), CancellationToken.None));

        var publicNonFriendTodo = TodoItem.Create(ownerId, "Public non-friend task", isPublic: true);
        fixture.Repository.Setup(x => x.GetByIdWithIncludesAsync(publicNonFriendTodo.Id, It.IsAny<CancellationToken>()))
            .ReturnsAsync(publicNonFriendTodo);
        fixture.FriendshipService.Setup(x => x.AreFriendsAsync(userId, ownerId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(false);

        await Assert.ThrowsAsync<ForbiddenException>(() =>
            fixture.CreateGetTodoByIdHandler().Handle(new GetTodoByIdQuery(publicNonFriendTodo.Id), CancellationToken.None));
    }

    [Fact]
    public async Task GetPublicTodos_ShouldRequireUserContext_AndRejectNonFriendFilter()
    {
        var fixture = new TodoQueryFixture(Guid.Empty);
        var authRequired = await fixture.CreateGetPublicTodosHandler().Handle(
            new GetPublicTodosQuery(),
            CancellationToken.None);
        Assert.True(authRequired.IsFailure);
        Assert.Equal("AUTH_REQUIRED", authRequired.Error!.Code);

        var userId = Guid.NewGuid();
        var friendFixture = new TodoQueryFixture(userId);
        friendFixture.FriendshipService
            .Setup(x => x.GetFriendIdsAsync(userId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(Array.Empty<Guid>());
        friendFixture.ViewerPreferences
            .Setup(x => x.GetHiddenTodoIdsAsync(userId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new List<Guid>());

        var notFriends = await friendFixture.CreateGetPublicTodosHandler().Handle(
            new GetPublicTodosQuery(FriendId: Guid.NewGuid()),
            CancellationToken.None);

        Assert.True(notFriends.IsFailure);
        Assert.Equal("NOT_FRIENDS", notFriends.Error!.Code);
    }

    [Fact]
    public async Task GetPublicTodos_ShouldReturnFriendAndAllFriendSharedTodosWithoutCategoryId()
    {
        var userId = Guid.NewGuid();
        var friendId = Guid.NewGuid();
        var otherFriendId = Guid.NewGuid();
        var hiddenTodo = TodoItem.Create(friendId, "Hidden by viewer", isPublic: true, sharedWithUserIds: [userId]);
        var friendTodo = TodoItem.Create(friendId, "Friend task", categoryId: Guid.NewGuid(), isPublic: true);
        friendTodo.MarkAsDone(friendId); // owner-completed → OwnerCompleted must surface on the public feed
        var otherFriendTodo = TodoItem.Create(otherFriendId, "Other friend task", categoryId: Guid.NewGuid(), isPublic: true, sharedWithUserIds: new[] { userId });
        var privateFriendTodo = TodoItem.Create(friendId, "Private friend task");
        var fixture = new TodoQueryFixture(userId);

        fixture.FriendshipService
            .Setup(x => x.GetFriendIdsAsync(userId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new[] { friendId, otherFriendId });
        fixture.ViewerPreferences
            .Setup(x => x.GetHiddenTodoIdsAsync(userId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new List<Guid> { hiddenTodo.Id });
        await using var db = CreateInMemoryContext();
        db.TodoItems.AddRange(hiddenTodo, friendTodo, otherFriendTodo, privateFriendTodo);
        await db.SaveChangesAsync();
        db.ChangeTracker.Clear();
        var handler = fixture.CreateGetPublicTodosHandler(new TodoRepository(db));

        var friendOnly = await handler.Handle(
            new GetPublicTodosQuery(FriendId: friendId),
            CancellationToken.None);
        Assert.True(friendOnly.IsSuccess);
        Assert.Equal(1, friendOnly.Value!.TotalCount);
        var friendDto = Assert.Single(friendOnly.Value.Items);
        Assert.Equal(friendTodo.Id, friendDto.Id);
        Assert.Null(friendDto.CategoryId);
        // REGRESSION: the single-friend branch used to drop OwnerCompleted entirely, and the
        // all-friends branch read it from the unmapped dto (always false). Both must now report the
        // real owner-completion from the entity so the frontend reopen gate works on the public feed.
        Assert.True(friendDto.OwnerCompleted);

        var allFriends = await handler.Handle(
            new GetPublicTodosQuery(),
            CancellationToken.None);
        Assert.True(allFriends.IsSuccess);
        Assert.Equal(2, allFriends.Value!.TotalCount);
        Assert.Equal(2, allFriends.Value.Items.Count);
        Assert.Contains(allFriends.Value.Items, item => item.Id == otherFriendTodo.Id);
        Assert.DoesNotContain(allFriends.Value.Items, item => item.Id == hiddenTodo.Id);
        Assert.All(allFriends.Value.Items, item => Assert.Null(item.CategoryId));
        Assert.True(allFriends.Value.Items.Single(item => item.Id == friendTodo.Id).OwnerCompleted);
        Assert.All(allFriends.Value.Items, item => Assert.Empty(item.SharedWithUserIds));

        // The same row is otherwise eligible: removing only the preference must restore it.
        fixture.ViewerPreferences.Setup(x => x.GetHiddenTodoIdsAsync(userId, CancellationToken.None))
            .ReturnsAsync([]);
        var unhidden = await handler.Handle(new GetPublicTodosQuery(FriendId: friendId), CancellationToken.None);
        Assert.Equal(2, unhidden.Value!.TotalCount);
        Assert.Contains(unhidden.Value.Items, item => item.Id == hiddenTodo.Id);
    }

    [Fact]
    public async Task GetPublicTodos_ShouldReturnEmptyWithoutFriends()
    {
        var userId = Guid.NewGuid();
        var fixture = new TodoQueryFixture(userId);
        fixture.FriendshipService
            .Setup(x => x.GetFriendIdsAsync(userId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(Array.Empty<Guid>());
        fixture.ViewerPreferences
            .Setup(x => x.GetHiddenTodoIdsAsync(userId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new List<Guid>());

        var empty = await fixture.CreateGetPublicTodosHandler().Handle(
            new GetPublicTodosQuery(),
            CancellationToken.None);
        Assert.True(empty.IsSuccess);
        Assert.Empty(empty.Value!.Items);
        Assert.Equal(0, empty.Value.TotalCount);
        fixture.Repository.VerifyNoOtherCalls();
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task GetPublicTodos_ShouldFailBeforePagingWhenFriendshipLookupThrows(bool upstreamCancelled)
    {
        var userId = Guid.NewGuid();
        var failing = new TodoQueryFixture(userId);
        failing.FriendshipService
            .Setup(x => x.GetFriendshipsAsync(userId, It.IsAny<CancellationToken>()))
            .ThrowsAsync(upstreamCancelled
                ? new OperationCanceledException(new CancellationToken(true))
                : new InvalidOperationException("auth service unavailable"));

        var failed = await failing.CreateGetPublicTodosHandler().Handle(
            new GetPublicTodosQuery(),
            CancellationToken.None);
        Assert.True(failed.IsFailure);
        Assert.Equal("QUERY_FAILED", failed.Error!.Code);
        failing.FriendshipService.Verify(x => x.GetFriendshipsAsync(userId, CancellationToken.None), Times.Once);
        failing.Repository.VerifyNoOtherCalls();
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task GetPublicTodos_ShouldFailWhenPageReadThrows(bool singleFriend)
    {
        var viewer = Guid.NewGuid();
        var friend = Guid.NewGuid();
        var fixture = new TodoQueryFixture(viewer);
        fixture.FriendshipService.Setup(x => x.GetFriendshipsAsync(viewer, CancellationToken.None))
            .ReturnsAsync([new FriendshipInfo(friend, null)]);
        fixture.Repository.Setup(x => x.FindPageWithIncludesAsync(
                It.IsAny<Expression<Func<TodoItem, bool>>>(), false, 2, 5, CancellationToken.None))
            .ThrowsAsync(new InvalidOperationException("page unavailable"));

        var failed = await fixture.CreateGetPublicTodosHandler().Handle(
            new GetPublicTodosQuery(2, 5, singleFriend ? friend : null), CancellationToken.None);

        Assert.True(failed.IsFailure);
        Assert.Equal("QUERY_FAILED", failed.Error!.Code);
        fixture.ViewerPreferences.Verify(x => x.GetHiddenTodoIdsAsync(viewer, CancellationToken.None), Times.Once);
        fixture.Repository.Verify(x => x.FindPageWithIncludesAsync(
            It.IsAny<Expression<Func<TodoItem, bool>>>(), false, 2, 5, CancellationToken.None), Times.Once);
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task GetPublicTodos_PropagatesCallerCancellation(bool duringFriendshipLookup)
    {
        using var caller = new CancellationTokenSource();
        var viewer = Guid.NewGuid();
        var fixture = new TodoQueryFixture(viewer);
        var friends = fixture.FriendshipService.Setup(x => x.GetFriendshipsAsync(viewer, caller.Token));
        if (duringFriendshipLookup)
            friends.Callback(caller.Cancel).ThrowsAsync(new OperationCanceledException(caller.Token));
        else
        {
            friends.ReturnsAsync([new FriendshipInfo(Guid.NewGuid(), null)]);
            fixture.Repository.Setup(x => x.FindPageWithIncludesAsync(
                    It.IsAny<Expression<Func<TodoItem, bool>>>(), false, 1, 10, caller.Token))
                .Callback(caller.Cancel).ThrowsAsync(new OperationCanceledException(caller.Token));
        }

        var error = await Assert.ThrowsAnyAsync<OperationCanceledException>(() =>
            fixture.CreateGetPublicTodosHandler().Handle(new GetPublicTodosQuery(), caller.Token));
        Assert.Equal(caller.Token, error.CancellationToken);
        Assert.True(caller.IsCancellationRequested);
    }

    [Theory]
    [InlineData(true, false)]
    [InlineData(false, false)]
    [InlineData(false, true)]
    public async Task GetTodoById_ShouldPropagateCallerCancellationDuringCategoryLookup(bool hidden, bool authorLookup)
    {
        using var caller = new CancellationTokenSource();
        var owner = Guid.NewGuid();
        var viewer = Guid.NewGuid();
        var authorCategory = Guid.NewGuid();
        var viewerCategory = Guid.NewGuid();
        var fixture = new TodoQueryFixture(viewer);
        var todo = TodoItem.Create(owner, "Shared", categoryId: authorCategory, sharedWithUserIds: [viewer]);
        fixture.Repository.Setup(x => x.GetByIdWithIncludesAsync(todo.Id, caller.Token)).ReturnsAsync(todo);
        fixture.FriendshipService.Setup(x => x.AreFriendsAsync(viewer, owner, caller.Token)).ReturnsAsync(true);
        fixture.ViewerPreferences.Setup(x => x.GetAsync(viewer, todo.Id, caller.Token)).ReturnsAsync(new UserTodoViewPreference
        {
            ViewerId = viewer, TodoItemId = todo.Id, HiddenByViewer = hidden,
            ViewerCategoryId = authorLookup ? null : viewerCategory
        });
        var category = authorLookup ? authorCategory : viewerCategory;
        var user = authorLookup ? owner : viewer;
        fixture.CategoryGrpcClient.Setup(x => x.GetCategoryInfoAsync(category, user, caller.Token))
            .Callback(caller.Cancel).ThrowsAsync(new OperationCanceledException(caller.Token));

        var error = await Assert.ThrowsAnyAsync<OperationCanceledException>(() =>
            fixture.CreateGetTodoByIdHandler().Handle(new GetTodoByIdQuery(todo.Id), caller.Token));
        Assert.Equal(caller.Token, error.CancellationToken);
        Assert.True(caller.IsCancellationRequested);
        Assert.Single(fixture.CategoryGrpcClient.Invocations);
    }

    private sealed class TodoQueryFixture
    {
        public Mock<ITodoRepository> Repository { get; } = new();
        public Mock<IRepository<TodoItem>> GenericRepository { get; } = new();
        public Mock<ICurrentUserContext> CurrentUserContext { get; } = new();
        public Mock<ICategoryGrpcClient> CategoryGrpcClient { get; } = new();
        public Mock<ILogger<GetUserTodosQueryHandler>> ListLogger { get; } = new();
        public Mock<IFriendshipService> FriendshipService { get; } = new();
        public Mock<IUserTodoViewPreferenceRepository> ViewerPreferences { get; } = new();
        private readonly Mock<IMapper> _mapper = new();

        public TodoQueryFixture(Guid userId)
        {
            CurrentUserContext.SetupGet(x => x.UserId).Returns(userId);
            CurrentUserContext.SetupGet(x => x.IsAuthenticated).Returns(userId != Guid.Empty);
            // Older cases declare accepted friend IDs; expose the same fixture data as uncached metadata.
            FriendshipService.Setup(x => x.GetFriendshipsAsync(It.IsAny<Guid>(), It.IsAny<CancellationToken>()))
                .Returns(async (Guid id, CancellationToken ct) => (IReadOnlyList<FriendshipInfo>)
                    (await FriendshipService.Object.GetFriendIdsAsync(id, ct) ?? Array.Empty<Guid>())
                    .Select(friendId => new FriendshipInfo(friendId, null)).ToArray());
            _mapper.Setup(x => x.Map<TodoItemDto>(It.IsAny<TodoItem>()))
                .Returns((TodoItem item) => ToDto(item));
            ViewerPreferences
                .Setup(x => x.GetByViewerIdForTodosAsync(
                    It.IsAny<Guid>(),
                    It.IsAny<IReadOnlyCollection<Guid>>(),
                    It.IsAny<CancellationToken>()))
                .ReturnsAsync(new Dictionary<Guid, UserTodoViewPreference>());
            ViewerPreferences
                .Setup(x => x.GetTodoIdsByViewerCategoryAsync(
                    It.IsAny<Guid>(),
                    It.IsAny<Guid>(),
                    It.IsAny<CancellationToken>()))
                .ReturnsAsync(new List<Guid>());
            ViewerPreferences
                .Setup(x => x.GetCompletedTodoIdsByViewerAsync(It.IsAny<Guid>(), It.IsAny<CancellationToken>()))
                .ReturnsAsync(new List<Guid>());
            ViewerPreferences
                .Setup(x => x.GetHiddenTodoIdsAsync(It.IsAny<Guid>(), It.IsAny<CancellationToken>()))
                .ReturnsAsync(new List<Guid>());
        }

        public GetUserTodosQueryHandler CreateGetUserTodosHandler(
            ITodoRepository? repository = null,
            IUserTodoViewPreferenceRepository? viewerPreferences = null)
            => new(
                repository ?? Repository.Object,
                _mapper.Object,
                ListLogger.Object,
                CurrentUserContext.Object,
                CategoryGrpcClient.Object,
                FriendshipService.Object,
                viewerPreferences ?? ViewerPreferences.Object);

        public GetTodoByIdQueryHandler CreateGetTodoByIdHandler()
            => new(
                Repository.Object,
                CurrentUserContext.Object,
                _mapper.Object,
                Mock.Of<ILogger<GetTodoByIdQueryHandler>>(),
                FriendshipService.Object,
                CategoryGrpcClient.Object,
                ViewerPreferences.Object);

        public GetPublicTodosQueryHandler CreateGetPublicTodosHandler(ITodoRepository? repository = null)
            => new(
                repository ?? Repository.Object,
                _mapper.Object,
                Mock.Of<ILogger<GetPublicTodosQueryHandler>>(),
                CurrentUserContext.Object,
                FriendshipService.Object,
                ViewerPreferences.Object);
    }

    private static TodoItemDto ToDto(TodoItem item)
        => new()
        {
            Id = item.Id,
            UserId = item.UserId,
            Title = item.Title,
            Description = item.Description,
            Status = item.Status.Display(),
            CategoryId = item.CategoryId,
            DueDate = item.DueDate,
            ExpectedDate = item.ExpectedDate,
            ActualDate = item.ActualDate,
            Priority = item.Priority.ToString(),
            IsPublic = item.IsPublic,
            Hidden = item.Hidden,
            IsCompleted = item.IsCompleted,
            CompletedAt = item.CompletedAt,
            IsOnTime = item.IsOnTime(),
            Delay = item.GetDelay(),
            Tags = item.Tags.Select(tag => tag.Name).ToList(),
            CreatedAt = item.CreatedAt,
            UpdatedAt = item.UpdatedAt,
            SharedWithUserIds = item.SharedWith.Select(share => share.SharedWithUserId).ToList()
        };
}
