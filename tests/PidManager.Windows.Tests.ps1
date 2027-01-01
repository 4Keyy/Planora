#requires -Version 5.1
# Exercise Windows handles with idle wrappers. No Planora services or settings.
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
if ([Environment]::OSVersion.Platform -ne [PlatformID]::Win32NT) {
    throw 'This check requires Windows.'
}

$module = Import-Module (Join-Path $PSScriptRoot '../scripts/PidManager.psm1') -Force -PassThru
$run = [guid]::NewGuid().ToString('N')
$directory = Join-Path ([IO.Path]::GetTempPath()) "planora-wrapper-$run"
$services = @('planora-mcp', 'auth-api', 'category-api', 'todo-api', 'messaging-api',
    'collaboration-api', 'realtime-api', 'api-gateway', 'frontend')

try {
    # Never use the active checkout's PID directory, even for cleanup.
    [void][IO.Directory]::CreateDirectory($directory)
    & $module { param($Root) $script:checkout = $Root } $directory
    try {
        foreach ($name in $services) {
            $wrapper = Start-TrackedService -ServiceName $name -Mode Local -RunId $run `
                -WorkingDirectory $PSScriptRoot -Command '[Threading.Thread]::Sleep(45000)'
            if ($wrapper -le 4 -or (Read-ServicePid $name) -ne $wrapper) {
                throw "Missing or inconsistent record for $name."
            }
        }
        $jobs = @(Get-RunningServices)
        if ($jobs.Count -ne $services.Count -or @($jobs | Where-Object { !$_.IsAlive }).Count) {
            throw 'Not every wrapper is in a live job.'
        }
    } finally {
        $results = Stop-AllServices -ServiceNames $services -Mode Local -RunId $run -Force
    }
    foreach ($name in $services) {
        if ($results[$name] -ne 'Stopped' -or $null -ne (Read-ServicePid $name)) {
            throw "Could not verify shutdown of $name."
        }
    }
} finally {
    Remove-Module $module
    $records = Join-Path $directory '.pids'
    if ([IO.Directory]::Exists($records)) {
        [IO.File]::Delete((Join-Path $records '.manager.pid.lock'))
        [IO.Directory]::Delete($records, $false)
    }
    [IO.Directory]::Delete($directory, $false)
}
Write-Host "Verified startup and shutdown of $($services.Count) wrappers on PowerShell $($PSVersionTable.PSVersion) ($([IntPtr]::Size * 8)-bit)."
