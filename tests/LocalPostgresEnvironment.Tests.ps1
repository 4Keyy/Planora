#requires -Version 5.1
# Exercise only the connection builder. Do not start infrastructure or load local configuration.
$ErrorActionPreference = 'Stop'
$entry = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '../Start-Planora-Local.ps1')).ProviderPath
$errors = $tokens = $null
$ast = [System.Management.Automation.Language.Parser]::ParseFile($entry, [ref]$tokens, [ref]$errors)
if ($errors) { throw 'Launcher parse failed' }
$definitions = @($ast.FindAll({
    param($node)
    $node -is [System.Management.Automation.Language.FunctionDefinitionAst] -and
        $node.Name -eq 'Set-LocalPostgresConnectionEnvironment'
}, $true))
if ($definitions.Count -ne 1) { throw 'Expected one launcher database function' }
. ([ScriptBlock]::Create($definitions[0].Extent.Text))

$targets = @{
    Auth = 'planora_auth_db'
    Category = 'planora_category'
    Collaboration = 'planora_collaboration'
    Messaging = 'planora_messaging'
    Realtime = 'planora_realtime'
    Todo = 'planora_todo'
}
$names = @($targets.Keys | ForEach-Object { "ConnectionStrings__${_}Database" })
$saved = @{}
foreach ($name in $names + @('POSTGRES_USER', 'POSTGRES_PASSWORD')) {
    $saved[$name] = [Environment]::GetEnvironmentVariable($name, 'Process')
}
try {
    foreach ($name in $names) { [Environment]::SetEnvironmentVariable($name, $null, 'Process') }
    $env:POSTGRES_PASSWORD = $null
    $env:POSTGRES_USER = 'synthetic'
    Set-LocalPostgresConnectionEnvironment
    foreach ($name in $names) {
        if ([Environment]::GetEnvironmentVariable($name, 'Process')) { throw "Unexpected fallback for $name" }
    }
    $random = [Guid]::NewGuid().ToString('N')
    foreach ($value in @($random, (' ' + $random + ' '), ($random + ';A="xy";B=''u'';'))) {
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
} finally {
    foreach ($name in $saved.Keys) { [Environment]::SetEnvironmentVariable($name, $saved[$name], 'Process') }
}
'Local PostgreSQL configuration passed for six services.'
