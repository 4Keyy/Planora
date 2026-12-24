using Microsoft.EntityFrameworkCore;
using Planora.Messaging.Infrastructure.Persistence;
using Planora.UnitTests.BuildingBlocks.Retention.Postgres;
using Planora.Messaging.Application.Features.Messages.Queries.GetMessages;
using Planora.Messaging.Domain;
using Planora.Messaging.Domain.Entities;
using Planora.Messaging.Infrastructure.Persistence.Repositories;
using Moq;
using Xunit;

namespace Planora.UnitTests.Services.MessagingApi.Messages;

public sealed class GetMessagesQueryHandlerTests
{
    [Fact]
    public Task ConversationPages_KeepBothDirectionsInOrderAcrossTiedTimestamps() =>
        CheckConversationAsync(new DbContextOptionsBuilder<MessagingDbContext>()
            .UseInMemoryDatabase(Guid.NewGuid().ToString()).Options);

    [PostgresFact]
    public async Task ConversationPages_PreserveTheBoundaryOnPostgres()
    {
        await using var database = await TemporaryDatabase.CreateAsync();
        await CheckConversationAsync(database.Options<MessagingDbContext>());
    }

    private static async Task CheckConversationAsync(DbContextOptions<MessagingDbContext> options)
    {
        await using var db = new MessagingDbContext(options);
        await db.Database.EnsureCreatedAsync();
        var sender = Guid.NewGuid();
        var recipient = Guid.NewGuid();
        var at = new DateTime(2026, 10, 26, 9, 0, 0, DateTimeKind.Utc);
        Guid Add(int id, DateTime created, Guid from, Guid to)
        {
            var message = new Message("Subject", "Body", from, to);
            db.Entry(message).Property(m => m.Id).CurrentValue = new Guid(id, 0, 0, new byte[8]);
            db.Entry(message).Property(m => m.CreatedAt).CurrentValue = created;
            db.Messages.Add(message);
            return message.Id;
        }

        var low = Add(2, at, sender, recipient);
        var oldest = Add(4, at.AddSeconds(-1), recipient, sender);
        var newest = Add(1, at.AddSeconds(1), sender, recipient);
        var high = Add(3, at, recipient, sender);
        Add(5, at, sender, Guid.NewGuid());
        await db.SaveChangesAsync();
        db.ChangeTracker.Clear();

        var repository = new MessageRepository(db);
        var first = await repository.GetConversationPagedAsync(sender, recipient, 1, 2);
        var second = await repository.GetConversationPagedAsync(recipient, sender, 2, 2);
        Assert.Equal(4, first.TotalCount);
        Assert.Equal(4, second.TotalCount);
        Assert.Equal(new[] { newest, high }, first.Items.Select(m => m.Id));
        Assert.Equal(new[] { low, oldest }, second.Items.Select(m => m.Id));
        var all = await repository.GetConversationAsync(sender, recipient);
        Assert.Equal(new[] { oldest, low, high, newest }, all.Select(m => m.Id));
    }

    [Fact]
    public async Task Handle_ShouldReturnPagedResultMetadataInCorrectOrder()
    {
        // Arrange
        var userId = Guid.NewGuid();
        var otherUserId = Guid.NewGuid();
        var messages = new[]
        {
            new Message("Subject", "Body", userId, otherUserId)
        };

        var repository = new Mock<IMessageRepository>();
        repository
            .Setup(r => r.GetConversationPagedAsync(
                userId,
                otherUserId,
                2,
                25,
                It.IsAny<CancellationToken>()))
            .ReturnsAsync((messages, 43));

        var handler = new GetMessagesQueryHandler(repository.Object);

        // Act
        var result = await handler.Handle(
            new GetMessagesQuery(userId, otherUserId, Page: 2, PageSize: 25),
            CancellationToken.None);

        // Assert
        Assert.Single(result.Items);
        Assert.Equal(2, result.PageNumber);
        Assert.Equal(25, result.PageSize);
        Assert.Equal(43, result.TotalCount);
        Assert.Equal(2, result.TotalPages);
    }

    [Fact]
    public async Task Handle_ShouldNormalizeUnsafePaginationBeforeQueryingRepository()
    {
        // Arrange
        var userId = Guid.NewGuid();
        var otherUserId = Guid.NewGuid();
        var repository = new Mock<IMessageRepository>();
        repository
            .Setup(r => r.GetConversationPagedAsync(
                userId,
                otherUserId,
                1,
                100,
                It.IsAny<CancellationToken>()))
            .ReturnsAsync((Array.Empty<Message>(), 0));

        var handler = new GetMessagesQueryHandler(repository.Object);

        // Act
        var result = await handler.Handle(
            new GetMessagesQuery(userId, otherUserId, Page: -5, PageSize: 500),
            CancellationToken.None);

        // Assert
        Assert.Equal(1, result.PageNumber);
        Assert.Equal(100, result.PageSize);
        repository.VerifyAll();
    }
}
