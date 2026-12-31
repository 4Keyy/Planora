using Planora.Todo.Application.Features.Focus;

namespace Planora.Todo.Infrastructure.Persistence.Repositories;

/// <summary>Use the timer owner lock through the commit of both task and journal changes.</summary>
public sealed class FocusLifecycle(TodoDbContext db, TimeProvider clock) : IFocusLifecycle
{
    public Task SaveHiddenTaskAsync(Guid owner, Guid taskId, CancellationToken token) =>
        Save(owner, () => HideAsync(owner, taskId, token), token);

    public Task SaveDeletedTaskAsync(Guid owner, Guid taskId, CancellationToken token) =>
        Save(owner, () => RemoveTaskAsync(owner, taskId, token), token);

    public Task SaveDeletedOwnerAsync(Guid owner, CancellationToken token) =>
        Save(owner, () => RemoveOwnerAsync(owner, token), token);

    private async Task Save(Guid owner, Func<Task> stage, CancellationToken token)
    {
        if (!db.Database.IsNpgsql())
        {
            await stage();
            await db.SaveChangesAsync(token);
            return;
        }

        await db.Database.CreateExecutionStrategy().ExecuteAsync(async () =>
        {
            // A retry starts over with fresh journal state, preserving the caller's pending
            // task, preference and outbox writes until the entire transaction has committed.
            foreach (var entry in db.ChangeTracker.Entries().Where(e => e.Entity is FocusJournal or FocusPlan or
                FocusPlanItem or FocusSession or FocusInterval or FocusReceipt or ErasedFocusOwner).ToArray())
                entry.State = EntityState.Detached;
            await using var tx = await db.Database.BeginTransactionAsync(token);
            await db.Database.ExecuteSqlInterpolatedAsync(
                $"SELECT pg_advisory_xact_lock(hashtextextended({owner.ToString("D")}, 5610182))", token);
            await stage();
            await db.SaveChangesAsync(acceptAllChangesOnSuccess: false, token);
            await tx.CommitAsync(token);
            db.ChangeTracker.AcceptAllChanges();
        });
    }

    private async Task HideAsync(Guid owner, Guid taskId, CancellationToken token)
    {
        var active = await db.Set<FocusSession>().AsTracking().SingleOrDefaultAsync(
            s => s.OpenOwnerId == owner && s.TaskId == taskId, token);
        if (active == null) return;
        var now = FocusJournalStore.Now(clock);
        if (active.RunningSinceUtc >= now || active.StartedAtUtc > now)
            active.AbandonPending(now);
        else if (active.CloseSegment(now, stop: true) is FocusInterval interval)
            db.Add(interval);
        await Advance(owner, now, token);
    }

    private async Task RemoveTaskAsync(Guid owner, Guid taskId, CancellationToken token)
    {
        var sessions = await db.Set<FocusSession>().AsTracking()
            .Where(s => s.OwnerId == owner && s.TaskId == taskId).ToListAsync(token);
        var plan = await db.Set<FocusPlan>().AsTracking().SingleOrDefaultAsync(p => p.OwnerId == owner &&
            db.Set<FocusPlanItem>().Any(item => item.PlanId == p.Id && item.TaskId == taskId), token);
        if (sessions.Count == 0 && plan == null) return;
        db.RemoveRange(sessions);
        if (plan != null) db.Remove(plan);
        await Advance(owner, FocusJournalStore.Now(clock), token);
    }

    private async Task RemoveOwnerAsync(Guid owner, CancellationToken token)
    {
        if (!await db.Set<ErasedFocusOwner>().AsNoTracking().AnyAsync(m => m.OwnerId == owner, token))
            db.Add(new ErasedFocusOwner { OwnerId = owner });
        var journal = await db.Set<FocusJournal>().AsTracking().SingleOrDefaultAsync(j => j.OwnerId == owner, token);
        if (journal != null) db.Remove(journal);
    }

    private async Task Advance(Guid owner, DateTime now, CancellationToken token)
    {
        var journal = await db.Set<FocusJournal>().AsTracking().SingleAsync(j => j.OwnerId == owner, token);
        journal.Revision++;
        if (now > journal.LastCommandUtc) journal.LastCommandUtc = now;
    }
}
