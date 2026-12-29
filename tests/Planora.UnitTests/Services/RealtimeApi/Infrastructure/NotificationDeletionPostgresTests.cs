using System.Data.Common;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Diagnostics;
using Microsoft.Extensions.Logging.Abstractions;
using Moq;
using Planora.BuildingBlocks.Application.Messaging;
using Planora.BuildingBlocks.Application.Messaging.Events;
using Planora.Realtime.Application.Features.IntegrationEvents;
using Planora.Realtime.Application.Handlers;
using Planora.Realtime.Application.Interfaces;
using Planora.Realtime.Application.Response;
using Planora.Realtime.Domain.Entities;
using Planora.Realtime.Infrastructure.Persistence;
using Planora.Realtime.Infrastructure.Services;
using Planora.UnitTests.BuildingBlocks.Retention.Postgres;

namespace Planora.UnitTests.Services.RealtimeApi.Infrastructure;

[Trait("TestType", "Integration")]
public sealed class NotificationDeletionPostgresTests
{
    [PostgresFact]
    public async Task SubtaskDeletion_OnlyRemovesLinkedRowsAndRefusesLateDeliveryForThatPair()
    {
        await using var database = await TemporaryDatabase.CreateAsync();
        await MigrateAsync(database);
        var parent = Guid.NewGuid();
        var child = Guid.NewGuid();
        var user = Guid.NewGuid();
        NotificationEvent Activity(Guid task, Guid? source) =>
            new(user, "Added", "Same title", NotificationType.SubtaskAdded, task, Guid.NewGuid(), source);

        var removed = Activity(parent, child);
        var pending = Activity(parent, child);
        var sibling = Activity(parent, Guid.NewGuid());
        var otherParent = Activity(Guid.NewGuid(), child);
        var legacy = Activity(parent, null);
        NotificationEvent Reply(Guid? source) =>
            new(user, "Reply", "Reply", NotificationType.CommentReply, parent, Guid.NewGuid(), source);
        var directReply = Reply(child);
        var keep = new[] { sibling, otherParent, legacy, Event(user, parent), Reply(null) };
        foreach (var item in keep.Append(removed).Append(directReply))
            await DeliverAsync(database, item, Mock.Of<INotificationService>());

        await using var db = NewContext(database);
        var store = Store(db);
        var dispatch = await store.PreparePushAsync(new Notification(pending.UserId, pending.Title, pending.Message,
            pending.Type, pending.OccurredOn, pending.Id, pending.TaskId, pending.ActorId, pending.SourceSubtaskId));
        Assert.NotNull(dispatch);
        Assert.Equal(0, await store.DeleteBySubtaskAsync(parent, Guid.Empty));
        Assert.Equal(0, await store.DeleteBySubtaskAsync(Guid.Empty, child));
        var deletion = new SubtaskDeletedIntegrationEvent(parent, child, Guid.NewGuid(), "Same title");
        var handler = new SubtaskDeletedNotificationCleanupHandler(store,
            NullLogger<SubtaskDeletedNotificationCleanupHandler>.Instance);
        await handler.HandleAsync(deletion);
        await handler.HandleAsync(deletion);
        await store.CompletePushAsync(dispatch.Id, dispatch.UserId);

        var late = new Mock<INotificationService>(MockBehavior.Strict);
        await DeliverAsync(database, removed, late.Object);
        await DeliverAsync(database, directReply, late.Object);
        await DeliverAsync(database, Reply(child), late.Object);
        await DeliverAsync(database, pending, late.Object);
        await DeliverAsync(database, Activity(parent, child), late.Object);
        var anotherUser = Activity(parent, child);
        anotherUser.UserId = Guid.NewGuid();
        await DeliverAsync(database, anotherUser, late.Object);
        late.VerifyNoOtherCalls();

        var rows = await db.Notifications.IgnoreQueryFilters().AsNoTracking().ToListAsync();
        Assert.Equal(keep.Select(item => item.Id).Order(), rows.Select(row => row.SourceEventId).Order());
        Assert.Equal(rows.Select(row => row.Id).Order(),
            (await db.NotificationDeliveries.Select(delivery => delivery.NotificationId).ToListAsync()).Order());
        Assert.NotNull(await store.PreparePushAsync(new Notification(user, "Added", "Same title",
            NotificationType.SubtaskAdded, DateTime.UtcNow, Guid.NewGuid(), parent, Guid.NewGuid(), sibling.SourceSubtaskId)));
    }

    [PostgresFact]
    public async Task RecipientCleanupDuringSend_LateCompletionAndRedeliveryCannotRestoreDispatch()
    {
        await using var database = await TemporaryDatabase.CreateAsync();
        await MigrateAsync(database);
        var evt = Event(Guid.NewGuid(), Guid.NewGuid());
        var other = Event(Guid.NewGuid(), evt.TaskId);
        await DeliverAsync(database, other, Mock.Of<INotificationService>());
        var push = new Mock<INotificationService>();
        push.Setup(p => p.SendToUserAsync(It.IsAny<NotificationPayload>(), It.IsAny<CancellationToken>()))
            .Returns(async (NotificationPayload payload, CancellationToken token) =>
            {
                await using var db = NewContext(database);
                var pending = await db.NotificationDeliveries.AsNoTracking()
                    .SingleAsync(d => d.NotificationId == payload.Id, token);
                Assert.Null(pending.DeliveredAtUtc);
                var cleanup = new UserDeletedNotificationCleanupHandler(Store(db),
                    NullLogger<UserDeletedNotificationCleanupHandler>.Instance);
                var deletion = new UserDeletedIntegrationEvent(evt.UserId, "synthetic@example.test");
                await cleanup.HandleAsync(deletion, token);
                await cleanup.HandleAsync(deletion, token);
            });

        // The first send is already in flight and can complete after the cleanup commits.
        await DeliverAsync(database, evt, push.Object);
        await DeliverAsync(database, evt, push.Object);
        await DeliverAsync(database, Event(evt.UserId, evt.TaskId), push.Object);
        Assert.Single(push.Invocations);
        await using var check = NewContext(database);
        var survivor = await check.Notifications.IgnoreQueryFilters().SingleAsync();
        Assert.Equal(other.Id, survivor.SourceEventId);
        Assert.Equal(survivor.Id, (await check.NotificationDeliveries.SingleAsync()).NotificationId);
        var read = new NotificationReadStore(check);
        Assert.Equal(0, (await read.GetSummaryAsync(evt.UserId)).TotalUnread);
        Assert.Equal(1, (await read.GetSummaryAsync(other.UserId)).TotalUnread);
    }

    [PostgresFact]
    public async Task TimeoutAfterReplayCommit_RecipientDeletedBeforeVerification_NeverSendsOrResurrects()
    {
        await using var database = await TemporaryDatabase.CreateAsync();
        await MigrateAsync(database);
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(20));
        var token = timeout.Token;
        var evt = Event(Guid.NewGuid(), Guid.NewGuid());
        var push = new Mock<INotificationService>(MockBehavior.Strict);
        await using (var seed = NewContext(database))
        {
            var pending = new Notification(evt.UserId, evt.Title, evt.Message, evt.Type,
                evt.OccurredOn, evt.Id, evt.TaskId);
            Assert.NotNull(await Store(seed).PreparePushAsync(pending, token));
        }

        var failure = new CommitTimeout(afterCommit: true, async () =>
        {
            await using var cleanup = NewContext(database);
            Assert.Equal(1, await Store(cleanup).DeleteByUserIdAsync(evt.UserId, token));
        });
        var options = new DbContextOptionsBuilder<RealtimeDbContext>(database.Options<RealtimeDbContext>())
            .AddInterceptors(failure).Options;
        await using var db = new RealtimeDbContext(options, Mock.Of<IDomainEventDispatcher>());
        var handler = Handler(db, evt, push.Object);
        await handler.HandleAsync(evt, token);
        Assert.True(failure.Triggered);
        await DeliverAsync(database, evt, push.Object);
        await DeliverAsync(database, Event(evt.UserId), push.Object);
        push.VerifyNoOtherCalls();

        await using var check = NewContext(database);
        Assert.Empty(await check.Notifications.IgnoreQueryFilters().ToListAsync(token));
        Assert.Empty(await check.NotificationDeliveries.ToListAsync(token));
        Assert.Equal(0, (await new NotificationReadStore(check).GetSummaryAsync(evt.UserId, token)).TotalUnread);
    }

    [PostgresFact]
    public async Task CancellationDuringSend_LeavesCommittedPendingRowAndRetriesWithCurrentReadState()
    {
        await using var database = await TemporaryDatabase.CreateAsync();
        await MigrateAsync(database);
        using var stop = new CancellationTokenSource(TimeSpan.FromSeconds(20));
        var evt = Event(Guid.NewGuid(), Guid.NewGuid());
        var push = new Mock<INotificationService>();
        push.Setup(p => p.SendToUserAsync(It.IsAny<NotificationPayload>(), stop.Token))
            .Returns(async (NotificationPayload payload, CancellationToken token) =>
            {
                await using var observer = NewContext(database);
                var stored = await observer.Notifications.AsNoTracking().SingleAsync(token);
                Assert.Equal(evt.Id, stored.SourceEventId);
                Assert.Equal(payload.Id, stored.Id);
                Assert.False(payload.IsReplay);
                Assert.False(payload.IsRead);
                var delivery = await observer.NotificationDeliveries.AsNoTracking().SingleAsync(token);
                Assert.Equal(payload.Id, delivery.NotificationId);
                Assert.Null(delivery.DeliveredAtUtc);
                Assert.Equal(1, delivery.AttemptCount);
                stop.Cancel();
                token.ThrowIfCancellationRequested();
            });
        await using (var db = NewContext(database))
        {
            var handler = Handler(db, evt, push.Object);
            await Assert.ThrowsAnyAsync<OperationCanceledException>(() => handler.HandleAsync(evt, stop.Token));
        }
        var first = Assert.IsType<NotificationPayload>(Assert.Single(push.Invocations).Arguments[0]);
        await using var check = NewContext(database);
        var read = new NotificationReadStore(check);
        Assert.Equal(1, (await read.GetSummaryAsync(evt.UserId)).TotalUnread);
        Assert.Equal(0, (await read.MarkReadAsync(evt.UserId, false, null, [first.Id])).TotalUnread);
        var retry = new Mock<INotificationService>();
        await DeliverAsync(database, evt, retry.Object);
        await DeliverAsync(database, evt, retry.Object);
        var replay = Assert.IsType<NotificationPayload>(Assert.Single(retry.Invocations).Arguments[0]);
        Assert.Equal(first.Id, replay.Id);
        Assert.True(replay.IsReplay);
        Assert.True(replay.IsRead);
        Assert.Equal(0, (await read.GetSummaryAsync(evt.UserId)).TotalUnread);
        var completed = await check.NotificationDeliveries.AsNoTracking().SingleAsync();
        Assert.Equal(2, completed.AttemptCount);
        Assert.NotNull(completed.DeliveredAtUtc);
    }

    [PostgresFact]
    public Task TimeoutBeforeCommit_RetriesOnlyRolledBackReservations() =>
        CheckCommitTimeoutAsync(afterCommit: false);

    [PostgresFact]
    public Task TimeoutAfterCommit_DoesNotReserveAnotherAttempt() =>
        CheckCommitTimeoutAsync(afterCommit: true);

    private static async Task CheckCommitTimeoutAsync(bool afterCommit)
    {
        await using var database = await TemporaryDatabase.CreateAsync();
        await MigrateAsync(database);
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(20));
        var evt = Event(Guid.NewGuid(), Guid.NewGuid());
        var sent = new List<NotificationPayload>();
        var push = new Mock<INotificationService>();
        push.Setup(p => p.SendToUserAsync(It.IsAny<NotificationPayload>(), It.IsAny<CancellationToken>()))
            .Callback<NotificationPayload, CancellationToken>((payload, _) => sent.Add(payload))
            .Returns(() => sent.Count == 1 ? Task.FromException(new IOException("SignalR down")) : Task.CompletedTask);

        async Task DispatchAsync(CommitTimeout failure)
        {
            var options = new DbContextOptionsBuilder<RealtimeDbContext>(database.Options<RealtimeDbContext>())
                .AddInterceptors(failure).Options;
            await using var db = new RealtimeDbContext(options, Mock.Of<IDomainEventDispatcher>());
            var handler = Handler(db, evt, push.Object);
            await handler.HandleAsync(evt, timeout.Token);
        }

        var first = new CommitTimeout(afterCommit);
        await Assert.ThrowsAsync<IOException>(() => DispatchAsync(first));
        Assert.True(first.Triggered);
        var replay = new CommitTimeout(afterCommit);
        await DispatchAsync(replay);
        Assert.True(replay.Triggered);
        await DeliverAsync(database, evt, push.Object);
        Assert.Equal(2, sent.Count);
        Assert.False(sent[0].IsReplay);
        Assert.True(sent[1].IsReplay);
        Assert.Equal(sent[0].Id, sent[1].Id);
        await using var check = NewContext(database);
        Assert.Equal(sent[0].Id, (await check.Notifications.SingleAsync(timeout.Token)).Id);
        var delivery = await check.NotificationDeliveries.SingleAsync(timeout.Token);
        Assert.Equal(sent[0].Id, delivery.NotificationId);
        Assert.NotNull(delivery.DeliveredAtUtc);
        Assert.Equal(2, delivery.AttemptCount);
    }

    [PostgresFact]
    public async Task TimeoutAfterCommit_OtherConsumerFinishedBeforeVerification_SuppressesStalePush()
    {
        await using var database = await TemporaryDatabase.CreateAsync();
        await MigrateAsync(database);
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(20));
        var evt = Event(Guid.NewGuid(), Guid.NewGuid());
        var push = new Mock<INotificationService>();
        var failure = new CommitTimeout(afterCommit: true, () => DeliverAsync(database, evt, push.Object));
        var options = new DbContextOptionsBuilder<RealtimeDbContext>(database.Options<RealtimeDbContext>())
            .AddInterceptors(failure).Options;
        await using var db = new RealtimeDbContext(options, Mock.Of<IDomainEventDispatcher>());
        var handler = Handler(db, evt, push.Object);

        await handler.HandleAsync(evt, timeout.Token);

        Assert.True(failure.Triggered);
        await using var check = NewContext(database);
        var delivery = await check.NotificationDeliveries.SingleAsync(timeout.Token);
        Assert.Equal(2, delivery.AttemptCount);
        Assert.NotNull(delivery.DeliveredAtUtc);
        var sent = Assert.IsType<NotificationPayload>(Assert.Single(push.Invocations).Arguments[0]);
        Assert.True(sent.IsReplay);
        Assert.Equal(delivery.NotificationId, sent.Id);
    }

    [PostgresFact]
    public async Task CrashBeforeSend_ResumesOnlyPendingLogForOriginalScope()
    {
        await using var database = await TemporaryDatabase.CreateAsync();
        await MigrateAsync(database);
        var recipient = Guid.NewGuid();
        var task = Guid.NewGuid();
        var evt = Event(recipient, task);
        Notification Original(Guid user, Guid branch) =>
            new(user, "Stored", "Original body", evt.Type, evt.OccurredOn, evt.Id, branch);
        var first = Original(recipient, task);
        await using (var db = NewContext(database))
            Assert.NotNull(await Store(db).PreparePushAsync(first));

        await using (var db = NewContext(database))
        {
            var store = Store(db);
            Assert.Null(await store.PreparePushAsync(Original(Guid.NewGuid(), task)));
            Assert.Null(await store.PreparePushAsync(Original(recipient, Guid.NewGuid())));
            await store.CompletePushAsync(first.Id, Guid.NewGuid());
        }
        var push = new Mock<INotificationService>();
        await DeliverAsync(database, evt, push.Object);
        push.Verify(service => service.SendToUserAsync(It.Is<NotificationPayload>(n =>
            n.IsReplay && n.Id == first.Id && n.Message == first.Message && n.UserId == recipient),
            It.IsAny<CancellationToken>()), Times.Once);
        await using var check = NewContext(database);
        var delivery = await check.NotificationDeliveries.SingleAsync();
        Assert.Equal(2, delivery.AttemptCount);
        Assert.NotNull(delivery.DeliveredAtUtc);
        // Legacy rows and rows whose completed delivery aged out must remain silent.
        await check.NotificationDeliveries.ExecuteDeleteAsync();
        await DeliverAsync(database, evt, push.Object);
        Assert.Single(push.Invocations);
        Assert.Empty(await check.NotificationDeliveries.ToListAsync());
    }

    [PostgresFact]
    public async Task AcceptanceWriteFailure_RedeliveryUsesOriginalIdThenClosesDispatch()
    {
        await using var database = await TemporaryDatabase.CreateAsync();
        await MigrateAsync(database);
        var evt = Event(Guid.NewGuid(), Guid.NewGuid());
        var push = new Mock<INotificationService>();
        await using var db = NewContext(database);
        await db.Database.ExecuteSqlRawAsync("""
            CREATE FUNCTION reject_acceptance() RETURNS trigger LANGUAGE plpgsql AS $$
            BEGIN RAISE EXCEPTION 'Synthetic acceptance failure'; END $$;
            CREATE TRIGGER reject_acceptance BEFORE UPDATE ON "NotificationDeliveries"
            FOR EACH ROW WHEN (NEW."DeliveredAtUtc" IS NOT NULL) EXECUTE FUNCTION reject_acceptance();
            """);
        var failure = await Assert.ThrowsAsync<Npgsql.PostgresException>(() => DeliverAsync(database, evt, push.Object));
        Assert.Equal("Synthetic acceptance failure", failure.MessageText);
        await db.Database.ExecuteSqlRawAsync("""DROP TRIGGER reject_acceptance ON "NotificationDeliveries" """);
        await DeliverAsync(database, evt, push.Object);
        await DeliverAsync(database, evt, push.Object);
        var note = await db.Notifications.SingleAsync();
        push.Verify(service => service.SendToUserAsync(It.Is<NotificationPayload>(n => n.Id == note.Id),
            It.IsAny<CancellationToken>()), Times.Exactly(2));
        Assert.Equal(2, push.Invocations.Count);
        Assert.NotNull((await db.NotificationDeliveries.SingleAsync()).DeliveredAtUtc);
    }

    [PostgresFact]
    public async Task PushFailure_ReplaySendsStoredIdentityOnceAndPreservesReadState()
    {
        await using var database = await TemporaryDatabase.CreateAsync();
        await MigrateAsync(database);
        var evt = Event(Guid.NewGuid(), Guid.NewGuid());
        var sent = new List<NotificationPayload>();
        var push = new Mock<INotificationService>();
        push.Setup(p => p.SendToUserAsync(It.IsAny<NotificationPayload>(), It.IsAny<CancellationToken>()))
            .Returns((NotificationPayload payload, CancellationToken _) =>
            {
                sent.Add(payload);
                return sent.Count == 1 ? Task.FromException(new IOException("SignalR down")) : Task.CompletedTask;
            });

        await Assert.ThrowsAsync<IOException>(() => DeliverAsync(database, evt, push.Object));
        await using (var db = NewContext(database))
        {
            var stored = await db.Notifications.SingleAsync();
            Assert.Equal(Assert.Single(sent).Id, stored.Id);
            stored.MarkRead();
            await db.SaveChangesAsync();
        }

        await DeliverAsync(database, evt, push.Object);
        await DeliverAsync(database, evt, push.Object);
        Assert.Equal(2, sent.Count);
        Assert.Equal(sent[0].Id, sent[1].Id);
        Assert.False(sent[0].IsReplay);
        Assert.True(sent[1].IsReplay);
        Assert.True(sent[1].IsRead);
        await using var check = NewContext(database);
        Assert.Equal(sent[0].Id, (await check.Notifications.SingleAsync()).Id);
        var delivery = await check.NotificationDeliveries.SingleAsync();
        Assert.Equal(sent[0].Id, delivery.NotificationId);
        Assert.Equal(2, delivery.AttemptCount);
        Assert.NotNull(delivery.DeliveredAtUtc);
    }

    [PostgresFact]
    public async Task FailedPush_DeletedBeforeReplay_CannotReachRecipient()
    {
        await using var database = await TemporaryDatabase.CreateAsync();
        await MigrateAsync(database);
        var evt = Event(Guid.NewGuid(), Guid.NewGuid());
        var push = new Mock<INotificationService>();
        push.Setup(p => p.SendToUserAsync(It.IsAny<NotificationPayload>(), It.IsAny<CancellationToken>()))
            .ThrowsAsync(new IOException("SignalR down"));
        await Assert.ThrowsAsync<IOException>(() => DeliverAsync(database, evt, push.Object));
        await using (var db = NewContext(database))
            Assert.Equal(1, await Store(db).DeleteByTaskIdAsync(evt.TaskId));
        await DeliverAsync(database, evt, push.Object);
        await using var check = NewContext(database);
        Assert.Empty(await check.NotificationDeliveries.ToListAsync());
        Assert.Empty(await check.Notifications.ToListAsync());
        push.Verify(p => p.SendToUserAsync(It.IsAny<NotificationPayload>(), It.IsAny<CancellationToken>()), Times.Once);
    }

    [PostgresFact]
    public async Task TaskCleanup_DropsReplayAndFirstLateDeliveryAcrossContexts()
    {
        await using var database = await TemporaryDatabase.CreateAsync();
        await MigrateAsync(database);
        var recipient = Guid.NewGuid();
        var task = Guid.NewGuid();
        var original = Event(recipient, task);
        var unrelated = Event(recipient, Guid.NewGuid());
        var push = new Mock<INotificationService>();

        await DeliverAsync(database, original, push.Object);
        await DeliverAsync(database, original, push.Object);
        await DeliverAsync(database, unrelated, push.Object);

        await using (var db = NewContext(database))
        {
            Assert.Equal(2, await db.NotificationDeliveries.CountAsync());
        }

        await using (var db = NewContext(database))
        {
            Assert.Equal(1, await Store(db).DeleteByTaskIdAsync(task));
            Assert.Equal(0, await Store(db).DeleteByTaskIdAsync(task));
        }

        await DeliverAsync(database, original, push.Object);
        await DeliverAsync(database, Event(Guid.NewGuid(), task), push.Object);
        await DeliverAsync(database, Event(recipient), push.Object);

        await using var check = NewContext(database);
        var remaining = await check.Notifications.IgnoreQueryFilters().ToListAsync();
        Assert.Equal(2, remaining.Count);
        Assert.DoesNotContain(remaining, note => note.TaskId == task);
        Assert.Contains(remaining, note => note.TaskId == Guid.Empty);
        var deliveries = await check.NotificationDeliveries.ToListAsync();
        Assert.Equal(remaining.Select(n => n.Id).Order(), deliveries.Select(d => d.NotificationId).Order());
        push.Verify(service => service.SendToUserAsync(It.IsAny<NotificationPayload>(), It.IsAny<CancellationToken>()), Times.Exactly(3));
    }

    [PostgresFact]
    public async Task UserCleanup_BlocksFirstLateDeliveryEvenWhenTheLogWasEmpty()
    {
        await using var database = await TemporaryDatabase.CreateAsync();
        await MigrateAsync(database);
        var deletedUser = Guid.NewGuid();
        var activeUser = Guid.NewGuid();
        var task = Guid.NewGuid();
        var push = new Mock<INotificationService>();

        await using (var db = NewContext(database))
        {
            Assert.Equal(0, await Store(db).DeleteByUserIdAsync(deletedUser));
            Assert.Equal(0, await Store(db).DeleteByTaskIdAsync(Guid.Empty));
        }

        await DeliverAsync(database, Event(deletedUser, task), push.Object);
        await DeliverAsync(database, Event(deletedUser), push.Object);
        await DeliverAsync(database, Event(activeUser, task), push.Object);
        await DeliverAsync(database, Event(activeUser), push.Object);

        await using var check = NewContext(database);
        var remaining = await check.Notifications.IgnoreQueryFilters().ToListAsync();
        Assert.Equal(2, remaining.Count);
        Assert.All(remaining, note => Assert.Equal(activeUser, note.UserId));
        push.Verify(service => service.SendToUserAsync(It.IsAny<NotificationPayload>(), It.IsAny<CancellationToken>()), Times.Exactly(2));
    }

    [PostgresFact]
    public async Task ConcurrentInsert_WaitsForCleanupAndSeesTheCommittedDeletion()
    {
        await using var database = await TemporaryDatabase.CreateAsync();
        await MigrateAsync(database);
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(20));
        var token = timeout.Token;
        var task = Guid.NewGuid();
        var recipient = Guid.NewGuid();
        var pause = new PauseBeforeDeliveryCleanup();
        await using var cleanupDb = new RealtimeDbContext(new DbContextOptionsBuilder<RealtimeDbContext>(database.Options<RealtimeDbContext>())
            .AddInterceptors(pause).Options, Mock.Of<IDomainEventDispatcher>());
        await using var writerDb = NewContext(database);
        var cleanup = Store(cleanupDb).DeleteByTaskIdAsync(task, token);
        try
        {
            await pause.Entered.Task.WaitAsync(token);
            var insert = Store(writerDb).PreparePushAsync(new Notification(recipient, "Title", "Body", "task.review",
                DateTime.UtcNow, Guid.NewGuid(), task), token);
            try
            {
                await using var observer = NewContext(database);
                while (!await observer.Database.SqlQueryRaw<bool>("""
                    SELECT EXISTS (SELECT 1 FROM pg_catalog.pg_locks
                        WHERE locktype = 'advisory' AND NOT granted
                            AND database = (SELECT oid FROM pg_catalog.pg_database WHERE datname = current_database())) AS "Value"
                    """).SingleAsync(token))
                {
                    if (insert.IsCompleted)
                    {
                        await insert;
                        Assert.Fail("Insert completed before the deletion transaction committed.");
                    }
                    await Task.Delay(25, token);
                }
                pause.Resume.TrySetResult();
                Assert.Equal(0, await cleanup);
                Assert.Null(await insert);
                Assert.Empty(await observer.Notifications.IgnoreQueryFilters().ToListAsync(token));
            }
            finally
            {
                pause.Resume.TrySetResult();
                await insert;
            }
        }
        finally
        {
            pause.Resume.TrySetResult();
            await cleanup;
        }
    }

    [PostgresFact]
    public async Task FailedCleanup_RollsBackMarkerAndDeliveryRemoval()
    {
        await using var database = await TemporaryDatabase.CreateAsync();
        await MigrateAsync(database);
        var note = new Notification(Guid.NewGuid(), "Title", "Body", "task.review", DateTime.UtcNow, Guid.NewGuid(), Guid.NewGuid());
        await using (var db = NewContext(database))
        {
            Assert.NotNull(await Store(db).PreparePushAsync(note));
            await db.Database.ExecuteSqlRawAsync("""
                CREATE FUNCTION reject_notification_delete() RETURNS trigger LANGUAGE plpgsql AS $$
                BEGIN RAISE EXCEPTION 'Synthetic cleanup failure'; END $$;
                CREATE TRIGGER reject_notification_delete BEFORE DELETE ON "Notifications"
                FOR EACH ROW EXECUTE FUNCTION reject_notification_delete();
                """);
            var error = await Assert.ThrowsAsync<Npgsql.PostgresException>(() => Store(db).DeleteByTaskIdAsync(note.TaskId));
            Assert.Equal("Synthetic cleanup failure", error.MessageText);
        }

        await using var check = NewContext(database);
        Assert.Equal(note.Id, (await check.Notifications.SingleAsync()).Id);
        Assert.Equal(note.Id, (await check.NotificationDeliveries.SingleAsync()).NotificationId);
        Assert.NotNull(await Store(check).PreparePushAsync(new Notification(note.UserId, "Title", "Body", "task.review",
            DateTime.UtcNow, Guid.NewGuid(), note.TaskId)));
    }

    private static async Task MigrateAsync(TemporaryDatabase database)
    {
        await using var db = NewContext(database);
        await db.Database.MigrateAsync();
    }

    private static async Task DeliverAsync(TemporaryDatabase database, NotificationEvent @event, INotificationService push)
    {
        await using var db = NewContext(database);
        await Handler(db, @event, push).HandleAsync(@event);
    }

    private static NotificationEventHandler Handler(RealtimeDbContext db, NotificationEvent evt, INotificationService push)
    {
        var access = new Mock<ITaskBranchAuthorizer>(MockBehavior.Strict);
        var requester = evt.ActorId == Guid.Empty ? evt.UserId : evt.ActorId;
        access.Setup(a => a.GetAudienceAsync(evt.TaskId, requester, It.IsAny<CancellationToken>()))
            .ReturnsAsync([evt.UserId]);
        return new NotificationEventHandler(NullLogger<NotificationEventHandler>.Instance, Store(db), push, access.Object);
    }

    private static RealtimeDbContext NewContext(TemporaryDatabase database) =>
        new(database.Options<RealtimeDbContext>(), Mock.Of<IDomainEventDispatcher>());

    private static NotificationStore Store(RealtimeDbContext db) => new(db, NullLogger<NotificationStore>.Instance);

    private static NotificationEvent Event(Guid user, Guid task = default) =>
        new(user, "Synthetic title", "Synthetic body", NotificationType.CommentAdded, task);

    private sealed class CommitTimeout(bool afterCommit, Func<Task>? beforeTimeout = null) : DbTransactionInterceptor
    {
        public bool Triggered { get; private set; }

        public override ValueTask<InterceptionResult> TransactionCommittingAsync(DbTransaction transaction,
            TransactionEventData eventData, InterceptionResult result, CancellationToken cancellationToken = default)
        {
            if (!afterCommit) FailOnce();
            return ValueTask.FromResult(result);
        }

        public override async Task TransactionCommittedAsync(DbTransaction transaction, TransactionEndEventData eventData,
            CancellationToken cancellationToken = default)
        {
            if (!afterCommit || Triggered) return;
            if (beforeTimeout is not null) await beforeTimeout().WaitAsync(cancellationToken);
            FailOnce();
        }

        private void FailOnce()
        {
            if (Triggered) return;
            Triggered = true;
            throw new TimeoutException("Synthetic notification commit timeout");
        }
    }

    private sealed class PauseBeforeDeliveryCleanup : DbCommandInterceptor
    {
        public TaskCompletionSource Entered { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);
        public TaskCompletionSource Resume { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);

        public override async ValueTask<InterceptionResult<int>> NonQueryExecutingAsync(DbCommand command,
            CommandEventData eventData, InterceptionResult<int> result, CancellationToken cancellationToken = default)
        {
            if (command.CommandText.StartsWith("DELETE FROM \"NotificationDeliveries\"", StringComparison.Ordinal))
            {
                Entered.TrySetResult();
                await Resume.Task.WaitAsync(cancellationToken);
            }
            return result;
        }
    }
}
