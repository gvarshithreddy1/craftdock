# ==============================================================================
#  CraftDock Launcher — 1-Command Fresh OS Installer (Windows 10/11 PowerShell)
#  Installs Git + Node.js 22 LTS (via winget), clones CraftDock, builds everything,
#  creates a Desktop & Start Menu shortcut, and opens the Setup Wizard!
# ==============================================================================

$ErrorActionPreference = "Stop"

$RepoUrl = if ($env:CRAFTDOCK_REPO) { $env:CRAFTDOCK_REPO } else { "https://github.com/gvarshithreddy1/craftdock.git" }
$InstallDir = if ($env:CRAFTDOCK_DIR) { $env:CRAFTDOCK_DIR } else { Join-Path $env:USERPROFILE "CraftDock" }

Write-Host ""
Write-Host "==================================================" -ForegroundColor Cyan
Write-Host "   CraftDock Launcher - Fresh OS 1-Command Setup  " -ForegroundColor Cyan
Write-Host "==================================================" -ForegroundColor Cyan
Write-Host ""

function Refresh-Path {
    $machinePath = [System.Environment]::GetEnvironmentVariable("Path", "Machine")
    $userPath = [System.Environment]::GetEnvironmentVariable("Path", "User")
    $env:Path = "$machinePath;$userPath"
}

function Get-NodeMajor {
    try {
        $v = (& node -v 2>$null)
        if ($v -match "^v(\d+)") { return [int]$Matches[1] }
    } catch {}
    return 0
}

# Detect if running locally inside an existing CraftDock repo
if ($PSScriptRoot -and (Test-Path (Join-Path $PSScriptRoot "package.json")) -and (Test-Path (Join-Path $PSScriptRoot "desktop"))) {
    $InstallDir = $PSScriptRoot
    Write-Host "[CraftDock] Using local directory: $InstallDir" -ForegroundColor Cyan
}

# 1. Ensure Git is installed
if (-not (Get-Command git -ErrorAction SilentlyContinue)) {
    Write-Host "[CraftDock] Installing Git via winget..." -ForegroundColor Cyan
    winget install --id Git.Git -e --source winget --accept-source-agreements --accept-package-agreements --silent
    Refresh-Path
}
if (-not (Get-Command git -ErrorAction SilentlyContinue)) {
    throw "Git could not be installed automatically. Please install Git from https://git-scm.com/download/win and re-run."
}
Write-Host "[OK] Git ready" -ForegroundColor Green

# 2. Ensure Node.js 22+ LTS is installed
if ((Get-NodeMajor) -lt 22) {
    Write-Host "[CraftDock] Installing Node.js 22 LTS via winget..." -ForegroundColor Cyan
    winget install --id OpenJS.NodeJS.LTS -e --source winget --accept-source-agreements --accept-package-agreements --silent
    Refresh-Path
}
if ((Get-NodeMajor) -lt 22) {
    throw "Node.js 22+ is required. Please install Node.js LTS from https://nodejs.org and re-run."
}
Write-Host "[OK] Node.js $(& node -v) ready" -ForegroundColor Green

# 3. Clone or update CraftDock
if (-not (Test-Path (Join-Path $InstallDir "package.json"))) {
    if (-not $RepoUrl) {
        throw "Set `$env:CRAFTDOCK_REPO='<your-github-repo-url>' before running outside the CraftDock folder."
    }
    Write-Host "[CraftDock] Cloning CraftDock into $InstallDir..." -ForegroundColor Cyan
    & git clone --depth 1 $RepoUrl $InstallDir
} elseif ((Test-Path (Join-Path $InstallDir ".git")) -and ($InstallDir -ne $PSScriptRoot)) {
    Write-Host "[CraftDock] Updating CraftDock in $InstallDir..." -ForegroundColor Cyan
    & git -C $InstallDir pull --ff-only
}

Set-Location $InstallDir

# 4. Install dependencies, download Electron binary & build
Write-Host "[CraftDock] Installing dependencies (agent, web, desktop)..." -ForegroundColor Cyan
& npm --prefix agent install --no-audit --no-fund
& npm --prefix web install --no-audit --no-fund
& npm --prefix desktop install --no-audit --no-fund

$ElectronExe = Join-Path $InstallDir "desktop\node_modules\electron\dist\electron.exe"
if (-not (Test-Path $ElectronExe)) {
    Write-Host "[CraftDock] Downloading Electron desktop runtime..." -ForegroundColor Cyan
    Push-Location (Join-Path $InstallDir "desktop")
    & node node_modules\electron\install.js
    Pop-Location
}

Write-Host "[CraftDock] Building CraftDock Agent & UI..." -ForegroundColor Cyan
& npm run build
Write-Host "[OK] CraftDock built successfully" -ForegroundColor Green

# 5. Create silent launcher wrapper + Desktop & Start Menu shortcuts
$LauncherVbs = Join-Path $InstallDir "desktop\launch-craftdock.vbs"
$DesktopDir = Join-Path $InstallDir "desktop"
@"
Set WshShell = CreateObject("WScript.Shell")
WshShell.CurrentDirectory = "$DesktopDir"
WshShell.Run """$ElectronExe"" .", 0, False
"@ | Set-Content -Path $LauncherVbs -Encoding ASCII

$WshShell = New-Object -ComObject WScript.Shell
$DesktopShortcut = Join-Path ([Environment]::GetFolderPath("Desktop")) "CraftDock Launcher.lnk"
$StartMenuShortcut = Join-Path ([Environment]::GetFolderPath("Programs")) "CraftDock Launcher.lnk"

foreach ($lnkPath in @($DesktopShortcut, $StartMenuShortcut)) {
    $sc = $WshShell.CreateShortcut($lnkPath)
    $sc.TargetPath = "wscript.exe"
    $sc.Arguments = """$LauncherVbs"""
    $sc.WorkingDirectory = $DesktopDir
    $sc.Description = "CraftDock Modded Minecraft Launcher"
    $sc.Save()
}

Write-Host "[OK] Created Desktop & Start Menu shortcut: CraftDock Launcher" -ForegroundColor Green
Write-Host "[OK] Java 21, Minecraft, Fabric Loader, mods & playit tunnel auto-download inside the app." -ForegroundColor Green
Write-Host ""
Write-Host "[CraftDock] Launching CraftDock Launcher (Setup Wizard will open automatically)..." -ForegroundColor Cyan

Start-Process -FilePath "wscript.exe" -ArgumentList """$LauncherVbs"""
Write-Host "[OK] CraftDock Launcher started!" -ForegroundColor Green
