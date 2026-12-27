using System.Data.Common;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Diagnostics;
using Microsoft.Extensions.Logging.Abstractions;
using Planora.BuildingBlocks.Application.Messaging.Events;
using Planora.Collaboration.Application.Features.IntegrationEvents;
using Planora.Collaboration.Infrastructure.Persistence;
using Planora.Collaboration.Infrastructure.Persistence.Repositories;
using Planora.UnitTests.BuildingBlocks.Retention.Postgres;
using Planora.UnitTests.Services.Infrastructure;

namespace Planora.UnitTests.Services.CollaborationApi.Infrastructure;

[Trait("TestType", "Integration")]
public sealed class ActivityReplayPostgresTests
{
    [PostgresFact]
    public async Task TaskCreated_ConcurrentCopies_AppendOneCreation()
    {
        await using var database = await TemporaryDatabase.CreateAsync();
        await using var check = new CollaborationDbContext(database.Options<CollaborationDbContext>());
        await CollaborationDatabaseStartup.EnsureReadyAsync(check, NullLogger.Instance, CancellationToken.None);
        var creation = new TaskCreatedIntegrationEvent(Guid.NewGuid(), Guid.NewGuid(), "Owner", null);
        await Task.WhenAll(CreateAsync(database, creation), CreateAsync(database, creation));
        var row = Assert.Single(await check.Comments.AsNoTracking().ToListAsync());
        Assert.Equal(creation.TaskId, row.TaskId);
        Assert.True(row.IsSystemComment);
        Assert.Equal("Owner created the task", row.Content);
    }

    [PostgresFact]
    public async Task TaskCreated_AfterOwnerErasure_DoesNotPublishTheDeletedName()
    {
        await using var database = await TemporaryDatabase.CreateAsync();
        await using var check = new CollaborationDbContext(database.Options<CollaborationDbContext>());
        await CollaborationDatabaseStartup.EnsureReadyAsync(check, NullLogger.Instance, CancellationToken.None);
        var creation = new TaskCreatedIntegrationEvent(Guid.NewGuid(), Guid.NewGuid(), "Former owner", null);
        await new UserDeletedEventConsumer(new CommentRepository(check), NullLogger<UserDeletedEventConsumer>.Instance)
            .HandleAsync(new UserDeletedIntegrationEvent(creation.OwnerId, "synthetic@example.test"), CancellationToken.None);
        await CreateAsync(database, creation);
        Assert.Empty(await check.Comments.AsNoTracking().ToListAsync());
    }

    [PostgresFact]
    public async Task SubtaskActivity_RedeliveryBeforeInboxReceipt_KeepsDistinctTransitionsOnly()
    {
        await using var database = await TemporaryDatabase.CreateAsync();
        await using var check = new CollaborationDbContext(database.Options<CollaborationDbContext>());
        await CollaborationDatabaseStartup.EnsureReadyAsync(check, NullLogger.Instance, CancellationToken.None);
        var parent = Guid.NewGuid();
        var child = Guid.NewGuid();
        var actor = Guid.NewGuid();
        TaskActivityIntegrationEvent Transition() =>
            new(parent, actor, "Editor", TaskActivityType.SubtaskCompleted, "Same", child);

        var first = Transition();
        await ApplyAsync(database, first);
        // Handler committed, but the bus did not persist its receipt before the process stopped.
        await ApplyAsync(database, first);
        await ApplyAsync(database, Transition());

        var rows = await check.Comments.AsNoTracking().ToListAsync();
        Assert.Equal(2, rows.Count);
        Assert.All(rows, row => Assert.Equal(child, row.SourceSubtaskId));
    }

    [PostgresFact]
    public async Task Erasure_RedactsOnlyLinkedSystemActors_IncludingRetainedActivity()
    {
        await using var database = await TemporaryDatabase.CreateAsync();
        await using var db = new CollaborationDbContext(database.Options<CollaborationDbContext>());
        await CollaborationDatabaseStartup.EnsureReadyAsync(db, NullLogger.Instance, CancellationToken.None);
        var task = Guid.NewGuid();
        var actor = Guid.NewGuid();
        const string name = "Renée 🎻";
        var creation = new TaskCreatedIntegrationEvent(task, actor, name, null);
        var child = Guid.NewGuid();
        var activity = new TaskActivityIntegrationEvent(task, actor, name,
            TaskActivityType.SubtaskCompleted, "Review: design", child);
        await CreateAsync(database, creation);
        await ApplyAsync(database, activity);
        await ApplyAsync(database, new TaskActivityIntegrationEvent(task, Guid.NewGuid(), name, TaskActivityType.Left));

        var repository = new CommentRepository(db);
        var legacy = Planora.Collaboration.Domain.Entities.Comment.CreateSystem(task, $"{name} started working on the task");
        db.Comments.Add(legacy);
        await repository.SoftDeleteSubtaskActivityAsync(task, child, Guid.NewGuid());
        await db.SaveChangesAsync();
        db.ChangeTracker.Clear();

        Assert.Equal(2, await repository.EraseAccountCommentsAsync(actor));
        Assert.Equal(0, await repository.EraseAccountCommentsAsync(actor));
        await ApplyAsync(database, activity);
        await CreateAsync(database, creation);

        var rows = await db.Comments.IgnoreQueryFilters().AsNoTracking().ToListAsync();
        Assert.Equal(4, rows.Count);
        Assert.Contains(rows, row => row.Content == "Someone created the task" && !row.IsDeleted);
        Assert.Contains(rows, row => row.Content == "Someone completed a subtask: Review: design" &&
            row.SourceSubtaskId == child && row.IsDeleted);
        Assert.Contains(rows, row => row.Content == $"{name} left the task");
        Assert.Contains(rows, row => row.Id == legacy.Id && row.Content == legacy.Content);
        Assert.All(rows, row => Assert.Equal(Guid.Empty, row.AuthorId));
        Assert.DoesNotContain(rows, row => row.SystemActorId == actor);
        Assert.All(rows.Where(row => row.SystemActorId == null), row => Assert.Null(row.SystemActorNameLength));
    }

    [PostgresFact]
    public async Task LateActivity_AfterErasure_MustNotReintroduceActorName()
    {
        await using var database = await TemporaryDatabase.CreateAsync();
        await using var check = new CollaborationDbContext(database.Options<CollaborationDbContext>());
        await CollaborationDatabaseStartup.EnsureReadyAsync(check, NullLogger.Instance, CancellationToken.None);
        var actor = Guid.NewGuid();
        var parent = Guid.NewGuid();
        var late = new TaskActivityIntegrationEvent(parent, actor, "Former actor", TaskActivityType.SubtaskCompleted,
            "Same", Guid.NewGuid());
        var other = new TaskActivityIntegrationEvent(parent, Guid.NewGuid(), "Current actor",
            TaskActivityType.SubtaskCompleted, "Same", Guid.NewGuid());
        await new UserDeletedEventConsumer(new CommentRepository(check), NullLogger<UserDeletedEventConsumer>.Instance)
            .HandleAsync(new UserDeletedIntegrationEvent(actor, "synthetic@example.test"), CancellationToken.None);

        await ApplyAsync(database, late);
        await ApplyAsync(database, other);

        var rows = await check.Comments.AsNoTracking().Where(c => !c.IsDeleted).ToListAsync();
        Assert.Contains(rows, row => row.Content.Contains("Current actor", StringComparison.Ordinal));
        Assert.DoesNotContain(rows, row => row.Content.Contains("Former actor", StringComparison.Ordinal));
    }

    [VersionedPostgresTheory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task ActivityDuringErasure_WaitsForTheOutcomeBeforeCheckingTheReceipt(bool commit)
    {
        await using var database = await TemporaryDatabase.CreateAsync();
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(20));
        var token = timeout.Token;
        await using var check = new CollaborationDbContext(database.Options<CollaborationDbContext>());
        await CollaborationDatabaseStartup.EnsureReadyAsync(check, NullLogger.Instance, token);
        var gate = new PauseCommit(commit);
        var options = new DbContextOptionsBuilder<CollaborationDbContext>(database.Options<CollaborationDbContext>())
            .AddInterceptors(gate).Options;
        await using var cleanup = new CollaborationDbContext(options);
        var actor = Guid.NewGuid();
        var activity = new TaskActivityIntegrationEvent(Guid.NewGuid(), actor, "Former actor", TaskActivityType.Left);
        var erase = new CommentRepository(cleanup).EraseAccountCommentsAsync(actor, token);
        Task? append = null;
        try
        {
            var blocker = await gate.Entered.Task.WaitAsync(token);
            append = ApplyAsync(database, activity, token);
            while (!await check.Database.SqlQuery<bool>($"""
                SELECT EXISTS (SELECT 1 FROM pg_catalog.pg_stat_activity
                    WHERE datname = current_database() AND {blocker} = ANY(pg_catalog.pg_blocking_pids(pid))) AS "Value"
                """).SingleAsync(token))
            {
                Assert.False(append.IsCompleted);
                await Task.Delay(25, token);
            }
        }
        finally
        {
            gate.Resume.TrySetResult();
            try
            {
                if (commit) await erase;
                else await Assert.ThrowsAsync<RejectedCommitException>(() => erase);
            }
            finally
            {
                if (append is not null) await append;
            }
        }
        Assert.Equal(commit, await check.InboxMessages.AnyAsync(token));
        var stored = await check.Comments.AsNoTracking().SingleOrDefaultAsync(token);
        if (commit) Assert.Null(stored);
        else Assert.Equal("Former actor left the task", stored?.Content);
    }

    private static async Task CreateAsync(TemporaryDatabase database, TaskCreatedIntegrationEvent creation)
    {
        await using var db = new CollaborationDbContext(database.Options<CollaborationDbContext>());
        var timeline = new BranchTimeline(db, new CommentRepository(db), new CollaborationUnitOfWork(db));
        await new TaskCreatedEventConsumer(timeline, NullLogger<TaskCreatedEventConsumer>.Instance)
            .HandleAsync(creation, CancellationToken.None);
    }

    private static async Task ApplyAsync(TemporaryDatabase database, TaskActivityIntegrationEvent activity,
        CancellationToken token = default)
    {
        await using var db = new CollaborationDbContext(database.Options<CollaborationDbContext>());
        var timeline = new BranchTimeline(db, new CommentRepository(db), new CollaborationUnitOfWork(db));
        await new TaskActivityEventConsumer(timeline, NullLogger<TaskActivityEventConsumer>.Instance)
            .HandleAsync(activity, token);
    }

    private sealed class RejectedCommitException : Exception;

    private sealed class PauseCommit(bool commit) : DbTransactionInterceptor
    {
        public TaskCompletionSource<int> Entered { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);
        public TaskCompletionSource Resume { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);

        public override async ValueTask<InterceptionResult> TransactionCommittingAsync(DbTransaction transaction,
            TransactionEventData eventData, InterceptionResult result, CancellationToken cancellationToken = default)
        {
            Entered.TrySetResult(((Npgsql.NpgsqlConnection)transaction.Connection!).ProcessID);
            await Resume.Task.WaitAsync(cancellationToken);
            if (!commit) throw new RejectedCommitException();
            return result;
        }
    }
}
