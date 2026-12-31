using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging.Abstractions;
using Moq;
using Planora.Todo.Application.Common;
using Planora.Todo.Application.Services;
using Planora.Todo.Domain.Entities;
using Planora.Todo.Infrastructure.Persistence;
using Planora.Todo.Infrastructure.Persistence.Repositories;
using Planora.UnitTests.BuildingBlocks.Retention.Postgres;

namespace Planora.UnitTests.Services.TodoApi.Infrastructure;

public sealed class FriendshipEpochTests
{
    [Fact]
    public async Task ReacceptingCannotRestorePriorTaskBranchOrCommentAudience()
    {
        var owner = Guid.NewGuid();
        var viewer = Guid.NewGuid();
        var first = Guid.NewGuid();
        var second = Guid.NewGuid();
        var task = TodoItem.Create(owner, "Old", sharedWithUserIds: [viewer]);
        task.BindFriendshipEpochs(new Dictionary<Guid, Guid?> { [viewer] = first });
        task.AddWorker(viewer);
        var child = TodoItem.CreateSubtask(task, owner, "Subtask", null);
        child.AddWorker(viewer);
        var legacy = TodoItem.Create(owner, "Legacy", isPublic: true);
        var access = new Mock<IFriendshipService>(MockBehavior.Strict);
        access.Setup(x => x.AreFriendsInEpochAsync(viewer, owner, It.IsAny<Guid>(), default))
            .ReturnsAsync((Guid _, Guid _, Guid epoch, CancellationToken _) => epoch == second);
        access.Setup(x => x.AreFriendsAsync(viewer, owner, default)).ReturnsAsync(false);
        access.Setup(x => x.GetFriendshipsAsync(owner, default))
            .ReturnsAsync([new FriendshipInfo(viewer, DateTime.UtcNow, second)]);
        var visible = TodoAccessPolicy.VisibleToFriends(viewer, [new(owner, DateTime.UtcNow, second)]).Compile();
        foreach (var item in new[] { task, child, legacy })
        {
            Assert.False(visible(item));
            Assert.False(await TodoAccessPolicy.CanAccessAsync(item, viewer, access.Object, default));
            Assert.Equal([owner], await RealtimeAudience.ResolveContentAsync(item, access.Object, default));
        }

        task.SetSharedWith([viewer], owner);
        Assert.False(visible(task));
        Assert.Equal(first, Assert.Single(task.Workers).FriendshipEpoch);
        task.BindFriendshipEpochs(new Dictionary<Guid, Guid?> { [viewer] = second });
        child.SyncInheritedFromParent(task, owner);
        foreach (var item in new[] { task, child })
        {
            Assert.Empty(item.Workers);
            Assert.True(visible(item));
            Assert.True(await TodoAccessPolicy.CanAccessAsync(item, viewer, access.Object, default));
            Assert.Contains(viewer, await RealtimeAudience.ResolveContentAsync(item, access.Object, default));
            item.AddWorker(viewer);
            Assert.False(item.RevokeSharedAccess(viewer, first));
            Assert.False(item.RevokeSharedAccess(viewer));
            Assert.Equal(second, Assert.Single(item.Workers).FriendshipEpoch);
            Assert.True(item.RevokeSharedAccess(viewer, second));
            Assert.False(item.RevokeSharedAccess(viewer, second));
            Assert.Empty(item.Workers);
            Assert.Empty(item.SharedWith);
        }
    }

    [PostgresFact]
    public async Task SqlAndCleanup_UseThePairAndEpochEvenDuringReorderedEventDelivery()
    {
        await using var database = await TemporaryDatabase.CreateAsync();
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(60));
        var token = timeout.Token;
        await using var db = new TodoDbContext(database.Options<TodoDbContext>());
        await TodoDatabaseStartup.EnsureReadyAsync(db, NullLogger.Instance, token);
        var viewer = Guid.NewGuid();
        var owner = Guid.NewGuid();
        var other = Guid.NewGuid();
        var legacy = Guid.NewGuid();
        var first = Guid.NewGuid();
        var second = Guid.NewGuid();
        TodoItem Shared(Guid user, Guid? epoch)
        {
            var item = TodoItem.Create(user, "Synthetic", sharedWithUserIds: [viewer]);
            item.BindFriendshipEpochs(new Dictionary<Guid, Guid?> { [viewer] = epoch });
            item.AddWorker(viewer);
            return item;
        }
        var old = Shared(owner, first);
        var current = Shared(owner, second);
        var currentChild = TodoItem.CreateSubtask(current, owner, "Synthetic", null);
        var oldNull = Shared(owner, null);
        var legacyShare = Shared(legacy, null);
        var legacyPublic = TodoItem.Create(legacy, "Legacy", isPublic: true);
        var wrongOwner = Shared(other, second);
        var own = TodoItem.Create(viewer, "Own");
        db.TodoItems.AddRange(old, current, currentChild, oldNull, legacyShare, legacyPublic, wrongOwner, own);
        await db.SaveChangesAsync(token);
        db.ChangeTracker.Clear();

        var visible = TodoAccessPolicy.VisibleToFriends(viewer, [
            new(owner, DateTime.UtcNow, second), new(other, DateTime.UtcNow, first), new(legacy, null)]);
        var ids = await db.TodoItems.Where(visible).Select(item => item.Id).ToArrayAsync(token);
        Assert.Equal(new[] { current.Id, currentChild.Id, legacyShare.Id, legacyPublic.Id, own.Id }.Order(), ids.Order());

        var repo = new TodoRepository(db);
        Assert.Equal(old.Id, Assert.Single(await repo.StageRevokeFriendshipAccessAsync(viewer, owner, first, token)).Id);
        await db.SaveChangesAsync(token);
        db.ChangeTracker.Clear();
        Assert.Empty(await repo.StageRevokeFriendshipAccessAsync(owner, viewer, first, token));
        Assert.Equal(oldNull.Id, Assert.Single(await repo.StageRevokeFriendshipAccessAsync(owner, viewer, null, token)).Id);
        await db.SaveChangesAsync(token);
        db.ChangeTracker.Clear();
        var live = await db.TodoItems.Include(t => t.Workers).Include(t => t.SharedWith)
            .SingleAsync(t => t.Id == current.Id, token);
        Assert.Equal(second, Assert.Single(live.Workers).FriendshipEpoch);
        Assert.Equal(second, Assert.Single(live.SharedWith).FriendshipEpoch);
    }
}
