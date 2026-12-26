# ==============================================================================
#  CraftDock Launcher - 1-Command Fresh OS Installer (Windows 10/11 PowerShell)
#  Installs Git + Node.js 22 LTS (winget or automatic portable fallback),
#  clones CraftDock, builds everything, creates Desktop & Start Menu shortcuts,
#  and opens the Setup Wizard.
# ==============================================================================

$ErrorActionPreference = "Stop"
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$RepoUrl = if ($env:CRAFTDOCK_REPO) { $env:CRAFTDOCK_REPO } else { "https://github.com/gvarshithreddy1/craftdock.git" }
$InstallDir = if ($env:CRAFTDOCK_DIR) { $env:CRAFTDOCK_DIR } else { Join-Path $env:USERPROFILE "CraftDock" }
$ToolsDir = Join-Path $InstallDir ".tools"

Write-Host ""
Write-Host "==================================================" -ForegroundColor Cyan
Write-Host "   CraftDock Launcher - Fresh OS 1-Command Setup  " -ForegroundColor Cyan
Write-Host "==================================================" -ForegroundColor Cyan
Write-Host ""

function Refresh-Path {
    $machinePath = [System.Environment]::GetEnvironmentVariable("Path", "Machine")
    $userPath = [System.Environment]::GetEnvironmentVariable("Path", "User")
    $extra = @()
    $portableGit = Join-Path $ToolsDir "mingit\cmd"
    $portableNode = Join-Path $ToolsDir "node"
    if (Test-Path $portableGit) { $extra += $portableGit }
    if (Test-Path $portableNode) { $extra += $portableNode }
    $parts = @($extra + $userPath + $machinePath) | Where-Object { $_ }
    $env:Path = ($parts -join ";")
}

function Add-UserPath([string]$Dir) {
    if (-not (Test-Path $Dir)) { return }
    $current = [System.Environment]::GetEnvironmentVariable("Path", "User")
    if (-not $current) { $current = "" }
    $entries = $current -split ";" | Where-Object { $_ }
    if ($entries -notcontains $Dir) {
        $newPath = (($entries + $Dir) -join ";")
        [System.Environment]::SetEnvironmentVariable("Path", $newPath, "User")
    }
    Refresh-Path
}

function Get-NodeMajor {
    try {
        $prev = $ErrorActionPreference
        $ErrorActionPreference = "Continue"
        $v = (& node -v 2>$null)
        $ErrorActionPreference = $prev
        if ($v -match "^v(\d+)") { return [int]$Matches[1] }
    } catch {}
    return 0
}

function Download-Fast([string]$Url, [string]$OutFile) {
    $prevProg = $ProgressPreference
    $ProgressPreference = "SilentlyContinue"
    try {
        Invoke-WebRequest -Uri $Url -OutFile $OutFile -UseBasicParsing -Headers @{ "User-Agent" = "CraftDock-Installer" }
    } finally {
        $ProgressPreference = $prevProg
    }
}

function Invoke-Checked([string]$Label, [scriptblock]$Cmd) {
    $prev = $ErrorActionPreference
    $ErrorActionPreference = "Continue"
    $global:LASTEXITCODE = 0
    $error.Clear()
    & $Cmd
    $ok = $?
    $code = $LASTEXITCODE
    $ErrorActionPreference = $prev
    if ($code -ne 0 -or (-not $ok -and $error.Count -gt 0)) {
        throw "$Label failed (exit code $code)."
    }
}

# Detect if running locally inside an existing CraftDock repo
if ($PSScriptRoot -and (Test-Path (Join-Path $PSScriptRoot "package.json")) -and (Test-Path (Join-Path $PSScriptRoot "desktop"))) {
    $InstallDir = $PSScriptRoot
    $ToolsDir = Join-Path $InstallDir ".tools"
    Write-Host "[CraftDock] Using local directory: $InstallDir" -ForegroundColor Cyan
}

Refresh-Path

# 1. Ensure Git is installed (winget -> portable MinGit fallback)
if (-not (Get-Command git -ErrorAction SilentlyContinue)) {
    if (Get-Command winget -ErrorAction SilentlyContinue) {
        Write-Host "[CraftDock] Installing Git via winget..." -ForegroundColor Cyan
        $prev = $ErrorActionPreference
        $ErrorActionPreference = "Continue"
        & winget install --id Git.Git -e --source winget --accept-source-agreements --accept-package-agreements --silent
        $ErrorActionPreference = $prev
        Refresh-Path
    }
}
if (-not (Get-Command git -ErrorAction SilentlyContinue)) {
    Write-Host "[CraftDock] Downloading portable Git (MinGit)..." -ForegroundColor Cyan
    New-Item -ItemType Directory -Force -Path $ToolsDir | Out-Null
    $release = Invoke-RestMethod -Uri "https://api.github.com/repos/git-for-windows/git/releases/latest" -Headers @{ "User-Agent" = "CraftDock-Installer" }
    $asset = $release.assets | Where-Object { $_.name -match "^MinGit-.*-64-bit\.zip$" -and $_.name -notmatch "busybox" } | Select-Object -First 1
    if (-not $asset) {
        throw "Could not locate portable MinGit download. Please install Git from https://git-scm.com/download/win and re-run."
    }
    $gitZip = Join-Path $env:TEMP $asset.name
    $gitDest = Join-Path $ToolsDir "mingit"
    Download-Fast $asset.browser_download_url $gitZip
    if (Test-Path $gitDest) { Remove-Item -Recurse -Force $gitDest }
    Expand-Archive -Path $gitZip -DestinationPath $gitDest -Force
    Remove-Item -Force $gitZip -ErrorAction SilentlyContinue
    Add-UserPath (Join-Path $gitDest "cmd")
}
if (-not (Get-Command git -ErrorAction SilentlyContinue)) {
    throw "Git could not be installed automatically. Please install Git from https://git-scm.com/download/win and re-run."
}
Write-Host "[OK] Git ready" -ForegroundColor Green

# 2. Ensure Node.js 22+ LTS is installed (winget -> portable Node 22 fallback)
if ((Get-NodeMajor) -lt 22) {
    if (Get-Command winget -ErrorAction SilentlyContinue) {
        Write-Host "[CraftDock] Installing Node.js 22 LTS via winget..." -ForegroundColor Cyan
        $prev = $ErrorActionPreference
        $ErrorActionPreference = "Continue"
        & winget install --id OpenJS.NodeJS.LTS -e --source winget --accept-source-agreements --accept-package-agreements --silent
        $ErrorActionPreference = $prev
        Refresh-Path
    }
}
if ((Get-NodeMajor) -lt 22) {
    Write-Host "[CraftDock] Downloading portable Node.js 22 LTS..." -ForegroundColor Cyan
    New-Item -ItemType Directory -Force -Path $ToolsDir | Out-Null
    $sums = (Invoke-RestMethod -Uri "https://nodejs.org/dist/latest-v22.x/SHASUMS256.txt") -split "`n"
    $matchLine = $sums | Where-Object { $_ -match "(node-v22\.\d+\.\d+-win-x64\.zip)" } | Select-Object -First 1
    if (-not $matchLine -or -not ($matchLine -match "(node-v22\.\d+\.\d+-win-x64\.zip)")) {
        throw "Could not resolve Node.js 22 LTS download URL. Please install Node.js LTS from https://nodejs.org and re-run."
    }
    $nodeZipName = $Matches[1]
    $nodeFolderName = $nodeZipName -replace "\.zip$", ""
    $nodeZip = Join-Path $env:TEMP $nodeZipName
    $nodeExtractTmp = Join-Path $ToolsDir "_node_tmp"
    $nodeDest = Join-Path $ToolsDir "node"
    Download-Fast "https://nodejs.org/dist/latest-v22.x/$nodeZipName" $nodeZip
    if (Test-Path $nodeExtractTmp) { Remove-Item -Recurse -Force $nodeExtractTmp }
    if (Test-Path $nodeDest) { Remove-Item -Recurse -Force $nodeDest }
    Expand-Archive -Path $nodeZip -DestinationPath $nodeExtractTmp -Force
    Move-Item -Path (Join-Path $nodeExtractTmp $nodeFolderName) -Destination $nodeDest
    Remove-Item -Recurse -Force $nodeExtractTmp -ErrorAction SilentlyContinue
    Remove-Item -Force $nodeZip -ErrorAction SilentlyContinue
    Add-UserPath $nodeDest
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
    if (Test-Path $InstallDir) {
        # Preserve .tools if we created portable Git/Node inside $InstallDir before cloning
        $tempClone = Join-Path $env:TEMP ("craftdock-clone-" + [guid]::NewGuid().ToString("N"))
        Write-Host "[CraftDock] Cloning CraftDock into $InstallDir..." -ForegroundColor Cyan
        Invoke-Checked "git clone" { & git clone --depth 1 $RepoUrl $tempClone }
        Get-ChildItem -Path $tempClone -Force | ForEach-Object {
            $target = Join-Path $InstallDir $_.Name
            if (Test-Path $target) { Remove-Item -Recurse -Force $target }
            Move-Item -Path $_.FullName -Destination $target
        }
        Remove-Item -Recurse -Force $tempClone -ErrorAction SilentlyContinue
    } else {
        Write-Host "[CraftDock] Cloning CraftDock into $InstallDir..." -ForegroundColor Cyan
        Invoke-Checked "git clone" { & git clone --depth 1 $RepoUrl $InstallDir }
    }
} elseif ((Test-Path (Join-Path $InstallDir ".git")) -and ($InstallDir -ne $PSScriptRoot)) {
    Write-Host "[CraftDock] Updating CraftDock in $InstallDir..." -ForegroundColor Cyan
    Invoke-Checked "git pull" { & git -C $InstallDir pull --ff-only }
}

Set-Location $InstallDir

# 4. Install dependencies, download Electron binary & build
# Use npm.cmd (never npm.ps1) so Restricted PowerShell ExecutionPolicy never blocks install.
Write-Host "[CraftDock] Installing dependencies (agent, web, desktop)..." -ForegroundColor Cyan
Invoke-Checked "npm install (agent)" { & npm.cmd --prefix agent install --no-audit --no-fund }
Invoke-Checked "npm install (web)" { & npm.cmd --prefix web install --no-audit --no-fund }
Invoke-Checked "npm install (desktop)" { & npm.cmd --prefix desktop install --no-audit --no-fund }

$ElectronExe = Join-Path $InstallDir "desktop\node_modules\electron\dist\electron.exe"
if (-not (Test-Path $ElectronExe)) {
    Write-Host "[CraftDock] Downloading Electron desktop runtime..." -ForegroundColor Cyan
    Push-Location (Join-Path $InstallDir "desktop")
    try {
        Invoke-Checked "electron binary download" { & node node_modules\electron\install.js }
    } finally {
        Pop-Location
    }
}

Write-Host "[CraftDock] Building CraftDock Agent & UI..." -ForegroundColor Cyan
Invoke-Checked "npm run build" { & npm.cmd run build }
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
