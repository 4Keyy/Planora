using System.Globalization;
using MediatR;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Planora.BuildingBlocks.Domain;
using Planora.Todo.Application.Common;
using Planora.Todo.Application.Features.Todos.Queries.GetTodoStatistics;

namespace Planora.Todo.Api.Controllers;

[ApiController]
[Authorize]
[Route("api/v1/todos/statistics")]
[ProducesResponseType(StatusCodes.Status400BadRequest)]
[ProducesResponseType(StatusCodes.Status401Unauthorized)]
[ProducesResponseType(StatusCodes.Status403Forbidden)]
[ProducesResponseType(StatusCodes.Status503ServiceUnavailable)]
public sealed class TodoStatisticsController(IMediator mediator) : ControllerBase
{
    private const string SnapshotHeader = "X-Statistics-Snapshot";
    private const string CursorHeader = "X-Statistics-Cursor";

    [HttpGet]
    [ProducesResponseType(typeof(TodoStatisticsDto), StatusCodes.Status200OK)]
    public Task<IActionResult> Summary(
        [FromQuery] int days = 7,
        [FromHeader(Name = ViewerCalendar.TimeZoneHeader)] string? zone = null,
        CancellationToken cancellationToken = default) =>
        Read(days, zone, null, cancellationToken);

    [HttpGet("items")]
    [ProducesResponseType(typeof(TodoStatisticsPageDto), StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status409Conflict)]
    public Task<IActionResult> Items(
        [FromQuery] string bucket,
        [FromHeader(Name = SnapshotHeader)] string snapshot,
        [FromQuery] int days = 7,
        [FromQuery] string? date = null,
        [FromQuery] int? weekIndex = null,
        [FromQuery] int limit = 20,
        [FromHeader(Name = ViewerCalendar.TimeZoneHeader)] string? zone = null,
        [FromHeader(Name = CursorHeader)] string? cursor = null,
        CancellationToken cancellationToken = default)
    {
        DateOnly? day = null;
        if (date != null)
        {
            if (!DateOnly.TryParseExact(date, "yyyy-MM-dd", CultureInfo.InvariantCulture,
                    DateTimeStyles.None, out var parsed))
                return Task.FromResult<IActionResult>(BadRequest());
            day = parsed;
        }
        return Read(days, zone, new StatisticsSelection(bucket, day, weekIndex, limit, snapshot, cursor),
            cancellationToken);
    }

    private async Task<IActionResult> Read(int days, string? zone, StatisticsSelection? selection,
        CancellationToken cancellationToken)
    {
        Response.Headers.CacheControl = "private, no-store";
        if (Request.Query.Any(p => p.Value.Count != 1 || string.IsNullOrWhiteSpace(p.Value[0]) ||
            p.Key != "days" && (selection == null || p.Key is not ("bucket" or "date" or "weekIndex" or "limit"))))
            return BadRequest();

        foreach (var header in new[] { ViewerCalendar.TimeZoneHeader, SnapshotHeader, CursorHeader })
        {
            if (Request.Headers.TryGetValue(header, out var values) &&
                (values.Count != 1 || string.IsNullOrWhiteSpace(values[0]) ||
                 selection == null && header != ViewerCalendar.TimeZoneHeader))
                return BadRequest();
        }

        // Bind to the signed login generation when present, otherwise to this access token's jti.
        var session = User.FindFirst("refresh_row_id")?.Value;
        var generation = User.FindFirst("refresh_generation")?.Value;
        var binding = !string.IsNullOrEmpty(session) && !string.IsNullOrEmpty(generation)
            ? $"login:{session}:{generation}"
            : User.FindFirst("jti")?.Value;
        if (string.IsNullOrWhiteSpace(binding)) return Unauthorized();

        var query = new GetTodoStatisticsQuery(days, zone ?? "UTC", binding, selection);
        var result = await mediator.Send(query, cancellationToken);
        if (result.IsSuccess)
            return selection == null ? Ok(result.Value!.Summary) : Ok(result.Value!.Page);

        var error = result.Error!;
        var status = error.Type switch
        {
            ErrorType.Validation => StatusCodes.Status400BadRequest,
            ErrorType.Conflict => StatusCodes.Status409Conflict,
            ErrorType.Unauthorized => StatusCodes.Status401Unauthorized,
            _ => StatusCodes.Status503ServiceUnavailable
        };
        return StatusCode(status, new { error.Code, error.Message });
    }
}
