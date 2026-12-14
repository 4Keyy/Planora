namespace Planora.Auth.Infrastructure.Persistence.Repositories;

/// <summary>
/// Auth updates only the root. DbSet.Update would also mark a detached user's
/// loaded refresh tokens as modified, potentially overwriting independent changes.
/// </summary>
public abstract class AuthRepository<T>(AuthDbContext context)
    : Planora.BuildingBlocks.Infrastructure.Persistence.BaseRepository<T, Guid, AuthDbContext>(context),
      IRepository<T>
    where T : BaseEntity
{
    public override void Update(T entity) => Context.Entry(entity).State = EntityState.Modified;

    public override void UpdateRange(IEnumerable<T> entities)
    {
        foreach (var entity in entities)
        {
            Context.Entry(entity).State = EntityState.Modified;
        }
    }
}
