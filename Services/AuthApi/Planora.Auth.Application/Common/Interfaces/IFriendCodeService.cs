namespace Planora.Auth.Application.Common.Interfaces;

public sealed record IssuedFriendCode(Guid Version, string Image, DateTimeOffset ExpiresAtUtc);
public sealed record FriendCodePreview(string DisplayName, string Proof);
public interface IFriendCodeRenderer
{
    string Render(string link);
}

public interface IFriendCodeService
{
    Task<IssuedFriendCode?> IssueAsync(Guid owner, CancellationToken token);
    Task RevokeAsync(Guid owner, Guid version, CancellationToken token);
    Task<FriendCodePreview?> PreviewAsync(Guid viewer, string session, string code, CancellationToken token);
    Task<bool> SendAsync(Guid viewer, string session, string code, string proof, CancellationToken token);
}
