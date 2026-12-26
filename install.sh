#!/usr/bin/env bash
set -euo pipefail

# ==============================================================================
#  CraftDock Launcher — 1-Command Fresh OS Installer (Linux & macOS)
#  Installs Git, Node.js 22+, GUI libs, clones CraftDock, builds everything,
#  creates a Desktop/App Menu shortcut, and opens the Setup Wizard!
# ==============================================================================

REPO_URL="${CRAFTDOCK_REPO:-https://github.com/gvarshithreddy1/craftdock.git}"
INSTALL_DIR="${CRAFTDOCK_DIR:-$HOME/CraftDock}"

BOLD='\033[1m'
GREEN='\033[0;32m'
CYAN='\033[0;36m'
YELLOW='\033[1;33m'
RED='\033[0;31m'
NC='\033[0m'

log()  { echo -e "${CYAN}[CraftDock]${NC} $*"; }
ok()   { echo -e "${GREEN}[✓]${NC} $*"; }
warn() { echo -e "${YELLOW}[!]${NC} $*"; }
die()  { echo -e "${RED}[✗]${NC} $*" >&2; exit 1; }

echo -e "${BOLD}"
echo "=================================================="
echo "   CraftDock Launcher — Fresh OS 1-Command Setup  "
echo "=================================================="
echo -e "${NC}"

OS_TYPE="$(uname -s)"
SUDO=""
if [ "$(id -u)" -ne 0 ] && command -v sudo >/dev/null 2>&1; then
  SUDO="sudo"
fi

# ------------------------------------------------------------------------------
# 1. Detect if already running inside a cloned CraftDock repo
# ------------------------------------------------------------------------------
SCRIPT_DIR=""
if [ -n "${BASH_SOURCE[0]:-}" ] && [ -f "${BASH_SOURCE[0]}" ]; then
  SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
fi

if [ -n "$SCRIPT_DIR" ] && [ -f "$SCRIPT_DIR/package.json" ] && [ -d "$SCRIPT_DIR/agent" ] && [ -d "$SCRIPT_DIR/desktop" ]; then
  INSTALL_DIR="$SCRIPT_DIR"
  log "Using local CraftDock directory: $INSTALL_DIR"
fi

# ------------------------------------------------------------------------------
# 2. Install base packages + Electron Linux runtime dependencies
# ------------------------------------------------------------------------------
install_linux_deps() {
  if command -v apt-get >/dev/null 2>&1; then
    log "Installing prerequisites via apt (Debian/Ubuntu)..."
    $SUDO apt-get update -qq
    $SUDO apt-get install -y -qq \
      curl git ca-certificates tar unzip xz-utils \
      libnss3 libatk1.0-0 libatk-bridge2.0-0 libcups2 libdrm2 \
      libxkbcommon0 libxcomposite1 libxdamage1 libxfixes3 libxrandr2 \
      libgbm1 libpango-1.0-0 libcairo2 libgtk-3-0 libxss1 libgl1 libopenal1 || true
    # Ubuntu 24.04 renamed libasound2 -> libasound2t64
    $SUDO apt-get install -y -qq libasound2t64 2>/dev/null || $SUDO apt-get install -y -qq libasound2 2>/dev/null || true
  elif command -v dnf >/dev/null 2>&1; then
    log "Installing prerequisites via dnf (Fedora/RHEL)..."
    $SUDO dnf install -y -q curl git tar unzip nss atk at-spi2-atk cups-libs libdrm libxkbcommon libXcomposite libXdamage libXfixes libXrandr mesa-libgbm gtk3 alsa-lib || true
  elif command -v pacman >/dev/null 2>&1; then
    log "Installing prerequisites via pacman (Arch)..."
    $SUDO pacman -Sy --noconfirm --needed curl git tar unzip nss gtk3 alsa-lib libxss libxtst || true
  else
    warn "Unknown Linux package manager — make sure curl, git, tar, and Node.js 22+ are installed."
  fi
}

install_macos_deps() {
  if ! command -v brew >/dev/null 2>&1; then
    log "Installing Homebrew..."
    /bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"
    eval "$(/opt/homebrew/bin/brew shellenv 2>/dev/null || /usr/local/bin/brew shellenv 2>/dev/null || true)"
  fi
  if ! command -v git >/dev/null 2>&1; then
    brew install git
  fi
}

if [ "$OS_TYPE" = "Linux" ]; then
  install_linux_deps
elif [ "$OS_TYPE" = "Darwin" ]; then
  install_macos_deps
else
  die "Unsupported OS: $OS_TYPE. On Windows, run install.ps1 in PowerShell."
fi

# ------------------------------------------------------------------------------
# 3. Ensure Node.js 22+ LTS is installed
# ------------------------------------------------------------------------------
node_major() {
  if ! command -v node >/dev/null 2>&1; then
    echo 0
    return
  fi
  node -v | sed -E 's/^v([0-9]+).*/\1/'
}

NODE_MAJOR="$(node_major)"
if [ "$NODE_MAJOR" -lt 22 ]; then
  log "Installing Node.js 22 LTS (current: v${NODE_MAJOR})..."
  if [ "$OS_TYPE" = "Linux" ] && command -v apt-get >/dev/null 2>&1 && [ -n "$SUDO" -o "$(id -u)" -eq 0 ]; then
    curl -fsSL https://deb.nodesource.com/setup_22.x | $SUDO -E bash -
    $SUDO apt-get install -y -qq nodejs
  elif [ "$OS_TYPE" = "Linux" ] && command -v dnf >/dev/null 2>&1; then
    curl -fsSL https://rpm.nodesource.com/setup_22.x | $SUDO bash -
    $SUDO dnf install -y -q nodejs
  elif [ "$OS_TYPE" = "Linux" ] && command -v pacman >/dev/null 2>&1; then
    $SUDO pacman -Sy --noconfirm --needed nodejs npm
  elif [ "$OS_TYPE" = "Darwin" ]; then
    brew install node@22
    brew link --overwrite --force node@22 || true
  else
    # Rootless fallback via nvm
    export NVM_DIR="$HOME/.nvm"
    if [ ! -d "$NVM_DIR" ]; then
      curl -fsSL https://raw.githubusercontent.com/nvm-sh/nvm/v0.40.1/install.sh | bash
    fi
    # shellcheck source=/dev/null
    [ -s "$NVM_DIR/nvm.sh" ] && . "$NVM_DIR/nvm.sh"
    nvm install 22
    nvm use 22
  fi
fi

NODE_MAJOR="$(node_major)"
if [ "$NODE_MAJOR" -lt 22 ]; then
  die "Node.js 22+ is required (found v${NODE_MAJOR}). Please install Node.js 22+ and re-run."
fi
ok "Node.js $(node -v) ready"

# ------------------------------------------------------------------------------
# 4. Clone or update CraftDock repository
# ------------------------------------------------------------------------------
if [ ! -f "$INSTALL_DIR/package.json" ]; then
  if [ -z "$REPO_URL" ]; then
    die "Set CRAFTDOCK_REPO=<your-github-repo-url> when running outside the CraftDock folder."
  fi
  log "Cloning CraftDock into $INSTALL_DIR..."
  git clone --depth 1 "$REPO_URL" "$INSTALL_DIR"
elif [ -d "$INSTALL_DIR/.git" ] && [ "$INSTALL_DIR" != "$SCRIPT_DIR" ]; then
  log "Updating existing CraftDock installation in $INSTALL_DIR..."
  git -C "$INSTALL_DIR" pull --ff-only || warn "Skipped git pull (local modifications present)"
fi

cd "$INSTALL_DIR"

# ------------------------------------------------------------------------------
# 5. Install npm dependencies, download Electron binary & build
# ------------------------------------------------------------------------------
log "Installing CraftDock dependencies (agent, web, desktop)..."
npm --prefix agent install --no-audit --no-fund
npm --prefix web install --no-audit --no-fund
npm --prefix desktop install --no-audit --no-fund

if [ ! -x "$INSTALL_DIR/desktop/node_modules/electron/dist/electron" ] && [ ! -d "$INSTALL_DIR/desktop/node_modules/electron/dist/Electron.app" ]; then
  log "Downloading Electron desktop runtime..."
  (cd "$INSTALL_DIR/desktop" && node node_modules/electron/install.js)
fi

log "Building CraftDock Agent & UI..."
npm run build
ok "CraftDock built successfully"

# ------------------------------------------------------------------------------
# 6. Create 1-click CLI command & Desktop/Applications shortcut
# ------------------------------------------------------------------------------
mkdir -p "$HOME/.local/bin"
LAUNCHER_BIN="$HOME/.local/bin/craftdock"
cat > "$LAUNCHER_BIN" <<EOF
#!/usr/bin/env bash
cd "$INSTALL_DIR"
exec npm --prefix "$INSTALL_DIR/desktop" run start -- "\$@"
EOF
chmod +x "$LAUNCHER_BIN"

if [ "$OS_TYPE" = "Linux" ]; then
  ICON_PATH="$INSTALL_DIR/web/public/illustrations/hero-realm.jpg"
  mkdir -p "$HOME/.local/share/applications"
  DESKTOP_FILE="$HOME/.local/share/applications/craftdock.desktop"
  cat > "$DESKTOP_FILE" <<EOF
[Desktop Entry]
Name=CraftDock Launcher
Comment=All-in-one modded Minecraft launcher & shared server sync
Exec=$LAUNCHER_BIN
Icon=$ICON_PATH
Terminal=false
Type=Application
Categories=Game;
StartupWMClass=craftdock-desktop
EOF
  chmod +x "$DESKTOP_FILE"

  if [ -d "$HOME/Desktop" ]; then
    cp "$DESKTOP_FILE" "$HOME/Desktop/CraftDock.desktop"
    chmod +x "$HOME/Desktop/CraftDock.desktop"
    command -v gio >/dev/null 2>&1 && gio set "$HOME/Desktop/CraftDock.desktop" metadata::trusted true 2>/dev/null || true
  fi
  command -v update-desktop-database >/dev/null 2>&1 && update-desktop-database "$HOME/.local/share/applications" 2>/dev/null || true
  ok "Created Desktop & Applications menu shortcut: CraftDock Launcher"
fi

ok "Installation complete! Java 21, Minecraft, Fabric Loader, mods & playit tunnel auto-download inside the app."
echo ""
log "Launching CraftDock Launcher (Setup Wizard will open automatically)..."

if [ "$OS_TYPE" = "Linux" ] && [ -z "${DISPLAY:-}" ] && [ -z "${WAYLAND_DISPLAY:-}" ]; then
  warn "No GUI display detected in this shell. Open 'CraftDock Launcher' from your desktop menu or run: $LAUNCHER_BIN"
  exit 0
fi

nohup "$LAUNCHER_BIN" >/tmp/craftdock-launcher.log 2>&1 &
disown || true
ok "CraftDock Launcher started!"
