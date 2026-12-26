using System.Data;
using Planora.BuildingBlocks.Domain.Exceptions;

namespace Planora.Collaboration.Infrastructure.Persistence;

public sealed partial class CollaborationDbContext
{
    // Only new replies staged via the repository need a live source. Historical snapshots
    // can legitimately outlive their targets and must remain loadable during backfill.
    private List<Comment>? _pendingReplies;

    internal void RequireLiveTarget(Comment reply) => (_pendingReplies ??= []).Add(reply);

    public override async Task<int> SaveChangesAsync(bool acceptAllChangesOnSuccess, CancellationToken cancellationToken = default)
    {
        if (_pendingReplies is null || !Database.IsNpgsql())
            return await base.SaveChangesAsync(acceptAllChangesOnSuccess, cancellationToken);

        var replies = _pendingReplies;
        replies.RemoveAll(reply => Entry(reply).State != EntityState.Added);
        if (replies.Count == 0)
            return await base.SaveChangesAsync(acceptAllChangesOnSuccess, cancellationToken);

        if (Database.CurrentTransaction is not null)
        {
            // The outer execution strategy may retry the entire transaction with the same IDs.
            await LockTargetsAsync(replies, cancellationToken);
            return await base.SaveChangesAsync(acceptAllChangesOnSuccess, cancellationToken);
        }

        var ids = replies.Select(reply => reply.Id).ToArray();
        var count = await Database.CreateExecutionStrategy().ExecuteInTransactionAsync(
            async token =>
            {
                await LockTargetsAsync(replies, token);
                return await base.SaveChangesAsync(acceptAllChangesOnSuccess: false, token);
            },
            async token => await Comments.IgnoreQueryFilters().CountAsync(c => ids.Contains(c.Id), token) == ids.Length,
            IsolationLevel.ReadCommitted, cancellationToken);

        if (acceptAllChangesOnSuccess)
            ChangeTracker.AcceptAllChanges();
        return count;
    }

    private async Task LockTargetsAsync(List<Comment> replies, CancellationToken cancellationToken)
    {
        foreach (var reply in replies)
        {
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
