using Planora.Todo.Application.Common;
using Planora.BuildingBlocks.Domain;
using Grpc.Core;
using Planora.GrpcContracts;
using Planora.Todo.Application.Features.Todos.Commands.CreateTodo;
using Planora.Todo.Application.Features.Todos.Commands.DeleteTodo;
using Planora.Todo.Application.Features.Todos.Commands.UpdateTodo;
using Planora.Todo.Application.Features.Todos.Queries.GetTodosByCategory;
using Planora.Todo.Application.Features.Todos.Queries.GetUserTodos;
using Planora.Todo.Application.Services;
using Planora.Todo.Application.DTOs;
using Planora.Todo.Domain.Repositories;
using MediatR;
using ValidationException = Planora.BuildingBlocks.Application.Validation.ValidationException;

namespace Planora.Todo.Api.Grpc;

public partial class TodoGrpcService : TodoService.TodoServiceBase
{
    private readonly IMediator _mediator;
    private readonly ITodoRepository _todoRepository;
    private readonly IFriendshipService _friendshipService;
    private readonly ILogger<TodoGrpcService> _logger;
    private readonly IChatTaskCards? _chatTaskCards;

    public TodoGrpcService(
        IMediator mediator,
        ITodoRepository todoRepository,
        IFriendshipService friendshipService,
        ILogger<TodoGrpcService> logger,
        IChatTaskCards? chatTaskCards = null)
    {
        _chatTaskCards = chatTaskCards;
        _mediator = mediator;
        _todoRepository = todoRepository;
        _friendshipService = friendshipService;
        _logger = logger;
    }

    /// <summary>
    /// Authorises a comment/timeline operation for a task. Encapsulates the exact
    /// ownership / sharing / public + friendship rules the comment handlers used to apply,
    /// so the Collaboration service never reads Todo's database (INV-OWN-1).
    /// </summary>
    public override async Task<CheckTaskCommentAccessResponse> CheckTaskCommentAccess(
        CheckTaskCommentAccessRequest request, ServerCallContext context)
    {
        if (!Guid.TryParse(request.TaskId, out var taskId) ||
            !Guid.TryParse(request.RequesterId, out var requesterId))
        {
            throw new RpcException(new global::Grpc.Core.Status(
                global::Grpc.Core.StatusCode.InvalidArgument, "task_id and requester_id must be valid GUIDs"));
        }

        var todoItem = await _todoRepository.GetByIdWithIncludesAsync(taskId, context.CancellationToken);
        if (todoItem is null)
        {
            return new CheckTaskCommentAccessResponse { Exists = false, HasAccess = false, OwnerId = string.Empty };
        }

        // The participant list already uses a fresh, uncached snapshot of accepted
        // friendships. Use that same decision for the requester on this RPC only.
        // Never consult Auth for an outsider with no stored or legacy visibility.
        var token = context.CancellationToken;
        token.ThrowIfCancellationRequested();
        var eligible = todoItem.UserId == requesterId || TodoAccessPolicy.HasFriendVisibility(todoItem, requesterId);
        var participants = eligible
            ? await RealtimeAudience.ResolveContentAsync(todoItem, _friendshipService, token, _logger)
            : Array.Empty<Guid>();
        token.ThrowIfCancellationRequested();
        // An owner-only list can mean GetFriendships failed. In this case only,
        // confirm the requester separately without adding anyone to the list.
        var hasAccess = participants.Contains(requesterId) ||
            (participants.Count == 1 &&
                await TodoAccessPolicy.CanAccessAsync(todoItem, requesterId, _friendshipService, token));
        token.ThrowIfCancellationRequested();

        var response = new CheckTaskCommentAccessResponse
        {
            Exists = true,
            HasAccess = hasAccess,
            OwnerId = todoItem.UserId.ToString(),
            // Single source of truth for the description — Collaboration synthesises the
            // pinned "Author's Note" from this instead of storing a genesis comment copy.
            Description = hasAccess ? todoItem.Description ?? string.Empty : string.Empty,
            TaskCreatedAt = hasAccess ? todoItem.CreatedAt.ToString("o") : string.Empty,
        };

        if (hasAccess)
            response.ParticipantIds.AddRange(participants.Select(id => id.ToString()));

        return response;
    }

    /// <summary>
    /// Validates a subtask as a reply target inside its parent task's branch. Returns the data
    /// Collaboration snapshots on the reply (title preview + author id). The parent/child check
    /// lives here because only Todo owns the task aggregate (INV-OWN-1). Authorisation is NOT
    /// repeated here — the caller has already authorised the requester against the parent task
    /// via <see cref="CheckTaskCommentAccess"/> in the same operation.
    /// </summary>
    public override async Task<GetSubtaskBriefResponse> GetSubtaskBrief(
        GetSubtaskBriefRequest request, ServerCallContext context)
    {
        if (!Guid.TryParse(request.ParentTaskId, out var parentTaskId) ||
            !Guid.TryParse(request.SubtaskId, out var subtaskId))
        {
            throw new RpcException(new global::Grpc.Core.Status(
                global::Grpc.Core.StatusCode.InvalidArgument, "parent_task_id and subtask_id must be valid GUIDs"));
        }

        var subtask = await _todoRepository.GetByIdAsync(subtaskId, context.CancellationToken);

        // Exists only as a valid reply target: a live child of exactly this parent task.
        if (subtask is null || subtask.ParentTodoId != parentTaskId)
        {
            return new GetSubtaskBriefResponse { Exists = false, Title = string.Empty, AuthorId = string.Empty };
        }

        return new GetSubtaskBriefResponse
        {
            Exists = true,
            Title = subtask.Title,
            // UserId anchors branch ownership. Match the subtask byline even when a collaborator added it.
            AuthorId = (subtask.CreatedByUserId ?? subtask.UserId).ToString(),
        };
    }

    // Input GUID parsing: a malformed id is a CLIENT error (InvalidArgument), never an Internal
    // fault. Guid.Parse would throw FormatException → surface as a misleading gRPC Internal/Unknown.
    private static Guid ParseGuid(string value, string field)
    {
        if (!Guid.TryParse(value, out var id))
            throw new RpcException(new global::Grpc.Core.Status(
                global::Grpc.Core.StatusCode.InvalidArgument, $"{field} must be a valid GUID"));
        return id;
    }

    private static Guid? ParseOptionalGuid(string value, string field)
        => string.IsNullOrEmpty(value) ? null : ParseGuid(value, field);

    public override async Task<GetUserTodosResponse> GetUserTodos(GetUserTodosRequest request, ServerCallContext context)
    {
        var query = new GetUserTodosQuery(
            ParseOptionalGuid(request.UserId, "user_id"),
            request.Page,
            request.PageSize);

        var result = await _mediator.Send(query, context.CancellationToken);

        var response = new GetUserTodosResponse
        {
            TotalCount = result.TotalCount
        };

        response.Todos.AddRange(result.Items.Select(t => new TodoItemModel
        {
            Id = t.Id.ToString(),
            Title = t.Title,
            UserId = t.UserId.ToString(),
            CategoryId = t.CategoryId?.ToString() ?? "",
            IsCompleted = t.IsCompleted,
            CreatedAt = t.CreatedAt.ToString(),
            SharedWithUserIds = { t.SharedWithUserIds.Select(id => id.ToString()) }
        }));

        return response;
    }

    public override async Task<GetTodosByCategoryResponse> GetTodosByCategory(GetTodosByCategoryRequest request, ServerCallContext context)
    {
        var query = new GetTodosByCategoryQuery(
            ParseGuid(request.CategoryId, "category_id"),
            ParseOptionalGuid(request.UserId, "user_id"),
            request.Page,
            request.PageSize);

        var result = await _mediator.Send(query, context.CancellationToken);

        if (result.IsFailure)
        {
            throw new RpcException(new global::Grpc.Core.Status(global::Grpc.Core.StatusCode.Internal, result.Error?.Message ?? "Unknown Error"));
        }

        var response = new GetTodosByCategoryResponse
        {
            TotalCount = result.Value?.TotalCount ?? 0
        };

        response.Todos.AddRange(result.Value?.Items.Select(t => new TodoItemModel
        {
            Id = t.Id.ToString(),
            Title = t.Title,
            UserId = t.UserId.ToString(),
            CategoryId = t.CategoryId?.ToString() ?? "",
            IsCompleted = t.IsCompleted,
            CreatedAt = t.CreatedAt.ToString()
        }));

        return response;
    }

    public override async Task<CreateTodoResponse> CreateTodo(CreateTodoRequest request, ServerCallContext context)
    {
        var sharedWith = request.SharedWithUserIds
            .Select(id => Guid.TryParse(id, out var parsed) ? parsed : Guid.Empty)
            .Where(id => id != Guid.Empty)
            .ToList();

        var command = new CreateTodoCommand(
            ParseOptionalGuid(request.UserId, "user_id"),
            request.Title,
            null, // Description
            ParseOptionalGuid(request.CategoryId, "category_id"),
            null, // DueDate
            null, // ExpectedDate
            IsPublic: request.IsPublic,
            SharedWithUserIds: sharedWith
        );

        var result = await SendTodoWriteAsync(command, context.CancellationToken);

        if (result.IsFailure)
        {
            throw new RpcException(new global::Grpc.Core.Status(
                result.Error?.Type == ErrorType.Validation ? StatusCode.InvalidArgument : StatusCode.Internal,
                result.Error?.Message ?? "Unknown Error"));
        }

        return new CreateTodoResponse
        {
            Id = result.Value?.Id.ToString() ?? string.Empty
        };
    }

    public override async Task<UpdateTodoResponse> UpdateTodo(UpdateTodoRequest request, ServerCallContext context)
    {
        var sharedWith = request.SharedWithUserIds
            .Select(id => Guid.TryParse(id, out var parsed) ? parsed : Guid.Empty)
            .Where(id => id != Guid.Empty)
            .ToList();

        var command = new UpdateTodoCommand(
            TodoId: ParseGuid(request.Id, "id"),
            Title: request.Title,
            SharedWithUserIds: sharedWith,
            Status: request.IsCompleted ? "Done" : "Todo");

        var result = await SendTodoWriteAsync(command, context.CancellationToken);

        // Do not swallow failures: a rejected update (not found / forbidden / validation) must surface
        // as an RPC error, not a false Success=true that the caller treats as applied.
        if (result.IsFailure)
        {
            throw new RpcException(new global::Grpc.Core.Status(
                result.Error?.Type == ErrorType.Validation ? StatusCode.InvalidArgument : StatusCode.Internal,
                result.Error?.Message ?? "Failed to update todo"));
        }

        return new UpdateTodoResponse
        {
            Success = true
        };
    }

    private async Task<Result<TodoItemDto>> SendTodoWriteAsync(
        IRequest<Result<TodoItemDto>> command, CancellationToken cancellationToken)
    {
        try
        {
            return await _mediator.Send(command, cancellationToken);
        }
        catch (ValidationException exception)
        {
            throw new RpcException(new global::Grpc.Core.Status(StatusCode.InvalidArgument,
                string.Join("; ", exception.Errors.Values.SelectMany(errors => errors))));
        }
    }

    public override async Task<DeleteTodoResponse> DeleteTodo(DeleteTodoRequest request, ServerCallContext context)
    {
        var command = new DeleteTodoCommand(ParseGuid(request.Id, "id"));
        var result = await _mediator.Send(command, context.CancellationToken);

        if (result.IsFailure)
        {
            throw new RpcException(new global::Grpc.Core.Status(
                global::Grpc.Core.StatusCode.Internal, result.Error?.Message ?? "Failed to delete todo"));
        }

        return new DeleteTodoResponse
        {
            Success = true
        };
    }
}
