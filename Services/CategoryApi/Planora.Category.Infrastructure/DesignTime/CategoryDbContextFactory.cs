using Planora.BuildingBlocks.Infrastructure.Configuration;
using Planora.BuildingBlocks.Application.Messaging;

namespace Planora.Category.Infrastructure.DesignTime
{
    internal sealed class CategoryDbContextFactory : IDesignTimeDbContextFactory<CategoryDbContext>
    {
        public CategoryDbContext CreateDbContext(string[] args)
        {
            var basePath = Directory.GetCurrentDirectory();
            var builder = new ConfigurationBuilder()
                .SetBasePath(basePath)
                .AddJsonFile("appsettings.json", optional: true)
                .AddEnvironmentVariables();

            var configuration = builder.Build();
            var conn = ConfigurationValidator.GetRequiredDatabaseConnection(configuration, "CategoryDatabase");

            var optionsBuilder = new DbContextOptionsBuilder<CategoryDbContext>();
            optionsBuilder.UseNpgsql(conn);

            // Provide lightweight stub for design-time DbContext construction
            var domainDispatcher = new DesignTimeDomainEventDispatcher();

            return new CategoryDbContext(optionsBuilder.Options, domainDispatcher);
        }
    }

    internal sealed class DesignTimeDomainEventDispatcher : IDomainEventDispatcher
    {
        public Task DispatchAsync(Planora.BuildingBlocks.Domain.Interfaces.IDomainEvent domainEvent, CancellationToken cancellationToken = default)
            => Task.CompletedTask;

        public Task DispatchAsync(IEnumerable<Planora.BuildingBlocks.Domain.Interfaces.IDomainEvent> domainEvents, CancellationToken cancellationToken = default)
            => Task.CompletedTask;
    }
}
