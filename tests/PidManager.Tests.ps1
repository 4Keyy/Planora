#requires -Version 5.1
# Standalone, synthetic fixtures only. Only selected AST fragments enter the
# disposable scripts. No env import, preflight, real process or Docker call.
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
$module = Import-Module (Join-Path $root 'scripts/PidManager.psm1') -PassThru -Force
$dir = Join-Path ([IO.Path]::GetTempPath()) ('planora-pid-tests-' + [guid]::NewGuid().ToString('N'))
$null = [IO.Directory]::CreateDirectory($dir)
$count = 0
$failed = 0

function Check([string]$Label, [scriptblock]$Body) {
    $script:count++
    try { & $Body; Write-Host "PASS $Label" }
    catch { $script:failed++; Write-Host "FAIL $Label - $_ at $($_.InvocationInfo.ScriptLineNumber)" }
}

function Expect($Actual, $Expected) {
    if ($Actual -is [array] -or $null -eq $Actual -or $Actual -ne $Expected) {
        throw "expected '$Expected', got '$Actual'"
    }
}

function Read-LauncherAst($Name) {
    $tokens = $null
    $errors = $null
    $file = Join-Path $root "Start-Planora-$Name.ps1"
    $ast = [Management.Automation.Language.Parser]::ParseFile($file, [ref]$tokens, [ref]$errors)
    if ($errors.Count) { throw $errors[0] }
    return $ast
}
function Get-FunctionText($Ast, $Name) {
    $fn = $Ast.Find({ param($n)
        $n -is [Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -eq $Name
    }, $false)
    if (-not $fn) { throw "Missing function $Name" }
    return $fn.Extent.Text
}

try {
    $localAst = Read-LauncherAst Local
    $dockerAst = Read-LauncherAst Docker
    $state = @{ Directory = $dir; Actions = 0; PidActions = 0; Launches = @() }
    & $module {
        param($Data)
        $script:fixture = $Data
        function script:Get-PidDirectory { $fixture.Directory }
        function script:Get-Process {
            $fake = [pscustomobject]@{ HasExited = $false; State = $fixture }
            $fake | Add-Member ScriptMethod CloseMainWindow { $this.State.PidActions++ }
            return $fake
        }
        function script:Stop-Process { $fixture.PidActions++ }
    } $state

    $path = Join-Path $dir 'frontend.pid'
    Check 'legacy numeric record cannot target a reused PID' {
        [IO.File]::WriteAllText($path, '101')
        $result = Stop-AllServices -Force -GracePeriodSeconds 0
        Expect $state.PidActions 0
        Expect $result.frontend 'Failed'
        Expect ([IO.File]::ReadAllText($path)) '101'
    }


    # Compile the interop declarations in each edition. No kernel API is invoked.
    Check 'native declarations compile' {
        & $module { Initialize-JobApi }
        $api = 'Planora.LauncherJobs' -as [type]
        Expect ($null -ne $api) $true
        if ([IntPtr]::Size -eq 8) {
            # JOBOBJECT_BASIC_ACCOUNTING_INFORMATION and EXTENDED_LIMIT_INFORMATION (x64).
            $accounting = $api.GetNestedType('Accounting', 'NonPublic')
            $limits = $api.GetNestedType('ExtendedLimits', 'NonPublic')
            Expect ([Runtime.InteropServices.Marshal]::SizeOf([type]$accounting)) 48
            Expect ([Runtime.InteropServices.Marshal]::SizeOf([type]$limits)) 144
        }
    }
    $state.Active = [uint32]1
    $state.Open = 'found'
    $state.Terminate = 'ok'
    $state.Assignment = 'ok'
    $state.Subscribe = $null
    $state.Started = $false
    $state.Opened = ''
    $state.Path = $path
    $state.ReplaceOnOpen = $null
    $state.Handle = $null
    $state.Trees = $null
    $state.LoaderReady = $true
    $state.ImageOverride = $null
    & $module {
        param($Data)
        $script:fixture = $Data
        function script:New-ServiceWrapper {
            param($StartInfo)
            $fixture.Launches += $StartInfo
            $stream = [pscustomobject]@{ State = $fixture }
            $stream | Add-Member ScriptMethod WriteByte {
                param($value)
                if ($value -ne 1 -or -not [IO.File]::Exists($this.State.Path)) {
                    throw 'wrapper released before publishing the record'
                }
                if (([IO.File]::ReadAllText($this.State.Path) | ConvertFrom-Json).Group -ne $this.State.Created) {
                    throw 'job not assigned'
                }
                $this.State.Started = $true
            }
            $stream | Add-Member ScriptMethod Flush {}
            $inputPipe = [pscustomobject]@{ BaseStream = $stream }
            $inputPipe | Add-Member ScriptMethod Close {}
            $wrapper = [pscustomobject]@{
                Id = 101
                MainModule = @{ FileName = $(if ($fixture.LoaderReady) { $StartInfo.FileName }) }
                ProcessImage = $StartInfo.FileName
                StartTime = [datetime]::new(638372512345678901L, [DateTimeKind]::Utc)
                StandardInput = $inputPipe
            }
            $wrapper | Add-Member ScriptMethod Dispose {}
            return $wrapper
        }
        function script:Get-WrapperImage($Wrapper) {
            if ($null -ne $fixture.ImageOverride) { return $fixture.ImageOverride }
            return $Wrapper.ProcessImage
        }
        function script:New-ServiceGroup {
            param($Name, $Wrapper)
            if ($fixture.Assignment -eq 'denied') { throw 'synthetic job assignment refused' }
            $fixture.Created = $Name
            $fixture.Retained = [IO.MemoryStream]::new()
            return $fixture.Retained
        }
        function script:Open-ServiceGroup {
            param($Name)
            $fixture.Opened = $Name
            if ($fixture.Trees) {
                if (-not $fixture.Trees.ContainsKey($Name)) { return $null }
                $fixture.Active = $fixture.Trees[$Name].Count
            }
            if ($fixture.Open -eq 'denied') { throw 'synthetic access denied' }
            if ($fixture.Open -eq 'absent') { return $null }
            if ($fixture.ReplaceOnOpen) { [IO.File]::WriteAllText($fixture.Path, $fixture.ReplaceOnOpen) }
            $fixture.Handle = [IO.MemoryStream]::new()
            return $fixture.Handle
        }
        function script:Get-GroupCount {
            param($Group)
            if ($Group -notin @($fixture.Handle, $fixture.Retained) -or -not $Group.CanRead) { throw 'wrong query handle' }
            return $fixture.Active
        }
        function script:Stop-ServiceGroup {
            param($Group)
            $fixture.Actions++
            if ($Group -ne $fixture.Handle -or -not $Group.CanRead) { throw 'wrong stop handle' }
            if ($fixture.Terminate -eq 'denied') { throw 'synthetic termination denied' }
            if ($fixture.Terminate -eq 'ok') { $fixture.Active = 0 }
            if ($fixture.Trees) { $fixture.Trees[$fixture.Opened] = @() }
            if ($fixture.Terminate -eq 'unknown') { $fixture.Active = $null }
            if ($fixture.Subscribe) { [IO.File]::WriteAllText($fixture.Path, $fixture.Subscribe) }
        }
    } $state

    $run = '1234567890abcdef1234567890abcdef'
    $other = 'abcdef1234567890abcdef1234567890'
    function Start-Fixture {
        Start-TrackedService -ServiceName frontend -Mode Local -RunId $run -Command 'fixture' -WorkingDirectory $dir
    }
    function Stop-Fixture {
        $results = Stop-AllServices -ServiceNames @('frontend') -Force -GracePeriodSeconds 0 -Quiet
        return $results.frontend
    }
    [IO.File]::Delete($path)
    Check 'absence is idempotent' { Expect (Stop-Fixture) 'NotFound' }
    Check 'unsafe service names cannot escape .pids' {
        $rejected = $false
        try { $null = Read-ServicePid '..\other' } catch { $rejected = $true }
        Expect $rejected $true
    }
    Check 'assignment failure leaves gate closed' {
        $state.Assignment = 'denied'
        $rejected = $false
        try { $null = Start-Fixture } catch { $rejected = $true }
        finally { $state.Assignment = 'ok' }
        Expect $rejected $true
        Expect $state.Started $false
        Expect ([IO.File]::Exists($path)) $false
    }
    Check 'publish before releasing wrapper' {
        Expect (Start-Fixture) 101
        Expect $state.Started $true
        Expect (Read-ServicePid frontend) 101
        $record = [IO.File]::ReadAllText($path) | ConvertFrom-Json
        Expect $record.Group $state.Created
        Expect $record.StartTicks 638372512345678901L
        Expect $record.Checkout $root
    }
    $saved = [IO.File]::ReadAllText($path)
    Check 'duplicate launch cannot replace a live record' {
        $rejected = $false
        try { $null = Start-Fixture } catch { $rejected = $true }
        Expect $rejected $true
        Expect ([IO.File]::ReadAllText($path)) $saved
    }
    Check 'lock contention preserves ownership' {
        $locked = [IO.File]::Open((Join-Path $dir '.manager.pid.lock'), 'Open', 'ReadWrite', 'None')
        try { Expect (Stop-Fixture) 'Failed' } finally { $locked.Dispose() }
        Expect $state.Actions 0
        Expect ([IO.File]::ReadAllText($path)) $saved
    }
    foreach ($key in 'StartTicks','ProcessId','Checkout','Service','RunId','Image','Group','Mode') {
        Check "reject changed $key" {
            $record = $saved | ConvertFrom-Json
            $record.$key = switch ($key) {
                StartTicks { [long]$record.StartTicks + 1 }
                ProcessId { 102 }
                RunId { $other }
                Mode { 'Docker' }
                Service { 'todo-api' }
                Image { 'C:\Other\powershell.exe' }
                default { 'different' }
            }
            $bad = $record | ConvertTo-Json -Compress
            [IO.File]::WriteAllText($path, $bad)
            try {
                Expect (Stop-Fixture) 'Failed'
                Expect $state.Actions 0
                Expect ([IO.File]::ReadAllText($path)) $bad
            } finally { [IO.File]::WriteAllText($path, $saved) }
        }
    }
    Check 'wrong launcher or stale exit handler skips current generation' {
        Expect (Stop-AllServices -Mode Docker -ServiceNames frontend -Force).frontend 'Skipped'
        Expect (Stop-AllServices -RunId $other -ServiceNames frontend -Force).frontend 'Skipped'
        Expect $state.Actions 0
    }
    Check 'replacement before termination revokes permission' {
        $before = $state.Actions
        $state.ReplaceOnOpen = '202'
        try {
            Expect (Stop-Fixture) 'Failed'
            Expect $state.Actions $before
            Expect ([IO.File]::ReadAllText($path)) '202'
        } finally {
            $state.ReplaceOnOpen = $null
            $state.Actions = $before
            $state.Active = 1
            [IO.File]::WriteAllText($path, $saved)
        }
    }
    Check 'missing record cannot hide a retained active job on implicit shutdown' {
        [IO.File]::Delete($path)
        try {
            Expect (Stop-LauncherServices -ServiceNames frontend -Mode Local -RunId $run) $false
        } finally { [IO.File]::WriteAllText($path, $saved) }
    }
    Check 'no force cannot claim an active job was stopped' {
        Expect (Stop-AllServices -ServiceNames frontend -Quiet).frontend 'Failed'
        Expect $state.Actions 0
    }
    Check 'access denied is not a missing job' {
        $state.Open = 'denied'
        try { Expect (Stop-Fixture) 'Failed' } finally { $state.Open = 'found' }
        Expect $state.Actions 0
        Expect ([IO.File]::ReadAllText($path)) $saved
    }
    foreach ($failure in 'denied','timeout','unknown') {
        Check "retain record after $failure" {
            $state.Terminate = $failure
            try { Expect (Stop-Fixture) 'Failed' } finally { $state.Terminate = 'ok'; $state.Active = 1 }
            Expect ([IO.File]::ReadAllText($path)) $saved
        }
    }
    Check 'confirmed empty job releases just this record' {
        $before = $state.Actions
        Expect (Stop-Fixture) 'Stopped'
        Expect $state.Opened $state.Created
        Expect $state.Actions ($before + 1)
        Expect $state.Handle.CanRead $false
        Expect ([IO.File]::Exists($path)) $false
    }
    Check 'same PID in a new generation has a distinct job name' {
        $next = $saved | ConvertFrom-Json
        $next.RunId = $other
        $next.Group = & $module { param($r) Get-JobName $r } $next
        Expect ($next.Group -ne $state.Created) $true
        $state.Active = 1
        $state.Subscribe = $next | ConvertTo-Json -Compress
        [IO.File]::WriteAllText($path, $saved)
        try {
            Expect (Stop-Fixture) 'Failed'
            Expect ([IO.File]::ReadAllText($path)) $state.Subscribe
        } finally { $state.Subscribe = $null }
    }
    Check 'missing old job never falls back to PID' {
        $state.Open = 'absent'
        $before = $state.Actions
        Expect (Stop-Fixture) 'NotFound'
        Expect $state.Actions $before
        Expect ([IO.File]::Exists($path)) $false
        Expect $state.PidActions 0
    }
    $state.Open = 'found'
    Check 'already empty job needs no termination' {
        [IO.File]::WriteAllText($path, $saved)
        $state.Active = 0
        $before = $state.Actions
        Expect (Stop-Fixture) 'Stopped'
        Expect $state.Actions $before
        Expect ([IO.File]::Exists($path)) $false
    }
    Check 'another checkout cannot authorize a stop even with a matching digest' {
        $outside = $saved | ConvertFrom-Json
        $outside.Checkout += '-copy'
        $outside.Group = & $module { param($r) Get-JobName $r } $outside
        [IO.File]::WriteAllText($path, ($outside | ConvertTo-Json -Compress))
        $state.Active = 2
        $before = $state.Actions
        $state.Opened = ''
        try {
            Expect (Stop-Fixture) 'Failed'
            Expect $state.Actions $before
            Expect $state.Opened ''
        } finally { [IO.File]::Delete($path) }
    }
    Check 'invalid record shapes cannot reach the job API' {
        $bad = $saved | ConvertFrom-Json
        $bad.Group = @()
        $state.Opened = ''
        try {
            foreach ($value in '{broken', ($bad | ConvertTo-Json -Compress)) {
                [IO.File]::WriteAllText($path, $value)
                Expect (Stop-Fixture) 'Failed'
                Expect $state.Opened ''
                Expect ([IO.File]::ReadAllText($path)) $value
            }
        } finally { [IO.File]::Delete($path) }
    }
    Check 'failed publication cannot release wrapper or leak lock' {
        $state.Started = $false
        $temp = "$path.$run.tmp"
        [IO.File]::WriteAllText($temp, 'collision')
        $rejected = $false
        try { $null = Start-Fixture } catch { $rejected = $true }
        finally { [IO.File]::Delete($temp) }
        Expect $rejected $true
        Expect $state.Started $false
        Expect $state.Retained.CanRead $false
        Expect (Stop-Fixture) 'NotFound'
    }

    Check 'a newly created wrapper can be tracked before the module list is ready' {
        $state.LoaderReady = $false
        $state.Started = $false
        try {
            Expect (Start-Fixture) 101
            Expect $state.Started $true
            $published = [IO.File]::ReadAllText($path) | ConvertFrom-Json
            Expect $published.Image $state.Launches[-1].FileName
        } finally {
            $state.LoaderReady = $true
            if ([IO.File]::Exists($path)) { Expect (Stop-Fixture) 'Stopped' }
        }
    }
    Check 'an absent or different process image never releases the wrapper' {
        foreach ($image in '', 'C:\Other\powershell.exe') {
            $state.ImageOverride = $image
            $state.Started = $false
            $rejected = $false
            try { $null = Start-Fixture } catch { $rejected = $true }
            finally {
                $state.ImageOverride = $null
                if ([IO.File]::Exists($path)) { $null = Stop-Fixture }
            }
            Expect $rejected $true
            Expect $state.Started $false
        }
    }

    $dockerFixture = @{ Exit = 17; Calls = 0; Args = @(); Success = 0; Errors = @() }
    function Write-Step {}
    function Write-Info {}
    function Write-Warn {}
    function Write-OK($msg) { if ($msg -match 'Shutdown complete') { $dockerFixture.Success++ } }
    function Write-Fail($msg) { $dockerFixture.Errors += $msg }
    function Get-WrapperText($Info) {
        Expect $Info.UseShellExecute $false
        Expect $Info.CreateNoWindow $true
        Expect $Info.RedirectStandardInput $true
        Expect ([IO.Path]::GetFileName($Info.FileName)) 'powershell.exe'
        if ($Info.Arguments -notmatch '^-NoLogo -NoProfile -NonInteractive -EncodedCommand (\S+)$') {
            throw 'unexpected wrapper arguments'
        }
        $text = [Text.Encoding]::Unicode.GetString([Convert]::FromBase64String($Matches[1]))
        $errors = $null
        $body = [Management.Automation.Language.Parser]::ParseInput($text,[ref]$null,[ref]$errors)
        if ($errors.Count -or $body.EndBlock.Statements.Count -ne 1 -or
            $body.EndBlock.Statements[0].Clauses[0].Item1.Extent.Text -ne '[Console]::OpenStandardInput().ReadByte() -eq 1' -or
            $body.EndBlock.Statements[0].ElseClause.Extent.Text -ne '{ exit 1 }') {
            throw 'invalid or ungated wrapper'
        }
        return $text
    }
    $script:LaunchId = $run
    Check 'only the frontend gets a bounded PATH when npm would overflow cmd.exe' {
        $original = $env:Path
        try {
            $node = Get-Command node.exe -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
            $env:Path = ('C:\unused;' * 840) + $original
            $long = $env:Path
            $frontend = & $module { New-WrapperStartInfo 'exit 0' $PWD.Path 'frontend' }
            $backend = & $module { New-WrapperStartInfo 'exit 0' $PWD.Path 'category-api' }
            $short = $frontend.EnvironmentVariables['PATH']
            Expect ($short.Length -le 6144) $true
            Expect ($short.Split(';') -contains [Environment]::SystemDirectory) $true
            if ($node) { Expect ($short.Split(';') -contains (Split-Path -LiteralPath $node.Source)) $true }
            Expect ($backend.EnvironmentVariables['PATH'] -ceq $long) $true
            Expect ($env:Path -ceq $long) $true
            $env:Path = [Environment]::SystemDirectory + ';C:\tool path'
            $normal = & $module { New-WrapperStartInfo 'exit 0' $PWD.Path 'frontend' }
            Expect ($normal.EnvironmentVariables['PATH'] -ceq $env:Path) $true
        } finally {
            $env:Path = $original
        }
    }
    $FrontendPort = 3000
    $RepoRoot = Join-Path $dir ("Planora O'Brien [test] " + '$demo')
    $LogDir = Join-Path $RepoRoot 'logs'
    $FrontendDir = Join-Path $RepoRoot 'frontend'
    function Get-NpmExecutable { return "C:\Program Files\Node O'Brien\npm.cmd" }
    foreach ($mode in 'Local','Docker') {
        $ast = if ($mode -eq 'Local') { $localAst } else { $dockerAst }
        . ([scriptblock]::Create((Get-FunctionText $ast Start-Frontend)))
        foreach ($Prod in $true,$false) {
            if ($Prod -and $mode -eq 'Docker') { continue }
            Check "$mode frontend wrapper, prod=$Prod" {
                function Test-Path { param($LiteralPath) return $Prod -or $LiteralPath -eq $FrontendDir }
                $state.Active = 3
                $state.Path = $path
                $state.Started = $false
                $before = $state.Actions
                Start-Frontend
                try {
                    $info = $state.Launches[-1]
                    $text = Get-WrapperText $info
                    Expect $info.WorkingDirectory $FrontendDir
                    Expect $state.Started $true
                    Expect ($text.Contains("Node O''Brien\npm.cmd")) $true
                    Expect ($text.Contains('install --no-fund')) (-not $Prod)
                    Expect ($text.Contains('run dev -- -H 0.0.0.0')) (-not $Prod)
                    Expect ($text.Contains('run build;')) $Prod
                    Expect ($text.Contains('run start -- -H 0.0.0.0 -p 3000')) $Prod
                    Expect ($text.Contains('Tee-Object -LiteralPath')) $true
                    Expect ([IO.File]::ReadAllText($path) | ConvertFrom-Json).Mode $mode
                } finally {
                    Expect (Stop-LauncherServices -ServiceNames frontend -Mode $mode -RunId $run) $true
                }
                Expect $state.Actions ($before + 1)
                Expect $state.Active 0
                Expect $state.Retained.CanRead $false
            }
        }
    }
    . ([scriptblock]::Create((Get-FunctionText $localAst Start-DotnetService)))
    $RetentionHold = $true
    foreach ($BuildConfiguration in 'Debug','Release') {
        Check "Local dotnet wrapper $BuildConfiguration" {
            function Test-Path { return $true }
            $state.Path = Join-Path $dir 'todo-api.pid'
            $state.Active = 2
            Start-DotnetService -Name 'todo-api' -ProjectRelPath 'src\Todo.csproj' -Port 5100
            try {
                $info = $state.Launches[-1]
                $text = Get-WrapperText $info
                Expect $info.WorkingDirectory $RepoRoot
                Expect ($text.Contains('dotnet run --project')) $true
                Expect ($text.Contains(" -c $BuildConfiguration --no-launch-profile --no-build")) $true
                Expect ($text.Contains("O''Brien [test] " + '$demo\src\Todo.csproj')) $true
            } finally {
                Expect (Stop-LauncherServices -ServiceNames todo-api -Mode Local -RunId $run) $true
            }
        }
    }
    # Full path from each launcher's cleanup function through PidManager.
    # PID 101 is now foreign. Only the children remaining in the job belong to us.
    function Stop-Transcript {}
    function Get-PortOwner { $state.PidActions++; return @{ IsPlanora = $true; Pid = 101 } }
    function Stop-Process { $state.PidActions++ }
    $ShutdownOrder = @('todo-api')
    $ServiceDefs = [ordered]@{ 'todo-api' = @{} }
    $AllPlanoraPorts = @(5100, 3000)
    $PortServiceNames = @{ 5100 = 'todo-api'; 3000 = 'frontend' }
    $SkipFrontend = $false
    foreach ($mode in 'Local','Docker') {
        $ast = if ($mode -eq 'Local') { $localAst } else { $dockerAst }
        . ([scriptblock]::Create((Get-FunctionText $ast Stop-PlanoraProcesses)))
        . ([scriptblock]::Create((Get-FunctionText $ast Invoke-GracefulShutdown)))
        foreach ($action in 'restart','conflict','implicit','stale handler') {
            Check "$mode $action isolates descendants from reused PID and foreign listeners" {
                $script:ShutdownResult = $null
                $record = $saved | ConvertFrom-Json
                $record.Mode = $mode
                if ($action -eq 'stale handler') { $record.RunId = $other }
                $record.Group = & $module { param($r) Get-JobName $r } $record
                $state.Trees = @{ foreign = @(101, 202) }
                $state.Trees[$record.Group] = @(303, 404)
                $state.Opened = ''
                $before = $state.Actions
                function Wait-PortFree {
                    param($Port, $ServiceName, $TimeoutSeconds)
                    if ($action -eq 'conflict') {
                        if ($Port -eq 5100) { throw 'foreign dotnet PID 202' }
                        throw 'foreign node PID 101'
                    }
                    return $true
                }
                [IO.File]::WriteAllText($path, ($record | ConvertTo-Json -Compress))
                try {
                    if ($action -in 'restart','conflict') {
                        Expect (Stop-PlanoraProcesses) ($action -eq 'restart')
                    } else {
                        Expect (Invoke-GracefulShutdown) $true
                    }
                    $skipped = $action -eq 'stale handler'
                    Expect $state.Actions ($before + [int](-not $skipped))
                    Expect $state.Trees[$record.Group].Count (2 * [int]$skipped)
                    Expect ([IO.File]::Exists($path)) $skipped
                    Expect ($state.Trees.foreign -join ',') '101,202'
                    Expect $state.PidActions 0
                } finally {
                    $state.Trees = $null
                    [IO.File]::Delete($path)
                }
            }
        }
    }

    $ComposeFile = 'fixture-only.yml'
    function docker {
        $dockerFixture.Calls++
        $dockerFixture.Args = $args
        if ($dockerFixture.Exit -eq 'throw') { throw 'fixture: daemon unavailable' }
        if ($null -ne $dockerFixture.Exit) { $global:LASTEXITCODE = $dockerFixture.Exit }
    }
    if ((Get-Command docker).CommandType -ne 'Function') { throw 'Synthetic docker is required' }
    . ([scriptblock]::Create((Get-FunctionText $dockerAst Stop-DockerStack)))
    Check 'Compose failure must propagate' {
        Expect (Stop-DockerStack) $false
        Expect $dockerFixture.Calls 1
    }
    Check 'stale zero from previous native command cannot confirm Compose' {
        $global:LASTEXITCODE = 0
        $dockerFixture.Exit = $null
        Expect (Stop-DockerStack) $false
    }

    # Exercise literal script exits in a disposable .ps1, including the final
    # try/finally. Omit initialization, preflight, build and infrastructure.
    $hostFixture = @{ Ok = $true; Calls = 0; Mode = ''; Run = ''; Names = @(); PortOk = $true; Ports = 0 }
    function Stop-LauncherServices {
        param($ServiceNames, $Mode, $RunId)
        $hostFixture.Calls++
        $hostFixture.Mode = $Mode
        $hostFixture.Run = $RunId
        $hostFixture.Names = $ServiceNames
        if ($hostFixture.Ok -is [string]) {
            if ($hostFixture.Ok -eq 'throw') { throw 'host lookup denied' }
            if ($hostFixture.Ok -eq 'noisy') { return @('diagnostic', $false) }
        }
        return $hostFixture.Ok
    }
    function Wait-PortFree {
        param($Port, $ServiceName, $TimeoutSeconds)
        $hostFixture.Ports++
        if (-not $hostFixture.PortOk) { throw 'fixture conflict' }
        return $true
    }
    $ShutdownOrder = @('api-gateway', 'todo-api')
    $ServiceDefs = [ordered]@{
        'todo-api' = @{ Project = 'Todo'; Port = 5100; HealthPath = '/health' }
        'api-gateway' = @{ Project = 'Gateway'; Port = 5132; HealthPath = '/health' }
    }
    $AllPlanoraPorts = @(3000, 5100)
    $FrontendPort = 3000
    $PortServiceNames = @{ 3000 = 'frontend'; 5100 = 'todo-api' }
    $branchFile = Join-Path $dir 'launcher-branches.ps1'
    $stubs = @'
param([switch]$Stop, [switch]$SkipFrontend, [switch]$ExitAfterHealthCheck, [switch]$SkipMcp)
$script:LocalMcp = $null
$RepoRoot = 'fixture'
function Get-LocalMcpInstallation { return @{ Root = 'fixture' } }
function Start-LocalMcp {
    $hostFixture.Mcp++
    return @{ tools = 1; linked = $false }
}
$ErrorActionPreference = 'Continue'
$script:LaunchId = $run
$script:ShutdownResult = $null
$Lan = $false
$NoBrowser = $true
$totalTimer = [Diagnostics.Stopwatch]::StartNew()
$Failures = [Collections.Generic.List[string]]::new()
function Write-Host {}
function Start-Process { throw 'unexpected process' }
function Start-Sleep { $hostFixture.Interrupted = $true; throw 'synthetic interrupt' }
function Start-DotnetService { $hostFixture.Backends++ }
function Start-Frontend {
    $hostFixture.Frontends++
    if ($hostFixture.LaunchFailure) { throw 'synthetic assignment failure' }
}
function Invoke-AllHealthChecks {
    $hostFixture.HealthCalls++
    if ($hostFixture.Unhealthy) { $Failures.Add('synthetic health failure'); return }
    foreach ($name in 'api-gateway','auth-api') {
        [pscustomobject]@{ ServiceName = $name; Status = 'Healthy' }
    }
}
function Show-Summary {}
'@
    Check 'Docker -Clean stops before rebuild and propagates compose down failure' {
        $guard = $dockerAst.Find({param($n)
            $n -is [Management.Automation.Language.IfStatementAst] -and
                $n.Clauses[0].Item1.Extent.Text -eq '-not (Stop-DockerStack)'
        }, $true)
        if (-not $guard -or $guard.Parent.Parent.Clauses[0].Item1.Extent.Text -ne '$Clean') {
            throw 'Missing -Clean failure guard'
        }
        $parts = @($stubs, (Get-FunctionText $dockerAst Stop-DockerStack), $guard.Extent.Text, 'exit 0')
        [IO.File]::WriteAllText($branchFile, ($parts -join [Environment]::NewLine))
        $dockerFixture.Exit = 17
        $dockerFixture.Calls = 0
        & $branchFile
        Expect $LASTEXITCODE 17
        Expect $dockerFixture.Calls 1
    }
    foreach ($mode in 'Local','Docker') {
        $SkipFrontend = $false
        $ast = if ($mode -eq 'Local') { $localAst } else { $dockerAst }
        . ([scriptblock]::Create((Get-FunctionText $ast Invoke-GracefulShutdown)))
        . ([scriptblock]::Create((Get-FunctionText $ast Stop-PlanoraProcesses)))
        $branch = $ast.EndBlock.Statements | Where-Object {
            $_ -is [Management.Automation.Language.IfStatementAst] -and $_.Clauses[0].Item1.Extent.Text -eq '$Stop'
        }
        $tail = $ast.EndBlock.Statements[-3..-1]
        if ($tail[0].Extent.Text -ne '$exitCode = 0' -or
            $tail[1] -isnot [Management.Automation.Language.TryStatementAst] -or
            $tail[2].Extent.Text -ne 'exit $exitCode') {
            throw 'Review changed launcher lifecycle before executing synthetic fragments'
        }
        $fragments = @(
            $stubs
            Get-FunctionText $ast Invoke-GracefulShutdown
            if ($mode -eq 'Docker') { Get-FunctionText $ast Stop-DockerStack }
            $branch.Extent.Text
            $tail | ForEach-Object { $_.Extent.Text }
        )
        [IO.File]::WriteAllText($branchFile, ($fragments -join [Environment]::NewLine))
        foreach ($hostSuccess in $true,$false,'throw','noisy') {
            $codes = if ($mode -eq 'Docker') { 0,1,17,'throw' } else { 0 }
            foreach ($dockerCode in $codes) {
                Check "$mode -Stop host=$hostSuccess compose=$dockerCode" {
                    $script:ShutdownResult = $null
                    $hostFixture.Ok = $hostSuccess
                    $dockerFixture.Exit = $dockerCode
                    $dockerFixture.Calls = 0
                    $dockerFixture.Success = 0
                    $dockerFixture.Errors = @()
                    $expected = if ([object]::Equals($hostSuccess, $true) -and $dockerCode -eq 0) { 0 } else { 1 }
                    if ($mode -eq 'Docker' -and $dockerCode -eq 17) { $expected = 17 }
                    & $branchFile -Stop
                    Expect $LASTEXITCODE $expected
                    Expect $dockerFixture.Success ([int]($expected -eq 0))
                    Expect ($dockerFixture.Errors.Count -gt 0) ($expected -ne 0)
                    Expect $hostFixture.Mode $mode
                    Expect $hostFixture.Run ''
                    if ($mode -eq 'Docker') {
                        Expect $dockerFixture.Calls 1
                        Expect ($dockerFixture.Args -join ' ') 'compose -f fixture-only.yml down --remove-orphans'
                        Expect ($hostFixture.Names -join ',') 'frontend'
                    } else {
                        Expect $dockerFixture.Calls 0
                        Expect ($hostFixture.Names -join ',') 'frontend,api-gateway,todo-api'
                    }
                }
            }
        }
        foreach ($scenario in 'healthy','unhealthy','shutdown failure','launch failure','interrupt','skip frontend') {
            Check "$mode lifecycle $scenario" {
                $hostFixture.Backends = $hostFixture.Frontends = $hostFixture.Calls = $hostFixture.HealthCalls = 0
                $hostFixture.Mcp = 0
                $hostFixture.Interrupted = $false
                $hostFixture.Ok = $scenario -ne 'shutdown failure'
                $hostFixture.Unhealthy = $scenario -eq 'unhealthy'
                $hostFixture.LaunchFailure = $scenario -eq 'launch failure'
                $dockerFixture.Calls = 0
                $skip = $scenario -eq 'skip frontend'
                $interrupt = $scenario -eq 'interrupt'
                & $branchFile -ExitAfterHealthCheck:(-not $interrupt) -SkipFrontend:$skip
                Expect $LASTEXITCODE ([int]($scenario -ne 'healthy' -and -not $skip))
                Expect $hostFixture.Interrupted $interrupt
                Expect $hostFixture.Mcp ([int]($mode -eq 'Local' -and !$hostFixture.Unhealthy -and !$hostFixture.LaunchFailure))
                Expect $hostFixture.HealthCalls ([int](-not $hostFixture.LaunchFailure))
                Expect $hostFixture.Frontends ([int](-not $skip))
                Expect $hostFixture.Backends (2 * [int]($mode -eq 'Local'))
                Expect $dockerFixture.Calls 0
                if ($skip -and $mode -eq 'Docker') {
                    Expect $hostFixture.Calls 0
                } else {
                    Expect $hostFixture.Calls 1
                    Expect $hostFixture.Run $run
                    Expect $hostFixture.Mode $mode
                    Expect ($hostFixture.Names -contains 'frontend') (-not $skip)
                }
            }
        }
        if ($mode -eq 'Local') {
            Check 'Local lifecycle skips MCP on request' {
                $hostFixture.Mcp = 0
                & $branchFile -ExitAfterHealthCheck -SkipMcp
                Expect $LASTEXITCODE 0
                Expect $hostFixture.Mcp 0
            }
        }
        Check "$mode implicit shutdown is scoped and idempotent" {
            $script:ShutdownResult = $null
            $hostFixture.Ok = $false
            $hostFixture.Calls = 0
            $dockerFixture.Calls = 0
            Expect (Invoke-GracefulShutdown) $false
            Expect (Invoke-GracefulShutdown) $false
            Expect $hostFixture.Calls 1
            Expect $hostFixture.Run $run
            Expect $dockerFixture.Calls 0
        }
        Check "$mode failed host cleanup blocks restart" {
            $hostFixture.Ok = $false
            $hostFixture.Ports = 0
            $SkipFrontend = $false
            Expect (Stop-PlanoraProcesses) $false
            Expect $hostFixture.Ports 0
        }
        Check "$mode port conflict cannot authorize fallback" {
            $hostFixture.Ok = $true
            $hostFixture.PortOk = $false
            $SkipFrontend = $false
            Expect (Stop-PlanoraProcesses) $false
        }
        Check "$mode skip frontend preserves its record and skips its port" {
            $hostFixture.PortOk = $true
            $hostFixture.Ports = 0
            $SkipFrontend = $true
            Expect (Stop-PlanoraProcesses) $true
            Expect ($hostFixture.Names -contains 'frontend') $false
            if ($mode -eq 'Docker') { Expect $hostFixture.Ports 0 } else { Expect $hostFixture.Ports 1 }
        }
    }

    foreach ($ast in @($localAst, $dockerAst)) {
        Check "no unverified process or PID-directory sweep in $($ast.Extent.File)" {
            if ($ast.Extent.Text -match '(?im)\b(Stop-Process|taskkill\.exe|Clear-PidDirectory|Stop-DotnetBuildServers|Get-PortOwner|CloseMainWindow)\b') {
                throw 'unsafe fallback remains'
            }
        }
    }
} finally {
    Remove-Module $module
    # Only this fixture's explicitly named files are removed.
    foreach ($name in 'frontend.pid', 'todo-api.pid', '.manager.pid.lock', 'launcher-branches.ps1') {
        $file = Join-Path $dir $name
        if ([IO.File]::Exists($file)) { [IO.File]::Delete($file) }
    }
    [IO.Directory]::Delete($dir, $false)
}
Write-Host "$($PSVersionTable.PSVersion) $($count-$failed)/$count passed"
if ($failed) { throw "$failed checks failed" }
