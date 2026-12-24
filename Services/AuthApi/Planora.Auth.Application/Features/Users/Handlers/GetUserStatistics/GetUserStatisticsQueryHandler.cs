using Planora.Auth.Application.Features.Users.Queries.GetUserStatistics;

namespace Planora.Auth.Application.Features.Users.Handlers.GetUserStatistics
{
    public sealed class GetUserStatisticsQueryHandler : IRequestHandler<GetUserStatisticsQuery, Result<UserStatisticsDto>>
    {
        private readonly IUserRepository _userRepository;
        private readonly ILogger<GetUserStatisticsQueryHandler> _logger;
        private readonly TimeProvider _timeProvider;

        public GetUserStatisticsQueryHandler(
            IUserRepository userRepository,
            ILogger<GetUserStatisticsQueryHandler> logger,
            TimeProvider? timeProvider = null)
        {
            _userRepository = userRepository;
            _logger = logger;
            _timeProvider = timeProvider ?? TimeProvider.System;
        }

        public async Task<Result<UserStatisticsDto>> Handle(
            GetUserStatisticsQuery query,
            CancellationToken cancellationToken)
        {
            try
            {
                var now = _timeProvider.GetUtcNow().UtcDateTime;
                var today = now.Date;
                var daysSinceMonday = ((int)today.DayOfWeek + 6) % 7;

                var snapshot = await _userRepository.GetStatisticsAsync(
                    today,
                    today.AddDays(-daysSinceMonday),
                    today.AddDays(1 - today.Day),
                    cancellationToken);

                var stats = new UserStatisticsDto
                {
                    TotalUsers = snapshot.TotalUsers,
                    ActiveUsers = snapshot.ActiveUsers,
                    InactiveUsers = snapshot.InactiveUsers,
                    LockedUsers = snapshot.LockedUsers,
                    UsersWithTwoFactor = snapshot.UsersWithTwoFactor,
                    NewUsersToday = snapshot.NewUsersToday,
                    NewUsersThisWeek = snapshot.NewUsersThisWeek,
                    NewUsersThisMonth = snapshot.NewUsersThisMonth,
                    LastUpdated = now
                };

                return Result.Success(stats);
            }
            catch (Exception ex) when (ex is not OperationCanceledException || !cancellationToken.IsCancellationRequested)
            {
                _logger.LogError(ex, "Error retrieving user statistics");
                return Result.Failure<UserStatisticsDto>(
                    Error.InternalServer("GET_STATS_ERROR", "An error occurred while retrieving statistics"));
            }
        }
    }
}
