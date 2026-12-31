using MediatR;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Planora.BuildingBlocks.Domain;
using Planora.Messaging.Application.Features.Chats;

namespace Planora.Messaging.Api.Controllers;

[ApiController]
[Authorize]
[Route("api/v1/chats")]
[ProducesResponseType(StatusCodes.Status400BadRequest)]
[ProducesResponseType(StatusCodes.Status401Unauthorized)]
[ProducesResponseType(StatusCodes.Status404NotFound)]
[ProducesResponseType(StatusCodes.Status409Conflict)]
[ProducesResponseType(StatusCodes.Status503ServiceUnavailable)]
public sealed class ChatsController(IMediator mediator) : ControllerBase
{
    private const string ContextHeader = "X-Chat-Context";

    [HttpGet]
    [ProducesResponseType(typeof(ChatIndex), StatusCodes.Status200OK)]
    public Task<IActionResult> List([FromQuery] int limit = 30, [FromQuery] string? cursor = null,
        CancellationToken cancellationToken = default) =>
        Execute(new ChatRequest(ChatOperation.List, Limit: limit, Cursor: cursor), cancellationToken);

    [HttpGet("{friendId:guid}")]
    [ProducesResponseType(typeof(ChatPage), StatusCodes.Status200OK)]
    public Task<IActionResult> History([FromRoute] Guid friendId, [FromQuery] int limit = 30,
        [FromQuery] long? beforeSeq = null, [FromQuery] long? afterSeq = null,
        [FromQuery] long? threadSeq = null, [FromHeader(Name = ContextHeader)] string? context = null,
        CancellationToken cancellationToken = default) =>
        Execute(new ChatRequest(ChatOperation.History, friendId, limit, beforeSeq, afterSeq, threadSeq,
            Context: context), cancellationToken);

    [HttpGet("{friendId:guid}/context")]
    [ProducesResponseType(typeof(ChatContext), StatusCodes.Status200OK)]
    public Task<IActionResult> Context([FromRoute] Guid friendId, CancellationToken cancellationToken = default) =>
        Execute(new ChatRequest(ChatOperation.Context, friendId), cancellationToken);

    [HttpPost("{friendId:guid}")]
    [RequestSizeLimit(16384)]
    [ProducesResponseType(typeof(ChatSent), StatusCodes.Status200OK)]
    public Task<IActionResult> Send([FromRoute] Guid friendId, [FromBody] SendChat message,
        [FromHeader(Name = ContextHeader)] string? context = null,
        CancellationToken cancellationToken = default) =>
        Execute(new ChatRequest(ChatOperation.Send, friendId, Send: message, Context: context), cancellationToken);

    [HttpPost("{friendId:guid}/read")]
    [RequestSizeLimit(1024)]
    [ProducesResponseType(typeof(ChatReadAck), StatusCodes.Status200OK)]
    public Task<IActionResult> Read([FromRoute] Guid friendId, [FromBody] ChatRead receipt,
        [FromHeader(Name = ContextHeader)] string? context = null,
        CancellationToken cancellationToken = default) =>
        Execute(new ChatRequest(ChatOperation.Read, friendId, Sequence: receipt.ThroughSeq, Context: context), cancellationToken);

    [HttpDelete("{friendId:guid}/{seq:long}")]
    [ProducesResponseType(StatusCodes.Status204NoContent)]
    public Task<IActionResult> Delete([FromRoute] Guid friendId, [FromRoute] long seq,
        [FromHeader(Name = ContextHeader)] string? context = null,
        CancellationToken cancellationToken = default) =>
        Execute(new ChatRequest(ChatOperation.Delete, friendId, Sequence: seq, Context: context), cancellationToken);

    private async Task<IActionResult> Execute(ChatRequest request, CancellationToken token)
    {
        Response.Headers.CacheControl = "private, no-store";
        if (Request.Headers.TryGetValue(ContextHeader, out var contexts) &&
            (contexts.Count != 1 || string.IsNullOrWhiteSpace(contexts[0]))) return Conflict();
        if (Request.Query.Any(p => p.Value.Count != 1 || string.IsNullOrWhiteSpace(p.Value[0]) ||
            request.Operation switch
            {
                ChatOperation.List => p.Key is not ("limit" or "cursor"),
                ChatOperation.History => p.Key is not ("limit" or "beforeSeq" or "afterSeq" or "threadSeq"),
                _ => true
            })) return BadRequest();

        var result = await mediator.Send(request, token);
        if (result.IsSuccess) return request.Operation == ChatOperation.Delete ? NoContent() : Ok(result.Value!.Data);
        var error = result.Error!;
        return StatusCode(error.Type switch
        {
            ErrorType.Validation => StatusCodes.Status400BadRequest,
            ErrorType.Unauthorized => StatusCodes.Status401Unauthorized,
            ErrorType.NotFound => StatusCodes.Status404NotFound,
            ErrorType.Conflict => StatusCodes.Status409Conflict,
            _ => StatusCodes.Status503ServiceUnavailable
        }, new { error.Code, error.Message });
    }
}
