using Microsoft.EntityFrameworkCore;
using Moq;
using Planora.BuildingBlocks.Application.Context;
using Planora.Collaboration.Application.DTOs;
using Planora.Collaboration.Application.Features.Comments.Queries.GetComments;
using Planora.Collaboration.Application.Services;
using Planora.Collaboration.Domain.Entities;
using Planora.Collaboration.Infrastructure.Persistence;
using Planora.Collaboration.Infrastructure.Persistence.Repositories;

namespace Planora.UnitTests.Services.CollaborationApi.Queries;

public sealed class CommentPaginationTests
{
    [Theory]
    [InlineData("Pinned note", 1, 5)]
    [InlineData("Pinned note", 2, 5)]
    [InlineData("Pinned note", 3, 5)]
    [InlineData(" ", 2, 5)]
    [InlineData("Pinned note", 50, 50)]
    [InlineData("Pinned note", 1, 0)]
    [InlineData("", 1, 0)]
    public async Task PagesMatchSlicesOfTheWholeTimeline(string description, int size, int storedCount)
    {
        var task = Guid.NewGuid();
        var owner = Guid.NewGuid();
        await using var db = new CollaborationDbContext(new DbContextOptionsBuilder<CollaborationDbContext>()
            .UseInMemoryDatabase(Guid.NewGuid().ToString()).Options);
        var rows = Enumerable.Range(1, storedCount).Select(i => Comment.CreateSystem(task, $"Activity {i}"))
            .OrderByDescending(c => c.Id).ToArray();
        // Insert timestamp ties in reverse ID order so a missing tie-breaker crosses page boundaries.
        for (var i = 0; i < rows.Length; i++)
        {
            db.Comments.Add(rows[i]).Property(c => c.CreatedAt).CurrentValue =
                i == 0 ? DateTime.UnixEpoch : DateTime.UnixEpoch.AddDays(1);
        }
        var deleted = Comment.CreateSystem(task, "Deleted activity");
        deleted.MarkAsDeleted(owner);
        db.Comments.Add(deleted);
        db.Comments.Add(Comment.CreateSystem(Guid.NewGuid(), "Other branch"));
        db.Comments.Add(Comment.CreateSystem(task, "Legacy note")).Property(c => c.IsGenesisComment).CurrentValue = true;
        await db.SaveChangesAsync();

        var access = new Mock<ITaskAccessService>();
        access.Setup(x => x.CheckCommentAccessAsync(task, owner, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new TaskAccessResult(true, true, owner, [owner], description, DateTime.UtcNow));
        var users = new Mock<IUserService>();
        users.Setup(x => x.GetUserProfilesAsync(It.IsAny<IEnumerable<Guid>>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(new Dictionary<Guid, UserProfile>());
        var handler = new GetCommentsQueryHandler(new CommentRepository(db),
            Mock.Of<ICurrentUserContext>(x => x.UserId == owner), access.Object, users.Object);
        var ids = rows.OrderBy(c => c.CreatedAt).ThenBy(c => c.Id).Select(c => c.Id).ToList();
        if (!string.IsNullOrWhiteSpace(description)) ids.Insert(0, task);
        var pages = (ids.Count + size - 1) / size;
        foreach (var page in Enumerable.Range(1, pages + 1).Append(int.MaxValue))
        {
            var result = await handler.Handle(new GetCommentsQuery(task, page, size), CancellationToken.None);
            Assert.True(result.IsSuccess);
            var value = result.Value!;
            var expected = page <= pages ? ids.Skip((page - 1) * size).Take(size) : Enumerable.Empty<Guid>();
            Assert.Equal(expected, value.Items.Select(item => item.Id));
            Assert.Equal(page, value.PageNumber);
            Assert.Equal(size, value.PageSize);
            Assert.Equal(ids.Count, value.TotalCount);
            Assert.Equal(pages, value.TotalPages);
            Assert.Equal(page < pages, value.HasNextPage);
        }
    }
}
