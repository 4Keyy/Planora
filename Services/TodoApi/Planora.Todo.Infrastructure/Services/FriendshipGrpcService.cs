using Grpc.Core;
using Planora.Todo.Application.Exceptions;
using Planora.Todo.Application.Services;
using Microsoft.Extensions.Logging;

namespace Planora.Todo.Infrastructure.Services
{
    public sealed class FriendshipGrpcService : IFriendshipService
    {
        private readonly AuthService.AuthServiceClient _client;
        private readonly ILogger<FriendshipGrpcService> _logger;

        public FriendshipGrpcService(
            AuthService.AuthServiceClient client,
            ILogger<FriendshipGrpcService> logger)
        {
            _client = client ?? throw new ArgumentNullException(nameof(client));
            _logger = logger ?? throw new ArgumentNullException(nameof(logger));
        }

        public async Task<IReadOnlyList<Guid>> GetFriendIdsAsync(
            Guid userId,
            CancellationToken cancellationToken = default)
        {
            try
            {
                _logger.LogInformation("Getting friend IDs for user {UserId} via Auth gRPC", userId);

                var response = await _client.GetFriendIdsAsync(
                    new GetFriendIdsRequest { UserId = userId.ToString() },
                    cancellationToken: cancellationToken);

                var friendIds = response.FriendIds
                    .Select(id => Guid.TryParse(id, out var parsed) ? parsed : Guid.Empty)
                    .Where(id => id != Guid.Empty)
                    .Distinct()
                    .ToList();

                _logger.LogInformation(
                    "Auth gRPC returned {Count} friends for user {UserId}",
                    friendIds.Count,
                    userId);

                return friendIds;
            }
            catch (RpcException ex) when (IsUnavailable(ex.StatusCode))
            {
                _logger.LogWarning(
                    ex,
                    "Auth gRPC unavailable while getting friend IDs for user {UserId}: Status={Status}",
                    userId,
                    ex.StatusCode);
                throw new ExternalServiceUnavailableException("AuthApi", "GetFriendIds", ex);
            }
            catch (OperationCanceledException)
            {
                throw;
            }
            catch (Exception ex)
            {
                _logger.LogWarning(
                    ex,
                    "Auth gRPC failed while getting friend IDs for user {UserId}",
                    userId);
                throw new ExternalServiceUnavailableException("AuthApi", "GetFriendIds", ex);
            }
        }

        public async Task<IReadOnlyList<FriendshipInfo>> GetFriendshipsAsync(
            Guid userId, CancellationToken cancellationToken = default)
        {
            try
            {
                var response = await _client.GetFriendshipsAsync(
                    new GetFriendshipsRequest { UserId = userId.ToString() },
                    deadline: DateTime.UtcNow.AddSeconds(10),
                    cancellationToken: cancellationToken);
                if (!response.SupportsAccessEpochs)
                    throw new InvalidDataException("Auth does not support friendship access epochs");
                var friends = new List<FriendshipInfo>(response.Friendships.Count);
                var ids = new HashSet<Guid>();
                foreach (var entry in response.Friendships)
                {
                    if (!Guid.TryParse(entry.FriendId, out var friendId) ||
                        friendId == Guid.Empty || friendId == userId || !ids.Add(friendId))
                        throw new InvalidDataException("Auth returned an invalid or duplicate friendship ID");

                    // DateTime cannot represent sub-tick precision. Reject it rather than
                    // rounding an acceptance after CreatedAt into a historical audience.
                    if (entry.AcceptedAt is not null && entry.AcceptedAt.Nanos % 100 != 0)
                        throw new InvalidDataException("Auth returned an unrepresentable friendship timestamp");
                    Guid? epoch = null;
                    if (entry.AccessEpoch.Length > 0)
                    {
                        if (!Guid.TryParse(entry.AccessEpoch, out var value) || value == Guid.Empty)
                            throw new InvalidDataException("Auth returned an invalid friendship access epoch");
                        epoch = value;
                    }
                    friends.Add(new FriendshipInfo(friendId, entry.AcceptedAt?.ToDateTime(), epoch));
                }
                return friends;
            }
            catch (OperationCanceledException)
            {
                throw;
            }
            catch (RpcException error) when (cancellationToken.IsCancellationRequested)
            {
                throw new OperationCanceledException("Friendship snapshot request cancelled", error, cancellationToken);
            }
            catch (Exception error)
            {
                _logger.LogWarning(error, "Auth gRPC failed while resolving a fresh friendship snapshot for {UserId}", userId);
                throw new ExternalServiceUnavailableException("AuthApi", "GetFriendships", error);
            }
        }

        public Task<bool> AreFriendsAsync(Guid userId1, Guid userId2, CancellationToken cancellationToken = default)
            => CheckGrantAsync(userId1, userId2, null, cancellationToken);

        public Task<bool> AreFriendsInEpochAsync(Guid userId1, Guid userId2, Guid expectedEpoch, CancellationToken cancellationToken = default)
            => CheckGrantAsync(userId1, userId2, expectedEpoch, cancellationToken);

        private async Task<bool> CheckGrantAsync(
            Guid userId1,
            Guid userId2,
            Guid? expectedEpoch,
            CancellationToken cancellationToken)
        {
            try
            {
                var response = await _client.AreFriendsAsync(
                    new AreFriendsRequest
                    {
                        UserId1 = userId1.ToString(),
                        UserId2 = userId2.ToString(),
                        CheckAccessEpoch = true,
                        ExpectedAccessEpoch = expectedEpoch?.ToString() ?? string.Empty
                    },
                    deadline: DateTime.UtcNow.AddSeconds(10),
                    cancellationToken: cancellationToken);

                if (!response.AccessEpochChecked)
                    throw new InvalidDataException("Auth did not check the friendship access epoch");

                _logger.LogInformation(
                    "Auth gRPC friendship check for {UserId1} and {UserId2}: {AreFriends}",
                    userId1,
                    userId2,
                    response.AreFriends);

                return response.AreFriends;
            }
            catch (RpcException ex) when (IsUnavailable(ex.StatusCode))
            {
                _logger.LogWarning(
                    ex,
                    "Auth gRPC unavailable while checking friendship between {UserId1} and {UserId2}: Status={Status}",
                    userId1,
                    userId2,
                    ex.StatusCode);
                throw new ExternalServiceUnavailableException("AuthApi", "AreFriends", ex);
            }
            catch (OperationCanceledException)
            {
                throw;
            }
            catch (Exception ex)
            {
                _logger.LogWarning(
                    ex,
                    "Auth gRPC failed while checking friendship between {UserId1} and {UserId2}",
                    userId1,
                    userId2);
                throw new ExternalServiceUnavailableException("AuthApi", "AreFriends", ex);
            }
        }

        private static bool IsUnavailable(StatusCode statusCode) =>
            statusCode is StatusCode.Unavailable or StatusCode.DeadlineExceeded or StatusCode.Internal;
    }
}
