using Planora.Auth.Application.Features.Users.Commands.ChangeEmail;
using Planora.Auth.Application.Features.Users.Commands.ChangePassword;
using Planora.Auth.Application.Features.Users.Commands.ClearLoginHistory;
using Planora.Auth.Application.Features.Users.Commands.Confirm2FA;
using Planora.Auth.Application.Features.Users.Commands.DeleteUser;
using Planora.Auth.Application.Features.Users.Commands.Disable2FA;
using Planora.Auth.Application.Features.Users.Commands.Enable2FA;
using Planora.Auth.Application.Features.Users.Commands.ResendEmailVerification;
using Planora.Auth.Application.Features.Users.Commands.RevokeAllSessions;
using Planora.Auth.Application.Features.Users.Commands.RevokeSession;
using Planora.Auth.Application.Features.Users.Commands.UpdateUser;
using Planora.Auth.Application.Features.Users.Commands.VerifyEmail;
using Planora.Auth.Application.Features.Users.Queries.GetCurrentUser;
using Planora.Auth.Application.Features.Users.Queries.GetLoginHistory;
using Planora.Auth.Application.Features.Users.Queries.GetUser;
using Planora.Auth.Application.Features.Users.Queries.GetUsers;
using Planora.Auth.Application.Features.Users.Queries.GetUserSecurity;
using Planora.Auth.Application.Features.Users.Queries.GetUserSessions;
using Planora.Auth.Application.Features.Users.Queries.GetUserStatistics;
using Planora.Auth.Application.Features.Users.Commands.UploadAvatar;
using Planora.BuildingBlocks.Application.Pagination;

namespace Planora.Auth.Api.Controllers
{
    [ApiController]
    [Route("api/v1/[controller]")]
    [Authorize]
    [Produces("application/json")]
    public sealed class UsersController : ControllerBase
    {
        private readonly IMediator _mediator;
        private readonly ILogger<UsersController> _logger;

        public UsersController(
            IMediator mediator,
            ILogger<UsersController> logger)
        {
            _mediator = mediator;
            _logger = logger;
        }

        private IActionResult AccountReadFailure(Planora.BuildingBlocks.Application.Models.Error? error) =>
            error?.Code switch
            {
                "USER_NOT_FOUND" => NotFound(error),
                "NOT_AUTHENTICATED" => Unauthorized(error),
                _ => StatusCode(StatusCodes.Status500InternalServerError, error)
            };

        [HttpGet("me")]
        [ProducesResponseType(typeof(UserDto), StatusCodes.Status200OK)]
        [ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
        [ProducesResponseType(StatusCodes.Status401Unauthorized)]
        [ProducesResponseType(StatusCodes.Status404NotFound)]
        [ProducesResponseType(StatusCodes.Status500InternalServerError)]
        public async Task<IActionResult> GetCurrentUser(CancellationToken cancellationToken)
        {
            var result = await _mediator.Send(new GetCurrentUserQuery(), cancellationToken);

            if (result.IsFailure)
            {
                return AccountReadFailure(result.Error);
            }

            return Ok(result.Value);
        }

        // Hard cap: 6 MB allows ~5 MB payload + multipart overhead. Image pipeline enforces
        // exact byte/dimension/format limits and re-encodes the bytes to WebP, so anything
        // accepted past this point goes through a fully validated bytestream.
        [HttpPost("me/avatar")]
        [Consumes("multipart/form-data")]
        [RequestSizeLimit(6 * 1024 * 1024)]
        [RequestFormLimits(MultipartBodyLengthLimit = 6 * 1024 * 1024)]
        [Microsoft.AspNetCore.RateLimiting.EnableRateLimiting("avatar-upload")]
        [ProducesResponseType(typeof(UserDto), StatusCodes.Status200OK)]
        [ProducesResponseType(StatusCodes.Status400BadRequest)]
        [ProducesResponseType(StatusCodes.Status413PayloadTooLarge)]
        [ProducesResponseType(StatusCodes.Status415UnsupportedMediaType)]
        public async Task<IActionResult> UploadAvatar(
            IFormFile file,
            CancellationToken cancellationToken)
        {
            if (file == null || file.Length == 0)
            {
                return BadRequest("No file uploaded");
            }

            var result = await _mediator.Send(new UploadAvatarCommand { File = file }, cancellationToken);

            if (result.IsFailure)
            {
                return result.Error!.Code switch
                {
                    "INVALID_FILE_SIZE" => StatusCode(StatusCodes.Status413PayloadTooLarge, result.Error),
                    "UNSUPPORTED_MEDIA_TYPE" => StatusCode(StatusCodes.Status415UnsupportedMediaType, result.Error),
                    _ => BadRequest(result.Error),
                };
            }

            return Ok(result.Value);
        }

        [HttpGet("{userId:guid}")]
        [Authorize(Roles = "Admin")]
        [ProducesResponseType(typeof(UserDetailDto), StatusCodes.Status200OK)]
        [ProducesResponseType(StatusCodes.Status404NotFound)]
        [ProducesResponseType(StatusCodes.Status500InternalServerError)]
        public async Task<IActionResult> GetUser(
            Guid userId,
            CancellationToken cancellationToken)
        {
            var result = await _mediator.Send(new GetUserQuery(userId), cancellationToken);

            if (result.IsFailure)
            {
                return result.Error?.Code == "USER_NOT_FOUND"
                    ? NotFound(result.Error)
                    : StatusCode(StatusCodes.Status500InternalServerError, result.Error);
            }

            return Ok(result.Value);
        }

        [HttpGet]
        [Authorize(Roles = "Admin")]
        [ProducesResponseType(typeof(PagedResult<UserListDto>), StatusCodes.Status200OK)]
        public async Task<IActionResult> GetUsers(
            [FromQuery] GetUsersQuery query,
            CancellationToken cancellationToken)
        {
            var result = await _mediator.Send(query, cancellationToken);

            if (result.IsFailure)
            {
                return StatusCode(500, result.Error);
            }

            return Ok(result.Value);
        }

        [HttpPut("me")]
        [ProducesResponseType(typeof(UserDto), StatusCodes.Status200OK)]
        [ProducesResponseType(StatusCodes.Status409Conflict)]
        public async Task<IActionResult> UpdateProfile(
            [FromBody] UpdateUserCommand command,
            CancellationToken cancellationToken)
        {
            var result = await _mediator.Send(command, cancellationToken);

            if (result.IsFailure)
            {
                return result.Error?.Code == "PROFILE_CHANGED"
                    ? Conflict(result.Error)
                    : BadRequest(result.Error);
            }

            return Ok(result.Value);
        }

        [HttpDelete("me")]
        [ProducesResponseType(StatusCodes.Status200OK)]
        public async Task<IActionResult> DeleteAccount(
            [FromBody] DeleteUserCommand command,
            CancellationToken cancellationToken)
        {
            var result = await _mediator.Send(command, cancellationToken);

            if (result.IsFailure)
            {
                return BadRequest(result.Error);
            }

            return Ok(new { message = "Account deleted successfully" });
        }

        [HttpPost("me/change-password")]
        [ProducesResponseType(StatusCodes.Status200OK)]
        [ProducesResponseType(StatusCodes.Status400BadRequest)]
        public async Task<IActionResult> ChangePassword(
            [FromBody] ChangePasswordCommand command,
            CancellationToken cancellationToken)
        {
            var result = await _mediator.Send(command, cancellationToken);

            if (result.IsFailure)
            {
                return BadRequest(result.Error);
            }

            return Ok(new { message = "Password changed successfully", notificationFailed = result.Value.NotificationFailed });
        }

        [HttpPost("me/change-email")]
        [ProducesResponseType(StatusCodes.Status200OK)]
        [ProducesResponseType(StatusCodes.Status400BadRequest)]
        public async Task<IActionResult> ChangeEmail(
            [FromBody] ChangeEmailCommand command,
            CancellationToken cancellationToken)
        {
            var result = await _mediator.Send(command, cancellationToken);

            if (result.IsFailure)
            {
                return BadRequest(result.Error);
            }

            return Ok(new { message = "Email changed successfully. Please verify your new email.", notificationFailed = result.Value.NotificationFailed });
        }

        [HttpGet("verify-email")]
        [AllowAnonymous]
        [ProducesResponseType(StatusCodes.Status200OK)]
        [ProducesResponseType(StatusCodes.Status400BadRequest)]
        [ProducesResponseType(StatusCodes.Status500InternalServerError)]
        [ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
        public async Task<IActionResult> VerifyEmailByToken(
            [FromQuery] string token,
            CancellationToken cancellationToken)
        {
            var result = await _mediator.Send(
                new VerifyEmailCommand { Token = token },
                cancellationToken);

            if (result.IsFailure)
            {
                return result.Error?.Code == "VERIFY_EMAIL_ERROR"
                    ? StatusCode(StatusCodes.Status500InternalServerError, result.Error)
                    : BadRequest(result.Error);
            }

            return Ok(new { message = "Email verified successfully" });
        }

        [HttpPost("me/verify-email")]
        [ProducesResponseType(StatusCodes.Status409Conflict)]
        [ProducesResponseType(StatusCodes.Status200OK)]
        [ProducesResponseType(StatusCodes.Status400BadRequest)]
        [ProducesResponseType(StatusCodes.Status500InternalServerError)]
        [ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
        public async Task<IActionResult> VerifyEmail(
            [FromBody] VerifyEmailCommand? command,
            CancellationToken cancellationToken)
        {
            if (string.IsNullOrWhiteSpace(command?.Token))
            {
                var resend = await _mediator.Send(new ResendEmailVerificationCommand(), cancellationToken);
                if (resend.IsFailure)
                    return resend.Error?.Code == "VERIFICATION_CHANGED"
                        ? Conflict(resend.Error)
                        : BadRequest(resend.Error);

                var alreadyVerified = resend.Value.AlreadyVerified;
                return Ok(new
                {
                    alreadyVerified,
                    message = alreadyVerified ? "Email already verified" : "Email verification link sent"
                });
            }

            var result = await _mediator.Send(command, cancellationToken);
            if (result.IsFailure)
            {
                return result.Error?.Code == "VERIFY_EMAIL_ERROR"
                    ? StatusCode(StatusCodes.Status500InternalServerError, result.Error)
                    : BadRequest(result.Error);
            }

            return Ok(new { message = "Email verified successfully" });
        }

        [HttpGet("me/security")]
        [ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
        [ProducesResponseType(StatusCodes.Status401Unauthorized)]
        [ProducesResponseType(StatusCodes.Status404NotFound)]
        [ProducesResponseType(StatusCodes.Status500InternalServerError)]
        [ProducesResponseType(typeof(UserSecurityDto), StatusCodes.Status200OK)]
        public async Task<IActionResult> GetSecurity(CancellationToken cancellationToken)
        {
            var result = await _mediator.Send(new GetUserSecurityQuery(), cancellationToken);

            if (result.IsFailure)
            {
                return AccountReadFailure(result.Error);
            }

            return Ok(result.Value);
        }

        [HttpPost("me/2fa/enable")]
        [ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
        [ProducesResponseType(typeof(Enable2FAResponse), StatusCodes.Status200OK)]
        public async Task<IActionResult> Enable2FA(CancellationToken cancellationToken)
        {
            var result = await _mediator.Send(new Enable2FACommand(), cancellationToken);

            if (result.IsFailure)
            {
                return BadRequest(result.Error);
            }

            return Ok(result.Value);
        }

        [HttpPost("me/2fa/confirm")]
        [ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
        [ProducesResponseType(StatusCodes.Status200OK)]
        public async Task<IActionResult> Confirm2FA(
            [FromBody] Confirm2FACommand command,
            CancellationToken cancellationToken)
        {
            var result = await _mediator.Send(command, cancellationToken);

            if (result.IsFailure)
            {
                return BadRequest(result.Error);
            }

            return Ok(new
            {
                message = "Two-factor authentication enabled successfully",
                recoveryCodes = result.Value
            });
        }

        [HttpPost("me/2fa/disable")]
        [ProducesResponseType(StatusCodes.Status200OK)]
        public async Task<IActionResult> Disable2FA(
            [FromBody] Disable2FACommand command,
            CancellationToken cancellationToken)
        {
            var result = await _mediator.Send(command, cancellationToken);

            if (result.IsFailure)
            {
                return BadRequest(result.Error);
            }

            return Ok(new { message = "Two-factor authentication disabled successfully" });
        }

        [HttpGet("me/sessions")]
        [ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
        [ProducesResponseType(StatusCodes.Status401Unauthorized)]
        [ProducesResponseType(StatusCodes.Status404NotFound)]
        [ProducesResponseType(StatusCodes.Status500InternalServerError)]
        [ProducesResponseType(typeof(List<SessionDto>), StatusCodes.Status200OK)]
        public async Task<IActionResult> GetSessions(CancellationToken cancellationToken)
        {
            var result = await _mediator.Send(new GetUserSessionsQuery(), cancellationToken);

            if (result.IsFailure)
            {
                return AccountReadFailure(result.Error);
            }

            return Ok(result.Value);
        }

        [HttpDelete("me/sessions/{tokenId:guid}")]
        [ProducesResponseType(StatusCodes.Status200OK)]
        public async Task<IActionResult> RevokeSession(
            Guid tokenId,
            CancellationToken cancellationToken)
        {
            var result = await _mediator.Send(
                new RevokeSessionCommand { TokenId = tokenId },
                cancellationToken);

            if (result.IsFailure)
            {
                return BadRequest(result.Error);
            }

            return Ok(new { message = "Session revoked successfully" });
        }

        [HttpPost("me/sessions/revoke-all")]
        [ProducesResponseType(StatusCodes.Status200OK)]
        public async Task<IActionResult> RevokeAllSessions(
            [FromBody] RevokeAllSessionsCommand command,
            CancellationToken cancellationToken)
        {
            var result = await _mediator.Send(command, cancellationToken);

            if (result.IsFailure)
            {
                return BadRequest(result.Error);
            }

            return Ok(new { message = "All sessions revoked successfully" });
        }

        [HttpGet("me/login-history")]
        [ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
        [ProducesResponseType(StatusCodes.Status401Unauthorized)]
        [ProducesResponseType(StatusCodes.Status404NotFound)]
        [ProducesResponseType(StatusCodes.Status500InternalServerError)]
        [ProducesResponseType(typeof(PagedResult<LoginHistoryPagedDto>), StatusCodes.Status200OK)]
        public async Task<IActionResult> GetLoginHistory(
            [FromQuery] GetLoginHistoryQuery query,
            CancellationToken cancellationToken)
        {
            var result = await _mediator.Send(query, cancellationToken);

            if (result.IsFailure)
            {
                return AccountReadFailure(result.Error);
            }

            return Ok(result.Value);
        }

        /// <summary>
        /// Hide sign-in events through the specified event in the caller's profile.
        /// Security records, sessions and failed-attempt checks are unaffected.
        /// </summary>
        [HttpPost("me/login-history/clear")]
        [ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
        [ProducesResponseType(StatusCodes.Status204NoContent)]
        [ProducesResponseType(StatusCodes.Status400BadRequest)]
        [ProducesResponseType(StatusCodes.Status401Unauthorized)]
        [ProducesResponseType(StatusCodes.Status404NotFound)]
        public async Task<IActionResult> ClearLoginHistory(
            [FromBody] ClearLoginHistoryCommand command,
            CancellationToken cancellationToken)
        {
            var result = await _mediator.Send(command, cancellationToken);
            if (result.IsSuccess) return NoContent();

            return result.Error?.Code switch
            {
                "LOGIN_EVENT_NOT_FOUND" => NotFound(result.Error),
                "NOT_AUTHENTICATED" => Unauthorized(result.Error),
                _ => StatusCode(StatusCodes.Status500InternalServerError, result.Error)
            };
        }

        [HttpGet("statistics")]
        [Authorize(Roles = "Admin")]
        [ProducesResponseType(typeof(UserStatisticsDto), StatusCodes.Status200OK)]
        public async Task<IActionResult> GetStatistics(CancellationToken cancellationToken)
        {
            var result = await _mediator.Send(
                new GetUserStatisticsQuery(),
                cancellationToken);

            if (result.IsFailure)
            {
                return StatusCode(500, result.Error);
            }

            return Ok(result.Value);
        }
    }
}
