#requires -Version 5.1
# A synthetic Web SDK app exercises the real publish rules without loading service configuration.
param([string]$DockerContext)
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).ProviderPath
$temp = (Resolve-Path -LiteralPath ([IO.Path]::GetTempPath())).ProviderPath
$work = Join-Path $temp ('planora-publish-' + [Guid]::NewGuid().ToString('N'))
# Both release lists are explicit. A missing designer can compile successfully
# but leave the container with an older EF target than the running model.
$migrations = @(Get-Content -LiteralPath (Join-Path $root '.gitignore') |
    Where-Object { $_ -cmatch '^!/Services/[A-Za-z0-9]+/[A-Za-z0-9]+[A-Za-z0-9.]+/Migrations/[A-Za-z0-9_][A-Za-z0-9_.]+\.cs$' } |
    ForEach-Object { $_.Substring(2) })
$dockerRules = Get-Content -LiteralPath (Join-Path $root '.dockerignore')
if (!$migrations.Count) { throw 'No reviewed service migration paths found.' }
$missing = @($migrations | Where-Object { $dockerRules -cnotcontains "!$_" -or ![IO.File]::Exists((Join-Path $root $_)) })
if ($missing.Count) { throw "Reviewed migrations missing from the Docker context: $($missing -join ', ')" }
"Checked $($migrations.Count) migration source paths against the Docker context."
$null = New-Item -ItemType Directory -Path $work
$public = @('appsettings.json', 'appsettings.Docker.json')
$privateFiles = @('appsettings.Development.json', 'appsettings.Staging.json', 'appsettings.Production.json')

function New-PlanoraPublishInputs([string]$Folder) {
    foreach ($file in $public + $privateFiles) {
        Set-Content -LiteralPath (Join-Path $Folder $file) -Value '{}' -Encoding Ascii
    }
    foreach ($category in 'avatars', 'uploads', 'static') {
        $dir = New-Item -ItemType Directory -Path (Join-Path $Folder "wwwroot/$category/fixture") -Force
        Set-Content -LiteralPath (Join-Path $dir.FullName "$category-probe.txt") -Value 'test' -Encoding Ascii
    }
}

function Test-PlanoraPublishedSettings([string]$Folder, [string]$Prefix = '') {
    # ASP.NET loads the exact path on Linux. A matching leaf elsewhere is not enough.
    $files = @(Get-ChildItem -LiteralPath $Folder -File -Recurse -Force)
    $paths = @($files | ForEach-Object {
        $_.FullName.Substring($Folder.Length + 1).Replace([IO.Path]::DirectorySeparatorChar, [char]'/')
    })
    $expected = @($public | ForEach-Object { $Prefix + $_ })
    $actual = @($paths | Where-Object { $_ -match '(^|/)appsettings[^/]*\.json$' })
    if (Compare-Object $expected $actual -CaseSensitive) { throw "Unexpected settings in $Folder" }
    if ($paths -cnotcontains ($Prefix + 'wwwroot/static/fixture/static-probe.txt')) { throw 'Public static asset missing' }
    if ($files.Name -match '^(avatars|uploads)-probe') { throw 'Runtime upload in artifact' }
    foreach ($manifest in $files | Where-Object Name -Like '*.staticwebassets*.json') {
        if ((Get-Content -LiteralPath $manifest.FullName -Raw) -match '(avatars|uploads)-probe') {
            throw 'Runtime upload in static asset metadata'
        }
    }
}

try {
    $api = New-Item -ItemType Directory -Path (Join-Path $work 'Services/TestApi/Planora.Test.Api') -Force
    New-PlanoraPublishInputs $api.FullName
    Copy-Item -LiteralPath (Join-Path $root 'Directory.Build.props') -Destination $work
    $project = Join-Path $api.FullName 'Probe.csproj'
    Set-Content -LiteralPath $project -Encoding Ascii -Value '<Project Sdk="Microsoft.NET.Sdk.Web"><PropertyGroup><OutputType>Library</OutputType></PropertyGroup></Project>'
    $config = Join-Path $work 'NuGet.Config'
    Set-Content -LiteralPath $config -Encoding Ascii -Value '<configuration><packageSources><clear /></packageSources></configuration>'
    $output = Join-Path $work 'published'
    dotnet publish $project --configuration Release --configfile $config --output $output --verbosity quiet
    if ($LASTEXITCODE) { throw 'Synthetic publish failed' }
    Test-PlanoraPublishedSettings $output
    'Web SDK publish excludes local settings and runtime uploads.'

    if ($DockerContext) {
        $endpoint = docker context inspect $DockerContext --format '{{.Endpoints.docker.Host}}'
        if ($LASTEXITCODE -or $endpoint -notmatch '^(npipe|unix)://') { throw 'Use a local Docker context' }
        $context = New-Item -ItemType Directory -Path (Join-Path $work 'context')
        $service = New-Item -ItemType Directory -Path (Join-Path $context.FullName 'Services/TestApi/Planora.Test.Api') -Force
        New-PlanoraPublishInputs $service.FullName
        foreach ($file in $migrations) {
            $inputPath = Join-Path $context.FullName $file
            [void][IO.Directory]::CreateDirectory((Split-Path $inputPath -Parent))
            [IO.File]::WriteAllText($inputPath,'fixture')
        }
        Copy-Item -LiteralPath (Join-Path $root '.dockerignore') -Destination $context.FullName
        Set-Content -LiteralPath (Join-Path $context.FullName 'Dockerfile') -Encoding Ascii -Value @('FROM scratch', 'COPY Services/ Services/')
        $result = Join-Path $work 'image'
        docker --context $DockerContext buildx build --network=none --output "type=local,dest=$result" $context.FullName
        if ($LASTEXITCODE) { throw 'Synthetic Docker build failed' }
        Test-PlanoraPublishedSettings $result -Prefix 'Services/TestApi/Planora.Test.Api/'
        foreach ($file in $migrations) {
            if (![IO.File]::Exists((Join-Path $result $file))) { throw "Migration missing from Docker COPY: $file" }
        }
        'Docker directory context includes reviewed migrations and excludes local settings and runtime uploads.'
    }
} finally {
    $resolved = (Resolve-Path -LiteralPath $work).ProviderPath
    if ($resolved -ne $work -or (Split-Path -Parent $resolved) -ne $temp.TrimEnd('\', '/') -or
        (Split-Path -Leaf $resolved) -notmatch '^planora-publish-[0-9a-f]{32}$' -or
        ((Get-Item -LiteralPath $resolved -Force).Attributes -band [IO.FileAttributes]::ReparsePoint) -or
        (Get-ChildItem -LiteralPath $resolved -Force -Recurse -Attributes ReparsePoint)) {
        throw 'Unexpected publish fixture path'
    }
    Remove-Item -LiteralPath $resolved -Recurse -Force
}
