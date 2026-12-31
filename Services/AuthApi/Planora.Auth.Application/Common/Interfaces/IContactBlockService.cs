namespace Planora.Auth.Application.Common.Interfaces;

public sealed record BlockedContact(Guid UserId, string DisplayName, DateTimeOffset BlockedAt);

/// <summary>Internal admission signal. Callers must never reveal someone else's block list.</summary>
public sealed class ContactUnavailableException : Exception;

public interface IContactBlockService
{
    Task<IReadOnlyList<BlockedContact>> ListAsync(Guid owner, CancellationToken token);
    Task<bool> SetAsync(Guid owner, Guid target, bool blocked, CancellationToken token);
}
