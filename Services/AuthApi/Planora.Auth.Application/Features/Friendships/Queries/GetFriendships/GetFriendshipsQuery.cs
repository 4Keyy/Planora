namespace Planora.Auth.Application.Features.Friendships.Queries.GetFriendships;

public sealed record FriendshipInfoDto(Guid FriendId, DateTime? AcceptedAt, Guid? AccessEpoch = null);

public sealed record GetFriendshipsQuery(Guid UserId) : IQuery<Result<IReadOnlyList<FriendshipInfoDto>>>;
