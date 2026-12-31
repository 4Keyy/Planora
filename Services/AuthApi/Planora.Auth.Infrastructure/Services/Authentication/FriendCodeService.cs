using System.Data;
using Microsoft.AspNetCore.DataProtection;
using Planora.Auth.Application.Common.Options;
using Planora.Auth.Domain.Enums;
using Planora.Auth.Infrastructure.Persistence.Configurations;
using QRCoder;

namespace Planora.Auth.Infrastructure.Services.Authentication;

public sealed class FriendCodeRenderer : IFriendCodeRenderer
{
    public string Render(string link)
    {
        using var generator = new QRCodeGenerator();
        using var data = generator.CreateQrCode(link, QRCodeGenerator.ECCLevel.Q);
        using var png = new PngByteQRCode(data);
        return "data:image/png;base64," + Convert.ToBase64String(png.GetGraphic(6));
    }
}

public sealed class FriendCodeService(
    AuthDbContext db, IDataProtectionProvider keys, IOptions<FrontendOptions> frontend,
    IFriendCodeRenderer renderer, TimeProvider? clock = null) : IFriendCodeService
{
    private DateTimeOffset Now => (clock ?? TimeProvider.System).GetUtcNow();
    private IQueryable<User> Eligible => db.Users.AsNoTracking()
        .Where(u => u.IsEmailVerified && u.Status == UserStatus.Active && !u.IsDeleted);

    public async Task<IssuedFriendCode?> IssueAsync(Guid owner, CancellationToken token)
    {
        if (!Uri.TryCreate(frontend.Value.GetNormalizedBaseUrl(), UriKind.Absolute, out var origin)
            || (origin.Scheme != Uri.UriSchemeHttps && !(origin.IsLoopback && origin.Scheme == Uri.UriSchemeHttp))
            || origin.UserInfo.Length != 0 || origin.Query.Length != 0 || origin.Fragment.Length != 0
            || origin.AbsolutePath != "/" || !await Eligible.AnyAsync(u => u.Id == owner, token)) return null;

        var code = Base64UrlEncoder.Encode(RandomNumberGenerator.GetBytes(32));
        var digest = Digest(code);
        var version = Guid.NewGuid();
        var expires = Now.AddMinutes(5);
        var image = renderer.Render(origin.GetLeftPart(UriPartial.Authority) + "/connect#" + code);
        await db.Database.ExecuteSqlInterpolatedAsync($"""
            INSERT INTO "FriendCodes" ("OwnerId", "Version", "Digest", "ExpiresAtUtc")
            VALUES ({owner}, {version}, {digest}, {expires})
            ON CONFLICT ("OwnerId") DO UPDATE SET
                "Version" = EXCLUDED."Version", "Digest" = EXCLUDED."Digest", "ExpiresAtUtc" = EXCLUDED."ExpiresAtUtc"
            """, token);
        return new(version, image, expires);
    }

    public async Task RevokeAsync(Guid owner, Guid version, CancellationToken token) =>
        await db.Set<FriendCode>().Where(c => c.OwnerId == owner && c.Version == version).ExecuteDeleteAsync(token);

    public async Task<FriendCodePreview?> PreviewAsync(Guid viewer, string session, string code, CancellationToken token)
    {
        var pass = await FindAsync(viewer, code, token);
        if (pass is null || string.IsNullOrEmpty(session)) return null;
        var name = await ReadNameAsync(viewer, pass, token);
        return name is null ? null : new(name, Protector(viewer, session, pass).Protect(name));
    }

    public async Task<bool> SendAsync(Guid viewer, string session, string code, string proof, CancellationToken token)
    {
        var pass = await FindAsync(viewer, code, token);
        if (pass is null || string.IsNullOrEmpty(session) || string.IsNullOrEmpty(proof) || proof.Length > 2048) return false;
        string expectedName;
        try { expectedName = Protector(viewer, session, pass).Unprotect(proof); }
        catch (CryptographicException) { return false; }
        catch (FormatException) { return false; }

        var request = Friendship.Create(viewer, pass.OwnerId);
        var lockName = FriendshipRepository.PairLock(viewer, pass.OwnerId);
        try
        {
            return await db.Database.CreateExecutionStrategy().ExecuteInTransactionAsync(
                db, async (context, ct) =>
                {
                    await context.Database.ExecuteSqlInterpolatedAsync(
                        $"SELECT pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended({lockName}, 0))", ct);
                    // Lock the version too. Independent pairs can race for the same scan.
                    var locked = await context.Set<FriendCode>().FromSqlInterpolated(
                        $"""SELECT * FROM "FriendCodes" WHERE "OwnerId" = {pass.OwnerId} FOR UPDATE""")
                        .AsNoTracking().ToListAsync(ct);
                    if (locked.Count != 1 || locked[0].Version != pass.Version || locked[0].ExpiresAtUtc <= Now)
                        return false;
                    if (await ReadNameAsync(viewer, pass, ct) != expectedName) return false;
                    if (await context.Set<FriendCode>().Where(c => c.OwnerId == pass.OwnerId && c.Version == pass.Version)
                            .ExecuteDeleteAsync(ct) != 1) return false;
                    context.Friendships.Add(request);
                    await context.SaveChangesAsync(acceptAllChangesOnSuccess: false, ct);
                    return true;
                },
                (context, ct) => context.Friendships.IgnoreQueryFilters().AnyAsync(f => f.Id == request.Id, ct),
                IsolationLevel.ReadCommitted, token);
        }
        finally { db.Entry(request).State = EntityState.Detached; }
    }

    private async Task<FriendCode?> FindAsync(Guid viewer, string code, CancellationToken token)
    {
        if (code is not { Length: 43 } || code.Any(c => !char.IsAsciiLetterOrDigit(c) && c is not '-' and not '_'))
            return null;
        var digest = Digest(code);
        var now = Now;
        return await db.Set<FriendCode>().AsNoTracking()
            .SingleOrDefaultAsync(c => c.Digest == digest && c.OwnerId != viewer && c.ExpiresAtUtc > now, token);
    }

    private Task<string?> ReadNameAsync(Guid viewer, FriendCode pass, CancellationToken token)
    {
        // Check the QR version, both accounts, contact blocks and pending requests
        // in the same PostgreSQL statement that discloses the display name.
        var owner = pass.OwnerId;
        var now = Now;
        var blocked = ContactBlock.Between(db, viewer, owner);
        var eligible = Eligible;
        return eligible.Where(target => target.Id == owner && eligible.Any(user => user.Id == viewer)
                && db.Set<FriendCode>().Any(code => code.OwnerId == owner && code.Version == pass.Version
                    && code.ExpiresAtUtc > now)
                && !blocked.Any()
                && !db.Friendships.Any(f =>
                    ((f.RequesterId == viewer && f.AddresseeId == owner) || (f.RequesterId == owner && f.AddresseeId == viewer))
                    && (f.Status == FriendshipStatus.Accepted || f.Status == FriendshipStatus.Pending)))
            .Select(target => (target.FirstName + " " + target.LastName).Trim())
            .SingleOrDefaultAsync(token);
    }

    private IDataProtector Protector(Guid viewer, string session, FriendCode pass) =>
        keys.CreateProtector("Planora.FriendCode.v1", viewer.ToString("N"), session,
            pass.OwnerId.ToString("N"), pass.Version.ToString("N"));

    private static string Digest(string code) => Convert.ToHexString(SHA256.HashData(Encoding.ASCII.GetBytes(code)));
}
