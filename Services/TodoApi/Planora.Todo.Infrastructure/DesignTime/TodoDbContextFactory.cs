using Planora.BuildingBlocks.Infrastructure.Configuration;

namespace Planora.Todo.Infrastructure.DesignTime
{
    internal sealed class TodoDbContextFactory : IDesignTimeDbContextFactory<TodoDbContext>
    {
        public TodoDbContext CreateDbContext(string[] args)
        {
            var basePath = Directory.GetCurrentDirectory();
            var builder = new ConfigurationBuilder()
                .SetBasePath(basePath)
                .AddJsonFile("appsettings.json", optional: true)
                .AddEnvironmentVariables();

            var configuration = builder.Build();
            var conn = ConfigurationValidator.GetRequiredDatabaseConnection(configuration, "TodoDatabase");

            var optionsBuilder = new DbContextOptionsBuilder<TodoDbContext>();
            optionsBuilder.UseNpgsql(conn);

            return new TodoDbContext(optionsBuilder.Options);
        }
    }
}
