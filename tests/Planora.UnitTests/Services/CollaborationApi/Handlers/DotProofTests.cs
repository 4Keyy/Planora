using System.Security.Cryptography;
using System.Text;
using Planora.Collaboration.Api.Controllers;

namespace Planora.UnitTests.Services.CollaborationApi.Handlers;

public sealed class DotProofTests
{
    [Fact]
    public void ReadsNodePublicInteropVector()
    {
        var publicKey = "-----BEGIN PUBLIC KEY-----\nMFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEOTbAjxu+00fVMeQbNz0bodVme7bh\n7TDhADnXY9aZN62i1T76kZeWFDJAUPpAOX9Q/yALOunSy3d+A45jMCYBuA==\n-----END PUBLIC KEY-----\n";
        var header = "97d798d1-60fe-4233-901f-aef99364a35a.1800000000.DTTslF5Tsoa7usv4zSyzf32Qh5A7gpkFs/qllCenmRFS9RNaPQTaP3gEXe99oFKAePly81SIiVq6L8hHOn4lUg==";
        var body = "{\"content\":\"    Готово!\\n**✓**\",\"format\":\"markdown-v1\"}";
        Assert.Equal(Guid.Parse("97d798d1-60fe-4233-901f-aef99364a35a"), DotProof.Verify(publicKey, header,
            Guid.Parse("587d375a-18f6-410d-9fdb-16141a18402f"), Guid.Parse("99061a56-b960-4b1f-bead-b0edd518b955"),
            null, body, DateTimeOffset.FromUnixTimeSeconds(1800000000)));
    }

    [Fact]
    public void ProofIsBoundToUserBranchBodyRouteAndTime()
    {
        using var key = ECDsa.Create(ECCurve.NamedCurves.nistP256);
        var pem = key.ExportSubjectPublicKeyInfoPem();
        var now = DateTimeOffset.UtcNow;
        var request = Guid.NewGuid();
        var task = Guid.NewGuid();
        var user = Guid.NewGuid();
        var body = """{"content":"Готово"}""";
        var at = now.ToUnixTimeSeconds();
        var input = $"planora.dot.v1\n{user}\n{task}\n-\n{request}\n{at}\n{body}";
        var signature = key.SignData(Encoding.UTF8.GetBytes(input), HashAlgorithmName.SHA256);
        var header = $"{request}.{at}.{Convert.ToBase64String(signature)}";
        Assert.Equal(request, DotProof.Verify(pem, header, user, task, null, body, now));
        Assert.Null(DotProof.Verify(pem, header, Guid.NewGuid(), task, null, body, now));
        Assert.Null(DotProof.Verify(pem, header, user, Guid.NewGuid(), null, body, now));
        Assert.Null(DotProof.Verify(pem, header, user, task, Guid.NewGuid(), body, now));
        Assert.Null(DotProof.Verify(pem, header, user, task, null, body + "!", now));
        Assert.Null(DotProof.Verify(pem, header, user, task, null, body, now.AddMinutes(2)));
        Assert.Null(DotProof.Verify(null, header, user, task, null, body, now));
    }
}
