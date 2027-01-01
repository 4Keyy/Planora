<#
.SYNOPSIS
    Track this checkout's host services. A PID is diagnostic, never authority.
.DESCRIPTION
    The launcher retains one Windows job handle per service. Assign the waiting
    wrapper before it can spawn dotnet/npm. Children inherit job membership.
    Closing the last handle also cleans up an interrupted launcher.
#>
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$script:checkout = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$script:services = @('planora-mcp', 'frontend', 'api-gateway', 'realtime-api', 'messaging-api',
    'collaboration-api', 'todo-api', 'category-api', 'auth-api')
$script:owned = @{}

# Windows PowerShell 5.1 does not expose process-tree handles. Keep the native
# boundary small: no PID-based process opening or termination here.
function Initialize-JobApi {
    if ('Planora.LauncherJobs' -as [type]) { return }
    Add-Type -TypeDefinition @'
using System;
using System.ComponentModel;
using System.Runtime.InteropServices;
using System.Text;
using Microsoft.Win32.SafeHandles;

namespace Planora {
    public static class LauncherJobs {
        const uint Query = 4, Terminate = 8, KillOnClose = 0x2000;
        [StructLayout(LayoutKind.Sequential)]
        struct Limits {
            public long PerProcess, PerJob;
            public uint Flags;
            public UIntPtr MinWorkingSet, MaxWorkingSet;
            public uint ProcessLimit;
            public UIntPtr Affinity;
            public uint Priority, Scheduling;
        }
        [StructLayout(LayoutKind.Sequential)]
        struct ExtendedLimits {
            public Limits Basic;
            public ulong ReadOps, WriteOps, OtherOps, ReadBytes, WriteBytes, OtherBytes;
            public UIntPtr ProcessMemory, JobMemory, PeakProcess, PeakJob;
        }
        [StructLayout(LayoutKind.Sequential)]
        struct Accounting {
            public long User, Kernel, PeriodUser, PeriodKernel;
            public uint Faults, Total, Active, Terminated;
        }
        [DllImport("kernel32.dll", CharSet=CharSet.Unicode, SetLastError=true)]
        static extern SafeFileHandle CreateJobObject(IntPtr security, string name);
        [DllImport("kernel32.dll", CharSet=CharSet.Unicode, SetLastError=true)]
        static extern SafeFileHandle OpenJobObject(uint access, bool inherit, string name);
        [DllImport("kernel32.dll", SetLastError=true)]
        static extern bool SetInformationJobObject(SafeFileHandle job, int kind, ref ExtendedLimits data, int size);
        [DllImport("kernel32.dll", SetLastError=true)]
        static extern bool QueryInformationJobObject(SafeFileHandle job, int kind, out Accounting data, int size, IntPtr needed);
        [DllImport("kernel32.dll", SetLastError=true)]
        static extern bool AssignProcessToJobObject(SafeFileHandle job, IntPtr process);
        [DllImport("kernel32.dll", SetLastError=true)]
        static extern bool TerminateJobObject(SafeFileHandle job, uint exitCode);
        [DllImport("kernel32.dll", CharSet=CharSet.Unicode, SetLastError=true)]
        static extern bool QueryFullProcessImageName(IntPtr process, uint flags, StringBuilder image, ref uint size);

        public static string ImagePath(IntPtr process) {
            // The process handle is valid before the loader publishes its module list.
            var path = new StringBuilder(32768);
            uint size = (uint)path.Capacity;
            if (!QueryFullProcessImageName(process, 0, path, ref size)) throw new Win32Exception();
            return path.ToString();
        }

        public static SafeFileHandle Create(string name, IntPtr wrapper) {
            var job = CreateJobObject(IntPtr.Zero, name);
            int error = Marshal.GetLastWin32Error();
            try {
                if (job.IsInvalid || error == 183) throw new Win32Exception(error);
                var limits = new ExtendedLimits();
                limits.Basic.Flags = KillOnClose;
                if (!SetInformationJobObject(job, 9, ref limits, Marshal.SizeOf(limits)) ||
                    !AssignProcessToJobObject(job, wrapper)) throw new Win32Exception();
                return job;
            } catch { job.Dispose(); throw; }
        }
        public static SafeFileHandle Open(string name) {
            var job = OpenJobObject(Query | Terminate, false, name);
            int error = Marshal.GetLastWin32Error();
            if (!job.IsInvalid) return job;
            job.Dispose();
            if (error == 2) return null; // ERROR_FILE_NOT_FOUND only
            throw new Win32Exception(error);
        }
        public static uint Count(SafeFileHandle job) {
            Accounting data;
            if (!QueryInformationJobObject(job, 1, out data, Marshal.SizeOf(typeof(Accounting)), IntPtr.Zero))
                throw new Win32Exception();
            return data.Active;
        }
        public static void Stop(SafeFileHandle job) {
            if (!TerminateJobObject(job, 1)) throw new Win32Exception();
        }
    }
}
'@
}

function Get-PidDirectory { Join-Path $script:checkout '.pids' }

function Get-PidFilePath([string]$ServiceName) {
    if ($ServiceName -cnotin $script:services) { throw 'Unknown Planora service.' }
    Join-Path (Get-PidDirectory) "$ServiceName.pid"
}

function Initialize-PidDirectory {
    $dir = [IO.Directory]::CreateDirectory((Get-PidDirectory))
    if ($dir.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'Refusing redirected PID directory.' }
}

function Enter-PidLock {
    Initialize-PidDirectory
    $path = Join-Path (Get-PidDirectory) '.manager.pid.lock'
    # A competing launcher must retry rather than act on an obsolete record.
    return [IO.File]::Open($path, 'OpenOrCreate', 'ReadWrite', 'None')
}

function Get-JobName($Record) {
    # Recompute from the whole identity. Never open a job name supplied by a file.
    $parts = @($Record.Checkout.ToUpperInvariant(), $Record.Mode, $Record.Service,
        $Record.RunId, $Record.ProcessId, $Record.StartTicks, $Record.Image)
    $sha = [Security.Cryptography.SHA256]::Create()
    try {
        $hash = $sha.ComputeHash([Text.Encoding]::UTF8.GetBytes(($parts -join [char]0)))
        return 'Global\Planora-' + [BitConverter]::ToString($hash).Replace('-', '')
    } finally { $sha.Dispose() }
}

function Assert-ServiceRecord($Record, [string]$ServiceName) {
    # Avoid PowerShell's array comparisons and implicit string/number conversions
    # when consuming JSON. Only the canonical job name may reach OpenJobObject.
    if ($Record -isnot [pscustomobject] -or ($Record.Version -isnot [int] -and $Record.Version -isnot [long]) -or
        $Record.Version -ne 1 -or $Record.Service -isnot [string] -or
        -not $Record.Service.Equals($ServiceName, [StringComparison]::Ordinal) -or
        $Record.Checkout -isnot [string] -or -not $Record.Checkout.Equals($script:checkout, [StringComparison]::OrdinalIgnoreCase) -or
        $Record.Mode -isnot [string] -or $Record.Mode -cnotin @('Local', 'Docker') -or
        ($Record.Mode -eq 'Docker' -and $ServiceName -ne 'frontend') -or
        $Record.RunId -isnot [string] -or $Record.RunId -cnotmatch '\A[a-f0-9]{32}\z' -or
        ($Record.ProcessId -isnot [int] -and $Record.ProcessId -isnot [long]) -or [int]$Record.ProcessId -le 4 -or
        $Record.StartTicks -isnot [long] -or $Record.StartTicks -le 0 -or
        $Record.Image -isnot [string] -or $Record.Image -notmatch '\A[A-Z]:\\.+\\powershell\.exe\z' -or
        $Record.Group -isnot [string] -or -not $Record.Group.Equals((Get-JobName $Record), [StringComparison]::Ordinal)) {
        throw "Invalid or foreign PID record for '$ServiceName'."
    }
}

function Read-ServiceRecord([string]$ServiceName) {
    $path = Get-PidFilePath $ServiceName
    try { $attributes = [IO.File]::GetAttributes($path) }
    catch [IO.FileNotFoundException] { return $null }
    catch [IO.DirectoryNotFoundException] { return $null }
    if ($attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'Refusing redirected PID record.' }
    $json = [IO.File]::ReadAllText($path).Trim()
    if (-not $json.StartsWith('{')) {
        throw "Unverified legacy PID for '$ServiceName'. Inspect the old launcher and archive the record manually."
    }
    try { $record = ConvertFrom-Json -InputObject $json -ErrorAction Stop }
    catch { throw "Unreadable PID record for '$ServiceName'." }
    Assert-ServiceRecord $record $ServiceName
    return $record
}

function Read-ServicePid {
    param([Parameter(Mandatory)][string]$ServiceName)
    $record = Read-ServiceRecord $ServiceName
    if ($null -ne $record) { return [int]$record.ProcessId }
}

function Write-ServicePid($Record) {
    $path = Get-PidFilePath $Record.Service
    $temp = "$path.$($Record.RunId).tmp"
    $stream = [IO.File]::Open($temp, 'CreateNew', 'Write', 'None')
    try {
        try {
            $bytes = [Text.Encoding]::UTF8.GetBytes(($Record | ConvertTo-Json -Compress))
            $stream.Write($bytes, 0, $bytes.Length)
            $stream.Flush($true)
        } finally { $stream.Dispose() }
        [IO.File]::Move($temp, $path)
    } finally { if ([IO.File]::Exists($temp)) { [IO.File]::Delete($temp) } }
}

function New-WrapperStartInfo($Command, $WorkingDirectory, $ServiceName) {
    $psi = [Diagnostics.ProcessStartInfo]::new()
    # A 32-bit launcher on 64-bit Windows has its System32 access redirected.
    # Select the actual system directory so the handle and launch path agree.
    $system = if ([Environment]::Is64BitOperatingSystem -and -not [Environment]::Is64BitProcess) {
        [Environment]::GetFolderPath([Environment+SpecialFolder]::SystemX86)
    } else { [Environment]::SystemDirectory }
    $psi.FileName = Join-Path $system 'WindowsPowerShell\v1.0\powershell.exe'
    $psi.WorkingDirectory = $WorkingDirectory
    $psi.UseShellExecute = $false
    $psi.CreateNoWindow = $true
    $psi.RedirectStandardInput = $true
    if ($ServiceName -eq 'planora-mcp') {
        # The local MCP process uses the public gateway. Do not pass backend
        # connection strings, service credentials or runtime injection options.
        $psi.EnvironmentVariables.Clear()
        foreach ($name in @('SystemRoot','windir','ComSpec','TEMP','TMP','USERPROFILE','LOCALAPPDATA',
                'APPDATA','ProgramData','ProgramFiles','ProgramFiles(x86)','OS','PROCESSOR_ARCHITECTURE','NUMBER_OF_PROCESSORS')) {
            $value = [Environment]::GetEnvironmentVariable($name)
            if ($value) { $psi.EnvironmentVariables[$name] = $value }
        }
        $psi.EnvironmentVariables['Path'] = "$system;$env:SystemRoot;$([IO.Path]::GetDirectoryName($psi.FileName))"
    }
    # cmd.exe drops inherited variables over 8191 characters. Leave room for
    # npm to prepend node_modules\.bin directories inside the frontend job.
    $pathLimit = 6144
    if ($ServiceName -eq 'frontend' -and ([string]$env:Path).Length -gt $pathLimit) {
        $required = @([Environment]::SystemDirectory, $env:SystemRoot, [IO.Path]::GetDirectoryName($psi.FileName))
        foreach ($tool in 'node.exe', 'npm.cmd', 'git.exe') {
            $app = Get-Command $tool -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
            if ($app) { $required += [IO.Path]::GetDirectoryName($app.Source) }
        }
        $paths = [Collections.Generic.List[string]]::new()
        $length = 0
        foreach ($part in ($required + ($env:Path -split ';'))) {
            if ([string]::IsNullOrWhiteSpace($part) -or $paths -contains $part -or
                $length + $part.Length + 1 -gt $pathLimit) { continue }
            $paths.Add($part)
            $length += $part.Length + 1
        }
        $psi.EnvironmentVariables['PATH'] = $paths -join ';'
    }
    # One byte avoids console code pages/BOMs. EOF, read errors and a failed
    # assignment cannot fall through to the workload. Preserve nested quotes.
    # Encoded Windows PowerShell writes module-loading progress as CLIXML to the
    # parent's stderr. Keep real errors visible without polluting the launch log.
    $gate = "if ([Console]::OpenStandardInput().ReadByte() -eq 1) { `$ProgressPreference = 'SilentlyContinue'; $Command } else { exit 1 }"
    $psi.Arguments = '-NoLogo -NoProfile -NonInteractive -EncodedCommand ' +
        [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($gate))
    return $psi
}

function New-ServiceWrapper($StartInfo) { [Diagnostics.Process]::Start($StartInfo) }

function Get-WrapperImage($Wrapper) { [Planora.LauncherJobs]::ImagePath($Wrapper.Handle) }

function New-ServiceGroup($Name, $Wrapper) {
    [Planora.LauncherJobs]::Create($Name, $Wrapper.Handle)
}
function Open-ServiceGroup($Name) {
    Initialize-JobApi
    [Planora.LauncherJobs]::Open($Name)
}
function Get-GroupCount($Group) { [Planora.LauncherJobs]::Count($Group) }
function Stop-ServiceGroup($Group) { [Planora.LauncherJobs]::Stop($Group) }

function Start-TrackedService {
    param(
        [Parameter(Mandatory)][string]$ServiceName,
        [Parameter(Mandatory)][ValidateSet('Local', 'Docker')][string]$Mode,
        [Parameter(Mandatory)][ValidatePattern('^[a-f0-9]{32}$')][string]$RunId,
        [Parameter(Mandatory)][string]$Command,
        [Parameter(Mandatory)][string]$WorkingDirectory
    )
    $lock = Enter-PidLock
    $wrapper = $null
    $group = $null
    try {
        if ($null -ne (Read-ServiceRecord $ServiceName) -or $script:owned.ContainsKey($ServiceName)) {
            throw "Already tracked: $ServiceName"
        }
        Initialize-JobApi
        $startInfo = New-WrapperStartInfo $Command $WorkingDirectory $ServiceName
        $wrapper = New-ServiceWrapper $startInfo
        $image = Get-WrapperImage $wrapper
        if (-not [string]::Equals($image, $startInfo.FileName, [StringComparison]::OrdinalIgnoreCase)) {
            throw "Cannot verify the Windows PowerShell executable for '$ServiceName'."
        }
        $record = [pscustomobject]@{
            Version = 1
            Checkout = $script:checkout
            Mode = $Mode
            Service = $ServiceName
            RunId = $RunId
            ProcessId = $wrapper.Id
            StartTicks = $wrapper.StartTime.ToUniversalTime().Ticks
            Image = $image
            Group = ''
        }
        $record.Group = Get-JobName $record
        Assert-ServiceRecord $record $ServiceName
        $group = New-ServiceGroup $record.Group $wrapper
        if ($null -eq $group) { throw 'Missing job handle.' }
        Write-ServicePid $record
        $current = Read-ServiceRecord $ServiceName
        if ($null -eq $current -or $current.Group -cne $record.Group) { throw 'PID record changed during startup.' }
        $wrapper.StandardInput.BaseStream.WriteByte(1)
        $wrapper.StandardInput.BaseStream.Flush()
        $script:owned[$ServiceName] = @{ Record = $record; Handle = $group }
        $group = $null
        return $record.ProcessId
    } finally {
        try {
            if ($null -ne $group) { $group.Dispose() }
            if ($null -ne $wrapper) {
                try { $wrapper.StandardInput.Close() } finally { $wrapper.Dispose() }
            }
        } finally { $lock.Dispose() }
    }
}

function Test-GroupActive($Group) {
    $count = Get-GroupCount $Group
    if (($count -isnot [uint32] -and $count -isnot [int]) -or $count -lt 0) {
        throw 'Cannot confirm job membership count.'
    }
    return $count -gt 0
}

function Stop-RecordedService($ServiceName, $Mode, $RunId, $Force, $GracePeriodSeconds) {
    $group = $null
    try {
        $record = Read-ServiceRecord $ServiceName
        $localJob = $script:owned[$ServiceName]
        if ($null -ne $localJob -and ($null -eq $record -or $record.Group -cne $localJob.Record.Group)) {
            # A separate -Stop may already have drained our job. A lost
            # record alone is not evidence that the original tree exited.
            if (Test-GroupActive $localJob.Handle) { return 'Failed' }
            $localJob.Handle.Dispose()
            $script:owned.Remove($ServiceName)
        }
        if ($null -eq $record) { return 'NotFound' }
        if (($Mode -and $Mode -ne $record.Mode) -or ($RunId -and $RunId -ne $record.RunId)) {
            return 'Skipped'
        }
        $group = Open-ServiceGroup $record.Group
        if ($null -eq $group -and $script:owned.ContainsKey($ServiceName)) { return 'Failed' }
        if ($null -ne $group -and (Test-GroupActive $group)) {
            if (-not $Force) { return 'Failed' }
            $current = Read-ServiceRecord $ServiceName
            if ($null -eq $current -or $current.Group -cne $record.Group) { return 'Failed' }
            Stop-ServiceGroup $group
            $watch = [Diagnostics.Stopwatch]::StartNew()
            while (Test-GroupActive $group) {
                if ($watch.Elapsed.TotalSeconds -ge $GracePeriodSeconds) { return 'Failed' }
                Start-Sleep -Milliseconds 100
            }
        }

        # A missing kill-on-close job is already gone. Access denied throws.
        $current = Read-ServiceRecord $ServiceName
        if ($null -eq $current -or $current.Group -cne $record.Group) { return 'Failed' }
        [IO.File]::Delete((Get-PidFilePath $ServiceName))
        if ($script:owned.ContainsKey($ServiceName)) {
            $script:owned[$ServiceName].Handle.Dispose()
            $script:owned.Remove($ServiceName)
        }
        if ($null -eq $group) { return 'NotFound' }
        return 'Stopped'
    } finally {
        if ($null -ne $group) { $group.Dispose() }
    }
}

function Stop-AllServices {
    param(
        [switch]$Force, [int]$GracePeriodSeconds = 10, [switch]$Quiet,
        [string[]]$ServiceNames = $script:services,
        [string]$Mode, [string]$RunId
    )
    $results = @{}
    # Hold the same checkout lock for the entire batch so another start
    # cannot publish a new generation between two services being stopped.
    try { $lock = Enter-PidLock } catch {
        Write-Warning "[PidManager] Cannot lock PID directory: $($_.Exception.Message)"
        foreach ($service in $ServiceNames) { $results[$service] = 'Failed' }
        return $results
    }
    try {
        foreach ($service in $ServiceNames) {
            try {
                $results[$service] = Stop-RecordedService $service $Mode $RunId $Force $GracePeriodSeconds
            } catch {
                Write-Warning "[PidManager] Cannot verify shutdown of '$service': $($_.Exception.Message)"
                $results[$service] = 'Failed'
            }
            if ($results[$service] -eq 'Failed' -and -not $Quiet) {
                Write-Warning "[PidManager] '$service' shutdown incomplete. Inspect the launcher and PID record before retrying."
            }
        }
    } finally { $lock.Dispose() }
    return $results
}

function Stop-LauncherServices {
    param([Parameter(Mandatory)][string[]]$ServiceNames, [string]$Mode, [string]$RunId)
    $results = Stop-AllServices -ServiceNames $ServiceNames -Mode $Mode -RunId $RunId -Force -GracePeriodSeconds 8
    foreach ($service in $ServiceNames) {
        if ($results[$service] -notin @('NotFound', 'Stopped', 'Skipped')) { return $false }
    }
    return $true
}

function Stop-ServiceByPid {
    param([Parameter(Mandatory)][string]$ServiceName, [switch]$Force,
        [int]$GracePeriodSeconds = 10, [switch]$Quiet)
    $result = Stop-AllServices -ServiceNames @($ServiceName) -Force:$Force -GracePeriodSeconds $GracePeriodSeconds -Quiet:$Quiet
    return $result[$ServiceName] -eq 'Stopped'
}

function Get-RunningServices {
    foreach ($service in $script:services) {
        $record = Read-ServiceRecord $service
        if ($null -eq $record) { continue }
        $group = Open-ServiceGroup $record.Group
        try {
            [pscustomobject]@{
                ServiceName = $service
                Pid = $record.ProcessId
                ProcessName = [IO.Path]::GetFileNameWithoutExtension($record.Image)
                IsAlive = $null -ne $group -and (Test-GroupActive $group)
            }
        } finally { if ($null -ne $group) { $group.Dispose() } }
    }
}

Export-ModuleMember -Function 'Initialize-PidDirectory', 'Start-TrackedService', 'Read-ServicePid',
    'Stop-ServiceByPid', 'Stop-AllServices', 'Stop-LauncherServices', 'Get-RunningServices'
