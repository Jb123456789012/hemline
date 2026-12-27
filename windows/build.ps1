# Makes dist\Hemline-Setup.exe, the one file that installs Hemline on a Windows PC, and dist\Hemline-update-1.zip, which
# the Update button in an installed Hemline fetches. The number is the Edition in Shared.cs.
#   powershell -ExecutionPolicy Bypass -File windows\build.ps1
# It needs Node.js. The C# compiler comes with Windows. Close Hemline first if it runs from this folder.
param([string]$Downloads = "$PSScriptRoot\downloads.txt", [string]$Out = "$PSScriptRoot\..\dist")
$ErrorActionPreference = "Stop"
$root = Split-Path $PSScriptRoot
$frontend = "$root\frontend"
$version = (Get-Content "$frontend\src\lib\releases.json" -Raw -Encoding UTF8 | ConvertFrom-Json)[0].version

function Invoke-Step([string]$What, [scriptblock]$Do) {
    Write-Host $What
    & $Do
    if ($LASTEXITCODE) { throw "$What failed." }
}

Invoke-Step "Checking that Hemline is closed" { node "$root\scripts\run.mjs" --check-closed }
New-Item -ItemType Directory -Force $Out | Out-Null
$Out = (Resolve-Path $Out).Path
$stage = "$Out\stage"
if (Test-Path $stage) { Remove-Item $stage -Recurse -Force }

Push-Location $frontend
try {
    if (-not (Test-Path node_modules\next)) { Invoke-Step "Getting the web packages" { npm ci --no-fund --no-audit --loglevel=error } }
    $env:HEMLINE_SETUP_BUILD = "1"
    Invoke-Step "Building the pages" { npx next build }
} finally {
    $env:HEMLINE_SETUP_BUILD = $null
    Pop-Location
}

Write-Host "Collecting the files"
$app = New-Item -ItemType Directory "$stage\app"
Copy-Item "$frontend\.next\standalone" "$app\frontend" -Recurse
Copy-Item "$frontend\.next\static" "$app\frontend\.next\static" -Recurse
Copy-Item "$frontend\public" "$app\frontend\public" -Recurse
New-Item -ItemType Directory "$app\frontend\src\lib", "$app\backend", "$app\scripts" | Out-Null
Copy-Item "$frontend\src\lib\releases.json" "$app\frontend\src\lib"
Copy-Item "$root\backend\app", "$root\backend\workflows" "$app\backend" -Recurse
Copy-Item "$root\backend\requirements.txt", "$root\backend\constraints.txt", "$root\backend\windows-runtime.txt" "$app\backend"
Copy-Item "$root\scripts\run.mjs" "$app\scripts"
Copy-Item $Downloads "$app\downloads.txt"
Get-ChildItem $app -Recurse -Directory -Filter __pycache__ | Remove-Item -Recurse -Force
Remove-Item "$frontend\.next" -Recurse -Force # it only suits the setup program, so start.bat builds its own again

# The licenses of what's inside.
$licenses = New-Item -ItemType Directory "$app\licenses"
$names = @("lucide-react", "tailwindcss") + @(Get-ChildItem "$app\frontend\node_modules" -Directory | ForEach-Object {
    if ($_.Name.StartsWith("@")) { $scope = $_.Name; Get-ChildItem $_.FullName -Directory | ForEach-Object { "$scope\$($_.Name)" } } else { $_.Name }
})
foreach ($name in $names) {
    Get-ChildItem "$frontend\node_modules\$name" -File -ErrorAction SilentlyContinue | Where-Object Name -Match "^licen[sc]e" | Select-Object -First 1 |
        ForEach-Object { Copy-Item $_.FullName "$licenses\$($name -replace '[\\@]', '_').txt" }
}
Copy-Item "$frontend\src\fonts\*.txt" $licenses

Add-Type -AssemblyName System.IO.Compression.FileSystem
[IO.Compression.ZipFile]::CreateFromDirectory($app, "$stage\app.zip")
$number = (@($version.Split(".")) + "0", "0", "0")[0..3] -join "."
Set-Content "$stage\Version.cs" "[assembly: System.Reflection.AssemblyVersion(`"$number`")]`n[assembly: System.Reflection.AssemblyFileVersion(`"$number`")]`n[assembly: System.Reflection.AssemblyInformationalVersion(`"$version`")]"
$resources = @{ "app.zip" = "$stage\app.zip"; "hemline.ico" = "$root\scripts\hemline.ico"; "art.png" = "$PSScriptRoot\art.png" }
$parts = @($resources.Keys | ForEach-Object { "/resource:$($resources[$_]),$_" })
Invoke-Step "Making the setup program" {
    & "$env:SystemRoot\Microsoft.NET\Framework64\v4.0.30319\csc.exe" /nologo /target:winexe /platform:x64 /optimize+ /warn:4 "/out:$Out\Hemline-Setup.exe" "/win32icon:$root\scripts\hemline.ico" "/win32manifest:$PSScriptRoot\app.manifest" `
        /reference:System.IO.Compression.dll /reference:System.IO.Compression.FileSystem.dll $parts "$PSScriptRoot\Shared.cs" "$PSScriptRoot\Setup.cs" "$PSScriptRoot\Tray.cs" "$PSScriptRoot\Uninstall.cs" "$stage\Version.cs"
}
Set-Content "$Out\Hemline-Setup.version" $version
$edition = [regex]::Match((Get-Content "$PSScriptRoot\Shared.cs" -Raw), "Edition = (\d+);").Groups[1].Value
Remove-Item "$Out\Hemline-update-*.zip"
Move-Item "$stage\app.zip" "$Out\Hemline-update-$edition.zip"
Remove-Item $stage -Recurse -Force
"{0}: version {1}, {2:N1} MB" -f "$Out\Hemline-Setup.exe", $version, ((Get-Item "$Out\Hemline-Setup.exe").Length / 1MB)
