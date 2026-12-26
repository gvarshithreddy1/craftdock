const { app, BrowserWindow, shell } = require('electron');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');

const AGENT_PORT = Number(process.env.CRAFTDOCK_AGENT_PORT || 4000);
const AGENT_URL = `http://127.0.0.1:${AGENT_PORT}`;
const DEV_WEB_URL = process.env.CRAFTDOCK_WEB_URL || 'http://127.0.0.1:5173';

let mainWindow = null;
let agentProc = null;
let staticServer = null;

function resolveAppPaths() {
  const isPackaged = app.isPackaged;
  if (isPackaged) {
    const resDir = process.resourcesPath;
    return {
      agentEntry: path.join(resDir, 'agent', 'dist', 'index.js'),
      agentCwd: path.join(resDir, 'agent'),
      webDist: path.join(resDir, 'web', 'dist'),
      dataDir: path.join(app.getPath('userData'), 'data'),
    };
  }
  const repoRoot = path.resolve(__dirname, '..');
  return {
    agentEntry: path.join(repoRoot, 'agent', 'dist', 'index.js'),
    agentCwd: path.join(repoRoot, 'agent'),
    webDist: path.join(repoRoot, 'web', 'dist'),
    dataDir: path.join(repoRoot, 'agent', 'data'),
  };
}

async function isUrlUp(url, timeoutMs = 1200) {
  try {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), timeoutMs);
    const res = await fetch(url, { signal: ctrl.signal });
    clearTimeout(t);
    return res.ok;
  } catch {
    return false;
  }
}

async function ensureAgentRunning(paths) {
  if (await isUrlUp(`${AGENT_URL}/api/health`)) {
    return;
  }
  if (!fs.existsSync(paths.agentEntry)) {
    throw new Error(`CraftDock Agent build not found at ${paths.agentEntry}. Run "npm run build" first.`);
  }

  fs.mkdirSync(paths.dataDir, { recursive: true });
  agentProc = spawn(process.execPath, [paths.agentEntry], {
    cwd: paths.agentCwd,
    windowsHide: true,
    env: {
      ...process.env,
      ELECTRON_RUN_AS_NODE: '1',
      CRAFTDOCK_DESKTOP: '1',
      PORT: String(AGENT_PORT),
      HOST: '127.0.0.1',
      DATA_DIR: paths.dataDir,
    },
    stdio: 'inherit',
  });

  for (let i = 0; i < 40; i++) {
    if (await isUrlUp(`${AGENT_URL}/api/health`, 600)) {
      return;
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error('CraftDock Agent did not respond in time.');
}

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
};

function startStaticWebServer(webDist) {
  return new Promise((resolve, reject) => {
    const indexFile = path.join(webDist, 'index.html');
    const server = http.createServer((req, res) => {
      const reqPath = (req.url || '/').split('?')[0];
      const safeRel = path.normalize(reqPath).replace(/^(\.\.(\/|\\|$))+/, '');
      let filePath = path.join(webDist, safeRel === '/' ? 'index.html' : safeRel);
      if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
        filePath = indexFile;
      }
      const ext = path.extname(filePath).toLowerCase();
      res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
      fs.createReadStream(filePath).pipe(res);
    });
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      staticServer = server;
      resolve(`http://127.0.0.1:${addr.port}`);
    });
  });
}

async function createWindow() {
  const paths = resolveAppPaths();
  await ensureAgentRunning(paths);

  let uiUrl = null;
  if (!app.isPackaged && (await isUrlUp(DEV_WEB_URL, 800))) {
    uiUrl = DEV_WEB_URL;
  } else {
    uiUrl = await startStaticWebServer(paths.webDist);
  }

  mainWindow = new BrowserWindow({
    width: 1380,
    height: 880,
    minWidth: 1024,
    minHeight: 680,
    title: 'CraftDock Launcher',
    backgroundColor: '#070b0f',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('http://127.0.0.1') || url.startsWith('http://localhost')) {
      return { action: 'allow' };
    }
    shell.openExternal(url);
    return { action: 'deny' };
  });

  await mainWindow.loadURL(uiUrl);

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

app.whenReady().then(() => {
  createWindow().catch((err) => {
    console.error('[CraftDock Desktop] Failed to start:', err);
    app.quit();
  });
});

app.on('window-all-closed', () => {
  if (staticServer) {
    try {
      staticServer.close();
    } catch {
      // ignore
    }
  }
  if (agentProc && !agentProc.killed) {
    try {
      agentProc.kill('SIGTERM');
    } catch {
      // ignore
    }
  }
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
