using Planora.BuildingBlocks.Application.Outbox;
using Planora.BuildingBlocks.Domain.Exceptions;
using Planora.Todo.Application.Interfaces;
using Planora.Todo.Domain.Entities;

namespace Planora.Todo.Infrastructure.Persistence.Repositories;

/// <summary>Order writes to different preferences of the same task as well as two first writes
/// to the same preference. No remote calls are needed while the database lock is held.</summary>
public sealed class ViewerWriteScope(TodoDbContext db) : IViewerWriteScope
{
    public async Task<T> ExecuteAsync<T>(TodoItem snapshot, Func<TodoItem, CancellationToken, Task<T>> write,
        CancellationToken cancellationToken)
    {
        if (!db.Database.IsNpgsql()) return await write(snapshot, cancellationToken);
        if (db.ChangeTracker.HasChanges())
            throw new InvalidOperationException("Viewer writes require a clean unit of work.");

        Guid? eventId = null;
        return await db.Database.CreateExecutionStrategy().ExecuteInTransactionAsync(
            db, async (context, token) =>
            {
                // Both a previous attempt and the permission check can have tracked old rows.
                context.ChangeTracker.Clear();
                eventId = null;
                await context.Database.ExecuteSqlInterpolatedAsync(
                    $"SELECT 1 FROM todo.\"TodoItems\" WHERE \"Id\" = {snapshot.Id} FOR NO KEY UPDATE", token);

                // A separate statement at READ COMMITTED observes the preceding writer's commit.
                var current = await new TodoRepository(context).GetByIdWithIncludesTrackedAsync(snapshot.Id, token)
                    ?? throw new EntityNotFoundException("TodoItem", snapshot.Id);
                if (current.UserId != snapshot.UserId || current.IsPublic != snapshot.IsPublic ||
                    current.AllFriendsSnapshotAt != snapshot.AllFriendsSnapshotAt ||
                    !current.SharedWith.Select(s => s.SharedWithUserId).ToHashSet()
                        .SetEquals(snapshot.SharedWith.Select(s => s.SharedWithUserId)))
                    throw new DbUpdateConcurrencyException("Task audience changed during the viewer update.");

                var result = await write(current, token);
                eventId = context.ChangeTracker.Entries<OutboxMessage>().Select(e => (Guid?)e.Entity.Id).FirstOrDefault();
                return result;
            },
            (context, token) => eventId.HasValue
                ? context.OutboxMessages.AsNoTracking().AnyAsync(m => m.Id == eventId.Value, token)
                : Task.FromResult(false),
            System.Data.IsolationLevel.ReadCommitted, cancellationToken);
    }
}
