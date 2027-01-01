#requires -Version 5.1
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

function Read-McpInstallation([string]$Root, [string]$Checkout) {
    $manifest = Join-Path $Root 'installation.json'
    if (![IO.File]::Exists($manifest)) { return }
    $cfg = [IO.File]::ReadAllText($manifest) | ConvertFrom-Json
    if ($cfg.checkout -ne [IO.Path]::GetFullPath($Checkout).TrimEnd('\')) { return }
    if ($cfg.release -cnotmatch '^[a-f0-9]{32}$' -or
        $cfg.node -notmatch '^[a-z]:\\' -or [IO.Path]::GetFileName($cfg.node) -ne 'node.exe' -or
        ![IO.File]::Exists($cfg.node)) { throw 'Invalid MCP installation.' }
    $entry = Join-Path $Root "releases\$($cfg.release)\dist\local.js"
    $key = Join-Path $Root 'dot-public.pem'
    if ((Get-FileHash -LiteralPath $entry).Hash -ne $cfg.entrySha256 -or
        (Get-FileHash -LiteralPath $key).Hash -ne $cfg.publicSha256) { throw 'Reinstall Planora MCP.' }
    $pem = [IO.File]::ReadAllText($key).Trim()
    if ($pem -cnotmatch '^-----BEGIN PUBLIC KEY-----\r?\n[A-Za-z0-9+/=\r\n]{120,160}\r?\n-----END PUBLIC KEY-----$') {
        throw 'Invalid Dot public key.'
    }
    [pscustomobject]@{
        Root = $Root
        Node = $cfg.node
        Entry = $entry
        PublicKey = if ($cfg.permissions -contains 'comment') { $pem } else { $null }
    }
}

function Get-LocalMcpInstallation {
    param([Parameter(Mandatory)][string]$Checkout)
    $root = Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) 'Planora\Mcp'
    Read-McpInstallation $root $Checkout
}

function Start-LocalMcp {
    param([Parameter(Mandatory)]$Installation, [Parameter(Mandatory)][ValidatePattern('^[a-f0-9]{32}$')][string]$RunId)
    $node = [Management.Automation.Language.CodeGeneration]::EscapeSingleQuotedStringContent($Installation.Node)
    $entry = [Management.Automation.Language.CodeGeneration]::EscapeSingleQuotedStringContent($Installation.Entry)
    $command = "& '$node' '$entry' start '$RunId'"
    $wrapper = Start-TrackedService -ServiceName 'planora-mcp' -Mode Local -RunId $RunId -Command $command -WorkingDirectory $Installation.Root
    if ($wrapper -isnot [int] -or $wrapper -le 4) { throw 'Could not track Planora MCP.' }
    # Only the current launch can report readiness, after MCP discovery succeeds.
    $ready = Join-Path $Installation.Root 'ready.json'
    $timer = [Diagnostics.Stopwatch]::StartNew()
    try {
        while ($timer.Elapsed.TotalSeconds -lt 20) {
            if ([IO.File]::Exists($ready)) {
                $status = [IO.File]::ReadAllText($ready) | ConvertFrom-Json
                if ($status.run -ceq $RunId -and $status.tools -gt 0) { return $status }
            }
            Start-Sleep -Milliseconds 200
        }
        throw 'MCP discovery timed out.'
    } catch {
        [void](Stop-LauncherServices -ServiceNames @('planora-mcp') -Mode Local -RunId $RunId)
        throw
    }
}

Export-ModuleMember -Function 'Get-LocalMcpInstallation', 'Start-LocalMcp'
