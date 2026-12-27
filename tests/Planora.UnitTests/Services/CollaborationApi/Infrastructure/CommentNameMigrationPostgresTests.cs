using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;
using Microsoft.Extensions.Logging.Abstractions;
using Npgsql;
using Planora.Collaboration.Domain.Entities;
using Planora.Collaboration.Domain.Enums;
using Planora.Collaboration.Infrastructure.Persistence;
using Planora.UnitTests.BuildingBlocks.Retention.Postgres;
using Planora.UnitTests.Services.Infrastructure;

namespace Planora.UnitTests.Services.CollaborationApi.Infrastructure;

public sealed class CommentNameMigrationPostgresTests
{
    [PostgresFact]
    public async Task SystemActorMigration_RoundTripsLegacyRows_AndRejectsLossOfLinkedActivity()
    {
        const string previous = "20261226094932_ExpandCommentNameSnapshots";
        await using var database = await TemporaryDatabase.CreateAsync();
        await using var db = new CollaborationDbContext(database.Options<CollaborationDbContext>());
        var migrator = db.GetService<IMigrator>();
        await migrator.MigrateAsync(previous);
        var task = Guid.NewGuid();
        var legacy = Guid.NewGuid();
        await db.Database.ExecuteSqlInterpolatedAsync($"""
            INSERT INTO collaboration.comments
                ("Id", "TaskId", "AuthorId", "AuthorName", "Content", "CreatedAt", "IsSystemComment")
            VALUES ({legacy}, {task}, {Guid.Empty}, '', 'Alex left the task', now(), true)
            """);
        await CollaborationDatabaseStartup.EnsureReadyAsync(db, NullLogger.Instance);
        await migrator.MigrateAsync(previous);
        await CollaborationDatabaseStartup.EnsureReadyAsync(db, NullLogger.Instance);
        var original = await db.Comments.AsNoTracking().SingleAsync();
        Assert.Equal(legacy, original.Id);
        Assert.Equal("Alex left the task", original.Content);
        Assert.Null(original.SystemActorId);
        Assert.Null(original.SystemActorNameLength);

        var actor = Guid.NewGuid();
        var linked = Comment.CreateSystemActivity(task, actor, "Alex", "left the task", Guid.NewGuid());
        db.Comments.Add(linked);
        await db.SaveChangesAsync();
        var error = await Assert.ThrowsAsync<PostgresException>(() => migrator.MigrateAsync(previous));
        Assert.Equal(PostgresErrorCodes.CheckViolation, error.SqlState);
        await CollaborationDatabaseStartup.EnsureReadyAsync(db, NullLogger.Instance);
        Assert.Equal(actor, (await db.Comments.AsNoTracking().SingleAsync(row => row.Id == linked.Id)).SystemActorId);
    }

    [VersionedPostgresTheory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task BranchMarkersSurviveUpgradeAndRollbackCannotTruncateEitherName(bool longQuote)
    {
        const string previous = "20261119213424_AddBranchDeletionMarkers";
        const string expanded = "20261226094932_ExpandCommentNameSnapshots";
        await using var database = await TemporaryDatabase.CreateAsync();
        await using var db = new CollaborationDbContext(database.Options<CollaborationDbContext>());
        var migrator = db.GetService<IMigrator>();
        await migrator.MigrateAsync(previous);

        var deleted = Guid.NewGuid();
        await db.Database.ExecuteSqlInterpolatedAsync($"""
            INSERT INTO collaboration.branch_deletions ("TaskId", "SubtaskId") VALUES ({deleted}, {Guid.Empty})
            """);
        var target = Comment.Create(Guid.NewGuid(), Guid.NewGuid(), new string('a', 200), "Before upgrade");
        // Seed the historical schema before the system actor columns exist.
        await db.Database.ExecuteSqlInterpolatedAsync($"""
            INSERT INTO collaboration.comments ("Id", "TaskId", "AuthorId", "AuthorName", "Content", "CreatedAt")
            VALUES ({target.Id}, {target.TaskId}, {target.AuthorId}, {target.AuthorName}, {target.Content}, now())
            """);

        await CollaborationDatabaseStartup.EnsureReadyAsync(db, NullLogger.Instance);
        var applied = (await db.Database.GetAppliedMigrationsAsync()).ToArray();
        var markerIndex = Array.IndexOf(applied, previous);
        Assert.True(markerIndex >= 0);
        Assert.Equal(markerIndex + 1, Array.IndexOf(applied, expanded));
        var name = new string('x', 100) + " " + new string('y', 100);
        var reply = Comment.CreateReply(target.TaskId, Guid.NewGuid(), longQuote ? "Writer" : name,
            "After upgrade", ReplyTargetType.Comment, target.Id, target.AuthorId,
            longQuote ? name : target.AuthorName, target.Content);
        db.Comments.Add(reply);
        await db.SaveChangesAsync();

        // EF commits each successful Down separately. Exercise the name guard from
        // its exact schema, then verify guarded startup restores the complete chain.
        await migrator.MigrateAsync(expanded);
        var beforeShrink = (await db.Database.GetAppliedMigrationsAsync()).ToArray();
        Assert.Equal(applied.Take(markerIndex + 2), beforeShrink);
        var error = await Assert.ThrowsAsync<PostgresException>(() => migrator.MigrateAsync(previous));
        Assert.Equal(PostgresErrorCodes.StringDataRightTruncation, error.SqlState);
        Assert.Equal(beforeShrink, await db.Database.GetAppliedMigrationsAsync());
        await CollaborationDatabaseStartup.EnsureReadyAsync(db, NullLogger.Instance);
        Assert.Equal(applied, await db.Database.GetAppliedMigrationsAsync());
        Assert.True(await db.Database.SqlQuery<bool>($"""
            SELECT EXISTS (SELECT 1 FROM collaboration.branch_deletions
                WHERE "TaskId" = {deleted} AND "SubtaskId" = {Guid.Empty}) AS "Value"
            """).SingleAsync());
        var saved = await db.Comments.AsNoTracking().ToDictionaryAsync(row => row.Id);
        Assert.Equal(target.AuthorName, saved[target.Id].AuthorName);
        Assert.Equal(reply.AuthorName, saved[reply.Id].AuthorName);
        Assert.Equal(reply.ReplyToAuthorName, saved[reply.Id].ReplyToAuthorName);
    }
}
