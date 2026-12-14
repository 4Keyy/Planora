namespace Planora.Auth.Infrastructure.Persistence.Repositories
{
    /// <summary>
    /// Compatibility layer for callers of the old Auth base and its protected aliases.
    /// New repositories use <see cref="AuthRepository{T}"/> directly.
    /// </summary>
    [Obsolete("Derive from AuthRepository<T> to preserve root-only updates. This adapter will be removed in the release after Phase 2 T2.3 lands.")]
    public abstract class BaseRepository<T>
        : AuthRepository<T>
        where T : BaseEntity
    {
        /// <summary>
        /// Historical Auth-side handle for the DbContext. Read-only — assignment is
        /// not supported (subclasses never wrote to it, they only read).
        /// </summary>
        protected AuthDbContext _context => Context;

        /// <summary>
        /// Historical Auth-side handle for the entity DbSet. Same read-only contract
        /// as <see cref="_context"/>.
        /// </summary>
        protected DbSet<T> _dbSet => DbSet;

        protected BaseRepository(AuthDbContext context) : base(context)
        {
        }
    }
}
