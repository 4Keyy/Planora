using System.Data.Common;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Diagnostics;
using Moq;
using Planora.BuildingBlocks.Application.Messaging;
using Planora.Realtime.Domain.Entities;
using Planora.Realtime.Infrastructure.Persistence;
using Planora.Realtime.Infrastructure.Services;
using Planora.UnitTests.BuildingBlocks.Retention.Postgres;

namespace Planora.UnitTests.Services.RealtimeApi.Infrastructure;

public sealed class NotificationReadStoreTests
{
    [PostgresFact]
    public async Task Summary_CountAndBadgesShareOneSnapshotDuringConcurrentDelivery()
    {
        await using var database = await TemporaryDatabase.CreateAsync();
        await using var writer = new RealtimeDbContext(database.Options<RealtimeDbContext>(), Mock.Of<IDomainEventDispatcher>());
        await writer.Database.EnsureCreatedAsync();
        var recipient = Guid.NewGuid();
        var task = Guid.NewGuid();
        var stamp = new DateTime(2026, 12, 27, 8, 0, 0, DateTimeKind.Utc);
        writer.Notifications.Add(Note(recipient, task, "comment.added", stamp));
        await writer.SaveChangesAsync();

        var delivery = new AfterFirstRead(async ct =>
        {
            writer.Notifications.Add(Note(recipient, task, "task.review", stamp.AddSeconds(1)));
            await writer.SaveChangesAsync(ct);
        });
        var options = new DbContextOptionsBuilder<RealtimeDbContext>(database.Options<RealtimeDbContext>())
            .AddInterceptors(delivery).Options;
        await using var reader = new RealtimeDbContext(options, Mock.Of<IDomainEventDispatcher>());
        var store = new NotificationReadStore(reader);

        var before = await store.GetSummaryAsync(recipient);
        Assert.Equal(1, before.TotalUnread);
        var first = Assert.Single(before.PerTask);
        Assert.Equal(1, first.Count);
        Assert.Equal("comment.added", first.LatestType);
        Assert.Equal(1, delivery.Commands);

        var after = await store.GetSummaryAsync(recipient);
        Assert.Equal(2, after.TotalUnread);
        var both = Assert.Single(after.PerTask);
        Assert.Equal(2, both.Count);
        Assert.Equal("task.review", both.LatestType);
        Assert.Equal(2, delivery.Commands);
        Assert.Empty(reader.ChangeTracker.Entries());
    }

    [PostgresFact]
    public async Task Summary_GeneralOnlyCountsWithoutCreatingATaskBadge()
    {
        await using var database = await TemporaryDatabase.CreateAsync();
        await using var db = new RealtimeDbContext(database.Options<RealtimeDbContext>(), Mock.Of<IDomainEventDispatcher>());
        await db.Database.EnsureCreatedAsync();
        var recipient = Guid.NewGuid();
        db.Notifications.Add(Note(recipient, Guid.Empty, "notice", DateTime.UtcNow));
        await db.SaveChangesAsync();

        var summary = await new NotificationReadStore(db).GetSummaryAsync(recipient);
        Assert.Equal(1, summary.TotalUnread);
        Assert.Empty(summary.PerTask);
        Assert.False(summary.PerTaskTruncated);
    }

    private sealed class AfterFirstRead(Func<CancellationToken, Task> deliver) : DbCommandInterceptor
    {
        public int Commands { get; private set; }

        public override async ValueTask<DbDataReader> ReaderExecutedAsync(
            DbCommand command, CommandExecutedEventData eventData, DbDataReader result,
            CancellationToken cancellationToken = default)
        {
            if (++Commands == 1) await deliver(cancellationToken);
            return result;
        }
    }

    [PostgresFact]
    public async Task MarkRead_MixedIdsAndMarkAllStayWithinRecipientAndPreserveFirstReadTime()
    {
        await using var database = await TemporaryDatabase.CreateAsync();
        await using var db = new RealtimeDbContext(database.Options<RealtimeDbContext>(), Mock.Of<IDomainEventDispatcher>());
        await db.Database.EnsureCreatedAsync();
        var recipient = Guid.NewGuid();
        var other = Guid.NewGuid();
        var task = Guid.NewGuid();
        var stamp = new DateTime(2026, 12, 26, 12, 0, 0, DateTimeKind.Utc);
        var selected = Note(recipient, task, "comment.added", stamp);
        var remaining = Note(recipient, task, "task.review", stamp);
        var foreign = Note(other, task, "comment.added", stamp);
        db.Notifications.AddRange(selected, remaining, foreign, Note(recipient, Guid.Empty, "notice", stamp));
        await db.SaveChangesAsync();
        db.ChangeTracker.Clear();

        var store = new NotificationReadStore(db);
        var mixed = await store.MarkReadAsync(recipient, false, null, [foreign.Id, selected.Id, selected.Id]);
        Assert.Equal(2, mixed.TotalUnread);
        var group = Assert.Single(mixed.PerTask);
        Assert.Equal((task, 1, remaining.Type), (group.TaskId, group.Count, group.LatestType));
        var firstRead = await db.Notifications.AsNoTracking().SingleAsync(n => n.Id == selected.Id);
        Assert.NotNull(firstRead.ReadAtUtc);

        var empty = await store.MarkReadAsync(recipient, false, null, []);
        Assert.Equal(2, empty.TotalUnread);
        var all = await store.MarkReadAsync(recipient, true, null, null);
        Assert.Equal(0, all.TotalUnread);
        Assert.Empty(all.PerTask);

        await using var check = new RealtimeDbContext(database.Options<RealtimeDbContext>(), Mock.Of<IDomainEventDispatcher>());
        var rows = await check.Notifications.ToDictionaryAsync(n => n.Id);
        Assert.Equal(4, rows.Count);
        Assert.Equal(firstRead.ReadAtUtc, rows[selected.Id].ReadAtUtc);
        Assert.All(rows.Values.Where(n => n.UserId == recipient), n => Assert.True(n.IsRead));
        Assert.False(rows[foreign.Id].IsRead);
        Assert.Null(rows[foreign.Id].ReadAtUtc);
        Assert.Equal(1, (await new NotificationReadStore(check).GetSummaryAsync(other)).TotalUnread);
    }

    [PostgresFact]
    public async Task Summary_ReportsOmittedTaskRowsAndMarksOnlyTheRequestedRecipientsTask()
    {
        await using var database = await TemporaryDatabase.CreateAsync();
        await using var db = new RealtimeDbContext(database.Options<RealtimeDbContext>(), Mock.Of<IDomainEventDispatcher>());
        await db.Database.EnsureCreatedAsync();
        var recipient = Guid.NewGuid();
        var other = Guid.NewGuid();
        var recentTask = Guid.NewGuid();
        var oldTask = Guid.NewGuid();
        var stamp = new DateTime(2026, 12, 1, 0, 0, 0, DateTimeKind.Utc);
        db.Notifications.AddRange(Enumerable.Range(0, 1000)
            .Select(i => Note(recipient, recentTask, "comment.added", stamp.AddSeconds(i))));
        db.Notifications.Add(Note(recipient, oldTask, "task.shared", stamp.AddDays(-1)));
        db.Notifications.Add(Note(other, oldTask, "task.shared", stamp));
        await db.SaveChangesAsync();
        db.ChangeTracker.Clear();

        var store = new NotificationReadStore(db);
        var summary = await store.GetSummaryAsync(recipient);
        Assert.Equal(1001, summary.TotalUnread);
        var group = Assert.Single(summary.PerTask);
        Assert.Equal((recentTask, 1000), (group.TaskId, group.Count));
        Assert.True(IsTruncated(summary));

        var after = await store.MarkReadAsync(recipient, false, oldTask, null);
        Assert.Equal(1000, after.TotalUnread);
        Assert.False(IsTruncated(after));
        Assert.Equal(1000, Assert.Single(after.PerTask).Count);
        Assert.True(await db.Notifications.AnyAsync(n => n.UserId == recipient && n.TaskId == oldTask && n.IsRead));
        Assert.True(await db.Notifications.AnyAsync(n => n.UserId == other && n.TaskId == oldTask && !n.IsRead));
        Assert.Equal(1000, await db.Notifications.CountAsync(n => n.UserId == recipient && n.TaskId == recentTask && !n.IsRead));

        // A non-task notification contributes to the total without truncating the breakdown.
        db.Notifications.Add(Note(recipient, Guid.Empty, "notice", stamp));
        await db.SaveChangesAsync();
        var withGeneralNotice = await store.GetSummaryAsync(recipient);
        Assert.Equal(1001, withGeneralNotice.TotalUnread);
        Assert.False(IsTruncated(withGeneralNotice));

        static bool IsTruncated(Planora.Realtime.Application.Response.NotificationSummary value) =>
            System.Text.Json.JsonSerializer.SerializeToElement(value, System.Text.Json.JsonSerializerOptions.Web)
                .GetProperty("perTaskTruncated").GetBoolean();
    }

    [PostgresFact]
    public async Task GetList_PagesTiedTimesWithoutSkippingRowsAcrossConcurrentChanges()
    {
        await using var database = await TemporaryDatabase.CreateAsync();
        await using var db = new RealtimeDbContext(database.Options<RealtimeDbContext>(), Mock.Of<IDomainEventDispatcher>());
        await db.Database.EnsureCreatedAsync();
        var recipient = Guid.NewGuid();
        var task = Guid.NewGuid();
        var stamp = new DateTime(2026, 12, 25, 12, 0, 0, DateTimeKind.Utc).AddTicks(1234560);
        var tied = Enumerable.Range(0, 5).Select(_ => Note(recipient, task, "task.shared", stamp)).ToArray();
        var older = Note(recipient, task, "task.shared", stamp.AddSeconds(-1));
        db.Notifications.AddRange(tied);
        db.Notifications.AddRange(older, Note(Guid.NewGuid(), task, "task.shared", stamp));
        await db.SaveChangesAsync();

        var store = new NotificationReadStore(db);
        var firstPage = await store.GetPageAsync(recipient, 2, null, null);
        Assert.True(firstPage.HasMore);
        var first = firstPage.Items;
        Assert.Equal(2, first.Count);
        var boundary = first[^1];
        db.Notifications.Add(Note(recipient, task, "task.shared", stamp.AddSeconds(1)));
        await db.SaveChangesAsync();
        await store.MarkReadAsync(recipient, false, task, null);
        var secondPage = await store.GetPageAsync(recipient, 2, boundary.OccurredOnUtc, boundary.Id);
        Assert.True(secondPage.HasMore);
        var second = secondPage.Items;
        Assert.Equal(2, second.Count);
        Assert.All(second, row => Assert.True(row.IsRead));
        var thirdPage = await store.GetPageAsync(recipient, 2, second[^1].OccurredOnUtc, second[^1].Id);
        Assert.False(thirdPage.HasMore);
        var third = thirdPage.Items;
        var all = first.Concat(second).Concat(third).ToArray();
        Assert.Equal(tied.Select(n => n.Id).OrderDescending().Append(older.Id), all.Select(n => n.Id));
        Assert.All(all, row => Assert.Equal(recipient, row.UserId));
        Assert.Equal(older.Id, Assert.Single(await store.GetListAsync(recipient, 2, stamp)).Id);
    }

    [Fact]
    [Trait("TestType", "Module")]
    [Trait("TestType", "Regression")]
    public async Task GetSummary_GroupsUnreadByType_NewestFirst()
    {
        using var db = CreateContext();
        var userId = Guid.NewGuid();
        var taskId = Guid.NewGuid();
        var otherTask = Guid.NewGuid();
        var baseTime = new DateTime(2026, 6, 24, 12, 0, 0, DateTimeKind.Utc);

        // Task A: two older comment.added, one newer task.review → review is the latest type.
        db.Notifications.Add(Note(userId, taskId, "comment.added", baseTime));
        db.Notifications.Add(Note(userId, taskId, "comment.added", baseTime.AddMinutes(1)));
        db.Notifications.Add(Note(userId, taskId, "task.review", baseTime.AddMinutes(5)));
        // A read one must be excluded.
        var read = Note(userId, taskId, "task.completed", baseTime.AddMinutes(10));
        read.MarkRead();
        db.Notifications.Add(read);
        // A different task and a different user must not bleed in.
        db.Notifications.Add(Note(userId, otherTask, "task.shared", baseTime));
        db.Notifications.Add(Note(Guid.NewGuid(), taskId, "comment.added", baseTime));
        await db.SaveChangesAsync();

        var store = new NotificationReadStore(db);
        var summary = await store.GetSummaryAsync(userId);

        // 3 unread for task A + 1 for the other task = 4 total for this user.
        Assert.Equal(4, summary.TotalUnread);

        var taskA = Assert.Single(summary.PerTask, t => t.TaskId == taskId);
        Assert.Equal(3, taskA.Count);
        Assert.Equal("task.review", taskA.LatestType);
        // Groups: newest type first, with per-type counts; LatestType mirrors Groups[0].Type.
        Assert.Equal(2, taskA.Groups.Count);
        Assert.Equal("task.review", taskA.Groups[0].Type);
        Assert.Equal(1, taskA.Groups[0].Count);
        Assert.Equal("comment.added", taskA.Groups[1].Type);
        Assert.Equal(2, taskA.Groups[1].Count);
        Assert.True(taskA.Groups[0].LatestOccurredOnUtc > taskA.Groups[1].LatestOccurredOnUtc);
    }

    [Fact]
    [Trait("TestType", "Module")]
    public async Task GetSummary_ReturnsEmpty_WhenNothingUnread()
    {
        using var db = CreateContext();
        var store = new NotificationReadStore(db);

        var summary = await store.GetSummaryAsync(Guid.NewGuid());

        Assert.Equal(0, summary.TotalUnread);
        Assert.Empty(summary.PerTask);
    }

    private static Notification Note(Guid userId, Guid taskId, string type, DateTime occurredOnUtc)
        => new(userId, "title", "message", type, occurredOnUtc, Guid.NewGuid(), taskId);

    private static RealtimeDbContext CreateContext()
    {
        var options = new DbContextOptionsBuilder<RealtimeDbContext>()
            .UseInMemoryDatabase($"realtime-notifications-{Guid.NewGuid():N}")
            .Options;
        return new RealtimeDbContext(options, Mock.Of<IDomainEventDispatcher>());
    }
}
