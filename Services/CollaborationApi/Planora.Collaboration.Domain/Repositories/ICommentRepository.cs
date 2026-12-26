using Planora.BuildingBlocks.Domain.Interfaces;
using Planora.Collaboration.Domain.Entities;

namespace Planora.Collaboration.Domain.Repositories
{
    public interface ICommentRepository : IRepository<Comment>
    {
        /// <summary>
        /// Returns a zero-based slice of live, stored non-genesis rows ordered by CreatedAt then Id.
        /// TotalCount covers all matching rows, including when the requested slice is empty.
        /// </summary>
        Task<(IReadOnlyList<Comment> Items, int TotalCount)> GetSliceByTaskIdAsync(
            Guid taskId, long offset, int limit, CancellationToken ct = default);
        Task SoftDeleteByTaskIdAsync(Guid taskId, Guid deletedBy, CancellationToken ct = default);

        /// <summary>
        /// Account deletion only. Soft-deletes authored comments and clears quotes of the
        /// account in surviving and retained replies. Returns the number of distinct rows
        /// changed. Owns the transaction so concurrent replies cannot escape cleanup.
        /// </summary>
        Task<int> EraseAccountCommentsAsync(Guid authorId, CancellationToken ct = default);

        /// <summary>
        /// Soft-deletes identity-backed subtask activity within its parent branch. Legacy entries
        /// without a source identity are preserved; display text is not used to infer identity.
        /// </summary>
        Task SoftDeleteSubtaskActivityAsync(
            Guid parentTaskId, Guid subtaskId, Guid deletedBy, CancellationToken ct = default);

        /// <summary>
        /// Batch-loads the live (non-deleted) comments with the given ids inside one task's
        /// branch. Used by the timeline read to refresh reply quotes from their live targets
        /// (live preview + deletion detection) in a single indexed query — never one query
        /// per reply.
        /// </summary>
        Task<IReadOnlyDictionary<Guid, Comment>> GetLiveByIdsAsync(
            Guid taskId, IReadOnlyCollection<Guid> commentIds, CancellationToken ct = default);

        /// <summary>
        /// Flags every reply in the parent branch that quotes the given subtask as
        /// "target deleted". The replies themselves survive with their snapshot preview.
        /// Naturally idempotent. Changes are flushed by the caller's unit of work.
        /// </summary>
        Task MarkSubtaskReplyTargetsDeletedAsync(
            Guid parentTaskId, Guid subtaskId, CancellationToken ct = default);
    }
}
