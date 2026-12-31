#requires -Version 5.1
# Load definitions only. The test never imports local settings or starts services.
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$RepoRoot = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).ProviderPath
$entry = Join-Path $RepoRoot 'Start-Planora-Local.ps1'
$errors = $tokens = $null
$ast = [Management.Automation.Language.Parser]::ParseFile($entry, [ref]$tokens, [ref]$errors)
if ($errors) { throw 'Launcher parse failed' }
foreach ($definition in $ast.FindAll({
    param($node)
    $node -is [Management.Automation.Language.FunctionDefinitionAst] -and
        $node.Name -in @('Invoke-LocalDotnet', 'Invoke-DotnetBackendBuild', 'Invoke-DotnetRestore')
}, $true)) {
    . ([ScriptBlock]::Create($definition.Extent.Text))
}
$services = $ast.Find({
    param($node)
    $node -is [Management.Automation.Language.AssignmentStatementAst] -and $node.Left.Extent.Text -eq '$ServiceDefs'
}, $true)
. ([ScriptBlock]::Create($services.Extent.Text))
$BuildConfiguration = 'Release'
$script:messages = [Collections.Generic.List[string]]::new()
function Write-Step($msg) { $script:messages.Add($msg) }
function Write-OK($msg)   { $script:messages.Add($msg) }
function Write-Warn($msg) { $script:messages.Add($msg) }
function Write-Info($msg) { $script:messages.Add($msg) }
function Write-Fail($msg) { $script:messages.Add($msg) }
function dotnet {
    $script:invocation = $args
    '  Planora.Auth.Api -> C:\work\bin\Release\net10.0\Planora.Auth.Api.dll'
    if ($script:exitCode) {
        'C:\work\File.cs(44,3): error CS0103: sample-private-value [C:\work\Project.csproj]'
    }
    $script:LASTEXITCODE = $script:exitCode
}
$script:exitCode = 0
$result = Invoke-DotnetBackendBuild
if ($result -isnot [bool] -or !$result) { throw 'Build did not return a single true result' }
if (!($messages -match 'Planora.Auth.Api')) { throw 'Missing project progress' }
if ($invocation[0] -ne 'build' -or $invocation -notcontains 'Release') { throw 'Wrong build command' }
$filter = (Get-Content -Raw -LiteralPath $invocation[1] | ConvertFrom-Json).solution
$expected = @($ServiceDefs.Values | ForEach-Object { $_.Project.Replace('/','\') })
if (Compare-Object $expected $filter.projects) { throw 'The local build filter differs from the launcher' }
$script:exitCode = 1
$result = Invoke-DotnetBackendBuild
if ($result -isnot [bool] -or $result) { throw 'Build failure was masked by progress output' }
if (!($messages -match 'CS0103') -or $messages -match 'sample-private-value') { throw 'Unsafe or missing compiler diagnostic' }
$script:exitCode = 0
if ($null -ne (Invoke-DotnetRestore) -or $invocation[0] -ne 'restore') { throw 'Invalid restore result' }
Write-Host 'Local build progress, failure, restore and filter checks passed.'
