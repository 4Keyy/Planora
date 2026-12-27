using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging.Abstractions;
using Planora.BuildingBlocks.Application.Messaging;
using Planora.BuildingBlocks.Application.Messaging.Events;
using Planora.BuildingBlocks.Infrastructure.Inbox;
using Planora.Collaboration.Infrastructure.Persistence;
using Planora.Collaboration.Infrastructure.Persistence.Repositories;
using Planora.UnitTests.BuildingBlocks.Retention.Postgres;

namespace Planora.UnitTests.Services.CollaborationApi.Infrastructure;

[Trait("TestType", "Integration")]
public sealed class InboxPrivacyPostgresTests
{
    [PostgresFact]
    public async Task ProcessedReceipts_KeepDedupAndRetentionMetadataWithoutCopyingEventBodies()
    {
        await using var database = await TemporaryDatabase.CreateAsync();
        await using var db = new CollaborationDbContext(database.Options<CollaborationDbContext>());
        await CollaborationDatabaseStartup.EnsureReadyAsync(db, NullLogger.Instance, CancellationToken.None);
        var inbox = new InboxRepository(db);
        var user = Guid.NewGuid();
        var task = Guid.NewGuid();
        var child = Guid.NewGuid();
        IntegrationEvent[] events =
        [
            new UserDeletedIntegrationEvent(user, "synthetic@example.test"),
            new TaskActivityIntegrationEvent(task, user, "Former actor", TaskActivityType.SubtaskCompleted, "Title", child),
            new TaskCreatedIntegrationEvent(task, user, "Former owner", "Private description"),
            new SubtaskDeletedIntegrationEvent(task, child, user, "Title"),
            new TaskDeletedIntegrationEvent(task, user)
        ];
        foreach (var evt in events)
        {
            var receipt = Receipt(evt);
            receipt.MarkAsProcessed();
            await inbox.AddAsync(receipt);
            db.ChangeTracker.Clear();
            Assert.True(await inbox.ExistsAsync(receipt.Id));
            var stored = Assert.IsType<InboxMessage>(await inbox.GetByIdAsync(receipt.Id));
            Assert.Equal(evt.Id.ToString(), stored.MessageId);
            Assert.Equal(evt.GetType().Name, stored.Type);
            Assert.Equal(InboxMessageStatus.Processed, stored.Status);
            Assert.Equal(receipt.ReceivedOn, stored.ReceivedOn);
            Assert.NotNull(stored.ProcessedOn);
            Assert.Equal(receipt.ProcessedOn!.Value, stored.ProcessedOn.Value, TimeSpan.FromMicroseconds(1));
            Assert.Equal("{}", stored.Content);
        }
    }

    [PostgresFact]
    public async Task InboxUpdate_PreservesOutstandingAndFailedBodiesUntilSuccessfulProcessing()
    {
        await using var database = await TemporaryDatabase.CreateAsync();
        await using var db = new CollaborationDbContext(database.Options<CollaborationDbContext>());
        await CollaborationDatabaseStartup.EnsureReadyAsync(db, NullLogger.Instance, CancellationToken.None);
        var inbox = new InboxRepository(db);
        var message = Receipt(new UserDeletedIntegrationEvent(Guid.NewGuid(), "synthetic@example.test"));
        var body = message.Content;
        await inbox.AddAsync(message);
        Assert.Equal(body, (await db.InboxMessages.AsNoTracking().SingleAsync()).Content);
        message.MarkAsFailed("Retry");
        await inbox.UpdateAsync(message);
        Assert.Equal(body, (await db.InboxMessages.AsNoTracking().SingleAsync()).Content);
        message.MarkAsProcessing();
        await inbox.UpdateAsync(message);
        Assert.Equal(body, (await db.InboxMessages.AsNoTracking().SingleAsync()).Content);
        message.MarkAsProcessed();
        await inbox.UpdateAsync(message);
        Assert.Equal("{}", (await db.InboxMessages.AsNoTracking().SingleAsync()).Content);
    }

    private static InboxMessage Receipt(IntegrationEvent evt) =>
        new(Guid.NewGuid(), evt.Id.ToString(), evt.GetType().Name, JsonSerializer.Serialize(evt, evt.GetType()), DateTime.UnixEpoch);
}
