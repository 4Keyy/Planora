$ErrorActionPreference = 'Stop'
$root = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).ProviderPath
$module = Join-Path $root 'scripts/LocalPostgresVolume.psm1'
$overlay = Join-Path $root 'docker-compose.local-postgres.yml'
$pin = 'planora-verified-postgres-fixture'
$dir = Join-Path ([IO.Path]::GetTempPath()) ('planora-volume-' + [Guid]::NewGuid().ToString('N'))
$store = Join-Path $dir 'local-data'
$file = Join-Path $store 'postgres-volume.txt'
$previous = $env:PLANORA_LOCAL_POSTGRES_VOLUME

function Assert-Refused([scriptblock]$Action) {
    $rejected = $false
    try { & $Action | Out-Null } catch { $rejected = $_.Exception.Message -like 'PostgreSQL*' }
    if (!$rejected) { throw 'Expected a controlled PostgreSQL preflight failure.' }
}

try {
    [IO.Directory]::CreateDirectory($store) | Out-Null
    [IO.File]::WriteAllText($file, $pin)
    if (!(Test-Path -LiteralPath $module)) { throw 'Launchers ignore a verified external PostgreSQL volume.' }
    Import-Module $module -Force -ErrorAction Stop
    $state = [pscustomobject]@{ Volumes = @($pin); Active = @(); Mount = "$pin /var/lib/postgresql/data"; ExitCode = 0 }
    # Inject a read-only inventory into the module. Never contact an engine in this suite.
    & (Get-Module LocalPostgresVolume) {
        param($fixture)
        $script:fixture = $fixture
        function script:docker {
            $cmd = $args -join ' '
            $script:LASTEXITCODE = $script:fixture.ExitCode
            if ($cmd -like 'volume ls *') { return $script:fixture.Volumes }
            if ($cmd -like 'ps *') { return $script:fixture.Active }
            if ($cmd -like 'inspect *') { return $script:fixture.Mount }
            throw 'Unexpected Docker command'
        }
    } $state

    Copy-Item -LiteralPath $overlay -Destination $dir
    $actual = @(Get-LocalPostgresVolumeArgs -Root $dir)
    if ($actual.Count -ne 2 -or $actual[0] -ne '-f' -or
        $actual[1] -ne (Join-Path $dir 'docker-compose.local-postgres.yml') -or
        $env:PLANORA_LOCAL_POSTGRES_VOLUME -cne $pin) { throw 'Wrong Compose override.' }

    $saved = @{}
    try {
        foreach ($role in 'Auth','Category','Collaboration','Messaging','Realtime','Todo') {
            $key = "ConnectionStrings__${role}Database"
            $saved[$key] = [Environment]::GetEnvironmentVariable($key, 'Process')
            $db = if ($role -eq 'Auth') { 'planora_auth_db' } else { 'planora_' + $role.ToLowerInvariant() }
            [Environment]::SetEnvironmentVariable($key, "Host=localhost;Port=5433;Database=$db", 'Process')
        }
        Assert-LocalPostgresTargets -Expected $pin
        $env:ConnectionStrings__TodoDatabase = 'Server=127.0.0.1;Port=5433;Initial Catalog=planora_todo'
        Assert-LocalPostgresTargets -Expected $pin
        foreach ($invalid in @('Host=localhost;Port=5432;Database=planora_todo',
            'Host=localhost;Port=5433;Database=planora_category', 'invalid', '')) {
            $env:ConnectionStrings__TodoDatabase = $invalid
            Assert-Refused { Assert-LocalPostgresTargets -Expected $pin }
        }
        Assert-LocalPostgresTargets -Expected ''
    } finally {
        foreach ($key in $saved.Keys) { [Environment]::SetEnvironmentVariable($key, $saved[$key], 'Process') }
    }

    Assert-LocalPostgresMount -Expected $pin
    $state.Mount = 'previous-volume'
    Assert-Refused { Assert-LocalPostgresMount -Expected $pin }
    $state.Mount = $null
    Assert-Refused { Assert-LocalPostgresMount -Expected $pin }
    $state.Mount = "$pin /var/lib/postgresql/data"
    $state.Active = @('other-service')
    Assert-Refused { Get-LocalPostgresVolumeArgs -Root $dir }
    $state.Active = @('planora-postgres')
    Get-LocalPostgresVolumeArgs -Root $dir | Out-Null
    $state.Active = @()
    $state.ExitCode = 1
    Assert-Refused { Get-LocalPostgresVolumeArgs -Root $dir }
    Assert-Refused { Assert-LocalPostgresMount -Expected $pin }
    $state.ExitCode = 0

    foreach ($bad in @('', '../unsafe', '--help', 'bad name', "two'lines", "a`nb", 'PLANORA-VERIFIED-POSTGRES-FIXTURE')) {
        [IO.File]::WriteAllText($file, $bad)
        Assert-Refused { Get-LocalPostgresVolumeArgs -Root $dir }
    }
    [IO.File]::WriteAllText($file, $pin)
    $state.Volumes = @('something-else')
    Assert-Refused { Get-LocalPostgresVolumeArgs -Root $dir }
    $state.Volumes = @()
    Assert-Refused { Get-LocalPostgresVolumeArgs -Root $dir }
    Remove-Item -LiteralPath $file
    $state.Volumes = @($pin)
    Assert-Refused { Get-LocalPostgresVolumeArgs -Root $dir }
    $state.Volumes = @()
    $env:PLANORA_LOCAL_POSTGRES_VOLUME = 'inherited'
    if (@(Get-LocalPostgresVolumeArgs -Root $dir).Count -ne 0 -or $env:PLANORA_LOCAL_POSTGRES_VOLUME) {
        throw 'An ordinary checkout must use its default Compose project.'
    }

    foreach ($mode in 'Docker','Local') {
        $script = Get-Content -LiteralPath (Join-Path $root "Start-Planora-$mode.ps1") -Raw
        # The mode label also contains "if ($Stop)". Only the top-level stop branch
        # must finish before the launcher selects a volume for a new start.
        $tokens = $errors = $null
        $ast = [System.Management.Automation.Language.Parser]::ParseInput($script, [ref]$tokens, [ref]$errors)
        $stop = @($ast.EndBlock.Statements | Where-Object {
            $_ -is [System.Management.Automation.Language.IfStatementAst] -and
                $_.Clauses[0].Item1.Extent.Text -eq '$Stop'
        })
        $selection = $script.IndexOf('Get-LocalPostgresVolumeArgs -Root')
        if ($errors -or $stop.Count -ne 1 -or $selection -lt $stop[0].Extent.EndOffset -or
            $selection -ge $script.IndexOf('if (-not (Stop-PlanoraProcesses)')) {
            throw "$mode must validate the volume before stopping jobs."
        }
        if (!$script.Contains('docker compose -f $ComposeFile @VolumeArgs up -d postgres redis rabbitmq') -or
            !$script.Contains('Assert-LocalPostgresMount -Expected') -or
            ($mode -eq 'Docker' -and !$script.Contains('+ $VolumeArgs + @("up", "-d")'))) {
            throw "$mode must use and verify the configured PostgreSQL volume."
        }
    }
    'Local PostgreSQL volume checks passed.'
} finally {
    $env:PLANORA_LOCAL_POSTGRES_VOLUME = $previous
    if (Get-Module LocalPostgresVolume) { Remove-Module LocalPostgresVolume }
    foreach ($owned in @($file, (Join-Path $dir 'docker-compose.local-postgres.yml'))) {
        if (Test-Path -LiteralPath $owned -PathType Leaf) { Remove-Item -LiteralPath $owned }
    }
    if (Test-Path -LiteralPath $store -PathType Container) { [IO.Directory]::Delete($store, $false) }
    if (Test-Path -LiteralPath $dir -PathType Container) { [IO.Directory]::Delete($dir, $false) }
}
