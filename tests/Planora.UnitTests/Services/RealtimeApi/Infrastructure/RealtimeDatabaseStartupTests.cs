using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;
using Microsoft.Extensions.Logging.Abstractions;
using Moq;
using Npgsql;
using Planora.BuildingBlocks.Application.Messaging;
using Planora.BuildingBlocks.Application.Messaging.Events;
using Planora.Realtime.Domain.Entities;
using Planora.Realtime.Infrastructure.Persistence;
using Planora.Realtime.Infrastructure.Services;
using Planora.UnitTests.BuildingBlocks.Retention.Postgres;

namespace Planora.UnitTests.Services.RealtimeApi.Infrastructure;

/// <summary>Startup must prepare a fresh log without destroying an existing untracked schema.</summary>
[Trait("TestType", "Integration")]
public sealed class RealtimeDatabaseStartupTests
{
    private const string InitialMigration = "20260615211750_InitialRealtimeNotifications";

    [Fact]
    public async Task UnconfiguredLog_AndNonRelationalTestContext_RemainOptional()
    {
        await RealtimeDatabaseStartup.EnsureReadyAsync(null, NullLogger.Instance, CancellationToken.None);
        await using var db = new RealtimeDbContext(
            new DbContextOptionsBuilder<RealtimeDbContext>().UseInMemoryDatabase(Guid.NewGuid().ToString()).Options,
            Mock.Of<IDomainEventDispatcher>());
        await RealtimeDatabaseStartup.EnsureReadyAsync(db, NullLogger.Instance, CancellationToken.None);
    }

    [PostgresFact]
    public async Task MissingDatabase_IsCreatedAndMigratedBeforeTheFirstNotification()
    {
        await using var database = await TemporaryDatabase.CreateAsync();
        var server = new NpgsqlConnectionStringBuilder(database.ConnectionString) { Database = "postgres" };
        await using (var connection = new NpgsqlConnection(server.ConnectionString))
        {
            await connection.OpenAsync();
            await using var drop = new NpgsqlCommand($"DROP DATABASE \"{database.Name}\"", connection);
            await drop.ExecuteNonQueryAsync();
        }

        await using var db = NewContext(database);
        await Start(db);
        Assert.True(await db.Database.CanConnectAsync(), "Startup creates the configured database.");
        db.Notifications.Add(Arrived());
        await db.SaveChangesAsync();
        Assert.Equal(1, await db.Notifications.CountAsync());
        Assert.Equal(db.Database.GetMigrations(), await db.Database.GetAppliedMigrationsAsync());
    }

    [PostgresFact]
    public async Task ManagedSchema_RestartIsIdempotentAndPreservesData()
    {
        await using var database = await TemporaryDatabase.CreateAsync();
        await using var db = NewContext(database);
        await db.Database.MigrateAsync();
        var notification = Arrived();
        db.Notifications.Add(notification);
        await db.SaveChangesAsync();

        await Start(db);
        await Start(db);
        Assert.Equal(notification.Id, (await db.Notifications.SingleAsync()).Id);
        Assert.Equal(db.Database.GetMigrations(), await db.Database.GetAppliedMigrationsAsync());
    }

    [PostgresFact]
    public async Task SubtaskMigration_AllowsUnlinkedRollback_AndProtectsLinksAndDeletionMarkers()
    {
        const string previous = "20261114180026_AddNotificationDeletionScopes";
        await using var database = await TemporaryDatabase.CreateAsync();
        await using var db = NewContext(database);
        var migrator = db.GetService<IMigrator>();
        await Start(db);
        var legacy = Arrived();
        db.Notifications.Add(legacy);
        await db.SaveChangesAsync();
        await migrator.MigrateAsync(previous);
        await Start(db);
        var original = await db.Notifications.AsNoTracking().SingleAsync();
        Assert.Equal(legacy.Id, original.Id);
        Assert.Null(original.SourceSubtaskId);

        var store = new NotificationStore(db, NullLogger<NotificationStore>.Instance);
        var parent = Guid.NewGuid();
        var child = Guid.NewGuid();
        var linked = new Notification(legacy.UserId, "Added", "Same", NotificationType.SubtaskAdded,
            DateTime.UtcNow, Guid.NewGuid(), parent, Guid.NewGuid(), child);
        Assert.NotNull(await store.PreparePushAsync(linked));
        var error = await Assert.ThrowsAsync<PostgresException>(() => migrator.MigrateAsync(previous));
        Assert.Equal(PostgresErrorCodes.CheckViolation, error.SqlState);
        Assert.Equal(1, await store.DeleteBySubtaskAsync(parent, child));
        error = await Assert.ThrowsAsync<PostgresException>(() => migrator.MigrateAsync(previous));
        Assert.Equal(PostgresErrorCodes.CheckViolation, error.SqlState);
        await Start(db);
        Assert.Equal(legacy.Id, (await db.Notifications.AsNoTracking().SingleAsync()).Id);
        Assert.Null(await store.PreparePushAsync(linked));
    }

    [PostgresFact]
    public async Task InitialManagedSchema_UpgradesWithoutChangingExistingNotifications()
    {
        await using var database = await TemporaryDatabase.CreateAsync();
        await using var db = NewContext(database);
        await db.GetService<IMigrator>().MigrateAsync(InitialMigration);
        var notification = Arrived();
        // Insert through the original schema before the nullable subtask column exists.
        await db.Database.ExecuteSqlInterpolatedAsync($"""
            INSERT INTO "Notifications"
                ("Id", "UserId", "Title", "Message", "Type", "TaskId", "ActorId",
                 "OccurredOnUtc", "SourceEventId", "CreatedAt")
            VALUES ({notification.Id}, {notification.UserId}, {notification.Title}, {notification.Message},
                    {notification.Type}, {notification.TaskId}, {notification.ActorId},
                    {notification.OccurredOnUtc}, {notification.SourceEventId}, now())
            """);

        await Start(db);
        await Start(db);

        Assert.Equal(notification.Id, (await db.Notifications.SingleAsync()).Id);
        Assert.True(await RelationExists(database, "NotificationDeletions"));
        Assert.Equal(db.Database.GetMigrations(), await db.Database.GetAppliedMigrationsAsync());
    }

    [PostgresFact]
    public async Task OldUnmanagedSchema_RequiresExplicitUpgradeAndKeepsExistingRows()
    {
        await using var database = await TemporaryDatabase.CreateAsync();
        await using var db = NewContext(database);
        await db.Database.EnsureCreatedAsync();
        var notification = Arrived();
        db.Notifications.Add(notification);
        await db.SaveChangesAsync();
        await db.Database.ExecuteSqlRawAsync("DROP TABLE \"NotificationDeletions\"");

        var error = await Assert.ThrowsAsync<InvalidOperationException>(() => Start(db));
        Assert.Contains("NotificationDeletions", error.Message, StringComparison.Ordinal);
        Assert.Equal(notification.Id, (await db.Notifications.SingleAsync()).Id);
        Assert.False(await RelationExists(database, "__EFMigrationsHistory"));
        Assert.False(await RelationExists(database, "NotificationDeletions"));
    }

    [PostgresFact]
    public async Task CompatibleModelCreatedSchema_PreservesDataWithoutAdoptingMigrationHistory()
    {
        await using var database = await TemporaryDatabase.CreateAsync();
        await using var db = NewContext(database);
        await db.Database.EnsureCreatedAsync();
        var notification = Arrived();
        db.Notifications.Add(notification);
        await db.SaveChangesAsync();

        await Start(db);
        await Start(db);
        Assert.Equal(notification.Id, (await db.Notifications.SingleAsync()).Id);
        Assert.Empty(await db.Database.GetAppliedMigrationsAsync());
        Assert.False(await RelationExists(database, "__EFMigrationsHistory"));
    }

    [PostgresFact]
    public async Task PartialUnmanagedSchema_FailsClosedWithoutRecreatingTheMissingTable()
    {
        await using var database = await TemporaryDatabase.CreateAsync();
        await using var db = NewContext(database);
        await db.Database.EnsureCreatedAsync();
        db.Notifications.Add(Arrived());
        await db.SaveChangesAsync();
        await db.Database.ExecuteSqlRawAsync("DROP TABLE \"NotificationDeliveries\"");

        var error = await Assert.ThrowsAsync<InvalidOperationException>(() => Start(db));
        Assert.Contains("NotificationDeliveries", error.Message);
        Assert.Contains("migration", error.Message, StringComparison.OrdinalIgnoreCase);
        Assert.Equal(1, await db.Notifications.CountAsync());
        Assert.False(await RelationExists(database, "NotificationDeliveries"));
        Assert.False(await RelationExists(database, "__EFMigrationsHistory"));
    }

    [PostgresFact]
    public async Task UnmanagedReadDefaultDrift_RejectsSilentlyReadNotificationsBeforeStartup()
    {
        await using var database = await TemporaryDatabase.CreateAsync();
        await using var db = NewContext(database);
        await db.Database.EnsureCreatedAsync();
        var store = new NotificationStore(db, NullLogger<NotificationStore>.Instance);
        var reads = new NotificationReadStore(db);
        var unread = Arrived();
        Assert.NotNull(await store.PreparePushAsync(unread));
        Assert.Equal(1, (await reads.GetSummaryAsync(unread.UserId)).TotalUnread);

        await db.Database.ExecuteSqlRawAsync("""ALTER TABLE "Notifications" ALTER COLUMN "IsRead" SET DEFAULT true""");
        // Exercise the real write path directly to demonstrate why the startup gate is needed.
        var affected = Arrived();
        Assert.NotNull(await store.PreparePushAsync(affected));
        Assert.True((await db.Notifications.AsNoTracking().SingleAsync(n => n.Id == affected.Id)).IsRead);
        Assert.Equal(0, (await reads.GetSummaryAsync(affected.UserId)).TotalUnread);

        var error = await Assert.ThrowsAsync<InvalidOperationException>(() => Start(db));
        Assert.Contains("Notifications.IsRead", error.Message);
        Assert.Contains("default", error.Message);
        Assert.False(await RelationExists(database, "__EFMigrationsHistory"));
        Assert.Equal(2, await db.Notifications.CountAsync());
        Assert.Equal(1, (await reads.GetSummaryAsync(unread.UserId)).TotalUnread);
    }

    [PostgresFact]
    public async Task ManagedMissingAndUnexpectedDefaults_RejectDriftWithoutRewritingHistory()
    {
        await using var database = await TemporaryDatabase.CreateAsync();
        await using var db = NewContext(database);
        await Start(db);
        var migrations = (await db.Database.GetAppliedMigrationsAsync()).ToArray();
        await db.Database.ExecuteSqlRawAsync("""ALTER TABLE "NotificationDeliveries" ALTER COLUMN "AttemptCount" DROP DEFAULT""");
        var missing = await Assert.ThrowsAsync<InvalidOperationException>(() => Start(db));
        Assert.Contains("NotificationDeliveries.AttemptCount", missing.Message);
        await db.Database.ExecuteSqlRawAsync("""
            ALTER TABLE "NotificationDeliveries" ALTER COLUMN "AttemptCount" SET DEFAULT 0;
            ALTER TABLE "Notifications" ALTER COLUMN "Title" SET DEFAULT 'unexpected'
            """);
        var extra = await Assert.ThrowsAsync<InvalidOperationException>(() => Start(db));
        Assert.Contains("Notifications.Title", extra.Message);
        Assert.DoesNotContain("unexpected", extra.Message);
        Assert.Equal(migrations, await db.Database.GetAppliedMigrationsAsync());
        await db.Database.ExecuteSqlRawAsync("""ALTER TABLE "Notifications" ALTER COLUMN "Title" DROP DEFAULT""");
        await Start(db);
    }

    [PostgresFact]
    public async Task UnmanagedColumnTypeDrift_FailsClosedAndKeepsExistingRows()
    {
        await using var database = await TemporaryDatabase.CreateAsync();
        await using var db = NewContext(database);
        await db.Database.EnsureCreatedAsync();
        db.Notifications.Add(Arrived());
        await db.SaveChangesAsync();
        await db.Database.ExecuteSqlRawAsync("ALTER TABLE \"Notifications\" ALTER COLUMN \"Title\" TYPE character varying(201)");

        var error = await Assert.ThrowsAsync<InvalidOperationException>(() => Start(db));
        Assert.Contains("Notifications.Title", error.Message);
        Assert.Equal(1, await db.Notifications.CountAsync());
        Assert.Empty(await db.Database.GetAppliedMigrationsAsync());
    }

    [PostgresFact]
    public async Task UnmanagedMissingColumn_FailsClosedWithoutRepairingTheSchema()
    {
        await using var database = await TemporaryDatabase.CreateAsync();
        await using var db = NewContext(database);
        await db.Database.EnsureCreatedAsync();
        await db.Database.ExecuteSqlRawAsync("ALTER TABLE \"Notifications\" DROP COLUMN \"ReadAtUtc\"");

        var error = await Assert.ThrowsAsync<InvalidOperationException>(() => Start(db));
        Assert.Contains("Notifications.ReadAtUtc", error.Message);
        Assert.False(await RelationExists(database, "__EFMigrationsHistory"));
    }

    [PostgresFact]
    public async Task UnmanagedNullabilityDrift_FailsClosed()
    {
        await using var database = await TemporaryDatabase.CreateAsync();
        await using var db = NewContext(database);
        await db.Database.EnsureCreatedAsync();
        await db.Database.ExecuteSqlRawAsync("ALTER TABLE \"Notifications\" ALTER COLUMN \"Title\" DROP NOT NULL");

        var error = await Assert.ThrowsAsync<InvalidOperationException>(() => Start(db));
        Assert.Contains("Notifications.Title", error.Message);
        Assert.Empty(await db.Database.GetAppliedMigrationsAsync());
    }

    [PostgresFact]
    public async Task UnmanagedMissingIdempotencyKey_FailsClosed()
    {
        await using var database = await TemporaryDatabase.CreateAsync();
        await using var db = NewContext(database);
        await db.Database.EnsureCreatedAsync();
        await db.Database.ExecuteSqlRawAsync("DROP INDEX \"IX_Notifications_SourceEventId\"");

        var error = await Assert.ThrowsAsync<InvalidOperationException>(() => Start(db));
        Assert.Contains("Notifications", error.Message);
        Assert.Contains("SourceEventId", error.Message);
        Assert.Empty(await db.Database.GetAppliedMigrationsAsync());
    }

    [PostgresFact]
    public async Task BuildWithoutMigrations_CreatesAllRequiredTablesFromTheModel()
    {
        await using var database = await TemporaryDatabase.CreateAsync();
        await using var db = new RealtimeDbContext(
            new DbContextOptionsBuilder<RealtimeDbContext>()
                .UseNpgsql(database.ConnectionString, options =>
                    options.MigrationsAssembly(typeof(RealtimeDatabaseStartupTests).Assembly.FullName!))
                .Options,
            Mock.Of<IDomainEventDispatcher>());
        Assert.Empty(db.Database.GetMigrations());

        await Start(db);
        db.Notifications.Add(Arrived());
        await db.SaveChangesAsync();
        Assert.Equal(1, await db.Notifications.CountAsync());
        Assert.True(await RelationExists(database, "NotificationDeliveries"));
        Assert.True(await RelationExists(database, "OutboxMessages"));
        Assert.False(await RelationExists(database, "__EFMigrationsHistory"));
    }

    [PostgresFact]
    public async Task GapInManagedHistory_DoesNotRecreateAnEmptyDeletionLedger()
    {
        await using var database = await TemporaryDatabase.CreateAsync();
        await using var db = NewContext(database);
        await db.Database.MigrateAsync();
        var notification = Arrived();
        db.Notifications.Add(notification);
        await db.SaveChangesAsync();

        // Simulate a partial restore. Replaying a missing migration would silently
        // replace deletion markers with an empty ledger and admit old deliveries.
        await db.Database.ExecuteSqlRawAsync("""
            ALTER TABLE "NotificationDeletions" RENAME TO "RecoveredDeletions";
            ALTER TABLE "RecoveredDeletions" RENAME CONSTRAINT "PK_NotificationDeletions" TO "PK_RecoveredDeletions";
            DELETE FROM "__EFMigrationsHistory"
            WHERE "MigrationId" = '20261114180026_AddNotificationDeletionScopes';
            """);
        var history = (await db.Database.GetAppliedMigrationsAsync()).ToArray();
        Assert.Contains(InitialMigration, history);
        Assert.Contains("20261227232228_TrackNotificationSubtask", history);

        var error = await Assert.ThrowsAsync<InvalidOperationException>(() => Start(db));

        Assert.Contains("chronological prefix", error.Message);
        Assert.Equal(history, await db.Database.GetAppliedMigrationsAsync());
        Assert.False(await RelationExists(database, "NotificationDeletions"));
        Assert.True(await RelationExists(database, "RecoveredDeletions"));
        Assert.Equal(notification.Id, (await db.Notifications.AsNoTracking().SingleAsync()).Id);
    }

    [PostgresFact]
    public async Task UnknownManagedMigration_FailsClosedAndPreservesDataAndHistory()
    {
        await using var database = await TemporaryDatabase.CreateAsync();
        await using var db = NewContext(database);
        await db.Database.MigrateAsync();
        var notification = Arrived();
        db.Notifications.Add(notification);
        await db.SaveChangesAsync();
        await db.Database.ExecuteSqlRawAsync(
            "INSERT INTO \"__EFMigrationsHistory\" (\"MigrationId\", \"ProductVersion\") VALUES ('20990101000000_UnknownRealtime', '10.0.0')");

        var error = await Assert.ThrowsAsync<InvalidOperationException>(() => Start(db));
        Assert.Contains("UnknownRealtime", error.Message);
        Assert.Equal(notification.Id, (await db.Notifications.SingleAsync()).Id);
        Assert.Contains("20990101000000_UnknownRealtime", await db.Database.GetAppliedMigrationsAsync());
    }

    [PostgresFact]
    public async Task UnmanagedMissingPrimaryKey_FailsClosed()
    {
        await using var database = await TemporaryDatabase.CreateAsync();
        await using var db = NewContext(database);
        await db.Database.EnsureCreatedAsync();
        await db.Database.ExecuteSqlRawAsync("ALTER TABLE \"Notifications\" DROP CONSTRAINT \"PK_Notifications\"");

        var error = await Assert.ThrowsAsync<InvalidOperationException>(() => Start(db));
        Assert.Contains("Notifications", error.Message);
        Assert.Contains("primary key", error.Message);
        Assert.False(await RelationExists(database, "__EFMigrationsHistory"));
    }

    [PostgresFact]
    public async Task UnmanagedRequiredExtraColumn_FailsClosedBeforeWriting()
    {
        await using var database = await TemporaryDatabase.CreateAsync();
        await using var db = NewContext(database);
        await db.Database.EnsureCreatedAsync();
        await db.Database.ExecuteSqlRawAsync("ALTER TABLE \"Notifications\" ADD COLUMN \"LegacyRequired\" text NOT NULL");

        var error = await Assert.ThrowsAsync<InvalidOperationException>(() => Start(db));
        Assert.Contains("Notifications.LegacyRequired", error.Message);
        Assert.Equal(0, await db.Notifications.CountAsync());
        Assert.False(await RelationExists(database, "__EFMigrationsHistory"));
    }

    [PostgresFact]
    public async Task UnmanagedOptionalOrGeneratedExtraColumns_RemainCompatible()
    {
        await using var database = await TemporaryDatabase.CreateAsync();
        await using var db = NewContext(database);
        await db.Database.EnsureCreatedAsync();
        await db.Database.ExecuteSqlRawAsync("""
            ALTER TABLE "Notifications" ADD COLUMN "LegacyOptional" text;
            ALTER TABLE "Notifications" ADD COLUMN "LegacyDefault" text NOT NULL DEFAULT 'legacy';
            ALTER TABLE "Notifications" ADD COLUMN "LegacyGenerated" integer GENERATED ALWAYS AS (length("Title")) STORED NOT NULL;
            ALTER TABLE "Notifications" ADD COLUMN "LegacyIdentity" bigint GENERATED ALWAYS AS IDENTITY;
            """);

        await Start(db);
        var notification = Arrived();
        db.Notifications.Add(notification);
        await db.SaveChangesAsync();
        Assert.Equal(notification.Id, (await db.Notifications.SingleAsync()).Id);
        Assert.False(await RelationExists(database, "__EFMigrationsHistory"));

        await using var connection = new NpgsqlConnection(database.ConnectionString);
        await connection.OpenAsync();
        await using var query = new NpgsqlCommand("""
            SELECT "LegacyOptional", "LegacyDefault", "LegacyGenerated", "LegacyIdentity" FROM "Notifications"
            """, connection);
        await using var reader = await query.ExecuteReaderAsync();
        Assert.True(await reader.ReadAsync());
        Assert.True(reader.IsDBNull(0));
        Assert.Equal("legacy", reader.GetString(1));
        Assert.Equal(notification.Title.Length, reader.GetInt32(2));
        Assert.True(reader.GetInt64(3) > 0);
    }

    [PostgresFact]
    public async Task Cancellation_DoesNotCreateTheSchema()
    {
        await using var database = await TemporaryDatabase.CreateAsync();
        await using var db = NewContext(database);
        using var cancelled = new CancellationTokenSource();
        cancelled.Cancel();

        await Assert.ThrowsAnyAsync<OperationCanceledException>(() =>
            RealtimeDatabaseStartup.EnsureReadyAsync(db, NullLogger.Instance, cancelled.Token));
        Assert.False(await RelationExists(database, "Notifications"));
    }

    private static RealtimeDbContext NewContext(TemporaryDatabase database) =>
        new(database.Options<RealtimeDbContext>(), Mock.Of<IDomainEventDispatcher>());

    private static Task Start(RealtimeDbContext db) =>
        RealtimeDatabaseStartup.EnsureReadyAsync(db, NullLogger.Instance, CancellationToken.None);

    private static Notification Arrived() =>
        new(Guid.NewGuid(), "Startup", "Keep this row", "TaskShared", DateTime.UtcNow, Guid.NewGuid());

    private static async Task<bool> RelationExists(TemporaryDatabase database, string name)
    {
        await using var connection = new NpgsqlConnection(database.ConnectionString);
        await connection.OpenAsync();
        await using var query = new NpgsqlCommand("SELECT to_regclass(@name) IS NOT NULL", connection);
        query.Parameters.AddWithValue("name", $"public.\"{name}\"");
        return (bool)(await query.ExecuteScalarAsync())!;
    }
}
