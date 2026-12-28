#requires -Version 5.1
# A synthetic Web SDK app exercises the real publish rules without loading service configuration.
param([string]$DockerContext)
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).ProviderPath
$temp = (Resolve-Path -LiteralPath ([IO.Path]::GetTempPath())).ProviderPath
$work = Join-Path $temp ('planora-publish-' + [Guid]::NewGuid().ToString('N'))
$null = New-Item -ItemType Directory -Path $work
$public = @('appsettings.json', 'appsettings.Docker.json')
$privateFiles = @('appsettings.Development.json', 'appsettings.Staging.json', 'appsettings.Production.json')

function Test-PlanoraPublishedSettings([string]$Folder) {
    $actual = @(Get-ChildItem -LiteralPath $Folder -File -Recurse -Filter 'appsettings*.json' | ForEach-Object { $_.Name })
    if (Compare-Object $public $actual) { throw "Unexpected settings in $Folder" }
}

try {
    $api = New-Item -ItemType Directory -Path (Join-Path $work 'Services/TestApi/Planora.Test.Api') -Force
    foreach ($file in $public + $privateFiles) {
        Set-Content -LiteralPath (Join-Path $api.FullName $file) -Value '{}' -Encoding Ascii
    }
    Copy-Item -LiteralPath (Join-Path $root 'Directory.Build.props') -Destination $work
    $project = Join-Path $api.FullName 'Probe.csproj'
    Set-Content -LiteralPath $project -Encoding Ascii -Value '<Project Sdk="Microsoft.NET.Sdk.Web"><PropertyGroup><OutputType>Library</OutputType></PropertyGroup></Project>'
    $config = Join-Path $work 'NuGet.Config'
    Set-Content -LiteralPath $config -Encoding Ascii -Value '<configuration><packageSources><clear /></packageSources></configuration>'
    $output = Join-Path $work 'published'
    dotnet publish $project --configuration Release --configfile $config --output $output --verbosity quiet
    if ($LASTEXITCODE) { throw 'Synthetic publish failed' }
    Test-PlanoraPublishedSettings $output
    'Web SDK publish keeps only shared and Docker settings.'

    if ($DockerContext) {
        $endpoint = docker context inspect $DockerContext --format '{{.Endpoints.docker.Host}}'
        if ($LASTEXITCODE -or $endpoint -notmatch '^(npipe|unix)://') { throw 'Use a local Docker context' }
        $context = New-Item -ItemType Directory -Path (Join-Path $work 'context')
        $service = New-Item -ItemType Directory -Path (Join-Path $context.FullName 'Services/TestApi/Planora.Test.Api') -Force
        foreach ($file in $public + $privateFiles) {
            Set-Content -LiteralPath (Join-Path $service.FullName $file) -Value '{}' -Encoding Ascii
        }
        Copy-Item -LiteralPath (Join-Path $root '.dockerignore') -Destination $context.FullName
        Set-Content -LiteralPath (Join-Path $context.FullName 'Dockerfile') -Encoding Ascii -Value @('FROM scratch', 'COPY Services/ Services/')
        $result = Join-Path $work 'image'
        docker --context $DockerContext buildx build --network=none --output "type=local,dest=$result" $context.FullName
        if ($LASTEXITCODE) { throw 'Synthetic Docker build failed' }
        Test-PlanoraPublishedSettings $result
        'Docker directory context keeps only shared and Docker settings.'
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
