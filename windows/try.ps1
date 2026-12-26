# Installs dist\Hemline-Setup.exe on this PC and tries it, then removes it again. Made for GitHub's own throwaway PCs:
# it changes Windows' firewall and removes an installed Hemline, so it stops anywhere else.
$ErrorActionPreference = "Stop"
if (-not $env:GITHUB_ACTIONS) { throw "This is only for GitHub's test PCs. To try setup on your own PC, see docs\developers.md." }
$root = Split-Path $PSScriptRoot
$program = "$env:LOCALAPPDATA\Programs\Hemline"
$data = "$env:LOCALAPPDATA\Hemline"
$app = "http://localhost:3000"

function Confirm-That([string]$What, $True) {
    if (-not $True) { throw "Not so: $What" }
    Write-Host "  ok: $What"
}
function Wait-Until([string]$What, [scriptblock]$Test, [int]$Seconds = 120) {
    $end = (Get-Date).AddSeconds($Seconds)
    while ((Get-Date) -lt $end) { if (& $Test) { Write-Host "  ok: $What"; return }; Start-Sleep -Milliseconds 500 }
    throw "Never happened: $What"
}
function Test-Answers([string]$Url) { try { (Invoke-RestMethod $Url -TimeoutSec 3).app -eq "virtual-wardrobe" } catch { $false } }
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

    Write-Host "Backend tests, with the installed Python"
    & "$program\Hemline.exe" --quit
    Wait-Until "it closes" { -not (Get-Listening 3000) }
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
