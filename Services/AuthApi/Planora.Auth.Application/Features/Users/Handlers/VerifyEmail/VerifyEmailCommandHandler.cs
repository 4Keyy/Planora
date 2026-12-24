using Planora.Auth.Application.Common.Security;
using Planora.Auth.Application.Features.Users.Commands.VerifyEmail;

namespace Planora.Auth.Application.Features.Users.Handlers.VerifyEmail
{
    public sealed class VerifyEmailCommandHandler : IRequestHandler<VerifyEmailCommand, Result>
    {
        private readonly IAuthUnitOfWork _unitOfWork;
        private readonly ILogger<VerifyEmailCommandHandler> _logger;

        public VerifyEmailCommandHandler(
            IAuthUnitOfWork unitOfWork,
            ILogger<VerifyEmailCommandHandler> logger)
        {
            _unitOfWork = unitOfWork;
            _logger = logger;
        }

        public async Task<Result> Handle(
            VerifyEmailCommand command,
            CancellationToken cancellationToken)
        {
            try
            {
                var tokenHash = OpaqueToken.Hash(command.Token);
                var user = await _unitOfWork.Users.GetByEmailVerificationTokenAsync(
                    tokenHash,
                    cancellationToken);

                if (user == null)
                {
                    _logger.LogWarning("Invalid email verification token");
                    return Result.Failure(
                        Error.Unauthorized("INVALID_TOKEN", "Email verification token is invalid or expired"));
                }

                var valid = false;
                var updated = await _unitOfWork.TryUpdateEmailVerificationAsync(user, current =>
                {
                    valid = current.HasValidEmailVerificationToken(tokenHash, DateTime.UtcNow);
                    if (!valid || current.EmailVerifiedAt.HasValue || current.IsEmailVerified)
                        current.ClearEmailVerificationToken(current.Id);
                    else
                        current.VerifyEmail();
                }, cancellationToken);

                if (updated is null || !valid)
                {
                    _logger.LogWarning("Expired or superseded email verification token for user: {UserId}", user.Id);
                    return Result.Failure(
                        Error.Unauthorized("INVALID_TOKEN", "Email verification token is invalid or expired"));
                }

                _logger.LogInformation(
                    "Email verified successfully: {UserId}", user.Id);

                return Result.Success();
            }
            catch (Exception ex) when (ex is not OperationCanceledException || !cancellationToken.IsCancellationRequested)
            {
                _logger.LogError(ex, "Error verifying email");
                return Result.Failure(
                    Error.InternalServer("VERIFY_EMAIL_ERROR", "An error occurred while verifying email"));
            }
        }
    }
}
