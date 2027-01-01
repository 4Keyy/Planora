namespace Planora.Auth.Application.Features.Users.Commands.ClearLoginHistory;

public sealed record ClearLoginHistoryCommand : ICommand<Result>
{
    public Guid ThroughEventId { get; init; }
}
