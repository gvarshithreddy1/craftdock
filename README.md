# CraftDock — All-in-One Modded Minecraft Launcher & Shared Server Platform

Play and host modded Minecraft servers (**Fabric, NeoForge, Forge, Paper**) with friends for **$0/month and zero credit cards**:

- **Built-in Minecraft Launcher:** Auto-downloads Java 21, Minecraft, exact Fabric Loader versions, mods, and companion resource packs (e.g. Guns++ 3D models) — no TLauncher or manual `.minecraft` setup.
- **Behind-the-Scenes Mod Sync:** Mods and resource packs sync automatically before Minecraft opens — no AutoModpack certificate prompts or double restarts.
- **Peer-Hosted Cloud Sync ($0 via GitHub):** Worlds, mod lists, and the active Host Lock sync automatically through a private GitHub repo so any friend can host when your PC is off.
- **Built-in `playit.gg` Tunnel:** Auto-downloads and connects a free public server address with 1 click.
- **Built-in `/gemini` In-Game AI:** Talk to Google Gemini directly from Minecraft chat on every server.

---

## 1-Command Install on a Fresh OS

Everything (Git, Node.js 22 LTS, GUI libraries, Electron, CraftDock Launcher, Desktop shortcut) installs automatically, then launches straight into the **Setup Wizard**.

> Replace `<YOUR-GITHUB-USER>/<YOUR-REPO>` with your CraftDock GitHub repository after pushing.

### Linux (Ubuntu / Debian / Mint / Fedora / Arch) & macOS
```bash
CRAFTDOCK_REPO="https://github.com/<YOUR-GITHUB-USER>/<YOUR-REPO>.git" bash <(curl -fsSL https://raw.githubusercontent.com/<YOUR-GITHUB-USER>/<YOUR-REPO>/main/install.sh)
```

### Windows 10 / 11 (PowerShell)
```powershell
$env:CRAFTDOCK_REPO="https://github.com/<YOUR-GITHUB-USER>/<YOUR-REPO>.git"; irm https://raw.githubusercontent.com/<YOUR-GITHUB-USER>/<YOUR-REPO>/main/install.ps1 | iex
```

*(Already cloned locally? Just run `bash install.sh` on Linux/macOS or `.\install.ps1` on Windows.)*

---

## What Happens After Install

1. **CraftDock Launcher** opens automatically (and creates a Desktop + Start Menu / Applications shortcut).
2. The **Setup Wizard** pops up automatically:
   - **Hosts:** Enter your Minecraft username → click **Auto-Start Free Built-in Tunnel** (playit.gg) → click **Open GitHub & Generate Token** (auto-creates your private `craftdock-sync` repo) → optionally add your Gemini API key → copy your 1-code **Friend Invite**.
   - **Friends:** Enter your Minecraft username → paste the **Friend Invite** code → click **Play**!
3. Click **Play** on any server — CraftDock downloads Java 21, Minecraft, Fabric Loader, all mods & resource packs automatically and drops you straight into the world.

---

## Prebuilt `.exe` & `.AppImage` Installers (Optional)

Push a version tag (e.g., `git tag v1.0.0 && git push --tags`) or run **Actions → Build CraftDock Desktop Installers** on GitHub to automatically generate standalone Windows `.exe` and Linux `.AppImage` installers via [.github/workflows/build-installers.yml](.github/workflows/build-installers.yml).

---

## Local Development

```bash
cd /home/zondy/Projects/craftdock
npm run install:all

# Terminal 1: Agent API + WebSocket (Docker if installed, or Native Java automatically)
npm run dev:agent

# Terminal 2: Web UI (http://localhost:5173)
npm run dev:web

# Terminal 3: Desktop Electron Launcher
npm run dev:desktop
```

## Optional Dedicated Cloud Deploy ($0 Oracle Cloud VM + Vercel)

If you prefer a 24/7 cloud VM instead of peer-hosted desktop syncing, [deploy/oci-setup.sh](deploy/oci-setup.sh) still sets up Docker + Caddy automatic HTTPS (`https://<IP>.nip.io`) in one command, and `web/` deploys directly to Vercel with `VITE_AGENT_URL`.
