# Installs dist\Hemline-Setup.exe on this PC and tries it, then removes it again. Made for GitHub's own throwaway PCs:
# it changes Windows' firewall and removes an installed Hemline, so it stops anywhere else.
$ErrorActionPreference = "Stop"
if (-not $env:GITHUB_ACTIONS) { throw "This is only for GitHub's test PCs. To try setup on your own PC, see docs\developers.md." }
$root = Split-Path $PSScriptRoot
$program = "$env:LOCALAPPDATA\Programs\Hemline"
$data = "$env:LOCALAPPDATA\Hemline"
$app = "http://localhost:3000"

function Confirm-That([string]$What, $Holds) {
    if (-not $Holds) { throw "Not so: $What" }
    Write-Host "  ok: $What"
}
function Wait-Until([string]$What, [scriptblock]$Test, [int]$Seconds = 120) {
    $end = (Get-Date).AddSeconds($Seconds)
    while ((Get-Date) -lt $end) { if (& $Test) { Write-Host "  ok: $What"; return }; Start-Sleep -Milliseconds 500 }
    throw "Never happened: $What"
}
function Test-Answers([string]$Url) { try { (Invoke-RestMethod $Url -TimeoutSec 3).app -eq "virtual-wardrobe" } catch { $false } }
function Get-Update { try { Invoke-RestMethod "$app/api/update" -TimeoutSec 3 } catch { $null } }
function Restart-Hemline {
    & "$program\Hemline.exe" --quit
    Wait-Until "it closes" { -not (Get-Listening 3000) }
    Start-Process "$program\Hemline.exe" "--background"
    Wait-Until "it opens again" { Test-Answers "$app/api/health" }
}

# A stand-in for the Releases page, with these app files under a higher number.
$pretend = "$env:RUNNER_TEMP\releases"
function Publish-Pretend([string]$Version, [switch]$Broken) {
    New-Item -ItemType Directory -Force $pretend | Out-Null
    $package = (Get-Item "$root\dist\Hemline-update-*.zip").FullName
    Copy-Item $package "$pretend\app.zip" -Force
    Add-Type -AssemblyName System.IO.Compression, System.IO.Compression.FileSystem
    $zip = [IO.Compression.ZipFile]::Open("$pretend\app.zip", "Update")
    $change = { param($Name, $Edit)
        $entry = $zip.Entries | Where-Object { $_.FullName.Replace("\", "/") -eq $Name }
        $reader = New-Object IO.StreamReader $entry.Open(); $text = $reader.ReadToEnd(); $reader.Dispose()
        $full = $entry.FullName; $entry.Delete()
        $writer = New-Object IO.StreamWriter $zip.CreateEntry($full).Open(); $writer.Write((& $Edit $text)); $writer.Dispose()
    }
    & $change "frontend/src/lib/releases.json" { param($Text) ([regex]'"version": "[^"]+"').Replace($Text, "`"version`": `"$Version`"", 1) }
    if ($Broken) { & $change "scripts/run.mjs" { "process.exit(3)" } }
    $zip.Dispose()
    $asset = @{ name = Split-Path $package -Leaf; size = (Get-Item "$pretend\app.zip").Length; digest = "sha256:" + (Get-FileHash "$pretend\app.zip").Hash.ToLower(); browser_download_url = "http://127.0.0.1:9100/app.zip" }
    [IO.File]::WriteAllText("$pretend\latest", (@{ tag_name = "v$Version"; body = "- Something new"; assets = @($asset) } | ConvertTo-Json -Depth 4))
}
function Get-Listening([int]$Port) { @(Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue).LocalAddress }

try {
    Write-Host "Install"
    $clock = [Diagnostics.Stopwatch]::StartNew()
    $setup = Start-Process "$root\dist\Hemline-Setup.exe" "--quiet" -Wait -PassThru
    Confirm-That "setup finished, after $([int]$clock.Elapsed.TotalSeconds) seconds" ($setup.ExitCode -eq 0)
    foreach ($folder in "Desktop", "Programs") { Confirm-That "there's an icon in $folder" (Test-Path (Join-Path ([Environment]::GetFolderPath($folder)) "Hemline.lnk")) }
    Confirm-That "Windows lists it under Installed apps" (Get-ItemProperty HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\Hemline).DisplayVersion
    Write-Host ("  it uses {0:N0} MB" -f ((Get-ChildItem $program, $data -Recurse -File | Measure-Object Length -Sum).Sum / 1MB))

    Write-Host "Open"
    Start-Process "$program\Hemline.exe" "--background"
    Wait-Until "the app answers" { Test-Answers "$app/api/health" }
    Confirm-That "only this PC can open it" ((Get-Listening 3000) -eq "127.0.0.1")

    Write-Host "Use"
    $json = @{ ContentType = "application/json"; WebSession = (New-Object Microsoft.PowerShell.Commands.WebRequestSession) }
    Invoke-RestMethod "$app/api/session" -WebSession $json.WebSession | Out-Null
    Confirm-That "the pages load" ((Invoke-WebRequest $app -UseBasicParsing).Content -match "Hemline")
    $python = "$program\python\python.exe"
    & $python -c "import onnxruntime, psutil, sys; own = [m.path for m in psutil.Process().memory_maps() if 'msvcp140' in m.path.lower()]; print(own); sys.exit(not any('hemline' in p.lower() for p in own))"
    Confirm-That "it brings Microsoft's runtime files along" ($LASTEXITCODE -eq 0)
    curl.exe -s -f -o "$env:RUNNER_TEMP\shared.exe" "$app/api/share"
    Confirm-That "'Give it to a friend' hands over the same setup file" ((Get-FileHash "$env:RUNNER_TEMP\shared.exe").Hash -eq (Get-FileHash "$root\dist\Hemline-Setup.exe").Hash)

    $env:HEMLINE_RELEASES = "http://127.0.0.1:9100/latest"
    New-Item -ItemType Directory -Force $pretend | Out-Null
    $releases = Start-Process $python "-m", "http.server", "9100", "--bind", "127.0.0.1", "--directory", $pretend -PassThru -WindowStyle Hidden

    Write-Host "Let phones in"
    Invoke-RestMethod "$app/api/phone/allow" -Method Post | Out-Null
    # On this PC nobody can press Continue, so do what it does.
    & "$program\Hemline.exe" --quit
    Wait-Until "it closes" { -not (Get-Listening 3000) }
    Start-Process "$root\dist\Hemline-Setup.exe" "--quiet", "--phones" -Wait
    Confirm-That "Windows' firewall has the rule" ((netsh advfirewall firewall show rule name=Hemline) -match "LocalSubnet")
    Start-Process "$program\Hemline.exe" "--background"
    Wait-Until "the app answers after an update" { Test-Answers "$app/api/health" }
    Confirm-That "other devices can reach it" ((Get-Listening 3000) -eq "0.0.0.0")
    $address = (Get-NetIPConfiguration | Where-Object IPv4DefaultGateway | Select-Object -First 1).IPv4Address.IPAddress
    Confirm-That "it answers at the PC's own address" (Test-Answers "http://${address}:3000/api/health")

    Write-Host "Update from inside the app"
    foreach ($next in "98.1", "98.2", "98.3", "98.4", "99.0") { # several, because a restart can go wrong now and then
        Publish-Pretend $next
        Restart-Hemline
        Confirm-That "it finds version $next" ((Invoke-RestMethod "$app/api/update").newest -eq $next)
        Invoke-RestMethod "$app/api/update" -Method Post | Out-Null
        Wait-Until "version $next is in place" { $now = Get-Update; if ($now.phase -eq "failed") { throw $now.message }; $now.current -eq $next -and $now.phase -eq "none" }
    }
    Wait-Until "Windows lists the new version" { (Get-ItemProperty HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\Hemline).DisplayVersion -eq "99.0" } 20
    Publish-Pretend "99.1" -Broken
    Restart-Hemline
    Invoke-RestMethod "$app/api/update" -Method Post | Out-Null
    Wait-Until "a new version that doesn't start is noticed" { (Get-Update).phase -eq "failed" }
    Confirm-That "the version before it is back" ((Get-Update).current -eq "99.0")

    Write-Host "Backend tests, with the installed Python"
    & "$program\Hemline.exe" --quit
    Wait-Until "it closes" { -not (Get-Listening 3000) }
    Stop-Process $releases.Id
    $env:HEMLINE_RELEASES = $null
    & $python -m pip install --quiet --disable-pip-version-check --target "$env:RUNNER_TEMP\pytest" pytest
    $env:PYTHONPATH = "$env:RUNNER_TEMP\pytest"
    $env:U2NET_HOME = "$data\data"
    Push-Location "$root\backend"
    & $python -m pytest -q -p no:cacheprovider
    $tests = $LASTEXITCODE
    Pop-Location
    $env:PYTHONPATH = $null
    Confirm-That "all backend tests pass" ($tests -eq 0)

    Write-Host "Remove"
    Start-Process "$program\Hemline.exe" "--uninstall", "--quiet" -Wait
    Wait-Until "the program is gone" { -not (Test-Path $program) } 30
    Confirm-That "the icon is gone" (-not (Test-Path (Join-Path ([Environment]::GetFolderPath("Desktop")) "Hemline.lnk")))
    Confirm-That "the clothes are still there" (Test-Path "$data\data\wardrobe.db")
} finally {
    New-Item -ItemType Directory -Force "$root\logs" | Out-Null
    Copy-Item "$data\*.log" "$root\logs" -ErrorAction SilentlyContinue
    if (-not $?) { Get-Content "$data\setup.log" -Tail 40 -ErrorAction SilentlyContinue }
}
