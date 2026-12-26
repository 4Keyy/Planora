using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Metadata;
using Microsoft.EntityFrameworkCore.Migrations;
using Microsoft.Extensions.Logging.Abstractions;
using Moq;
using Planora.Auth.Infrastructure.Persistence;
using Planora.BuildingBlocks.Application.Messaging;
using Planora.BuildingBlocks.Infrastructure.Persistence;
using Planora.Category.Infrastructure.Persistence;
using Planora.Collaboration.Infrastructure.Persistence;
using Planora.Messaging.Infrastructure.Persistence;

namespace Planora.UnitTests.Services.Infrastructure;

public sealed class VersionedDatabaseStartupModelTests
{
    private const string Baseline = "20260101000000_IncompleteTarget";

    [Theory]
    [InlineData("auth")]
    [InlineData("category")]
    [InlineData("collaboration")]
    [InlineData("messaging")]
    public void CompiledSnapshotAndLatestTarget_BothMatchCurrentSchema(string service)
    {
        using DbContext db = service switch
        {
            "auth" => new AuthDbContext(Options<AuthDbContext>(), Mock.Of<IDomainEventDispatcher>()),
            "category" => new CategoryDbContext(Options<CategoryDbContext>(), Mock.Of<IDomainEventDispatcher>()),
            "collaboration" => new CollaborationDbContext(Options<CollaborationDbContext>()),
            "messaging" => new MessagingDbContext(Options<MessagingDbContext>()),
            _ => throw new ArgumentOutOfRangeException(nameof(service))
        };
        Assert.False(db.Database.HasPendingModelChanges());
        var assembly = db.GetService<IMigrationsAssembly>();
        var last = assembly.Migrations[db.Database.GetMigrations().Last()];
        var target = assembly.CreateMigration(last, db.Database.ProviderName!).TargetModel;
        var reviewed = db.GetService<IModelRuntimeInitializer>().Initialize(target, designTime: true);
        var current = db.GetService<IDesignTimeModel>().Model;
        Assert.Empty(db.GetService<IMigrationsModelDiffer>()
            .GetDifferences(reviewed.GetRelationalModel(), current.GetRelationalModel()));
    }

    private static DbContextOptions<T> Options<T>() where T : DbContext =>
        new DbContextOptionsBuilder<T>().UseNpgsql().Options;

    [Fact]
    public async Task StaleMigrationTarget_WithCurrentSnapshot_StopsBeforeOpeningConnection()
    {
        // No connection string. A broken build must be rejected even without access to PostgreSQL.
        await using var db = new FixtureContext();
        Assert.False(db.Database.HasPendingModelChanges());

        var error = await Assert.ThrowsAsync<InvalidOperationException>(() =>
            VersionedDatabaseStartup.EnsureReadyAsync(db, Baseline, NullLogger.Instance));

        Assert.Contains("latest migration target", error.Message, StringComparison.Ordinal);
    }

    private sealed class FixtureContext : DbContext
    {
        protected override void OnConfiguring(DbContextOptionsBuilder options) => options.UseNpgsql();
        protected override void OnModelCreating(ModelBuilder builder) => ConfigureTable(builder);
    }

    [DbContext(typeof(FixtureContext))]
    private sealed class CurrentSnapshot : ModelSnapshot
    {
        protected override void BuildModel(ModelBuilder builder) => ConfigureTable(builder);
    }

    [DbContext(typeof(FixtureContext))]
    [Migration(Baseline)]
    private sealed class IncompleteTarget : Migration
    {
        // Simulate an omitted table in the generated migration designer.
        protected override void Up(MigrationBuilder migrationBuilder) => throw new NotSupportedException();
        protected override void Down(MigrationBuilder migrationBuilder) => throw new NotSupportedException();
    }

    private static void ConfigureTable(ModelBuilder builder) =>
        builder.Entity("Fixture", entity =>
        {
            entity.Property<Guid>("Id").HasColumnType("uuid").ValueGeneratedNever();
            entity.HasKey("Id");
            entity.ToTable("fixture");
        });
}
