using Planora.Todo.Application.Features.Todos.Queries.GetTodoStatistics;

namespace Planora.Todo.Infrastructure.Persistence.Repositories;

public sealed class TodoStatisticsReader(TodoDbContext db) : ITodoStatisticsReader
{
    public IAsyncEnumerable<StatisticsRow> ReadVisibleRoots(Guid owner) =>
        VisibleRoots(db, owner)
            .OrderBy(t => t.Id)
            .Select(t => new StatisticsRow(t.Id, t.Status, t.DueDate, t.DueDateStart, t.CompletedAt,
                t.CategoryId, t.Title))
            .AsAsyncEnumerable();

    internal static IQueryable<TodoItem> VisibleRoots(TodoDbContext db, Guid owner) =>
        db.TodoItems.AsNoTracking()
            .Where(t => t.UserId == owner && t.ParentTodoId == null && !t.IsDeleted && !t.Hidden)
            // Mirrors the owner's branch of TodoViewerStateResolver.GetEffectiveHidden.
            // A stale viewer preference for a task that became private has no effect.
            .Where(t => !(t.IsPublic || t.SharedWith.Any()) ||
                        !db.UserTodoViewPreferences.Any(p =>
                            p.ViewerId == owner && p.TodoItemId == t.Id && p.HiddenByViewer));
}
