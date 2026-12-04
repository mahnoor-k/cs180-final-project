$ErrorActionPreference='Stop'
$native=(Resolve-Path "$PSScriptRoot/../out").Path
$dest=(Resolve-Path "$PSScriptRoot/dist/data").Path
$tmp=Join-Path ([System.IO.Path]::GetTempPath()) ([Guid]::NewGuid().ToString())
New-Item -Type Directory $tmp | Out-Null
Copy-Item "$native\CampusWalks.exe" $tmp
& "$env:WINDIR/Microsoft.NET/Framework64/v4.0.30319/csc.exe" /nologo /out:"$tmp\ExportLife.exe" /reference:"$native\CampusWalks.exe" /reference:System.Drawing.dll /reference:System.Windows.Forms.dll /reference:System.Web.Extensions.dll "$PSScriptRoot\ExportLife.cs"
if ($LASTEXITCODE) { throw "Compilation failed" }
& "$tmp\ExportLife.exe" $native $dest
if ($LASTEXITCODE) { throw "Asset export failed" }
Copy-Item "$native/data/map.png","$native/data/carillon.wav" $dest -Force


