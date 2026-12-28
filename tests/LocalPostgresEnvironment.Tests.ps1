#requires -Version 5.1
# Exercise only the launcher configuration functions. Do not start infrastructure or load local configuration.
$ErrorActionPreference = 'Stop'
$entry = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '../Start-Planora-Local.ps1')).ProviderPath
$errors = $tokens = $null
$ast = [System.Management.Automation.Language.Parser]::ParseFile($entry, [ref]$tokens, [ref]$errors)
if ($errors) { throw 'Launcher parse failed' }
$definitions = @($ast.FindAll({
    param($node)
    $node -is [System.Management.Automation.Language.FunctionDefinitionAst] -and
        $node.Name -in @('Set-LocalPostgresConnectionEnvironment', 'Convert-EnvValueForLocal', 'Resolve-LocalPostgresTarget', 'Import-EnvFile')
}, $true))
if ($definitions.Count -ne 4) { throw 'Expected all four launcher functions' }
foreach ($definition in $definitions) { . ([ScriptBlock]::Create($definition.Extent.Text)) }

$targets = @{
    Auth = 'planora_auth_db'
    Category = 'planora_category'
    Collaboration = 'planora_collaboration'
    Messaging = 'planora_messaging'
    Realtime = 'planora_realtime'
    Todo = 'planora_todo'
}
$names = @($targets.Keys | ForEach-Object { "ConnectionStrings__${_}Database" })
$saved = [System.Collections.Generic.Dictionary[string,string]]::new([StringComparer]::Ordinal)
foreach ($name in $names + @('POSTGRES_USER', 'POSTGRES_PASSWORD', 'NO_PROXY', 'no_proxy',
        'ASPNETCORE_ENVIRONMENT', 'DOTNET_ENVIRONMENT')) {
    $saved[$name] = [Environment]::GetEnvironmentVariable($name, 'Process')
}
try {
    foreach ($name in $names) { [Environment]::SetEnvironmentVariable($name, $null, 'Process') }
    $env:POSTGRES_PASSWORD = $null
    $env:POSTGRES_USER = 'synthetic'
    $missing = $false
    try { Set-LocalPostgresConnectionEnvironment } catch {
        $missing = $_.Exception.Message -like '*POSTGRES_PASSWORD*'
    }
    if (!$missing) { throw 'Missing Compose password should stop local startup' }
    foreach ($name in $names) {
        if ([Environment]::GetEnvironmentVariable($name, 'Process')) { throw "Unexpected fallback for $name" }
    }
    $random = [Guid]::NewGuid().ToString('N')
    foreach ($value in @($random, (' ' + $random + ' '), ($random + ';A="xy";B=''u'';'))) {
        foreach ($name in $names) { [Environment]::SetEnvironmentVariable($name, $null, 'Process') }
        $env:POSTGRES_PASSWORD = $value
        Set-LocalPostgresConnectionEnvironment
        foreach ($service in $targets.Keys) {
            $settings = [System.Data.Common.DbConnectionStringBuilder]::new()
            try {
                $settings.set_ConnectionString([Environment]::GetEnvironmentVariable("ConnectionStrings__${service}Database", 'Process'))
            } catch {
                throw "Invalid connection format for $service"
            }
            if ($settings['Password'] -cne $value -or $settings['Username'] -cne $env:POSTGRES_USER -or
                $settings['Database'] -cne $targets[$service] -or $settings['Host'] -cne 'localhost' -or
                [int]$settings['Port'] -ne 5433 -or [int]$settings['Maximum Pool Size'] -ne 100 -or
                [int]$settings['Minimum Pool Size'] -ne 5 -or $settings.Count -ne 7) {
                throw "Connection settings did not round-trip for $service"
            }
        }
    }
    # Conversion must never rewrite text inside credentials or a lookalike endpoint.
    foreach ($key in @('REDIS_PASSWORD', 'RABBITMQ_PASSWORD', 'RABBITMQ_USER')) {
        $marker = 'redis:example:rabbitmq:example'
        if ((Convert-EnvValueForLocal -Key $key -Value $marker) -cne $marker) { throw 'Credential changed' }
    }
    $literal = 'Host=postgres-lab;Port=54320;Database=trial;Password="Host=postgres;Port=5432"'
    if ((Convert-EnvValueForLocal -Key 'ConnectionStrings__TodoDatabase' -Value $literal) -cne $literal) {
        throw 'A custom server or quoted value was rewritten'
    }
    $explicit = 'Host=127.0.0.1;Port=54320;Database=isolated;Password="Host=postgres;Port=5432"'
    foreach ($name in $names) {
        [Environment]::SetEnvironmentVariable($name, $explicit, 'Process')
    }
    Set-LocalPostgresConnectionEnvironment
    foreach ($name in $names) {
        if ([Environment]::GetEnvironmentVariable($name, 'Process') -cne $explicit) {
            throw "An explicit local connection was replaced for $name"
        }
    }

    $env:ConnectionStrings__AuthDatabase = 'Server=localhost;Port=5432;Database=isolated'
    $env:ConnectionStrings__MessagingDatabase = $null
    $env:ConnectionStrings__TodoDatabase = 'Host=postgres;Port=5432;Database=isolated;Password="Host=postgres;Port=5432"'
    $env:ConnectionStrings__RealtimeDatabase = 'Host=POSTGRES;Database=durable'
    Set-LocalPostgresConnectionEnvironment
    if ($env:ConnectionStrings__AuthDatabase -cne 'Server=localhost;Port=5432;Database=isolated') {
        throw 'A supplied loopback port must be preserved'
    }
    foreach ($service in @('Messaging', 'Todo', 'Realtime')) {
        $settings = [System.Data.Common.DbConnectionStringBuilder]::new()
        $settings.set_ConnectionString([Environment]::GetEnvironmentVariable("ConnectionStrings__${service}Database", 'Process'))
        if ($settings['Host'] -cne 'localhost' -or [int]$settings['Port'] -ne 5433) { throw "Wrong host for $service" }
        if ($service -eq 'Todo' -and ($settings['Password'] -cne 'Host=postgres;Port=5432' -or
                $settings['Database'] -cne 'isolated')) { throw 'Compose conversion damaged a value' }
        if ($service -eq 'Realtime' -and $settings['Database'] -cne 'durable') { throw 'Realtime override lost' }
        if ($service -eq 'Messaging' -and $settings['Database'] -cne $targets.Messaging) { throw 'Missing generated target' }
    }

    foreach ($invalid in @($literal, 'Host=localhost;Server=other;Database=trial',
        'Host=postgres;Port=54320;Database=trial', 'Host=localhost;Port=bad;Database=trial',
        'Host=localhost;Port=0;Database=trial', 'Host=localhost;Port=65536;Database=trial',
        'Host=localhost', 'Database=trial', 'broken')) {
        $env:ConnectionStrings__AuthDatabase = $null
        $env:ConnectionStrings__RealtimeDatabase = $invalid
        $rejected = $false
        try { Set-LocalPostgresConnectionEnvironment } catch {
            if ($_.Exception.Message -like '*RealtimeDatabase*' -and !$_.Exception.Message.Contains($invalid)) {
                $rejected = $true
            }
        }
        if (!$rejected -or $env:ConnectionStrings__AuthDatabase) {
            throw 'Invalid explicit target did not stop configuration atomically'
        }
    }

    # Exercise the actual import order with an in-memory input. No disk or Docker access.
    & {
        $RepoRoot = $PSScriptRoot
        $Prod = $false
        function Test-Path { return $true }
        function Get-Content { return $lines }
        function Set-LocalRedisConnectionEnvironment {}
        $lines = @('POSTGRES_PASSWORD=', 'ConnectionStrings__RealtimeDatabase=')
        $missing = $false
        try { Import-EnvFile } catch { $missing = $_.Exception.Message -like '*POSTGRES_PASSWORD*' }
        if (!$missing) { throw 'Empty file setting bypassed the PostgreSQL startup guard' }

        $env:ConnectionStrings__CategoryDatabase = $explicit
        $lines = @("POSTGRES_PASSWORD=$random", 'ConnectionStrings__TodoDatabase=Host=postgres;Port=5432;Database=trial',
            'ConnectionStrings__RealtimeDatabase=')
        Import-EnvFile
        if ($env:ConnectionStrings__CategoryDatabase -cne $explicit) { throw 'Inherited target was overwritten' }
        foreach ($service in @('Todo', 'Realtime')) {
            $settings = [System.Data.Common.DbConnectionStringBuilder]::new()
            $settings.set_ConnectionString([Environment]::GetEnvironmentVariable("ConnectionStrings__${service}Database", 'Process'))
            $expected = if ($service -eq 'Todo') { 'trial' } else { $targets.Realtime }
            if ($settings['Database'] -cne $expected -or [int]$settings['Port'] -ne 5433) { throw 'Wrong import order' }
        }
    }
} finally {
    foreach ($name in $saved.Keys) { [Environment]::SetEnvironmentVariable($name, $saved[$name], 'Process') }
}
'Local PostgreSQL configuration passed for six services.'
