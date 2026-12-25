using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging;
using Npgsql;
using NpgsqlTypes;
using Planora.Collaboration.Infrastructure.Persistence;

namespace Planora.Migrator;

/// <summary>
/// Copy the legacy comment timeline during a controlled cutover. Stop source and target
/// writers for the final pass. Committed batches are safe to replay after interruption.
/// Existing comments are compared, never overwritten.
/// </summary>
internal static class CollaborationBackfill
{
    private const int BatchSize = 500;
    private const string Columns = """
        "Id", "TaskId", "AuthorId", "AuthorName", "Content", "IsSystemComment", "IsGenesisComment",
        "CreatedAt", "CreatedBy", "UpdatedAt", "UpdatedBy", "IsDeleted", "DeletedAt", "DeletedBy"
        """;

    public static async Task<bool> RunAsync(
        string todoConnectionString,
        string collaborationConnectionString,
        ILogger logger,
        CancellationToken cancellationToken = default)
    {
        await using var source = new NpgsqlConnection(todoConnectionString);
        await using var target = new NpgsqlConnection(collaborationConnectionString);
        await source.OpenAsync(cancellationToken);
        await target.OpenAsync(cancellationToken);

        var checkDeletions = await CheckMarkerSchemaAsync(target, cancellationToken);
        const string selectSql = """
            SELECT "Id", "TodoItemId", "AuthorId", "AuthorName", "Content",
                   "IsSystemComment", "IsGenesisComment", "CreatedAt", "CreatedBy",
                   "UpdatedAt", "UpdatedBy", "IsDeleted", "DeletedAt", "DeletedBy"
            FROM todo.todo_item_comments ORDER BY "Id"
            """;
        await using var selectCmd = new NpgsqlCommand(selectSql, source);
        await using var reader = await selectCmd.ExecuteReaderAsync(cancellationToken);
        long read = 0, inserted = 0;
        var more = await reader.ReadAsync(cancellationToken);
        while (more)
        {
            await using var transaction = await target.BeginTransactionAsync(
                System.Data.IsolationLevel.ReadCommitted, cancellationToken);
            await using var create = new NpgsqlCommand($"""
                CREATE TEMP TABLE incoming_comments ON COMMIT DROP AS
                SELECT {Columns} FROM collaboration.comments WITH NO DATA
                """, target, transaction);
            await create.ExecuteNonQueryAsync(cancellationToken);

            int batch = 0;
            await using (var copy = await target.BeginBinaryImportAsync(
                "COPY pg_temp.incoming_comments FROM STDIN (FORMAT BINARY)", cancellationToken))
            {
                do
                {
                    await WriteRowAsync(reader, copy, cancellationToken);
                    ++batch;
                    more = await reader.ReadAsync(cancellationToken);
                } while (more && batch < BatchSize);
                await copy.CompleteAsync(cancellationToken);
            }

            // Same namespace and lower-case compact UUID as BranchTimeline.LockBranchAsync.
            // Take distinct keys in one order. The next statement needs a fresh snapshot
            // after waiting for a deletion, hence READ COMMITTED and separate commands.
            await using var locks = new NpgsqlCommand("""
                SELECT pg_catalog.pg_advisory_xact_lock(742810642, branch_key)
                FROM (SELECT DISTINCT pg_catalog.hashtext(replace("TaskId"::text, '-', '')) AS branch_key
                      FROM pg_temp.incoming_comments) AS keys
                ORDER BY branch_key
                """, target, transaction);
            await locks.ExecuteNonQueryAsync(cancellationToken);
            if (checkDeletions)
            {
                await using var blocked = new NpgsqlCommand("""
                    SELECT count(*) FROM pg_temp.incoming_comments i
                    JOIN collaboration.branch_deletions d ON d."TaskId" = i."TaskId"
                    WHERE d."SubtaskId" = '00000000-0000-0000-0000-000000000000'
                    """, target, transaction);
                var deleted = (long)(await blocked.ExecuteScalarAsync(cancellationToken))!;
                if (deleted > 0)
                {
                    logger.LogError("Backfill stopped. {Blocked} rows belong to deleted tasks. {Committed} rows previously checked.", deleted, read);
                    return false;
                }
            }

            await using var insert = new NpgsqlCommand($"""
                INSERT INTO collaboration.comments ({Columns})
                SELECT {Columns} FROM pg_temp.incoming_comments
                ON CONFLICT ("Id") DO NOTHING
                """, target, transaction);
            var added = await insert.ExecuteNonQueryAsync(cancellationToken);
            // EXCEPT treats matching NULLs as equal. Compare only the transferred fields
            // and restrict the target read to IDs in the current batch.
            await using var verify = new NpgsqlCommand($"""
                SELECT count(*) FROM (
                    SELECT {Columns} FROM pg_temp.incoming_comments
                    EXCEPT
                    SELECT {Columns} FROM collaboration.comments
                    WHERE "Id" IN (SELECT "Id" FROM pg_temp.incoming_comments)
                ) AS disagreements
                """, target, transaction);
            var mismatches = (long)(await verify.ExecuteScalarAsync(cancellationToken))!;
            if (mismatches > 0)
            {
                logger.LogError("Backfill stopped. {Conflicts} rows differ. {Committed} rows previously checked.", mismatches, read);
                return false;
            }
            await transaction.CommitAsync(cancellationToken);
            read += batch;
            inserted += added;
            logger.LogInformation("Backfill progress: {Read} verified, {Inserted} inserted", read, inserted);
        }
        logger.LogInformation("Collaboration backfill complete: {Read} verified, {Inserted} inserted.", read, inserted);
        return true;
    }

    private static async Task<bool> CheckMarkerSchemaAsync(NpgsqlConnection target, CancellationToken token)
    {
        await using var probe = new NpgsqlCommand(
            "SELECT pg_catalog.to_regclass('collaboration.branch_deletions') IS NOT NULL", target);
        if (await probe.ExecuteScalarAsync(token) is true) return true;

        // An older binary and its matching pre-marker schema can still be used offline.
        // Never silently downgrade when the current Collaboration model expects markers.
        var options = new DbContextOptionsBuilder<CollaborationDbContext>().UseNpgsql(target).Options;
        await using var db = new CollaborationDbContext(options);
        if (db.Model.GetEntityTypes().Any(t => t.GetTableName() == "branch_deletions"))
            throw new InvalidOperationException("The Collaboration branch deletion table is missing.");
        return false;
    }

    private static async Task WriteRowAsync(NpgsqlDataReader reader, NpgsqlBinaryImporter copy, CancellationToken token)
    {
        await copy.StartRowAsync(token);
        for (var index = 0; index < reader.FieldCount; index++)
        {
            if (reader.IsDBNull(index))
            {
                await copy.WriteNullAsync(token);
                continue;
            }
            switch (index)
            {
                case 3 or 4:
                    await copy.WriteAsync(reader.GetString(index), NpgsqlDbType.Varchar, token);
                    break;
                case 5 or 6 or 11:
                    await copy.WriteAsync(reader.GetBoolean(index), NpgsqlDbType.Boolean, token);
                    break;
                case 7 or 9 or 12:
                    await copy.WriteAsync(reader.GetDateTime(index), NpgsqlDbType.TimestampTz, token);
                    break;
                default:
                    await copy.WriteAsync(reader.GetGuid(index), NpgsqlDbType.Uuid, token);
                    break;
            }
        }
    }
}
