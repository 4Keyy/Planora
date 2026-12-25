using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging.Abstractions;
using Npgsql;
using Planora.Collaboration.Infrastructure.Persistence;
using Planora.Migrator;
using Planora.UnitTests.BuildingBlocks.Retention.Postgres;

namespace Planora.UnitTests.Services.CollaborationApi.Infrastructure;

public sealed class CollaborationBackfillPostgresTests
{
    private const string TaskId = "94d675e2-501c-44b2-9d8f-0e050075b74f";
    private const string Empty = "00000000-0000-0000-0000-000000000000";
    private const string Seed = $"""
        INSERT INTO todo.todo_item_comments ("Id", "TodoItemId", "Content")
        VALUES (gen_random_uuid(), '{TaskId}', 'fixture')
        """;

    [PostgresFact]
    public async Task RepeatedCopyAcceptsEqualRowsAndNewIdsButRejectsEditedOrDeletedSources()
    {
        await using var source = await TemporaryDatabase.CreateAsync();
        await using var target = await TemporaryDatabase.CreateAsync();
        await PrepareAsync(source, target);

        Assert.True(await CopyAsync(source, target));
        Assert.True(await CopyAsync(source, target));
        await ExecuteAsync(source, Seed);
        Assert.True(await CopyAsync(source, target));
        Assert.Equal(2L, await ValueAsync(target, "SELECT count(*) FROM collaboration.comments"));

        await ExecuteAsync(source, """UPDATE todo.todo_item_comments SET "Content" = 'edited'""");
        // A conflict must also roll back a new row from the same batch.
        await ExecuteAsync(source, Seed);
        Assert.False(await CopyAsync(source, target));
        Assert.Equal(2L, await ValueAsync(target, "SELECT count(*) FROM collaboration.comments"));
        await ExecuteAsync(source, """
            UPDATE todo.todo_item_comments SET "Content" = 'fixture', "IsDeleted" = true, "DeletedAt" = now()
            """);
        Assert.False(await CopyAsync(source, target));
        Assert.Equal(2L, await ValueAsync(target, """
            SELECT count(*) FROM collaboration.comments WHERE "Content" = 'fixture' AND NOT "IsDeleted"
            """));
    }

    [PostgresFact]
    public async Task SoftDeletedSourceRetainsDeletionMetadataAndCancelledPassIsSafeToRetry()
    {
        await using var source = await TemporaryDatabase.CreateAsync();
        await using var target = await TemporaryDatabase.CreateAsync();
        await PrepareAsync(source, target);
        await ExecuteAsync(source, """
            UPDATE todo.todo_item_comments SET "IsDeleted" = true, "DeletedAt" = now(),
                "DeletedBy" = "AuthorId", "CreatedBy" = "AuthorId", "IsSystemComment" = true
            """);
        await Assert.ThrowsAnyAsync<OperationCanceledException>(() =>
            CopyAsync(source, target, new CancellationToken(canceled: true)));
        Assert.Equal(0L, await ValueAsync(target, "SELECT count(*) FROM collaboration.comments"));
        Assert.True(await CopyAsync(source, target));
        Assert.True(await CopyAsync(source, target));
        Assert.Equal(1L, await ValueAsync(target, """
            SELECT count(*) FROM collaboration.comments WHERE "IsDeleted" AND "DeletedAt" IS NOT NULL
                AND "DeletedBy" = "AuthorId" AND "CreatedBy" = "AuthorId" AND "IsSystemComment"
            """));
    }

    [PostgresFact]
    public async Task ExistingTargetMetadataIsComparedNullSafelyAndNeverOverwritten()
    {
        await using var source = await TemporaryDatabase.CreateAsync();
        await using var target = await TemporaryDatabase.CreateAsync();
        await PrepareAsync(source, target);
        Assert.True(await CopyAsync(source, target));
        await ExecuteAsync(target, """UPDATE collaboration.comments SET "UpdatedBy" = gen_random_uuid()""");
        Assert.False(await CopyAsync(source, target));
        Assert.Equal(1L, await ValueAsync(target, """SELECT count("UpdatedBy") FROM collaboration.comments"""));
    }

    [PostgresFact]
    public async Task OnlyTheMatchingTaskMarkerBlocksImportAndADeletedTargetStaysDeleted()
    {
        await using var source = await TemporaryDatabase.CreateAsync();
        await using var target = await TemporaryDatabase.CreateAsync();
        await PrepareAsync(source, target);
        await ExecuteAsync(target, $"""
            INSERT INTO collaboration.branch_deletions VALUES (gen_random_uuid(), '{Empty}'), ('{TaskId}', gen_random_uuid())
            """);
        Assert.True(await CopyAsync(source, target));
        await ExecuteAsync(target, $"""
            INSERT INTO collaboration.branch_deletions VALUES ('{TaskId}', '{Empty}');
            UPDATE collaboration.comments SET "IsDeleted" = true, "DeletedAt" = now();
            """);
        await ExecuteAsync(source, Seed);
        Assert.False(await CopyAsync(source, target));
        Assert.Equal(0L, await ValueAsync(target, """SELECT count(*) FROM collaboration.comments WHERE NOT "IsDeleted" """));
    }

    [PostgresFact]
    public async Task DeletionCommittedWhileWaitingForBranchLockBlocksTheInsert()
    {
        await using var source = await TemporaryDatabase.CreateAsync();
        await using var target = await TemporaryDatabase.CreateAsync();
        await PrepareAsync(source, target);
        await using var writer = new NpgsqlConnection(target.ConnectionString);
        await writer.OpenAsync();
        await using var deletion = await writer.BeginTransactionAsync();
        await using var mark = new NpgsqlCommand($"""
            SELECT pg_advisory_xact_lock(742810642, hashtext('{TaskId.Replace("-", "")}'));
            INSERT INTO collaboration.branch_deletions VALUES ('{TaskId}', '{Empty}');
            """, writer, deletion);
        await mark.ExecuteNonQueryAsync();

        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(15));
        var copy = CopyAsync(source, target, timeout.Token);
        while (!copy.IsCompleted && await ValueAsync(target, """
            SELECT count(*) FROM pg_locks WHERE locktype = 'advisory' AND NOT granted
              AND database = (SELECT oid FROM pg_database WHERE datname = current_database())
            """) is 0L)
            await Task.Delay(25, timeout.Token);

        await deletion.CommitAsync(timeout.Token);
        Assert.False(await copy);
        Assert.Equal(0L, await ValueAsync(target, "SELECT count(*) FROM collaboration.comments"));
    }

    [PostgresFact]
    public async Task InterruptedCopyReplaysTheCommittedBatchAndCompletesTheRest()
    {
        await using var source = await TemporaryDatabase.CreateAsync();
        await using var target = await TemporaryDatabase.CreateAsync();
        await PrepareAsync(source, target);
        await ExecuteAsync(source, $"""
            INSERT INTO todo.todo_item_comments ("Id", "TodoItemId", "Content", "UpdatedAt", "UpdatedBy")
            SELECT gen_random_uuid(), '{TaskId}', 'fixture', now(), gen_random_uuid() FROM generate_series(1, 499);
            INSERT INTO todo.todo_item_comments ("Id", "TodoItemId", "Content")
            VALUES ('ffffffff-ffff-ffff-ffff-ffffffffffff', '{TaskId}', 'last')
            """);
        await ExecuteAsync(target, """
            ALTER TABLE collaboration.comments ADD CONSTRAINT stop_last CHECK ("Content" <> 'last')
            """);
        var failure = await Assert.ThrowsAsync<PostgresException>(() => CopyAsync(source, target));
        Assert.Equal(PostgresErrorCodes.CheckViolation, failure.SqlState);
        Assert.Equal(500L, await ValueAsync(target, "SELECT count(*) FROM collaboration.comments"));
        await ExecuteAsync(target, "ALTER TABLE collaboration.comments DROP CONSTRAINT stop_last");
        Assert.True(await CopyAsync(source, target));
        Assert.Equal(501L, await ValueAsync(target, "SELECT count(*) FROM collaboration.comments"));
    }

    private static Task<bool> CopyAsync(TemporaryDatabase source, TemporaryDatabase target, CancellationToken token = default)
        => CollaborationBackfill.RunAsync(source.ConnectionString, target.ConnectionString, NullLogger.Instance, token);

    private static async Task PrepareAsync(TemporaryDatabase source, TemporaryDatabase target)
    {
        await ExecuteAsync(source, """
            CREATE SCHEMA todo;
            CREATE TABLE todo.todo_item_comments (
                "Id" uuid PRIMARY KEY, "TodoItemId" uuid NOT NULL, "AuthorId" uuid DEFAULT gen_random_uuid(),
                "AuthorName" text DEFAULT 'Fixture', "Content" text, "IsSystemComment" boolean DEFAULT false,
                "IsGenesisComment" boolean DEFAULT false, "CreatedAt" timestamptz DEFAULT now(), "CreatedBy" uuid,
                "UpdatedAt" timestamptz, "UpdatedBy" uuid, "IsDeleted" boolean DEFAULT false,
                "DeletedAt" timestamptz, "DeletedBy" uuid);
            """);
        await ExecuteAsync(source, Seed);
        await using var context = new CollaborationDbContext(target.Options<CollaborationDbContext>());
        await context.Database.EnsureCreatedAsync();
        await ExecuteAsync(target, """
            CREATE TABLE IF NOT EXISTS collaboration.branch_deletions (
                "TaskId" uuid NOT NULL, "SubtaskId" uuid NOT NULL, PRIMARY KEY ("TaskId", "SubtaskId"))
            """);
    }

    private static async Task ExecuteAsync(TemporaryDatabase db, string sql) => await ValueAsync(db, sql);

    private static async Task<object?> ValueAsync(TemporaryDatabase db, string sql)
    {
        await using var connection = new NpgsqlConnection(db.ConnectionString);
        await connection.OpenAsync();
        await using var command = new NpgsqlCommand(sql, connection);
        return await command.ExecuteScalarAsync();
    }
}
