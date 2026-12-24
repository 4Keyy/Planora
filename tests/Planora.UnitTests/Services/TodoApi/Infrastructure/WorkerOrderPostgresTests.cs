using Microsoft.EntityFrameworkCore;
using Planora.Todo.Domain.Entities;
using Planora.Todo.Domain.Events;
using Planora.Todo.Infrastructure.Persistence;
using Planora.UnitTests.BuildingBlocks.Retention.Postgres;

namespace Planora.UnitTests.Services.TodoApi.Infrastructure;

public sealed class WorkerOrderPostgresTests
{
    [PostgresFact]
    public async Task CapacityReduction_RemovesNewestFirst_AfterClockRollbackAndReload()
    {
        await using var database = await TemporaryDatabase.CreateAsync();
        var owner = Guid.NewGuid();
        var first = Guid.NewGuid();
        var second = Guid.NewGuid();
        var third = Guid.NewGuid();

        await using var db = new TodoDbContext(database.Options<TodoDbContext>());
        await db.Database.EnsureCreatedAsync();
        var task = TodoItem.Create(owner, "Worker order", isPublic: true);
        task.AddWorker(first);
        Assert.Single(task.Workers).JoinedAt = DateTime.UtcNow.AddMinutes(5);
        db.Add(task);
        await db.SaveChangesAsync();

        async Task<TodoItem> ReloadAsync()
        {
            db.ChangeTracker.Clear();
            return await db.TodoItems.Include(t => t.Workers).SingleAsync(t => t.Id == task.Id);
        }

        foreach (var worker in new[] { second, third })
        {
            var current = await ReloadAsync();
            current.AddWorker(worker);
            await db.SaveChangesAsync();
        }

        var loaded = await ReloadAsync();
        Assert.Equal(3, loaded.Workers.Select(w => w.JoinedAt).Distinct().Count());
        loaded.SetRequiredWorkers(2, owner);
        Assert.Equal(new[] { third, second },
            loaded.DomainEvents.OfType<TodoWorkerRemovedDomainEvent>().Select(e => e.WorkerUserId));
        await db.SaveChangesAsync();
        Assert.Equal(first, Assert.Single((await ReloadAsync()).Workers).UserId);
    }
}
