using AutoMapper;
using Planora.BuildingBlocks.Domain.Exceptions;
using Planora.BuildingBlocks.Domain.Interfaces;
using Planora.BuildingBlocks.Application.Context;
using Planora.BuildingBlocks.Application.Messaging.Events;
using Planora.BuildingBlocks.Application.Outbox;
using Planora.Todo.Application.DTOs;
using Planora.Todo.Application.Features.Todos.Commands.CreateTodo;
using Planora.Todo.Application.Features.Todos.Commands.DeleteTodo;
using Planora.Todo.Application.Features.Todos.Commands.DuplicateTodo;
using Planora.Todo.Application.Features.Todos.Commands.SetTodoHidden;
using Planora.Todo.Application.Features.Todos.Commands.SetViewerPreference;
using Planora.Todo.Application.Features.Todos.Commands.UpdateTodo;
using Planora.Todo.Application.Features.Todos.Commands.CreateSubtask;
using Planora.Todo.Application.Features.Todos.Queries.GetSubtasks;
using Planora.Todo.Application.Interfaces;
using Planora.Todo.Application.Services;
using Planora.Todo.Domain.Entities;
using Planora.Todo.Domain.Enums;
using Planora.Todo.Domain.Repositories;
using Planora.Todo.Domain.ValueObjects;
using Microsoft.Extensions.Logging;
using Moq;

namespace Planora.UnitTests.Services.TodoApi.Handlers;

public class TodoCommandHandlerExpandedTests
{
    [Fact]
    [Trait("TestType", "Functional")]
    [Trait("TestType", "Regression")]
    public async Task CreateTodo_ShouldCreateCategorizedSharedTask_OnlyForFriends()
    {
        var userId = Guid.NewGuid();
        var friendId = Guid.NewGuid();
        var categoryId = Guid.NewGuid();
        var fixture = new TodoCommandFixture(userId);
        TodoItem? added = null;
        fixture.FriendshipService
            .Setup(x => x.GetFriendIdsAsync(userId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new[] { friendId });
        fixture.CategoryGrpcClient
            .Setup(x => x.GetCategoryInfoAsync(categoryId, userId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new CategoryInfo(categoryId, userId, "Work", "#111111", "briefcase"));
        fixture.GenericRepository
            .Setup(x => x.AddAsync(It.IsAny<TodoItem>(), It.IsAny<CancellationToken>()))
            .Callback<TodoItem, CancellationToken>((todo, _) => added = todo)
            .ReturnsAsync((TodoItem todo, CancellationToken _) => todo);

        var result = await fixture.CreateCreateHandler().Handle(
            new CreateTodoCommand(
                null,
                " Shared task ",
                " description ",
                categoryId,
                DateTime.UtcNow.AddDays(2),
                DateTime.UtcNow.AddDays(1),
                TodoPriority.High,
                SharedWithUserIds: new[] { friendId, friendId, Guid.Empty, userId }),
            CancellationToken.None);

        Assert.True(result.IsSuccess);
        Assert.NotNull(added);
        Assert.Equal(userId, added!.UserId);
        Assert.Equal("Shared task", added.Title);
        Assert.False(added.IsPublic);
        Assert.Single(added.SharedWith);
        Assert.Equal(friendId, added.SharedWith.Single().SharedWithUserId);
        Assert.Equal(categoryId, result.Value!.CategoryId);
        Assert.Equal("Work", result.Value.CategoryName);
        fixture.UnitOfWork.Verify(x => x.SaveChangesAsync(It.IsAny<CancellationToken>()), Times.Once);
    }

    [Fact]
    [Trait("TestType", "Functional")]
    [Trait("TestType", "Regression")]
    public async Task CreateTodo_ShouldCreatePublicTaskWithoutDirectShares()
    {
        var userId = Guid.NewGuid();
        var fixture = new TodoCommandFixture(userId);
        TodoItem? added = null;
        fixture.GenericRepository
            .Setup(x => x.AddAsync(It.IsAny<TodoItem>(), It.IsAny<CancellationToken>()))
            .Callback<TodoItem, CancellationToken>((todo, _) => added = todo)
            .ReturnsAsync((TodoItem todo, CancellationToken _) => todo);

        var result = await fixture.CreateCreateHandler().Handle(
            new CreateTodoCommand(
                null,
                "Public task",
                null,
                null,
                null,
                null,
                IsPublic: true,
                SharedWithUserIds: Array.Empty<Guid>()),
            CancellationToken.None);

        Assert.True(result.IsSuccess);
        Assert.NotNull(added);
        Assert.True(added!.IsPublic);
        Assert.Empty(added.SharedWith);
        Assert.True(result.Value!.IsPublic);
    }

    [Fact]
    [Trait("TestType", "Security")]
    [Trait("TestType", "Regression")]
    public async Task CreateTodo_ShouldRejectMissingUserAndForeignCategory()
    {
        var missingUser = new TodoCommandFixture(Guid.Empty);
        await Assert.ThrowsAsync<UnauthorizedAccessException>(() =>
            missingUser.CreateCreateHandler().Handle(
                new CreateTodoCommand(null, "Task", null, null, null, null),
                CancellationToken.None));

        var userId = Guid.NewGuid();
        var categoryId = Guid.NewGuid();
        var fixture = new TodoCommandFixture(userId);
        fixture.CategoryGrpcClient
            .Setup(x => x.GetCategoryInfoAsync(categoryId, userId, It.IsAny<CancellationToken>()))
            .ReturnsAsync((CategoryInfo?)null);

        await Assert.ThrowsAsync<ForbiddenException>(() =>
            fixture.CreateCreateHandler().Handle(
                new CreateTodoCommand(null, "Task", null, categoryId, null, null),
                CancellationToken.None));

        fixture.GenericRepository.Verify(x => x.AddAsync(It.IsAny<TodoItem>(), It.IsAny<CancellationToken>()), Times.Never);
        fixture.UnitOfWork.Verify(x => x.SaveChangesAsync(It.IsAny<CancellationToken>()), Times.Never);
    }

    [Fact]
    [Trait("TestType", "Functional")]
    [Trait("TestType", "Regression")]
    public async Task DeleteTodo_ShouldSoftDeleteOwnedTodoAndPersist()
    {
        var userId = Guid.NewGuid();
        var todo = TodoItem.Create(userId, "Owned task");
        var fixture = new TodoCommandFixture(userId);
        fixture.TodoRepository
            .Setup(x => x.GetByIdWithIncludesTrackedAsync(todo.Id, It.IsAny<CancellationToken>()))
            .ReturnsAsync(todo);

        var result = await fixture.CreateDeleteHandler().Handle(
            new DeleteTodoCommand(todo.Id),
            CancellationToken.None);

        Assert.True(result.IsSuccess);
        Assert.True(todo.IsDeleted);
        Assert.Equal(userId, todo.DeletedBy);
        fixture.TodoRepository.Verify(x => x.Update(todo), Times.Once);
        fixture.UnitOfWork.Verify(x => x.SaveChangesAsync(It.IsAny<CancellationToken>()), Times.Once);
    }

    [Fact]
    [Trait("TestType", "Functional")]
    public async Task DeleteTodo_OnSubtask_EnqueuesSubtaskDeletedForParentBranch()
    {
        // Deleting a subtask must remove only its announcement comments from the PARENT's branch
        // (SubtaskDeletedIntegrationEvent), never wipe a whole branch (TaskDeletedIntegrationEvent).
        var userId = Guid.NewGuid();
        var parent = TodoItem.Create(userId, "Parent");
        var subtask = TodoItem.CreateSubtask(parent, userId, "Draft outline", null);
        var fixture = new TodoCommandFixture(userId);

        Planora.BuildingBlocks.Application.Outbox.OutboxMessage? captured = null;
        fixture.OutboxRepository
            .Setup(x => x.StageAsync(It.IsAny<Planora.BuildingBlocks.Application.Outbox.OutboxMessage>(), It.IsAny<CancellationToken>()))
            .Callback<Planora.BuildingBlocks.Application.Outbox.OutboxMessage, CancellationToken>((m, _) =>
            {
                // Ignore the live-sync envelope so the captured message stays the domain event under test.
                if (!m.Type.Contains(nameof(Planora.BuildingBlocks.Application.Messaging.Events.RealtimeSyncIntegrationEvent)))
                    captured = m;
            });
        fixture.TodoRepository
            .Setup(x => x.GetByIdWithIncludesTrackedAsync(subtask.Id, It.IsAny<CancellationToken>()))
            .ReturnsAsync(subtask);

        var result = await fixture.CreateDeleteHandler().Handle(
            new DeleteTodoCommand(subtask.Id), CancellationToken.None);

        Assert.True(result.IsSuccess);
        Assert.True(subtask.IsDeleted);
        Assert.NotNull(captured);
        Assert.Contains(nameof(Planora.BuildingBlocks.Application.Messaging.Events.SubtaskDeletedIntegrationEvent), captured!.Type);
        Assert.Contains("Draft outline", captured.Content);            // title for suffix matching
        Assert.Contains(parent.Id.ToString(), captured.Content);       // targets the parent branch
    }

    [Fact]
    [Trait("TestType", "Functional")]
    public async Task DuplicateTodo_ByOwner_CopiesContentNotDatesOrBranch_AndEmitsCreated()
    {
        var userId = Guid.NewGuid();
        var categoryId = Guid.NewGuid();
        var fixture = new TodoCommandFixture(userId);

        var source = TodoItem.Create(
            userId, "Quarterly report", "Collect the numbers", categoryId,
            dueDate: DateTime.UtcNow.AddDays(3), expectedDate: DateTime.UtcNow.AddDays(2),
            priority: TodoPriority.High, isPublic: false, sharedWithUserIds: null, requiredWorkers: 3);
        source.AddTag("urgent", userId);

        fixture.TodoRepository
            .Setup(x => x.GetByIdWithIncludesAsync(source.Id, It.IsAny<CancellationToken>()))
            .ReturnsAsync(source);
        fixture.CategoryGrpcClient
            .Setup(x => x.GetCategoryInfoAsync(categoryId, userId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new CategoryInfo(categoryId, userId, "Work", "#111111", "briefcase"));

        TodoItem? copy = null;
        Planora.BuildingBlocks.Application.Outbox.OutboxMessage? captured = null;
        fixture.TodoRepository
            .Setup(x => x.AddAsync(It.IsAny<TodoItem>(), It.IsAny<CancellationToken>()))
            .Callback<TodoItem, CancellationToken>((t, _) => copy = t)
            .ReturnsAsync((TodoItem t, CancellationToken _) => t);
        fixture.OutboxRepository
            .Setup(x => x.StageAsync(It.IsAny<Planora.BuildingBlocks.Application.Outbox.OutboxMessage>(), It.IsAny<CancellationToken>()))
            .Callback<Planora.BuildingBlocks.Application.Outbox.OutboxMessage, CancellationToken>((m, _) =>
            {
                // Ignore the live-sync envelope so the captured message stays the domain event under test.
                if (!m.Type.Contains(nameof(Planora.BuildingBlocks.Application.Messaging.Events.RealtimeSyncIntegrationEvent)))
                    captured = m;
            });

        var result = await fixture.CreateDuplicateHandler().Handle(
            new DuplicateTodoCommand(source.Id), CancellationToken.None);

        Assert.True(result.IsSuccess);
        Assert.NotNull(copy);
        // Content copied …
        Assert.Equal("Quarterly report", copy!.Title);
        Assert.Equal("Collect the numbers", copy.Description);
        Assert.Equal(TodoPriority.High, copy.Priority);
        Assert.Equal(categoryId, copy.CategoryId);
        Assert.Equal(3, copy.RequiredWorkers);
        Assert.Contains(copy.Tags, t => t.Name == "urgent");
        // … dates, completion and identity NOT copied …
        Assert.Null(copy.DueDate);
        Assert.Null(copy.ExpectedDate);
        Assert.False(copy.IsCompleted);
        Assert.NotEqual(source.Id, copy.Id);
        // … and the new branch's creation fact is published.
        Assert.NotNull(captured);
        Assert.Contains(nameof(Planora.BuildingBlocks.Application.Messaging.Events.TaskCreatedIntegrationEvent), captured!.Type);
    }

    [Fact]
    [Trait("TestType", "Security")]
    public async Task DuplicateTodo_ByNonOwner_ThrowsForbidden()
    {
        var userId = Guid.NewGuid();
        var fixture = new TodoCommandFixture(userId);
        var foreign = TodoItem.Create(Guid.NewGuid(), "Someone else's task");
        fixture.TodoRepository
            .Setup(x => x.GetByIdWithIncludesAsync(foreign.Id, It.IsAny<CancellationToken>()))
            .ReturnsAsync(foreign);

        await Assert.ThrowsAsync<ForbiddenException>(() =>
            fixture.CreateDuplicateHandler().Handle(new DuplicateTodoCommand(foreign.Id), CancellationToken.None));

        fixture.TodoRepository.Verify(x => x.AddAsync(It.IsAny<TodoItem>(), It.IsAny<CancellationToken>()), Times.Never);
    }

    [Fact]
    [Trait("TestType", "Security")]
    public async Task DuplicateTodo_OnSubtaskOrMissing_ThrowsNotFound()
    {
        var userId = Guid.NewGuid();
        var fixture = new TodoCommandFixture(userId);

        var missingId = Guid.NewGuid();
        fixture.TodoRepository
            .Setup(x => x.GetByIdWithIncludesAsync(missingId, It.IsAny<CancellationToken>()))
            .ReturnsAsync((TodoItem?)null);
        await Assert.ThrowsAsync<EntityNotFoundException>(() =>
            fixture.CreateDuplicateHandler().Handle(new DuplicateTodoCommand(missingId), CancellationToken.None));

        var parent = TodoItem.Create(userId, "Parent");
        var subtask = TodoItem.CreateSubtask(parent, userId, "A step", null);
        fixture.TodoRepository
            .Setup(x => x.GetByIdWithIncludesAsync(subtask.Id, It.IsAny<CancellationToken>()))
            .ReturnsAsync(subtask);
        await Assert.ThrowsAsync<EntityNotFoundException>(() =>
            fixture.CreateDuplicateHandler().Handle(new DuplicateTodoCommand(subtask.Id), CancellationToken.None));
    }

    [Fact]
    [Trait("TestType", "Functional")]
    public async Task DuplicateTodo_ByParticipant_OnPublicFriendTask_CopiesUnderDuplicator()
    {
        // A participant (a friend who can see a public task) may fork it into their own list. The copy
        // is created under the duplicator's account — this is the non-owner's alternative to reopening
        // a completed shared task, which is author-only.
        var ownerId = Guid.NewGuid();
        var participantId = Guid.NewGuid();
        var fixture = new TodoCommandFixture(participantId);

        var source = TodoItem.Create(ownerId, "Plan the offsite", "Book the venue", isPublic: true);

        fixture.TodoRepository
            .Setup(x => x.GetByIdWithIncludesAsync(source.Id, It.IsAny<CancellationToken>()))
            .ReturnsAsync(source);
        fixture.FriendshipService
            .Setup(x => x.AreFriendsAsync(participantId, ownerId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(true);

        TodoItem? copy = null;
        fixture.TodoRepository
            .Setup(x => x.AddAsync(It.IsAny<TodoItem>(), It.IsAny<CancellationToken>()))
            .Callback<TodoItem, CancellationToken>((t, _) => copy = t)
            .ReturnsAsync((TodoItem t, CancellationToken _) => t);

        var result = await fixture.CreateDuplicateHandler().Handle(
            new DuplicateTodoCommand(source.Id), CancellationToken.None);

        Assert.True(result.IsSuccess);
        Assert.NotNull(copy);
        Assert.Equal(participantId, copy!.UserId);   // belongs to the duplicator, not the author
        Assert.Equal("Plan the offsite", copy.Title);
        Assert.False(copy.IsCompleted);
    }

    [Fact]
    [Trait("TestType", "Security")]
    public async Task DuplicateTodo_ByNonFriendOnPublicTask_ThrowsForbidden()
    {
        // Visibility is not enough: a non-friend who can technically reach a public task still cannot
        // duplicate it — access mirrors the view rule (public/shared AND friends).
        var ownerId = Guid.NewGuid();
        var strangerId = Guid.NewGuid();
        var fixture = new TodoCommandFixture(strangerId);
        var source = TodoItem.Create(ownerId, "Public task", isPublic: true);

        fixture.TodoRepository
            .Setup(x => x.GetByIdWithIncludesAsync(source.Id, It.IsAny<CancellationToken>()))
            .ReturnsAsync(source);
        fixture.FriendshipService
            .Setup(x => x.AreFriendsAsync(strangerId, ownerId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(false);

        await Assert.ThrowsAsync<ForbiddenException>(() =>
            fixture.CreateDuplicateHandler().Handle(new DuplicateTodoCommand(source.Id), CancellationToken.None));

        fixture.TodoRepository.Verify(x => x.AddAsync(It.IsAny<TodoItem>(), It.IsAny<CancellationToken>()), Times.Never);
    }

    [Fact]
    [Trait("TestType", "Security")]
    [Trait("TestType", "Regression")]
    public async Task DeleteTodo_ShouldRejectMissingAndForeignTodoBeforePersisting()
    {
        var userId = Guid.NewGuid();
        var todoId = Guid.NewGuid();
        var fixture = new TodoCommandFixture(userId);
        fixture.TodoRepository
            .Setup(x => x.GetByIdWithIncludesTrackedAsync(todoId, It.IsAny<CancellationToken>()))
            .ReturnsAsync((TodoItem?)null);

        await Assert.ThrowsAsync<EntityNotFoundException>(() =>
            fixture.CreateDeleteHandler().Handle(new DeleteTodoCommand(todoId), CancellationToken.None));

        var foreign = TodoItem.Create(Guid.NewGuid(), "Foreign task");
        fixture.TodoRepository
            .Setup(x => x.GetByIdWithIncludesTrackedAsync(foreign.Id, It.IsAny<CancellationToken>()))
            .ReturnsAsync(foreign);

        await Assert.ThrowsAsync<ForbiddenException>(() =>
            fixture.CreateDeleteHandler().Handle(new DeleteTodoCommand(foreign.Id), CancellationToken.None));

        Assert.False(foreign.IsDeleted);
        fixture.TodoRepository.Verify(x => x.Update(It.IsAny<TodoItem>()), Times.Never);
        fixture.UnitOfWork.Verify(x => x.SaveChangesAsync(It.IsAny<CancellationToken>()), Times.Never);
    }

    [Fact]
    [Trait("TestType", "Functional")]
    public async Task UpdateTodo_ShouldAllowOwnerToEditAllMutableFieldsAndShareWithFriends()
    {
        var userId = Guid.NewGuid();
        var friendId = Guid.NewGuid();
        var categoryId = Guid.NewGuid();
        var todo = TodoItem.Create(userId, "Old title");
        var fixture = new TodoCommandFixture(userId);
        fixture.TodoRepository.Setup(x => x.GetByIdWithIncludesTrackedAsync(todo.Id, It.IsAny<CancellationToken>())).ReturnsAsync(todo);
        fixture.FriendshipService
            .Setup(x => x.GetFriendIdsAsync(userId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new[] { friendId });
        fixture.CategoryGrpcClient
            .Setup(x => x.GetCategoryInfoAsync(categoryId, userId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new CategoryInfo(categoryId, userId, "Projects", "#222222", "folder"));

        var result = await fixture.CreateUpdateHandler().Handle(
            new UpdateTodoCommand(
                todo.Id,
                Title: "New title",
                Description: "New description",
                CategoryId: categoryId,
                DueDate: DateTime.UtcNow.AddDays(5),
                ExpectedDate: DateTime.UtcNow.AddDays(4),
                Priority: TodoPriority.Urgent,
                SharedWithUserIds: new[] { friendId, Guid.Empty, userId },
                Status: "done"),
            CancellationToken.None);

        Assert.True(result.IsSuccess);
        Assert.Equal("New title", todo.Title);
        Assert.Equal("New description", todo.Description);
        Assert.Equal(categoryId, todo.CategoryId);
        Assert.Equal(TodoStatus.Done, todo.Status);
        Assert.False(todo.IsPublic);
        Assert.Single(todo.SharedWith);
        Assert.Equal("Projects", result.Value!.CategoryName);
        fixture.TodoRepository.Verify(x => x.Update(todo), Times.Once);
        fixture.UnitOfWork.Verify(x => x.SaveChangesAsync(It.IsAny<CancellationToken>()), Times.Once);
    }

    [Fact]
    [Trait("TestType", "Functional")]
    [Trait("TestType", "Regression")]
    public async Task UpdateTodo_ShouldFreezePublicAndClearUnspecifiedDirectShares()
    {
        var userId = Guid.NewGuid();
        var friendId = Guid.NewGuid();
        var todo = TodoItem.Create(userId, "Task", sharedWithUserIds: new[] { friendId });
        var fixture = new TodoCommandFixture(userId);
        fixture.TodoRepository.Setup(x => x.GetByIdWithIncludesTrackedAsync(todo.Id, It.IsAny<CancellationToken>())).ReturnsAsync(todo);
        fixture.FriendshipService
            .Setup(x => x.GetFriendIdsAsync(userId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new[] { friendId });

        var result = await fixture.CreateUpdateHandler().Handle(
            new UpdateTodoCommand(todo.Id, IsPublic: true, SharedWithUserIds: new[] { friendId }),
            CancellationToken.None);

        Assert.True(result.IsSuccess);
        Assert.True(todo.IsPublic);
        Assert.Single(todo.SharedWith);

        var privateAgain = await fixture.CreateUpdateHandler().Handle(
            new UpdateTodoCommand(todo.Id, IsPublic: false),
            CancellationToken.None);

        Assert.True(privateAgain.IsSuccess);
        Assert.False(todo.IsPublic);
        Assert.Empty(todo.SharedWith);
    }

    [Fact]
    [Trait("TestType", "Functional")]
    [Trait("TestType", "Regression")]
    public async Task UpdateTodo_WithPriorityOnly_ShouldLeaveEveryOtherFieldAsItWas()
    {
        // The frontend's number keys send `{ priority }` and nothing else (use-priority-writer.ts):
        // an omitted field is "unchanged", never "cleared". If this stops holding, a one-key
        // priority change wipes the description, the dates and the audience.
        var userId = Guid.NewGuid();
        var friendId = Guid.NewGuid();
        var categoryId = Guid.NewGuid();
        var due = DateTime.UtcNow.Date.AddDays(7);
        var todo = TodoItem.Create(
            userId,
            "Adaptive design",
            description: "Three breakpoints and a print sheet",
            categoryId: categoryId,
            dueDate: due,
            priority: TodoPriority.Medium,
            sharedWithUserIds: new[] { friendId },
            requiredWorkers: 2,
            dueDateStart: due.AddDays(-2));
        var fixture = new TodoCommandFixture(userId);
        fixture.TodoRepository.Setup(x => x.GetByIdWithIncludesTrackedAsync(todo.Id, It.IsAny<CancellationToken>())).ReturnsAsync(todo);
        fixture.FriendshipService
            .Setup(x => x.GetFriendIdsAsync(userId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new[] { friendId });

        var result = await fixture.CreateUpdateHandler().Handle(
            new UpdateTodoCommand(todo.Id, Priority: TodoPriority.High),
            CancellationToken.None);

        Assert.True(result.IsSuccess);
        Assert.Equal(TodoPriority.High, todo.Priority);
        Assert.Equal("Adaptive design", todo.Title);
        Assert.Equal("Three breakpoints and a print sheet", todo.Description);
        Assert.Equal(categoryId, todo.CategoryId);
        Assert.Equal(due, todo.DueDate);
        Assert.Equal(due.AddDays(-2), todo.DueDateStart);
        Assert.False(todo.IsPublic);
        Assert.Equal(friendId, Assert.Single(todo.SharedWith).SharedWithUserId);
        Assert.Equal(2, todo.RequiredWorkers);
        Assert.Equal(TodoStatus.Todo, todo.Status);
    }

    [Theory]
    [Trait("TestType", "Functional")]
    [Trait("TestType", "Regression")]
    [InlineData("title")]
    [InlineData("description")]
    [InlineData("category")]
    [InlineData("date")]
    [InlineData("priority")]
    [InlineData("audience")]
    public async Task UpdateTodo_PartialOwnerEdit_PreservesCompletionAndOnlySignalsUpdate(string field)
    {
        // Another action completed the task before this deferred editor write reached the server.
        var owner = Guid.NewGuid();
        var friend = Guid.NewGuid();
        var category = Guid.NewGuid();
        var snapshot = DateTime.UtcNow.Date.AddDays(-2);
        var due = snapshot.AddDays(7);
        var todo = TodoItem.Create(owner, "Original", "Note", category, dueDate: due,
            dueDateStart: due.AddDays(-1), isPublic: true, sharedWithUserIds: [friend], allFriendsSnapshotAt: snapshot);
        todo.AddWorker(friend);
        var actual = snapshot.AddDays(1);
        todo.UpdateActualDate(actual, owner);
        var completedAt = todo.CompletedAt;
        var fixture = new TodoCommandFixture(owner);
        fixture.TodoRepository.Setup(x => x.GetByIdWithIncludesTrackedAsync(todo.Id, It.IsAny<CancellationToken>()))
            .ReturnsAsync(todo);
        fixture.FriendshipService.Setup(x => x.GetFriendIdsAsync(owner, It.IsAny<CancellationToken>()))
            .ReturnsAsync([friend, Guid.NewGuid()]);
        var messages = fixture.CaptureOutbox();

        var edit = field switch
        {
            "title" => new UpdateTodoCommand(todo.Id, Title: "Edited"),
            "description" => new UpdateTodoCommand(todo.Id, Description: ""),
            "category" => new UpdateTodoCommand(todo.Id, CategoryId: Guid.Empty),
            "date" => new UpdateTodoCommand(todo.Id, ClearDueDate: true),
            "priority" => new UpdateTodoCommand(todo.Id, Priority: TodoPriority.High),
            // Narrow to a named share, keeping the existing worker.
            "audience" => new UpdateTodoCommand(todo.Id, IsPublic: false, SharedWithUserIds: [friend], RequiredWorkers: 2),
            _ => throw new ArgumentOutOfRangeException(nameof(field))
        };
        var result = await fixture.CreateUpdateHandler().Handle(edit, CancellationToken.None);

        Assert.True(result.IsSuccess);
        var dto = result.Value!;
        Assert.Equal(field == "title" ? "Edited" : "Original", todo.Title);
        Assert.Equal(field == "description" ? "" : "Note", todo.Description);
        Assert.Equal(field == "category" ? (Guid?)null : category, todo.CategoryId);
        Assert.Equal(field == "date" ? (DateTime?)null : due, todo.DueDate);
        Assert.Equal(field == "date" ? (DateTime?)null : due.AddDays(-1), todo.DueDateStart);
        Assert.Equal(field == "priority" ? TodoPriority.High : TodoPriority.Medium, todo.Priority);
        Assert.Equal(field != "audience", todo.IsPublic);
        Assert.Equal(field == "audience" ? (DateTime?)null : snapshot, todo.AllFriendsSnapshotAt);
        Assert.Equal(field == "audience" ? 2 : (int?)null, dto.RequiredWorkers);
        Assert.Equal(friend, Assert.Single(todo.SharedWith).SharedWithUserId);
        Assert.Equal(friend, Assert.Single(dto.SharedWithUserIds));
        Assert.Equal(friend, Assert.Single(dto.WorkerUserIds));
        Assert.Equal(TodoStatus.Done, todo.Status);
        Assert.True(dto.IsCompleted && dto.OwnerCompleted);
        Assert.Equal("Done", dto.Status);
        Assert.NotNull(completedAt);
        Assert.Equal(completedAt, dto.CompletedAt);
        Assert.Equal(actual, dto.ActualDate);
        fixture.ViewerPreferences.Verify(x => x.StageClearCompletedByViewerForTodoAsync(
            It.IsAny<Guid>(), It.IsAny<CancellationToken>()), Times.Never);
        fixture.UnitOfWork.Verify(x => x.SaveChangesAsync(It.IsAny<CancellationToken>()), Times.Once);
        var message = Assert.Single(messages);
        Assert.Contains(nameof(RealtimeSyncIntegrationEvent), message.Type);
        var signal = System.Text.Json.JsonSerializer.Deserialize<RealtimeSyncIntegrationEvent>(message.Content)!;
        Assert.Equal(RealtimeSyncAction.TaskUpdated, signal.Action);
        Assert.Equal(todo.Id, signal.EntityId);
        Assert.Equal(new[] { owner, friend }.Order(), signal.AudienceUserIds.Order());
    }

    [Fact]
    [Trait("TestType", "Security")]
    public async Task UpdateTodo_ShouldAllowSharedViewerStatusOnly_AndHideOwnerCategory()
    {
        var ownerId = Guid.NewGuid();
        var viewerId = Guid.NewGuid();
        var todo = TodoItem.Create(ownerId, "Shared", categoryId: Guid.NewGuid(), isPublic: true, sharedWithUserIds: new[] { viewerId });
        var fixture = new TodoCommandFixture(viewerId);
        fixture.TodoRepository.Setup(x => x.GetByIdWithIncludesTrackedAsync(todo.Id, It.IsAny<CancellationToken>())).ReturnsAsync(todo);
        fixture.FriendshipService.Setup(x => x.AreFriendsAsync(viewerId, ownerId, It.IsAny<CancellationToken>())).ReturnsAsync(true);

        var result = await fixture.CreateUpdateHandler().Handle(
            new UpdateTodoCommand(todo.Id, Status: "done"),
            CancellationToken.None);

        Assert.True(result.IsSuccess);
        // Viewer completion is recorded per-viewer; the shared entity status is unchanged
        Assert.Equal("Done", result.Value!.Status);
        Assert.Equal(TodoStatus.Todo, todo.Status);
        Assert.Null(result.Value!.CategoryId);
        Assert.Null(result.Value.CategoryName);

        var publicOnlyTodo = TodoItem.Create(ownerId, "Public only", categoryId: Guid.NewGuid(), isPublic: true);
        fixture.TodoRepository.Setup(x => x.GetByIdWithIncludesTrackedAsync(publicOnlyTodo.Id, It.IsAny<CancellationToken>())).ReturnsAsync(publicOnlyTodo);

        var publicOnlyResult = await fixture.CreateUpdateHandler().Handle(
            new UpdateTodoCommand(publicOnlyTodo.Id, Status: "done"),
            CancellationToken.None);

        Assert.True(publicOnlyResult.IsSuccess);
        Assert.Equal("Done", publicOnlyResult.Value!.Status);
        Assert.Equal(TodoStatus.Todo, publicOnlyTodo.Status);
        Assert.Null(publicOnlyResult.Value!.CategoryId);

        await Assert.ThrowsAsync<ForbiddenException>(() =>
            fixture.CreateUpdateHandler().Handle(
                new UpdateTodoCommand(todo.Id, Title: "Viewer edit"),
                CancellationToken.None));
    }

    [Fact]
    [Trait("TestType", "Functional")]
    [Trait("TestType", "Regression")]
    public async Task UpdateTodo_Viewer_ShouldRemoveWorkerStatusOnCompletion()
    {
        var ownerId = Guid.NewGuid();
        var viewerId = Guid.NewGuid();
        var todo = TodoItem.Create(ownerId, "Shared task", isPublic: true, sharedWithUserIds: new[] { viewerId });
        todo.AddWorker(viewerId);

        var fixture = new TodoCommandFixture(viewerId);
        fixture.TodoRepository.Setup(x => x.GetByIdWithIncludesTrackedAsync(todo.Id, It.IsAny<CancellationToken>())).ReturnsAsync(todo);
        fixture.FriendshipService.Setup(x => x.AreFriendsAsync(viewerId, ownerId, It.IsAny<CancellationToken>())).ReturnsAsync(true);

        Assert.Single(todo.Workers);

        var result = await fixture.CreateUpdateHandler().Handle(
            new UpdateTodoCommand(todo.Id, Status: "done"),
            CancellationToken.None);

        Assert.True(result.IsSuccess);
        Assert.Equal("Done", result.Value!.Status);
        Assert.Empty(todo.Workers);
    }

    [Fact]
    [Trait("TestType", "Security")]
    [Trait("TestType", "Regression")]
    public async Task UpdateTodo_ShouldRejectForeignTodoAndSharingWithNonFriends()
    {
        var ownerId = Guid.NewGuid();
        var viewerId = Guid.NewGuid();
        var todo = TodoItem.Create(ownerId, "Private");
        var viewerFixture = new TodoCommandFixture(viewerId);
        viewerFixture.TodoRepository
            .Setup(x => x.GetByIdWithIncludesTrackedAsync(todo.Id, It.IsAny<CancellationToken>()))
            .ReturnsAsync(todo);

        await Assert.ThrowsAsync<ForbiddenException>(() =>
            viewerFixture.CreateUpdateHandler().Handle(
                new UpdateTodoCommand(todo.Id, Status: "done"),
                CancellationToken.None));

        var friendId = Guid.NewGuid();
        var strangerId = Guid.NewGuid();
        var ownerFixture = new TodoCommandFixture(ownerId);
        ownerFixture.TodoRepository
            .Setup(x => x.GetByIdWithIncludesTrackedAsync(todo.Id, It.IsAny<CancellationToken>()))
            .ReturnsAsync(todo);
        ownerFixture.FriendshipService
            .Setup(x => x.GetFriendIdsAsync(ownerId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new[] { friendId });

        await Assert.ThrowsAsync<ForbiddenException>(() =>
            ownerFixture.CreateUpdateHandler().Handle(
                new UpdateTodoCommand(todo.Id, SharedWithUserIds: new[] { friendId, strangerId }),
                CancellationToken.None));

        ownerFixture.TodoRepository.Verify(x => x.Update(It.IsAny<TodoItem>()), Times.Never);
        ownerFixture.UnitOfWork.Verify(x => x.SaveChangesAsync(It.IsAny<CancellationToken>()), Times.Never);
    }

    [Fact]
    [Trait("TestType", "Functional")]
    [Trait("TestType", "Regression")]
    public async Task UpdateTodo_ShouldApplyActualDateAndStatusTransitions()
    {
        var userId = Guid.NewGuid();
        var todoWithActualDate = TodoItem.Create(userId, "Actual date task");
        var workflowTodo = TodoItem.Create(userId, "Workflow task");
        var actualDate = DateTime.UtcNow;
        var fixture = new TodoCommandFixture(userId);
        fixture.TodoRepository
            .Setup(x => x.GetByIdWithIncludesTrackedAsync(todoWithActualDate.Id, It.IsAny<CancellationToken>()))
            .ReturnsAsync(todoWithActualDate);
        fixture.TodoRepository
            .Setup(x => x.GetByIdWithIncludesTrackedAsync(workflowTodo.Id, It.IsAny<CancellationToken>()))
            .ReturnsAsync(workflowTodo);

        var withActualDate = await fixture.CreateUpdateHandler().Handle(
            new UpdateTodoCommand(todoWithActualDate.Id, ActualDate: actualDate),
            CancellationToken.None);

        Assert.True(withActualDate.IsSuccess);
        Assert.Equal(actualDate, todoWithActualDate.ActualDate);
        Assert.Equal(TodoStatus.Done, todoWithActualDate.Status);

        var inProgress = await fixture.CreateUpdateHandler().Handle(
            new UpdateTodoCommand(workflowTodo.Id, Status: "in progress"),
            CancellationToken.None);

        Assert.True(inProgress.IsSuccess);
        Assert.Equal(TodoStatus.InProgress, workflowTodo.Status);

        var backToTodo = await fixture.CreateUpdateHandler().Handle(
            new UpdateTodoCommand(workflowTodo.Id, Status: "todo"),
            CancellationToken.None);

        Assert.True(backToTodo.IsSuccess);
        Assert.Equal(TodoStatus.Todo, workflowTodo.Status);
        fixture.TodoRepository.Verify(x => x.Update(It.IsAny<TodoItem>()), Times.Exactly(3));
        fixture.UnitOfWork.Verify(x => x.SaveChangesAsync(It.IsAny<CancellationToken>()), Times.Exactly(3));
    }

    [Fact]
    [Trait("TestType", "Resilience")]
    public async Task UpdateTodo_ShouldStillSucceed_WhenPostSaveCategoryEnrichmentFails()
    {
        var userId = Guid.NewGuid();
        var categoryId = Guid.NewGuid();
        var todo = TodoItem.Create(userId, "Task", categoryId: categoryId);
        var fixture = new TodoCommandFixture(userId);
        fixture.TodoRepository.Setup(x => x.GetByIdWithIncludesTrackedAsync(todo.Id, It.IsAny<CancellationToken>())).ReturnsAsync(todo);
        fixture.CategoryGrpcClient
            .Setup(x => x.GetCategoryInfoAsync(categoryId, userId, It.IsAny<CancellationToken>()))
            .ThrowsAsync(new InvalidOperationException("category api down"));

        var result = await fixture.CreateUpdateHandler().Handle(
            new UpdateTodoCommand(todo.Id, Description: "updated"),
            CancellationToken.None);

        Assert.True(result.IsSuccess);
        Assert.Equal("updated", todo.Description);
        Assert.Equal(categoryId, result.Value!.CategoryId);
        Assert.Null(result.Value.CategoryName);
    }

    [Fact]
    [Trait("TestType", "Functional")]
    public async Task SetTodoHidden_ShouldUseGlobalHiddenForPrivateTasks_AndViewerPreferenceForSharedTasks()
    {
        var userId = Guid.NewGuid();
        var categoryId = Guid.NewGuid();
        var privateTodo = TodoItem.Create(userId, "Private", categoryId: categoryId);
        var fixture = new TodoCommandFixture(userId);
        fixture.TodoRepository.Setup(x => x.GetByIdWithIncludesTrackedAsync(privateTodo.Id, It.IsAny<CancellationToken>())).ReturnsAsync(privateTodo);
        fixture.CategoryGrpcClient
            .Setup(x => x.GetCategoryInfoAsync(categoryId, userId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new CategoryInfo(categoryId, userId, "Personal", "#333333", "home"));

        var privateResult = await fixture.CreateSetHiddenHandler().Handle(
            new SetTodoHiddenCommand(privateTodo.Id, true),
            CancellationToken.None);

        Assert.True(privateResult.IsSuccess);
        Assert.True(privateTodo.Hidden);
        Assert.Equal("Personal", privateResult.Value!.CategoryName);
        fixture.TodoRepository.Verify(x => x.Update(privateTodo), Times.Once);

        var friendId = Guid.NewGuid();
        var sharedTodo = TodoItem.Create(userId, "Shared", isPublic: true, sharedWithUserIds: new[] { friendId });
        sharedTodo.SetHidden(true, userId);
        UserTodoViewPreference? upserted = null;
        fixture.TodoRepository.Setup(x => x.GetByIdWithIncludesTrackedAsync(sharedTodo.Id, It.IsAny<CancellationToken>())).ReturnsAsync(sharedTodo);
        fixture.ViewerPreferences
            .Setup(x => x.UpsertAsync(It.IsAny<UserTodoViewPreference>(), It.IsAny<CancellationToken>()))
            .Callback<UserTodoViewPreference, CancellationToken>((preference, _) => upserted = preference)
            .Returns(Task.CompletedTask);

        var sharedResult = await fixture.CreateSetHiddenHandler().Handle(
            new SetTodoHiddenCommand(sharedTodo.Id, false),
            CancellationToken.None);

        Assert.True(sharedResult.IsSuccess);
        Assert.NotNull(upserted);
        Assert.False(upserted!.HiddenByViewer);
        Assert.False(sharedTodo.Hidden);
        fixture.UnitOfWork.Verify(x => x.SaveChangesAsync(It.IsAny<CancellationToken>()), Times.Exactly(2));
    }

    [Fact]
    [Trait("TestType", "Resilience")]
    [Trait("TestType", "Regression")]
    public async Task SetTodoHidden_ShouldStillSucceed_WhenCategoryLookupFails()
    {
        var userId = Guid.NewGuid();
        var categoryId = Guid.NewGuid();
        var todo = TodoItem.Create(userId, "Categorized", categoryId: categoryId);
        var fixture = new TodoCommandFixture(userId);
        fixture.TodoRepository
            .Setup(x => x.GetByIdWithIncludesTrackedAsync(todo.Id, It.IsAny<CancellationToken>()))
            .ReturnsAsync(todo);
        fixture.CategoryGrpcClient
            .Setup(x => x.GetCategoryInfoAsync(categoryId, userId, It.IsAny<CancellationToken>()))
            .ThrowsAsync(new InvalidOperationException("category down"));

        var result = await fixture.CreateSetHiddenHandler().Handle(
            new SetTodoHiddenCommand(todo.Id, true),
            CancellationToken.None);

        Assert.True(result.IsSuccess);
        Assert.True(result.Value!.Hidden);
        Assert.Equal(categoryId, result.Value.CategoryId);
        Assert.Null(result.Value.CategoryName);
    }

    [Fact]
    [Trait("TestType", "Security")]
    public async Task SetTodoHidden_ShouldRejectForeignTodo()
    {
        var userId = Guid.NewGuid();
        var ownerId = Guid.NewGuid();
        var todo = TodoItem.Create(ownerId, "Foreign");
        var fixture = new TodoCommandFixture(userId);
        fixture.TodoRepository.Setup(x => x.GetByIdWithIncludesTrackedAsync(todo.Id, It.IsAny<CancellationToken>())).ReturnsAsync(todo);

        await Assert.ThrowsAsync<ForbiddenException>(() =>
            fixture.CreateSetHiddenHandler().Handle(new SetTodoHiddenCommand(todo.Id, true), CancellationToken.None));

        fixture.ViewerPreferences.Verify(x => x.UpsertAsync(It.IsAny<UserTodoViewPreference>(), It.IsAny<CancellationToken>()), Times.Never);
        fixture.UnitOfWork.Verify(x => x.SaveChangesAsync(It.IsAny<CancellationToken>()), Times.Never);
    }

    [Fact]
    [Trait("TestType", "Functional")]
    [Trait("TestType", "Acceptance")]
    public async Task SetViewerPreference_ShouldPersistSharedViewerHiddenAndCategoryPreferences()
    {
        var ownerId = Guid.NewGuid();
        var viewerId = Guid.NewGuid();
        var categoryId = Guid.NewGuid();
        var todo = TodoItem.Create(ownerId, "Public friend task", isPublic: true);
        var fixture = new TodoCommandFixture(viewerId);
        UserTodoViewPreference? upserted = null;
        fixture.TodoRepository.Setup(x => x.GetByIdWithIncludesAsync(todo.Id, It.IsAny<CancellationToken>())).ReturnsAsync(todo);
        fixture.FriendshipService.Setup(x => x.AreFriendsAsync(viewerId, ownerId, It.IsAny<CancellationToken>())).ReturnsAsync(true);
        fixture.CategoryGrpcClient
            .Setup(x => x.GetCategoryInfoAsync(categoryId, viewerId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new CategoryInfo(categoryId, viewerId, "Viewer list", "#444444", "eye"));
        fixture.ViewerPreferences
            .Setup(x => x.UpsertAsync(It.IsAny<UserTodoViewPreference>(), It.IsAny<CancellationToken>()))
            .Callback<UserTodoViewPreference, CancellationToken>((preference, _) => upserted = preference)
            .Returns(Task.CompletedTask);

        var result = await fixture.CreateSetViewerPreferenceHandler().Handle(
            new SetViewerPreferenceCommand(todo.Id, HiddenByViewer: true, ViewerCategoryId: categoryId, UpdateViewerCategory: true),
            CancellationToken.None);

        Assert.True(result.IsSuccess);
        Assert.True(result.Value!.HiddenByViewer);
        Assert.Equal(categoryId, result.Value.ViewerCategoryId);
        Assert.NotNull(upserted);
        Assert.Equal(viewerId, upserted!.ViewerId);
        Assert.Equal(categoryId, upserted.ViewerCategoryId);
        fixture.UnitOfWork.Verify(x => x.SaveChangesAsync(It.IsAny<CancellationToken>()), Times.Once);
    }

    [Fact]
    [Trait("TestType", "Security")]
    public async Task SetViewerPreference_ShouldRejectOwnerInvalidRequestNonFriendAndForeignViewerCategory()
    {
        var ownerId = Guid.NewGuid();
        var viewerId = Guid.NewGuid();
        var todo = TodoItem.Create(ownerId, "Shared", isPublic: true, sharedWithUserIds: new[] { viewerId });

        var ownerFixture = new TodoCommandFixture(ownerId);
        ownerFixture.TodoRepository.Setup(x => x.GetByIdWithIncludesAsync(todo.Id, It.IsAny<CancellationToken>())).ReturnsAsync(todo);
        var ownerResult = await ownerFixture.CreateSetViewerPreferenceHandler().Handle(
            new SetViewerPreferenceCommand(todo.Id, HiddenByViewer: true),
            CancellationToken.None);
        Assert.Equal("OWNER_MUST_USE_HIDDEN_ENDPOINT", ownerResult.Error!.Code);

        var viewerFixture = new TodoCommandFixture(viewerId);
        viewerFixture.TodoRepository.Setup(x => x.GetByIdWithIncludesAsync(todo.Id, It.IsAny<CancellationToken>())).ReturnsAsync(todo);
        viewerFixture.FriendshipService.Setup(x => x.AreFriendsAsync(viewerId, ownerId, It.IsAny<CancellationToken>())).ReturnsAsync(true);
        var invalidRequest = await viewerFixture.CreateSetViewerPreferenceHandler().Handle(
            new SetViewerPreferenceCommand(todo.Id),
            CancellationToken.None);
        Assert.Equal("INVALID_VIEWER_PREFERENCE_REQUEST", invalidRequest.Error!.Code);

        viewerFixture.FriendshipService.Setup(x => x.AreFriendsAsync(viewerId, ownerId, It.IsAny<CancellationToken>())).ReturnsAsync(false);
        await Assert.ThrowsAsync<ForbiddenException>(() =>
            viewerFixture.CreateSetViewerPreferenceHandler().Handle(
                new SetViewerPreferenceCommand(todo.Id, HiddenByViewer: true),
                CancellationToken.None));

        viewerFixture.FriendshipService.Setup(x => x.AreFriendsAsync(viewerId, ownerId, It.IsAny<CancellationToken>())).ReturnsAsync(true);
        var foreignCategoryId = Guid.NewGuid();
        viewerFixture.CategoryGrpcClient
            .Setup(x => x.GetCategoryInfoAsync(foreignCategoryId, viewerId, It.IsAny<CancellationToken>()))
            .ReturnsAsync((CategoryInfo?)null);
        await Assert.ThrowsAsync<ForbiddenException>(() =>
            viewerFixture.CreateSetViewerPreferenceHandler().Handle(
                new SetViewerPreferenceCommand(todo.Id, ViewerCategoryId: foreignCategoryId, UpdateViewerCategory: true),
                CancellationToken.None));
    }

    [Fact]
    [Trait("TestType", "Regression")]
    public async Task SetViewerPreference_CompletingEndsTheViewersWorkOnTheTask()
    {
        // The UI completes a friend's task through this path. It used to leave the viewer's worker row,
        // so the owner kept seeing them "in work" for good — the status path always removed it.
        var ownerId = Guid.NewGuid();
        var viewerId = Guid.NewGuid();
        var otherWorker = Guid.NewGuid();
        var todo = TodoItem.Create(ownerId, "Shared task", sharedWithUserIds: new[] { viewerId, otherWorker });
        todo.AddWorker(viewerId);
        todo.AddWorker(otherWorker);
        var fixture = new TodoCommandFixture(viewerId);
        UserTodoViewPreference? upserted = null;

        fixture.TodoRepository
            .Setup(x => x.GetByIdWithIncludesTrackedAsync(todo.Id, It.IsAny<CancellationToken>()))
            .ReturnsAsync(todo);
        fixture.FriendshipService
            .Setup(x => x.AreFriendsAsync(viewerId, ownerId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(true);
        fixture.ViewerPreferences
            .Setup(x => x.UpsertAsync(It.IsAny<UserTodoViewPreference>(), It.IsAny<CancellationToken>()))
            .Callback<UserTodoViewPreference, CancellationToken>((preference, _) => upserted = preference)
            .Returns(Task.CompletedTask);

        var result = await fixture.CreateSetViewerPreferenceHandler().Handle(
            new SetViewerPreferenceCommand(todo.Id, CompletedByViewer: true),
            CancellationToken.None);

        Assert.True(result.IsSuccess);
        Assert.True(result.Value!.CompletedByViewer);
        Assert.NotNull(upserted?.CompletedByViewerAt);
        Assert.DoesNotContain(todo.Workers, w => w.UserId == viewerId);
        Assert.Contains(todo.Workers, w => w.UserId == otherWorker);
        // Loaded tracked so the worker removal saves with the completion, in one unit.
        fixture.TodoRepository.Verify(x => x.GetByIdWithIncludesAsync(It.IsAny<Guid>(), It.IsAny<CancellationToken>()), Times.Never);
        fixture.UnitOfWork.Verify(x => x.SaveChangesAsync(It.IsAny<CancellationToken>()), Times.Once);
    }

    [Fact]
    [Trait("TestType", "Security")]
    public async Task SetViewerPreference_ViewerMayReopenOwnCompletion_UnlessAuthorCompletedGlobally()
    {
        // A viewer may freely return THEIR OWN completion to active — UNLESS the author has completed
        // the whole task globally (Status == Done), in which case it is closed for everyone and the
        // viewer must duplicate instead (AUTHOR_ALREADY_COMPLETED).
        var ownerId = Guid.NewGuid();
        var viewerId = Guid.NewGuid();
        var todo = TodoItem.Create(ownerId, "Public friend task", isPublic: true);
        var fixture = new TodoCommandFixture(viewerId);

        fixture.TodoRepository
            .Setup(x => x.GetByIdWithIncludesAsync(todo.Id, It.IsAny<CancellationToken>()))
            .ReturnsAsync(todo);
        fixture.FriendshipService
            .Setup(x => x.AreFriendsAsync(viewerId, ownerId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(true);
        fixture.ViewerPreferences
            .Setup(x => x.UpsertAsync(It.IsAny<UserTodoViewPreference>(), It.IsAny<CancellationToken>()))
            .Returns(Task.CompletedTask);

        // Viewer already completed for themselves; the author has NOT closed the task globally.
        fixture.ViewerPreferences
            .Setup(x => x.GetAsync(viewerId, todo.Id, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new UserTodoViewPreference
            {
                ViewerId = viewerId,
                TodoItemId = todo.Id,
                CompletedByViewer = true,
            });

        // Reopen is now allowed — the task becomes active again for this viewer.
        var reopen = await fixture.CreateSetViewerPreferenceHandler().Handle(
            new SetViewerPreferenceCommand(todo.Id, CompletedByViewer: false),
            CancellationToken.None);

        Assert.True(reopen.IsSuccess);
        Assert.False(reopen.Value!.CompletedByViewer);
        Assert.False(reopen.Value.OwnerCompleted);
        fixture.ViewerPreferences.Verify(
            x => x.UpsertAsync(It.IsAny<UserTodoViewPreference>(), It.IsAny<CancellationToken>()), Times.Once);

        // Now the AUTHOR completes the whole task globally → a viewer reopen is rejected.
        todo.MarkAsDone(ownerId);
        fixture.ViewerPreferences
            .Setup(x => x.GetAsync(viewerId, todo.Id, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new UserTodoViewPreference
            {
                ViewerId = viewerId,
                TodoItemId = todo.Id,
                CompletedByViewer = true,
            });

        var blocked = await fixture.CreateSetViewerPreferenceHandler().Handle(
            new SetViewerPreferenceCommand(todo.Id, CompletedByViewer: false),
            CancellationToken.None);

        Assert.True(blocked.IsFailure);
        Assert.Equal("AUTHOR_ALREADY_COMPLETED", blocked.Error!.Code);
        // No further upsert happened on the blocked path (still Times.Once from the allowed reopen).
        fixture.ViewerPreferences.Verify(
            x => x.UpsertAsync(It.IsAny<UserTodoViewPreference>(), It.IsAny<CancellationToken>()), Times.Once);
    }

    [Fact]
    [Trait("TestType", "Functional")]
    [Trait("TestType", "Regression")]
    public async Task UpdateTodo_OwnerReopenOfAudienceTask_ClearsEveryViewerCompletion()
    {
        // When the author reopens a completed PUBLIC/shared task, every viewer's per-viewer completion
        // is cleared in the same save so the task becomes active for everyone again.
        var ownerId = Guid.NewGuid();
        var todo = TodoItem.Create(ownerId, "Public task", isPublic: true);
        todo.MarkAsDone(ownerId);
        var fixture = new TodoCommandFixture(ownerId);
        fixture.TodoRepository
            .Setup(x => x.GetByIdWithIncludesTrackedAsync(todo.Id, It.IsAny<CancellationToken>()))
            .ReturnsAsync(todo);

        var result = await fixture.CreateUpdateHandler().Handle(
            new UpdateTodoCommand(todo.Id, Status: "todo"),
            CancellationToken.None);

        Assert.True(result.IsSuccess);
        Assert.Equal(TodoStatus.Todo, todo.Status);
        Assert.False(result.Value!.OwnerCompleted);
        fixture.ViewerPreferences.Verify(
            x => x.StageClearCompletedByViewerForTodoAsync(todo.Id, It.IsAny<CancellationToken>()), Times.Once);
    }

    [Fact]
    [Trait("TestType", "Functional")]
    [Trait("TestType", "Regression")]
    public async Task UpdateTodo_OwnerReopenOfPrivateTask_DoesNotClearViewers()
    {
        // A private task has no audience — there is nothing to clear, behaviour is unchanged.
        var ownerId = Guid.NewGuid();
        var todo = TodoItem.Create(ownerId, "Private task");
        todo.MarkAsDone(ownerId);
        var fixture = new TodoCommandFixture(ownerId);
        fixture.TodoRepository
            .Setup(x => x.GetByIdWithIncludesTrackedAsync(todo.Id, It.IsAny<CancellationToken>()))
            .ReturnsAsync(todo);

        var result = await fixture.CreateUpdateHandler().Handle(
            new UpdateTodoCommand(todo.Id, Status: "todo"),
            CancellationToken.None);

        Assert.True(result.IsSuccess);
        fixture.ViewerPreferences.Verify(
            x => x.StageClearCompletedByViewerForTodoAsync(It.IsAny<Guid>(), It.IsAny<CancellationToken>()), Times.Never);
    }

    [Fact]
    [Trait("TestType", "Security")]
    public async Task UpdateTodo_NonOwnerReopenViaPut_BlockedWhenAuthorCompletedGlobally()
    {
        // The PUT /todos/{id} status path must enforce the same guard as SetViewerPreference: a viewer
        // cannot reopen their completion once the author has closed the whole task globally.
        var ownerId = Guid.NewGuid();
        var viewerId = Guid.NewGuid();
        var todo = TodoItem.Create(ownerId, "Public task", isPublic: true);
        todo.MarkAsDone(ownerId); // author completed globally
        var fixture = new TodoCommandFixture(viewerId);
        fixture.TodoRepository
            .Setup(x => x.GetByIdWithIncludesTrackedAsync(todo.Id, It.IsAny<CancellationToken>()))
            .ReturnsAsync(todo);
        fixture.FriendshipService
            .Setup(x => x.AreFriendsAsync(viewerId, ownerId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(true);
        fixture.ViewerPreferences
            .Setup(x => x.GetAsync(viewerId, todo.Id, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new UserTodoViewPreference
            {
                ViewerId = viewerId,
                TodoItemId = todo.Id,
                CompletedByViewer = true,
            });

        var result = await fixture.CreateUpdateHandler().Handle(
            new UpdateTodoCommand(todo.Id, Status: "todo"),
            CancellationToken.None);

        Assert.True(result.IsFailure);
        Assert.Equal("AUTHOR_ALREADY_COMPLETED", result.Error!.Code);
        fixture.ViewerPreferences.Verify(
            x => x.UpsertAsync(It.IsAny<UserTodoViewPreference>(), It.IsAny<CancellationToken>()), Times.Never);
    }

    [Fact]
    [Trait("TestType", "Regression")]
    [Trait("TestType", "Functional")]
    public async Task UpdateTodo_ShouldPersistVisibility_WhenPrivateTaskMadePublicForAllFriends()
    {
        // Regression: private task → IsPublic=true must be reflected in the returned DTO.
        // The handler must load the entity via GetByIdWithIncludesTrackedAsync so that EF Core
        // change-tracking generates the correct UPDATE SQL (AsNoTracking + DbSet.Update() on a
        // detached entity graph can skip collection-change DML under certain conditions).
        var userId = Guid.NewGuid();
        var todo = TodoItem.Create(userId, "Private task");
        Assert.False(todo.IsPublic);
        Assert.Empty(todo.SharedWith);

        var fixture = new TodoCommandFixture(userId);
        fixture.TodoRepository
            .Setup(x => x.GetByIdWithIncludesTrackedAsync(todo.Id, It.IsAny<CancellationToken>()))
            .ReturnsAsync(todo);

        var result = await fixture.CreateUpdateHandler().Handle(
            new UpdateTodoCommand(todo.Id, IsPublic: true, SharedWithUserIds: Array.Empty<Guid>()),
            CancellationToken.None);

        Assert.True(result.IsSuccess);
        Assert.True(todo.IsPublic, "IsPublic must be true after update");
        Assert.True(result.Value!.IsPublic, "DTO must reflect IsPublic=true");
        Assert.Empty(todo.SharedWith);
        fixture.TodoRepository.Verify(x => x.Update(todo), Times.Once);
        fixture.UnitOfWork.Verify(x => x.SaveChangesAsync(It.IsAny<CancellationToken>()), Times.Once);
    }

    [Fact]
    [Trait("TestType", "Regression")]
    [Trait("TestType", "Functional")]
    public async Task UpdateTodo_ShouldPersistVisibility_WhenPrivateTaskSharedWithSpecificFriends()
    {
        // Regression: private task → sharedWithUserIds=[friendId] must result in a new
        // TodoItemShare being added to the entity's collection.  With a tracked entity EF Core
        // will INSERT the new share row; with a detached (AsNoTracking) entity it would silently
        // generate an UPDATE against a non-existent row and discard the share.
        var userId = Guid.NewGuid();
        var friendId = Guid.NewGuid();
        var todo = TodoItem.Create(userId, "Private task");
        Assert.False(todo.IsPublic);
        Assert.Empty(todo.SharedWith);

        var fixture = new TodoCommandFixture(userId);
        fixture.TodoRepository
            .Setup(x => x.GetByIdWithIncludesTrackedAsync(todo.Id, It.IsAny<CancellationToken>()))
            .ReturnsAsync(todo);
        fixture.FriendshipService
            .Setup(x => x.GetFriendIdsAsync(userId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new[] { friendId });

        var result = await fixture.CreateUpdateHandler().Handle(
            new UpdateTodoCommand(todo.Id, IsPublic: false, SharedWithUserIds: new[] { friendId }),
            CancellationToken.None);

        Assert.True(result.IsSuccess);
        Assert.False(todo.IsPublic);
        Assert.Single(todo.SharedWith);
        Assert.Equal(friendId, todo.SharedWith.Single().SharedWithUserId);
        Assert.Single(result.Value!.SharedWithUserIds);
        fixture.TodoRepository.Verify(x => x.Update(todo), Times.Once);
        fixture.UnitOfWork.Verify(x => x.SaveChangesAsync(It.IsAny<CancellationToken>()), Times.Once);
    }

    // ── Subtasks ──────────────────────────────────────────────────────────────

    [Fact]
    [Trait("TestType", "Functional")]
    public async Task CreateSubtask_InheritsParentCategoryVisibilityShares_WithOwnPriorityAndNoDates()
    {
        var userId = Guid.NewGuid();
        var friendId = Guid.NewGuid();
        var categoryId = Guid.NewGuid();
        var parent = TodoItem.Create(
            userId, "Parent", "desc", categoryId,
            DateTime.UtcNow.AddDays(3), null, TodoPriority.Low,
            isPublic: true, sharedWithUserIds: new[] { friendId });
        var fixture = new TodoCommandFixture(userId);
        fixture.TodoRepository
            .Setup(x => x.GetByIdWithIncludesTrackedAsync(parent.Id, It.IsAny<CancellationToken>()))
            .ReturnsAsync(parent);
        TodoItem? added = null;
        fixture.TodoRepository
            .Setup(x => x.AddAsync(It.IsAny<TodoItem>(), It.IsAny<CancellationToken>()))
            .Callback<TodoItem, CancellationToken>((t, _) => added = t)
            .ReturnsAsync((TodoItem t, CancellationToken _) => t);
        fixture.CategoryGrpcClient
            .Setup(x => x.GetCategoryInfoAsync(categoryId, userId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new CategoryInfo(categoryId, userId, "Work", "#fff", "icon"));

        fixture.FriendshipService.Setup(x => x.GetFriendshipsAsync(userId, It.IsAny<CancellationToken>())).ReturnsAsync(new[] { new FriendshipInfo(friendId, null) });

        var result = await fixture.CreateSubtaskHandler().Handle(
            new CreateSubtaskCommand(parent.Id, "  Step 1  ", "note", TodoPriority.Urgent),
            CancellationToken.None);

        Assert.True(result.IsSuccess);
        Assert.NotNull(added);
        Assert.Equal(parent.Id, added!.ParentTodoId);
        Assert.True(added.IsSubtask);
        Assert.Equal("Step 1", added.Title);
        Assert.Equal(categoryId, added.CategoryId);          // inherited
        Assert.True(added.IsPublic);                          // inherited
        Assert.Contains(added.SharedWith, s => s.SharedWithUserId == friendId); // inherited
        Assert.Equal(TodoPriority.Urgent, added.Priority);    // own
        Assert.Null(added.DueDate);                           // never
        Assert.Null(added.ExpectedDate);                      // never
        Assert.Equal("Work", result.Value!.CategoryName);
        fixture.UnitOfWork.Verify(x => x.SaveChangesAsync(It.IsAny<CancellationToken>()), Times.Once);
        // Subtask creation posts no system comment to the timeline, but it does push exactly one
        // live-sync event so the parent's open branch shows the new subtask card instantly.
        fixture.OutboxRepository.Verify(
            x => x.StageAsync(
                It.Is<Planora.BuildingBlocks.Application.Outbox.OutboxMessage>(
                    m => m.Type.Contains(nameof(Planora.BuildingBlocks.Application.Messaging.Events.RealtimeSyncIntegrationEvent))),
                It.IsAny<CancellationToken>()),
            Times.Once);
        // …and notifies the one other participant (the shared friend) that a subtask was added.
        fixture.OutboxRepository.Verify(
            x => x.StageAsync(
                It.Is<Planora.BuildingBlocks.Application.Outbox.OutboxMessage>(
                    m => m.Type.Contains(nameof(NotificationEvent)) && m.Content.Contains("subtask.added")),
                It.IsAny<CancellationToken>()),
            Times.Once);
        fixture.OutboxRepository.Verify(
            x => x.StageAsync(It.IsAny<Planora.BuildingBlocks.Application.Outbox.OutboxMessage>(), It.IsAny<CancellationToken>()),
            Times.Exactly(2));
    }

    [Fact]
    [Trait("TestType", "Security")]
    public async Task CreateSubtask_RejectsForeignParent()
    {
        var userId = Guid.NewGuid();
        var parent = TodoItem.Create(Guid.NewGuid(), "Foreign");
        var fixture = new TodoCommandFixture(userId);
        fixture.TodoRepository
            .Setup(x => x.GetByIdWithIncludesTrackedAsync(parent.Id, It.IsAny<CancellationToken>()))
            .ReturnsAsync(parent);

        await Assert.ThrowsAsync<ForbiddenException>(() =>
            fixture.CreateSubtaskHandler().Handle(new CreateSubtaskCommand(parent.Id, "x"), CancellationToken.None));
        fixture.TodoRepository.Verify(x => x.AddAsync(It.IsAny<TodoItem>(), It.IsAny<CancellationToken>()), Times.Never);
    }

    [Fact]
    [Trait("TestType", "Security")]
    public async Task CreateSubtask_BySharedFriend_Succeeds()
    {
        var ownerId = Guid.NewGuid();
        var friendId = Guid.NewGuid();
        var parent = TodoItem.Create(ownerId, "Shared parent", sharedWithUserIds: new[] { friendId });
        // Caller is the collaborator (friend the task is shared with), not the owner.
        var fixture = new TodoCommandFixture(friendId);
        fixture.TodoRepository
            .Setup(x => x.GetByIdWithIncludesTrackedAsync(parent.Id, It.IsAny<CancellationToken>()))
            .ReturnsAsync(parent);
        fixture.FriendshipService
            .Setup(x => x.AreFriendsAsync(friendId, ownerId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(true);
        TodoItem? added = null;
        fixture.TodoRepository
            .Setup(x => x.AddAsync(It.IsAny<TodoItem>(), It.IsAny<CancellationToken>()))
            .Callback<TodoItem, CancellationToken>((t, _) => added = t)
            .ReturnsAsync((TodoItem t, CancellationToken _) => t);

        var result = await fixture.CreateSubtaskHandler().Handle(
            new CreateSubtaskCommand(parent.Id, "Collaborator step"), CancellationToken.None);

        Assert.True(result.IsSuccess);
        Assert.NotNull(added);
        // The subtask belongs to the parent OWNER (access stays anchored on the owner)...
        Assert.Equal(ownerId, added!.UserId);
        // ...but the collaborator is recorded as its creator, so they may rename/delete it.
        Assert.Equal(friendId, added.CreatedByUserId);
        Assert.Equal(parent.Id, added.ParentTodoId);
    }

    [Fact]
    [Trait("TestType", "Security")]
    public async Task CreateSubtask_ByNonFriendOnSharedParent_ThrowsForbidden()
    {
        var ownerId = Guid.NewGuid();
        var strangerId = Guid.NewGuid();
        var parent = TodoItem.Create(ownerId, "Shared parent", sharedWithUserIds: new[] { strangerId });
        var fixture = new TodoCommandFixture(strangerId);
        fixture.TodoRepository
            .Setup(x => x.GetByIdWithIncludesTrackedAsync(parent.Id, It.IsAny<CancellationToken>()))
            .ReturnsAsync(parent);
        fixture.FriendshipService
            .Setup(x => x.AreFriendsAsync(strangerId, ownerId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(false);

        await Assert.ThrowsAsync<ForbiddenException>(() =>
            fixture.CreateSubtaskHandler().Handle(new CreateSubtaskCommand(parent.Id, "x"), CancellationToken.None));
        fixture.TodoRepository.Verify(x => x.AddAsync(It.IsAny<TodoItem>(), It.IsAny<CancellationToken>()), Times.Never);
    }

    [Fact]
    [Trait("TestType", "Security")]
    public async Task DeleteSubtask_ByCreator_Succeeds()
    {
        // A collaborator created a subtask on someone else's task; they may delete their own subtask.
        var ownerId = Guid.NewGuid();
        var creatorId = Guid.NewGuid();
        var parent = TodoItem.Create(ownerId, "Parent", sharedWithUserIds: new[] { creatorId });
        var subtask = TodoItem.CreateSubtask(parent, creatorId, "My step", null);
        Assert.Equal(ownerId, subtask.UserId);             // owned by the parent owner
        Assert.Equal(creatorId, subtask.CreatedByUserId);  // created by the collaborator
        var fixture = new TodoCommandFixture(creatorId);   // caller is the creator, not the owner
        fixture.TodoRepository
            .Setup(x => x.GetByIdWithIncludesTrackedAsync(subtask.Id, It.IsAny<CancellationToken>()))
            .ReturnsAsync(subtask);

        fixture.FriendshipService.Setup(x => x.AreFriendsAsync(creatorId, ownerId, It.IsAny<CancellationToken>())).ReturnsAsync(true);

        var result = await fixture.CreateDeleteHandler().Handle(
            new DeleteTodoCommand(subtask.Id), CancellationToken.None);

        Assert.True(result.IsSuccess);
        Assert.True(subtask.IsDeleted);
    }

    [Fact]
    [Trait("TestType", "Security")]
    public async Task DeleteSubtask_ByNonCreatorNonOwner_ThrowsForbidden()
    {
        var ownerId = Guid.NewGuid();
        var creatorId = Guid.NewGuid();
        var strangerId = Guid.NewGuid();
        var parent = TodoItem.Create(ownerId, "Parent", sharedWithUserIds: new[] { creatorId, strangerId });
        var subtask = TodoItem.CreateSubtask(parent, creatorId, "My step", null);
        var fixture = new TodoCommandFixture(strangerId);  // neither the owner nor the creator
        fixture.TodoRepository
            .Setup(x => x.GetByIdWithIncludesTrackedAsync(subtask.Id, It.IsAny<CancellationToken>()))
            .ReturnsAsync(subtask);

        await Assert.ThrowsAsync<ForbiddenException>(() =>
            fixture.CreateDeleteHandler().Handle(new DeleteTodoCommand(subtask.Id), CancellationToken.None));
        Assert.False(subtask.IsDeleted);
    }

    [Fact]
    [Trait("TestType", "Functional")]
    public async Task UpdateSubtask_TitleByCreator_Succeeds()
    {
        var ownerId = Guid.NewGuid();
        var creatorId = Guid.NewGuid();
        var parent = TodoItem.Create(ownerId, "Parent", sharedWithUserIds: new[] { creatorId });
        var subtask = TodoItem.CreateSubtask(parent, creatorId, "Old", null);
        var fixture = new TodoCommandFixture(creatorId);
        fixture.TodoRepository
            .Setup(x => x.GetByIdWithIncludesTrackedAsync(subtask.Id, It.IsAny<CancellationToken>()))
            .ReturnsAsync(subtask);

        fixture.FriendshipService.Setup(x => x.AreFriendsAsync(creatorId, ownerId, It.IsAny<CancellationToken>())).ReturnsAsync(true);

        var result = await fixture.CreateUpdateHandler().Handle(
            new UpdateTodoCommand(subtask.Id, Title: "Renamed by creator"), CancellationToken.None);

        Assert.True(result.IsSuccess);
        Assert.Equal("Renamed by creator", subtask.Title);
    }

    [Fact]
    [Trait("TestType", "Functional")]
    public async Task CreateSubtask_RejectsNestingUnderSubtask()
    {
        var userId = Guid.NewGuid();
        var parent = TodoItem.Create(userId, "Parent");
        var subtask = TodoItem.CreateSubtask(parent, userId, "child", null);
        var fixture = new TodoCommandFixture(userId);
        fixture.TodoRepository
            .Setup(x => x.GetByIdWithIncludesTrackedAsync(subtask.Id, It.IsAny<CancellationToken>()))
            .ReturnsAsync(subtask);

        await Assert.ThrowsAsync<ForbiddenException>(() =>
            fixture.CreateSubtaskHandler().Handle(new CreateSubtaskCommand(subtask.Id, "grandchild"), CancellationToken.None));
    }

    [Fact]
    [Trait("TestType", "Functional")]
    public async Task UpdateTodo_OnSubtask_RejectsInheritedFieldChanges_ButAllowsPriority()
    {
        var userId = Guid.NewGuid();
        var parent = TodoItem.Create(userId, "Parent", categoryId: Guid.NewGuid());
        var subtask = TodoItem.CreateSubtask(parent, userId, "child", null, TodoPriority.Low);
        var fixture = new TodoCommandFixture(userId);
        fixture.TodoRepository
            .Setup(x => x.GetByIdWithIncludesTrackedAsync(subtask.Id, It.IsAny<CancellationToken>()))
            .ReturnsAsync(subtask);

        await Assert.ThrowsAsync<ForbiddenException>(() =>
            fixture.CreateUpdateHandler().Handle(
                new UpdateTodoCommand(subtask.Id, CategoryId: Guid.NewGuid()), CancellationToken.None));

        var ok = await fixture.CreateUpdateHandler().Handle(
            new UpdateTodoCommand(subtask.Id, Priority: TodoPriority.Urgent), CancellationToken.None);
        Assert.True(ok.IsSuccess);
        Assert.Equal(TodoPriority.Urgent, subtask.Priority);
    }

    [Theory]
    [Trait("TestType", "Functional")]
    [Trait("TestType", "Regression")]
    [InlineData("private", 2)]
    [InlineData("shared", 2)]
    [InlineData("category", 2)]
    [InlineData("empty", 0)]
    [InlineData("hidden", 0)]
    [InlineData("hiddenByViewer", 0)]
    [InlineData("legacyHiddenShared", 0)]
    [InlineData("shareAgain", 0)]
    [InlineData("unshare", 2)]
    [InlineData("subtask", 0)]
    public async Task UpdateTodo_OpenSubtaskCount_ReflectsVisibleParentWithoutDuplicateReads(
        string scenario, int expected)
    {
        var owner = Guid.NewGuid();
        var parent = TodoItem.Create(owner, "Parent", categoryId: Guid.NewGuid(),
            sharedWithUserIds: scenario is "shared" or "hiddenByViewer" or "legacyHiddenShared" or "unshare"
                ? [Guid.NewGuid()] : null);
        if (scenario is "hidden" or "legacyHiddenShared") parent.SetHidden(true, owner);
        var todo = scenario == "subtask" ? TodoItem.CreateSubtask(parent, owner, "Step", null) : parent;
        var fixture = new TodoCommandFixture(owner);
        var mapper = new MapperConfiguration(cfg => cfg.AddProfile<TodoItemMappingProfile>(),
            Microsoft.Extensions.Logging.Abstractions.NullLoggerFactory.Instance).CreateMapper();
        fixture.Mapper.Setup(x => x.Map<TodoItemDto>(todo)).Returns(() => mapper.Map<TodoItemDto>(todo));
        fixture.TodoRepository.Setup(x => x.GetByIdWithIncludesTrackedAsync(todo.Id, It.IsAny<CancellationToken>()))
            .ReturnsAsync(todo);
        if (scenario is "hiddenByViewer" or "shareAgain" or "unshare")
            fixture.ViewerPreferences.Setup(x => x.GetAsync(owner, parent.Id, It.IsAny<CancellationToken>()))
                .ReturnsAsync(new UserTodoViewPreference { ViewerId = owner, TodoItemId = parent.Id, HiddenByViewer = true });

        var counts = new Dictionary<Guid, int>();
        if (scenario != "empty") counts[parent.Id] = 2;
        fixture.TodoRepository.Setup(x => x.GetOpenSubtaskCountsAsync(
            It.Is<IReadOnlyCollection<Guid>>(ids => ids.Count == 1 && ids.Contains(parent.Id)), It.IsAny<CancellationToken>()))
            .ReturnsAsync(counts);
        if (scenario is "category" or "shareAgain" or "unshare")
        {
            var done = TodoItem.CreateSubtask(parent, owner, "Done", null);
            done.MarkAsDone(owner);
            fixture.TodoRepository.Setup(x => x.GetSubtasksTrackedAsync(parent.Id, It.IsAny<CancellationToken>()))
                .ReturnsAsync([TodoItem.CreateSubtask(parent, owner, "A", null),
                    TodoItem.CreateSubtask(parent, owner, "B", null), done]);
        }

        var edit = scenario switch
        {
            "category" => new UpdateTodoCommand(todo.Id, CategoryId: Guid.Empty),
            "shareAgain" => new UpdateTodoCommand(todo.Id, IsPublic: true, SharedWithUserIds: []),
            "unshare" => new UpdateTodoCommand(todo.Id, IsPublic: false, SharedWithUserIds: []),
            _ => new UpdateTodoCommand(todo.Id, Title: "Edited")
        };
        var result = await fixture.CreateUpdateHandler().Handle(edit, CancellationToken.None);

        Assert.True(result.IsSuccess);
        Assert.Equal(expected, result.Value!.OpenSubtaskCount);
        var masked = scenario is "hiddenByViewer" or "legacyHiddenShared" or "shareAgain";
        Assert.Equal(masked || scenario == "hidden", result.Value.Hidden);
        if (masked)
        {
            Assert.Equal("Hidden task", result.Value.Title);
            Assert.Empty(result.Value.Status);
            Assert.Empty(result.Value.SharedWithUserIds);
            Assert.Equal(parent.CategoryId, result.Value.CategoryId);
        }
        else
            Assert.Equal(todo.Title, result.Value.Title);
        fixture.ViewerPreferences.Verify(x => x.GetAsync(owner, parent.Id, It.IsAny<CancellationToken>()),
            scenario is "shared" or "hiddenByViewer" or "shareAgain" ? Times.Once() : Times.Never());
        fixture.TodoRepository.Verify(x => x.GetOpenSubtaskCountsAsync(
            It.IsAny<IReadOnlyCollection<Guid>>(), It.IsAny<CancellationToken>()),
            scenario is "private" or "shared" or "empty" ? Times.Once() : Times.Never());
    }

    [Theory]
    [Trait("TestType", "Resilience")]
    [Trait("TestType", "Regression")]
    [InlineData(true, false)]
    [InlineData(true, true)]
    [InlineData(false, false)]
    [InlineData(false, true)]
    public async Task UpdateTodo_OwnerCardReadFailure_PropagatesWithoutSavingOrStaging(
        bool failPreference, bool cancel)
    {
        var owner = Guid.NewGuid();
        var todo = TodoItem.Create(owner, "Original", sharedWithUserIds: [Guid.NewGuid()]);
        var fixture = new TodoCommandFixture(owner);
        var messages = fixture.CaptureOutbox();
        using var source = new CancellationTokenSource();
        var token = source.Token;
        var failure = new InvalidOperationException("Card read failed");

        Task<T> FailRead<T>()
        {
            if (!cancel) return Task.FromException<T>(failure);
            source.Cancel();
            return Task.FromCanceled<T>(token);
        }

        fixture.TodoRepository.Setup(x => x.GetByIdWithIncludesTrackedAsync(todo.Id, token)).ReturnsAsync(todo);
        fixture.ViewerPreferences.Setup(x => x.GetAsync(owner, todo.Id, token))
            .Returns(() => failPreference
                ? FailRead<UserTodoViewPreference?>()
                : Task.FromResult<UserTodoViewPreference?>(null));
        fixture.TodoRepository.Setup(x => x.GetOpenSubtaskCountsAsync(
            It.Is<IReadOnlyCollection<Guid>>(ids => ids.Count == 1 && ids.Contains(todo.Id)), token))
            .Returns(() => FailRead<IReadOnlyDictionary<Guid, int>>());

        Task Save() => fixture.CreateUpdateHandler().Handle(new UpdateTodoCommand(todo.Id, Title: "Edited"), token);
        if (cancel)
        {
            var error = await Assert.ThrowsAnyAsync<OperationCanceledException>(Save);
            Assert.True(source.IsCancellationRequested);
            Assert.Equal(token, error.CancellationToken);
        }
        else
            Assert.Same(failure, await Assert.ThrowsAsync<InvalidOperationException>(Save));

        fixture.ViewerPreferences.Verify(x => x.GetAsync(owner, todo.Id, token), Times.Once);
        fixture.TodoRepository.Verify(x => x.GetOpenSubtaskCountsAsync(
            It.IsAny<IReadOnlyCollection<Guid>>(), It.IsAny<CancellationToken>()), failPreference ? Times.Never() : Times.Once());
        fixture.UnitOfWork.Verify(x => x.SaveChangesAsync(It.IsAny<CancellationToken>()), Times.Never);
        fixture.TodoRepository.Verify(x => x.SaveChangesAsync(It.IsAny<CancellationToken>()), Times.Never);
        Assert.Empty(messages);
    }

    [Fact]
    [Trait("TestType", "Functional")]
    public async Task UpdateTodo_OnParent_PropagatesVisibilityToSubtasks()
    {
        var userId = Guid.NewGuid();
        var parent = TodoItem.Create(userId, "Parent", isPublic: true);
        var child1 = TodoItem.CreateSubtask(parent, userId, "c1", null);
        var child2 = TodoItem.CreateSubtask(parent, userId, "c2", null);
        Assert.True(child1.IsPublic);
        var fixture = new TodoCommandFixture(userId);
        fixture.TodoRepository
            .Setup(x => x.GetByIdWithIncludesTrackedAsync(parent.Id, It.IsAny<CancellationToken>()))
            .ReturnsAsync(parent);
        fixture.TodoRepository
            .Setup(x => x.GetSubtasksTrackedAsync(parent.Id, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new[] { child1, child2 });

        var result = await fixture.CreateUpdateHandler().Handle(
            new UpdateTodoCommand(parent.Id, IsPublic: false), CancellationToken.None);

        Assert.True(result.IsSuccess);
        Assert.False(parent.IsPublic);
        Assert.False(child1.IsPublic);
        Assert.False(child2.IsPublic);
    }

    [Fact]
    [Trait("TestType", "Functional")]
    public async Task DeleteTodo_SoftDeletesSubtasksWithParent()
    {
        var userId = Guid.NewGuid();
        var parent = TodoItem.Create(userId, "Parent");
        var child = TodoItem.CreateSubtask(parent, userId, "c1", null);
        var fixture = new TodoCommandFixture(userId);
        fixture.TodoRepository
            .Setup(x => x.GetByIdWithIncludesTrackedAsync(parent.Id, It.IsAny<CancellationToken>()))
            .ReturnsAsync(parent);
        fixture.TodoRepository
            .Setup(x => x.GetSubtasksTrackedAsync(parent.Id, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new[] { child });

        var result = await fixture.CreateDeleteHandler().Handle(new DeleteTodoCommand(parent.Id), CancellationToken.None);

        Assert.True(result.IsSuccess);
        Assert.True(parent.IsDeleted);
        Assert.True(child.IsDeleted);
    }

    [Fact]
    [Trait("TestType", "Functional")]
    public async Task UpdateTodo_NonOwnerCompletesSubtask_GloballyNotPerViewer()
    {
        var ownerId = Guid.NewGuid();
        var friendId = Guid.NewGuid();
        // Public parent so the friend has access; subtask inherits public.
        var parent = TodoItem.Create(ownerId, "Parent", isPublic: true);
        var subtask = TodoItem.CreateSubtask(parent, ownerId, "Shared step", null);
        var fixture = new TodoCommandFixture(friendId);
        fixture.TodoRepository
            .Setup(x => x.GetByIdWithIncludesTrackedAsync(subtask.Id, It.IsAny<CancellationToken>()))
            .ReturnsAsync(subtask);
        fixture.FriendshipService
            .Setup(x => x.AreFriendsAsync(friendId, ownerId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(true);

        var result = await fixture.CreateUpdateHandler().Handle(
            new UpdateTodoCommand(subtask.Id, Status: "done"), CancellationToken.None);

        Assert.True(result.IsSuccess);
        // Global completion: the entity status itself flips to Done (not a per-viewer row).
        Assert.True(subtask.IsCompleted);
        fixture.TodoRepository.Verify(x => x.Update(subtask), Times.Once);
        fixture.ViewerPreferences.Verify(
            x => x.UpsertAsync(It.IsAny<UserTodoViewPreference>(), It.IsAny<CancellationToken>()), Times.Never);
        // A "X completed a subtask" system message is enqueued for the parent's branch, the live-sync
        // event that reconciles the subtask in everyone's open branch, and a subtask.completed
        // notification to the one other participant (the owner) = 3 outbox writes.
        fixture.OutboxRepository.Verify(
            x => x.StageAsync(It.IsAny<Planora.BuildingBlocks.Application.Outbox.OutboxMessage>(), It.IsAny<CancellationToken>()),
            Times.Exactly(3));
        fixture.OutboxRepository.Verify(
            x => x.StageAsync(
                It.Is<Planora.BuildingBlocks.Application.Outbox.OutboxMessage>(
                    m => m.Type.Contains(nameof(Planora.BuildingBlocks.Application.Messaging.Events.RealtimeSyncIntegrationEvent))),
                It.IsAny<CancellationToken>()),
            Times.Once);
        // The owner is notified that a subtask was completed (the completing friend is excluded).
        fixture.OutboxRepository.Verify(
            x => x.StageAsync(
                It.Is<Planora.BuildingBlocks.Application.Outbox.OutboxMessage>(
                    m => m.Type.Contains(nameof(NotificationEvent))
                         && m.Content.Contains("subtask.completed")
                         && m.Content.Contains($"\"UserId\":\"{ownerId}\"")),
                It.IsAny<CancellationToken>()),
            Times.Once);
    }

    [Fact]
    [Trait("TestType", "Security")]
    public async Task UpdateTodo_NonOwnerCannotEditSubtaskTitleOrPriority()
    {
        var ownerId = Guid.NewGuid();
        var friendId = Guid.NewGuid();
        var parent = TodoItem.Create(ownerId, "Parent", isPublic: true);
        var subtask = TodoItem.CreateSubtask(parent, ownerId, "Shared step", null);
        var fixture = new TodoCommandFixture(friendId);
        fixture.TodoRepository
            .Setup(x => x.GetByIdWithIncludesTrackedAsync(subtask.Id, It.IsAny<CancellationToken>()))
            .ReturnsAsync(subtask);
        fixture.FriendshipService
            .Setup(x => x.AreFriendsAsync(friendId, ownerId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(true);

        await Assert.ThrowsAsync<ForbiddenException>(() =>
            fixture.CreateUpdateHandler().Handle(
                new UpdateTodoCommand(subtask.Id, Priority: TodoPriority.Urgent), CancellationToken.None));
    }

    [Fact]
    [Trait("TestType", "Security")]
    public async Task GetSubtasks_RejectsViewerWithoutAccessToPrivateParent()
    {
        var ownerId = Guid.NewGuid();
        var viewerId = Guid.NewGuid();
        var parent = TodoItem.Create(ownerId, "Private parent"); // not public, not shared
        var fixture = new TodoCommandFixture(viewerId);
        fixture.TodoRepository
            .Setup(x => x.GetByIdWithIncludesAsync(parent.Id, It.IsAny<CancellationToken>()))
            .ReturnsAsync(parent);

        await Assert.ThrowsAsync<ForbiddenException>(() =>
            fixture.CreateGetSubtasksHandler().Handle(new GetSubtasksQuery(parent.Id), CancellationToken.None));
    }

    [Fact]
    [Trait("TestType", "Functional")]
    public async Task GetSubtasks_ReturnsChildrenForOwner()
    {
        var userId = Guid.NewGuid();
        var parent = TodoItem.Create(userId, "Parent");
        var child = TodoItem.CreateSubtask(parent, userId, "c1", null);
        var fixture = new TodoCommandFixture(userId);
        fixture.TodoRepository
            .Setup(x => x.GetByIdWithIncludesAsync(parent.Id, It.IsAny<CancellationToken>()))
            .ReturnsAsync(parent);
        fixture.TodoRepository
            .Setup(x => x.GetSubtasksAsync(parent.Id, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new[] { child });

        var result = await fixture.CreateGetSubtasksHandler().Handle(new GetSubtasksQuery(parent.Id), CancellationToken.None);

        Assert.True(result.IsSuccess);
        Assert.Single(result.Value!);
        Assert.Equal(child.Id, result.Value![0].Id);
        Assert.Equal(parent.Id, result.Value![0].ParentTodoId);
    }

    // ── Review / all-participants-done author signals ────────────────────────────────────────────

    [Theory]
    [InlineData(true, true, "task.review")]
    [InlineData(true, false, "task.participants_done")]
    [InlineData(false, true, "task.review")]
    [InlineData(false, false, "task.participants_done")]
    public async Task ViewerCompletion_SendsOneMilestoneAcrossBothRoutesAndKeepsTheOriginalTime(
        bool patchFirst, bool stepsDone, string expected)
    {
        var owner = Guid.NewGuid();
        var friend = Guid.NewGuid();
        var task = TodoItem.Create(owner, "Shared", sharedWithUserIds: [friend]);
        var fixture = new TodoCommandFixture(friend);
        var preference = new UserTodoViewPreference { ViewerId = friend, TodoItemId = task.Id };
        fixture.TodoRepository.Setup(x => x.GetByIdWithIncludesTrackedAsync(task.Id, It.IsAny<CancellationToken>()))
            .ReturnsAsync(task);
        fixture.FriendshipService.Setup(x => x.AreFriendsAsync(friend, owner, It.IsAny<CancellationToken>()))
            .ReturnsAsync(true);
        fixture.FriendshipService.Setup(x => x.GetFriendshipsAsync(owner, It.IsAny<CancellationToken>()))
            .ReturnsAsync([new FriendshipInfo(friend, null)]);
        fixture.ViewerPreferences.Setup(x => x.GetAsync(friend, task.Id, It.IsAny<CancellationToken>()))
            .ReturnsAsync(preference);
        fixture.ViewerPreferences.Setup(x => x.GetCompletedViewerIdsForTodoAsync(task.Id, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new HashSet<Guid>());
        fixture.TodoRepository.Setup(x => x.AreAllSubtasksCompletedAsync(task.Id, It.IsAny<CancellationToken>()))
            .ReturnsAsync(stepsDone);
        var messages = fixture.CaptureOutbox();
        async Task Complete(bool patch)
        {
            if (patch)
                Assert.True((await fixture.CreateSetViewerPreferenceHandler().Handle(
                    new SetViewerPreferenceCommand(task.Id, HiddenByViewer: true, CompletedByViewer: true), default)).IsSuccess);
            else
                Assert.True((await fixture.CreateUpdateHandler().Handle(
                    new UpdateTodoCommand(task.Id, Status: "done"), default)).IsSuccess);
        }

        await Complete(patchFirst);
        Assert.NotNull(preference.CompletedByViewerAt);
        Assert.Single(messages, m => m.Type.Contains(nameof(TaskActivityIntegrationEvent)));
        Assert.Single(messages, m => m.Type.Contains(nameof(RealtimeSyncIntegrationEvent)));
        var notification = Assert.Single(messages, m => m.Type.Contains(nameof(NotificationEvent)));
        Assert.Contains(expected, notification.Content);
        Assert.Contains($"\"UserId\":\"{owner}\"", notification.Content);

        var earlier = DateTime.UtcNow.AddDays(-1);
        preference.CompletedByViewerAt = earlier;
        task.AddWorker(friend);
        await Complete(!patchFirst);
        Assert.Equal(earlier, preference.CompletedByViewerAt);
        Assert.True(preference.HiddenByViewer);
        Assert.Empty(task.Workers);
        Assert.Equal(3, messages.Count);

        // A legacy null is unknown, not a new completion.
        preference.CompletedByViewerAt = null;
        await Complete(patchFirst);
        Assert.Null(preference.CompletedByViewerAt);
        Assert.Equal(3, messages.Count);
    }

    [Theory]
    [Trait("TestType", "Functional")]
    [InlineData(true, "task.review")]            // all subtasks done → ready for review
    [InlineData(false, "task.participants_done")] // subtasks remain → people + check
    public async Task UpdateTodo_LastCollaboratorCompletion_NotifiesAuthorWithCorrectMilestone(
        bool allSubtasksDone, string expectedType)
    {
        var owner = Guid.NewGuid();
        var friend = Guid.NewGuid();
        var task = TodoItem.Create(owner, "Shared task", isPublic: false, sharedWithUserIds: new[] { friend });

        var fixture = new TodoCommandFixture(friend); // the friend is the one completing
        fixture.TodoRepository
            .Setup(x => x.GetByIdWithIncludesTrackedAsync(task.Id, It.IsAny<CancellationToken>()))
            .ReturnsAsync(task);
        fixture.FriendshipService
            .Setup(x => x.AreFriendsAsync(friend, owner, It.IsAny<CancellationToken>()))
            .ReturnsAsync(true);
        fixture.ViewerPreferences
            .Setup(x => x.GetCompletedViewerIdsForTodoAsync(task.Id, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new HashSet<Guid>()); // none recorded yet; the handler folds in the actor
        fixture.TodoRepository
            .Setup(x => x.AreAllSubtasksCompletedAsync(task.Id, It.IsAny<CancellationToken>()))
            .ReturnsAsync(allSubtasksDone);
        var messages = fixture.CaptureOutbox();

        fixture.FriendshipService.Setup(x => x.GetFriendshipsAsync(owner, It.IsAny<CancellationToken>())).ReturnsAsync(new[] { new FriendshipInfo(friend, null) });

        var result = await fixture.CreateUpdateHandler().Handle(
            new UpdateTodoCommand(task.Id, Status: "done"), CancellationToken.None);

        Assert.True(result.IsSuccess);
        // The author (owner) receives exactly the right milestone…
        Assert.Contains(messages, m =>
            m.Type.Contains(nameof(NotificationEvent)) &&
            m.Content.Contains(expectedType) &&
            m.Content.Contains($"\"UserId\":\"{owner}\""));
        // …and the actor (the completing friend) is never a recipient (only ever the actor).
        Assert.DoesNotContain(messages, m =>
            m.Type.Contains(nameof(NotificationEvent)) &&
            m.Content.Contains($"\"UserId\":\"{friend}\""));
    }

    [Fact]
    [Trait("TestType", "Functional")]
    public async Task UpdateTodo_PartialCompletion_DoesNotRaiseReviewMilestone()
    {
        var owner = Guid.NewGuid();
        var friendA = Guid.NewGuid();
        var friendB = Guid.NewGuid();
        var task = TodoItem.Create(owner, "Shared task", isPublic: false, sharedWithUserIds: new[] { friendA, friendB });

        var fixture = new TodoCommandFixture(friendA); // only friendA completes
        fixture.TodoRepository
            .Setup(x => x.GetByIdWithIncludesTrackedAsync(task.Id, It.IsAny<CancellationToken>()))
            .ReturnsAsync(task);
        fixture.FriendshipService
            .Setup(x => x.AreFriendsAsync(friendA, owner, It.IsAny<CancellationToken>()))
            .ReturnsAsync(true);
        fixture.ViewerPreferences
            .Setup(x => x.GetCompletedViewerIdsForTodoAsync(task.Id, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new HashSet<Guid>()); // friendB has not completed → threshold not crossed
        var messages = fixture.CaptureOutbox();

        fixture.FriendshipService.Setup(x => x.GetFriendshipsAsync(owner, It.IsAny<CancellationToken>())).ReturnsAsync(new[] { new FriendshipInfo(friendA, null), new FriendshipInfo(friendB, null) });

        var result = await fixture.CreateUpdateHandler().Handle(
            new UpdateTodoCommand(task.Id, Status: "done"), CancellationToken.None);

        Assert.True(result.IsSuccess);
        // No review / participants-done milestone fires while friendB is still outstanding…
        Assert.DoesNotContain(messages, m =>
            m.Type.Contains(nameof(NotificationEvent)) &&
            (m.Content.Contains("task.review") || m.Content.Contains("task.participants_done")));
        // …but the owner is still told a collaborator completed it.
        Assert.Contains(messages, m =>
            m.Type.Contains(nameof(NotificationEvent)) &&
            m.Content.Contains("task.completed") &&
            m.Content.Contains($"\"UserId\":\"{owner}\""));
    }

    private sealed class TodoCommandFixture
    {
        public Mock<IRepository<TodoItem>> GenericRepository { get; } = new();
        public Mock<ITodoRepository> TodoRepository { get; } = new();
        public Mock<Planora.BuildingBlocks.Application.Outbox.IOutboxRepository> OutboxRepository { get; } = new();
        public Mock<IUnitOfWork> UnitOfWork { get; } = new();
        public Mock<IMapper> Mapper { get; } = new();
        public Mock<ICurrentUserContext> CurrentUser { get; } = new();
        public Mock<ICategoryGrpcClient> CategoryGrpcClient { get; } = new();
        public Mock<IFriendshipService> FriendshipService { get; } = new();
        public Mock<IUserProfileService> UserProfiles { get; } = new();
        public Mock<IUserTodoViewPreferenceRepository> ViewerPreferences { get; } = new();

        public TodoCommandFixture(Guid userId)
        {
            CurrentUser.SetupGet(x => x.UserId).Returns(userId);
            CurrentUser.SetupGet(x => x.IsAuthenticated).Returns(userId != Guid.Empty);
            // Older cases declare accepted friend IDs; expose the same fixture data as uncached metadata.
            FriendshipService.Setup(x => x.GetFriendshipsAsync(It.IsAny<Guid>(), It.IsAny<CancellationToken>()))
                .Returns(async (Guid id, CancellationToken ct) => (IReadOnlyList<FriendshipInfo>)
                    (await FriendshipService.Object.GetFriendIdsAsync(id, ct) ?? Array.Empty<Guid>())
                    .Select(friendId => new FriendshipInfo(friendId, null)).ToArray());
            UnitOfWork.Setup(x => x.SaveChangesAsync(It.IsAny<CancellationToken>())).ReturnsAsync(1);
            Mapper.Setup(x => x.Map<TodoItemDto>(It.IsAny<TodoItem>())).Returns((TodoItem item) => ToDto(item));
            // Subtask lookups default to empty so parent update/delete propagation is a no-op
            // unless a test opts in by stubbing these explicitly.
            TodoRepository
                .Setup(x => x.GetSubtasksTrackedAsync(It.IsAny<Guid>(), It.IsAny<CancellationToken>()))
                .ReturnsAsync(Array.Empty<TodoItem>());
            TodoRepository
                .Setup(x => x.GetSubtasksAsync(It.IsAny<Guid>(), It.IsAny<CancellationToken>()))
                .ReturnsAsync(Array.Empty<TodoItem>());
            // Author enrichment is failure-tolerant — default to "no profiles resolved".
            UserProfiles
                .Setup(x => x.GetProfilesAsync(It.IsAny<IEnumerable<Guid>>(), It.IsAny<CancellationToken>()))
                .ReturnsAsync(new Dictionary<Guid, UserProfileInfo>());
            // Live-sync feed audience resolution calls this for public tasks; default to "no friends"
            // so a test that doesn't care about the audience never NREs on an unmocked friend list.
            FriendshipService
                .Setup(x => x.GetFriendIdsAsync(It.IsAny<Guid>(), It.IsAny<CancellationToken>()))
                .ReturnsAsync(Array.Empty<Guid>());
            // The review-milestone check reads the completed-viewer set; default to "none recorded"
            // so completion tests that don't care about the milestone never NRE on a null set.
            ViewerPreferences
                .Setup(x => x.GetCompletedViewerIdsForTodoAsync(It.IsAny<Guid>(), It.IsAny<CancellationToken>()))
                .ReturnsAsync(new HashSet<Guid>());
        }

        /// <summary>Captures every OutboxMessage enqueued during a handler run for content assertions.</summary>
        public List<OutboxMessage> CaptureOutbox()
        {
            var messages = new List<OutboxMessage>();
            OutboxRepository
                .Setup(x => x.AddAsync(It.IsAny<OutboxMessage>(), It.IsAny<CancellationToken>()))
                .Callback<OutboxMessage, CancellationToken>((m, _) => messages.Add(m))
                .Returns(Task.CompletedTask);
            OutboxRepository
                .Setup(x => x.StageAsync(It.IsAny<OutboxMessage>(), It.IsAny<CancellationToken>()))
                .Callback<OutboxMessage, CancellationToken>((m, _) => messages.Add(m))
                .Returns(Task.CompletedTask);
            return messages;
        }

        public CreateTodoCommandHandler CreateCreateHandler()
            => new(
                GenericRepository.Object,
                UnitOfWork.Object,
                Mapper.Object,
                Mock.Of<ILogger<CreateTodoCommandHandler>>(),
                CurrentUser.Object,
                CategoryGrpcClient.Object,
                FriendshipService.Object,
                Mock.Of<Planora.BuildingBlocks.Application.Outbox.IOutboxRepository>());

        public UpdateTodoCommandHandler CreateUpdateHandler()
            => new(
                TodoRepository.Object,
                UnitOfWork.Object,
                Mapper.Object,
                Mock.Of<ILogger<UpdateTodoCommandHandler>>(),
                CurrentUser.Object,
                CategoryGrpcClient.Object,
                FriendshipService.Object,
                ViewerPreferences.Object,
                OutboxRepository.Object, new InlineViewerWrites());

        public SetTodoHiddenCommandHandler CreateSetHiddenHandler()
            => new(
                TodoRepository.Object,
                UnitOfWork.Object,
                CurrentUser.Object,
                Mock.Of<ILogger<SetTodoHiddenCommandHandler>>(),
                CategoryGrpcClient.Object,
                ViewerPreferences.Object);

        public SetViewerPreferenceCommandHandler CreateSetViewerPreferenceHandler()
            => new(
                TodoRepository.Object,
                UnitOfWork.Object,
                CurrentUser.Object,
                ViewerPreferences.Object,
                FriendshipService.Object,
                CategoryGrpcClient.Object,
                Mock.Of<ILogger<SetViewerPreferenceCommandHandler>>(), OutboxRepository.Object, new InlineViewerWrites());

        public DeleteTodoCommandHandler CreateDeleteHandler()
            => new(
                TodoRepository.Object,
                OutboxRepository.Object,
                UnitOfWork.Object,
                Mock.Of<ILogger<DeleteTodoCommandHandler>>(),
                CurrentUser.Object,
                FriendshipService.Object);

        public Planora.Todo.Application.Features.Todos.Commands.CreateSubtask.CreateSubtaskCommandHandler CreateSubtaskHandler()
            => new(
                TodoRepository.Object,
                UnitOfWork.Object,
                Mapper.Object,
                Mock.Of<ILogger<Planora.Todo.Application.Features.Todos.Commands.CreateSubtask.CreateSubtaskCommandHandler>>(),
                CurrentUser.Object,
                FriendshipService.Object,
                CategoryGrpcClient.Object,
                OutboxRepository.Object);

        public DuplicateTodoCommandHandler CreateDuplicateHandler()
            => new(
                TodoRepository.Object,
                UnitOfWork.Object,
                Mapper.Object,
                Mock.Of<ILogger<DuplicateTodoCommandHandler>>(),
                CurrentUser.Object,
                CategoryGrpcClient.Object,
                FriendshipService.Object,
                OutboxRepository.Object);

        public Planora.Todo.Application.Features.Todos.Queries.GetSubtasks.GetSubtasksQueryHandler CreateGetSubtasksHandler()
            => new(
                TodoRepository.Object,
                CurrentUser.Object,
                Mapper.Object,
                Mock.Of<ILogger<Planora.Todo.Application.Features.Todos.Queries.GetSubtasks.GetSubtasksQueryHandler>>(),
                FriendshipService.Object,
                CategoryGrpcClient.Object,
                UserProfiles.Object);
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
            OwnerCompleted = item.IsCompleted,
            CompletedAt = item.CompletedAt,
            IsOnTime = item.IsOnTime(),
            Delay = item.GetDelay(),
            Tags = item.Tags.Select(tag => tag.Name).ToList(),
            CreatedAt = item.CreatedAt,
            UpdatedAt = item.UpdatedAt,
            SharedWithUserIds = item.SharedWith.Select(share => share.SharedWithUserId).ToList(),
            ParentTodoId = item.ParentTodoId
        };
}
