using Planora.Todo.Domain.Entities;
using System.Linq.Expressions;

namespace Planora.Todo.Domain.Repositories
{
    public interface ITodoRepository : IRepository<TodoItem>
    {
        Task<IReadOnlyList<TodoItem>> GetByUserIdAsync(Guid userId, CancellationToken cancellationToken = default);

        /// <summary>
        /// Soft-deletes every todo owned by a user (used when that user's account is deleted) and
        /// returns how many were affected. Loads tracked so the xmin concurrency token is captured;
        /// changes are flushed by the caller's unit of work.
        /// </summary>
        Task<int> SoftDeleteByUserIdAsync(Guid userId, Guid deletedBy, CancellationToken cancellationToken = default);
        Task<IReadOnlyList<TodoItem>> GetActiveByUserIdAsync(Guid userId, CancellationToken cancellationToken = default);
        Task<IReadOnlyList<TodoItem>> GetCompletedByUserIdAsync(Guid userId, CancellationToken cancellationToken = default);
        Task<IReadOnlyList<TodoItem>> GetByUserIdAndCategoryIdAsync(Guid userId, Guid categoryId, CancellationToken cancellationToken = default);
        Task<IReadOnlyList<TodoItem>> GetByCategoryIdAsync(Guid categoryId, CancellationToken cancellationToken = default);
        /// <summary>Atomically clears one user's own and viewer-specific references to a deleted category.</summary>
        Task<(int Owned, int Shared)> ClearDeletedCategoryAsync(Guid userId, Guid categoryId, CancellationToken cancellationToken);
        Task<int> GetUncompletedCountAsync(Guid userId, CancellationToken cancellationToken = default);
        Task<IReadOnlyList<TodoItem>> GetOverdueAsync(Guid userId, CancellationToken cancellationToken = default);
        Task<TodoItem?> GetByIdWithIncludesAsync(Guid id, CancellationToken cancellationToken = default);
        Task<TodoItem?> GetByIdWithIncludesTrackedAsync(Guid id, CancellationToken cancellationToken = default);
        Task<(IReadOnlyList<TodoItem> Items, int TotalCount)> FindPageWithIncludesAsync(
            Expression<Func<TodoItem, bool>> predicate,
            bool sortCompletedByCompletionTime,
            int pageNumber,
            int pageSize,
            CancellationToken cancellationToken = default);
        Task<IReadOnlyList<TodoItem>> FindWithIncludesAsync(
            Expression<Func<TodoItem, bool>> predicate,
            CancellationToken cancellationToken = default);
        /// <summary>
        /// One page of <paramref name="predicate"/>'s matches with tags, shares and workers loaded.
        /// When <paramref name="sortCompletedByCompletionTime"/> is false, open tasks come first by
        /// CreatedAt descending, then tasks effectively hidden for <paramref name="viewerId"/>, urgent
        /// ones first (not Done and either Urgent priority or due today UTC or earlier), then CreatedAt descending.
        /// Id ascending breaks active-list ties; without a viewer only CreatedAt descending and Id apply.
        /// When true, orders newest-completed first; with a <paramref name="viewerId"/> a task that
        /// viewer completed only for themselves sorts by
        /// <em>their</em> completion time, because the owner's <c>CompletedAt</c> stays empty until the
        /// owner closes the task.
        /// </summary>
        Task<(IReadOnlyList<TodoItem> Items, int TotalCount)> GetPagedWithIncludesAsync(
            Expression<Func<TodoItem, bool>> predicate,
            int pageNumber,
            int pageSize,
            bool sortCompletedByCompletionTime,
            Guid? viewerId,
            CancellationToken cancellationToken = default);

        /// <summary>
        /// Returns the number of active (not done, not deleted) tasks the user is currently working on as a worker.
        /// </summary>
        Task<int> GetActiveWorkerTaskCountAsync(Guid userId, CancellationToken cancellationToken = default);

        /// <summary>
        /// Returns the subtasks (children) of a parent task, oldest first, with includes. Read-only.
        /// </summary>
        Task<IReadOnlyList<TodoItem>> GetSubtasksAsync(Guid parentTodoId, CancellationToken cancellationToken = default);

        /// <summary>
        /// Returns the tracked subtasks of a parent task so they can be mutated (e.g. to propagate
        /// the parent's category/visibility changes or to soft-delete them with the parent).
        /// </summary>
        Task<IReadOnlyList<TodoItem>> GetSubtasksTrackedAsync(Guid parentTodoId, CancellationToken cancellationToken = default);

        /// <summary>
        /// True when the parent task has no subtask still open — i.e. every subtask is done, or there
        /// are no subtasks at all. Used to decide between the "ready for review" and the
        /// "all participants done (subtasks remain)" notification. A single EXISTS query, no load.
        /// </summary>
        Task<bool> AreAllSubtasksCompletedAsync(Guid parentTodoId, CancellationToken cancellationToken = default);

        /// <summary>
        /// For each given parent task, the number of its subtasks that are still open (not done, not
        /// deleted). A single grouped query over the parent index. Parents with no open subtask are
        /// omitted from the result (callers treat a missing key as 0). Subtask ids passed in simply
        /// yield no children. Empty input returns an empty map without hitting the database.
        /// </summary>
        Task<IReadOnlyDictionary<Guid, int>> GetOpenSubtaskCountsAsync(
            IReadOnlyCollection<Guid> parentTodoIds,
            CancellationToken cancellationToken = default);

        /// <summary>
        /// The id, owner and owner's category of every task matching <paramref name="predicate"/> — a
        /// narrow, untracked projection with no includes, for tallies that group by a category the
        /// row alone cannot tell (a friend's shared task is filed under the viewer's own category).
        /// </summary>
        Task<IReadOnlyList<TodoCategoryKey>> GetCategoryKeysAsync(
            Expression<Func<TodoItem, bool>> predicate,
            CancellationToken cancellationToken = default);

        /// <summary>
        /// Projects only directed shares between the caller and current friends, without tracking.
        /// The predicate restricts eligible tasks; recipients are filtered before projection.
        /// </summary>
        Task<IReadOnlyList<TodoFriendShareKey>> GetFriendShareKeysAsync(
            Expression<Func<TodoItem, bool>> predicate,
            Guid userId,
            IReadOnlyCollection<Guid> friendIds,
            CancellationToken cancellationToken = default);

        /// <summary>
        /// Removes all TodoItemShare rows that represent sharing between two users whose
        /// friendship has been revoked. Deletes shares in both directions.
        /// </summary>
        Task RemoveSharesBetweenUsersAsync(Guid userId, Guid friendId, CancellationToken cancellationToken = default);

        /// <summary>
        /// Tracks targeted share/worker removal in both owner directions, including subtasks and
        /// historical workers without shares. Returns changed aggregates with their original xmin;
        /// the caller stages sync events and saves the entire write set once.
        /// </summary>
        Task<IReadOnlyList<TodoItem>> StageRevokeFriendshipAccessAsync(
            Guid userId, Guid friendId, Guid? revokedEpoch, CancellationToken cancellationToken = default);

        /// <summary>
        /// Removes what a deleted account left on other people's tasks: the shares naming it, its
        /// "in progress" worker rows and its per-viewer preferences (personal category, hidden flag,
        /// personal completion). Tracked removals — the caller saves. Returns the number of rows removed.
        /// </summary>
        Task<int> RemoveUserFromOthersTodosAsync(Guid userId, CancellationToken cancellationToken = default);
    }
}
