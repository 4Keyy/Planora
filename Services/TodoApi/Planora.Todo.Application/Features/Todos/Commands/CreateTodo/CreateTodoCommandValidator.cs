using Planora.Todo.Application.Common;

namespace Planora.Todo.Application.Features.Todos.Commands.CreateTodo
{
    public sealed class CreateTodoCommandValidator : AbstractValidator<CreateTodoCommand>
    {
        public CreateTodoCommandValidator()
        {
            RuleFor(x => x.Priority)
                .IsInEnum().WithMessage("Priority must be between 1 and 5");

            RuleFor(x => x.Title)
                .NotEmpty().WithMessage("Title is required")
                .MaximumLength(200).WithMessage("Title cannot exceed 200 characters");

            // Aligned with TodoItem.Description column (varchar(2000)) configured in
            // Todo.Infrastructure/Persistence/Configurations/TodoItemConfiguration.cs.
            // The previous 5000-char ceiling caused silent server-side truncation of
            // descriptions >2000 chars instead of a 400 with a clear validation error.
            RuleFor(x => x.Description)
                .MaximumLength(2000).WithMessage("Description cannot exceed 2000 characters")
                .When(x => !string.IsNullOrEmpty(x.Description));

            // DueDate validation removed - allow past dates for flexibility
            // ExpectedDate validation removed - allow past dates for flexibility

            // CRITICAL: ExpectedDate cannot be after DueDate
            RuleFor(x => x)
                .Must(x => !x.ExpectedDate.HasValue || !x.DueDate.HasValue || x.ExpectedDate.Value <= x.DueDate.Value)
                .WithMessage("Expected date cannot be after due date")
                .When(x => x.ExpectedDate.HasValue && x.DueDate.HasValue);

            // Estimated-completion interval: a start bound requires an end bound (DueDate)…
            RuleFor(x => x)
                .Must(x => x.DueDate.HasValue)
                .WithMessage("A due-date range start requires an end date")
                .When(x => x.DueDateStart.HasValue);

            // …and the start can never be later than the end.
            RuleFor(x => x)
                .Must(x => !x.DueDate.HasValue || x.DueDateStart!.Value <= x.DueDate.Value)
                .WithMessage("Due-date range start cannot be after the end date")
                .When(x => x.DueDateStart.HasValue);

            RuleFor(x => x.RequiredWorkers)
                .GreaterThanOrEqualTo(1).WithMessage("RequiredWorkers must be at least 1")
                .When(x => x.RequiredWorkers.HasValue);

            RuleFor(x => x.SharedWithUserIds)
                .Must(ids => !DirectSharingLimit.IsExceeded(ids))
                .WithMessage(DirectSharingLimit.Message)
                .When(x => !x.IsPublic);
        }
    }
}
