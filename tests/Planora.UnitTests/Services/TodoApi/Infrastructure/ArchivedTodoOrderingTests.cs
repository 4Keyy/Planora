using Microsoft.EntityFrameworkCore;
using Planora.Todo.Domain.Entities;
using Planora.Todo.Infrastructure.Persistence;
using Planora.Todo.Infrastructure.Persistence.Repositories;
using Planora.UnitTests.BuildingBlocks.Retention.Postgres;
using static Planora.UnitTests.BuildingBlocks.Retention.Postgres.RetentionTestKit;

namespace Planora.UnitTests.Services.TodoApi.Infrastructure;

public sealed class ArchivedTodoOrderingTests
{
    [Fact]
    public async Task Archive_BreaksDateTiesBeforePaging_InMemory()
    {
        await using var db = new TodoDbContext(new DbContextOptionsBuilder<TodoDbContext>()
            .UseInMemoryDatabase(Guid.NewGuid().ToString()).Options);
        await VerifyPagesAsync(db);
    }

    [PostgresFact]
    [Trait("TestType", "Integration")]
    public async Task Archive_BreaksDateTiesBeforePaging_OnPostgres()
    {
        await using var database = await TemporaryDatabase.CreateAsync();
        await using var db = new TodoDbContext(database.Options<TodoDbContext>());
        await db.Database.EnsureCreatedAsync();
        await VerifyPagesAsync(db);
    }

    private static async Task VerifyPagesAsync(TodoDbContext db)
    {
        var owner = Guid.NewGuid();
        var completed = new DateTime(2026, 10, 7, 12, 0, 0, DateTimeKind.Utc);

        TodoItem Done(int id, int updatedDaysAgo = 2, int createdDaysAgo = 4)
        {
            var task = TodoItem.Create(owner, $"Done {id}");
            Set(task, nameof(TodoItem.Id), new Guid(id, 0, 0, new byte[8]));
            task.MarkAsDone(owner);
            Set(task, nameof(TodoItem.CompletedAt), completed);
            Set(task, nameof(TodoItem.UpdatedAt), completed.AddDays(-updatedDaysAgo));
            Set(task, nameof(TodoItem.CreatedAt), completed.AddDays(-createdDaysAgo));
            return task;
        }

        // Insert the tied pair backwards, across the page boundary. Neither ID nor
        // creation time may outrank the last update, or the update the completion.
        var latest = Done(5, updatedDaysAgo: 3);
        Set(latest, nameof(TodoItem.CompletedAt), completed.AddHours(1));
        var firstTie = Done(2);
        var secondTie = Done(3);
        var olderCreation = Done(1, createdDaysAgo: 5);
        var latestUpdate = Done(4, updatedDaysAgo: 1, createdDaysAgo: 6);
        db.TodoItems.AddRange(secondTie, olderCreation, firstTie, latestUpdate, latest);
        await db.SaveChangesAsync();
        db.ChangeTracker.Clear();

        var repository = new TodoRepository(db);
        await AssertPagesAsync(number => repository.GetPagedWithIncludesAsync(t => t.UserId == owner, number, 3, true, owner));
        await AssertPagesAsync(number => repository.GetPagedWithIncludesAsync(t => t.UserId == owner, number, 3, true, null));
        await AssertPagesAsync(number => repository.FindPageWithIncludesAsync(t => t.UserId == owner, true, number, 3));

        async Task AssertPagesAsync(Func<int, Task<(IReadOnlyList<TodoItem> Items, int TotalCount)>> page)
        {
            var first = await page(1);
            var second = await page(2);
            var empty = await page(3);
            Assert.Equal(5, first.TotalCount);
            Assert.Equal(5, second.TotalCount);
            Assert.Equal(5, empty.TotalCount);
            Assert.Equal(new[] { latest.Id, latestUpdate.Id, firstTie.Id }, first.Items.Select(t => t.Id));
            Assert.Equal(new[] { secondTie.Id, olderCreation.Id }, second.Items.Select(t => t.Id));
            Assert.Empty(empty.Items);
        }
    }
}
