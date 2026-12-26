using System.Data;
using Planora.BuildingBlocks.Domain.Exceptions;
using Planora.Collaboration.Domain.Enums;

namespace Planora.Collaboration.Infrastructure.Persistence;

public sealed partial class CollaborationDbContext
{
    // Validate new user messages staged via the repository. Historical snapshots
    // can legitimately outlive their targets and must remain loadable during backfill.
    private List<Comment>? _pendingMessages;

    internal void RequireLiveAccounts(Comment message) => (_pendingMessages ??= []).Add(message);

    public override async Task<int> SaveChangesAsync(bool acceptAllChangesOnSuccess, CancellationToken cancellationToken = default)
    {
        if (_pendingMessages is null || !Database.IsNpgsql())
            return await base.SaveChangesAsync(acceptAllChangesOnSuccess, cancellationToken);

        var messages = _pendingMessages;
        messages.RemoveAll(message => Entry(message).State != EntityState.Added);
        if (messages.Count == 0)
            return await base.SaveChangesAsync(acceptAllChangesOnSuccess, cancellationToken);

        if (Database.CurrentTransaction is not null)
        {
            // The outer execution strategy may retry the entire transaction with the same IDs.
            await ValidateWritesAsync(messages, cancellationToken);
            return await base.SaveChangesAsync(acceptAllChangesOnSuccess, cancellationToken);
        }

        var ids = messages.Select(message => message.Id).ToArray();
        var count = await Database.CreateExecutionStrategy().ExecuteInTransactionAsync(
            async token =>
            {
                await ValidateWritesAsync(messages, token);
                return await base.SaveChangesAsync(acceptAllChangesOnSuccess: false, token);
            },
            async token => await Comments.IgnoreQueryFilters().CountAsync(c => ids.Contains(c.Id), token) == ids.Length,
            IsolationLevel.ReadCommitted, cancellationToken);

        if (acceptAllChangesOnSuccess)
            ChangeTracker.AcceptAllChanges();
        return count;
    }

    private async Task ValidateWritesAsync(List<Comment> messages, CancellationToken cancellationToken)
    {
        await AccountErasure.CheckWritesAsync(this, messages, cancellationToken);
        foreach (var reply in messages)
        {
            if (reply.ReplyToType != ReplyTargetType.Comment)
                continue;
            var targetId = reply.ReplyToId ?? throw new InvalidOperationException("Missing reply target.");
            // Never hold a row lock during profile or task RPCs. Keep it through the outbox commit.
            var live = await Database.SqlQuery<bool>($"""
                SELECT EXISTS (
                    SELECT 1 FROM collaboration.comments
                    WHERE "Id" = {targetId} AND "TaskId" = {reply.TaskId}
                      AND "AuthorId" = {reply.ReplyToAuthorId} AND NOT "IsDeleted"
                      AND NOT "IsSystemComment" AND NOT "IsGenesisComment" FOR SHARE
                ) AS "Value"
                """).SingleAsync(cancellationToken);
            if (!live)
                throw new EntityNotFoundException("Comment", targetId);
        }
    }
}
