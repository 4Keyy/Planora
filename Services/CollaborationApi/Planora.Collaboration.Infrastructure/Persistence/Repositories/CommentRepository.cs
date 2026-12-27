using Planora.BuildingBlocks.Infrastructure.Persistence;
using Planora.Collaboration.Domain.Enums;

namespace Planora.Collaboration.Infrastructure.Persistence.Repositories
{
    public sealed class CommentRepository
        : BaseRepository<Comment, Guid, CollaborationDbContext>, ICommentRepository
    {
        public CommentRepository(CollaborationDbContext context) : base(context) { }

        public override async Task<Comment> AddAsync(Comment entity, CancellationToken cancellationToken = default)
        {
            await base.AddAsync(entity, cancellationToken);
            if (entity.AuthorId != Guid.Empty)
                Context.RequireLiveAccounts(entity);
            return entity;
        }

        // GetByIdAsync intentionally inherits the tracking base implementation. The Comment
        // aggregate uses PostgreSQL's `xmin` as an optimistic-concurrency token, which is a
        // shadow property captured only on a *tracked* read. An AsNoTracking load drops it,
        // so the subsequent UPDATE issues `WHERE xmin = 0`, matches no rows, and every edit
        // or delete fails with a spurious DbUpdateConcurrencyException. The base already
        // applies the `!IsDeleted` predicate, so no override is needed here.

        public async Task<(IReadOnlyList<Comment> Items, int TotalCount)> GetSliceByTaskIdAsync(
            Guid taskId, long offset, int limit, CancellationToken ct = default)
        {
            // Genesis (the task description) is no longer stored here — it is synthesised on
            // read from the live task description (single source of truth in Todo). Any legacy
            // genesis rows from the previous design are excluded so they never double up.
            var query = DbSet
                .AsNoTracking()
                .Where(c => c.TaskId == taskId && !c.IsDeleted && !c.IsGenesisComment);

            var totalCount = await query.CountAsync(ct);
            if (limit == 0 || offset >= totalCount)
                return (Array.Empty<Comment>(), totalCount);

            var items = await query
                .OrderBy(c => c.CreatedAt)
                .ThenBy(c => c.Id)
                .Skip((int)offset)
                .Take(limit)
                .ToListAsync(ct);

            return (items, totalCount);
        }

        public async Task SoftDeleteByTaskIdAsync(Guid taskId, Guid deletedBy, CancellationToken ct = default)
        {
            // Load-then-update instead of ExecuteUpdateAsync: works with all EF Core providers
            // including InMemory (used in unit tests). Comment counts per task are bounded, so
            // the extra round-trip is negligible. Changes are flushed by the caller's
            // UnitOfWork.SaveChangesAsync().
            var comments = await DbSet
                .Where(c => c.TaskId == taskId && !c.IsDeleted)
                .ToListAsync(ct);

            foreach (var comment in comments)
                comment.MarkAsDeleted(deletedBy);
        }

        public async Task<int> EraseAccountCommentsAsync(Guid authorId, CancellationToken ct = default)
        {
            if (authorId == Guid.Empty)
                return 0;

            if (!Context.Database.IsNpgsql())
                return await ApplyErasureAsync(authorId, ct);

            var retry = false;
            return await Context.Database.CreateExecutionStrategy().ExecuteAsync(async token =>
            {
                if (retry)
                    Context.ChangeTracker.Clear();
                retry = true;
                await using var transaction = await Context.Database.BeginTransactionAsync(
                    System.Data.IsolationLevel.ReadCommitted, token);

                await AccountErasure.RecordAsync(Context, authorId, token);

                // Acquire the locks BEFORE selecting replies. A writer already holding FOR SHARE
                // can still commit a new quote while we wait. The next statement needs a fresh snapshot.
                await Context.Database.ExecuteSqlInterpolatedAsync($"""
                    SELECT count(*) FROM (
                        SELECT 1 FROM collaboration.comments
                        WHERE "AuthorId" = {authorId} AND NOT "IsDeleted" ORDER BY "Id" FOR UPDATE
                    ) AS locked
                    """, token);
                var count = await ApplyErasureAsync(authorId, token);
                await transaction.CommitAsync(token);
                return count;
            }, ct);
        }

        private async Task<int> ApplyErasureAsync(Guid authorId, CancellationToken ct)
        {
            // Include retained replies and originals. A snapshot can outlive its target.
            // For a missing author ID require an exact comment match in the same branch.
            // Keep xmin on all affected rows for the single transactional save.
            var all = DbSet.IgnoreQueryFilters();
            var comments = await all
                .Select(c => new
                {
                    Comment = c,
                    RemoveQuote = c.ReplyToAuthorId == authorId ||
                        (c.ReplyToAuthorId == null && c.ReplyToType == ReplyTargetType.Comment &&
                         all.Any(target => target.Id == c.ReplyToId && target.TaskId == c.TaskId &&
                                           target.AuthorId == authorId))
                })
                .Where(row => (row.Comment.AuthorId == authorId && !row.Comment.IsDeleted) ||
                              row.Comment.SystemActorId == authorId || row.RemoveQuote)
                .ToListAsync(ct);

            foreach (var row in comments)
            {
                var comment = row.Comment;
                if (comment.AuthorId == authorId && !comment.IsDeleted)
                    comment.MarkAsDeleted(authorId);
                if (comment.SystemActorId == authorId)
                    comment.RemoveSystemActor(authorId);
                if (row.RemoveQuote)
                    comment.RemoveQuoteForDeletedAccount();
            }

            // PostgreSQL also commits the erasure receipt when no message has arrived yet.
            if (comments.Count != 0 || Context.Database.IsNpgsql())
                await Context.SaveChangesAsync(ct);
            return comments.Count;
        }

        public async Task SoftDeleteSubtaskActivityAsync(
            Guid parentTaskId, Guid subtaskId, Guid deletedBy, CancellationToken ct = default)
        {
            if (subtaskId == Guid.Empty)
                return;

            // Keep xmin-backed tracked updates in the same save as the reply-target flags.
            var comments = await DbSet
                .Where(c => c.TaskId == parentTaskId && c.IsSystemComment && !c.IsDeleted &&
                            c.SourceSubtaskId == subtaskId)
                .ToListAsync(ct);

            foreach (var comment in comments)
                comment.MarkAsDeleted(deletedBy);
        }

        public async Task<IReadOnlyDictionary<Guid, Comment>> GetLiveByIdsAsync(
            Guid taskId, IReadOnlyCollection<Guid> commentIds, CancellationToken ct = default)
        {
            if (commentIds.Count == 0)
                return new Dictionary<Guid, Comment>();

            // One indexed lookup for the whole page (PK + TaskId guard) — the TaskId predicate
            // keeps a forged id from ever surfacing another branch's content.
            var items = await DbSet
                .AsNoTracking()
                .Where(c => c.TaskId == taskId && !c.IsDeleted && commentIds.Contains(c.Id))
                .ToListAsync(ct);

            return items.ToDictionary(c => c.Id);
        }

        public async Task MarkSubtaskReplyTargetsDeletedAsync(
            Guid parentTaskId, Guid subtaskId, CancellationToken ct = default)
        {
            // Load-then-update keeps parity with the other cascade helpers (InMemory-friendly);
            // replies quoting one subtask are bounded per branch.
            var replies = await DbSet
                .Where(c => c.TaskId == parentTaskId && !c.IsDeleted &&
                            c.ReplyToType == ReplyTargetType.Subtask &&
                            c.ReplyToId == subtaskId && !c.ReplyToDeleted)
                .ToListAsync(ct);

            foreach (var reply in replies)
                reply.MarkReplyTargetDeleted();
        }
    }
}
