using Planora.Auth.Application.Common.Options;
using Planora.Auth.Application.Common.Security;
using Planora.Auth.Application.Features.Users.Commands.ChangeEmail;
using Microsoft.Extensions.Options;

namespace Planora.Auth.Application.Features.Users.Handlers.ChangeEmail
{
    public sealed class ChangeEmailCommandHandler : IRequestHandler<ChangeEmailCommand, Result<AccountChangeReceipt>>
    {
        private static readonly TimeSpan EmailVerificationTokenLifetime = TimeSpan.FromHours(24);

        private readonly IAuthUnitOfWork _unitOfWork;
        private readonly IPasswordHasher _passwordHasher;
        private readonly ICurrentUserService _currentUserService;
        private readonly IEmailService _emailService;
        private readonly ISecurityStampService _securityStamp;
        private readonly IOptions<FrontendOptions> _frontendOptions;
        private readonly ILogger<ChangeEmailCommandHandler> _logger;

        public ChangeEmailCommandHandler(
            IAuthUnitOfWork unitOfWork,
            IPasswordHasher passwordHasher,
            ICurrentUserService currentUserService,
            IEmailService emailService,
            ISecurityStampService securityStamp,
            IOptions<FrontendOptions> frontendOptions,
            ILogger<ChangeEmailCommandHandler> logger)
        {
            _unitOfWork = unitOfWork;
            _passwordHasher = passwordHasher;
            _currentUserService = currentUserService;
            _emailService = emailService;
            _securityStamp = securityStamp;
            _frontendOptions = frontendOptions;
            _logger = logger;
        }

        public async Task<Result<AccountChangeReceipt>> Handle(
            ChangeEmailCommand command,
            CancellationToken cancellationToken)
        {
            if (!_currentUserService.UserId.HasValue)
            {
                return Result.Failure<AccountChangeReceipt>(
                    Error.Unauthorized("NOT_AUTHENTICATED", "User not authenticated"));
            }

            var user = await _unitOfWork.Users.GetByIdAsync(
                _currentUserService.UserId.Value,
                cancellationToken);

            if (user == null)
            {
                return Result.Failure<AccountChangeReceipt>(
                    Error.NotFound("USER_NOT_FOUND", "User not found"));
            }

            var verifiedPasswordHash = user.PasswordHash;
            if (!_passwordHasher.VerifyPassword(command.Password, verifiedPasswordHash))
            {
                _logger.LogWarning("Invalid password during email change: {UserId}", user.Id);
                return Result.Failure<AccountChangeReceipt>(
                    Error.Unauthorized("INVALID_PASSWORD", "Password is incorrect"));
            }

            Email newEmail;
            try
            {
                newEmail = Email.Create(command.NewEmail);
            }
            catch (Exception ex)
            {
                return Result.Failure<AccountChangeReceipt>(
                    Error.Validation(
                        "INVALID_EMAIL",
                        ex.Message,
                        new Dictionary<string, string[]>
                        {
                            ["NewEmail"] = new[] { ex.Message }
                        }));
            }

            var existingUser = await _unitOfWork.Users.GetByEmailAsync(newEmail, cancellationToken);
            if (existingUser != null)
            {
                return Result.Failure<AccountChangeReceipt>(
                    Error.Conflict("EMAIL_EXISTS", "Email is already in use"));
            }

            var verificationToken = OpaqueToken.Generate();

            var updated = await _unitOfWork.TryChangeEmailAsync(
                user.Id, verifiedPasswordHash, newEmail, OpaqueToken.Hash(verificationToken),
                DateTime.UtcNow.Add(EmailVerificationTokenLifetime),
                token => _securityStamp.SetStampAsync(user.Id, token), cancellationToken);
            if (updated is null)
                return Result.Failure<AccountChangeReceipt>(Error.Unauthorized("INVALID_PASSWORD", "Password is incorrect"));

            var receipt = await AccountChangeNotification.SendAsync(updated.Id, token =>
                _emailService.SendEmailVerificationAsync(updated.Email.Value, updated.FirstName,
                    FrontendLinkBuilder.EmailVerification(_frontendOptions.Value, verificationToken), token), _logger);

            // SECURITY (cs/exposure-of-sensitive-information): correlate by user id, not the new email (PII).
            _logger.LogInformation(
                "Email changed for user {UserId}",
                user.Id);

            return Result.Success(receipt);
        }
    }
}
