using Planora.BuildingBlocks.Application.Context;
using Planora.BuildingBlocks.Application.Messaging.Events;
using Planora.BuildingBlocks.Application.Outbox;
using Planora.BuildingBlocks.Domain;
using Planora.BuildingBlocks.Domain.Exceptions;
using Planora.BuildingBlocks.Application.Services;
using Planora.Todo.Application.Common;
using Planora.Todo.Application.DTOs;
using Planora.Todo.Application.Features.Focus;
using Planora.Todo.Application.Interfaces;
using Planora.Todo.Application.Services;
using Planora.Todo.Domain.Entities;
using Planora.Todo.Domain.Enums;
using Planora.Todo.Domain.Repositories;
using Planora.Todo.Domain.ValueObjects;
using MediatR;
using static Planora.BuildingBlocks.Application.Services.BusinessEvents;

namespace Planora.Todo.Application.Features.Todos.Commands.UpdateTodo
{
    public sealed class UpdateTodoCommandHandler : IRequestHandler<UpdateTodoCommand, Result<TodoItemDto>>
    {
        private static readonly Error AudienceChanged = Error.Conflict(
            "TODO_AUDIENCE_CHANGED", "Refresh the task and confirm the participants before sharing.");
        private readonly ITodoRepository _repository;
        private readonly IUnitOfWork _unitOfWork;
        private readonly IMapper _mapper;
        private readonly ILogger<UpdateTodoCommandHandler> _logger;
        private readonly ICurrentUserContext _currentUserContext;
        private readonly ICategoryGrpcClient _categoryGrpcClient;
        private readonly IFriendshipService _friendshipService;
        private readonly IUserTodoViewPreferenceRepository _viewerPreferenceRepository;
        private readonly IOutboxRepository _outboxRepository;
        private readonly IViewerWriteScope _viewerWrites;
        private readonly IBusinessEventLogger? _businessLogger;
        private readonly IFocusLifecycle? _focus;

        public UpdateTodoCommandHandler(
            ITodoRepository repository,
            IUnitOfWork unitOfWork,
            IMapper mapper,
            ILogger<UpdateTodoCommandHandler> logger,
            ICurrentUserContext currentUserContext,
            ICategoryGrpcClient categoryGrpcClient,
            IFriendshipService friendshipService,
            IUserTodoViewPreferenceRepository viewerPreferenceRepository,
            IOutboxRepository outboxRepository,
            IViewerWriteScope viewerWrites,
            IBusinessEventLogger? businessLogger = null,
            IFocusLifecycle? focus = null)
        {
            _repository = repository;
            _unitOfWork = unitOfWork;
            _mapper = mapper;
            _logger = logger;
            _currentUserContext = currentUserContext;
            _categoryGrpcClient = categoryGrpcClient;
            _friendshipService = friendshipService;
            _viewerPreferenceRepository = viewerPreferenceRepository;
            _outboxRepository = outboxRepository;
            _viewerWrites = viewerWrites;
            _businessLogger = businessLogger;
            _focus = focus;
        }

        public async Task<Result<TodoItemDto>> Handle(
            UpdateTodoCommand request,
            CancellationToken cancellationToken)
        {
            var userId = _currentUserContext.UserId;

            var todoItem = await _repository.GetByIdWithIncludesTrackedAsync(request.TodoId, cancellationToken)
                ?? throw new EntityNotFoundException("TodoItem", request.TodoId);

            // A SUBTASK's creator may edit it like an owner — subtasks only allow title/priority/
            // status changes (inherited category/visibility/dates stay blocked by the guard below),
            // so this lets a collaborator rename the step they added on a task that isn't theirs.
            var isOwner = todoItem.UserId == userId
                || (todoItem.IsSubtask && todoItem.CreatedByUserId == userId);
            if (!await TodoAccessPolicy.CanAccessAsync(todoItem, userId, _friendshipService, cancellationToken))
                throw new ForbiddenException("You can only update your own todo items or friend-visible tasks");

            // If it's not the owner, only allow status changes — and record them per-viewer
            if (!isOwner)
            {
                // Check if trying to modify anything other than status
                if (request.Title != null || request.Description != null || request.CategoryId != null ||
                    request.DueDate != null || request.DueDateStart != null || request.ClearDueDate ||
                    request.ExpectedDate != null || request.ActualDate != null ||
                    request.Priority.HasValue || request.IsPublic.HasValue || request.SharedWithUserIds != null ||
                    request.RequiredWorkers.HasValue || request.ClearRequiredWorkers)
                {
                    throw new ForbiddenException("You can only mark friend-visible tasks as complete, not edit them");
                }

                // Subtasks complete GLOBALLY: anyone with access marks the subtask done (or reopens
                // it) for everyone — its status lives on the entity, not per-viewer. (Editing a
                // subtask's title/priority remains owner-only, enforced by the guard above.)
                if (todoItem.IsSubtask)
                {
                    if (!string.IsNullOrEmpty(request.Status))
                    {
                        var subtaskStatus = TodoStatusExtensions.FromString(request.Status);
                        if (subtaskStatus.HasValue)
                        {
                            var subtaskJustCompleted = false;
                            if (subtaskStatus == TodoStatus.Done && !todoItem.IsCompleted)
                            {
                                todoItem.MarkAsDone(userId);
                                subtaskJustCompleted = true;
                            }
                            else if (subtaskStatus == TodoStatus.InProgress && todoItem.Status != TodoStatus.InProgress)
                                todoItem.MarkAsInProgress(userId);
                            else if (subtaskStatus == TodoStatus.Todo && todoItem.Status != TodoStatus.Todo)
                                todoItem.MarkAsTodo(userId);

                            _repository.Update(todoItem);

                            // Announce completion in the PARENT task's branch ("X completed a subtask: …").
                            if (subtaskJustCompleted && todoItem.ParentTodoId.HasValue)
                            {
                                var completerName = _currentUserContext.Name ?? _currentUserContext.Email ?? userId.ToString();
                                await _outboxRepository.StageIntegrationEventAsync(
                                    new TaskActivityIntegrationEvent(
                                        todoItem.ParentTodoId.Value, userId, completerName,
                                        TaskActivityType.SubtaskCompleted, todoItem.Title, todoItem.Id),
                                    cancellationToken);

                                // Notify the other branch participants that a subtask was completed
                                // (the completer is excluded). The subtask inherits the parent's
                                // audience, so resolving from it yields the parent's participants.
                                var subtaskAudience = await RealtimeAudience.ResolveContentAsync(
                                    todoItem, _friendshipService, cancellationToken, _logger);
                                await NotificationFanout.StageAsync(
                                    _outboxRepository, subtaskAudience, actorId: userId,
                                    taskId: todoItem.ParentTodoId.Value,
                                    type: NotificationType.SubtaskCompleted,
                                    title: "Subtask completed",
                                    message: $"{completerName} completed a subtask: “{NotificationFanout.TitlePreview(todoItem.Title)}”",
                                    cancellationToken, sourceSubtaskId: todoItem.Id);
                            }

                            // Live: any subtask status toggle (done/in-progress/todo) reconciles in
                            // the parent's open branch for everyone viewing it.
                            if (todoItem.ParentTodoId.HasValue)
                            {
                                await _outboxRepository.StageIntegrationEventAsync(
                                    new RealtimeSyncIntegrationEvent(
                                        RealtimeSyncAction.SubtaskChanged, todoItem.Id, userId,
                                        branchTaskId: todoItem.ParentTodoId.Value),
                                    cancellationToken);
                            }

                            await _unitOfWork.SaveChangesAsync(cancellationToken);
                        }
                    }

                    return Result<TodoItemDto>.Success(TodoAccessPolicy.RedactAudience(todoItem, userId, _mapper.Map<TodoItemDto>(todoItem)) with
                    {
                        WorkerCount = todoItem.Workers.Count,
                        WorkerUserIds = todoItem.Workers.Select(w => w.UserId).ToList(),
                        RequiredWorkers = todoItem.RequiredWorkers,
                        IsWorking = todoItem.Workers.Any(w => w.UserId == userId),
                        CategoryId = null, CategoryName = null, CategoryColor = null, CategoryIcon = null,
                    });
                }

                // Record completion per-viewer instead of changing the shared task for everyone
                if (!string.IsNullOrEmpty(request.Status))
                {
                    var targetStatus = TodoStatusExtensions.FromString(request.Status);
                    if (targetStatus.HasValue)
                    {
                        var completedByViewer = targetStatus == TodoStatus.Done;
                        var audience = await ViewerCompletion.AudienceAsync(todoItem, completedByViewer,
                            _friendshipService, _logger, cancellationToken);
                        return await _viewerWrites.ExecuteAsync(todoItem, async (current, token) =>
                        {
                            var preference = await _viewerPreferenceRepository.GetAsync(userId, current.Id, token)
                                ?? new UserTodoViewPreference
                                {
                                    ViewerId = userId,
                                    TodoItemId = current.Id,
                                };

                            // Same rule as SetViewerPreference (this PUT path must not bypass it): a viewer
                            // may clear their own completion EXCEPT when the author has completed the whole
                            // task globally — then it is closed for everyone and they must duplicate it.
                            if (!completedByViewer && preference.CompletedByViewer && current.IsCompleted)
                                return Result<TodoItemDto>.Failure(new Error(
                                    "AUTHOR_ALREADY_COMPLETED",
                                    "Автор уже отметил задачу выполненной — вернуть её в работу нельзя. Сделайте копию."));

                            await ViewerCompletion.ApplyAsync(current, preference, completedByViewer,
                                _currentUserContext, _repository, _viewerPreferenceRepository, audience,
                                _outboxRepository, token);
                            await _viewerPreferenceRepository.UpsertAsync(preference, token);
                            await _unitOfWork.SaveChangesAsync(token);

                            var viewerDto = TodoAccessPolicy.RedactAudience(current, userId, _mapper.Map<TodoItemDto>(current)) with
                            {
                                Status = completedByViewer ? "Done" : current.Status.Display(),
                                IsCompleted = completedByViewer,
                                IsCompletedByViewer = completedByViewer,
                                // As in the lists: completed for this viewer at the moment they completed it.
                                CompletedAt = current.CompletedAt ?? (completedByViewer ? preference.CompletedByViewerAt : null),
                                WorkerCount = current.Workers.Count,
                                WorkerUserIds = current.Workers.Select(w => w.UserId).ToList(),
                                RequiredWorkers = current.RequiredWorkers,
                                IsWorking = current.Workers.Any(w => w.UserId == userId),
                                CategoryId = null, CategoryName = null, CategoryColor = null, CategoryIcon = null,
                            };
                            return Result<TodoItemDto>.Success(viewerDto);
                        }, cancellationToken);
                    }
                }

                // Non-owner with no status change (shouldn't happen given above guard, but be safe)
                return Result<TodoItemDto>.Success(TodoAccessPolicy.RedactAudience(todoItem, userId, _mapper.Map<TodoItemDto>(todoItem)) with
                {
                    WorkerCount = todoItem.Workers.Count,
                    WorkerUserIds = todoItem.Workers.Select(w => w.UserId).ToList(),
                    RequiredWorkers = todoItem.RequiredWorkers,
                    IsWorking = todoItem.Workers.Any(w => w.UserId == userId),
                    CategoryId = null, CategoryName = null, CategoryColor = null, CategoryIcon = null,
                });
            }

            // Snapshot the pre-change visibility so the live feed push can also reach users who are
            // about to LOSE access (un-publish or un-share): they must be told to drop the card.
            var wasPublic = todoItem.IsPublic;
            var previousStatus = todoItem.Status;
            var wasCompleted = todoItem.IsCompleted;
            var previousSharedWith = todoItem.SharedWith.Select(s => s.SharedWithUserId).ToList();
            // A frozen public circle has no direct recipients in the editor. A stale
            // edit must never turn that circle into a fresh grant after re-friending.
            if (request.ExpectedIsPublic.HasValue && request.ExpectedIsPublic != wasPublic ||
                wasPublic && request.ExpectedSharedWithUserIds is { Count: > 0 } ||
                !wasPublic && request.ExpectedSharedWithUserIds is not null &&
                !previousSharedWith.ToHashSet().SetEquals(request.ExpectedSharedWithUserIds))
                return Result<TodoItemDto>.Failure(AudienceChanged);
            var previousSnapshotAt = todoItem.AllFriendsSnapshotAt;
            var previousAudience = await RealtimeAudience.ResolveAsync(
                todoItem.UserId, wasPublic, previousSharedWith, _friendshipService,
                cancellationToken, _logger, previousSnapshotAt);

            // A subtask inherits category, visibility, sharing and dates from its parent — they
            // are never editable on the child directly. The owner may still change a subtask's
            // title, description, priority and status. (Defense in depth: the UI never sends these.)
            if (todoItem.IsSubtask &&
                (request.CategoryId.HasValue || request.IsPublic.HasValue || request.SharedWithUserIds != null ||
                 request.DueDate != null || request.DueDateStart != null || request.ClearDueDate ||
                 request.ExpectedDate != null ||
                 request.RequiredWorkers.HasValue || request.ClearRequiredWorkers))
            {
                throw new ForbiddenException("A subtask inherits category, visibility and dates from its parent");
            }

            if (!(request.IsPublic ?? todoItem.IsPublic) && request.SharedWithUserIds != null &&
                DirectSharingLimit.IsExceeded(request.SharedWithUserIds))
                return Result<TodoItemDto>.Failure(DirectSharingLimit.Exceeded);

            if (!string.IsNullOrEmpty(request.Title))
                todoItem.UpdateTitle(request.Title, userId);

            if (request.Description != null)
                todoItem.UpdateDescription(request.Description, userId);

            CategoryInfo? categoryInfo = null;
            if (request.CategoryId.HasValue)
            {
                var requestedCategoryId = request.CategoryId.Value == Guid.Empty
                    ? (Guid?)null
                    : request.CategoryId.Value;

                if (requestedCategoryId.HasValue)
                {
                    categoryInfo = await _categoryGrpcClient.GetCategoryInfoAsync(
                        requestedCategoryId.Value,
                        userId,
                        cancellationToken);

                    if (categoryInfo is null)
                        throw new ForbiddenException("Category does not belong to the current user");
                }

                todoItem.UpdateCategory(requestedCategoryId, userId);
            }

            // Due date / estimated-completion interval. ClearDueDate is the explicit "remove it"
            // signal (a plain null DueDate means "unchanged" on the full-payload autosave path).
            // Otherwise a non-null DueDate sets the interval: DueDateStart is the optional earlier
            // bound, DueDate the later one — the domain re-validates the ordering invariant.
            if (request.ClearDueDate)
                todoItem.SetDueRange(null, null, userId);
            else if (request.DueDate != null)
                todoItem.SetDueRange(request.DueDateStart, request.DueDate, userId);

            if (request.ExpectedDate != null)
                todoItem.UpdateExpectedDate(request.ExpectedDate, userId);

            if (request.Priority.HasValue)
                todoItem.UpdatePriority(request.Priority.Value, userId);

            // A child's audience remains inherited, including while its legacy parent awaits freeze.
            if (!todoItem.IsSubtask)
            {
                var shouldBePublic = request.IsPublic ?? todoItem.IsPublic;
                if (shouldBePublic)
                {
                    // All friends is server-owned. In particular, the editor's [] never clears a snapshot.
                    if (!wasPublic)
                    {
                        var friendships = await _friendshipService.GetFriendshipsAsync(userId, cancellationToken);
                        todoItem.FreezeAllFriendsAudience(AllFriendsSnapshotAudience.Current(friendships), DateTime.UtcNow, userId);
                        todoItem.BindFriendshipEpochs(AllFriendsSnapshotAudience.Epochs(friendships));
                    }
                    else if (todoItem.AllFriendsSnapshotAt == null)
                    {
                        var friendships = await _friendshipService.GetFriendshipsAsync(todoItem.UserId, cancellationToken);
                        todoItem.FreezeAllFriendsAudience(AllFriendsSnapshotAudience.ForLegacy(todoItem, friendships), todoItem.CreatedAt, userId);
                    }
                    todoItem.SetRequiredWorkers(null, userId);
                }
                else
                {
                    if (wasPublic || request.SharedWithUserIds != null)
                    {
                        var sharedWith = (request.SharedWithUserIds ?? Array.Empty<Guid>())
                            .Where(id => id != Guid.Empty && id != userId).Distinct().ToList();
                        IReadOnlyList<FriendshipInfo> added = [];
                        if (sharedWith.Count > 0)
                        {
                            var friendships = await _friendshipService.GetFriendshipsAsync(userId, cancellationToken);
                            var allowed = friendships.Select(friend => friend.FriendId).ToHashSet();
                            if (sharedWith.Any(id => !allowed.Contains(id)))
                                throw new ForbiddenException("You can only share tasks with accepted friends");
                            // Never renew stale grants just because an editor echoed the old list.
                            var newIds = wasPublic ? sharedWith.ToHashSet() : sharedWith.Except(previousSharedWith).ToHashSet();
                            added = friendships.Where(friend => newIds.Contains(friend.FriendId)).ToArray();
                            if (request.ExpectedSharedWithUserIds is null &&
                                added.Any(friend => friend.AccessEpoch.HasValue &&
                                    (friend.AcceptedAt == null || friend.AcceptedAt > todoItem.CreatedAt)))
                                return Result<TodoItemDto>.Failure(AudienceChanged);
                        }
                        todoItem.SetSharedWith(sharedWith, userId);
                        todoItem.BindFriendshipEpochs(AllFriendsSnapshotAudience.Epochs(added));
                        todoItem.SetPublic(false, userId);
                    }
                    else if (request.IsPublic.HasValue)
                        todoItem.SetPublic(false, userId);

                    if (request.ClearRequiredWorkers)
                        todoItem.SetRequiredWorkers(null, userId);
                    else if (request.RequiredWorkers.HasValue)
                        todoItem.SetRequiredWorkers(request.RequiredWorkers.Value, userId);
                }
            }

            var status = TodoStatusExtensions.FromString(request.Status);
            if (status == TodoStatus.Todo)
            {
                // An explicit reopen keeps the supplied date without briefly completing the task.
                if (previousStatus != TodoStatus.Todo || request.ActualDate.HasValue)
                    todoItem.MarkAsTodo(userId, request.ActualDate);
            }
            else
            {
                if (request.ActualDate.HasValue)
                    todoItem.UpdateActualDate(request.ActualDate, userId);
                if (status == TodoStatus.Done && !todoItem.IsCompleted)
                    todoItem.MarkAsDone(userId);
                else if (status == TodoStatus.InProgress && todoItem.Status != TodoStatus.InProgress)
                    todoItem.MarkAsInProgress(userId);
            }

            // ActualDate can itself complete a task. Publish only the net transition.
            var ownerJustCompleted = !wasCompleted && todoItem.IsCompleted;
            var ownerStartedWorking = previousStatus != TodoStatus.InProgress && todoItem.Status == TodoStatus.InProgress;
            var ownerStoppedWorking = previousStatus != TodoStatus.Todo && todoItem.Status == TodoStatus.Todo;
            _repository.Update(todoItem);

            // Author reopen of an audience task: when the owner returns a completed public/shared task
            // to active, clear EVERY viewer's per-viewer completion so it becomes active for everyone
            // again. The TaskReopened feed event emitted below refreshes their cards. Private tasks
            // (no audience) have nothing to clear — behaviour unchanged.
            if (!todoItem.IsSubtask && wasCompleted && !todoItem.IsCompleted &&
                (todoItem.IsPublic || todoItem.SharedWith.Any()))
            {
                await _viewerPreferenceRepository.StageClearCompletedByViewerForTodoAsync(todoItem.Id, cancellationToken);
            }

            // The owner replaces the card from this response. Read its warning count before
            // saving so a failed read cannot turn a committed edit into an apparent failure.
            var effectiveHidden = todoItem.Hidden;
            var hiddenBySharing = false;
            if (!todoItem.IsSubtask && !effectiveHidden && TodoViewerStateResolver.HasSharedAudience(todoItem))
            {
                var ownerPreference = await _viewerPreferenceRepository.GetAsync(userId, todoItem.Id, cancellationToken);
                effectiveHidden = TodoViewerStateResolver.GetEffectiveHidden(todoItem, userId, ownerPreference);
                // A stored owner preference is dormant while private. Sharing can hide a running timer.
                hiddenBySharing = effectiveHidden && !wasPublic && previousSharedWith.Count == 0;
            }

            var includeCount = !todoItem.IsSubtask && !effectiveHidden;
            var openSubtaskCount = 0;
            // Keep subtasks in sync: when the parent's category, public flag or shared audience
            // changes, re-anchor every child so "a subtask is always as visible as its parent"
            // stays true. Done in the same unit of work as the parent update.
            if (!todoItem.IsSubtask &&
                (request.CategoryId.HasValue || request.IsPublic.HasValue || request.SharedWithUserIds != null ||
                 previousSnapshotAt != todoItem.AllFriendsSnapshotAt))
            {
                var children = await _repository.GetSubtasksTrackedAsync(todoItem.Id, cancellationToken);
                if (includeCount)
                    openSubtaskCount = children.Count(child => !child.IsCompleted);
                foreach (var child in children)
                {
                    child.SyncInheritedFromParent(todoItem, userId);
                    _repository.Update(child);
                }
            }
            else if (includeCount)
            {
                var counts = await _repository.GetOpenSubtaskCountsAsync([todoItem.Id], cancellationToken);
                openSubtaskCount = counts?.GetValueOrDefault(todoItem.Id) ?? 0;
            }

            var ownerName = _currentUserContext.Name ?? _currentUserContext.Email ?? userId.ToString();
            // Subtasks have no branch of their own, so they emit no timeline activity events.
            if (ownerJustCompleted && !todoItem.IsSubtask)
            {
                await _outboxRepository.StageIntegrationEventAsync(
                    new TaskActivityIntegrationEvent(todoItem.Id, userId, ownerName, TaskActivityType.Completed),
                    cancellationToken);
            }
            else if (ownerStartedWorking && !todoItem.IsSubtask)
            {
                await _outboxRepository.StageIntegrationEventAsync(
                    new TaskActivityIntegrationEvent(todoItem.Id, userId, ownerName, TaskActivityType.StartedWorking),
                    cancellationToken);
            }
            else if (ownerJustCompleted && todoItem.IsSubtask && todoItem.ParentTodoId.HasValue)
            {
                // A subtask has no branch of its own — its completion is announced in the PARENT's branch.
                await _outboxRepository.StageIntegrationEventAsync(
                    new TaskActivityIntegrationEvent(
                        todoItem.ParentTodoId.Value, userId, ownerName,
                        TaskActivityType.SubtaskCompleted, todoItem.Title, todoItem.Id),
                    cancellationToken);

                // Same as the collaborator path: notify the other participants (owner excluded).
                var ownerSubtaskAudience = await RealtimeAudience.ResolveContentAsync(
                    todoItem, _friendshipService, cancellationToken, _logger);
                await NotificationFanout.StageAsync(
                    _outboxRepository, ownerSubtaskAudience, actorId: userId,
                    taskId: todoItem.ParentTodoId.Value,
                    type: NotificationType.SubtaskCompleted,
                    title: "Subtask completed",
                    message: $"{ownerName} completed a subtask: “{NotificationFanout.TitlePreview(todoItem.Title)}”",
                    cancellationToken, sourceSubtaskId: todoItem.Id);
            }
            else if (ownerStoppedWorking && !todoItem.IsSubtask)
            {
                await _outboxRepository.StageIntegrationEventAsync(
                    new TaskActivityIntegrationEvent(todoItem.Id, userId, ownerName, TaskActivityType.Left),
                    cancellationToken);
            }

            // ── Live sync (owner edit) ────────────────────────────────────────────────────
            if (todoItem.IsSubtask)
            {
                // A subtask is not a feed card; its edits surface only in the parent's open branch.
                if (todoItem.ParentTodoId.HasValue)
                {
                    await _outboxRepository.StageIntegrationEventAsync(
                        new RealtimeSyncIntegrationEvent(
                            RealtimeSyncAction.SubtaskChanged, todoItem.Id, userId,
                            branchTaskId: todoItem.ParentTodoId.Value),
                        cancellationToken);
                }
            }
            else
            {
                // Feed audience = everyone who could see the task before OR after the change, so an
                // un-share/un-publish reaches the users who just lost access (they drop the card).
                var currentAudience = await RealtimeAudience.ResolveAsync(todoItem, _friendshipService, cancellationToken, _logger);
                var audienceSet = currentAudience.Concat(previousAudience).Where(id => id != Guid.Empty).ToHashSet();

                var feedAction = ownerJustCompleted
                    ? RealtimeSyncAction.TaskCompleted
                    : (wasCompleted && !todoItem.IsCompleted)
                        ? RealtimeSyncAction.TaskReopened
                        : RealtimeSyncAction.TaskUpdated;

                // One event drives both surfaces: the feed card for every viewer, and the task's
                // own open branch (title/description/status/worker changes reconcile live).
                await _outboxRepository.StageIntegrationEventAsync(
                    new RealtimeSyncIntegrationEvent(
                        feedAction, todoItem.Id, userId,
                        branchTaskId: todoItem.Id, audienceUserIds: audienceSet.ToList()),
                    cancellationToken);

                // When the OWNER completes a shared/public task, let the collaborators know
                // (the owner is excluded). Friend-visible completion is high-signal, so this also
                // drives an OS notification on the client.
                if (ownerJustCompleted)
                {
                    var contentAudience = await RealtimeAudience.ResolveContentAsync(todoItem, _friendshipService, cancellationToken, _logger);
                    await NotificationFanout.StageAsync(
                        _outboxRepository, contentAudience, actorId: userId, taskId: todoItem.Id,
                        type: NotificationType.TaskCompleted,
                        title: "Task completed",
                        message: $"{ownerName} completed “{NotificationFanout.TitlePreview(todoItem.Title)}”",
                        cancellationToken);
                }
            }

            if (hiddenBySharing && _focus != null)
                await _focus.SaveHiddenTaskAsync(userId, todoItem.Id, cancellationToken);
            else
                await _unitOfWork.SaveChangesAsync(cancellationToken);

            if (_businessLogger is not null && request.SharedWithUserIds is not null && todoItem.SharedWith.Any())
            {
                _businessLogger.LogBusinessEvent(
                    TodoShared,
                    $"Todo {todoItem.Id} sharing changed by user {userId}",
                    new { TodoId = todoItem.Id, SharedWithCount = todoItem.SharedWith.Count },
                    userId.ToString());
            }

            _logger.LogInformation("Todo item updated: {TodoId} by user {UserId}", request.TodoId, userId);

            var dto = TodoAccessPolicy.RedactAudience(todoItem, userId, _mapper.Map<TodoItemDto>(todoItem)) with
            {
                WorkerCount = todoItem.Workers.Count,
                WorkerUserIds = todoItem.Workers.Select(w => w.UserId).ToList(),
                RequiredWorkers = todoItem.RequiredWorkers,
                IsWorking = todoItem.UserId != userId && todoItem.Workers.Any(w => w.UserId == userId),
                OpenSubtaskCount = openSubtaskCount,
            };

            if (!isOwner)
            {
                return Result<TodoItemDto>.Success(dto with
                {
                    CategoryId = null,
                    CategoryName = null,
                    CategoryColor = null,
                    CategoryIcon = null
                });
            }

            if (todoItem.CategoryId.HasValue)
            {
                try
                {
                    categoryInfo ??= await _categoryGrpcClient.GetCategoryInfoAsync(
                        todoItem.CategoryId.Value,
                        userId,
                        cancellationToken);

                    if (categoryInfo is not null)
                    {
                        dto = dto with
                        {
                            CategoryName = categoryInfo.Name,
                            CategoryColor = categoryInfo.Color,
                            CategoryIcon = categoryInfo.Icon
                        };
                    }
                }
                catch (Exception ex)
                {
                    _logger.LogWarning(
                        ex,
                        "Could not enrich updated todo with category data for {CategoryId}",
                        todoItem.CategoryId.Value);
                }
            }

            // A delayed owner edit can finish after the shared card was hidden in another tab.
            if (!todoItem.IsSubtask && HiddenTodoDtoFactory.ShouldMask(todoItem, userId, effectiveHidden))
                return Result<TodoItemDto>.Success(
                    HiddenTodoDtoFactory.CreateMasked(todoItem, userId, todoItem.CategoryId, categoryInfo));

            return Result<TodoItemDto>.Success(dto);
        }
    }
}
