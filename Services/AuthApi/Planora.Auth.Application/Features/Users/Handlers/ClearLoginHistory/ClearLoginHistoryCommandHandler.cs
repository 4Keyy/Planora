using Planora.Auth.Application.Features.Users.Commands.ClearLoginHistory;

namespace Planora.Auth.Application.Features.Users.Handlers.ClearLoginHistory;

public sealed class ClearLoginHistoryCommandHandler(
    ILoginHistoryRepository history,
    ICurrentUserService currentUser) : IRequestHandler<ClearLoginHistoryCommand, Result>
{
    public async Task<Result> Handle(ClearLoginHistoryCommand command, CancellationToken cancellationToken)
    {
        if (currentUser.UserId is not Guid userId || userId == Guid.Empty)
            return Result.Failure(Error.Unauthorized("NOT_AUTHENTICATED", "User not authenticated"));

        return await history.TryClearProfileThroughAsync(userId, command.ThroughEventId, cancellationToken)
            ? Result.Success()
            : Result.Failure(Error.NotFound("LOGIN_EVENT_NOT_FOUND", "Sign-in event not found"));
    }
}
