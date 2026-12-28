using Planora.Todo.Application.Common;
using Planora.BuildingBlocks.Application.Pagination;
using Planora.BuildingBlocks.Application.Context;
using Planora.Todo.Application.DTOs;
using Planora.Todo.Application.Features.Todos;
using Planora.Todo.Application.Interfaces;
using Planora.Todo.Application.Services;
using Planora.Todo.Domain.Enums;
using Planora.Todo.Domain.Repositories;
using Planora.Todo.Domain.ValueObjects;
using System.Linq;
using System.Linq.Expressions;

namespace Planora.Todo.Application.Features.Todos.Queries.GetUserTodos
{
    public sealed class GetUserTodosQueryHandler : IRequestHandler<GetUserTodosQuery, PagedResult<TodoItemDto>>
    {
        // Labels are optional. A stalled Category service must not consume the
        // entire client timeout or get a new timeout for each author or batch.
        private static readonly TimeSpan CategoryLookupTimeout = TimeSpan.FromSeconds(2);

        private readonly ITodoRepository _repository;
        private readonly IMapper _mapper;
        private readonly ILogger<GetUserTodosQueryHandler> _logger;
        private readonly ICurrentUserContext _currentUserContext;
        private readonly ICategoryGrpcClient _categoryGrpcClient;
        private readonly IFriendshipService _friendshipService;
        private readonly IUserTodoViewPreferenceRepository _viewerPreferenceRepository;

        public GetUserTodosQueryHandler(
            ITodoRepository repository,
            IMapper mapper,
            ILogger<GetUserTodosQueryHandler> logger,
            ICurrentUserContext currentUserContext,
            ICategoryGrpcClient categoryGrpcClient,
            IFriendshipService friendshipService,
            IUserTodoViewPreferenceRepository viewerPreferenceRepository)
        {
            _repository = repository;
            _mapper = mapper;
            _logger = logger;
            _currentUserContext = currentUserContext;
            _categoryGrpcClient = categoryGrpcClient;
            _friendshipService = friendshipService;
            _viewerPreferenceRepository = viewerPreferenceRepository;
        }

        public async Task<PagedResult<TodoItemDto>> Handle(
            GetUserTodosQuery request,
            CancellationToken cancellationToken)
        {
            var userId = request.UserId ?? _currentUserContext.UserId;
            if (userId == Guid.Empty)
                throw new UnauthorizedAccessException("User context is not available");

            // Parse statuses beforehand to avoid issues in the predicate
            List<TodoStatus>? requestedStatuses = null;
            if (!string.IsNullOrEmpty(request.Status))
            {
                requestedStatuses = request.Status
                    .Split(',', StringSplitOptions.RemoveEmptyEntries)
                    .Select(s => TodoStatusExtensions.FromString(s.Trim()))
                    .Where(s => s.HasValue)
                    .Select(s => s!.Value)
                    .ToList();
            }

            var friendIds = (AllFriendsSnapshotAudience.Current(await _friendshipService.GetFriendshipsAsync(userId, cancellationToken))).ToList();
            _logger.LogInformation("Retrieved {Count} friends for user {UserId}", friendIds.Count, userId);

            // Keep the original single-category parameter. Repeated categoryIds
            // form a union with it and require only one viewer-preference query.
            var requestedCategories = request.CategoryIds ?? [];
            var categoryIdsFilter = request.CategoryId is Guid single
                ? requestedCategories.Append(single).Distinct().ToArray()
                : requestedCategories.Distinct().ToArray();
            List<Guid> viewerCategoryTodoIds = categoryIdsFilter.Length switch
            {
                0 => [],
                1 => await _viewerPreferenceRepository.GetTodoIdsByViewerCategoryAsync(
                    userId, categoryIdsFilter[0], cancellationToken),
                _ => await _viewerPreferenceRepository.GetTodoIdsByViewerCategoriesAsync(
                    userId, categoryIdsFilter, cancellationToken),
            };

            // Pre-load IDs of tasks that this viewer personally marked as completed
            var viewerCompletedIds = await _viewerPreferenceRepository.GetCompletedTodoIdsByViewerAsync(
                userId, cancellationToken);

            var sortCompletedByCompletionTime =
                request.IsCompleted == true ||
                (requestedStatuses is { Count: > 0 } && requestedStatuses.All(s => s == TodoStatus.Done));

            var viewerHiddenIds = sortCompletedByCompletionTime
                ? await _viewerPreferenceRepository.GetHiddenTodoIdsAsync(userId, cancellationToken)
                : new List<Guid>();

            // Build predicate: own todos OR friend-visible todos.
            // Viewer category filters can be pushed into the shared-task branch using
            // the viewer preference IDs, so the database can count/page before enrichment.
            // Normalize the completion-date window to UTC instants. The client sends ISO timestamps
            // with an explicit offset; ToUniversalTime() yields a Kind=Utc value so the EF Core
            // comparison against the (UTC) CompletedAt column is unambiguous for Npgsql.
            var completedFrom = request.CompletedFrom?.ToUniversalTime();
            var completedTo = request.CompletedTo?.ToUniversalTime();

            // A friend's task this viewer completed only for themselves has no CompletedAt until its
            // owner closes it; the date filter matches it by the viewer's own completion time.
            var viewerCompletedInWindowIds = completedFrom.HasValue || completedTo.HasValue
                ? await _viewerPreferenceRepository.GetCompletedTodoIdsByViewerInWindowAsync(
                    userId, completedFrom, completedTo, cancellationToken)
                : new List<Guid>();

            var predicate = BuildPredicateWithFriends(
                userId,
                friendIds,
                request,
                requestedStatuses,
                categoryIdsFilter,
                viewerCategoryTodoIds,
                viewerCompletedIds,
                viewerHiddenIds,
                viewerCompletedInWindowIds,
                completedFrom,
                completedTo);

            var (paginatedItems, totalCount) = await _repository.GetPagedWithIncludesAsync(
                predicate,
                request.PageNumber,
                request.PageSize,
                sortCompletedByCompletionTime,
                userId,
                cancellationToken);

            var pageTodoIds = paginatedItems.Select(item => item.Id).ToList();
            var viewerPreferences = await _viewerPreferenceRepository.GetByViewerIdForTodosAsync(
                userId,
                pageTodoIds,
                cancellationToken);

            // How many subtasks are still open per task on this page — drives the "finish a task that
            // still has unfinished subtasks?" confirmation in the UI. One grouped query for the whole
            // page; a missing key means zero open subtasks. (Coalesced for the unit-test mock, whose
            // unconfigured async method yields a null map.)
            var openSubtaskCounts = await _repository.GetOpenSubtaskCountsAsync(pageTodoIds, cancellationToken)
                ?? new Dictionary<Guid, int>();

            var dtos = new List<TodoItemDto>(paginatedItems.Count);

            _logger.LogInformation("Enriching {Count} todos with category data via gRPC", paginatedItems.Count);

            // Gather unique effective category IDs (viewer's own category) and fetch all at once
            var categoryIds = paginatedItems
                .Select(i =>
                {
                    viewerPreferences.TryGetValue(i.Id, out var preference);
                    return TodoViewerStateResolver.GetEffectiveCategoryId(i, userId, preference);
                })
                .Where(id => id.HasValue)
                .Select(id => new CategoryLookup(userId, id!.Value))
                .Distinct()
                .ToList();

            // Never mix the viewer's personal selection with the optional author hint.
            // A masked task has no hint and needs no request for its author's label.
            var authorKeys = paginatedItems
                .Where(item => item.UserId != userId && item.CategoryId.HasValue &&
                    (request.RevealHidden || !TodoViewerStateResolver.GetEffectiveHidden(
                        item, userId, viewerPreferences.GetValueOrDefault(item.Id))))
                .Select(item => new CategoryLookup(item.UserId, item.CategoryId!.Value))
                .Distinct()
                .ToList();

            using var lookup = categoryIds.Count + authorKeys.Count > 0
                ? CancellationTokenSource.CreateLinkedTokenSource(cancellationToken)
                : null;
            lookup?.CancelAfter(CategoryLookupTimeout);
            var lookupToken = lookup?.Token ?? cancellationToken;
            var categoryCache = await LoadCategoriesAsync(categoryIds, lookupToken, cancellationToken);
            var authorCategoryCache = await LoadCategoriesAsync(authorKeys, lookupToken, cancellationToken);
            cancellationToken.ThrowIfCancellationRequested();

            foreach (var item in paginatedItems)
            {
                viewerPreferences.TryGetValue(item.Id, out var preference);
                var effectiveHidden = TodoViewerStateResolver.GetEffectiveHidden(item, userId, preference);
                var effectiveCategoryId = TodoViewerStateResolver.GetEffectiveCategoryId(item, userId, preference);
                var isViewerOwner = item.UserId == userId;
                var completedByViewer = !isViewerOwner && (preference?.CompletedByViewer == true);

                if (effectiveHidden && !request.RevealHidden)
                {
                    // Return minimal DTO for hidden tasks — no sensitive data
                    CategoryInfo? hiddenCat = null;
                    if (effectiveCategoryId.HasValue)
                        categoryCache.TryGetValue(new CategoryLookup(userId, effectiveCategoryId.Value), out hiddenCat);

                    if (HiddenTodoDtoFactory.ShouldMask(item, userId, effectiveHidden))
                    {
                        dtos.Add(HiddenTodoDtoFactory.CreateMasked(item, userId, effectiveCategoryId, hiddenCat));
                        continue;
                    }

                    dtos.Add(new TodoItemDto
                    {
                        Id = item.Id,
                        UserId = item.UserId,
                        Title = item.Title,
                        Hidden = true,
                        Status = item.Status.Display(),
                        Priority = item.Priority.ToString(),
                        IsPublic = item.IsPublic,
                        IsCompleted = item.IsCompleted,
                        OwnerCompleted = item.IsCompleted,
                        Tags = Array.Empty<string>(),
                        CreatedAt = item.CreatedAt,
                        SharedWithUserIds = Array.Empty<Guid>(),
                        HasSharedAudience = TodoViewerStateResolver.HasSharedAudience(item),
                        IsVisuallyUrgent = TodoViewerStateResolver.IsVisuallyUrgent(item),
                        CategoryId = effectiveCategoryId,
                        CategoryName = hiddenCat?.Name,
                        CategoryColor = hiddenCat?.Color,
                        CategoryIcon = hiddenCat?.Icon,
                        WorkerCount = item.Workers.Count,
                        WorkerUserIds = item.Workers.Select(w => w.UserId).ToList(),
                        RequiredWorkers = item.RequiredWorkers,
                        IsWorking = item.UserId != userId && item.Workers.Any(w => w.UserId == userId),
                    });
                    continue;
                }

                var dto = TodoAccessPolicy.RedactAudience(item, userId, _mapper.Map<TodoItemDto>(item)) with
                {
                    Hidden = effectiveHidden,
                    CategoryId = effectiveCategoryId,
                    CategoryName = null,
                    CategoryColor = null,
                    CategoryIcon = null,
                    WorkerCount = item.Workers.Count,
                    WorkerUserIds = item.Workers.Select(w => w.UserId).ToList(),
                    RequiredWorkers = item.RequiredWorkers,
                    IsWorking = !isViewerOwner && item.Workers.Any(w => w.UserId == userId),
                    IsCompletedByViewer = !isViewerOwner ? completedByViewer : null,
                    Status = completedByViewer ? "Done" : item.Status.Display(),
                    IsCompleted = completedByViewer || item.IsCompleted,
                    // While the owner has not closed it, a task the viewer completed for themselves is
                    // completed — for this reader — at the moment they completed it. The archive's
                    // deletion countdown and the retention pass both count from that moment.
                    CompletedAt = item.CompletedAt ?? (completedByViewer ? preference?.CompletedByViewerAt : null),
                    OpenSubtaskCount = openSubtaskCounts.GetValueOrDefault(item.Id),
                };

                if (effectiveCategoryId.HasValue && categoryCache.TryGetValue(new CategoryLookup(userId, effectiveCategoryId.Value), out var cat))
                {
                    dto = dto with
                    {
                        CategoryName  = cat?.Name,
                        CategoryColor = cat?.Color,
                        CategoryIcon  = cat?.Icon,
                    };
                }

                if (!isViewerOwner && item.CategoryId.HasValue &&
                    authorCategoryCache.TryGetValue(new CategoryLookup(item.UserId, item.CategoryId.Value), out var authorCat))
                {
                    dto = dto with
                    {
                        AuthorCategoryName  = authorCat?.Name,
                        AuthorCategoryColor = authorCat?.Color,
                        AuthorCategoryIcon  = authorCat?.Icon,
                    };
                }

                dtos.Add(dto);
            }

            _logger.LogInformation("Retrieved {Count} todos for user {UserId}", paginatedItems.Count, userId);

            return new PagedResult<TodoItemDto>(dtos, request.PageNumber, request.PageSize, totalCount);
        }

        private async Task<IReadOnlyDictionary<CategoryLookup, CategoryInfo>> LoadCategoriesAsync(
            List<CategoryLookup> keys, CancellationToken lookupToken, CancellationToken callerToken)
        {
            callerToken.ThrowIfCancellationRequested();
            if (keys.Count == 0 || lookupToken.IsCancellationRequested)
                return new Dictionary<CategoryLookup, CategoryInfo>();
            try
            {
                if (keys.Count > 1)
                    return await _categoryGrpcClient.GetCategoryInfosAsync(keys, lookupToken);

                var key = keys[0];
                var category = await _categoryGrpcClient.GetCategoryInfoAsync(key.CategoryId, key.UserId, lookupToken);
                return category is null
                    ? new Dictionary<CategoryLookup, CategoryInfo>()
                    : new Dictionary<CategoryLookup, CategoryInfo> { [key] = category };
            }
            catch (Exception ex)
            {
                // Preserve caller cancellation even when gRPC reports the linked token.
                callerToken.ThrowIfCancellationRequested();
                // Optional enrichment must not retry a failed batch as individual calls.
                _logger.LogWarning(ex, "Failed to fetch {Count} category labels", keys.Count);
                return new Dictionary<CategoryLookup, CategoryInfo>();
            }
        }

        private static Expression<Func<TodoItem, bool>> BuildPredicateWithFriends(
            Guid userId,
            List<Guid> friendIds,
            GetUserTodosQuery request,
            List<TodoStatus>? requestedStatuses,
            Guid[] categoryIdsFilter,
            List<Guid> viewerCategoryTodoIds,
            List<Guid> viewerCompletedIds,
            List<Guid> viewerHiddenIds,
            List<Guid> viewerCompletedInWindowIds,
            DateTime? completedFrom,
            DateTime? completedTo)
        {
            var hasCategoryFilter = categoryIdsFilter.Length > 0;
            var hasCompletionWindow = completedFrom.HasValue || completedTo.HasValue;

            // Determine if the query is effectively asking for active or completed tasks
            // either via explicit isCompleted flag or via status list.
            var isAskingForCompleted = request.IsCompleted == true || 
                (requestedStatuses != null && requestedStatuses.Count > 0 && requestedStatuses.All(s => s == TodoStatus.Done));
            
            var isAskingForActive = request.IsCompleted == false || 
                (requestedStatuses != null && requestedStatuses.Count > 0 && requestedStatuses.All(s => s != TodoStatus.Done));

            var includeSubtasks = request.IncludeSubtasks;

            Expression<Func<TodoItem, bool>> filters = x => !x.IsDeleted &&
                       // Subtasks live only inside their parent's branch — never in task lists.
                       (includeSubtasks || x.ParentTodoId == null) &&
                       (requestedStatuses == null || requestedStatuses.Contains(x.Status)) &&

                       // Completion-date window (inclusive). A task matches by its CompletedAt; a
                       // friend's task the viewer completed only for themselves has none yet and matches
                       // by the viewer's own completion time. An unfinished task has no completion date
                       // to match against, so either bound excludes it.
                       (!hasCompletionWindow ||
                        (x.CompletedAt.HasValue &&
                         (!completedFrom.HasValue || x.CompletedAt.Value >= completedFrom.Value) &&
                         (!completedTo.HasValue || x.CompletedAt.Value <= completedTo.Value)) ||
                        (!x.CompletedAt.HasValue && x.UserId != userId && viewerCompletedInWindowIds.Contains(x.Id))) &&

                       // Masked shared tasks do not belong in the completed archive. Apply this before
                       // count/page, while keeping viewer completion intact so expired rows stay out of
                       // active lists. Private owner tasks retain their readable hidden representation;
                       // a shared task's legacy global Hidden flag only applies to its owner.
                       (!isAskingForCompleted ||
                        (!x.IsPublic && !x.SharedWith.Any()) ||
                        (!viewerHiddenIds.Contains(x.Id) && !(x.UserId == userId && x.Hidden))) &&

                       // Filter by viewer completion state:
                       // 1. If asking for completed: show globally Done OR viewer-completed
                       // 2. If asking for active: show globally not-Done AND not viewer-completed
                       // 3. Otherwise (mixed/null): show all
                       (isAskingForCompleted
                            ? (x.Status == TodoStatus.Done || (x.UserId != userId && viewerCompletedIds.Contains(x.Id)))
                            : isAskingForActive
                                ? (x.Status != TodoStatus.Done && !(x.UserId != userId && viewerCompletedIds.Contains(x.Id)))
                                : true) &&

                       (
                           // Own todos use the owner's category directly.
                           (x.UserId == userId &&
                            (!hasCategoryFilter || (x.CategoryId.HasValue && categoryIdsFilter.Contains(x.CategoryId.Value)))) ||
                           // Friend tasks are visible when they are public or directly shared with the viewer.
                           (x.UserId != userId &&
                            (!hasCategoryFilter || viewerCategoryTodoIds.Contains(x.Id)))
                       );
            return TodoAccessPolicy.And(filters, TodoAccessPolicy.VisibleTo(userId, friendIds));
        }

    }
}
