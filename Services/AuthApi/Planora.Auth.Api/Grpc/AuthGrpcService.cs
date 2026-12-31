using Grpc.Core;
using Planora.Auth.Application.Features.Authentication.Commands.Logout;
using Planora.Auth.Application.Features.Authentication.Queries.ValidateToken;
using Planora.Auth.Application.Features.Friendships.Queries.AreFriends;
using Planora.Auth.Application.Features.Friendships.Queries.GetFriendIds;
using Planora.Auth.Application.Features.Users.Queries.GetUser;
using Planora.Auth.Application.Features.Users.Queries.GetUserAvatarsByIds;
using Planora.Auth.Application.Features.Users.Queries.GetUserProfilesByIds;
using Planora.Auth.Domain.Enums;
using Planora.GrpcContracts;
using MediatR;
using Google.Protobuf.WellKnownTypes;
using Planora.Auth.Application.Features.Friendships.Queries.GetFriendships;

namespace Planora.Auth.Api.Grpc
{
    public class AuthGrpcService : AuthService.AuthServiceBase
    {
        private readonly IMediator _mediator;
        private readonly ILogger<AuthGrpcService> _logger;

        public AuthGrpcService(IMediator mediator, ILogger<AuthGrpcService> logger)
        {
            _mediator = mediator;
            _logger = logger;
        }

        public override async Task<ValidateTokenResponse> ValidateToken(ValidateTokenRequest request, ServerCallContext context)
        {
            var query = new ValidateTokenQuery { Token = request.Token };
            var result = await _mediator.Send(query, context.CancellationToken);

            if (result.IsFailure || result.Value is null || !result.Value.IsValid)
            {
                return new ValidateTokenResponse
                {
                    IsValid = false,
                    ErrorMessage = result.Error?.Message
                        ?? result.Value?.Message
                        ?? "Validation failed"
                };
            }

            var validation = result.Value;
            var response = new ValidateTokenResponse
            {
                IsValid = true,
                UserId = validation.UserId?.ToString() ?? string.Empty,
                Email = validation.Email ?? string.Empty
            };
            response.Roles.AddRange(validation.Roles ?? Enumerable.Empty<string>());

            return response;
        }

        public override async Task<GetUserInfoResponse> GetUserInfo(GetUserInfoRequest request, ServerCallContext context)
        {
            if (!Guid.TryParse(request.UserId, out var userInfoId))
                throw new RpcException(new global::Grpc.Core.Status(global::Grpc.Core.StatusCode.InvalidArgument, "Invalid user ID format"));

            var query = new GetUserQuery(userInfoId);
            var result = await _mediator.Send(query, context.CancellationToken);

            if (result.IsFailure)
            {
                throw new RpcException(result.Error?.Code == "USER_NOT_FOUND"
                    ? new global::Grpc.Core.Status(global::Grpc.Core.StatusCode.NotFound, "User not found")
                    : new global::Grpc.Core.Status(global::Grpc.Core.StatusCode.Internal, "Failed to get user"));
            }

            var response = new GetUserInfoResponse
            {
                UserId = result.Value.Id.ToString(),
                Email = result.Value.Email,
                FirstName = result.Value.FirstName,
                LastName = result.Value.LastName,
                IsActive = result.Value.Status == nameof(UserStatus.Active),
                ProfilePictureUrl = result.Value.ProfilePictureUrl ?? string.Empty,
            };

            return response;
        }

        public override async Task<GetUserAvatarsBatchResponse> GetUserAvatarsBatch(
            GetUserAvatarsBatchRequest request, ServerCallContext context)
        {
            var userIds = request.UserIds
                .Select(id => Guid.TryParse(id, out var parsed) ? parsed : Guid.Empty)
                .Where(id => id != Guid.Empty)
                .ToList();

            if (userIds.Count == 0)
                return new GetUserAvatarsBatchResponse();

            var query = new GetUserAvatarsByIdsQuery(userIds);
            var result = await _mediator.Send(query, context.CancellationToken);

            var response = new GetUserAvatarsBatchResponse();
            if (result.IsSuccess)
            {
                foreach (var kvp in result.Value)
                {
                    response.AvatarUrls[kvp.Key.ToString()] = kvp.Value;
                }
            }

            return response;
        }

        public override async Task<GetUserProfilesBatchResponse> GetUserProfilesBatch(
            GetUserProfilesBatchRequest request, ServerCallContext context)
        {
            var userIds = request.UserIds
                .Select(id => Guid.TryParse(id, out var parsed) ? parsed : Guid.Empty)
                .Where(id => id != Guid.Empty)
                .ToList();

            var response = new GetUserProfilesBatchResponse();
            if (userIds.Count == 0)
                return response;

            var result = await _mediator.Send(new GetUserProfilesByIdsQuery(userIds), context.CancellationToken);
            if (result.IsSuccess)
            {
                foreach (var kvp in result.Value)
                {
                    response.Profiles[kvp.Key.ToString()] = new UserProfileSummary
                    {
                        DisplayName = kvp.Value.DisplayName ?? string.Empty,
                        AvatarUrl = kvp.Value.AvatarUrl ?? string.Empty,
                    };
                }
            }

            return response;
        }

        public override async Task<RevokeTokenResponse> RevokeToken(RevokeTokenRequest request, ServerCallContext context)
        {
            var command = new LogoutCommand { RefreshToken = request.Token };
            var result = await _mediator.Send(command, context.CancellationToken);

            return new RevokeTokenResponse
            {
                Success = result.IsSuccess,
                Message = result.IsSuccess ? "Token revoked" : result.Error?.Message ?? "Failed to revoke token"
            };
        }

        public override async Task<GetFriendIdsResponse> GetFriendIds(GetFriendIdsRequest request, ServerCallContext context)
        {
            if (!Guid.TryParse(request.UserId, out var friendIdsUserId))
                throw new RpcException(new global::Grpc.Core.Status(global::Grpc.Core.StatusCode.InvalidArgument, "Invalid user ID format"));

            var query = new GetFriendIdsQuery(friendIdsUserId);
            var result = await _mediator.Send(query, context.CancellationToken);

            if (result.IsFailure)
            {
                throw new RpcException(new global::Grpc.Core.Status(global::Grpc.Core.StatusCode.Internal, result.Error?.Message ?? "Failed to get friends"));
            }

            var response = new GetFriendIdsResponse();
            response.FriendIds.AddRange(result.Value.Select(id => id.ToString()));

            return response;
        }

        public override async Task<GetFriendshipsResponse> GetFriendships(
            GetFriendshipsRequest request, ServerCallContext context)
        {
            if (!Guid.TryParse(request.UserId, out var userId) || userId == Guid.Empty)
                throw new RpcException(new global::Grpc.Core.Status(global::Grpc.Core.StatusCode.InvalidArgument, "Invalid user ID format"));

            var result = await _mediator.Send(new GetFriendshipsQuery(userId), context.CancellationToken);
            if (result.IsFailure)
                throw new RpcException(new global::Grpc.Core.Status(global::Grpc.Core.StatusCode.Internal,
                    result.Error?.Message ?? "Failed to get friendships"));

            var response = new GetFriendshipsResponse { SupportsAccessEpochs = true };
            foreach (var friendship in result.Value)
            {
                var entry = new FriendshipSummary { FriendId = friendship.FriendId.ToString() };
                if (friendship.AccessEpoch is Guid epoch)
                    entry.AccessEpoch = epoch.ToString();
                if (friendship.AcceptedAt is DateTime acceptedAt)
                {
                    if (acceptedAt.Kind != DateTimeKind.Utc)
                        throw new RpcException(new global::Grpc.Core.Status(global::Grpc.Core.StatusCode.Internal,
                            "Invalid friendship acceptance timestamp"));
                    entry.AcceptedAt = Timestamp.FromDateTime(acceptedAt);
                }
                response.Friendships.Add(entry);
            }
            return response;
        }

        public override async Task<AreFriendsResponse> AreFriends(AreFriendsRequest request, ServerCallContext context)
        {
            if (!Guid.TryParse(request.UserId1, out var areFriendsId1) ||
                !Guid.TryParse(request.UserId2, out var areFriendsId2))
                throw new RpcException(new global::Grpc.Core.Status(global::Grpc.Core.StatusCode.InvalidArgument, "Invalid user ID format"));

            Guid? expected = null;
            if (request.CheckAccessEpoch && request.ExpectedAccessEpoch.Length != 0)
            {
                if (!Guid.TryParse(request.ExpectedAccessEpoch, out var epoch) || epoch == Guid.Empty)
                    throw new RpcException(new global::Grpc.Core.Status(global::Grpc.Core.StatusCode.InvalidArgument, "Invalid access epoch"));
                expected = epoch;
            }
            var query = new AreFriendsQuery(areFriendsId1, areFriendsId2, request.CheckAccessEpoch, expected);
            var result = await _mediator.Send(query, context.CancellationToken);

            if (result.IsFailure)
            {
                throw new RpcException(new global::Grpc.Core.Status(global::Grpc.Core.StatusCode.Internal, result.Error?.Message ?? "Failed to check friendship"));
            }

            return new AreFriendsResponse
            {
                AreFriends = result.Value,
                AccessEpochChecked = request.CheckAccessEpoch
            };
        }
    }
}
