using System.Text.Json;
using System.Text.Json.Serialization;
using Planora.BuildingBlocks.Application.Context;
using Planora.BuildingBlocks.Application.Pagination;
using Planora.Collaboration.Application.DTOs;
using Planora.Collaboration.Application.Features.Comments.Commands.AddComment;
using Planora.Collaboration.Application.Features.Comments.Commands.UpdateComment;
using Planora.Collaboration.Application.Features.Comments.Commands.DeleteComment;
using Planora.Collaboration.Application.Features.Comments.Queries.GetComments;

namespace Planora.Collaboration.Api.Controllers
{
    /// <summary>
    /// Task comment timeline ("ветки"). The route is keyed by the task id (owned by TodoApi);
    /// this service authorises every operation via the Todo gRPC access contract.
    /// </summary>
    [ApiController]
    [Route("api/v1/[controller]")]
    [Authorize]
    [ProducesResponseType(StatusCodes.Status401Unauthorized)]
    [ProducesResponseType(StatusCodes.Status403Forbidden)]
    public sealed class CommentsController : ControllerBase
    {
        private readonly IMediator _mediator;
        private readonly ICurrentUserContext _user;
        private readonly IConfiguration _configuration;

        public CommentsController(IMediator mediator, ICurrentUserContext user, IConfiguration configuration)
        {
            _mediator = mediator;
            _user = user;
            _configuration = configuration;
        }

        [HttpGet("{taskId}")]
        [ProducesResponseType(StatusCodes.Status200OK)]
        [ProducesResponseType(StatusCodes.Status404NotFound)]
        public async Task<ActionResult<PagedResult<CommentDto>>> GetComments(
            [FromRoute] Guid taskId,
            [FromQuery] int pageNumber = 1,
            [FromQuery] int pageSize = 50,
            CancellationToken cancellationToken = default)
        {
            var result = await _mediator.Send(new GetCommentsQuery(taskId, pageNumber, pageSize), cancellationToken);
            if (result.IsFailure)
                return BadRequest(result.Error);
            return Ok(result.Value);
        }

        private const int AgentBodyLimit = 32 * 1024;
        private static readonly JsonSerializerOptions AgentJson = new()
        {
            PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
            AllowDuplicateProperties = false,
            UnmappedMemberHandling = JsonUnmappedMemberHandling.Disallow
        };

        private Guid? VerifyDot(Guid taskId, Guid? commentId, JsonElement message)
        {
            var key = _configuration["AgentComments:DotPublicKey"];
            return DotProof.Verify(key, Request.Headers["X-Planora-Dot"].ToString(), _user.UserId,
                taskId, commentId, message.GetRawText(), DateTimeOffset.UtcNow);
        }

        [HttpPost("{taskId:guid}/agents/dot")]
        [RequestSizeLimit(AgentBodyLimit)]
        [ProducesResponseType(StatusCodes.Status201Created)]
        [ProducesResponseType(StatusCodes.Status400BadRequest)]
        [ProducesResponseType(StatusCodes.Status404NotFound)]
        [ProducesResponseType(StatusCodes.Status409Conflict)]
        [ProducesResponseType(StatusCodes.Status413PayloadTooLarge)]
        public async Task<ActionResult<CommentDto>> AddDotComment(
            [FromRoute] Guid taskId, [FromBody] JsonElement message, CancellationToken cancellationToken)
        {
            if (VerifyDot(taskId, null, message) is not { } id) return StatusCode(StatusCodes.Status403Forbidden);
            AddCommentRequest? request;
            try { request = message.Deserialize<AddCommentRequest>(AgentJson); }
            catch (JsonException) { return BadRequest(); }
            if (request?.Content is null) return BadRequest();
            var result = await _mediator.Send(new AddCommentCommand(taskId, request.Content,
                request.ReplyTo?.Type, request.ReplyTo?.Id, request.Format, id), cancellationToken);
            if (result.Error?.Type == Planora.BuildingBlocks.Domain.ErrorType.Conflict)
                return Conflict(result.Error);
            if (result.IsFailure) return BadRequest(result.Error);
            return StatusCode(StatusCodes.Status201Created, result.Value);
        }

        [HttpPut("{taskId:guid}/{commentId:guid}/agents/dot")]
        [RequestSizeLimit(AgentBodyLimit)]
        [ProducesResponseType(StatusCodes.Status200OK)]
        [ProducesResponseType(StatusCodes.Status400BadRequest)]
        [ProducesResponseType(StatusCodes.Status404NotFound)]
        [ProducesResponseType(StatusCodes.Status409Conflict)]
        [ProducesResponseType(StatusCodes.Status413PayloadTooLarge)]
        public async Task<ActionResult<CommentDto>> EditDotComment(
            [FromRoute] Guid taskId, [FromRoute] Guid commentId,
            [FromBody] JsonElement message, CancellationToken cancellationToken)
        {
            if (!VerifyDot(taskId, commentId, message).HasValue) return StatusCode(StatusCodes.Status403Forbidden);
            UpdateCommentRequest? request;
            try { request = message.Deserialize<UpdateCommentRequest>(AgentJson); }
            catch (JsonException) { return BadRequest(); }
            if (request?.Content is null || request.ExpectedRevision is null) return BadRequest();
            var result = await _mediator.Send(new UpdateCommentCommand(taskId, commentId,
                request.Content, request.Format, request.ExpectedRevision, IsDot: true), cancellationToken);
            if (result.Error?.Type == Planora.BuildingBlocks.Domain.ErrorType.Conflict)
                return Conflict(result.Error);
            if (result.IsFailure) return BadRequest(result.Error);
            return Ok(result.Value);
        }

        [HttpPost("{taskId}")]
        [ProducesResponseType(StatusCodes.Status201Created)]
        [ProducesResponseType(StatusCodes.Status400BadRequest)]
        [ProducesResponseType(StatusCodes.Status403Forbidden)]
        public async Task<ActionResult<CommentDto>> AddComment(
            [FromRoute] Guid taskId,
            [FromBody] AddCommentRequest request,
            CancellationToken cancellationToken = default)
        {
            var result = await _mediator.Send(
                new AddCommentCommand(taskId, request.Content, request.ReplyTo?.Type, request.ReplyTo?.Id, request.Format),
                cancellationToken);
            if (result.IsFailure)
                return BadRequest(result.Error);
            return StatusCode(StatusCodes.Status201Created, result.Value);
        }

        [HttpPut("{taskId}/{commentId}")]
        [ProducesResponseType(StatusCodes.Status409Conflict)]
        [ProducesResponseType(StatusCodes.Status200OK)]
        [ProducesResponseType(StatusCodes.Status400BadRequest)]
        [ProducesResponseType(StatusCodes.Status403Forbidden)]
        [ProducesResponseType(StatusCodes.Status404NotFound)]
        public async Task<ActionResult<CommentDto>> UpdateComment(
            [FromRoute] Guid taskId,
            [FromRoute] Guid commentId,
            [FromBody] UpdateCommentRequest request,
            CancellationToken cancellationToken = default)
        {
            var result = await _mediator.Send(
                new UpdateCommentCommand(taskId, commentId, request.Content, request.Format, request.ExpectedRevision),
                cancellationToken);
            if (result.Error?.Type == Planora.BuildingBlocks.Domain.ErrorType.Conflict)
                return Conflict(result.Error);
            if (result.IsFailure)
                return BadRequest(result.Error);
            return Ok(result.Value);
        }

        [HttpDelete("{taskId}/{commentId}")]
        [ProducesResponseType(StatusCodes.Status204NoContent)]
        [ProducesResponseType(StatusCodes.Status403Forbidden)]
        [ProducesResponseType(StatusCodes.Status404NotFound)]
        public async Task<IActionResult> DeleteComment(
            [FromRoute] Guid taskId,
            [FromRoute] Guid commentId,
            CancellationToken cancellationToken = default)
        {
            var result = await _mediator.Send(new DeleteCommentCommand(taskId, commentId), cancellationToken);
            if (result.IsFailure)
                return BadRequest(result.Error);
            return NoContent();
        }
    }

    /// <summary>
    /// The optional quoted target turning a comment into a reply. <c>Type</c> is
    /// "comment" (a user comment or another reply) or "subtask"; the target is validated
    /// server-side and the quote snapshot is captured there — never trusted from the client.
    /// </summary>
    public sealed record ReplyToRequest(string Type, Guid Id);

    public sealed record AddCommentRequest(string Content, ReplyToRequest? ReplyTo = null, string? Format = null);
    public sealed record UpdateCommentRequest(string Content, string? Format = null, int? ExpectedRevision = null);
}
