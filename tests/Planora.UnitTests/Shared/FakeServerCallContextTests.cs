using Grpc.Core;

namespace Planora.UnitTests.Shared;

public sealed class FakeServerCallContextTests
{
    [Fact]
    public void MetadataAndCancellation_AreLocalToEachCall()
    {
        using var first = new CancellationTokenSource();
        using var second = new CancellationTokenSource();
        var call = new FakeServerCallContext(first.Token);
        var other = new FakeServerCallContext(second.Token);

        call.RequestHeaders.Add("x-request", "one");
        call.ResponseTrailers.Add("x-trailer", "two");
        first.Cancel();

        Assert.Equal("one", Assert.Single(call.RequestHeaders).Value);
        Assert.Equal("two", Assert.Single(call.ResponseTrailers).Value);
        Assert.Empty(other.RequestHeaders);
        Assert.Empty(other.ResponseTrailers);
        Assert.True(call.CancellationToken.IsCancellationRequested);
        Assert.Equal(second.Token, other.CancellationToken);
        Assert.False(other.CancellationToken.IsCancellationRequested);
    }

    [Fact]
    public async Task WriteResponseHeadersAsync_CapturesTheHeadersAtWriteTimeForThisCall()
    {
        var call = new FakeServerCallContext();
        var headers = new Metadata { { "x-response", "one" } };

        await call.WriteResponseHeadersAsync(headers);
        headers.Clear();

        Assert.Equal("one", Assert.Single(call.ResponseHeaders!).Value);
        Assert.Null(new FakeServerCallContext().ResponseHeaders);
        Assert.Empty(call.ResponseTrailers);
    }

    [Fact]
    public void CreatePropagationToken_ExplicitlyRejectsUnsupportedPropagation()
    {
        Assert.Throws<NotSupportedException>(() => new FakeServerCallContext().CreatePropagationToken());
    }
}
