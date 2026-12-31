using Microsoft.AspNetCore.RateLimiting;
using System.Security.Claims;

namespace Planora.Auth.Api.Controllers;

[ApiController]
[Authorize]
[EnableRateLimiting("auth")]
[Route("api/v1/friendships/blocks")]
[ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
public sealed class ContactBlocksController(IContactBlockService blocks) : ControllerBase
{
    private bool Caller(out Guid user) =>
        Guid.TryParse(User.FindFirstValue("sub") ?? User.FindFirstValue(ClaimTypes.NameIdentifier), out user)
        && user != Guid.Empty;

    [HttpGet]
    [ProducesResponseType(typeof(IReadOnlyList<BlockedContact>), StatusCodes.Status200OK)]
    public async Task<IActionResult> List(CancellationToken token)
    {
        if (!Caller(out var owner)) return Forbid();
        return Ok(await blocks.ListAsync(owner, token));
    }

    [HttpPut("{userId:guid}")]
    [ProducesResponseType(StatusCodes.Status204NoContent)]
    public Task<IActionResult> Block(Guid userId, CancellationToken token) => SetAsync(userId, true, token);

    [HttpDelete("{userId:guid}")]
    [ProducesResponseType(StatusCodes.Status204NoContent)]
    public Task<IActionResult> Unblock(Guid userId, CancellationToken token) => SetAsync(userId, false, token);

    private async Task<IActionResult> SetAsync(Guid target, bool blocked, CancellationToken token)
    {
        if (!Caller(out var owner)) return Forbid();
        if (target == owner || target == Guid.Empty) return BadRequest();
        if (!await blocks.SetAsync(owner, target, blocked, token)) return NotFound();
        return NoContent();
    }
}
