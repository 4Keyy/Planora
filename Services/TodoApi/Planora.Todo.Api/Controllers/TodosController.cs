using System.Globalization;
using Microsoft.Extensions.Options;
using Planora.BuildingBlocks.Application.Pagination;
using Planora.BuildingBlocks.Domain;
using Planora.BuildingBlocks.Infrastructure.Extensions;
using Planora.BuildingBlocks.Infrastructure.Retention;
using Planora.Todo.Application.DTOs;
using Planora.Todo.Application.Features.Todos.Commands.CreateTodo;
using Planora.Todo.Application.Features.Todos.Commands.DuplicateTodo;
using Planora.Todo.Application.Features.Todos.Commands.UpdateTodo;
using Planora.Todo.Application.Features.Todos.Commands.DeleteTodo;
using Planora.Todo.Application.Features.Todos.Commands.SetTodoHidden;
using Planora.Todo.Application.Features.Todos.Commands.SetViewerPreference;
using Planora.Todo.Application.Features.Todos.Queries.GetUserTodos;
using Planora.Todo.Application.Features.Todos.Queries.GetCategoryTaskCounts;
using Planora.Todo.Application.Features.Todos.Queries.GetFriendAffinity;
using Planora.Todo.Application.Features.Todos.Queries.GetPublicTodos;
using Planora.Todo.Application.Features.Todos.Queries.GetTodosByCategory;
using Planora.Todo.Application.Features.Todos.Queries.GetTodoById;
using Planora.Todo.Application.Features.Todos.Commands.JoinTodo;
using Planora.Todo.Application.Features.Todos.Commands.LeaveTodo;
using Planora.Todo.Application.Features.Todos.Commands.CreateSubtask;
using Planora.Todo.Application.Features.Todos.Queries.GetSubtasks;

namespace Planora.Todo.Api.Controllers
{
    [ApiController]
    [Route("api/v1/[controller]")]
    [Authorize]
    [ProducesResponseType(StatusCodes.Status401Unauthorized)]
    [ProducesResponseType(StatusCodes.Status403Forbidden)]
    public sealed class TodosController : ControllerBase
    {
        private readonly IMediator _mediator;
        private readonly ILogger<TodosController> _logger;

        public TodosController(IMediator mediator, ILogger<TodosController> logger)
        {
            _mediator = mediator;
            _logger = logger;
        }

        [HttpGet]
        [ProducesResponseType(StatusCodes.Status200OK)]
        public async Task<ActionResult<PagedResult<TodoItemDto>>> GetTodos(
            [FromQuery] int pageNumber = 1,
            [FromQuery] int pageSize = 10,
            [FromQuery] string? status = null,
            [FromQuery] Guid? categoryId = null,
            [FromQuery] bool? isCompleted = null,
            // Subtasks are excluded from lists by default; the dashboard stats fetch opts in so
            // completed subtasks still count toward weekly statistics.
            [FromQuery] bool includeSubtasks = false,
            // Inclusive completion-date window for the completed archive's date-range search.
            [FromQuery] DateTime? completedFrom = null,
            [FromQuery] DateTime? completedTo = null,
            CancellationToken cancellationToken = default,
            [FromQuery] bool revealHidden = false,
            [FromQuery] Guid[]? categoryIds = null,
            [FromServices] IOptions<RetentionOptions>? retention = null)
        {
            var query = new GetUserTodosQuery(
                null, pageNumber, pageSize, status, categoryId, isCompleted, includeSubtasks, completedFrom, completedTo, revealHidden)
            {
                CategoryIds = categoryIds,
            };
            var result = await _mediator.Send(query, cancellationToken);

            // The archive needs the same effective window as the scheduler. Do not
            // expose why cleanup is paused or promise a specific deletion time.
            if (isCompleted == true && retention is not null)
            {
                var options = retention.Value;
                Response.Headers["X-Completed-Task-Retention"] =
                    options.Enabled && !options.DryRun && options.PurgeCompletedTasks
                        ? options.CompletedTaskDays.ToString(CultureInfo.InvariantCulture)
                        : "paused";
            }

            return Ok(result);
        }

        [HttpGet("public")]
        [ProducesResponseType(StatusCodes.Status200OK)]
        public async Task<ActionResult<PagedResult<TodoItemDto>>> GetPublicTodos(
            [FromQuery] int pageNumber = 1,
            [FromQuery] int pageSize = 10,
            [FromQuery] Guid? friendId = null,
            CancellationToken cancellationToken = default)
        {
            var query = new GetPublicTodosQuery(pageNumber, pageSize, friendId);
            var result = await _mediator.Send(query, cancellationToken);

            return Ok(result);
        }

        /// <summary>
        /// How many open top-level tasks the caller has in each of their categories — each count
        /// equals the <c>totalCount</c> of the active list filtered to that category. Categories
        /// with none are omitted.
        /// </summary>
        [HttpGet("category-counts")]
        [ProducesResponseType(StatusCodes.Status200OK)]
        public async Task<ActionResult<IReadOnlyList<CategoryTaskCountDto>>> GetCategoryTaskCounts(
            CancellationToken cancellationToken = default)
        {
            var result = await _mediator.Send(new GetCategoryTaskCountsQuery(), cancellationToken);

            return Ok(result);
        }

        [HttpGet("friend-affinity")]
        [ProducesResponseType(StatusCodes.Status200OK)]
        public async Task<ActionResult<IReadOnlyList<FriendAffinityDto>>> GetFriendAffinity(
            CancellationToken cancellationToken = default)
        {
            var result = await _mediator.Send(new GetFriendAffinityQuery(), cancellationToken);

            return Ok(result);
        }

        [HttpGet("{id}")]
        [ProducesResponseType(StatusCodes.Status200OK)]
        [ProducesResponseType(StatusCodes.Status404NotFound)]
        public async Task<ActionResult<TodoItemDto>> GetTodoById(
            [FromRoute] Guid id,
            CancellationToken cancellationToken = default)
        {
            var query = new GetTodoByIdQuery(id);
            var result = await _mediator.Send(query, cancellationToken);
            
            if (result.IsFailure)
                return NotFound(result.Error);

            return Ok(result.Value);
        }

        /// <summary>
        /// Lists the subtasks (children) of a task. Visible to the owner, or to a friend for a
        /// shared/public parent. Subtasks live only in the task's branch.
        /// </summary>
        [HttpGet("{id}/subtasks")]
        [ProducesResponseType(StatusCodes.Status200OK)]
        [ProducesResponseType(StatusCodes.Status404NotFound)]
        public async Task<ActionResult<IReadOnlyList<TodoItemDto>>> GetSubtasks(
            [FromRoute] Guid id,
            CancellationToken cancellationToken = default)
        {
            var result = await _mediator.Send(new GetSubtasksQuery(id), cancellationToken);

            if (result.IsFailure)
                return NotFound(result.Error);

            return Ok(result.Value);
        }

        /// <summary>
        /// Creates a subtask under a task (owner-only). The subtask inherits the parent's
        /// category, public flag and shared audience; it has its own title/priority and no dates.
        /// </summary>
        [HttpPost("{id}/subtasks")]
        [ProducesResponseType(StatusCodes.Status201Created)]
        [ProducesResponseType(StatusCodes.Status400BadRequest)]
        [ProducesResponseType(StatusCodes.Status404NotFound)]
        public async Task<ActionResult<TodoItemDto>> CreateSubtask(
            [FromRoute] Guid id,
            [FromBody] CreateSubtaskCommand command,
            CancellationToken cancellationToken = default)
        {
            var createCommand = command with { ParentTodoId = id }; // parent comes from the route, never the body
            var result = await _mediator.Send(createCommand, cancellationToken);

            if (result.IsFailure)
                return BadRequest(result.Error);

            return CreatedAtAction(
                nameof(GetTodoById),
                new { id = result.Value!.Id },
                result.Value);
        }

        /// <summary>
        /// Duplicates a task (owner-only) into a fresh active task: copies title, description,
        /// priority, category, visibility, shared audience, tags and required workers — but not the
        /// dates, completion state, or the branch (comments/subtasks). Emits the normal creation
        /// events so notifications fire.
        /// </summary>
        [HttpPost("{id}/duplicate")]
        [ProducesResponseType(StatusCodes.Status201Created)]
        [ProducesResponseType(StatusCodes.Status400BadRequest)]
        [ProducesResponseType(StatusCodes.Status403Forbidden)]
        [ProducesResponseType(StatusCodes.Status404NotFound)]
        public async Task<ActionResult<TodoItemDto>> DuplicateTodo(
            [FromRoute] Guid id,
            CancellationToken cancellationToken = default)
        {
            var result = await _mediator.Send(new DuplicateTodoCommand(id), cancellationToken);
            if (result.IsFailure)
                return BadRequest(result.Error);

            return CreatedAtAction(
                nameof(GetTodoById),
                new { id = result.Value!.Id },
                result.Value);
        }

        [HttpPost]
        [ProducesResponseType(StatusCodes.Status201Created)]
        [ProducesResponseType(StatusCodes.Status400BadRequest)]
        public async Task<ActionResult<TodoItemDto>> CreateTodo(
            [FromBody] CreateTodoCommand command,
            CancellationToken cancellationToken = default)
        {
            var createCommand = command with { UserId = null }; // Owner is resolved from JWT, never the request body
            var result = await _mediator.Send(createCommand, cancellationToken);
            
            if (result.IsFailure)
                return BadRequest(result.Error);

            return CreatedAtAction(
                nameof(GetTodoById), 
                new { id = result.Value!.Id }, 
                result.Value);
        }

        [HttpPut("{id}")]
        [ProducesResponseType(StatusCodes.Status200OK)]
        [ProducesResponseType(StatusCodes.Status404NotFound)]
        [ProducesResponseType(StatusCodes.Status400BadRequest)]
        [ProducesResponseType(StatusCodes.Status409Conflict)]
        public async Task<ActionResult<TodoItemDto>> UpdateTodo(
            [FromRoute] Guid id,
            [FromBody] UpdateTodoCommand command,
            CancellationToken cancellationToken = default)
        {
            var updateCommand = command with { TodoId = id };
            var result = await _mediator.Send(updateCommand, cancellationToken);

            if (result.Error?.Type == ErrorType.Conflict)
                return Conflict(result.Error);
            if (result.IsFailure)
                return BadRequest(result.Error);

            return Ok(result.Value);
        }

        [HttpDelete("{id}")]
        [ProducesResponseType(StatusCodes.Status204NoContent)]
        [ProducesResponseType(StatusCodes.Status404NotFound)]
        public async Task<IActionResult> DeleteTodo(
            [FromRoute] Guid id,
            CancellationToken cancellationToken = default)
        {
            var command = new DeleteTodoCommand(id);
            var result = await _mediator.Send(command, cancellationToken);
            if (result.IsFailure)
                return NotFound(result.Error);
            return NoContent();
        }

        [HttpPatch("{id}/hidden")]
        [ProducesResponseType(StatusCodes.Status200OK)]
        [ProducesResponseType(StatusCodes.Status404NotFound)]
        [ProducesResponseType(StatusCodes.Status403Forbidden)]
        public async Task<ActionResult<TodoHiddenResponseDto>> SetHidden(
            [FromRoute] Guid id,
            [FromBody] SetHiddenRequest request,
            CancellationToken cancellationToken = default)
        {
            var command = new SetTodoHiddenCommand(id, request.Hidden);
            var result = await _mediator.Send(command, cancellationToken);

            if (result.IsFailure)
                return BadRequest(result.Error);

            return Ok(result.Value);
        }

        [HttpPatch("{id}/viewer-preferences")]
        [ProducesResponseType(StatusCodes.Status200OK)]
        [ProducesResponseType(StatusCodes.Status400BadRequest)]
        [ProducesResponseType(StatusCodes.Status404NotFound)]
        public async Task<ActionResult<ViewerPreferenceResponseDto>> SetViewerPreference(
            [FromRoute] Guid id,
            [FromBody] SetViewerPreferenceRequest request,
            CancellationToken cancellationToken = default)
        {
            var command = new SetViewerPreferenceCommand(
                id,
                request.HiddenByViewer,
                request.ViewerCategoryId,
                request.UpdateViewerCategory,
                request.CompletedByViewer);
            var result = await _mediator.Send(command, cancellationToken);

            if (result.IsFailure)
                return BadRequest(result.Error);

            return Ok(result.Value);
        }

        [HttpPost("{id}/join")]
        [ProducesResponseType(StatusCodes.Status200OK)]
        [ProducesResponseType(StatusCodes.Status400BadRequest)]
        [ProducesResponseType(StatusCodes.Status404NotFound)]
        public async Task<ActionResult<TodoItemDto>> JoinTodo(
            [FromRoute] Guid id,
            CancellationToken cancellationToken = default)
        {
            var result = await _mediator.Send(new JoinTodoCommand(id), cancellationToken);
            if (result.IsFailure)
                return BadRequest(result.Error);
            return Ok(result.Value);
        }

        [HttpPost("{id}/leave")]
        [ProducesResponseType(StatusCodes.Status204NoContent)]
        [ProducesResponseType(StatusCodes.Status400BadRequest)]
        [ProducesResponseType(StatusCodes.Status404NotFound)]
        public async Task<IActionResult> LeaveTodo(
            [FromRoute] Guid id,
            CancellationToken cancellationToken = default)
        {
            var result = await _mediator.Send(new LeaveTodoCommand(id), cancellationToken);
            if (result.IsFailure)
                return BadRequest(result.Error);
            return NoContent();
        }
    }
}

public sealed record SetHiddenRequest(bool Hidden);
public sealed record SetViewerPreferenceRequest(
    bool? HiddenByViewer = null,
    Guid? ViewerCategoryId = null,
    bool UpdateViewerCategory = false,
    bool? CompletedByViewer = null);
