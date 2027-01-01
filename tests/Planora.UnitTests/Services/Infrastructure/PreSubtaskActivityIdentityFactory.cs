using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Metadata;
using Microsoft.EntityFrameworkCore.Migrations;
using Planora.BuildingBlocks.Application.Outbox;
using Planora.BuildingBlocks.Infrastructure.Inbox;
using Planora.Collaboration.Domain.Entities;
using Planora.Collaboration.Infrastructure.Persistence;

namespace Planora.UnitTests.Services.Infrastructure;

internal static class PreSubtaskActivityIdentityFactory
{
    internal static CollaborationDbContext Create(DbContextOptions<CollaborationDbContext> options) =>
        new(new DbContextOptionsBuilder<CollaborationDbContext>(options)
            .ReplaceService<IModelCustomizer, PreSubtaskActivityIdentityModelCustomizer>()
            .Options);
}

public sealed class PreSubtaskActivityIdentityModelCustomizer(ModelCustomizerDependencies dependencies)
    : ModelCustomizer(dependencies)
{
    public override void Customize(ModelBuilder modelBuilder, DbContext context)
    {
        base.Customize(modelBuilder, context);
        ConfigurePreIdentitySchema(modelBuilder);
    }

    internal static void ConfigurePreIdentitySchema(ModelBuilder modelBuilder)
    {
        // Both historical EnsureCreated schemas predate every entity except these three.
        var historicalEntities = new[] { typeof(Comment), typeof(OutboxMessage), typeof(InboxMessage) };
        var laterEntities = modelBuilder.Model.GetEntityTypes()
            .Select(entity => entity.ClrType).Except(historicalEntities).ToArray();
        foreach (var type in laterEntities)
            modelBuilder.Ignore(type);

        var comment = modelBuilder.Entity<Comment>();
        // These historical databases were created before the two snapshot columns widened.
        comment.Property(value => value.AuthorName).HasMaxLength(200);
        comment.Property(value => value.ReplyToAuthorName).HasMaxLength(200);
        var sourceIndex = comment.Metadata.GetIndexes().SingleOrDefault(index =>
            index.Properties.Select(property => property.Name)
                .SequenceEqual(new[] { nameof(Comment.TaskId), nameof(Comment.SourceSubtaskId) }));
        if (sourceIndex is not null)
            comment.Metadata.RemoveIndex(sourceIndex);
        comment.Ignore(value => value.SourceSubtaskId);
        comment.Ignore(value => value.SystemActorId);
        comment.Ignore(value => value.SystemActorNameLength);
        comment.Ignore(value => value.Format);
        comment.Ignore(value => value.Revision);
        comment.Ignore(value => value.DotRequestId);
    }
}

public sealed class PreSubtaskActivityIdentityFactoryTests
{
    [Fact]
    public void Model_MatchesPreIdentityMigration_AndDoesNotContaminateCurrentModel()
    {
        var options = new DbContextOptionsBuilder<CollaborationDbContext>().UseNpgsql().Options;
        using var current = new CollaborationDbContext(options);
        using var legacy = PreSubtaskActivityIdentityFactory.Create(options);
        var currentModel = current.GetService<IDesignTimeModel>().Model;
        var legacyModel = legacy.GetService<IDesignTimeModel>().Model;
        var currentComment = currentModel.FindEntityType(typeof(Comment))!;
        var legacyComment = legacyModel.FindEntityType(typeof(Comment))!;
        Assert.Null(legacy.Database.GetConnectionString());
        Assert.NotNull(currentComment.FindProperty(nameof(Comment.SourceSubtaskId)));
        Assert.Null(legacyComment.FindProperty(nameof(Comment.SourceSubtaskId)));
        Assert.NotNull(currentComment.FindProperty(nameof(Comment.DotRequestId)));
        Assert.Null(legacyComment.FindProperty(nameof(Comment.DotRequestId)));
        Assert.NotSame(current.GetService<IModelSource>(), legacy.GetService<IModelSource>());

        CollaborationFixtureAssertions.MatchesMigration(legacy, CollaborationDatabaseStartup.ReplyReferencesMigrationId);

        using var currentAfterLegacy = new CollaborationDbContext(options);
        Assert.NotNull(currentAfterLegacy.GetService<IDesignTimeModel>().Model.FindEntityType(typeof(Comment))!
            .FindProperty(nameof(Comment.SourceSubtaskId)));
    }
}

internal static class CollaborationFixtureAssertions
{
    internal static void MatchesMigration(CollaborationDbContext context, string migrationId)
    {
        var migrations = context.GetService<IMigrationsAssembly>();
        var target = migrations.CreateMigration(migrations.Migrations[migrationId], context.Database.ProviderName!).TargetModel;
        var expected = context.GetService<IModelRuntimeInitializer>().Initialize(target, designTime: true);
        var actual = context.GetService<IDesignTimeModel>().Model;
        Assert.Empty(context.GetService<IMigrationsModelDiffer>()
            .GetDifferences(expected.GetRelationalModel(), actual.GetRelationalModel()));
    }
}
