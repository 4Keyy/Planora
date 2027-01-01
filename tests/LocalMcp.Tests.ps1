#requires -Version 5.1
# Standalone test. Never read a real installation, service settings or PID files.
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
$module = Import-Module (Join-Path $root 'scripts/LocalMcp.psm1') -Force -PassThru
$jobs = Import-Module (Join-Path $root 'scripts/PidManager.psm1') -Force -PassThru
$id = [guid]::NewGuid().ToString('N')
$temp = Join-Path ([IO.Path]::GetTempPath()) "planora-local-mcp-$id"
$dist = Join-Path $temp "releases\$id\dist"
[void][IO.Directory]::CreateDirectory($dist)
$files = @('installation.json','dot-public.pem','node.exe',"releases\$id\dist\local.js")
try {
    function Read-Fixture {
        & $module { param($Path) Read-McpInstallation $Path $Path } $temp
    }
    if ($null -ne (Read-Fixture)) { throw 'Unexpected installation found.' }
    $manifest = Join-Path $temp $files[0]
    $key = Join-Path $temp $files[1]
    $node = Join-Path $temp $files[2]
    $entry = Join-Path $temp $files[3]
    [IO.File]::WriteAllText($node,'fixture')
    [IO.File]::WriteAllText($key,"-----BEGIN PUBLIC KEY-----" + [char]10 + ('A' * 124) + [char]10 + "-----END PUBLIC KEY-----")
    [IO.File]::WriteAllText($entry,'fixture')
    $cfg = @{
        checkout = $root
        node = $node
        release = $id
        entrySha256 = (Get-FileHash -LiteralPath $entry).Hash
        publicSha256 = (Get-FileHash -LiteralPath $key).Hash
        permissions = @('read')
    }
    [IO.File]::WriteAllText($manifest,($cfg | ConvertTo-Json))
    if ($null -ne (Read-Fixture)) { throw 'Profile belongs to another checkout.' }
    $cfg.checkout = $temp
    [IO.File]::WriteAllText($manifest,($cfg | ConvertTo-Json))
    if ($null -ne (Read-Fixture).PublicKey) { throw 'Unexpected comment support.' }
    $cfg.permissions += 'comment'
    [IO.File]::WriteAllText($manifest,($cfg | ConvertTo-Json))
    if ((Read-Fixture).PublicKey -ne [IO.File]::ReadAllText($key)) { throw 'Expected the public key.' }
    [IO.File]::WriteAllText($entry,'new version')
    $rejected = $false
    try { Read-Fixture } catch { $rejected = $_.Exception.Message -like 'Reinstall*' }
    if (!$rejected) { throw 'Stale installation was accepted.' }
    & $jobs {
        $env:PLANORA_TEST_BACKEND_SETTING = 'fixture'
        try {
            $info = New-WrapperStartInfo 'fixture' $PWD.Path 'planora-mcp'
            if ($info.EnvironmentVariables.ContainsKey('PLANORA_TEST_BACKEND_SETTING') -or
                !$info.EnvironmentVariables['SystemRoot'] -or !$info.EnvironmentVariables['LOCALAPPDATA']) {
                throw 'MCP isolated environment was incorrect.'
            }
        } finally { $env:PLANORA_TEST_BACKEND_SETTING = $null }
    }
} finally {
    foreach ($file in $files) { [IO.File]::Delete((Join-Path $temp $file)) }
    foreach ($path in @($dist,(Split-Path $dist),(Join-Path $temp 'releases'),$temp)) {
        [IO.Directory]::Delete($path,$false)
    }
    Remove-Module $module
    Remove-Module $jobs
}
Write-Host 'PASS local MCP profile binding, integrity, public key scope and isolated wrapper environment.'
