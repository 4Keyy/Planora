using Planora.BuildingBlocks.Domain.Exceptions;
using Planora.Todo.Domain.Entities;
using Planora.Todo.Domain.Events;

namespace Planora.UnitTests.Services.TodoApi.Domain;

public class TodoItemWorkerTests
{
    // ─── AddWorker ────────────────────────────────────────────────────────────

    [Fact]
    public void AddWorker_ShouldAddWorkerAndFireEvent()
    {
        var ownerId = Guid.NewGuid();
        var workerId = Guid.NewGuid();
        var todo = TodoItem.Create(ownerId, "Task", isPublic: true);

        todo.AddWorker(workerId);

        Assert.Single(todo.Workers);
        Assert.Contains(todo.Workers, w => w.UserId == workerId);
        Assert.Contains(todo.DomainEvents, e => e is TodoWorkerJoinedDomainEvent ev && ev.WorkerUserId == workerId);
    }

    [Fact]
    public void AddWorker_ShouldMarkParentModified_SoCapacityIsGuardedByConcurrencyToken()
    {
        var ownerId = Guid.NewGuid();
        var workerId = Guid.NewGuid();
        var todo = TodoItem.Create(ownerId, "Task", isPublic: true);

        todo.AddWorker(workerId);

        // The parent row must be touched so EF issues an UPDATE whose xmin check serializes
        // simultaneous joins — without it two joins both pass IsCapacityFull and both insert,
        // exceeding RequiredWorkers.
        Assert.NotNull(todo.UpdatedAt);
        Assert.Equal(workerId, todo.UpdatedBy);
    }

    [Fact]
    public void AddWorker_WhenOwner_ShouldThrow()
    {
        var ownerId = Guid.NewGuid();
        var todo = TodoItem.Create(ownerId, "Task", isPublic: true);

        Assert.Throws<BusinessRuleViolationException>(() => todo.AddWorker(ownerId));
    }

    [Fact]
    public void AddWorker_OnSubtask_AllowsOwner()
    {
        // A subtask's in-work is per-user (everyone, owner included, opts in), so the owner-always-
        // worker rule does NOT apply to subtasks — the owner may hold a worker row and be counted.
        var ownerId = Guid.NewGuid();
        var parent = TodoItem.Create(ownerId, "Parent");
        var subtask = TodoItem.CreateSubtask(parent, ownerId, "child", null);

        subtask.AddWorker(ownerId);

        Assert.Contains(subtask.Workers, w => w.UserId == ownerId);
    }

    [Fact]
    public void AddWorker_WhenAlreadyWorker_ShouldThrow()
    {
        var ownerId = Guid.NewGuid();
        var workerId = Guid.NewGuid();
        var todo = TodoItem.Create(ownerId, "Task", isPublic: true);

        todo.AddWorker(workerId);

        Assert.Throws<BusinessRuleViolationException>(() => todo.AddWorker(workerId));
    }

    [Fact]
    public void AddWorker_WhenCapacityFull_ShouldThrow()
    {
        var ownerId = Guid.NewGuid();
        var worker1 = Guid.NewGuid();
        var worker2 = Guid.NewGuid();
        // RequiredWorkers = 2 → 1 slot for non-owner workers (owner occupies 1)
        var todo = TodoItem.Create(ownerId, "Task", isPublic: true, requiredWorkers: 2);

        todo.AddWorker(worker1);
        Assert.True(todo.IsCapacityFull);

        Assert.Throws<BusinessRuleViolationException>(() => todo.AddWorker(worker2));
    }

    [Fact]
    public void AddWorker_WithNoCapacitySet_ShouldAllowUnlimitedWorkers()
    {
        var ownerId = Guid.NewGuid();
        var todo = TodoItem.Create(ownerId, "Task", isPublic: true);
        Assert.False(todo.IsCapacityFull);

        for (var i = 0; i < 10; i++)
            todo.AddWorker(Guid.NewGuid());

        Assert.Equal(10, todo.Workers.Count);
        Assert.False(todo.IsCapacityFull);
    }

    // ─── RemoveWorker ─────────────────────────────────────────────────────────

    [Fact]
    public void RemoveWorker_ShouldRemoveWorkerAndFireLeftEvent()
    {
        var ownerId = Guid.NewGuid();
        var workerId = Guid.NewGuid();
        var todo = TodoItem.Create(ownerId, "Task", isPublic: true);
        todo.AddWorker(workerId);
        todo.ClearDomainEvents();

        todo.RemoveWorker(workerId);

        Assert.Empty(todo.Workers);
        Assert.Contains(todo.DomainEvents, e => e is TodoWorkerLeftDomainEvent ev && ev.WorkerUserId == workerId);
    }

    [Fact]
    public void RemoveWorker_WhenNotWorker_ShouldThrowEntityNotFound()
    {
        var ownerId = Guid.NewGuid();
        var todo = TodoItem.Create(ownerId, "Task", isPublic: true);

        Assert.Throws<EntityNotFoundException>(() => todo.RemoveWorker(Guid.NewGuid()));
    }

    // ─── IsCapacityFull ───────────────────────────────────────────────────────

    [Fact]
    public void IsCapacityFull_WithRequiredWorkers1_ShouldAlwaysBeFull()
    {
        // RequiredWorkers=1 means only owner → no slots for anyone else
        var ownerId = Guid.NewGuid();
        var todo = TodoItem.Create(ownerId, "Task", isPublic: true, requiredWorkers: 1);

        Assert.True(todo.IsCapacityFull);
    }

    [Fact]
    public void IsCapacityFull_WithRequiredWorkers3AndTwoWorkers_ShouldBeFull()
    {
        var ownerId = Guid.NewGuid();
        var todo = TodoItem.Create(ownerId, "Task", isPublic: true, requiredWorkers: 3);

        todo.AddWorker(Guid.NewGuid()); // 1st non-owner slot
        todo.AddWorker(Guid.NewGuid()); // 2nd non-owner slot

        Assert.True(todo.IsCapacityFull); // 2 workers + 1 owner = 3 = RequiredWorkers
    }

    // ─── SetRequiredWorkers ───────────────────────────────────────────────────

    [Fact]
    public void SetRequiredWorkers_ShouldUpdateValue()
    {
        var ownerId = Guid.NewGuid();
        var todo = TodoItem.Create(ownerId, "Task", isPublic: true);

        todo.SetRequiredWorkers(5, ownerId);

        Assert.Equal(5, todo.RequiredWorkers);
    }

    [Fact]
    public void SetRequiredWorkers_WithZero_ShouldThrow()
    {
        var ownerId = Guid.NewGuid();
        var todo = TodoItem.Create(ownerId, "Task", isPublic: true);

        Assert.Throws<InvalidValueObjectException>(() => todo.SetRequiredWorkers(0, ownerId));
    }

    [Fact]
    public void SetRequiredWorkers_WithNull_ShouldClearCapacity()
    {
        var ownerId = Guid.NewGuid();
        var todo = TodoItem.Create(ownerId, "Task", isPublic: true, requiredWorkers: 3);

        todo.SetRequiredWorkers(null, ownerId);

        Assert.Null(todo.RequiredWorkers);
        Assert.False(todo.IsCapacityFull);
    }

    [Fact]
    public void SetRequiredWorkers_WhenReducedBelowCurrentWorkers_ShouldEvictLIFO()
    {
        var ownerId = Guid.NewGuid();
        var todo = TodoItem.Create(ownerId, "Task", isPublic: true);

        var worker1 = Guid.NewGuid();
        var worker2 = Guid.NewGuid();
        var worker3 = Guid.NewGuid();

        todo.AddWorker(worker1);
        todo.AddWorker(worker2);
        todo.AddWorker(worker3); // most recently joined
        todo.ClearDomainEvents();

        // Reduce to 2 total (1 owner + 1 non-owner slot) → evict 2 most recent
        todo.SetRequiredWorkers(2, ownerId);

        Assert.Single(todo.Workers);
        Assert.Contains(todo.Workers, w => w.UserId == worker1); // earliest stays
        Assert.DoesNotContain(todo.Workers, w => w.UserId == worker2);
        Assert.DoesNotContain(todo.Workers, w => w.UserId == worker3);

        // Two RemovedEvents fired
        var removedEvents = todo.DomainEvents.OfType<TodoWorkerRemovedDomainEvent>().ToList();
        Assert.Equal(2, removedEvents.Count);
        Assert.Contains(removedEvents, e => e.WorkerUserId == worker2);
        Assert.Contains(removedEvents, e => e.WorkerUserId == worker3);
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public void SetRequiredWorkers_LegacyTimestampTie_DoesNotDependOnMaterializationOrder(bool reverse)
    {
        var owner = Guid.NewGuid();
        var todo = TodoItem.Create(owner, "Task", isPublic: true);
        var lower = Guid.Parse("00000000-0000-0000-0000-000000000001");
        var higher = Guid.Parse("00000000-0000-0000-0000-000000000002");
        var latest = Guid.NewGuid();
        todo.AddWorker(reverse ? higher : lower);
        todo.AddWorker(reverse ? lower : higher);
        todo.AddWorker(latest);
        var instant = new DateTime(2026, 12, 24, 10, 0, 0, DateTimeKind.Utc);
        foreach (var worker in todo.Workers)
            worker.JoinedAt = worker.UserId == latest ? instant.AddMicroseconds(1) : instant;
        todo.ClearDomainEvents();

        todo.SetRequiredWorkers(2, owner);

        Assert.Equal(lower, Assert.Single(todo.Workers).UserId);
        Assert.Equal(new[] { latest, higher },
            todo.DomainEvents.OfType<TodoWorkerRemovedDomainEvent>().Select(e => e.WorkerUserId));
    }

    [Fact]
    public void AddWorker_WhenClockGoesBackwards_AdvancesAtStoredPrecision()
    {
        var todo = TodoItem.Create(Guid.NewGuid(), "Task", isPublic: true);
        todo.AddWorker(Guid.NewGuid());
        var first = Assert.Single(todo.Workers);
        first.JoinedAt = DateTime.UtcNow.AddMinutes(5);
        var next = Guid.NewGuid();
        todo.AddWorker(next);

        Assert.Equal(first.JoinedAt.AddMicroseconds(1), todo.Workers.Single(w => w.UserId == next).JoinedAt);
    }

    [Fact]
    public void SetRequiredWorkers_WithSharedWith_ShouldEnforceUpperBound_PrivateTask()
    {
        var ownerId = Guid.NewGuid();
        var friendId = Guid.NewGuid();
        var todo = TodoItem.Create(ownerId, "Task", sharedWithUserIds: new[] { friendId });

        Assert.Throws<InvalidValueObjectException>(() => todo.SetRequiredWorkers(3, ownerId));
        todo.SetRequiredWorkers(2, ownerId);
        Assert.Equal(2, todo.RequiredWorkers);
    }

    [Fact]
    public void SetRequiredWorkers_WithSharedWith_ShouldEnforceUpperBound_PublicTask()
    {
        var ownerId = Guid.NewGuid();
        var friendId = Guid.NewGuid();
        // public task shared with 1 friend → same upper bound: owner + 1 = 2
        var todo = TodoItem.Create(ownerId, "Task", isPublic: true, sharedWithUserIds: new[] { friendId });

        Assert.Throws<InvalidValueObjectException>(() => todo.SetRequiredWorkers(3, ownerId));
        todo.SetRequiredWorkers(2, ownerId);
        Assert.Equal(2, todo.RequiredWorkers);
    }

    [Fact]
    public void SetRequiredWorkers_PublicWithNoSharedWith_ShouldAllowAnyCapacity()
    {
        var ownerId = Guid.NewGuid();
        var todo = TodoItem.Create(ownerId, "Task", isPublic: true);

        todo.SetRequiredWorkers(100, ownerId);
        Assert.Equal(100, todo.RequiredWorkers);
    }

    // ─── SetSharedWith / SetPublic worker cleanup ─────────────────────────────

    [Fact]
    public void SetSharedWith_ShouldEvictWorkersWhoLoseAccess()
    {
        var ownerId = Guid.NewGuid();
        var friend1 = Guid.NewGuid();
        var friend2 = Guid.NewGuid();
        // Frozen public circle contains both friends so both can join
        var todo = TodoItem.Create(ownerId, "Task", isPublic: true,
            sharedWithUserIds: new[] { friend1, friend2 }, allFriendsSnapshotAt: DateTime.UtcNow);

        todo.AddWorker(friend1);
        todo.AddWorker(friend2);
        todo.ClearDomainEvents();

        // Reduce SharedWith to friend1 only → friend2 loses access and is evicted
        todo.SetSharedWith(new[] { friend1 }, ownerId);

        Assert.Contains(todo.Workers, w => w.UserId == friend1);
        Assert.DoesNotContain(todo.Workers, w => w.UserId == friend2);

        var removedEvents = todo.DomainEvents.OfType<TodoWorkerRemovedDomainEvent>().ToList();
        Assert.Single(removedEvents);
        Assert.Equal(friend2, removedEvents[0].WorkerUserId);
    }

    [Fact]
    public void SetPublic_ToFalse_ShouldEvictWorkersNotInSharedWith()
    {
        var ownerId = Guid.NewGuid();
        var sharedUser = Guid.NewGuid();
        var publicWorker = Guid.NewGuid(); // joined only via public access
        // Task is public AND explicitly shares sharedUser
        var todo = TodoItem.Create(ownerId, "Task", isPublic: true,
            sharedWithUserIds: new[] { sharedUser });

        todo.AddWorker(sharedUser);
        todo.AddWorker(publicWorker);
        todo.ClearDomainEvents();

        // Making non-public: only sharedWith users stay as workers
        todo.SetPublic(false, ownerId);

        // publicWorker is not in SharedWith → evicted
        Assert.DoesNotContain(todo.Workers, w => w.UserId == publicWorker);
        // sharedUser is in SharedWith → stays
        Assert.Contains(todo.Workers, w => w.UserId == sharedUser);

        var removedEvents = todo.DomainEvents.OfType<TodoWorkerRemovedDomainEvent>().ToList();
        Assert.Single(removedEvents);
        Assert.Equal(publicWorker, removedEvents[0].WorkerUserId);
    }

    [Fact]
    public void SetPublic_ToTrue_ShouldNotEvictAnyWorkers()
    {
        var ownerId = Guid.NewGuid();
        var friend = Guid.NewGuid();
        var todo = TodoItem.Create(ownerId, "Task", isPublic: true);
        todo.AddWorker(friend);
        todo.ClearDomainEvents();

        todo.SetPublic(true, ownerId); // no-op on public->public

        Assert.Contains(todo.Workers, w => w.UserId == friend);
        Assert.DoesNotContain(todo.DomainEvents, e => e is TodoWorkerRemovedDomainEvent);
    }

    [Fact]
    public void SetSharedWith_OnSubtask_KeepsOwnerWorkerRow()
    {
        // A subtask's "in work" is per-user and the OWNER may hold a worker row (unlike a normal
        // task). Re-syncing the subtask's inherited shares from the parent must NOT evict the
        // owner — a share/visibility change never removes the owner's own access. Regression: the
        // owner's "in work" status was dropped whenever the parent task was edited.
        var ownerId = Guid.NewGuid();
        var friend = Guid.NewGuid();
        var parent = TodoItem.Create(ownerId, "Parent", sharedWithUserIds: new[] { friend });
        var subtask = TodoItem.CreateSubtask(parent, ownerId, "Step", null);

        subtask.AddWorker(ownerId);   // owner marks the subtask "in work"
        subtask.AddWorker(friend);
        subtask.ClearDomainEvents();

        // Re-sync shares (as SyncInheritedFromParent does on a parent edit).
        subtask.SetSharedWith(new[] { friend }, ownerId);

        Assert.Contains(subtask.Workers, w => w.UserId == ownerId);
        Assert.Contains(subtask.Workers, w => w.UserId == friend);
        Assert.DoesNotContain(subtask.DomainEvents, e => e is TodoWorkerRemovedDomainEvent);
    }
}
