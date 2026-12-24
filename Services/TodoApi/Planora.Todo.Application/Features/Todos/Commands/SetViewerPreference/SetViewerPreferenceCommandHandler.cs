using Planora.BuildingBlocks.Application.Outbox;
using Planora.Todo.Application.Common;
using Planora.BuildingBlocks.Domain;
using Planora.BuildingBlocks.Domain.Exceptions;
using Planora.BuildingBlocks.Application.Services;
using Planora.BuildingBlocks.Application.Context;
using Planora.Todo.Application.DTOs;
using Planora.Todo.Application.Interfaces;
using Planora.Todo.Application.Services;
using Planora.Todo.Domain.Entities;
using Planora.Todo.Domain.Repositories;
using MediatR;
using Microsoft.Extensions.Logging;
using static Planora.BuildingBlocks.Application.Services.BusinessEvents;

namespace Planora.Todo.Application.Features.Todos.Commands.SetViewerPreference
{
    public sealed class SetViewerPreferenceCommandHandler : IRequestHandler<SetViewerPreferenceCommand, Result<ViewerPreferenceResponseDto>>
    {
        private readonly ITodoRepository _repository;
        private readonly IOutboxRepository _outboxRepository;
        private readonly IViewerWriteScope _viewerWrites;
        private readonly IUnitOfWork _unitOfWork;
        private readonly ICurrentUserContext _currentUserContext;
        private readonly IUserTodoViewPreferenceRepository _viewerPreferenceRepository;
        private readonly IFriendshipService _friendshipService;
        private readonly ICategoryGrpcClient _categoryGrpcClient;
        private readonly IBusinessEventLogger? _businessLogger;
        private readonly ILogger<SetViewerPreferenceCommandHandler> _logger;

        public SetViewerPreferenceCommandHandler(
            ITodoRepository repository,
            IUnitOfWork unitOfWork,
            ICurrentUserContext currentUserContext,
            IUserTodoViewPreferenceRepository viewerPreferenceRepository,
            IFriendshipService friendshipService,
            ICategoryGrpcClient categoryGrpcClient,
            ILogger<SetViewerPreferenceCommandHandler> logger,
            IOutboxRepository outboxRepository,
            IViewerWriteScope viewerWrites,
            IBusinessEventLogger? businessLogger = null)
        {
            _repository = repository;
            _outboxRepository = outboxRepository;
            _viewerWrites = viewerWrites;
            _unitOfWork = unitOfWork;
            _currentUserContext = currentUserContext;
            _viewerPreferenceRepository = viewerPreferenceRepository;
            _friendshipService = friendshipService;
            _categoryGrpcClient = categoryGrpcClient;
            _logger = logger;
            _businessLogger = businessLogger;
        }

        public async Task<Result<ViewerPreferenceResponseDto>> Handle(
            SetViewerPreferenceCommand request,
            CancellationToken cancellationToken)
        {
            var viewerId = _currentUserContext.UserId;

            // Completing loads the aggregate tracked: finishing your part also ends your work on the
            // task (below), and that must be saved in the same unit as the completion itself.
            var completing = request.CompletedByViewer == true;
            var todoItem = await (completing
                    ? _repository.GetByIdWithIncludesTrackedAsync(request.TodoId, cancellationToken)
                    : _repository.GetByIdWithIncludesAsync(request.TodoId, cancellationToken))
                ?? throw new EntityNotFoundException("TodoItem", request.TodoId);

            if (todoItem.UserId == viewerId)
                return Result<ViewerPreferenceResponseDto>.Failure(new Error(
                    "OWNER_MUST_USE_HIDDEN_ENDPOINT",
                    "Task owners should use the /hidden endpoint"));

            if (!await TodoAccessPolicy.CanAccessAsync(todoItem, viewerId, _friendshipService, cancellationToken))
            {
                throw new ForbiddenException("You can only set preferences for public or shared tasks from friends");
            }

            if (!request.HiddenByViewer.HasValue && !request.UpdateViewerCategory && !request.CompletedByViewer.HasValue)
            {
                return Result<ViewerPreferenceResponseDto>.Failure(new Error(
                    "INVALID_VIEWER_PREFERENCE_REQUEST",
                    "At least one viewer preference must be provided"));
            }

            var category = request.ViewerCategoryId == Guid.Empty ? null : request.ViewerCategoryId;
            if (request.UpdateViewerCategory && category.HasValue &&
                await _categoryGrpcClient.GetCategoryInfoAsync(category.Value, viewerId, cancellationToken) is null)
                throw new ForbiddenException("Viewer category does not belong to the current user");

            var audience = await ViewerCompletion.AudienceAsync(todoItem, completing,
                _friendshipService, _logger, cancellationToken);
            var revealed = false;
            var result = await _viewerWrites.ExecuteAsync(todoItem, async (current, token) =>
            {
                var preference = await _viewerPreferenceRepository.GetAsync(viewerId, current.Id, token)
                    ?? new UserTodoViewPreference { ViewerId = viewerId, TodoItemId = current.Id };

                if (request.CompletedByViewer == false && preference.CompletedByViewer && current.IsCompleted)
                    return Result<ViewerPreferenceResponseDto>.Failure(new Error(
                        "AUTHOR_ALREADY_COMPLETED",
                        "Автор уже отметил задачу выполненной — вернуть её в работу нельзя. Сделайте копию."));

                revealed = preference.HiddenByViewer && request.HiddenByViewer == false;
                if (request.HiddenByViewer.HasValue)
                    preference.HiddenByViewer = request.HiddenByViewer.Value;
                if (request.UpdateViewerCategory)
                    preference.ViewerCategoryId = category;
                if (request.CompletedByViewer.HasValue)
                    await ViewerCompletion.ApplyAsync(current, preference, request.CompletedByViewer.Value,
                        _currentUserContext, _repository, _viewerPreferenceRepository, audience,
                        _outboxRepository, token);

                await _viewerPreferenceRepository.UpsertAsync(preference, token);
                await _unitOfWork.SaveChangesAsync(token);
                return Result<ViewerPreferenceResponseDto>.Success(new ViewerPreferenceResponseDto
                {
                    TodoId = current.Id,
                    HiddenByViewer = preference.HiddenByViewer,
                    ViewerCategoryId = preference.ViewerCategoryId,
                    CompletedByViewer = preference.CompletedByViewer,
                    OwnerCompleted = current.IsCompleted
                });
            }, cancellationToken);
            if (!result.IsSuccess) return result;

            if (_businessLogger is not null && revealed)
            {
                _businessLogger.LogBusinessEvent(
                    HiddenTodoRevealed,
                    $"Viewer {viewerId} revealed hidden todo {request.TodoId}",
                    new { TodoId = request.TodoId, OwnerId = todoItem.UserId },
                    viewerId.ToString());
            }

            var saved = result.Value!;
            _logger.LogInformation(
                "Viewer {ViewerId} updated preferences for todo {TodoId}: HiddenByViewer={Hidden}, ViewerCategoryId={ViewerCategoryId}, CompletedByViewer={CompletedByViewer}",
                viewerId, request.TodoId, saved.HiddenByViewer, saved.ViewerCategoryId, saved.CompletedByViewer);
            return result;
        }
    }
}
