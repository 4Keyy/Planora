using System.Diagnostics;
using System.Threading.RateLimiting;

namespace Planora.BuildingBlocks.Infrastructure.Extensions;

/// <summary>
/// A queue-free fixed window. The framework reports a whole period on rejection,
/// even on the last request before reset. Keep its permit accounting and track
/// the reset with the same monotonic clock for the response metadata.
/// </summary>
internal sealed class LocalRequestWindow : ReplenishingRateLimiter
{
    private readonly Lock _gate = new();
    private readonly FixedWindowRateLimiter _limiter;
    private long _started;

    public LocalRequestWindow(int permits, TimeSpan window)
    {
        _limiter = new FixedWindowRateLimiter(new FixedWindowRateLimiterOptions
        {
            AutoReplenishment = false,
            PermitLimit = permits,
            Window = window,
            QueueLimit = 0
        });
        _started = Stopwatch.GetTimestamp();
    }

    public override TimeSpan ReplenishmentPeriod => _limiter.ReplenishmentPeriod;
    public override bool IsAutoReplenishing => false;
    public override TimeSpan? IdleDuration => _limiter.IdleDuration;
    public override RateLimiterStatistics? GetStatistics() => _limiter.GetStatistics();

    // The partition heartbeat also replenishes inactive windows for idle eviction.
    public override bool TryReplenish()
    {
        lock (_gate)
        {
            RefreshIfDue();
            return true;
        }
    }

    private TimeSpan RefreshIfDue()
    {
        var remaining = ReplenishmentPeriod - Stopwatch.GetElapsedTime(_started);
        if (remaining > TimeSpan.Zero)
            return remaining;

        _limiter.TryReplenish();
        _started = Stopwatch.GetTimestamp();
        return ReplenishmentPeriod;
    }

    protected override RateLimitLease AttemptAcquireCore(int permitCount)
    {
        lock (_gate)
        {
            // A retry can arrive after the deadline but before the next heartbeat.
            var remaining = RefreshIfDue();
            var lease = _limiter.AttemptAcquire(permitCount);
            if (lease.IsAcquired)
                return lease;

            lease.Dispose();
            return new Rejected(remaining);
        }
    }

    // No queue. RateLimiter checks cancellation before calling this method.
    protected override ValueTask<RateLimitLease> AcquireAsyncCore(int permitCount, CancellationToken cancellationToken) =>
        ValueTask.FromResult(AttemptAcquireCore(permitCount));

    protected override void Dispose(bool disposing)
    {
        if (disposing)
            _limiter.Dispose();
        base.Dispose(disposing);
    }

    private sealed class Rejected(TimeSpan remaining) : RateLimitLease
    {
        public override bool IsAcquired => false;
        public override IEnumerable<string> MetadataNames => [MetadataName.RetryAfter.Name];

        public override bool TryGetMetadata(string metadataName, out object? metadata)
        {
            metadata = metadataName == MetadataName.RetryAfter.Name ? remaining : null;
            return metadata is not null;
        }
    }
}
