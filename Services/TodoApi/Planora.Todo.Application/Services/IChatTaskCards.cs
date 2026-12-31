namespace Planora.Todo.Application.Services;

public interface IChatTaskCards
{
    Task<IReadOnlyDictionary<Guid, string>> ResolveAsync(Guid owner, Guid friend, Guid? epoch,
        IReadOnlyList<Guid> taskIds, CancellationToken token);
}
