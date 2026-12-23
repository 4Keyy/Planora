using Planora.Todo.Domain.Entities;

namespace Planora.Todo.Domain.Repositories
{
    public interface IUserTodoViewPreferenceRepository
    {
        Task<List<Guid>> GetHiddenTodoIdsAsync(Guid viewerId, CancellationToken cancellationToken = default);
        Task<List<Guid>> GetCompletedTodoIdsByViewerAsync(Guid viewerId, CancellationToken cancellationToken = default);

        /// <summary>
        /// The tasks this viewer completed for themselves inside the window (inclusive bounds, either
        /// optional). The completed archive's date filter matches a friend's task by this while its
        /// owner has not closed it, because until then the task has no <c>CompletedAt</c>.
        /// </summary>
        Task<List<Guid>> GetCompletedTodoIdsByViewerInWindowAsync(
            Guid viewerId,
            DateTime? completedFrom,
            DateTime? completedTo,
            CancellationToken cancellationToken = default);
        Task<IReadOnlyDictionary<Guid, UserTodoViewPreference>> GetByViewerIdAsync(Guid viewerId, CancellationToken cancellationToken = default);
        Task<IReadOnlyDictionary<Guid, UserTodoViewPreference>> GetByViewerIdForTodosAsync(
            Guid viewerId,
            IReadOnlyCollection<Guid> todoItemIds,
            CancellationToken cancellationToken = default);
        Task<List<Guid>> GetTodoIdsByViewerCategoryAsync(Guid viewerId, Guid categoryId, CancellationToken cancellationToken = default);
        Task<List<Guid>> GetTodoIdsByViewerCategoriesAsync(Guid viewerId, Guid[] categoryIds, CancellationToken cancellationToken = default);
        /// <summary>
        /// Every task this viewer filed under one of their own categories, as task id → category id.
        /// </summary>
        Task<IReadOnlyDictionary<Guid, Guid>> GetViewerCategoryAssignmentsAsync(
            Guid viewerId,
            CancellationToken cancellationToken = default);
        Task<UserTodoViewPreference?> GetAsync(Guid viewerId, Guid todoItemId, CancellationToken cancellationToken = default);

        /// <summary>
        /// The set of viewers who have marked this task complete (per-viewer completion). Used to
        /// detect when every collaborator except the author has finished, which drives the
        /// "ready for review" / "all participants done" author notifications.
        /// </summary>
        Task<HashSet<Guid>> GetCompletedViewerIdsForTodoAsync(Guid todoItemId, CancellationToken cancellationToken = default);

        /// <summary>
        /// Bulk-clears every viewer's per-viewer completion (<c>CompletedByViewer = false</c>,
        /// <c>CompletedByViewerAt = null</c>) for one task in an immediate SQL UPDATE.
        /// Returns the number of rows reset. For a caller-owned save, use the staged variant.
        /// </summary>
        Task<int> ClearCompletedByViewerForTodoAsync(Guid todoItemId, CancellationToken cancellationToken = default);

        /// <summary>
        /// Tracks resets of the currently completed viewer rows for the caller's next save.
        /// Returns the number of tracked resets; other preference fields remain unchanged.
        /// </summary>
        Task<int> StageClearCompletedByViewerForTodoAsync(Guid todoItemId, CancellationToken cancellationToken = default);

        Task UpsertAsync(UserTodoViewPreference preference, CancellationToken cancellationToken = default);
    }
}
