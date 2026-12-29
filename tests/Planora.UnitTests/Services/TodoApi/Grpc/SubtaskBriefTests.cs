using System.Text.Json;
using Grpc.Core;
using MediatR;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging.Abstractions;
using Moq;
using Planora.BuildingBlocks.Application.Context;
using Planora.BuildingBlocks.Application.Messaging.Events;
using Planora.Collaboration.Application.Features.Comments.Commands.AddComment;
using Planora.Collaboration.Application.Services;
using Planora.Collaboration.Domain.Entities;
using Planora.Collaboration.Infrastructure.Grpc;
using Planora.Collaboration.Infrastructure.Persistence;
using Planora.Collaboration.Infrastructure.Persistence.Repositories;
using Planora.GrpcContracts;
using Planora.Todo.Api.Grpc;
using Planora.Todo.Application.Features.IntegrationEvents;
using Planora.Todo.Application.Services;
using Planora.Todo.Domain.Entities;
using Planora.Todo.Infrastructure.Persistence;
using Planora.Todo.Infrastructure.Persistence.Repositories;
using Planora.UnitTests.Shared;

namespace Planora.UnitTests.Services.TodoApi.Grpc;

public sealed class SubtaskBriefTests
{
    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    [Trait("TestType", "Regression")]
    public async Task Reply_UsesCreatorForQuoteAndErasure_AndOnlyNotifiesCurrentParticipants(bool creatorLostAccess)
    {
        var owner = Guid.NewGuid();
        var creator = Guid.NewGuid();
        var respondent = Guid.NewGuid();
        var parent = TodoItem.Create(owner, "Parent", sharedWithUserIds: [creator, respondent]);
        var child = TodoItem.CreateSubtask(parent, creator, "Draft", null);
        await using var db = NewContext();
        db.TodoItems.AddRange(parent, child);
        await db.SaveChangesAsync();
        db.ChangeTracker.Clear();
        var friendships = new Mock<IFriendshipService>(MockBehavior.Strict);
        friendships.Setup(s => s.AreFriendsAsync(respondent, owner, It.IsAny<CancellationToken>())).ReturnsAsync(true);
        var friends = new List<FriendshipInfo> { new(respondent, null) };
        if (!creatorLostAccess) friends.Add(new(creator, null));
        friendships.Setup(s => s.GetFriendshipsAsync(owner, It.IsAny<CancellationToken>())).ReturnsAsync(friends);
        var service = Service(db, friendships.Object);
        var client = Client(service);

        await using var branch = new CollaborationDbContext(new DbContextOptionsBuilder<CollaborationDbContext>()
            .UseInMemoryDatabase(Guid.NewGuid().ToString()).Options);
        var repository = new CommentRepository(branch);
        var timeline = new Mock<IBranchTimeline>();
        timeline.Setup(t => t.AppendAsync(It.IsAny<Comment>(), It.IsAny<CancellationToken>(),
                It.IsAny<Func<CancellationToken, Task>>()))
            .Returns(async (Comment reply, CancellationToken token, Func<CancellationToken, Task> stage) =>
            {
                await repository.AddAsync(reply, token);
                await stage(token);
                await branch.SaveChangesAsync(token);
                return TimelineAppendResult.Added;
            });
        var profiles = new Mock<IUserService>();
        profiles.Setup(s => s.GetUserProfilesAsync(It.IsAny<IEnumerable<Guid>>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(new Dictionary<Guid, UserProfile> { [creator] = new("Creator", null) });
        var handler = new AddCommentCommandHandler(repository, timeline.Object,
            Mock.Of<ICurrentUserContext>(u => u.UserId == respondent && u.Name == "Respondent"),
            client, new Planora.Collaboration.Infrastructure.Persistence.Repositories.OutboxRepository(branch), profiles.Object);

        var result = await handler.Handle(new AddCommentCommand(parent.Id, "Reply", "subtask", child.Id), CancellationToken.None);

        Assert.True(result.IsSuccess);
        Assert.Equal(creator, result.Value!.ReplyToAuthorId);
        Assert.Equal("Creator", result.Value.ReplyToAuthorName);
        Assert.Equal("Draft", result.Value.ReplyToPreview);
        Assert.Equal(owner, child.UserId);
        var notices = (await branch.OutboxMessages.AsNoTracking().ToListAsync())
            .Where(m => m.Type == typeof(NotificationEvent).AssemblyQualifiedName)
            .Select(m => JsonSerializer.Deserialize<NotificationEvent>(m.Content)!).ToArray();
        Assert.Equal(creatorLostAccess ? 1 : 2, notices.Length);
        Assert.Equal(NotificationType.CommentAdded, Assert.Single(notices, n => n.UserId == owner).Type);
        if (!creatorLostAccess)
            Assert.Equal(NotificationType.CommentReply, Assert.Single(notices, n => n.UserId == creator).Type);

        branch.ChangeTracker.Clear();
        Assert.Equal(0, await repository.EraseAccountCommentsAsync(owner));
        Assert.Equal(1, await repository.EraseAccountCommentsAsync(creator));
        Assert.Equal(0, await repository.EraseAccountCommentsAsync(creator));
        var stored = await branch.Comments.AsNoTracking().SingleAsync();
        Assert.Equal("Reply", stored.Content);
        Assert.Null(stored.ReplyToAuthorId);
        Assert.Null(stored.ReplyToAuthorName);
        Assert.Null(stored.ReplyToPreview);
        Assert.False(stored.IsDeleted);
    }

    [Fact]
    public async Task LegacyChild_UsesOwnerOnlyWhenCreatorIsNull_AndRejectsOtherBranchesAndDeletedChildren()
    {
        var parent = TodoItem.Create(Guid.NewGuid(), "Parent");
        var child = TodoItem.CreateSubtask(parent, Guid.NewGuid(), "Old", null);
        await using var db = NewContext();
        db.TodoItems.AddRange(parent, child);
        db.Entry(child).Property(c => c.CreatedByUserId).CurrentValue = null;
        await db.SaveChangesAsync();
        db.ChangeTracker.Clear();
        var service = Service(db, Mock.Of<IFriendshipService>());
        var brief = await Brief(service, parent.Id, child.Id);
        Assert.True(brief.Exists);
        Assert.Equal(parent.UserId.ToString(), brief.AuthorId);
        AssertUnavailable(await Brief(service, Guid.NewGuid(), child.Id));
        AssertUnavailable(await Brief(service, parent.Id, parent.Id));

        (await db.TodoItems.SingleAsync(c => c.Id == child.Id)).MarkAsDeleted(parent.UserId);
        await db.SaveChangesAsync();
        db.ChangeTracker.Clear();
        AssertUnavailable(await Brief(service, parent.Id, child.Id));
    }

    [Fact]
    public async Task DeletedCreator_IsNeverReplacedByOwner_AndOwnerDeletionRemovesTheChild()
    {
        var creator = Guid.NewGuid();
        var parent = TodoItem.Create(Guid.NewGuid(), "Parent", sharedWithUserIds: [creator]);
        var child = TodoItem.CreateSubtask(parent, creator, "Draft", null);
        await using var db = NewContext();
        db.TodoItems.AddRange(parent, child);
        await db.SaveChangesAsync();
        db.ChangeTracker.Clear();
        var service = Service(db, Mock.Of<IFriendshipService>());
        await using var unit = new TodoUnitOfWork(db);
        var cleanup = new UserDeletedEventConsumer(new TodoRepository(db), unit, NullLogger<UserDeletedEventConsumer>.Instance);
        var erased = new UserDeletedIntegrationEvent(creator, "creator@example.test");
        await cleanup.HandleAsync(erased, CancellationToken.None);
        await cleanup.HandleAsync(erased, CancellationToken.None);
        db.ChangeTracker.Clear();
        Assert.Empty(await db.TodoItemShares.ToListAsync());
        // The child's creator ID still identifies the account covered by Collaboration's erasure receipt.
        Assert.Equal(creator.ToString(), (await Brief(service, parent.Id, child.Id)).AuthorId);

        await cleanup.HandleAsync(new UserDeletedIntegrationEvent(parent.UserId, "owner@example.test"), CancellationToken.None);
        db.ChangeTracker.Clear();
        AssertUnavailable(await Brief(service, parent.Id, child.Id));
    }

    private static TodoDbContext NewContext() => new(new DbContextOptionsBuilder<TodoDbContext>()
        .UseInMemoryDatabase(Guid.NewGuid().ToString()).Options);

    private static TodoGrpcService Service(TodoDbContext db, IFriendshipService friends) =>
        new(Mock.Of<IMediator>(), new TodoRepository(db), friends, NullLogger<TodoGrpcService>.Instance);

    private static Task<GetSubtaskBriefResponse> Brief(TodoGrpcService service, Guid parent, Guid child) =>
        service.GetSubtaskBrief(new GetSubtaskBriefRequest { ParentTaskId = parent.ToString(), SubtaskId = child.ToString() },
            new FakeServerCallContext());

    private static void AssertUnavailable(GetSubtaskBriefResponse response)
    {
        Assert.False(response.Exists);
        Assert.Empty(response.AuthorId);
        Assert.Empty(response.Title);
    }

    // Route the generated client directly to the real Todo service without opening a socket.
    private static TaskAccessGrpcClient Client(TodoGrpcService service)
    {
        var client = new Mock<TodoService.TodoServiceClient>(MockBehavior.Strict);
        client.Setup(c => c.CheckTaskCommentAccessAsync(It.IsAny<CheckTaskCommentAccessRequest>(), null, null,
                It.IsAny<CancellationToken>()))
            .Returns((CheckTaskCommentAccessRequest request, Metadata? _, DateTime? _, CancellationToken token) =>
                Call(service.CheckTaskCommentAccess(request, new FakeServerCallContext(token))));
        client.Setup(c => c.GetSubtaskBriefAsync(It.IsAny<GetSubtaskBriefRequest>(), null, null, It.IsAny<CancellationToken>()))
            .Returns((GetSubtaskBriefRequest request, Metadata? _, DateTime? _, CancellationToken token) =>
                Call(service.GetSubtaskBrief(request, new FakeServerCallContext(token))));
        return new TaskAccessGrpcClient(client.Object, NullLogger<TaskAccessGrpcClient>.Instance);
    }

    private static AsyncUnaryCall<T> Call<T>(Task<T> result) =>
        new(result, Task.FromResult(new Metadata()), () => Status.DefaultSuccess, () => new Metadata(), () => { });
}
