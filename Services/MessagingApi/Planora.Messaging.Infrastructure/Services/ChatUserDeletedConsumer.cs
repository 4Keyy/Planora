using Planora.BuildingBlocks.Application.Messaging.Events;

namespace Planora.Messaging.Infrastructure.Services;

/// <summary>Removing an account erases both sides of its private chats, including message command IDs.</summary>
public sealed class ChatUserDeletedConsumer(MessagingDbContext db) : IIntegrationEventHandler<UserDeletedIntegrationEvent>
{
    public Task HandleAsync(UserDeletedIntegrationEvent @event, CancellationToken cancellationToken) =>
        db.Database.CreateExecutionStrategy().ExecuteAsync(async () =>
        {
            var user = @event.UserId;
            await using var tx = await db.Database.BeginTransactionAsync(cancellationToken);
            await db.Database.ExecuteSqlInterpolatedAsync(
                $"SELECT pg_advisory_xact_lock(hashtextextended({user.ToString("D")}, 5610184))", cancellationToken);
            await db.Database.ExecuteSqlInterpolatedAsync(
                $"""INSERT INTO "erased_chat_participants" ("UserId") VALUES ({user}) ON CONFLICT DO NOTHING""",
                cancellationToken);
            await db.Set<DirectChat>().Where(c => c.FirstId == user || c.SecondId == user)
                .ExecuteDeleteAsync(cancellationToken);
            await tx.CommitAsync(cancellationToken);
        });
}
