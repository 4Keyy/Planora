# A restored database is selected explicitly. The launcher must never turn a
# missing selection into a fresh empty database or share a live PGDATA directory.
function Get-LocalPostgresVolumeArgs {
    [CmdletBinding()]
    param([Parameter(Mandatory)][string]$Root)

    $ErrorActionPreference = 'Stop'
    $env:PLANORA_LOCAL_POSTGRES_VOLUME = $null
    $path = Join-Path $Root 'local-data/postgres-volume.txt'
    $volumes = @(docker volume ls --filter 'label=io.planora.local-postgres=verified' --format '{{.Name}}' 2>$null)
    if ($LASTEXITCODE -ne 0) { throw 'PostgreSQL volume inventory failed.' }
    if (!(Test-Path -LiteralPath $path)) {
        if ($volumes.Count) {
            throw 'PostgreSQL restore detected. Select the verified volume in local-data/postgres-volume.txt before startup.'
        }
        return
    }

    $file = Get-Item -LiteralPath $path -Force
    if ($file.PSIsContainer -or $file.Length -gt 128 -or
        ($file.Attributes -band [IO.FileAttributes]::ReparsePoint) -or
        ($file.Directory.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
        throw 'PostgreSQL volume selection must be a small regular file.'
    }
    $name = [IO.File]::ReadAllText($file.FullName).TrimEnd([char[]]"`r`n")
    if ($name -cnotmatch '\A[a-z0-9][a-z0-9_.-]{0,126}\z' -or $name -cnotin $volumes) {
        throw 'PostgreSQL volume selection is invalid or missing from the verified inventory.'
    }

    $active = @(docker ps --filter "volume=$name" --format '{{.Names}}' 2>$null)
    if ($LASTEXITCODE -ne 0 -or @($active | Where-Object { $_ -cne 'planora-postgres' }).Count) {
        throw 'PostgreSQL volume is in use by another container or its state is unknown.'
    }

    $overlay = Join-Path $Root 'docker-compose.local-postgres.yml'
    if (!(Test-Path -LiteralPath $overlay -PathType Leaf)) { throw 'PostgreSQL Compose overlay is missing.' }
    $env:PLANORA_LOCAL_POSTGRES_VOLUME = $name
    return '-f', $overlay
}

# Call only after volume selection, including on an ordinary checkout.
function Test-LocalPostgresRetentionHold {
    [CmdletBinding()]
    param([Parameter(Mandatory)][string]$Root, [AllowEmptyString()][string]$Expected)

    $ErrorActionPreference = 'Stop'
    $path = Join-Path $Root 'local-data/postgres-retention-hold.txt'
    try {
        $attributes = [IO.File]::GetAttributes($path)
    } catch [IO.FileNotFoundException] {
        return $false
    } catch [IO.DirectoryNotFoundException] {
        return $false
    }

    $file = [IO.FileInfo]::new($path)
    if (!$Expected -or ($attributes -band ([IO.FileAttributes]::Directory -bor [IO.FileAttributes]::ReparsePoint)) -or
        ($file.Directory.Attributes -band [IO.FileAttributes]::ReparsePoint) -or $file.Length -gt 132) {
        throw 'PostgreSQL retention hold requires a selected restore and a small regular file.'
    }
    $lines = [IO.File]::ReadAllLines($path)
    if ($lines.Length -ne 1 -or ![string]::Equals($lines[0], $Expected, [StringComparison]::Ordinal)) {
        throw 'PostgreSQL retention hold must contain only the selected verified volume name.'
    }

    Write-Warning 'Local restore hold active. Retention__Enabled=false for the APIs launched by this run. Check any already running services separately.'
    return $true
}

function Assert-LocalPostgresTargets {
    [CmdletBinding()]
    param([AllowEmptyString()][string]$Expected)

    if (!$Expected) { return }
    $ErrorActionPreference = 'Stop'
    foreach ($role in 'Auth','Category','Collaboration','Messaging','Realtime','Todo') {
        $key = "ConnectionStrings__${role}Database"
        $database = if ($role -eq 'Auth') { 'planora_auth_db' } else { 'planora_' + $role.ToLowerInvariant() }
        try {
            $settings = [System.Data.Common.DbConnectionStringBuilder]::new()
            $settings.set_ConnectionString([Environment]::GetEnvironmentVariable($key, 'Process'))
            $server = if ($settings.ContainsKey('Host')) { 'Host' } else { 'Server' }
            $catalog = if ($settings.ContainsKey('Database')) { 'Database' } else { 'Initial Catalog' }
            if ($settings[$server] -notin @('localhost','127.0.0.1') -or
                $settings['Port'] -ne '5433' -or $settings[$catalog] -cne $database) {
                throw 'Target mismatch'
            }
        } catch {
            throw "PostgreSQL target $key does not match the selected local stack."
        }
    }
}

function Assert-LocalPostgresMount {
    [CmdletBinding()]
    param([AllowEmptyString()][string]$Expected)

    if (!$Expected) { return }
    $ErrorActionPreference = 'Stop'
    $mount = @(docker inspect --type container --format '{{range .Mounts}}{{println .Name .Destination}}{{end}}' planora-postgres 2>$null)
    if ($LASTEXITCODE -ne 0 -or "$Expected /var/lib/postgresql/data" -cnotin $mount) {
        throw 'PostgreSQL is not using the selected volume. Application startup stopped.'
    }
}

Export-ModuleMember -Function 'Get-LocalPostgresVolumeArgs', 'Test-LocalPostgresRetentionHold', 'Assert-LocalPostgresTargets', 'Assert-LocalPostgresMount'
