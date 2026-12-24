#requires -Version 7
# Shared by setup, staging and name verification. Only the repository's simple
# quoted TOML fields are accepted here. The offline tests also parse full TOML.
function Get-FlyField([string[]]$Lines, [string]$Key, [string]$File) {
    $escaped = [regex]::Escape($Key)
    $found = @($Lines -cmatch "^\s*$escaped\s*=")
    if ($found.Count -ne 1 -or $found[0] -cnotmatch '^\s*\w+\s*=\s*"([^"]+)"\s*(?:#.*)?$') {
        throw "Invalid or missing $Key in $File."
    }
    return $Matches[1]
}

function Get-FlyPlan {
    $services = 'Auth', 'Category', 'Todo', 'Messaging', 'Collaboration', 'Realtime'
    $roles = $services + 'Gateway', 'Migrator'
    $files = @(Get-ChildItem -LiteralPath $PSScriptRoot -File -Filter '*.fly.toml')
    $expected = @($roles | ForEach-Object { $_.ToLowerInvariant() + '.fly.toml' })
    if ($files.Count -ne $expected.Count -or ($files.Name | Where-Object { $_ -cnotin $expected })) {
        throw "Expected exactly these active manifests: $($expected -join ', ')."
    }

    $common = 'JwtSettings__Secret', 'GrpcSettings__ServiceKey', 'ConnectionStrings__Redis',
              'RabbitMq__HostName', 'RabbitMq__UserName', 'RabbitMq__Password'
    $telemetry = 'OTEL_EXPORTER_OTLP_ENDPOINT', 'OTEL_EXPORTER_OTLP_HEADERS', 'LOKI_URL', 'LOKI_USER', 'LOKI_TOKEN'
    $mail = 'Email__Provider', 'Email__Username', 'Email__Password', 'Email__SmtpHost', 'Email__SmtpPort',
            'Email__EnableSsl', 'Email__FromEmail', 'Email__FromName', 'Frontend__BaseUrl'
    $clients = @{
        Todo = 'Auth', 'Category'
        Messaging = 'Auth'
        Collaboration = 'Auth', 'Todo'
        Realtime = 'Todo'
    }
    $databases = @($services | ForEach-Object { "ConnectionStrings__$($_)Database" })
    foreach ($role in $roles) {
        $slug = $role.ToLowerInvariant()
        $file = "$slug.fly.toml"
        $lines = @(Get-Content -LiteralPath (Join-Path $PSScriptRoot $file))
        $header = foreach ($line in $lines) {
            if ($line -match '^\s*\[') { break }
            $line
        }
        $app = Get-FlyField $header 'app' $file
        $region = Get-FlyField $header 'primary_region' $file
        if ($app -cne "planora-$slug" -or $region -cnotmatch '^[a-z0-9]{3}$') {
            throw "Unexpected app or primary_region in $file."
        }
        $defaults = @{}
        $inEnv = $false
        $environment = foreach ($line in $lines) {
            if ($line -match '^\s*\[') { $inEnv = $line -cmatch '^\s*\[env\]\s*(?:#.*)?$' }
            elseif ($inEnv) { $line }
        }
        foreach ($target in $clients[$role]) {
            $key = "GrpcServices__$($target)Api"
            $defaults[$key] = Get-FlyField $environment $key $file
        }
        $optional = $telemetry
        if ($role -eq 'Migrator') {
            $required = $databases
            $optional = @()
        } elseif ($role -eq 'Gateway') {
            $required = @('JwtSettings__Secret')
        } else {
            $required = $common + "ConnectionStrings__$($role)Database"
            if ($role -eq 'Auth') { $optional = $optional + $mail }
        }
        [pscustomobject]@{
            App = $app
            Region = $region
            Required = $required
            Optional = $optional
            Defaults = $defaults
        }
    }
}

# Never forward CLI diagnostics or native exceptions containing argument values.
function Invoke-FlyCli([string[]]$Arguments) {
    try {
        $output = & flyctl @Arguments 2>$null
        if ($LASTEXITCODE -eq 0) {
            return @{ Ok = $true; Output = ($output -join [Environment]::NewLine) }
        }
    } catch { }
    return @{ Ok = $false; Output = '' }
}

function Read-FlyJson([string[]]$Arguments, [string]$Subject, [switch]$Array) {
    $result = Invoke-FlyCli $Arguments
    if ($result.Ok) {
        try {
            $data = ConvertFrom-Json -InputObject $result.Output -NoEnumerate -ErrorAction Stop
            if ($Array -and $data -is [array]) { return ,$data }
            if (!$Array -and $data -is [pscustomobject]) { return $data }
        } catch { }
    }
    throw "$Subject unknown (command failed or invalid JSON response)."
}
