namespace Planora.Auth.Application.Features.Users.Commands.ResendEmailVerification;

public sealed record ResendEmailVerificationCommand : ICommand<Result<ResendEmailVerificationReceipt>>;

public sealed record ResendEmailVerificationReceipt(bool AlreadyVerified);
