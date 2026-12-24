using Grpc.Core;

namespace Planora.UnitTests.Shared;

internal sealed class FakeServerCallContext : ServerCallContext
{
    private readonly CancellationToken _cancellationToken;

    internal FakeServerCallContext(CancellationToken cancellationToken = default)
    {
        _cancellationToken = cancellationToken;
    }

    internal Metadata? ResponseHeaders { get; private set; }

    protected override string MethodCore => "FakeMethod";
    protected override string HostCore => "localhost";
    protected override DateTime DeadlineCore => DateTime.MaxValue;
    protected override Metadata RequestHeadersCore { get; } = [];
    protected override CancellationToken CancellationTokenCore => _cancellationToken;
    protected override Metadata ResponseTrailersCore { get; } = [];
    protected override Status StatusCore { get; set; }
    protected override WriteOptions? WriteOptionsCore { get; set; }
    protected override AuthContext AuthContextCore =>
        new(null, new Dictionary<string, List<AuthProperty>>());
    protected override string PeerCore => "127.0.0.1";

    protected override Task WriteResponseHeadersAsyncCore(Metadata responseHeaders)
    {
        ResponseHeaders = [.. responseHeaders];
        return Task.CompletedTask;
    }

    protected override ContextPropagationToken CreatePropagationTokenCore(ContextPropagationOptions? options) =>
        throw new NotSupportedException("FakeServerCallContext does not support call propagation.");
}
