using Planora.Todo.Application.Common;
using Planora.BuildingBlocks.Domain;
using Planora.BuildingBlocks.Domain.Exceptions;
using Planora.BuildingBlocks.Application.Context;
using Planora.Todo.Application.DTOs;
using Planora.Todo.Application.Features.Todos;
using Planora.Todo.Application.Interfaces;
using Planora.Todo.Application.Services;
using Planora.Todo.Domain.Entities;
using Planora.Todo.Domain.Repositories;
using Planora.Todo.Domain.ValueObjects;

namespace Planora.Todo.Application.Features.Todos.Queries.GetTodoById;

public sealed class GetTodoByIdQueryHandler : IQueryHandler<GetTodoByIdQuery, Result<TodoItemDto>>
{
    private readonly ITodoRepository _repository;
    private readonly ICurrentUserContext _currentUserContext;
    private readonly IMapper _mapper;
    private readonly ILogger<GetTodoByIdQueryHandler> _logger;
    private readonly IFriendshipService _friendshipService;
    private readonly ICategoryGrpcClient _categoryGrpcClient;
    private readonly IUserTodoViewPreferenceRepository _viewerPreferenceRepository;

    public GetTodoByIdQueryHandler(
        ITodoRepository repository,
        ICurrentUserContext currentUserContext,
        IMapper mapper,
        ILogger<GetTodoByIdQueryHandler> logger,
        IFriendshipService friendshipService,
        ICategoryGrpcClient categoryGrpcClient,
        IUserTodoViewPreferenceRepository viewerPreferenceRepository)
    {
        _repository = repository;
        _currentUserContext = currentUserContext;
        _mapper = mapper;
        _logger = logger;
        _friendshipService = friendshipService;
        _categoryGrpcClient = categoryGrpcClient;
        _viewerPreferenceRepository = viewerPreferenceRepository;
    }

    public async Task<Result<TodoItemDto>> Handle(GetTodoByIdQuery request, CancellationToken cancellationToken)
    {
        var userId = _currentUserContext.UserId;

        var todoItem = await _repository.GetByIdWithIncludesAsync(request.TodoId, cancellationToken)
            ?? throw new EntityNotFoundException("TodoItem", request.TodoId);

        var isOwner = todoItem.UserId == userId;
        if (!await TodoAccessPolicy.CanAccessAsync(todoItem, userId, _friendshipService, cancellationToken))
            throw new ForbiddenException("You do not have access to this todo item");

        var viewerPreference = await _viewerPreferenceRepository.GetAsync(userId, todoItem.Id, cancellationToken);
        var effectiveHidden = TodoViewerStateResolver.GetEffectiveHidden(todoItem, userId, viewerPreference);
        var effectiveCategoryId = TodoViewerStateResolver.GetEffectiveCategoryId(todoItem, userId, viewerPreference);

        // Shared/public tasks use viewer-specific hidden state. Private owner tasks remain fully readable.
        if (HiddenTodoDtoFactory.ShouldMask(todoItem, userId, effectiveHidden))
        {
            CategoryInfo? categoryInfo = null;

            if (effectiveCategoryId.HasValue)
            {
                try
                {
                    categoryInfo = await _categoryGrpcClient.GetCategoryInfoAsync(
                        effectiveCategoryId.Value,
                        userId,
                        cancellationToken);
                }
                catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
                {
                    throw;
                }
                catch (Exception ex)
                {
                    _logger.LogWarning(ex,
                        "Could not enrich hidden todo {TodoId} with category data for {CategoryId}",
                        todoItem.Id, effectiveCategoryId.Value);
                }
            }

            return Result<TodoItemDto>.Success(
                HiddenTodoDtoFactory.CreateMasked(todoItem, userId, effectiveCategoryId, categoryInfo));
        }

        // Open-subtask count for the branch's "finish a task that still has unfinished subtasks?"
        // confirmation. A single grouped query; a subtask (no children) naturally yields 0.
        // Coalesced for the unit-test mock, whose unconfigured async method yields a null map.
        var openSubtaskCount =
            (await _repository.GetOpenSubtaskCountsAsync(new[] { todoItem.Id }, cancellationToken))
                ?.GetValueOrDefault(todoItem.Id) ?? 0;

        var dto = TodoAccessPolicy.RedactAudience(todoItem, userId, _mapper.Map<TodoItemDto>(todoItem)) with
        {
            Hidden = effectiveHidden,
            CategoryId = effectiveCategoryId,
            CategoryName = null,
            CategoryColor = null,
            CategoryIcon = null,
            WorkerCount = todoItem.Workers.Count,
            WorkerUserIds = todoItem.Workers.Select(w => w.UserId).ToList(),
            RequiredWorkers = todoItem.RequiredWorkers,
            IsWorking = !isOwner && todoItem.Workers.Any(w => w.UserId == userId),
            // The branch still needs the author's status. List membership also
            // depends on this reader's independent completion.
            IsCompletedByViewer = isOwner ? null : viewerPreference?.CompletedByViewer == true,
            OpenSubtaskCount = openSubtaskCount,
        };

        // Enrich with category data via gRPC so the full DTO always includes CategoryName/Color/Icon
        if (effectiveCategoryId.HasValue)
        {
            try
            {
                var categoryInfo = await _categoryGrpcClient.GetCategoryInfoAsync(
                    effectiveCategoryId.Value,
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
            catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
            {
                throw;
            }
            catch (Exception ex)
            {
                _logger.LogWarning(ex,
                    "Could not enrich todo {TodoId} with category data for {CategoryId}",
                    todoItem.Id, effectiveCategoryId.Value);
            }
        }

        // Fetch the author's original category so the viewer sees a hint when choosing their own
        if (!isOwner && todoItem.CategoryId.HasValue)
        {
            try
            {
                var authorCategoryInfo = await _categoryGrpcClient.GetCategoryInfoAsync(
                    todoItem.CategoryId.Value,
                    todoItem.UserId,
                    cancellationToken);

                if (authorCategoryInfo is not null)
                {
                    dto = dto with
                    {
                        AuthorCategoryName  = authorCategoryInfo.Name,
                        AuthorCategoryColor = authorCategoryInfo.Color,
                        AuthorCategoryIcon  = authorCategoryInfo.Icon,
                    };
                }
            }
            catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
            {
                throw;
            }
            catch (Exception ex)
            {
                _logger.LogWarning(ex,
                    "Could not fetch author category for todo {TodoId}",
                    todoItem.Id);
            }
        }

        return Result<TodoItemDto>.Success(dto);
    }
}
