using Planora.Auth.Application.Features.Users.Commands.ClearLoginHistory;

namespace Planora.Auth.Application.Features.Users.Validators.ClearLoginHistory;

public sealed class ClearLoginHistoryCommandValidator : AbstractValidator<ClearLoginHistoryCommand>
{
    public ClearLoginHistoryCommandValidator()
    {
        RuleFor(command => command.ThroughEventId).NotEmpty().WithMessage("A sign-in event is required.");
    }
}
