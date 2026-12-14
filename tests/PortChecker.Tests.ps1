#requires -Version 5.1
# Standalone synthetic tests. No launcher, real socket, process query or termination.
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$modulePath = Join-Path $PSScriptRoot '../scripts/PortChecker.psm1'
$module = Import-Module $modulePath -Force -PassThru
$root = Split-Path $module.ModuleBase -Parent
$checks = 0
$failures = 0

function Check([string]$Label, [scriptblock]$Run) {
    $script:checks++
    try {
        & $Run
        Write-Host "PASS $Label"
    } catch {
        $script:failures++
        Write-Host "FAIL $Label - $_"
    }
}

function Expect($Actual, $Expected) {
    if ($Actual -ne $Expected) { throw "expected '$Expected', got '$Actual'" }
}

$fixture = @{
    Free = $false; Probes = 0; ReleaseOn = 0
    IPv4 = @(); IPv6 = @(); ExitV6 = 0; Change = $false; Reads = 0
    Process = $null; Cim = $null
}
& $module {
    param($Data)
    $script:fixture = $Data
    function script:Test-PortFree {
        param($Port)
        $fixture.Probes++
        return $fixture.Free -or ($fixture.ReleaseOn -gt 0 -and $fixture.Probes -ge $fixture.ReleaseOn)
    }
    function script:netstat.exe {
        $script:LASTEXITCODE = 0
        if ($args -contains 'TCPv6') {
            $script:LASTEXITCODE = $fixture.ExitV6
            return $fixture.IPv6
        }
        $fixture.Reads++
        if ($fixture.Change -and $fixture.Reads -gt 1) { return ' TCP  0.0.0.0:5100  0.0.0.0:0  LISTENING  202' }
        return $fixture.IPv4
    }
    function script:Get-Process { param($Id, $ErrorAction) return $fixture.Process }
    function script:Get-CimInstance {
        param($ClassName, $Filter, $ErrorAction)
        if ($Filter -eq 'ProcessId = 101') { return $fixture.Cim }
        return $null
    }
} $fixture

# Reproduce only the two callers' decisions, including Continue and discarded output.
function Assert-StartupBlocked([string]$Caller, [string]$Detail) {
    $ErrorActionPreference = 'Continue'
    try {
        if ($Caller -eq 'Local') {
            if (-not (Wait-PortFree -Port 5100 -ServiceName 'todo-api' -TimeoutSeconds 0)) {
                if ($null -ne (Get-PortOwner -Port 5100 -RepoRoot $root)) {
                    throw 'Caller rejected known owner after false'
                }
            }
        } else {
            $null = Wait-PortFree -Port 5100 -ServiceName 'todo-api' -TimeoutSeconds 0
        }
    } catch [TimeoutException] {
        if ($_.Exception.Message -notmatch '5100' -or $_.Exception.Message -notmatch 'todo-api' -or
            $_.Exception.Message -notmatch $Detail) { throw "incomplete timeout: $_" }
        return
    }
    throw "$Caller proceeded without a successful probe"
}

Check 'Local cannot continue after missing owner' { Assert-StartupBlocked Local 'unknown' }
Check 'Docker cannot discard failure' { Assert-StartupBlocked Docker 'unknown' }
Check 'assertion rejects occupied port without PID' {
    Expect (Assert-PortsFree @(@{ Port = 5100; ServiceName = 'todo-api' })) $false
}
Check 'last probe observes release' {
    $fixture.Probes = 0
    $fixture.ReleaseOn = 2
    try {
        Expect (Wait-PortFree -Port 5100 -TimeoutSeconds 1) $true
        Expect $fixture.Probes 2
    } finally { $fixture.ReleaseOn = 0 }
}
Check 'zero wait takes one real decision' {
    $fixture.Probes = 0
    $fixture.Free = $true
    try {
        Expect (Wait-PortFree -Port 5100 -TimeoutSeconds 0) $true
        Expect $fixture.Probes 1
    } finally { $fixture.Free = $false }
}

$listen = ' TCP  0.0.0.0:5100  0.0.0.0:0  LISTENING  101'
$connected = ' TCP  127.0.0.1:5100  127.0.0.1:1200  ESTABLISHED  101'
$fixture.IPv4 = @($listen)
$fixture.Process = [pscustomobject]@{ Id = 101; ProcessName = 'node'; Path = 'C:\Tools\node.exe' }
$fixture.Cim = [pscustomobject]@{
    ProcessId = 101; ParentProcessId = 0; ExecutablePath = 'C:\Tools\node.exe'
    CommandLine = 'node.exe "C:\Other\server.js"'
}
Check 'known PID appears in timeout diagnostics' { Assert-StartupBlocked Docker '101' }
Check 'no checkout supplied never authorizes node' { Expect (Get-PortOwner 5100).IsPlanora $false }
Check 'checkout in arbitrary argument is not an entry point' {
    $fixture.Cim.CommandLine = 'node.exe "C:\Other\server.js" --log "' + $root + '\log"'
    Expect (Get-PortOwner 5100 -RepoRoot $root).IsPlanora $false
}
Check 'sibling checkout with shared prefix is foreign' {
    $fixture.Cim.CommandLine = 'node.exe "' + $root + '-copy\frontend\node_modules\next\dist\bin\next"'
    Expect (Get-PortOwner 5100 -RepoRoot $root).IsPlanora $false
}
Check 'directory traversal cannot escape checkout' {
    $fixture.Cim.CommandLine = 'node.exe "' + $root + '\..\Other\frontend\node_modules\next\dist\bin\next"'
    Expect (Get-PortOwner 5100 -RepoRoot $root).IsPlanora $false
}
$fixture.Cim.CommandLine = 'node.exe "' + $root + '\frontend\node_modules\next\dist\bin\next" dev'
Check 'explicit Next entry point in this checkout' {
    Expect (Get-PortOwner 5100 -RepoRoot "$root\").IsPlanora $true
}
Check 'broader parent directory cannot grant ownership' {
    Expect (Get-PortOwner 5100 -RepoRoot (Split-Path $root -Parent)).IsPlanora $false
}
Check 'CIM unavailable fails closed' {
    $saved = $fixture.Cim
    try {
        $fixture.Cim = $null
        Expect (Get-PortOwner 5100 -RepoRoot $root).IsPlanora $false
    } finally { $fixture.Cim = $saved }
}
Check 'connected row alone never authorizes cleanup' {
    $fixture.IPv4 = @($connected)
    $owner = Get-PortOwner 5100 -RepoRoot $root
    Expect ($null -ne $owner -and $owner.IsPlanora) $false
}
Check 'same PID on both families is a single owner' {
    $fixture.IPv4 = @($connected, $listen)
    $fixture.IPv6 = @(' TCP  [::]:5100  [::]:0  LOCALIZED  101')
    Expect (Get-PortOwner 5100 -RepoRoot $root).IsPlanora $true
}
Check 'distinct IPv4 and IPv6 owners cannot authorize cleanup' {
    $fixture.IPv6 = @(' TCP  [::]:5100  [::]:0  LOCALIZED  202')
    $owner = Get-PortOwner 5100 -RepoRoot $root
    Expect ($null -ne $owner -and $owner.IsPlanora) $false
}
Check 'partial netstat failure cannot authorize cleanup' {
    $fixture.IPv6 = @()
    $fixture.ExitV6 = 1
    $owner = Get-PortOwner 5100 -RepoRoot $root
    Expect ($null -ne $owner -and $owner.IsPlanora) $false
}
Check 'changed listener revokes the initial classification' {
    $fixture.ExitV6 = 0
    $fixture.Reads = 0
    $fixture.Change = $true
    try { Expect (Get-PortOwner 5100 -RepoRoot $root).IsPlanora $false }
    finally { $fixture.Change = $false }
}
Check 'dotnet launch project in checkout' {
    $fixture.Cim.ExecutablePath = 'C:\Program Files\dotnet\dotnet.exe'
    $fixture.Process.Path = $fixture.Cim.ExecutablePath
    $fixture.Cim.CommandLine = '"C:\Program Files\dotnet\dotnet.exe" run --project "' + $root + '\Services\TodoApi\Planora.Todo.Api\Planora.Todo.Api.csproj" -c Debug'
    Expect (Get-PortOwner 5100 -RepoRoot $root).IsPlanora $true
}
Check 'foreign dotnet project with checkout log argument' {
    $fixture.Cim.CommandLine = 'dotnet run --project C:\Other\App.csproj --log "' + $root + '\log"'
    Expect (Get-PortOwner 5100 -RepoRoot $root).IsPlanora $false
}
Check 'direct service executable in checkout' {
    $fixture.Cim.ExecutablePath = "$root\Services\TodoApi\Planora.Todo.Api\bin\Debug\net10.0\Planora.Todo.Api.exe"
    $fixture.Process.Path = $fixture.Cim.ExecutablePath
    Expect (Get-PortOwner 5100 -RepoRoot $root).IsPlanora $true
}
Check 'CIM and process disagree on executable' {
    $fixture.Process.Path = 'C:\Other\app.exe'
    Expect (Get-PortOwner 5100 -RepoRoot $root).IsPlanora $false
}
Check 'unrelated tool in checkout cannot authorize cleanup' {
    $fixture.Cim.ExecutablePath = "$root\tools\other.exe"
    $fixture.Process.Path = $fixture.Cim.ExecutablePath
    Expect (Get-PortOwner 5100 -RepoRoot $root).IsPlanora $false
}
Remove-Module $module

# Reimport the original Test-PortFree, replacing only its OS boundaries.
$module = Import-Module $modulePath -Force -PassThru
$socket = @{ Listeners = @(); FailTable = $false; FailFamily = ''; Starts = 0; Stops = 0 }
& $module {
    param($Data)
    if ((Get-Command Test-PortFree).Definition -notmatch 'New-PortProbeListener') {
        throw 'Refusing to run socket tests without a synthetic listener factory'
    }
    $script:socket = $Data
    function script:Get-ListeningTcpPorts {
        param([switch]$RequireSnapshot)
        if ($RequireSnapshot -and $socket.FailTable) { throw 'mock table unavailable' }
        return $socket.Listeners
    }
    function script:New-PortProbeListener {
        param($Address, $Port)
        $probe = [pscustomobject]@{ ExclusiveAddressUse = $false; Family = $Address.AddressFamily; Data = $socket }
        $probe | Add-Member ScriptMethod Start {
            if (-not $this.ExclusiveAddressUse) { throw 'exclusive bind required' }
            $this.Data.Starts++
            if ($this.Data.FailFamily -eq $this.Family.ToString()) { throw 'synthetic bind failure' }
        }
        $probe | Add-Member ScriptMethod Stop { $this.Data.Stops++ }
        return $probe
    }
    function script:Get-TcpPortOwnerTable { return @{} }
} $socket
Check 'unavailable listener snapshot blocks before any bind' {
    $socket.FailTable = $true
    Expect (Test-PortFree 5100) $false
    Expect $socket.Starts 0
}
Check 'IPv6 listener blocks even if IPv4 is free' {
    $socket.FailTable = $false
    $socket.Listeners = @([pscustomobject]@{ Address = '::'; Port = 5100 })
    Expect (Test-PortFree 5100) $false
    Expect $socket.Starts 0
}
Check 'failed exclusive IPv6 bind plus unknown owner blocks startup' {
    $socket.Listeners = @()
    $socket.FailFamily = 'InterNetworkV6'
    Assert-StartupBlocked Local 'unknown'
    Expect $socket.Starts 2
    Expect $socket.Stops 2
}
Check 'exclusive probes succeed and release both families' {
    $socket.Starts = 0
    $socket.Stops = 0
    $socket.FailFamily = ''
    Expect (Wait-PortFree 5100 -TimeoutSeconds 0) $true
    Expect $socket.Starts 2
    Expect $socket.Stops 2
}
Remove-Module $module

# OPS-016 proposal only. Compare synthetic records, never read .pids or touch a process.
function Test-RecordedIdentity($Record, $Current) {
    foreach ($key in 'Checkout', 'Service', 'RunId', 'ProcessId', 'StartTicks', 'Image') {
        if (-not $Record[$key] -or $Record[$key] -ne $Current[$key]) { return $false }
    }
    return $true
}
$record = @{
    Checkout = $root; Service = 'todo-api'; RunId = 'synthetic-run'
    ProcessId = 101; StartTicks = 123456789L; Image = 'C:\Tools\powershell.exe'
}
Check 'OPS-016 model accepts a matching wrapper identity' {
    Expect (Test-RecordedIdentity $record ($record.Clone())) $true
}
Check 'OPS-016 model rejects legacy numeric records' {
    Expect (Test-RecordedIdentity @{ ProcessId = 101 } $record) $false
}
foreach ($key in $record.Keys) {
    Check "OPS-016 model rejects changed $key" {
        $current = $record.Clone()
        $current[$key] = if ($key -in @('ProcessId', 'StartTicks')) { $record[$key] + 1 } else { 'different' }
        Expect (Test-RecordedIdentity $record $current) $false
    }
}
Write-Host "$($PSVersionTable.PSVersion): $($checks - $failures)/$checks passed"
if ($failures) { throw "$failures checks failed" }
