<#
.SYNOPSIS
    HTTP health checks for the Planora launchers (Windows PowerShell 5.1 and Core).

.DESCRIPTION
    /health is the ASP.NET aggregate, normally plain text. A degraded aggregate
    can still be ready for traffic. The batch check verifies /health/ready in
    that case and reports both launch status and AggregateStatus. The frontend
    serves the Planora landing page instead of an ASP.NET health endpoint.
#>

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

function Get-ProbeStatus {
    param($Response, [bool]$Frontend)

    if ([int]$Response.StatusCode -ne 200) { return 'Unhealthy' }
    # GetAsync buffers the whole response, including the body, before completing.
    $body = $Response.Content.ReadAsStringAsync().GetAwaiter().GetResult().Trim()
    if ($Frontend) {
        if ($body -match '(?is)<title\b[^>]*>\s*Planora\b[^<]*</title>') { return 'Healthy' }
        return 'Unhealthy'
    }

    # Also accept the JSON form documented by older versions of the module.
    if ($body.StartsWith('{')) {
        if (-not $body.EndsWith('}')) { return 'Unhealthy' }
        try {
            $json = ConvertFrom-Json -InputObject $body -ErrorAction Stop
            if ($json.status -isnot [string]) { return 'Unhealthy' }
            $body = $json.status
        } catch { return 'Unhealthy' }
    }
    switch ($body) {
        'Healthy'  { return 'Healthy' }
        'Degraded' { return 'Degraded' }
        default    { return 'Unhealthy' }
    }
}

function New-ProbeState {
    param($Service, [long]$OverallMs, [bool]$Snapshot)

    $timeout = 60
    if ($Snapshot) {
        $timeout = 3
    } elseif ($Service -is [System.Collections.IDictionary]) {
        if ($Service.Contains('Timeout')) { $timeout = [int]$Service.Timeout }
    } elseif ($Service.PSObject.Properties['Timeout']) {
        $timeout = [int]$Service.Timeout
    }

    $url = $null
    $valid = [uri]::TryCreate([string]$Service.HealthUrl, [UriKind]::Absolute, [ref]$url) -and
        $url.Scheme -in @('http', 'https')
    [pscustomobject]@{
        Url           = $url
        Frontend      = $valid -and $Service.Name -eq 'frontend' -and $url.AbsolutePath -eq '/'
        Deadline      = [Math]::Min($OverallMs, [long]$timeout * 1000)
        NextAt        = 0
        Started       = 0
        Request       = $null
        Cancel        = $null
        CheckingReady = $false
        Done          = -not $valid
        Result        = [pscustomobject]@{
            ServiceName     = $Service.Name
            Status          = if ($valid) { 'Timeout' } else { 'Unreachable' }
            AggregateStatus = $null
            StatusCode      = 0
            ResponseTime    = 0
            Attempts        = 0
            Error           = if (-not $valid) { 'HealthUrl must be an absolute HTTP(S) URL.' }
        }
    }
}

function Receive-Probe {
    param($State, $Clock, [bool]$Snapshot, [bool]$Batch)

    $result = $State.Result
    $response = $null
    try {
        $response = $State.Request.GetAwaiter().GetResult()
        $result.StatusCode = [int]$response.StatusCode
        $status = Get-ProbeStatus $response $State.Frontend
        $result.Error = if ($status -ne 'Healthy') { "HTTP $($result.StatusCode) ($status)" }
    } catch {
        $result.StatusCode = 0
        $result.Error = $_.Exception.GetBaseException().Message
        $status = 'Unreachable'
    } finally {
        if ($null -ne $response) { $response.Dispose() }
        $State.Cancel.Dispose()
        $State.Cancel = $null
        $State.Request = $null
    }

    $now = $Clock.ElapsedMilliseconds
    $result.ResponseTime = $now - $State.Started
    if ($now -ge $State.Deadline) { return }

    $aggregate = $State.Url.AbsolutePath.TrimEnd('/') -eq '/health'
    if ($aggregate -and -not $State.CheckingReady) {
        $result.AggregateStatus = $status
        # Healthy already covers every ready-tagged check. Degraded does not
        # tell us whether it is safe to start (e.g. an unavailable broker).
        if ($Batch -and $status -eq 'Degraded') {
            $State.CheckingReady = $true
            $State.NextAt = $now
            return
        }
    }

    if ($Snapshot -or $status -eq 'Healthy' -or ($status -eq 'Degraded' -and -not $Batch)) {
        $result.Status = $status
        $State.Done = $true
        return
    }

    $State.CheckingReady = $false
    $backoff = [Math]::Min(8.0, [Math]::Pow(2, $result.Attempts - 1))
    $State.NextAt = $now + [long]($backoff * 1000)
}

function Invoke-HealthPoll {
    param([array]$Services, [int]$OverallTimeoutSeconds, [switch]$Snapshot, [switch]$Batch)

    # One monotonic origin for setup, concurrent requests, retries and sleeps.
    # Async HTTP works in both editions without a PowerShell job per service.
    $clock = [Diagnostics.Stopwatch]::StartNew()
    $nextNotice = 10000L
    $overallMs = [long]$OverallTimeoutSeconds * 1000
    $states = @(foreach ($service in $Services) {
        New-ProbeState $service $overallMs $Snapshot
    })

    if (-not ('System.Net.Http.HttpClient' -as [type])) { Add-Type -AssemblyName System.Net.Http }
    $handler = [System.Net.Http.HttpClientHandler]::new()
    $handler.AllowAutoRedirect = $false
    $handler.UseCookies = $false
    $client = [System.Net.Http.HttpClient]::new($handler)
    try {
        $client.Timeout = [TimeSpan]::FromSeconds(5)
        do {
            $pending = [Collections.Generic.List[System.Threading.Tasks.Task]]::new()
            $wakeAt = $overallMs
            $active = 0
            foreach ($state in $states) {
                if ($state.Done) { continue }
                $result = $state.Result
                if ($null -ne $state.Request -and $state.Request.IsCompleted) {
                    Receive-Probe $state $clock $Snapshot $Batch
                    if ($state.Done) { continue }
                }

                $now = $clock.ElapsedMilliseconds
                if ($now -ge $state.Deadline) {
                    $state.Done = $true
                    if ($Snapshot) { $result.Status = 'Unreachable' }
                    if ($null -ne $state.Request) { $result.ResponseTime = $now - $state.Started }
                    $detail = if ($result.Error) { " Last probe: $($result.Error)" } else { '' }
                    $result.Error = "Health check deadline reached.$detail"
                    continue
                }

                if ($null -eq $state.Request -and $now -ge $state.NextAt) {
                    $target = $state.Url
                    if ($state.CheckingReady) {
                        $builder = [UriBuilder]::new($target)
                        $builder.Path = '/health/ready'
                        $target = $builder.Uri
                    }
                    $state.Started = $clock.ElapsedMilliseconds
                    $remaining = $state.Deadline - $state.Started
                    if ($remaining -le 0) {
                        $state.NextAt = $state.Deadline
                    } else {
                        if (-not $state.CheckingReady) { $result.Attempts++ }
                        $result.StatusCode = 0
                        $result.Error = $null
                        $state.Cancel = [Threading.CancellationTokenSource]::new()
                        $state.Cancel.CancelAfter([int][Math]::Min(5000L, $remaining))
                        $state.Request = $client.GetAsync($target, $state.Cancel.Token)
                    }
                }

                $active++
                $wakeAt = [Math]::Min($wakeAt, $state.Deadline)
                if ($null -ne $state.Request) {
                    $pending.Add($state.Request)
                } else {
                    $wakeAt = [Math]::Min($wakeAt, [long]$state.NextAt)
                }
            }

            if ($active -eq 0) { break }
            # A production Next build can outlast all seven API checks. Keep
            # the terminal live without changing the poll or printing URLs.
            if ($Batch -and $clock.ElapsedMilliseconds -ge $nextNotice) {
                $waiting = foreach ($probe in $states) {
                    if (-not $probe.Done) { $probe.Result.ServiceName }
                }
                Write-Host ("    [{0}s] Waiting for: {1}" -f [int]$clock.Elapsed.TotalSeconds, ($waiting -join ', '))
                $nextNotice = $clock.ElapsedMilliseconds + 10000L
            }
            if ($Batch) { $wakeAt = [Math]::Min($wakeAt, $nextNotice) }
            $waitMs = [int][Math]::Min(5000L, $wakeAt - $clock.ElapsedMilliseconds)
            if ($waitMs -gt 0) {
                if ($pending.Count -gt 0) {
                    $null = [System.Threading.Tasks.Task]::WaitAny($pending.ToArray(), $waitMs)
                } else {
                    Start-Sleep -Milliseconds $waitMs
                }
            }
        } while ($true)
    } finally {
        $client.Dispose()
        foreach ($state in $states) {
            if ($null -ne $state.Cancel) { $state.Cancel.Dispose() }
        }
    }

    foreach ($state in $states) { $state.Result }
}

function Test-ServiceHealth {
    <#
    .SYNOPSIS
        Poll with 1/2/4/8 second backoff. Return Healthy, Degraded or Timeout.
        An invalid URL returns Unreachable without starting a request.
    #>
    param(
        [Parameter(Mandatory)][string]$ServiceName,
        [Parameter(Mandatory)][string]$HealthUrl,
        [int]$TimeoutSeconds = 60
    )

    $service = @{ Name = $ServiceName; HealthUrl = $HealthUrl; Timeout = $TimeoutSeconds }
    $result = Invoke-HealthPoll -Services @($service) -OverallTimeoutSeconds $TimeoutSeconds
    if ($result.Status -eq 'Timeout') {
        Write-Warning "[HealthChecker] '$ServiceName' timed out after $TimeoutSeconds seconds. $($result.Error)"
    }
    return $result
}

function Test-AllServicesHealthy {
    <#
    .SYNOPSIS
        Check services concurrently. Status indicates launch readiness.
    .PARAMETER Services
        Array of hashtables or objects with Name, HealthUrl and optional Timeout
        in seconds (default 60). Zero expires immediately.
    .PARAMETER OverallTimeoutSeconds
        Maximum total budget in seconds, including retries (default 120).
    .OUTPUTS
        One result per service in input order. AggregateStatus retains the last
        /health state even when /health/ready allows startup with Degraded.
    #>
    param(
        [Parameter(Mandatory)][array]$Services,
        [int]$OverallTimeoutSeconds = 120
    )

    $results = @(Invoke-HealthPoll -Services $Services -OverallTimeoutSeconds $OverallTimeoutSeconds -Batch)
    Write-Host '  Service Health Summary' -ForegroundColor Cyan
    foreach ($r in ($results | Sort-Object ServiceName)) {
        $label = "$($r.ServiceName)  $($r.Status)  $($r.ResponseTime)ms"
        if ($r.AggregateStatus -eq 'Degraded') {
            $label += '  (aggregate: Degraded)'
        }
        if ($r.Status -ne 'Healthy') {
            Write-Host "  [FAIL] $label  $($r.Error)" -ForegroundColor Red
        } elseif ($r.AggregateStatus -eq 'Degraded') {
            Write-Host "  [WARN] $label" -ForegroundColor Yellow
        } else {
            Write-Host "  [OK]   $label" -ForegroundColor Green
        }
    }
    return $results
}

function Get-ServiceStatus {
    <#
    .SYNOPSIS
        Probe each URL once, with a three-second budget. Return Healthy,
        Degraded, Unhealthy or Unreachable for each service.
    #>
    param([Parameter(Mandatory)][array]$Services)

    Invoke-HealthPoll -Services $Services -OverallTimeoutSeconds 3 -Snapshot
}

Export-ModuleMember -Function 'Test-ServiceHealth', 'Test-AllServicesHealthy', 'Get-ServiceStatus'
