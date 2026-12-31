using MediatR;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Planora.BuildingBlocks.Domain;
using Planora.Todo.Application.Common;
using Planora.Todo.Application.Features.Focus;

namespace Planora.Todo.Api.Controllers;

[ApiController]
[Authorize]
[Route("api/v1/todos/focus")]
[ProducesResponseType(StatusCodes.Status400BadRequest)]
[ProducesResponseType(StatusCodes.Status401Unauthorized)]
[ProducesResponseType(StatusCodes.Status503ServiceUnavailable)]
public sealed class FocusController(IMediator mediator) : ControllerBase
{
    [HttpGet]
    [ProducesResponseType(typeof(FocusReport), StatusCodes.Status200OK)]
    public async Task<IActionResult> Report(
        [FromQuery] int days = 7,
        [FromHeader(Name = ViewerCalendar.TimeZoneHeader)] string? zone = null,
        CancellationToken cancellationToken = default)
    {
        if (!ValidZoneHeader() || Request.Query.Any(p => p.Key != "days" || p.Value.Count != 1))
            return BadRequest();
        var result = await mediator.Send(new GetFocusQuery(days, zone ?? "UTC"), cancellationToken);
        return result.IsSuccess ? Ok(result.Value!.Report) : Failure(result.Error!);
    }

    [HttpPost("commands")]
    [RequestSizeLimit(8192)]
    [ProducesResponseType(typeof(FocusAcknowledgement), StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status404NotFound)]
    [ProducesResponseType(StatusCodes.Status409Conflict)]
    public async Task<IActionResult> Apply(
        [FromBody] FocusAction action,
        [FromHeader(Name = ViewerCalendar.TimeZoneHeader)] string? zone = null,
        CancellationToken cancellationToken = default)
    {
        if (!ValidZoneHeader() || Request.Query.Count != 0) return BadRequest();
        var result = await mediator.Send(new FocusCommand(action, zone ?? "UTC"), cancellationToken);
        return result.IsSuccess ? Ok(result.Value) : Failure(result.Error!);
    }

    private bool ValidZoneHeader()
    {
        Response.Headers.CacheControl = "private, no-store";
        return !Request.Headers.TryGetValue(ViewerCalendar.TimeZoneHeader, out var values) ||
               values.Count == 1 && !string.IsNullOrWhiteSpace(values[0]);
    }

    private IActionResult Failure(Error error) => StatusCode(error.Type switch
    {
        ErrorType.Validation => StatusCodes.Status400BadRequest,
        ErrorType.Unauthorized => StatusCodes.Status401Unauthorized,
        ErrorType.NotFound => StatusCodes.Status404NotFound,
        ErrorType.Conflict => StatusCodes.Status409Conflict,
        _ => StatusCodes.Status503ServiceUnavailable
    }, new { error.Code, error.Message });
}
