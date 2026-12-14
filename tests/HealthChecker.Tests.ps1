#requires -Version 5.1
# Standalone regression suite. Uses only an ephemeral IPv4 loopback fixture.
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
Import-Module (Join-Path $PSScriptRoot '../scripts/HealthChecker.psm1') -Force

# Use a small TCP fixture instead of HttpListener (no URL ACL or admin rights).
# Delay the body, not just the headers, to exercise the complete HTTP read.
if (-not ('PlanoraHealthFixture' -as [type])) {
    Add-Type -TypeDefinition @'
using System;
using System.IO;
using System.Net;
using System.Net.Sockets;
using System.Text;
using System.Threading;
using System.Threading.Tasks;

public sealed class PlanoraHealthFixture : IDisposable {
    readonly TcpListener listener = new TcpListener(IPAddress.Loopback, 0);
    readonly CancellationTokenSource stop = new CancellationTokenSource();
    readonly Task accept;
    int retries;
    public string Url { get; private set; }

    public PlanoraHealthFixture() {
        listener.Start();
        Url = "http://127.0.0.1:" + ((IPEndPoint)listener.LocalEndpoint).Port;
        accept = Accept();
    }

    async Task Accept() {
        try {
            while (!stop.IsCancellationRequested) {
                var socket = await listener.AcceptTcpClientAsync().ConfigureAwait(false);
                Reply(socket, stop.Token);
            }
        } catch (ObjectDisposedException) { if (!stop.IsCancellationRequested) throw; }
          catch (SocketException) { if (!stop.IsCancellationRequested) throw; }
    }

    async void Reply(TcpClient socket, CancellationToken token) {
        using (socket) {
            try {
                var stream = socket.GetStream();
                var reader = new StreamReader(stream);
                var request = await reader.ReadLineAsync().ConfigureAwait(false);
                if (request == null) return;
                var uri = new Uri(Url + request.Split(' ')[1]);
                while (!String.IsNullOrEmpty(await reader.ReadLineAsync().ConfigureAwait(false))) {}
                var status = "200 OK";
                var body = "Healthy";
                var type = "text/plain";
                var extra = "";
                var delay = 0;
                switch (uri.Query) {
                    case "?json": body = "{\"status\":\"Healthy\"}"; break;
                    case "?bad": body = "{\"status\":\"NotHealthy\"}"; break;
                    case "?malformed": body = "{\"status\":"; break;
                    case "?unhealthy": body = "Unhealthy"; break;
                    case "?degraded": if (uri.AbsolutePath == "/health") body = "Degraded"; break;
                    case "?notready":
                        if (uri.AbsolutePath == "/health") body = "{\"status\":\"Degraded\"}";
                        else { status = "503 Unavailable"; body = "Unhealthy"; }
                        break;
                    case "?redirect": status = "302 Found"; extra = "Location: /health\r\n"; break;
                    case "?down": status = "503 Unavailable"; body = "Unhealthy"; break;
                    case "?disconnect": return;
                    case "?late": delay = 2400; break;
                    case "?slow": delay = 1400; break;
                    case "?slowready":
                        if (uri.AbsolutePath == "/health") { body = "Degraded"; delay = 600; }
                        else delay = 800;
                        break;
                    case "?retry":
                        if (Interlocked.Increment(ref retries) == 1) {
                            status = "503 Unavailable"; body = "Unhealthy";
                        }
                        break;
                    case "?other": type = "text/html"; body = "<title>Other</title>"; break;
                    case "?app": type = "text/html; charset=utf-8"; body = "<title>Planora - private shared tasks</title>"; break;
                }
                var header = "HTTP/1.1 " + status + "\r\nContent-Type: " + type +
                    "\r\nContent-Length: " + body.Length + "\r\nConnection: close\r\n" + extra + "\r\n";
                var bytes = Encoding.ASCII.GetBytes(header);
                await stream.WriteAsync(bytes, 0, bytes.Length, token).ConfigureAwait(false);
                if (delay > 0) await Task.Delay(delay, token).ConfigureAwait(false);
                bytes = Encoding.ASCII.GetBytes(body);
                await stream.WriteAsync(bytes, 0, bytes.Length, token).ConfigureAwait(false);
            } catch (IOException) {} catch (OperationCanceledException) {}
              catch (ObjectDisposedException) {} catch (SocketException) {}
        }
    }

    public void Dispose() {
        stop.Cancel();
        listener.Stop();
        accept.GetAwaiter().GetResult();
        stop.Dispose();
    }
}
'@
}

$failed = 0
$checks = 0
function Check([string]$Label, [scriptblock]$Run) {
    $script:checks++
    try {
        & $Run
        Write-Host "PASS $Label"
    } catch {
        $script:failed++
        Write-Host "FAIL $Label - $_"
    }
}

function Expect($Actual, $Expected) {
    if ($Actual -ne $Expected) { throw "expected '$Expected', got '$Actual'" }
}

$fixture = [PlanoraHealthFixture]::new()
try {
    $root = $fixture.Url
    $health = "$root/health"
    Write-Host "PowerShell $($PSVersionTable.PSVersion)"
    foreach ($case in @(
        @('plain', 'Healthy', 200), @('json', 'Healthy', 200),
        @('degraded', 'Degraded', 200), @('notready', 'Degraded', 200),
        @('unhealthy', 'Unhealthy', 200), @('bad', 'Unhealthy', 200),
        @('malformed', 'Unhealthy', 200), @('other', 'Unhealthy', 200),
        @('down', 'Unhealthy', 503), @('redirect', 'Unhealthy', 302),
        @('disconnect', 'Unreachable', 0)
    )) {
        Check "snapshot $($case[0])" {
            $row = Get-ServiceStatus @(@{ Name = 'api'; HealthUrl = "${health}?$($case[0])" })
            Expect $row.Status $case[1]
            Expect $row.StatusCode $case[2]
        }
    }

    Check 'frontend verifies the Planora landing page' {
        $rows = @(Get-ServiceStatus @(
            @{ Name = 'frontend'; HealthUrl = "$root/?app" },
            @{ Name = 'frontend'; HealthUrl = "$root/?other" }
        ))
        Expect $rows.Count 2
        Expect $rows[0].Status 'Healthy'
        Expect $rows[1].Status 'Unhealthy'
    }

    Check 'single poll preserves degraded' {
        $row = Test-ServiceHealth api "${health}?degraded" 2
        Expect $row.Status 'Degraded'
        Expect $row.Attempts 1
    }

    Check 'late HTTP 200 cannot pass the service deadline' {
        $watch = [Diagnostics.Stopwatch]::StartNew()
        $row = Test-ServiceHealth api "${health}?late" 1
        Write-Host "single elapsed=$($watch.ElapsedMilliseconds)ms"
        Expect $row.Status 'Timeout'
        Expect $row.Attempts 1
        if ($watch.ElapsedMilliseconds -gt 1900) { throw 'waited for late body' }
    }

    Check 'batch respects overall deadline without starving a fast peer' {
        $watch = [Diagnostics.Stopwatch]::StartNew()
        $rows = @(Test-AllServicesHealthy @(
            @{ Name = 'slow'; HealthUrl = "${health}?late"; Timeout = 10 },
            @{ Name = 'fast'; HealthUrl = $health; Timeout = 10 }
        ) 1)
        Write-Host "batch elapsed=$($watch.ElapsedMilliseconds)ms"
        Expect $rows.Count 2
        Expect ($rows | Where-Object ServiceName -eq slow).Status 'Timeout'
        Expect ($rows | Where-Object ServiceName -eq fast).Status 'Healthy'
        if ($watch.ElapsedMilliseconds -gt 1900) { throw 'exceeded overall budget' }
    }

    Check 'batch keeps aggregate degradation distinct from launch readiness' {
        $rows = @(Test-AllServicesHealthy @(
            @{ Name = 'broker'; HealthUrl = "${health}?degraded"; Timeout = 3 },
            @{ Name = 'db'; HealthUrl = "${health}?notready"; Timeout = 1 }
        ) 4)
        $broker = $rows | Where-Object ServiceName -eq broker
        $db = $rows | Where-Object ServiceName -eq db
        Expect $broker.Status 'Healthy'
        Expect $broker.AggregateStatus 'Degraded'
        Expect $db.Status 'Timeout'
        Expect $db.StatusCode 503
        Expect $db.AggregateStatus 'Degraded'
    }

    Check 'independent service deadlines include the readiness request' {
        $rows = @(Test-AllServicesHealthy @(
            @{ Name = 'combined'; HealthUrl = "${health}?slowready"; Timeout = 1 },
            @{ Name = 'short'; HealthUrl = "${health}?slow"; Timeout = 1 },
            @{ Name = 'long'; HealthUrl = "${health}?slow"; Timeout = 4 }
        ) 5)
        Expect $rows.Count 3
        Expect $rows[0].Status 'Timeout'
        Expect $rows[0].AggregateStatus 'Degraded'
        Expect $rows[1].Status 'Timeout'
        Expect $rows[2].Status 'Healthy'
    }

    Check 'invalid target cannot suppress other service results' {
        $rows = @(Test-AllServicesHealthy @(
            @{ Name = 'invalid'; HealthUrl = '/relative'; Timeout = 2 },
            @{ Name = 'valid'; HealthUrl = $health; Timeout = 2 }
        ) 3)
        Expect $rows.Count 2
        Expect $rows[0].Status 'Unreachable'
        Expect $rows[0].Attempts 0
        Expect $rows[1].Status 'Healthy'
    }

    Check 'zero overall budget cannot report success' {
        $row = Test-AllServicesHealthy @(@{ Name = 'api'; HealthUrl = $health; Timeout = 2 }) 0
        Expect $row.Status 'Timeout'
        Expect $row.Attempts 0
    }

    Check 'optional timeout and mixed service descriptors' {
        $rows = @(Test-AllServicesHealthy @(
            @{ Name = 'first'; HealthUrl = $health },
            [pscustomobject]@{ Name = 'second'; HealthUrl = "${health}?json" }
        ) 3)
        Expect $rows.Count 2
        Expect @($rows | Where-Object Status -eq Healthy).Count 2
    }

    Check 'zero service budget never issues a request' {
        $row = Test-AllServicesHealthy @(@{ Name = 'api'; HealthUrl = $health; Timeout = 0 }) 3
        Expect $row.Status 'Timeout'
        Expect $row.Attempts 0
    }

    Check 'retry after transient HTTP failure' {
        $row = Test-ServiceHealth api "${health}?retry" 4
        Expect $row.Status 'Healthy'
        Expect $row.Attempts 2
    }
} finally {
    $fixture.Dispose()
}
Write-Host "$($checks - $failed)/$checks checks passed"
if ($failed) { throw "$failed regression checks failed" }
