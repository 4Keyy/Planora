using System.Linq.Expressions;
using Planora.Todo.Application.DTOs;
using Planora.Todo.Application.Services;
using Planora.Todo.Domain.Entities;

namespace Planora.Todo.Application.Common;

/// <summary>The same access rule for runtime guards and SQL: live friendship AND a stored share,
/// with the dynamic All friends fallback restricted to public rows not yet backfilled.</summary>
public static class TodoAccessPolicy
{
    internal static bool HasDynamicAudience(TodoItem todo) =>
        todo.IsPublic && todo.AllFriendsSnapshotAt == null;

    public static bool HasFriendVisibility(TodoItem todo, Guid viewerId) =>
        HasDynamicAudience(todo) || todo.SharedWith.Any(share => share.SharedWithUserId == viewerId);

    public static async Task<bool> CanAccessAsync(TodoItem todo, Guid viewerId,
        IFriendshipService friendshipService, CancellationToken cancellationToken)
    {
        if (todo.UserId == viewerId) return true;
        var share = todo.SharedWith.FirstOrDefault(entry => entry.SharedWithUserId == viewerId);
        if (share is null && !HasDynamicAudience(todo)) return false;
        return share?.FriendshipEpoch is Guid epoch
            ? await friendshipService.AreFriendsInEpochAsync(viewerId, todo.UserId, epoch, cancellationToken)
            : await friendshipService.AreFriendsAsync(viewerId, todo.UserId, cancellationToken);
    }

    public static Expression<Func<TodoItem, bool>> VisibleTo(Guid viewerId, IReadOnlyCollection<Guid> currentFriendIds) =>
        todo => todo.UserId == viewerId || (currentFriendIds.Contains(todo.UserId) &&
            (todo.SharedWith.Any(share => share.SharedWithUserId == viewerId && share.FriendshipEpoch == null) ||
             (todo.IsPublic && todo.AllFriendsSnapshotAt == null)));

    public static Expression<Func<TodoItem, bool>> VisibleToFriends(Guid viewerId, IReadOnlyList<FriendshipInfo> friends)
    {
        var legacyOwners = friends.Where(friend => friend.AccessEpoch == null).Select(friend => friend.FriendId).ToArray();
        // Keep the owner and epoch paired. Independent IN clauses could authorize a
        // share with another user's epoch. Npgsql translates the array to a single ANY.
        var grants = friends.Where(friend => friend.AccessEpoch.HasValue)
            .Select(friend => $"{friend.FriendId}:{friend.AccessEpoch}").ToArray();
        if (grants.Length == 0) return VisibleTo(viewerId, legacyOwners);
        return todo => todo.UserId == viewerId ||
            (legacyOwners.Contains(todo.UserId) && todo.IsPublic && todo.AllFriendsSnapshotAt == null) ||
            todo.SharedWith.Any(share => share.SharedWithUserId == viewerId &&
                ((share.FriendshipEpoch == null && legacyOwners.Contains(todo.UserId)) ||
                (share.FriendshipEpoch.HasValue && grants.Contains(todo.UserId.ToString() + ":" + share.FriendshipEpoch.Value.ToString()))));
    }

    // Inline parameters instead of Expression.Invoke, so EF translates the composed predicate.
    public static Expression<Func<TodoItem, bool>> And(Expression<Func<TodoItem, bool>> left,
        Expression<Func<TodoItem, bool>> right)
    {
        var body = new ParameterReplacement(right.Parameters[0], left.Parameters[0]).Visit(right.Body)!;
        return Expression.Lambda<Func<TodoItem, bool>>(Expression.AndAlso(left.Body, body), left.Parameters);
    }

    public static TodoItemDto RedactAudience(TodoItem todo, Guid viewerId, TodoItemDto dto) =>
        todo.IsPublic && todo.UserId != viewerId ? dto with { SharedWithUserIds = Array.Empty<Guid>() } : dto;

    private sealed class ParameterReplacement(ParameterExpression from, ParameterExpression to) : ExpressionVisitor
    {
        protected override Expression VisitParameter(ParameterExpression node) => node == from ? to : base.VisitParameter(node);
    }
}
