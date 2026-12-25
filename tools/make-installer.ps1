# Makes Verti's installer: artifacts\Verti-Setup-<version>.exe (and the same build as a zip).
#   powershell -ExecutionPolicy Bypass -File tools\make-installer.ps1
# Needs the .NET 10 SDK and Inno Setup 6 (winget install JRSoftware.InnoSetup). The version is <Version> in
# Verti.App.csproj. Build it on a PC that has google-client.json (see README): the installer carries what the build
# carries, so without that file the installed Verti can't sign in to Google.
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
$project = Join-Path $root 'src\Verti.App\Verti.App.csproj'
$version = ([xml](Get-Content $project)).Project.PropertyGroup.Version | Where-Object { $_ } | Select-Object -First 1
if (-not $version) { throw "No <Version> in $project" }

$iscc = @(
    (Get-Command ISCC.exe -ErrorAction SilentlyContinue).Source,
    "${env:ProgramFiles(x86)}\Inno Setup 6\ISCC.exe",
    "$env:ProgramFiles\Inno Setup 6\ISCC.exe",
    "$env:LOCALAPPDATA\Programs\Inno Setup 6\ISCC.exe"
) | Where-Object { $_ -and (Test-Path $_) } | Select-Object -First 1
if (-not $iscc) { throw 'Inno Setup 6 was not found. Install it: winget install JRSoftware.InnoSetup' }

$artifacts = Join-Path $root 'artifacts'
$publish = Join-Path $artifacts 'publish'
if (Test-Path $publish) { Remove-Item $publish -Recurse -Force }

# The same build as the owner's daily copy (README, "Run"), into a folder of its own.
dotnet publish $project -c Release -o $publish
if ($LASTEXITCODE) { throw 'dotnet publish failed' }

& $iscc "/DAppVersion=$version" "/DSource=$publish" "/O$artifacts" (Join-Path $root 'installer\Verti.iss')
if ($LASTEXITCODE) { throw 'Inno Setup failed' }

$zip = Join-Path $artifacts "Verti-$version.zip"
if (Test-Path $zip) { Remove-Item $zip -Force }
Compress-Archive -Path (Join-Path $publish '*') -DestinationPath $zip

Get-Item (Join-Path $artifacts "Verti-Setup-$version.exe"), $zip | Format-Table Name, @{ n = 'MB'; e = { [math]::Round($_.Length / 1MB, 1) } }
