using Planora.BuildingBlocks.Domain.Exceptions;
using Planora.Todo.Application.Features.Todos.Commands.CreateTodo;
using Planora.Todo.Application.Features.Todos.Commands.UpdateTodo;
using Planora.Todo.Application.Features.Todos.Commands.CreateSubtask;
using Planora.Todo.Domain.Enums;
using Planora.Todo.Domain.Entities;

namespace Planora.UnitTests.Services.TodoApi.Validators;

public class TodoValidatorTests
{
    [Theory]
    [InlineData(-1)]
    [InlineData(0)]
    [InlineData(6)]
    [InlineData(int.MaxValue)]
    public void UnknownPriority_IsRejectedOnAllThreeCommandPaths(int raw)
    {
        var priority = (TodoPriority)raw;
        var id = Guid.NewGuid();
        var create = new CreateTodoCommand(null, "task", null, null, null, null, priority);
        var child = new CreateSubtaskCommand(id, "child", Priority: priority);
        var edit = new UpdateTodoCommand(id, Priority: priority);
        Assert.Equal("Priority", Assert.Single(new CreateTodoCommandValidator().Validate(create).Errors).PropertyName);
        Assert.Equal("Priority", Assert.Single(new CreateSubtaskCommandValidator().Validate(child).Errors).PropertyName);
        Assert.Equal("Priority", Assert.Single(new UpdateTodoCommandValidator().Validate(edit).Errors).PropertyName);
    }

    [Theory]
    [InlineData(-1)]
    [InlineData(0)]
    [InlineData(6)]
    [InlineData(int.MaxValue)]
    public void UnknownPriority_CannotMutateParentOrCreateTasksOutsideThePipeline(int raw)
    {
        var priority = (TodoPriority)raw;
        var user = Guid.NewGuid();
        var parent = TodoItem.Create(user, "parent");
        var before = parent.UpdatedAt;
        Assert.Throws<InvalidValueObjectException>(() => TodoItem.Create(user, "task", priority: priority));
        Assert.Throws<InvalidValueObjectException>(() => TodoItem.CreateSubtask(parent, user, "child", null, priority));
        Assert.Throws<InvalidValueObjectException>(() => parent.UpdatePriority(priority, user));
        Assert.Equal(TodoPriority.Medium, parent.Priority);
        Assert.Equal(before, parent.UpdatedAt);
    }

    [Fact]
    public void CreateTodoValidator_ShouldAcceptValidPastAndFutureDates_WhenExpectedIsNotAfterDue()
    {
        var validator = new CreateTodoCommandValidator();

        var result = validator.Validate(new CreateTodoCommand(
            UserId: Guid.NewGuid(),
            Title: "Plan",
            Description: "Details",
            CategoryId: Guid.NewGuid(),
            DueDate: DateTime.UtcNow.AddDays(-1),
            ExpectedDate: DateTime.UtcNow.AddDays(-2),
            Priority: TodoPriority.High));

        Assert.True(result.IsValid);
    }

    [Fact]
    public void CreateTodoValidator_ShouldRejectTitleDescriptionAndInvalidDateWindow()
    {
        var validator = new CreateTodoCommandValidator();

        var result = validator.Validate(new CreateTodoCommand(
            UserId: Guid.NewGuid(),
            Title: "",
            Description: new string('d', 5001),
            CategoryId: null,
            DueDate: new DateTime(2026, 5, 1),
            ExpectedDate: new DateTime(2026, 5, 2)));

        Assert.False(result.IsValid);
        Assert.Contains(result.Errors, error => error.PropertyName == nameof(CreateTodoCommand.Title));
        Assert.Contains(result.Errors, error => error.PropertyName == nameof(CreateTodoCommand.Description));
        Assert.Contains(result.Errors, error => error.ErrorMessage == "Expected date cannot be after due date");
    }

    [Fact]
    public void UpdateTodoValidator_ShouldRequireIdAndValidateOptionalFields()
    {
        var validator = new UpdateTodoCommandValidator();

        var result = validator.Validate(new UpdateTodoCommand(
            TodoId: Guid.Empty,
            // Update allows subtask-sized titles (1500); exceed that to trigger the Title error.
            Title: new string('t', 1501),
            Description: new string('d', 5001),
            DueDate: new DateTime(2026, 5, 1),
            ExpectedDate: new DateTime(2026, 5, 2)));

        Assert.False(result.IsValid);
        Assert.Contains(result.Errors, error => error.PropertyName == nameof(UpdateTodoCommand.TodoId));
        Assert.Contains(result.Errors, error => error.PropertyName == nameof(UpdateTodoCommand.Title));
        Assert.Contains(result.Errors, error => error.PropertyName == nameof(UpdateTodoCommand.Description));
        Assert.Contains(result.Errors, error => error.ErrorMessage == "Expected date cannot be after due date");
    }

    [Fact]
    public void UpdateTodoValidator_ShouldAcceptPartialMetadataPatch()
    {
        var validator = new UpdateTodoCommandValidator();

        var result = validator.Validate(new UpdateTodoCommand(
            TodoId: Guid.NewGuid(),
            Title: "Updated title",
            Priority: TodoPriority.Urgent,
            IsPublic: true));

        Assert.True(result.IsValid);
    }

    [Fact]
    public void CreateTodoValidator_ShouldRejectDueRangeStartWithoutEnd_AndStartAfterEnd()
    {
        var validator = new CreateTodoCommandValidator();

        var noEnd = validator.Validate(new CreateTodoCommand(
            UserId: Guid.NewGuid(), Title: "Plan", Description: null, CategoryId: null,
            DueDate: null, ExpectedDate: null,
            DueDateStart: new DateTime(2026, 6, 20)));
        Assert.False(noEnd.IsValid);
        Assert.Contains(noEnd.Errors, e => e.ErrorMessage == "A due-date range start requires an end date");

        var startAfterEnd = validator.Validate(new CreateTodoCommand(
            UserId: Guid.NewGuid(), Title: "Plan", Description: null, CategoryId: null,
            DueDate: new DateTime(2026, 6, 20), ExpectedDate: null,
            DueDateStart: new DateTime(2026, 6, 25)));
        Assert.False(startAfterEnd.IsValid);
        Assert.Contains(startAfterEnd.Errors, e => e.ErrorMessage == "Due-date range start cannot be after the end date");
    }

    [Fact]
    public void CreateTodoValidator_ShouldAcceptValidDueInterval()
    {
        var validator = new CreateTodoCommandValidator();

        var result = validator.Validate(new CreateTodoCommand(
            UserId: Guid.NewGuid(), Title: "Plan", Description: null, CategoryId: null,
            DueDate: new DateTime(2026, 6, 25), ExpectedDate: null,
            DueDateStart: new DateTime(2026, 6, 20)));

        Assert.True(result.IsValid);
    }

    [Fact]
    public void UpdateTodoValidator_ShouldRejectDueRangeStartAfterEnd()
    {
        var validator = new UpdateTodoCommandValidator();

        var result = validator.Validate(new UpdateTodoCommand(
            TodoId: Guid.NewGuid(),
            DueDate: new DateTime(2026, 6, 20),
            DueDateStart: new DateTime(2026, 6, 25)));

        Assert.False(result.IsValid);
        Assert.Contains(result.Errors, e => e.ErrorMessage == "Due-date range start cannot be after the end date");
    }

    [Fact]
    public void CreateSubtaskValidator_AcceptsUpTo1500CharTitle_AndRejectsBeyond()
    {
        var validator = new CreateSubtaskCommandValidator();
        var parent = Guid.NewGuid();

        // A subtask's whole content lives in its title, so it gets a 1500-char allowance.
        var atLimit = validator.Validate(new CreateSubtaskCommand(parent, new string('s', 1500)));
        Assert.True(atLimit.IsValid);

        var tooLong = validator.Validate(new CreateSubtaskCommand(parent, new string('s', 1501)));
        Assert.False(tooLong.IsValid);
        Assert.Contains(tooLong.Errors, e => e.ErrorMessage == "Title cannot exceed 1500 characters");
    }
}
