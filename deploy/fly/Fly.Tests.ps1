#requires -Version 7
# Everything runs in this script's scope. No CLI, account, network, or private input.
$ErrorActionPreference = 'Stop'
$setup = Join-Path $PSScriptRoot 'setup.ps1'
$stage = Join-Path $PSScriptRoot 'set-secrets.ps1'
$example = Join-Path $PSScriptRoot '.env.fly.example'
$roles = 'Auth','Category','Todo','Messaging','Collaboration','Realtime'
$db = @($roles | ForEach-Object { "ConnectionStrings__$_" + 'Database' })
$common = 'JwtSettings__Secret','GrpcSettings__ServiceKey','ConnectionStrings__Redis',
          'RabbitMq__HostName','RabbitMq__UserName','RabbitMq__Password'
$fixture = @($common + $db | ForEach-Object { "$_=synthetic-only-abcdefghijklmnopqrstuvwxyz==" })
$fixture += 'GrpcServices__AuthApi=', 'GrpcServices__TodoApi="https://todo.example.test:443"'
$failures = [Collections.Generic.List[string]]::new()
$checks = 0

function Get-Content {
    param([string]$LiteralPath)
    if ($LiteralPath -eq $example) { return $state.Input }
    if ($LiteralPath -notlike '*.fly.toml') { throw 'Unexpected fixture path' }
    $lines = Microsoft.PowerShell.Management\Get-Content -LiteralPath $LiteralPath
    if ($state.InvalidManifest -and $LiteralPath -like '*todo.fly.toml') {
        return $lines -notmatch '^app\s*='
    }
    if ($state.MisplacedTarget -and $LiteralPath -like '*realtime.fly.toml') {
        return $lines -replace '^\[env\]$', '[other]'
    }
    return $lines
}

function flyctl {
    $global:LASTEXITCODE = 0
    $verb = $args[0]
    $sub = $args[1]
    $app = $args[[array]::IndexOf($args, '--app') + 1]
    $state.Calls.Add("$verb $sub")
    switch ("$verb $sub") {
        'auth whoami' { return 'fixture' }
        'apps list' {
            if ($state.Inventory -eq 'error') { $global:LASTEXITCODE = 7; return '[]' }
            if ($state.Inventory -eq 'bad') { return '{"unexpected":true}' }
            return ConvertTo-Json -InputObject @($state.Apps.Keys | ForEach-Object { @{ Name = $_ } }) -Compress
        }
        'status --app' {
            if (!$state.Apps.ContainsKey($app) -or $state.Unknown) { $global:LASTEXITCODE = 19; return }
            if ($state.BadStatus) { return '{"Name":"wrong","PrimaryRegion":"ams"}' }
            return ConvertTo-Json @{ Name = $app; Organization = @{ Slug = $state.Org }; PrimaryRegion = $state.Apps[$app] }
        }
        'apps create' {
            $name = $args[2]
            $state.Created.Add($name)
            if ($state.Race) { $state.Apps[$name] = 'ams'; $global:LASTEXITCODE = 4; return }
            if ($state.Reject) { $global:LASTEXITCODE = 5; return }
            $state.Apps[$name] = ''
        }
        'regions set' {
            $state.Regions.Add($app)
            if ($state.RegionError) { $global:LASTEXITCODE = 11; return }
            $state.Apps[$app] = $args[2]
        }
        'secrets set' {
            $payload = @{}
            foreach ($pair in $args[5..($args.Length-1)]) {
                $k, $v = $pair -split '=', 2
                $payload[$k] = $v
            }
            $state.Staged[$app] = $payload
            if ($state.Staged.Count -eq $state.StopAt) { $global:LASTEXITCODE = 3; return 'synthetic-only' }
        }
        'secrets list' {
            if ($state.List -eq 'unavailable') { $global:LASTEXITCODE = 1; return 'synthetic-only' }
            if ($state.List -eq 'malformed') { return '{' }
            if ($state.List -eq 'shape') { return '[{"Key":"unexpected"}]' }
            $names = $state.Names[$app]
            return ConvertTo-Json -InputObject @($names | ForEach-Object { @{ Name = $_ } }) -Compress
        }
        default { throw 'Unexpected CLI call' }
    }
}

function Assert-Case([bool]$Pass, [string]$Label) {
    $script:checks++
    if (!$Pass) { $failures.Add($Label) }
}

function Invoke-Case([string]$Script, [hashtable]$Options = @{}) {
    if ((Get-Command flyctl).CommandType -ne 'Function') { throw 'CLI mock missing' }
    $messages = [Collections.Generic.List[string]]::new()
    $failed = $false
    try { & $Script @Options *>&1 | ForEach-Object { $messages.Add([string]$_) } }
    catch { $failed = $true; $messages.Add($_.Exception.Message) }
    $text = $messages -join ' '
    Assert-Case ($text -notmatch 'synthetic-only|todo\.example\.test') 'values in output'
    return @{ Failed = $failed; Text = $text }
}

$state = @{
    Calls = [Collections.Generic.List[string]]::new()
    Created = [Collections.Generic.List[string]]::new()
    Regions = [Collections.Generic.List[string]]::new()
    Apps = @{}; Org = 'sample'; Staged = @{}; Names = @{}
}
foreach ($role in $roles) {
    $state.Names["planora-$($role.ToLowerInvariant())"] = $common + @("ConnectionStrings__$($role)Database")
}
$state.Names['planora-migrator'] = $db
$state.Names['planora-gateway'] = @('JwtSettings__Secret')
$apply = @{ EnvFile = $example }
$preview = @{ EnvFile = $example; DryRun = $true }
$verify = @{ VerifyOnly = $true }
$state.Input = Microsoft.PowerShell.Management\Get-Content -LiteralPath $example
$result = Invoke-Case $stage $preview
Assert-Case ($result.Failed -and !$state.Calls.Count -and $result.Text -match 'missing ConnectionStrings__AuthDatabase') 'empty template fails locally'
$state.Input = $fixture
$result = Invoke-Case $stage $preview
Assert-Case (!$result.Failed -and !$state.Calls.Count -and $result.Text -match 'Preview' -and $result.Text -notmatch 'queued|worker') 'offline preview'
foreach ($invalid in @('ConnectionStrings__RealtimeDatabase=', 'RabbitMq__UserName=', 'JwtSettings__Secret=short',
                       'Email__Provider=Smtp', 'Email__SmtpPort=0', 'Email__EnableSsl=maybe',
                       'malformed', 'unexpected=value', 'GrpcServices__TodoApi=invalid')) {
    $key = ($invalid -split '=')[0]
    $state.Staged.Clear()
    $state.Input = @($fixture -notlike "$key=*") + $invalid
    $result = Invoke-Case $stage $apply
    Assert-Case ($result.Failed -and !$state.Staged.Count) "preflight $key"
}
$state.Staged.Clear()
$state.Input = $fixture + $fixture[0]
$result = Invoke-Case $stage $apply
Assert-Case ($result.Failed -and !$state.Staged.Count) 'duplicate key'
$state.Input = $fixture
$state.Staged.Clear()
$state.StopAt = 3
$result = Invoke-Case $stage $apply
Assert-Case ($result.Failed -and $state.Staged.Count -eq 3 -and $result.Text -match 'staged=2.*failed=1.*skipped=5') 'partial staging'
$state.Staged.Clear()
$state.StopAt = 0
$result = Invoke-Case $stage $apply
Assert-Case (!$result.Failed -and $state.Staged.Count -eq 8 -and $result.Text -match 'staged=8') 'complete staging'
foreach ($app in $state.Names.Keys) {
    $payload = $state.Staged[$app]
    $actual = @($payload.Keys -notlike 'GrpcServices__*')
    Assert-Case ($actual.Count -eq $state.Names[$app].Count -and !($actual | Where-Object { $_ -notin $state.Names[$app] })) "matrix $app"
}
foreach ($app in 'planora-realtime','planora-collaboration') {
    Assert-Case ($state.Staged[$app].GrpcServices__TodoApi -eq 'https://todo.example.test:443') "Todo override $app"
}
Assert-Case ($state.Staged['planora-todo'].GrpcServices__AuthApi -eq 'https://planora-auth.internal:443') 'blank RPC fallback'
Assert-Case ($state.Staged['planora-auth'].JwtSettings__Secret -like '*==') 'embedded equals'
$state.Input = $fixture -notlike 'GrpcServices__TodoApi=*'
$result = Invoke-Case $stage $apply
Assert-Case (!$result.Failed -and $state.Staged['planora-realtime'].GrpcServices__TodoApi -eq 'https://planora-todo.internal:443') 'absent RPC fallback'
$state.Calls.Clear()
$result = Invoke-Case $stage $verify
Assert-Case (!$result.Failed -and $state.Calls.Count -eq 8 -and !($state.Calls -ne 'secrets list')) 'names only, no optional entries'
$state.Names['planora-migrator'] = $common
$result = Invoke-Case $stage $verify
Assert-Case ($result.Failed -and $result.Text -match 'RealtimeDatabase') 'migrator needs databases'
$state.Names['planora-migrator'] = $db
$state.Names['planora-todo'] = $common
$result = Invoke-Case $stage $verify
Assert-Case ($result.Failed -and $result.Text -match 'TodoDatabase') 'API needs its database'
$state.Names['planora-todo'] = $common + 'ConnectionStrings__TodoDatabase'
foreach ($kind in 'unavailable','malformed','shape') {
    $state.List = $kind
    $result = Invoke-Case $stage $verify
    Assert-Case ($result.Failed -and $result.Text -match 'unknown') "unknown names $kind"
}
$state.List = ''
$state.InvalidManifest = $true
foreach ($scriptPath in $setup,$stage) {
    $state.Calls.Clear()
    $result = if ($scriptPath -eq $setup) { Invoke-Case $setup } else { Invoke-Case $stage $apply }
    Assert-Case ($result.Failed -and !$state.Calls.Count) 'manifest before CLI'
}
$state.InvalidManifest = $false
$state.MisplacedTarget = $true
$state.Calls.Clear()
$result = Invoke-Case $stage $apply
Assert-Case ($result.Failed -and !$state.Calls.Count) 'RPC outside env rejected before staging'
$state.MisplacedTarget = $false
$state.Created.Clear()
$state.Regions.Clear()
$state.Apps.Clear()
$result = Invoke-Case $setup @{ PrimaryRegion = 'fra' }
Assert-Case ($result.Failed -and !$state.Created.Count) 'manifest region mismatch'
foreach ($kind in 'bad','error') {
    $state.Inventory = $kind
    $result = Invoke-Case $setup
    Assert-Case ($result.Failed -and !$state.Created.Count) "unknown inventory $kind"
}
$state.Inventory = ''
$state.RegionError = $true
$result = Invoke-Case $setup
Assert-Case ($result.Failed -and $state.Created.Count -eq 1 -and $result.Text -match 'region.*incomplete') 'region failure'
$state.RegionError = $false
$result = Invoke-Case $setup
Assert-Case ($result.Failed -and $state.Regions.Count -eq 1 -and $state.Created.Count -eq 1) 'retry detects unfinished app without moving'
$state.Apps['planora-auth'] = 'ams'
$result = Invoke-Case $setup @{ Org = 'sample' }
Assert-Case (!$result.Failed -and $state.Apps.Count -eq 8 -and $state.Regions.Count -eq 8 -and !$state.Apps.ContainsKey('planora-outbox-worker')) 'resume after repair'
$state.Created.Clear()
$state.Regions.Clear()
$result = Invoke-Case $setup
Assert-Case (!$result.Failed -and !$state.Created.Count -and !$state.Regions.Count) 'repeat is read only'
$state.Unknown = $true
$result = Invoke-Case $setup
Assert-Case ($result.Failed -and !$state.Created.Count) 'status failure never creates'
$state.Unknown = $false
$state.BadStatus = $true
$result = Invoke-Case $setup
Assert-Case ($result.Failed -and !$state.Created.Count) 'wrong status identity'
$state.BadStatus = $false
$result = Invoke-Case $setup @{ Org = 'different' }
Assert-Case ($result.Failed -and !$state.Created.Count) 'organisation mismatch'
$state.Apps.Remove('planora-auth')
$state.Race = $true
$result = Invoke-Case $setup
Assert-Case (!$result.Failed -and $state.Created.Count -eq 1 -and !$state.Regions.Count) 'concurrent creation rechecked without moving'
$state.Race = $false
$state.Apps.Remove('planora-auth')
$state.Reject = $true
$result = Invoke-Case $setup
Assert-Case ($result.Failed -and !$state.Regions.Count) 'failed creation still missing'
if ($failures.Count) { throw "$($failures.Count) failed checks of $checks — $($failures -join ', ')" }
Write-Output "$checks offline Fly checks passed (including output checks)"
