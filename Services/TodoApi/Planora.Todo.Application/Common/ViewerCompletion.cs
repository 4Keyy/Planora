using Planora.BuildingBlocks.Application.Context;
using Planora.BuildingBlocks.Application.Messaging.Events;
using Planora.BuildingBlocks.Application.Outbox;
using Planora.Todo.Application.Interfaces;
using Planora.Todo.Application.Services;
using Planora.Todo.Domain.Repositories;

namespace Planora.Todo.Application.Common;

/// <summary>Personal progress is shared by the status and preference routes. The caller saves once.</summary>
internal static class ViewerCompletion
{
    // Resolve current friendship before the database lock. The write scope rechecks
    // the stored audience before using this result, including after any wait.
    internal static Task<IReadOnlyList<Guid>> AudienceAsync(TodoItem todo, bool completing,
        IFriendshipService friendships, ILogger logger, CancellationToken token) =>
        completing && !todo.IsSubtask
            ? RealtimeAudience.ResolveContentAsync(todo, friendships, token, logger)
            : Task.FromResult<IReadOnlyList<Guid>>([]);

    internal static async Task ApplyAsync(
        TodoItem todo, UserTodoViewPreference preference, bool completed,
        ICurrentUserContext user, ITodoRepository todos, IUserTodoViewPreferenceRepository preferences,
        IReadOnlyList<Guid> audience, IOutboxRepository outbox, CancellationToken token)
    {
        var actor = user.UserId;
        if (completed && todo.Workers.Any(w => w.UserId == actor))
            todo.RemoveWorker(actor);

        if (preference.CompletedByViewer == completed) return;
        preference.CompletedByViewer = completed;
        preference.CompletedByViewerAt = completed ? DateTime.UtcNow : null;
        if (!completed || todo.IsSubtask) return;

        var name = user.Name ?? user.Email ?? actor.ToString();
        await outbox.StageIntegrationEventAsync(
            new TaskActivityIntegrationEvent(todo.Id, actor, name, TaskActivityType.Completed), token);
        await outbox.StageIntegrationEventAsync(
            new RealtimeSyncIntegrationEvent(RealtimeSyncAction.BranchActivity, todo.Id, actor,
                branchTaskId: todo.Id), token);

        var participants = audience.Where(id => id != Guid.Empty && id != todo.UserId).ToHashSet();
        string? milestone = null;
        if (!todo.IsCompleted && participants.Contains(actor))
        {
            // The new completion is not flushed yet. Only crossing the threshold produces a milestone.
            var prior = await preferences.GetCompletedViewerIdsForTodoAsync(todo.Id, token);
            if (!prior.Contains(actor) && participants.All(id => id == actor || prior.Contains(id)))
            {
                milestone = await todos.AreAllSubtasksCompletedAsync(todo.Id, token)
                    ? NotificationType.TaskReview : NotificationType.TaskParticipantsDone;
            }
        }

        var title = NotificationFanout.TitlePreview(todo.Title);
        await NotificationFanout.StageAsync(
            outbox, milestone is null ? audience : participants, actor, todo.Id,
            NotificationType.TaskCompleted, "Task completed", $"{name} completed “{title}”", token);
        if (milestone is null) return;

        var (heading, message) = milestone == NotificationType.TaskReview
            ? ("Ready for review", $"Everyone finished “{title}” — it's ready for your review")
            : ("All collaborators done", $"All collaborators completed “{title}” — some subtasks remain");
        await NotificationFanout.StageAsync(outbox, [todo.UserId], actor, todo.Id, milestone, heading, message, token);
    }
}
