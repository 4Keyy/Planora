# Use the same verified upload tree as the host Auth API. The marker is
# private and records which database restore the operator validated it with.
function Get-LocalAvatarVolumeArgs {
    [CmdletBinding()]
    param([Parameter(Mandatory)][string]$Root, [AllowEmptyString()][string]$Expected)

    $ErrorActionPreference = 'Stop'
    $env:PLANORA_AUTH_AVATARS = $null
    if (!$Expected) { return }
    $marker = Join-Path $Root 'local-data/avatars-verified.txt'
    $overlay = Join-Path $Root 'deploy/compose/avatars.yml'
    $path = Join-Path $Root 'Services/AuthApi/Planora.Auth.Api/wwwroot/avatars'
    if (!(Test-Path -LiteralPath $marker -PathType Leaf) -or
        !(Test-Path -LiteralPath $overlay -PathType Leaf) -or
        !(Test-Path -LiteralPath $path -PathType Container)) {
        throw 'Avatar restore or selection is missing.'
    }

    $selection = Get-Item -LiteralPath $marker -Force
    if ($selection.Length -gt 128 -or ($selection.Attributes -band [IO.FileAttributes]::ReparsePoint) -or
        [IO.File]::ReadAllText($marker).TrimEnd([char[]]"`r`n") -cne $Expected) {
        throw 'Avatar selection does not match the verified database.'
    }
    $dir = Get-Item -LiteralPath $path -Force
    while ($null -ne $dir) {
        if ($dir.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'Avatar directory is redirected.' }
        $dir = $dir.Parent
    }

    # The offline manifest checks exact bytes at restore time. Later uploads
    # legitimately change those bytes. Refuse an empty tree before stopping Auth.
    $found = $false
    foreach ($entry in Get-ChildItem -LiteralPath $path -Force) {
        if ($entry.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'Avatar entry is redirected.' }
        if (!$entry.PSIsContainer) {
            if ($entry.Name -notmatch '^[\w][\w. ()-]*\.(png|jpe?g)$' -or !$entry.Length) {
                throw 'Avatar folder contains an unexpected file.'
            }
            $found = $true
            continue
        }
        if ($entry.Name -ceq '.locks') {
            foreach ($lock in $entry.EnumerateFileSystemInfos()) {
                if (!($lock -is [IO.FileInfo]) -or ($lock.Attributes -band [IO.FileAttributes]::ReparsePoint) -or
                    $lock.Name -cnotmatch '^[a-f0-9]{2}\.lock$' -or $lock.Length) {
                    throw 'Avatar lock directory contains an unexpected file.'
                }
            }
            continue
        }
        if ($entry.Name -cnotmatch '^[a-f0-9]{32}$') { throw 'Avatar user directory is invalid.' }
        foreach ($revision in $entry.EnumerateFileSystemInfos()) {
            if (!($revision -is [IO.DirectoryInfo]) -or $revision.Name -cnotmatch '^[a-f0-9]{16}$' -or
                ($revision.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
                throw 'Avatar revision directory is invalid.'
            }
            $sizes = @($revision.EnumerateFileSystemInfos())
            if ($sizes.Count -ne 3) { throw 'Avatar set is incomplete.' }
            foreach ($variant in $sizes) {
                if (!($variant -is [IO.FileInfo]) -or ($variant.Attributes -band [IO.FileAttributes]::ReparsePoint) -or
                    $variant.Name -cnotin @('64.webp','128.webp','512.webp') -or !$variant.Length) {
                    throw 'Avatar variant is invalid.'
                }
            }
            $found = $true
        }
    }
    if (!$found) { throw 'Avatar directory has no restored files.' }
    $env:PLANORA_AUTH_AVATARS = $path
    return '-f', $overlay
}

Export-ModuleMember -Function 'Get-LocalAvatarVolumeArgs'
