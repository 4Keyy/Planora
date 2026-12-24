namespace Planora.Todo.Application.Interfaces;

/// <summary>Apply a viewer's local changes to the current task after access checks and remote reads.</summary>
public interface IViewerWriteScope
{
    Task<T> ExecuteAsync<T>(TodoItem snapshot, Func<TodoItem, CancellationToken, Task<T>> write,
        CancellationToken cancellationToken);
}
