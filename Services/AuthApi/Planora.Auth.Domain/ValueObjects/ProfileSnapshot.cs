namespace Planora.Auth.Domain.ValueObjects;

/// <summary>The editable fields compared together when saving a profile.</summary>
public sealed record ProfileSnapshot(string FirstName, string LastName, string? ProfilePictureUrl);
