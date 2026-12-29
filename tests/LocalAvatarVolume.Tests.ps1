$ErrorActionPreference = 'Stop'
$root = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).ProviderPath
$module = Join-Path $root 'scripts/LocalAvatarVolume.psm1'
if (!(Test-Path -LiteralPath $module)) { throw 'Restored Docker launches have no avatar selection.' }
Import-Module $module -Force -ErrorAction Stop
$base = Join-Path ([IO.Path]::GetTempPath()) ('planora-avatar-' + [Guid]::NewGuid().ToString('N'))
$paths = @('local-data', 'deploy/compose', 'Services/AuthApi/Planora.Auth.Api/wwwroot/avatars')
$marker = Join-Path $base 'local-data/avatars-verified.txt'
$overlay = Join-Path $base 'deploy/compose/avatars.yml'
$images = Join-Path $base $paths[2]
$photo = Join-Path $images 'existing.png'
$pin = 'test-verified-pg'
$saved = $env:PLANORA_AUTH_AVATARS
function Assert-AvatarRefused {
    $rejected = $false
    try { Get-LocalAvatarVolumeArgs -Root $base -Expected $pin | Out-Null }
    catch { $rejected = $_.Exception.Message -like 'Avatar*' }
    if (!$rejected -or $env:PLANORA_AUTH_AVATARS) { throw 'Unexpected avatar selection.' }
}
$owned = [Collections.Generic.List[string]]::new()
try {
    [void](New-Item -ItemType Directory -Path $base)
    foreach ($path in $paths) {
        $current = $base
        foreach ($part in $path.Split('/')) {
            $current = Join-Path $current $part
            [void](New-Item -ItemType Directory -Path $current)
            $owned.Add($current)
        }
    }
    $env:PLANORA_AUTH_AVATARS = 'ignored'
    if (@(Get-LocalAvatarVolumeArgs -Root $base -Expected '').Count -or $env:PLANORA_AUTH_AVATARS) {
        throw 'Default startup changed.'
    }
    Assert-AvatarRefused
    [IO.File]::WriteAllText($marker, 'other')
    [IO.File]::WriteAllText($overlay, 'fixture')
    [IO.File]::WriteAllText($photo, 'fixture')
    Assert-AvatarRefused
    [IO.File]::WriteAllText($marker, $pin)
    $argsForCompose = @(Get-LocalAvatarVolumeArgs -Root $base -Expected $pin)
    if ($argsForCompose.Count -ne 2 -or $argsForCompose[0] -ne '-f' -or
        $argsForCompose[1] -cne $overlay -or $env:PLANORA_AUTH_AVATARS -cne $images) {
        throw 'The verified host directory was not selected.'
    }
    Remove-Item -LiteralPath $overlay
    Assert-AvatarRefused
    [IO.File]::WriteAllText($overlay, 'fixture')
    [IO.File]::WriteAllText($photo, '')
    Assert-AvatarRefused
    Remove-Item -LiteralPath $photo
    Assert-AvatarRefused
    $userDir = Join-Path $images ('b' * 32)
    $revision = Join-Path $userDir ('c' * 16)
    foreach ($folder in $userDir, $revision) {
        [void](New-Item -ItemType Directory -Path $folder)
        $owned.Add($folder)
    }
    try {
        foreach ($size in '64.webp','128.webp','512.webp') {
            Assert-AvatarRefused
            [IO.File]::WriteAllText((Join-Path $revision $size), 'fixture')
        }
        if (@(Get-LocalAvatarVolumeArgs -Root $base -Expected $pin).Count -ne 2) {
            throw 'Complete WebP revision rejected.'
        }
        [IO.File]::WriteAllText((Join-Path $revision 'wrong.webp'), 'fixture')
        Assert-AvatarRefused
    } finally {
        foreach ($name in '64.webp','128.webp','512.webp','wrong.webp') {
            $file = Join-Path $revision $name
            if (Test-Path -LiteralPath $file -PathType Leaf) { Remove-Item -LiteralPath $file }
        }
    }
    $launcher = Get-Content -LiteralPath (Join-Path $root 'Start-Planora-Docker.ps1') -Raw
    $at = $launcher.IndexOf('$VolumeArgs += @(Get-LocalAvatarVolumeArgs')
    $postgres = $launcher.IndexOf('Get-LocalPostgresVolumeArgs -Root')
    $stop = $launcher.IndexOf('if (-not (Stop-PlanoraProcesses)')
    if ($postgres -lt 0 -or $at -le $postgres -or $at -ge $stop) { throw 'Avatar check is missing or late.' }
    'Avatar selection checks passed.'
} finally {
    $env:PLANORA_AUTH_AVATARS = $saved
    Remove-Module LocalAvatarVolume
    foreach ($file in $marker, $photo, $overlay) {
        if (Test-Path -LiteralPath $file -PathType Leaf) { Remove-Item -LiteralPath $file }
    }
    for ($i = $owned.Count - 1; $i -ge 0; $i--) { [IO.Directory]::Delete($owned[$i], $false) }
    if ($owned.Count) { [IO.Directory]::Delete($base, $false) }
}
