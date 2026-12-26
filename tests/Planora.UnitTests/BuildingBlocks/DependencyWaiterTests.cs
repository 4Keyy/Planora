using System.Reflection;
using Microsoft.Extensions.Logging.Abstractions;
using Npgsql;
using Planora.BuildingBlocks.Infrastructure.Resilience;
using Planora.UnitTests.BuildingBlocks.Retention.Postgres;

namespace Planora.UnitTests.BuildingBlocks;

public sealed class DependencyWaiterTests
{
    [Theory]
    [InlineData(null)]
    [InlineData("")]
    [InlineData("Host=127.0.0.1;Port=1;Username=fixture")]
    [InlineData("Host=127.0.0.1;Port=1;Database=\"   \"")]
    public async Task MissingDatabaseName_FailsBeforeOpeningTheServer(string? connectionString)
    {
        await Assert.ThrowsAsync<InvalidOperationException>(() =>
            DependencyWaiter.WaitForPostgresWithDatabaseCreationAsync(connectionString, NullLogger.Instance, CancellationToken.None));
    }

    [Fact]
    public async Task InvalidName_FailsBeforeTruncationOrLoggingConnectionDetails()
    {
        foreach (var name in new[] { new string('Я', 32), "line\nbreak" })
        {
            var settings = new NpgsqlConnectionStringBuilder
            {
                Host = "127.0.0.1", Port = 1, Database = name, Password = "fixture-only"
            };
            var error = await Assert.ThrowsAsync<InvalidOperationException>(() =>
                DependencyWaiter.WaitForPostgresWithDatabaseCreationAsync(settings.ConnectionString, NullLogger.Instance, CancellationToken.None));
            Assert.DoesNotContain("fixture-only", error.Message);
        }
    }

    [PostgresFact]
    public async Task ConcurrentStartup_CreatesOnlyTheConfiguredDatabaseAndCanReconnect()
    {
        var target = new NpgsqlConnectionStringBuilder(Environment.GetEnvironmentVariable(PostgresFactAttribute.Variable))
        {
            Database = $"Planora \"Я\";{Guid.NewGuid():N}", Pooling = false
        };
        var admin = new NpgsqlConnectionStringBuilder(target.ConnectionString) { Database = "postgres" };
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(30));
        var token = timeout.Token;
        await using var connection = new NpgsqlConnection(admin.ConnectionString);
        await connection.OpenAsync(token);
        Task StartAsync(CancellationToken ct) =>
            DependencyWaiter.WaitForPostgresWithDatabaseCreationAsync(target.ConnectionString, NullLogger.Instance, ct);

        try
        {
            await Assert.ThrowsAnyAsync<OperationCanceledException>(() => StartAsync(new CancellationToken(true)));
            await Task.WhenAll(StartAsync(token), StartAsync(token), StartAsync(token));
            await StartAsync(token);
            await using var actual = new NpgsqlConnection(target.ConnectionString);
            await actual.OpenAsync(token);
            await using var check = new NpgsqlCommand("SELECT current_database()", actual);
            Assert.Equal(target.Database, await check.ExecuteScalarAsync(token));
        }
        finally
        {
            using var identifiers = new NpgsqlCommandBuilder();
            await using var drop = new NpgsqlCommand($"DROP DATABASE IF EXISTS {identifiers.QuoteIdentifier(target.Database)}", connection);
            await drop.ExecuteNonQueryAsync();
        }
    }

    [Fact]
    [Trait("TestType", "Unit")]
    [Trait("TestType", "Regression")]
    public void QuoteIdentifier_ShouldEscapeEmbeddedQuotes()
    {
        var method = typeof(DependencyWaiter).GetMethod(
            "QuoteIdentifier",
            BindingFlags.NonPublic | BindingFlags.Static);

        Assert.NotNull(method);
        var quoted = method!.Invoke(null, ["tenant\"db"]);

        Assert.Equal("\"tenant\"\"db\"", quoted);
    }
}
