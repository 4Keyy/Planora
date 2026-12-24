#requires -Version 7
<#
.SYNOPSIS
    Validate the whole Fly input before staging, or check required names by role.
.DESCRIPTION
    -DryRun validates locally without flyctl. -VerifyOnly reads CLI name lists
    without loading an env file. Neither mode stages changes. Normal staging
    stops at the first error and cannot roll back earlier apps.
#>
[CmdletBinding(DefaultParameterSetName = 'Plan')]
param(
    [Parameter(ParameterSetName = 'Plan')][string]$EnvFile,
    [Parameter(ParameterSetName = 'Plan')][switch]$DryRun,
    [Parameter(ParameterSetName = 'Verify', Mandatory)][switch]$VerifyOnly
)

$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'FlyPlan.ps1')

function Test-FlyRequiredNames($Entry) {
    $app = $Entry.App
    $items = Read-FlyJson -Arguments 'secrets','list','--app',$app,'--json' -Subject "$app secret names" -Array
    $names = @()
    foreach ($item in $items) {
        if ($item.Name -isnot [string] -or [string]::IsNullOrWhiteSpace($item.Name)) {
            throw "$app secret names unknown (invalid record)."
        }
        $names += $item.Name
    }
    $missing = @($Entry.Required | Where-Object { $_ -cnotin $names })
    if ($missing.Count) { throw "$app missing required names: $($missing -join ', ')." }
}

function Read-FlyValues([string]$File, [string[]]$Allowed) {
    $values = @{}
    $number = 0
    foreach ($line in Get-Content -LiteralPath $File) {
        $number++
        $text = $line.Trim()
        if (!$text -or $text.StartsWith('#')) { continue }
        $key, $value = $text -split '=', 2
        $key = $key.Trim()
        if ($null -eq $value -or $key -cnotin $Allowed -or $values.ContainsKey($key)) {
            throw "Malformed, unknown or duplicate field on input line $number."
        }
        $value = $value.Trim()
        if ($value.StartsWith('"') -or $value.EndsWith('"')) {
            if ($value.Length -lt 2 -or !$value.StartsWith('"') -or !$value.EndsWith('"')) {
                throw "Unmatched quotes on input line $number."
            }
            $value = $value.Substring(1, $value.Length - 2)
        }
        $values[$key] = $value
    }
    return $values
}

$plan = @(Get-FlyPlan)
if ($PSCmdlet.ParameterSetName -eq 'Verify') {
    foreach ($entry in $plan) { Test-FlyRequiredNames $entry }
    Write-Host "Required names present for $($plan.Count) apps. Values and runtime not checked."
    return
}

if (!$EnvFile) { $EnvFile = Join-Path $PSScriptRoot '.env.fly' }
$allowed = foreach ($entry in $plan) { $entry.Required; $entry.Optional; $entry.Defaults.Keys }
$values = Read-FlyValues $EnvFile $allowed
$issues = [Collections.Generic.List[string]]::new()
foreach ($key in 'JwtSettings__Secret','GrpcSettings__ServiceKey') {
    $minimum = if ($key -eq 'JwtSettings__Secret') { 32 } else { 16 }
    if ($values[$key].Length -lt $minimum) { $issues.Add("$key requires at least $minimum characters") }
}
if ($values.Email__Provider -in 'Smtp','GmailSmtp') {
    foreach ($key in 'Email__Username','Email__Password') {
        if ([string]::IsNullOrWhiteSpace($values[$key])) { $issues.Add("SMTP requires $key") }
    }
} elseif ($values.Email__Provider -and $values.Email__Provider -ne 'Log') {
    $issues.Add('Unknown Email__Provider')
}
$port = 0
if ($values.Email__SmtpPort -and (![int]::TryParse($values.Email__SmtpPort, [ref]$port) -or $port -lt 1 -or $port -gt 65535)) {
    $issues.Add('Invalid Email__SmtpPort')
}
if ($values.Email__EnableSsl -and $values.Email__EnableSsl -notin 'true','false') {
    $issues.Add('Invalid Email__EnableSsl')
}

$payloads = [ordered]@{}
foreach ($entry in $plan) {
    $payload = [ordered]@{}
    foreach ($key in $entry.Required + $entry.Optional + @($entry.Defaults.Keys)) {
        $value = $values[$key]
        if ($entry.Defaults.ContainsKey($key)) {
            if ([string]::IsNullOrWhiteSpace($value)) { $value = $entry.Defaults[$key] }
            $uri = $null
            if (![uri]::TryCreate($value, [UriKind]::Absolute, [ref]$uri) -or $uri.Scheme -notin 'http','https' -or !$uri.Host) {
                $issues.Add("$($entry.App) invalid $key")
                continue
            }
        }
        if ([string]::IsNullOrWhiteSpace($value)) {
            if ($key -in $entry.Required) { $issues.Add("$($entry.App) missing $key") }
            continue
        }
        $payload[$key] = $value
    }
    $payloads[$entry.App] = $payload
}
if ($issues.Count) { throw "Preflight failed. Nothing staged. $($issues -join '. ')" }

if ($DryRun) {
    foreach ($app in $payloads.Keys) { Write-Host "$app planned names: $($payloads[$app].Keys -join ', ')" }
    Write-Host "Preview only. planned=$($plan.Count) staged=0"
    return
}

$staged = 0
foreach ($app in $payloads.Keys) {
    $arguments = @('secrets','set','--stage','--app',$app)
    foreach ($pair in $payloads[$app].GetEnumerator()) { $arguments += "$($pair.Key)=$($pair.Value)" }
    if (!(Invoke-FlyCli $arguments).Ok) {
        $skipped = $plan.Count - $staged - 1
        throw "Staging incomplete at $app. staged=$staged failed=1 skipped=$skipped. Check prior stages before retrying."
    }
    $staged++
    Write-Host "$app staged."
}
Write-Host "Staging complete. staged=$staged failed=0 skipped=0"
