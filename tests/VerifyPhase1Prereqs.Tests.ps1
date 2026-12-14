#requires -Version 7
# Shadow every external CLI. Never contact a real account or run a real build.
$ErrorActionPreference = 'Stop'
$fixture = New-Item -ItemType Directory -Path (Join-Path ([IO.Path]::GetTempPath()) ("planora-phase1-" + [guid]::NewGuid().ToString('N')))
$scripts = New-Item -ItemType Directory -Path (Join-Path $fixture 'scripts')
$fly = New-Item -ItemType Directory -Path (Join-Path $fixture 'deploy/fly')
$check = Join-Path $scripts 'Verify-Phase1-Prereqs.ps1'
Copy-Item -LiteralPath (Join-Path $PSScriptRoot '../scripts/Verify-Phase1-Prereqs.ps1') -Destination $check
$manifest = Join-Path $fly 'sample.fly.toml'
Set-Content $manifest 'app = "example"'

function dotnet { $global:LASTEXITCODE = 0 }
function gh {
    $global:LASTEXITCODE = 0
    $fixtureState.Targeted = ($args -join ' ') -match '--repo 4Keyy/Planora( |$)'
    'FLY_API_TOKEN'
}
function flyctl {
    $global:LASTEXITCODE = 0
    if ($args[0] -eq 'auth') { return 'fixture' }
    if ($args[0] -eq 'secrets') {
        if ($fixtureState.Unavailable) { $global:LASTEXITCODE = 1; return }
        if ($fixtureState.Malformed) { return '{' }
        return '[{"Name":"JwtSettings__Secret"},{"Name":"GrpcSettings__ServiceKey"},{"Name":"ConnectionStrings__Redis"},{"Name":"RabbitMq__HostName"},{"Name":"RabbitMq__Password"}]'
    }
}

$fixtureState = @{ Targeted = $false; Unavailable = $false; Malformed = $false }
$failures = [Collections.Generic.List[string]]::new()
function Test-Report([string]$Case, [string]$Expected, [int]$Code, [hashtable]$Options = @{}) {
    $output = & $check @Options *>&1 | Out-String
    if ($LASTEXITCODE -ne $Code -or $output -notmatch $Expected -or $output -match 'CD workflow is ready') {
        $failures.Add($Case)
    }
}
Test-Report 'explicit skips' 'incomplete' 0 @{ SkipGh = $true; SkipFly = $true }
Test-Report 'complete limited check' 'limited checks passed' 0
if (-not $fixtureState.Targeted) { $failures.Add('GitHub target') }
$fixtureState.Unavailable = $true
Test-Report 'unknown secrets' 'incomplete' 0
$fixtureState.Unavailable = $false
$fixtureState.Malformed = $true
Test-Report 'malformed response' 'incomplete' 0
$fixtureState.Malformed = $false
Set-Content $manifest '# missing app'
Test-Report 'missing app' 'invalid app' 1
if ($failures.Count) { throw "Failed checks: $($failures -join ', ')" }
Write-Output '6 prerequisite reporting checks passed'
