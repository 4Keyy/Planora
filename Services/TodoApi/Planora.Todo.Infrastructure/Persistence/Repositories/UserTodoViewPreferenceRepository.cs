using Planora.Todo.Domain.Entities;
using Planora.Todo.Domain.Repositories;
using Microsoft.EntityFrameworkCore;

namespace Planora.Todo.Infrastructure.Persistence.Repositories
{
    public sealed class UserTodoViewPreferenceRepository : IUserTodoViewPreferenceRepository
    {
        private readonly TodoDbContext _context;

        public UserTodoViewPreferenceRepository(TodoDbContext context)
        {
            _context = context;
        }

        public async Task<List<Guid>> GetHiddenTodoIdsAsync(Guid viewerId, CancellationToken cancellationToken = default)
        {
            return await _context.UserTodoViewPreferences
                .Where(p => p.ViewerId == viewerId && p.HiddenByViewer)
                .Select(p => p.TodoItemId)
                .ToListAsync(cancellationToken);
        }

        public async Task<List<Guid>> GetCompletedTodoIdsByViewerAsync(Guid viewerId, CancellationToken cancellationToken = default)
        {
            return await _context.UserTodoViewPreferences
                .Where(p => p.ViewerId == viewerId && p.CompletedByViewer)
                .Select(p => p.TodoItemId)
                .ToListAsync(cancellationToken);
        }

        public async Task<List<Guid>> GetCompletedTodoIdsByViewerInWindowAsync(
            Guid viewerId,
            DateTime? completedFrom,
            DateTime? completedTo,
            CancellationToken cancellationToken = default)
        {
            return await _context.UserTodoViewPreferences
                .Where(p => p.ViewerId == viewerId
                            && p.CompletedByViewer
                            && p.CompletedByViewerAt.HasValue
                            && (!completedFrom.HasValue || p.CompletedByViewerAt.Value >= completedFrom.Value)
                            && (!completedTo.HasValue || p.CompletedByViewerAt.Value <= completedTo.Value))
                .Select(p => p.TodoItemId)
                .ToListAsync(cancellationToken);
        }

        public async Task<IReadOnlyDictionary<Guid, UserTodoViewPreference>> GetByViewerIdAsync(Guid viewerId, CancellationToken cancellationToken = default)
        {
            return await _context.UserTodoViewPreferences
                .Where(p => p.ViewerId == viewerId)
                .ToDictionaryAsync(p => p.TodoItemId, cancellationToken);
        }

        public async Task<IReadOnlyDictionary<Guid, UserTodoViewPreference>> GetByViewerIdForTodosAsync(
            Guid viewerId,
            IReadOnlyCollection<Guid> todoItemIds,
            CancellationToken cancellationToken = default)
        {
            if (todoItemIds.Count == 0)
                return new Dictionary<Guid, UserTodoViewPreference>();

            return await _context.UserTodoViewPreferences
                .Where(p => p.ViewerId == viewerId && todoItemIds.Contains(p.TodoItemId))
                .ToDictionaryAsync(p => p.TodoItemId, cancellationToken);
        }

        public Task<List<Guid>> GetTodoIdsByViewerCategoryAsync(
            Guid viewerId,
            Guid categoryId,
            CancellationToken cancellationToken = default)
            => GetTodoIdsByViewerCategoriesAsync(viewerId, [categoryId], cancellationToken);

        public async Task<List<Guid>> GetTodoIdsByViewerCategoriesAsync(
            Guid viewerId,
            Guid[] categoryIds,
            CancellationToken cancellationToken = default)
        {
            if (categoryIds.Length == 0) return [];
            return await _context.UserTodoViewPreferences
                .Where(p => p.ViewerId == viewerId && p.ViewerCategoryId.HasValue && categoryIds.Contains(p.ViewerCategoryId.Value))
                .Select(p => p.TodoItemId)
                .ToListAsync(cancellationToken);
        }

        public async Task<IReadOnlyDictionary<Guid, Guid>> GetViewerCategoryAssignmentsAsync(
            Guid viewerId,
            CancellationToken cancellationToken = default)
        {
            return await _context.UserTodoViewPreferences
                .AsNoTracking()
                .Where(p => p.ViewerId == viewerId && p.ViewerCategoryId != null)
                .ToDictionaryAsync(p => p.TodoItemId, p => p.ViewerCategoryId!.Value, cancellationToken);
        }

        public async Task<UserTodoViewPreference?> GetAsync(Guid viewerId, Guid todoItemId, CancellationToken cancellationToken = default)
        {
            return await _context.UserTodoViewPreferences
                .FirstOrDefaultAsync(
                    p => p.ViewerId == viewerId && p.TodoItemId == todoItemId,
                    cancellationToken);
        }

        public async Task<HashSet<Guid>> GetCompletedViewerIdsForTodoAsync(Guid todoItemId, CancellationToken cancellationToken = default)
        {
            var ids = await _context.UserTodoViewPreferences
                .AsNoTracking()
                .Where(p => p.TodoItemId == todoItemId && p.CompletedByViewer)
                .Select(p => p.ViewerId)
                .ToListAsync(cancellationToken);
            return new HashSet<Guid>(ids);
        }

        public async Task<int> ClearCompletedByViewerForTodoAsync(Guid todoItemId, CancellationToken cancellationToken = default)
        {
            // Legacy immediate reset; callers that also stage mutations/events use the staged variant.
            return await _context.UserTodoViewPreferences
                .Where(p => p.TodoItemId == todoItemId && p.CompletedByViewer)
                .ExecuteUpdateAsync(s => s
                    .SetProperty(p => p.CompletedByViewer, false)
                    .SetProperty(p => p.CompletedByViewerAt, (DateTime?)null),
                    cancellationToken);
        }

        public async Task<int> StageClearCompletedByViewerForTodoAsync(Guid todoItemId, CancellationToken cancellationToken = default)
        {
            var preferences = await _context.UserTodoViewPreferences
                .AsTracking()
                .Where(p => p.TodoItemId == todoItemId && p.CompletedByViewer)
                .ToListAsync(cancellationToken);

            foreach (var preference in preferences)
            {
                preference.CompletedByViewer = false;
                preference.CompletedByViewerAt = null;
            }

            return preferences.Count;
        }

        public async Task UpsertAsync(UserTodoViewPreference preference, CancellationToken cancellationToken = default)
        {
            // Check for a tracked instance first to avoid detached-entity conflicts
            var trackedEntry = _context.ChangeTracker
                .Entries<UserTodoViewPreference>()
                .FirstOrDefault(e =>
                    e.Entity.ViewerId == preference.ViewerId &&
                    e.Entity.TodoItemId == preference.TodoItemId);

            if (trackedEntry is not null)
            {
                // GetAsync returns this tracked instance. EF detects precisely the
                // fields changed by the command, leaving concurrent edits to other fields alone.
                if (ReferenceEquals(trackedEntry.Entity, preference)) return;

                trackedEntry.Entity.HiddenByViewer = preference.HiddenByViewer;
                trackedEntry.Entity.ViewerCategoryId = preference.ViewerCategoryId;
                trackedEntry.Entity.CompletedByViewer = preference.CompletedByViewer;
                trackedEntry.Entity.CompletedByViewerAt = preference.CompletedByViewerAt;
                trackedEntry.State = EntityState.Modified;
                return;
            }

            var existing = await _context.UserTodoViewPreferences
                .AsNoTracking()
                .FirstOrDefaultAsync(
                    p => p.ViewerId == preference.ViewerId && p.TodoItemId == preference.TodoItemId,
                    cancellationToken);

            if (existing is null)
                _context.UserTodoViewPreferences.Add(preference);
            else
                _context.UserTodoViewPreferences.Update(preference);
        }
    }
}
