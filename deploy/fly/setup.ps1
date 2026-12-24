#requires -Version 7
<#
.SYNOPSIS
    Ensure the active manifest apps exist, without moving existing apps.
.DESCRIPTION
    A successful, well-formed inventory is required before creation.
    Existing apps must report their expected region and, when requested,
    organisation. Resolve unknown or mismatched metadata before retrying.
.PARAMETER PrimaryRegion
    Optional assertion against the manifests. Does not override them.
#>
[CmdletBinding()]
param(
    [string]$Org,
    [string]$PrimaryRegion
)

$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'FlyPlan.ps1')

function Get-FlyInventory {
    $items = Read-FlyJson -Arguments 'apps','list','--json' -Subject 'App inventory' -Array
    $names = @{}
    foreach ($item in $items) {
        if ($item.Name -isnot [string] -or $item.Name -cnotmatch '^[a-z0-9][a-z0-9-]*$' -or $names.ContainsKey($item.Name)) {
            throw 'App inventory unknown (invalid or duplicate name).'
        }
        $names[$item.Name] = $true
    }
    return $names
}

function Assert-FlyStatus($Entry) {
    $name = $Entry.App
    $status = Read-FlyJson -Arguments 'status','--app',$name,'--json' -Subject "$name status"
    if ($status.Name -cne $name -or $status.Name -isnot [string]) { throw "$name status unknown." }
    $owner = $status.Organization
    if ($owner -isnot [string]) { $owner = $owner.Slug }
    if ($Org -and ($owner -isnot [string] -or $owner -cne $Org)) {
        throw "$name organisation unknown or different."
    }
    $region = $status.PrimaryRegion ?? $status.primary_region
    if ($region -isnot [string] -or $region -cne $Entry.Region) {
        throw "$name region verification incomplete. Check $($Entry.Region) manually. Existing apps are never moved."
    }
}

$plan = @(Get-FlyPlan)
if ($PrimaryRegion -and ($plan | Where-Object { $_.Region -cne $PrimaryRegion })) {
    throw 'PrimaryRegion differs from the active manifests.'
}
if (!(Invoke-FlyCli @('auth','whoami')).Ok) { throw 'Fly CLI authentication check failed.' }

$inventory = Get-FlyInventory
# Check every existing app before the first write. A failed status is never absence.
foreach ($entry in $plan) {
    if ($inventory.ContainsKey($entry.App)) { Assert-FlyStatus $entry }
}

foreach ($entry in $plan) {
    $app = $entry.App
    if ($inventory.ContainsKey($app)) { continue }
    $arguments = @('apps','create',$app)
    if ($Org) { $arguments += @('--org',$Org) }
    if (!(Invoke-FlyCli $arguments).Ok) {
        # A concurrent creator may have won. Require a fresh, matching read.
        if (!(Get-FlyInventory).ContainsKey($app)) { throw "$app creation failed. Setup incomplete." }
        Assert-FlyStatus $entry
        Write-Host "$app now exists. No region change."
        continue
    }
    if (!(Invoke-FlyCli @('regions','set',$entry.Region,'--app',$app)).Ok) {
        throw "$app created, region assignment incomplete. Check $($entry.Region) manually before retrying."
    }
    Assert-FlyStatus $entry
    Write-Host "$app created and region verified."
}
Write-Host "Verified $($plan.Count) active apps and their primary regions."
