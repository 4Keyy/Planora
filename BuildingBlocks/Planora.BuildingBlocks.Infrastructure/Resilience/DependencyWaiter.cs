using System.Diagnostics;
using Npgsql;
using StackExchange.Redis;

namespace Planora.BuildingBlocks.Infrastructure.Resilience
{
    public static class DependencyWaiter
    {
        private const int MaxRetries = 30;
        private const int DelayMs = 1000;

        public static async Task WaitForPostgresAsync(
            Func<Task> testConnection,
            ILogger logger,
            CancellationToken cancellationToken)
        {
            await WaitForDependencyAsync(
                testConnection,
                "PostgreSQL",
                logger,
                cancellationToken);
        }

        public static async Task WaitForPostgresWithDatabaseCreationAsync(
            string? connectionString,
            ILogger logger,
            CancellationToken cancellationToken)
        {
            cancellationToken.ThrowIfCancellationRequested();
            if (string.IsNullOrWhiteSpace(connectionString))
                throw new InvalidOperationException("PostgreSQL connection string must be configured.");

            // Creation and readiness must refer to the exact same database. PostgreSQL
            // silently truncates overlong identifiers, including quoted names.
            var builder = new NpgsqlConnectionStringBuilder(connectionString);
            var databaseName = builder.Database;
            if (string.IsNullOrWhiteSpace(databaseName) || databaseName.Any(char.IsControl) ||
                System.Text.Encoding.UTF8.GetByteCount(databaseName) > 63)
                throw new InvalidOperationException("Configure a PostgreSQL database name of at most 63 UTF-8 bytes without control characters.");

            builder.Database = "postgres";
            var serverConnectionString = builder.ConnectionString;
            await WaitForDependencyAsync(
                async () =>
                {
                    await using var connection = new NpgsqlConnection(serverConnectionString);
                    await connection.OpenAsync(cancellationToken);
                },
                "PostgreSQL Server",
                logger,
                cancellationToken);

            // Then, create database if not exists
            await CreateDatabaseIfNotExistsAsync(serverConnectionString, databaseName, logger, cancellationToken);

            // Finally, wait for the specific database
            await WaitForDependencyAsync(
                async () =>
                {
                    await using var connection = new NpgsqlConnection(connectionString);
                    await connection.OpenAsync(cancellationToken);
                },
                $"PostgreSQL Database '{databaseName}'",
                logger,
                cancellationToken);
        }

        private static async Task CreateDatabaseIfNotExistsAsync(
            string serverConnectionString,
            string databaseName,
            ILogger logger,
            CancellationToken cancellationToken)
        {
            try
            {
                await using var connection = new NpgsqlConnection(serverConnectionString);
                await connection.OpenAsync(cancellationToken);

                const string checkDbQuery = "SELECT 1 FROM pg_database WHERE datname = @databaseName";
                await using var checkCommand = new NpgsqlCommand(checkDbQuery, connection);
                checkCommand.Parameters.AddWithValue("databaseName", databaseName);
                var exists = await checkCommand.ExecuteScalarAsync(cancellationToken) != null;

                if (!exists)
                {
                    logger.LogInformation("Creating database {DatabaseName}", databaseName);
                    var createDbQuery = $"CREATE DATABASE {QuoteIdentifier(databaseName)}";
                    await using var createCommand = new NpgsqlCommand(createDbQuery, connection);
                    try
                    {
                        await createCommand.ExecuteNonQueryAsync(cancellationToken);
                    }
                    catch (PostgresException ex) when (ex.SqlState is PostgresErrorCodes.DuplicateDatabase or PostgresErrorCodes.UniqueViolation)
                    {
                        // Another replica may have finished between the lookup and CREATE.
                        // Only accept that race if the requested database actually exists.
                        if (await checkCommand.ExecuteScalarAsync(cancellationToken) is null)
                            throw;
                    }
                    logger.LogInformation("Database {DatabaseName} is present", databaseName);
                }
                else
                {
                    logger.LogInformation("Database {DatabaseName} already exists", databaseName);
                }
            }
            catch (Exception ex)
            {
                logger.LogError(ex, "Failed to create database {DatabaseName}", databaseName);
                throw;
            }
        }

        private static string QuoteIdentifier(string identifier)
        {
            return "\"" + identifier.Replace("\"", "\"\"", StringComparison.Ordinal) + "\"";
        }

        public static Task WaitForRedisAsync(
            IConnectionMultiplexer connection,
            ILogger logger,
            CancellationToken cancellationToken)
        {
            // The service owns this reconnecting multiplexer. Construction can succeed
            // offline, so require a reply on its configured database before declaring readiness.
            return WaitForDependencyAsync(async () =>
            {
                if (!connection.IsConnected)
                    throw new InvalidOperationException("Redis is disconnected.");
                await connection.GetDatabase().PingAsync().WaitAsync(cancellationToken);
            }, "Redis", logger, cancellationToken);
        }

        public static async Task WaitForRabbitMqAsync(
            Func<Task> testConnection,
            ILogger logger,
            CancellationToken cancellationToken)
        {
            await WaitForDependencyAsync(
                testConnection,
                "RabbitMQ",
                logger,
                cancellationToken);
        }

        private static async Task WaitForDependencyAsync(
            Func<Task> testConnection,
            string dependencyName,
            ILogger logger,
            CancellationToken cancellationToken)
        {
            var stopwatch = Stopwatch.StartNew();
            int attempt = 0;

            while (attempt < MaxRetries)
            {
                cancellationToken.ThrowIfCancellationRequested();
                try
                {
                    logger.LogInformation($"⏳ Attempt {attempt + 1}/{MaxRetries}: Checking {dependencyName}...");
                    await testConnection();
                    stopwatch.Stop();
                    logger.LogInformation($"✅ {dependencyName} is ready! Connected in {stopwatch.ElapsedMilliseconds}ms");
                    return;
                }
                catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
                {
                    throw;
                }
                catch (Exception ex)
                {
                    attempt++;
                    if (attempt >= MaxRetries)
                    {
                        logger.LogError(ex, $"❌ Failed to connect to {dependencyName} after {MaxRetries} attempts");
                        throw new InvalidOperationException($"{dependencyName} is not available", ex);
                    }
                    logger.LogWarning($"⚠️ {dependencyName} not ready yet. Retrying in {DelayMs}ms...");
                    await Task.Delay(DelayMs, cancellationToken);
                }
            }
        }
    }
}
