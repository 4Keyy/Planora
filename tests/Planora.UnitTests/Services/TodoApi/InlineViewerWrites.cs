using Planora.Todo.Application.Interfaces;
using Planora.Todo.Domain.Entities;

namespace Planora.UnitTests.Services.TodoApi;

// Handler tests supply their own aggregate and mocked repositories. The PostgreSQL
// tests exercise the actual lock, transaction and fresh read with independent contexts.
internal sealed class InlineViewerWrites : IViewerWriteScope
{
    public Task<T> ExecuteAsync<T>(TodoItem snapshot, Func<TodoItem, CancellationToken, Task<T>> write,
        CancellationToken cancellationToken) => write(snapshot, cancellationToken);
}
