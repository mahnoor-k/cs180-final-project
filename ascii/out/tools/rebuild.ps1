[CmdletBinding()]
param(
    [string]$PythonExe,
    [string]$Destination
)
$ErrorActionPreference = 'Stop'
$sourceRoot = Split-Path -Parent $PSScriptRoot
$projectRoot = Split-Path -Parent $sourceRoot
if (-not $Destination) { $Destination = Join-Path $projectRoot 'rebuilt' }
$target = [IO.Path]::GetFullPath($Destination)
if ($target -eq [IO.Path]::GetFullPath($sourceRoot)) { throw 'Use a separate output directory so the current game remains playable during the bake.' }
if (-not $PythonExe) {
    if (Get-Command py -ErrorAction SilentlyContinue) {
        $PythonExe = & py -3.12 -c 'import sys; print(sys.executable)'
    } elseif (Test-Path 'C:\Python312\python.exe') { $PythonExe = 'C:\Python312\python.exe' }
    else { $PythonExe = (Get-Command python -ErrorAction Stop).Source }
}
$packages = Join-Path $projectRoot '.builddeps'
$cache = Join-Path $projectRoot '.build-cache'
New-Item -ItemType Directory -Force $cache,$packages | Out-Null
$env:PYTHONNOUSERSITE='1'
$env:PYTHONDONTWRITEBYTECODE='1'
$env:PYTHONPATH=$packages
$env:TMP=$cache
$env:TEMP=$cache
$env:PIP_CACHE_DIR=Join-Path $cache 'pip'
& $PythonExe -s -c 'import numpy, PIL, scipy, shapely, laspy, lazrs; from shapely import constrained_delaunay_triangles'
if ($LASTEXITCODE -ne 0) {
    & $PythonExe -s -m pip install --disable-pip-version-check --target $packages --upgrade --only-binary=:all: -r (Join-Path $PSScriptRoot 'requirements.txt')
    if ($LASTEXITCODE -ne 0) { throw 'Could not install the local build dependencies.' }
}
New-Item -ItemType Directory -Force $target,(Join-Path $target 'data\source'),(Join-Path $target 'tools'),(Join-Path $target 'src'),(Join-Path $target 'screenshots') | Out-Null
Get-ChildItem -LiteralPath (Join-Path $sourceRoot 'data\source') -File | Copy-Item -Destination (Join-Path $target 'data\source')
Get-ChildItem -LiteralPath $PSScriptRoot -File | Copy-Item -Destination (Join-Path $target 'tools')
Get-ChildItem -LiteralPath (Join-Path $sourceRoot 'src') -Filter '*.cs' | Copy-Item -Destination (Join-Path $target 'src')
foreach ($file in @('README.md','PROGRESS.md','Play.cmd')) { Copy-Item -LiteralPath (Join-Path $sourceRoot $file) -Destination $target -Force }
foreach ($step in @('build_world.py','font.py','survey_map.py','bells.py','bake.py','verify_world.py')) {
    Write-Host "Running $step"
    & $PythonExe -s (Join-Path $target "tools\$step")
    if ($LASTEXITCODE -ne 0) { throw "Failed during $step." }
}
& (Join-Path $target 'tools\build_game.ps1')
$game = Join-Path $target 'CampusWalks.exe'
foreach ($arguments in @('--check','--screenshots','--facades screenshots/facades')) {
    $test = Start-Process -FilePath $game -ArgumentList $arguments -WorkingDirectory $target -WindowStyle Hidden -PassThru -Wait
    if ($test.ExitCode -ne 0) { throw "$arguments failed. See diagnostic.txt in $target." }
}
foreach ($step in @('walk_routes.py','motion.py')) {
    & $PythonExe -s (Join-Path $target "tools\$step")
    if ($LASTEXITCODE -ne 0) { throw "Failed during $step." }
}
Write-Host "Rebuilt and verified: $game"
