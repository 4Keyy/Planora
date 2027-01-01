using System.Globalization;
using System.Security.Cryptography;
using System.Text;

namespace Planora.Collaboration.Api.Controllers;

public static class DotProof
{
    // Sign the exact JSON element, not a second serialization of the bound DTO.
    public static Guid? Verify(string? publicKey, string header, Guid userId,
        Guid taskId, Guid? commentId, string json, DateTimeOffset now)
    {
        if (string.IsNullOrWhiteSpace(publicKey) || userId == Guid.Empty || header.Length > 200)
            return null;
        // Collaboration only needs the public SPKI. Never accept a signing key here.
        var pem = publicKey.AsSpan().Trim();
        if (!PemEncoding.TryFind(pem, out var fields) || !pem[fields.Label].SequenceEqual("PUBLIC KEY") ||
            pem[fields.Location].Length != pem.Length)
            return null;
        var parts = header.Split('.');
        if (parts.Length != 3 || !Guid.TryParseExact(parts[0], "D", out var requestId) ||
            requestId == Guid.Empty || !long.TryParse(parts[1], NumberStyles.None,
                CultureInfo.InvariantCulture, out var seconds) ||
            seconds < now.ToUnixTimeSeconds() - 60 || seconds > now.ToUnixTimeSeconds() + 15)
            return null;
        Span<byte> signature = stackalloc byte[64];
        if (!Convert.TryFromBase64String(parts[2], signature, out var size) || size != 64)
            return null;
        var signed = string.Join('\n', "planora.dot.v1", userId.ToString("D"),
            taskId.ToString("D"), commentId?.ToString("D") ?? "-", requestId.ToString("D"), parts[1], json);
        try
        {
            using var key = ECDsa.Create();
            key.ImportFromPem(pem);
            return key.ExportParameters(false).Curve.Oid.Value == ECCurve.NamedCurves.nistP256.Oid.Value &&
                   key.VerifyData(Encoding.UTF8.GetBytes(signed), signature, HashAlgorithmName.SHA256,
                       DSASignatureFormat.IeeeP1363FixedFieldConcatenation) ? requestId : null;
        }
        catch (Exception ex) when (ex is CryptographicException or ArgumentException)
        {
            return null;
        }
    }
}
