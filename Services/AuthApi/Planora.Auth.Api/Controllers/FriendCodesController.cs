using Microsoft.AspNetCore.RateLimiting;
using System.Security.Claims;

namespace Planora.Auth.Api.Controllers;

[ApiController]
[Authorize]
[EnableRateLimiting("auth")]
[Route("api/v1/friendships/codes")]
[ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
[RequestSizeLimit(4096)]
public sealed class FriendCodesController(IFriendCodeService codes) : ControllerBase
{
    public sealed record Scan(string Code);
    public sealed record Confirm(string Code, string Proof);
    public sealed record Revoke(Guid Version);

    private bool Caller(out Guid user) =>
        Guid.TryParse(User.FindFirstValue("sub") ?? User.FindFirstValue(ClaimTypes.NameIdentifier), out user)
        && user != Guid.Empty;

    [HttpPost]
    public async Task<IActionResult> Issue(CancellationToken token)
    {
        if (!Caller(out var owner)) return Forbid();
        var result = await codes.IssueAsync(owner, token);
        return result is null ? NotFound() : Ok(result);
    }

    [HttpPost("revoke")]
    public async Task<IActionResult> RevokeCode([FromBody] Revoke body, CancellationToken token)
    {
        if (!Caller(out var owner)) return Forbid();
        await codes.RevokeAsync(owner, body.Version, token);
        return NoContent();
    }

    [HttpPost("preview")]
    public async Task<IActionResult> Preview([FromBody] Scan body, CancellationToken token)
    {
        if (!Caller(out var viewer) || User.FindFirstValue("jti") is not { Length: > 0 } session) return Forbid();
        var preview = await codes.PreviewAsync(viewer, session, body.Code, token);
        return preview is null ? NotFound() : Ok(preview);
    }

    [HttpPost("send")]
    public async Task<IActionResult> Send([FromBody] Confirm body, CancellationToken token)
    {
        if (!Caller(out var viewer) || User.FindFirstValue("jti") is not { Length: > 0 } session) return Forbid();
        return await codes.SendAsync(viewer, session, body.Code, body.Proof, token) ? NoContent() : NotFound();
    }
}
