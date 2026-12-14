<#
.SYNOPSIS
    PortChecker - TCP port availability utilities for Planora launch scripts.

.DESCRIPTION
    Uses .NET TcpListener to probe ports (more reliable than netstat/ss because
    it actually attempts to bind, confirming the OS will grant the bind).
    Also integrates with netstat to identify which process holds a port when
    it is already in use.

    Typical usage:
        Import-Module "$PSScriptRoot/PortChecker.psm1"

        if (-not (Test-PortFree -Port 5030)) {
            $owner = Get-PortOwner -Port 5030
            if ($owner) { Write-Warning "Port 5030 owned by $($owner.ProcessName) (PID $($owner.Pid))" }
        }

        Assert-PortsFree -PortList @(
            @{ Port = 5030; ServiceName = 'auth-api' },
            @{ Port = 5100; ServiceName = 'todo-api' }
        )
#>

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

# ---------------------------------------------------------------------------
#  Fast socket tables
# ---------------------------------------------------------------------------
#
# Get-NetTCPConnection is a CIM query, and on a machine with many sockets (a VPN, Docker and
# WSL adapters, thousands of connections) it took ~8.5 s per call. The launcher asked it twice
# for each of its ~13 ports, so stopping old processes sat silent for minutes and looked hung.
# These two read the same facts in milliseconds:
#
#   - Get-ListeningTcpPorts: the OS's own listener table (IPGlobalProperties, ~30 ms), every
#     address and both families - enough to answer "is anything listening on this port".
#   - Get-TcpPortOwnerTable: two netstat queries (IPv4 and IPv6) mapping port -> PID, for when
#     the owner matters. A listening row is recognised by its remote address (`0.0.0.0:0`,
#     `[::]:0`, `*:*`), not by the state column, which Windows localises.

function Get-ListeningTcpPorts {
    <#
    .SYNOPSIS
        Returns the TCP listener endpoints the OS reports right now (all addresses, IPv4 and IPv6).
    .OUTPUTS
        [System.Net.IPEndPoint[]]
    #>
    param([switch]$RequireSnapshot)
    try {
        return [System.Net.NetworkInformation.IPGlobalProperties]::GetIPGlobalProperties().GetActiveTcpListeners()
    } catch {
        if ($RequireSnapshot) { throw }
        Write-Verbose "[PortChecker] Listener table unavailable: $_"
        return @()
    }
}

function Get-TcpPortOwnerTable {
    <#
    .SYNOPSIS
        Returns unambiguous TCP listeners only. A port missing from the table
        has no verified owner. This is never evidence that it is free.
    #>
    $table = @{}
    $ambiguous = @{}
    try {
        $lines = @(& netstat.exe -ano -p TCP 2>$null)
        if ($LASTEXITCODE -ne 0) { return @{} }
        $lines += @(& netstat.exe -ano -p TCPv6 2>$null)
        if ($LASTEXITCODE -ne 0) { return @{} }
    } catch {
        Write-Verbose "[PortChecker] netstat failed: $_"
        return @{}
    }

    foreach ($line in $lines) {
        # The state column is localized. Never use an outbound connection as owner.
        if ($line -notmatch '^\s*TCP\s+(\S+):(\d+)\s+(?:0\.0\.0\.0:0|\[::\]:0|\*:\*)\s+\S+\s+(\d+)\s*$') { continue }
        $local = $Matches[1]
        $port = [int]$Matches[2]
        $ownerPid = [int]$Matches[3]
        if ($ambiguous.ContainsKey($port)) { continue }
        if ($ownerPid -le 0 -or ($table.ContainsKey($port) -and $table[$port].Pid -ne $ownerPid)) {
            $ambiguous[$port] = $true
            $table.Remove($port)
            continue
        }
        $table[$port] = @{
            Pid          = $ownerPid
            State        = 'Listen'
            LocalAddress = $local.Trim('[', ']')
        }
    }
    return $table
}

function New-PortProbeListener {
    param([System.Net.IPAddress]$Address, [int]$Port)
    return [System.Net.Sockets.TcpListener]::new($Address, $Port)
}

function Test-PortFree {
    <#
    .SYNOPSIS
        Returns $true if the given TCP port is free (not in use), $false otherwise.

    .DESCRIPTION
        Two independent checks, because either one alone lies on Windows:

          1. The OS listener table - is ANY socket already LISTENING on this port,
             on any local address and any address family?
          2. Exclusive wildcard bind probes on IPv4 (0.0.0.0) and IPv6 ([::]) - the
             OS is the final authority on whether a bind would actually be granted.

        Check 1 exists because Windows grants a second bind on the same port when the
        two sockets sit on different address families: one server on 0.0.0.0, another
        on [::]. Both then log a successful start, and whichever family the caller's
        name resolution picks decides which application answers - the symptom being
        that every request 404s inside a server that has never heard of the route.
        The old probe (a plain bind on 127.0.0.1) reported such a port as free.

        Both listeners are always released, so this function has no side effects.

    .PARAMETER Port
        TCP port number to check (1-65535).
    .OUTPUTS
        [bool]
    .EXAMPLE
        if (Test-PortFree -Port 5030) { Write-Host "Port 5030 is available" }
    #>
    param(
        [Parameter(Mandatory)][ValidateRange(1, 65535)][int]$Port
    )

    # --- Check 1: is anything already listening, on any address / family? ---
    try {
        if (@(Get-ListeningTcpPorts -RequireSnapshot | Where-Object { $_.Port -eq $Port }).Count -gt 0) { return $false }
    } catch {
        Write-Verbose "[PortChecker] Cannot verify listener table: $_"
        return $false
    }

    # --- Check 2: exclusive wildcard bind on each address family ---
    $verified = $false
    foreach ($address in @([System.Net.IPAddress]::Any, [System.Net.IPAddress]::IPv6Any)) {
        $listener = $null
        try {
            $listener = New-PortProbeListener -Address $address -Port $Port
            # SO_EXCLUSIVEADDRUSE - refuse to share the port with a socket that bound it
            # without exclusive use (Kestrel's default), so the probe can never report a
            # port as free just because the OS would let us squat next to the current owner.
            $listener.ExclusiveAddressUse = $true
            $listener.Start()
            $verified = $true
        } catch [System.Net.Sockets.SocketException] {
            # A machine with the IPv6 stack disabled cannot probe [::] at all - that is not
            # evidence the port is taken, so skip that family instead of failing the check.
            if ($_.Exception.SocketErrorCode -eq [System.Net.Sockets.SocketError]::AddressFamilyNotSupported) {
                Write-Verbose "[PortChecker] Address family $address unsupported; skipping that probe for port ${Port}."
                continue
            }
            return $false
        } catch {
            # Unexpected error - treat as occupied to fail safely
            Write-Verbose "[PortChecker] Unexpected error probing port ${Port} on ${address}: $_"
            return $false
        } finally {
            if ($null -ne $listener) {
                try { $listener.Stop() } catch {}
            }
        }
    }

    return $verified
}

function Test-ProcessUnderPath {
    <#
    .SYNOPSIS
        Checks for a recognized service entry point under this module's checkout.

    .DESCRIPTION
        Only the executable or a recognized host entry point may identify the
        checkout. Arbitrary arguments and shared ancestors are not evidence.

    .PARAMETER ProcessId
        PID to classify.
    .PARAMETER RootPath
        Absolute checkout root. A broader parent or sibling is never accepted.
    .PARAMETER ExpectedExecutablePath
        If supplied, require agreement with the process snapshot.
    .OUTPUTS
        [bool]
    #>
    param(
        [Parameter(Mandatory)][int]$ProcessId,
        [Parameter(Mandatory)][string]$RootPath,
        [string]$ExpectedExecutablePath
    )

    if ($ProcessId -le 4 -or [string]::IsNullOrWhiteSpace($RootPath)) { return $false }

    try {
        if ($RootPath -notmatch '^(?:[A-Za-z]:[\\/]|\\\\)') { return $false }
        $root = [IO.Path]::GetFullPath($RootPath).TrimEnd('\', '/')
        $checkout = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..')).TrimEnd('\', '/')
        if ($root -ne $checkout) { return $false }

        $info = Get-CimInstance Win32_Process -Filter "ProcessId = $ProcessId" -ErrorAction Stop
        if ($null -eq $info -or $info.ProcessId -ne $ProcessId -or -not $info.ExecutablePath) { return $false }
        if ($ExpectedExecutablePath -and $info.ExecutablePath -ne $ExpectedExecutablePath) { return $false }
        $candidate = $info.ExecutablePath
        $hostName = [IO.Path]::GetFileName($candidate)
        $project = $false
        if ($hostName -in @('node.exe', 'dotnet.exe')) {
            # Only the first script/assembly or the launcher's dotnet run project.
            # A checkout path in a log filename or later option is insufficient.
            $entry = '^\s*(?:"[^"]+"|[^\s"]+)\s+(?:(run\s+--project)\s+)?(?:"([^"]+)"|([^\s"]+))(?:\s|$)'
            if ($info.CommandLine -notmatch $entry) { return $false }
            $project = $Matches.ContainsKey(1)
            $candidate = if ($Matches.ContainsKey(2)) { $Matches[2] } else { $Matches[3] }
            if ($hostName -eq 'node.exe' -and $project) { return $false }
        }

        # Compare normalized components, including the directory separator.
        if ($candidate -notmatch '^(?:[A-Za-z]:[\\/]|\\\\)') { return $false }
        $path = [IO.Path]::GetFullPath($candidate)
        if (-not $path.StartsWith($root + '\', [StringComparison]::OrdinalIgnoreCase)) { return $false }
        $relative = $path.Substring($root.Length + 1)
        if ($hostName -eq 'node.exe') {
            return $relative -match '^frontend\\node_modules\\next\\dist\\(?:bin\\next|server\\lib\\start-server\.js)$'
        }
        # Only the API and gateway projects launched by Start-Planora-Local.
        # A random tool compiled in the same checkout is not a service.
        if ($relative -match '^Services\\(Auth|Category|Todo|Collaboration|Messaging|Realtime)Api\\') {
            $name = "Planora.$($Matches[1]).Api"
            $directory = "Services\$($Matches[1])Api\$name"
        } else {
            $name = 'Planora.ApiGateway'
            $directory = $name
        }
        if ($project) { return $relative -eq "$directory\$name.csproj" }
        $extension = if ($hostName -eq 'dotnet.exe') { 'dll' } else { 'exe' }
        return $relative.StartsWith("$directory\bin\", [StringComparison]::OrdinalIgnoreCase) -and
            [IO.Path]::GetFileName($relative) -eq "$name.$extension"
    } catch {
        Write-Verbose "[PortChecker] Cannot verify process $ProcessId in this checkout."
        return $false
    }
}

function Get-PortOwner {
    <#
    .SYNOPSIS
        Returns information about an unambiguous listener, or null if unknown.

    .DESCRIPTION
        IsPlanora requires an explicit checkout and a confirmed process path.
        No process name, connected socket or unknown owner can authorize cleanup.

    .PARAMETER Port
        TCP port number to inspect.
    .PARAMETER RepoRoot
        Planora repository root. Supply it so ownership is decided by provenance
        instead of by process name.
    .OUTPUTS
        [PSCustomObject] with: Port, Pid, ProcessName, ExecutablePath, IsPlanora, State
        Returns $null if no unique listener is known. ExecutablePath is
        '(unknown)' when the owning process cannot be opened (e.g. a SYSTEM process).
    .EXAMPLE
        $owner = Get-PortOwner -Port 5100
        if ($owner) { Write-Warning "Port in use by $($owner.ProcessName)" }
    #>
    param(
        [Parameter(Mandatory)][ValidateRange(1, 65535)][int]$Port,
        [string]$RepoRoot
    )

    $row = (Get-TcpPortOwnerTable)[$Port]
    if ($null -eq $row -or $row.State -ne 'Listen') { return $null }
    $ownerPid = $row.Pid
    $ownerName = '(unknown)'
    $ownerPath = '(unknown)'

    # Look up process name and, when readable, the executable that owns the port.
    # The path is what actually identifies a foreign app in a conflict message - two
    # unrelated .NET services both show up as 'dotnet' or a bare product name.
    try {
        $proc = Get-Process -Id $ownerPid -ErrorAction SilentlyContinue
        if ($null -ne $proc) {
            $ownerName = $proc.ProcessName
            try { if ($proc.Path) { $ownerPath = $proc.Path } } catch {}
        }
    } catch {}

    $isPlanora = $false
    if ($ownerPath -ne '(unknown)' -and -not [string]::IsNullOrWhiteSpace($RepoRoot) -and
        (Test-ProcessUnderPath -ProcessId $ownerPid -RootPath $RepoRoot -ExpectedExecutablePath $ownerPath)) {
        # A second snapshot can veto a stale result. It cannot make a later
        # stop-by-number atomic. The caller still needs a stable process handle.
        $current = (Get-TcpPortOwnerTable)[$Port]
        $isPlanora = $null -ne $current -and $current.State -eq 'Listen' -and $current.Pid -eq $ownerPid
    }

    return [PSCustomObject]@{
        Port           = $Port
        Pid            = $ownerPid
        ProcessName    = $ownerName
        ExecutablePath = $ownerPath
        IsPlanora      = $isPlanora
        State          = $row.State
    }
}

function Wait-PortFree {
    <#
    .SYNOPSIS
        Polls until a TCP port becomes free or the timeout expires.

    .DESCRIPTION
        Useful after calling Stop-ServiceByPid to confirm the OS has released
        the port before starting a new process on the same port.
        Polls at 1-second intervals with a progress log every 5 seconds.

    .PARAMETER Port
        TCP port to wait on.
    .PARAMETER ServiceName
        Human-readable name used in log messages.
    .PARAMETER TimeoutSeconds
        Maximum seconds to wait. Default: 30.
    .OUTPUTS
        Returns true only after a successful probe. Throws TimeoutException if
        availability cannot be confirmed, even if owner lookup fails.
    .EXAMPLE
        $null = Wait-PortFree -Port 5030 -ServiceName 'auth-api' -TimeoutSeconds 20
    #>
    param(
        [Parameter(Mandatory)][ValidateRange(1, 65535)][int]$Port,
        [string]$ServiceName = "service on port $Port",
        [ValidateRange(0, 2147483647)][int]$TimeoutSeconds = 30
    )

    $timer = [Diagnostics.Stopwatch]::StartNew()
    $budget = [long]$TimeoutSeconds * 1000
    $nextLog = 5000
    while ($true) {
        # Probe immediately and once more after the last bounded sleep.
        if (Test-PortFree -Port $Port) { return $true }
        $remaining = $budget - $timer.ElapsedMilliseconds
        if ($remaining -le 0) { break }
        if ($timer.ElapsedMilliseconds -ge $nextLog) {
            Write-Host "[PortChecker] Still waiting for port $Port ($ServiceName)..." -ForegroundColor DarkYellow
            $nextLog += 5000
        }
        Start-Sleep -Milliseconds ([int][Math]::Min(1000L, $remaining))
    }

    # Local can continue on false plus null owner. Docker discards the bool.
    # A terminating error is required for both callers. Owner data is diagnostic only.
    $detail = 'owner unknown'
    try {
        $owner = Get-PortOwner -Port $Port
        if ($null -ne $owner) {
            $detail = "$($owner.ProcessName) PID $($owner.Pid) [$($owner.ExecutablePath)]"
        }
    } catch {
        Write-Verbose "[PortChecker] Owner lookup failed for port $Port."
    }
    throw [TimeoutException]::new("[PortChecker] Cannot confirm port $Port ($ServiceName) is free after ${TimeoutSeconds}s. $detail.")
}

function Assert-PortsFree {
    <#
    .SYNOPSIS
        Checks a list of ports and reports conflicts. Returns $true only if all are free.

    .DESCRIPTION
        Iterates over an array of port descriptors. For each occupied port it
        prints a warning showing which process owns it and whether it looks like
        a stale Planora process. Suitable for a pre-flight check at the top
        of a launch script.

    .PARAMETER RepoRoot
        Planora repository root, forwarded to Get-PortOwner so the "stale Planora run"
        hint is decided by provenance rather than by process name.
    .PARAMETER PortList
        Array of hashtables/PSObjects each with mandatory 'Port' (int) and
        optional 'ServiceName' (string) keys.

        Example:
          @(
            @{ Port = 5030; ServiceName = 'auth-api' },
            @{ Port = 5100; ServiceName = 'todo-api' },
            @{ Port = 5132; ServiceName = 'api-gateway' }
          )

    .OUTPUTS
        [bool] - $true if all ports are free, $false if any conflict exists.
    .EXAMPLE
        $allFree = Assert-PortsFree -PortList @(
            @{ Port = 5030; ServiceName = 'auth-api' },
            @{ Port = 5100; ServiceName = 'todo-api' }
        )
        if (-not $allFree) { throw "Port conflict - cannot start." }
    #>
    param(
        [Parameter(Mandatory)][array]$PortList,
        [string]$RepoRoot
    )

    $conflicts = @()

    foreach ($entry in $PortList) {
        $port    = [int]$entry.Port
        $svcName = if ($entry -is [System.Collections.IDictionary] -and $entry.Contains('ServiceName')) {
            $entry.ServiceName
        } elseif ($entry.PSObject.Properties['ServiceName']) { $entry.ServiceName } else { "port $port" }

        if (-not (Test-PortFree -Port $port)) {
            $owner = if ($PSBoundParameters.ContainsKey('RepoRoot')) { Get-PortOwner -Port $port -RepoRoot $RepoRoot } else { Get-PortOwner -Port $port }
            if ($null -ne $owner) {
                $hint = if ($owner.IsPlanora) {
                    " [listener in this checkout]"
                } else {
                    " [ownership not verified]"
                }
                Write-Warning "[PortChecker] CONFLICT: Port $port ($svcName) in use by $($owner.ProcessName) (PID $($owner.Pid), $($owner.ExecutablePath))$hint"
            } else {
                Write-Warning "[PortChecker] CONFLICT: Port $port ($svcName) is occupied (owner could not be identified)."
            }
            $conflicts += $port
        } else {
            Write-Verbose "[PortChecker] OK: Port $port ($svcName) is free."
        }
    }

    $portEntries = @($PortList)

    if (@($conflicts).Count -eq 0) {
        Write-Host "[PortChecker] All $($portEntries.Count) ports are free." -ForegroundColor Green
        return $true
    }

    Write-Warning "[PortChecker] $(@($conflicts).Count) port conflict(s) detected: $($conflicts -join ', ')"
    return $false
}

Export-ModuleMember -Function @(
    'Get-ListeningTcpPorts',
    'Get-TcpPortOwnerTable',
    'Test-PortFree',
    'Test-ProcessUnderPath',
    'Get-PortOwner',
    'Wait-PortFree',
    'Assert-PortsFree'
)
