const { app, BrowserWindow, Menu, shell, ipcMain, globalShortcut, screen, crashReporter, desktopCapturer, dialog } = require('electron');
const path = require('path');
const fs = require('fs');
const { spawn } = require('child_process');
const http = require('http');

// ── Global error handling / crash recovery ───────────────────────────────────

process.on('uncaughtException', (error) => {
  console.error('Uncaught exception:', error.message, error.stack);
  // Don't crash — log and continue
});
process.on('unhandledRejection', (reason) => {
  console.error('Unhandled rejection:', reason);
});

// ── userData migration: legacy app names → Goon Agent ───────────────────────
// The app has been renamed twice: Ghost → Vance → Goon Agent. Electron derives
// the userData directory from the app name (productName), so each rename moves
// it (%APPDATA%/<name> on Windows, equivalents on macOS/Linux). Existing users
// would otherwise be orphaned: their window state, config (.env.local),
// preflight cache, and crash markers all live under the old directory.
//
// On first launch under the new name, if the new userData dir is empty AND a
// legacy dir exists, copy the newest legacy dir over once. LEGACY_APP_NAMES is
// ordered most-recent-first so a Vance profile wins over a staler Ghost one. A
// marker file guards against re-running (and against clobbering a dir the user
// has since populated). This runs synchronously before any userData access.
const LEGACY_APP_NAMES = ['Vance', 'Ghost'];

function migrateLegacyUserData() {
  try {
    const newDir = app.getPath('userData');
    // Derive sibling legacy dirs by swapping the leaf app-name segment.
    const parent = path.dirname(newDir);
    const oldDir = LEGACY_APP_NAMES
      .map((name) => path.join(parent, name))
      .find((dir) => path.resolve(dir) !== path.resolve(newDir) && fs.existsSync(dir));
    if (!oldDir) return; // no legacy profile to bring over

    const marker = path.join(newDir, '.migrated-from-legacy');
    if (fs.existsSync(marker)) return;           // already migrated once

    // Only migrate into an empty/new dir so we never clobber fresh state.
    let newEntries = [];
    try { newEntries = fs.readdirSync(newDir); } catch {}
    const meaningful = newEntries.filter((e) => e !== '.migrated-from-legacy');
    if (meaningful.length > 0) {
      // User already has current-name state — mark it and skip the copy.
      try { fs.mkdirSync(newDir, { recursive: true }); } catch {}
      try { fs.writeFileSync(marker, new Date().toISOString()); } catch {}
      return;
    }

    fs.mkdirSync(newDir, { recursive: true });
    fs.cpSync(oldDir, newDir, { recursive: true, errorOnExist: false, force: false });
    fs.writeFileSync(marker, new Date().toISOString());
    console.log('[migrate] Copied legacy userData from', oldDir, '→', newDir);
  } catch (e) {
    console.error('[migrate] legacy userData migration failed:', e && e.message);
    // Non-fatal: a fresh profile is recoverable; the user just re-enters config.
  }
}

// ── Crash reporter — write dumps to userData/crashDumps ──────────────────────

app.whenReady().then(() => {
  // Migrate legacy userData before any userData read/write below.
  migrateLegacyUserData();
  // Windows taskbar grouping + correct icon attribution. Must be set before
  // any BrowserWindow is created so the OS associates the window with the
  // Goon Agent AppUserModelID rather than the generic Electron one.
  if (process.platform === 'win32') {
    try { app.setAppUserModelId('com.goonagent.desktop'); } catch {}
  }
  const crashDumpsPath = path.join(app.getPath('userData'), 'crashDumps');
  try { fs.mkdirSync(crashDumpsPath, { recursive: true }); } catch {}
  crashReporter.start({
    productName: 'Goon Agent',
    submitURL: '',   // local-only; no remote submission
    uploadToServer: false,
    compress: true,
    extra: { version: app.getVersion() },
  });
}).catch(() => {});

function writeLastCrash(data) {
  try {
    const file = path.join(app.getPath('userData'), 'last_crash.json');
    fs.writeFileSync(file, JSON.stringify({ ...data, timestamp: new Date().toISOString() }));
  } catch {}
}

app.on('render-process-gone', (_event, _webContents, details) => {
  console.error('[crash] render-process-gone:', details.reason, 'exit_code:', details.exitCode);
  writeLastCrash({ reason: details.reason, exit_code: details.exitCode, details });
});

app.on('child-process-gone', (_event, details) => {
  console.error('[crash] child-process-gone:', details.reason, 'type:', details.type);
  writeLastCrash({ reason: details.reason, exit_code: details.exitCode, details });
});

// ── Custom protocol handler — ghost:// for OAuth deep-link callbacks ────────
// Supabase (and Apple, later) redirect OAuth completion to a URL we control.
// In Electron we register `ghost://` so the OS bounces the callback back to
// us, and we forward the callback URL to the renderer via IPC.

const PROTOCOL = 'ghost';

if (process.defaultApp) {
  // Dev: include argv so the OS knows which bin + arg to invoke
  if (process.argv.length >= 2) {
    app.setAsDefaultProtocolClient(PROTOCOL, process.execPath, [path.resolve(process.argv[1])]);
  }
} else {
  app.setAsDefaultProtocolClient(PROTOCOL);
}

function forwardDeepLink(url) {
  try {
    if (mainWindow && !mainWindow.isDestroyed()) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
      mainWindow.webContents.send('ghost:deep-link', url);
    }
  } catch (e) {
    console.error('[deep-link] forward failed:', e);
  }
}

// macOS: open-url fires for registered protocols
app.on('open-url', (event, url) => {
  event.preventDefault();
  if (url && url.startsWith(`${PROTOCOL}://`)) forwardDeepLink(url);
});

// ── Single instance lock ─────────────────────────────────────────────────────

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', (_event, argv) => {
    // Windows/Linux: the deep-link URL arrives in argv of the second instance
    const deepLink = argv.find((a) => typeof a === 'string' && a.startsWith(`${PROTOCOL}://`));
    if (deepLink) forwardDeepLink(deepLink);
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });
}

// ── Window state persistence ─────────────────────────────────────────────────

function loadWindowState() {
  try {
    const file = path.join(app.getPath('userData'), 'window-state.json');
    if (fs.existsSync(file)) return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {}
  return { width: 1200, height: 800 };
}

function saveWindowState(win) {
  if (win.isMaximized() || win.isMinimized()) return;
  const b = win.getBounds();
  const file = path.join(app.getPath('userData'), 'window-state.json');
  try { fs.writeFileSync(file, JSON.stringify(b)); } catch {}
}

const BACKEND_PORT = 5055;
const BACKEND_HOST = '127.0.0.1';
const DEFAULT_BACKEND_URL = `http://${BACKEND_HOST}:${BACKEND_PORT}`;
const BACKEND_READY_TIMEOUT = 30_000; // 30s max wait

/**
 * Read the backend URL from $GHOST_CONFIG_DIR/backend.json if the
 * launcher has written one. Falls back to http://127.0.0.1:5055 so
 * older builds and out-of-band ``python main.py`` runs still work.
 */
function getBackendUrl() {
  try {
    const cfg = path.join(ghostConfigDir(), 'backend.json');
    if (fs.existsSync(cfg)) {
      const parsed = JSON.parse(fs.readFileSync(cfg, 'utf8'));
      if (parsed && typeof parsed.url === 'string' && parsed.url.startsWith('http')) {
        return parsed.url;
      }
    }
  } catch {}
  return DEFAULT_BACKEND_URL;
}

function waitForBackend(timeoutMs) {
  return new Promise((resolve) => {
    const start = Date.now();
    const check = () => {
      const req = http.get(`${getBackendUrl()}/health`, (res) => {
        if (res.statusCode === 200) return resolve(true);
        retry();
      });
      req.on('error', retry);
      req.setTimeout(1000, () => { req.destroy(); retry(); });
    };
    const retry = () => {
      if (Date.now() - start > timeoutMs) return resolve(false);
      setTimeout(check, 500);
    };
    check();
  });
}

let mainWindow;
let overlayWindow;
let screenViewWindow;
let backendProcess = null;

// ── Backend startup ──────────────────────────────────────────────────────────

/**
 * Ensure vance-core Python dependencies are installed.
 * Skips install if packages are already present (checked via `python -c "import fastapi"`).
 * Only installs on first run or after an update that changes the dependency manifest.
 */
function ensureDependencies(backendDir, pythonCmd) {
  return new Promise((resolve) => {
    // vance-core declares deps in pyproject.toml; some bundles also ship a
    // requirements.txt. Support both so every bundle layout bootstraps.
    const reqPath = path.join(backendDir, 'requirements.txt');
    const pyprojectPath = path.join(backendDir, 'pyproject.toml');
    const hasReq = require('fs').existsSync(reqPath);
    if (!hasReq && !require('fs').existsSync(pyprojectPath)) return resolve();

    // Fast path: check if core deps are already installed — skip pip on subsequent launches
    const check = spawn(pythonCmd, ['-c', 'import fastapi, uvicorn, pydantic, httpx'], {
      stdio: ['ignore', 'ignore', 'ignore'],
    });
    check.on('close', (code) => {
      if (code === 0) {
        console.log('[backend] Python deps already installed, skipping pip.');
        return resolve();
      }
      console.log('[backend] Installing Python dependencies (first run)...');
      const pipArgs = hasReq
        ? ['-m', 'pip', 'install', '-r', reqPath, '--quiet']
        : ['-m', 'pip', 'install', '.', '--quiet'];
      const pip = spawn(pythonCmd, pipArgs, {
        cwd: ghostCoreDir,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      pip.stdout.on('data', (d) => console.log('[pip]', d.toString().trim()));
      pip.stderr.on('data', (d) => console.log('[pip]', d.toString().trim()));
      pip.on('close', () => resolve());
      pip.on('error', () => resolve());
    });
    check.on('error', () => {
      // Python not found — backend will fail with a clear error
      console.error('[backend] Python not found — cannot check or install deps.');
      resolve();
    });
  });
}

function ghostConfigDir() {
  // Per-user config lives under %APPDATA%/Vance/ghost-config on Windows
  // (or equivalent userData on macOS/Linux). This is where the founder
  // drops .env.local for a tester. Never inside the installer.
  return path.join(app.getPath('userData'), 'ghost-config');
}

function startBackend() {
  const isDev = !app.isPackaged;
  // vance-core is the live backend (FastAPI). Resolve it in both the dev
  // (repo) and packaged (resourcesPath) layouts.
  const baseDir = isDev ? path.join(__dirname, '../..') : process.resourcesPath;
  const ghostCoreDir = path.join(baseDir, 'vance-core');
  console.log('[backend] using backend dir:', ghostCoreDir);
  // Use the port-fallback launcher so a kernel-blocked 5055 (WinError
  // 10013) gracefully shifts to 5056..5059 and writes the chosen URL
  // to $GHOST_CONFIG_DIR/backend.json. Falls back to main.py if the
  // launcher is missing (older bundled resources).
  const launcherPath = path.join(ghostCoreDir, 'scripts', 'run_backend.py');
  const fallbackEntry = path.join(ghostCoreDir, 'main.py');
  const entryPath = fs.existsSync(launcherPath) ? launcherPath : fallbackEntry;

  const pythonCmd = process.platform === 'win32' ? 'python' : 'python3';

  const configDir = ghostConfigDir();
  try { fs.mkdirSync(configDir, { recursive: true }); } catch {}
  // Stale URL file from a previous run would mislead preflight if this
  // launch picks a different port. Drop it; the launcher rewrites it.
  try { fs.unlinkSync(path.join(configDir, 'backend.json')); } catch {}

  const backend = spawn(pythonCmd, [entryPath], {
    cwd: ghostCoreDir,
    stdio: ['ignore', 'pipe', 'pipe'],
    detached: false,
    env: {
      ...process.env,
      GHOST_CONFIG_DIR: configDir,
    },
  });

  backend.stdout.on('data', (data) => {
    console.log('[backend]', data.toString().trim());
  });
  backend.stderr.on('data', (data) => {
    console.error('[backend]', data.toString().trim());
  });
  backend.on('error', (err) => {
    console.error('[backend] Failed to start:', err);
  });
  backend.on('exit', (code) => {
    console.log(`[backend] Exited with code ${code}`);
    backendProcess = null;
  });

  return backend;
}

// ── OpenClaw lifecycle ──────────────────────────────────────────────────────
// vance-core's supervisor OWNS the gateway: it spawns, adopts an already-
// running instance, health-probes, and restarts it. Electron must NOT also
// spawn one — two spawners with --force fight over port 18789 and steal each
// other's listener. (The old startOpenClaw() here also hardcoded a dev-machine
// path and ran without the gateway's secret env, producing broken spawns.)

// ── Preflight detection ─────────────────────────────────────────────────────
// Runs before the main UI renders. Surfaces a clean per-prerequisite status
// (no raw JSON, no terminal-looking errors) to the renderer so the launch
// screen can tell the tester exactly what's missing.

function detectPython() {
  return new Promise((resolve) => {
    const cmd = process.platform === 'win32' ? 'python' : 'python3';
    try {
      const child = spawn(cmd, ['--version'], { stdio: ['ignore', 'pipe', 'pipe'] });
      let out = '';
      child.stdout.on('data', (d) => { out += d.toString(); });
      child.stderr.on('data', (d) => { out += d.toString(); });
      child.on('error', () => resolve({ ok: false, version: null }));
      child.on('close', (code) => {
        if (code === 0) {
          const m = out.match(/Python\s+(\d+)\.(\d+)\.(\d+)/);
          if (m) {
            const major = parseInt(m[1], 10);
            const minor = parseInt(m[2], 10);
            const ok = major > 3 || (major === 3 && minor >= 11);
            return resolve({ ok, version: `${m[1]}.${m[2]}.${m[3]}` });
          }
          return resolve({ ok: false, version: out.trim() });
        }
        resolve({ ok: false, version: null });
      });
    } catch {
      resolve({ ok: false, version: null });
    }
  });
}

function detectConfig() {
  const envPath = path.join(ghostConfigDir(), '.env.local');
  // In dev, a repo env file is also acceptable. vance-core/.env.local is the
  // live one; vance-core/.env is the fallback.
  const isDev = !app.isPackaged;
  const repoEnvCandidates = isDev
    ? [path.join(__dirname, '../../vance-core/.env.local'),
       path.join(__dirname, '../../vance-core/.env')]
    : [];
  try {
    if (fs.existsSync(envPath)) return { ok: true, source: 'user' };
    for (const repoEnv of repoEnvCandidates) {
      if (fs.existsSync(repoEnv)) return { ok: true, source: 'dev' };
    }
  } catch {}
  return { ok: false, source: null };
}

function detectBackend() {
  const url = getBackendUrl();
  return new Promise((resolve) => {
    const req = http.get(`${url}/health`, (res) => {
      resolve({ ok: res.statusCode === 200, status: res.statusCode, url });
    });
    req.on('error', () => resolve({ ok: false, status: null, url }));
    req.setTimeout(800, () => {
      req.destroy();
      resolve({ ok: false, status: null, url });
    });
  });
}

function detectOpenClaw() {
  // Best-effort detection: read GHOST_OPENCLAW_URL from the user .env.local
  // (or repo .env in dev). If missing, skip (bridge will be off — that's
  // surfaced as "Not configured", not silently disabled).
  return new Promise((resolve) => {
    let urlRaw = null;
    try {
      const envPath = path.join(ghostConfigDir(), '.env.local');
      const isDev = !app.isPackaged;
      const repoEnvs = isDev
        ? [path.join(__dirname, '../../vance-core/.env.local'),
           path.join(__dirname, '../../vance-core/.env')]
        : [];
      const candidate = fs.existsSync(envPath)
        ? envPath
        : repoEnvs.find((p) => fs.existsSync(p)) ?? null;
      if (!candidate) return resolve({ ok: false, configured: false, url: null });
      const text = fs.readFileSync(candidate, 'utf8');
      const m = text.match(/^\s*GHOST_OPENCLAW_URL\s*=\s*(\S+)\s*$/m);
      const bridgeM = text.match(/^\s*GHOST_OPENCLAW_BRIDGE\s*=\s*(\S+)\s*$/m);
      const bridgeOn = bridgeM ? /^(1|true|yes|on)$/i.test(bridgeM[1].trim()) : false;
      if (!m || !bridgeOn) return resolve({ ok: false, configured: false, url: m ? m[1] : null });
      urlRaw = m[1];
    } catch {
      return resolve({ ok: false, configured: false, url: null });
    }
    // OpenClaw uses ws:// — convert host/port and try a TCP probe via http.get
    // to the same port (we just want "is something listening").
    try {
      const u = new URL(urlRaw.replace(/^ws/, 'http'));
      const probe = http.get({ host: u.hostname, port: u.port || 80, path: '/' }, (res) => {
        resolve({ ok: true, configured: true, url: urlRaw, status: res.statusCode });
      });
      probe.on('error', () => resolve({ ok: false, configured: true, url: urlRaw }));
      probe.setTimeout(800, () => { probe.destroy(); resolve({ ok: false, configured: true, url: urlRaw }); });
    } catch {
      resolve({ ok: false, configured: true, url: urlRaw });
    }
  });
}

async function runPreflight() {
  const [python, backend, openclaw] = await Promise.all([
    detectPython(),
    detectBackend(),
    detectOpenClaw(),
  ]);
  const config = detectConfig();
  const result = {
    timestamp: new Date().toISOString(),
    appVersion: app.getVersion(),
    platform: process.platform,
    python,
    config,
    backend,
    openclaw,
  };
  try {
    fs.writeFileSync(
      path.join(app.getPath('userData'), 'preflight.json'),
      JSON.stringify(result, null, 2),
    );
  } catch {}
  return result;
}

let lastPreflight = null;
ipcMain.handle('preflight:get', async () => {
  if (!lastPreflight) lastPreflight = await runPreflight();
  return lastPreflight;
});
ipcMain.handle('preflight:refresh', async () => {
  lastPreflight = await runPreflight();
  return lastPreflight;
});
ipcMain.handle('backend:get-url', () => getBackendUrl());

function createOverlayWindow(isDev, baseUrl) {
  const { width, height } = screen.getPrimaryDisplay().workAreaSize;

  // Liquid-glass command overlay: a wide, frameless, transparent surface that
  // holds the centered tool-pill + prompt-pill stack (max 600px) with room for
  // the inline reply to grow downward. Sized generously so the glass drop shadow
  // is not clipped by the window bounds.
  const OVL_W = 700;
  const OVL_H = 560;
  const overlayConfig = {
    width: OVL_W,
    height: OVL_H,
    frame: false,
    transparent: true,
    alwaysOnTop: true,
    skipTaskbar: true,
    resizable: false,
    show: false,
    hasShadow: false, // transparent window: keep only the CSS glass shadow
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      // Keep the liquid-glass animations (caustics, sheen, breathing) smooth even
      // when the overlay is not the focused window. Without this, Chromium throttles
      // background-window animations and the sheen visibly stutters/pauses.
      backgroundThrottling: false,
    },
    // Position: horizontally centered, near the top (command-bar placement).
    x: Math.round((width - OVL_W) / 2),
    y: Math.max(48, Math.round(height * 0.12)),
  };

  overlayWindow = new BrowserWindow(overlayConfig);
  // Sit above the taskbar/other always-on-top windows and follow the user across
  // virtual desktops so the global-shortcut overlay is reachable from anywhere.
  overlayWindow.setAlwaysOnTop(true, 'pop-up-menu');
  overlayWindow.setVisibleOnAllWorkspaces(true);

  const overlayUrl = isDev
    ? `${baseUrl}?overlay=true`
    : `file://${path.join(__dirname, '../dist/index.html')}?overlay=true`;

  overlayWindow.loadURL(overlayUrl);

  overlayWindow.on('closed', () => {
    overlayWindow = null;
  });

  // Prevent overlay from appearing in taskbar / alt-tab
  overlayWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
}

// Full-desktop screen-view signal: a transparent, click-through, always-on-top
// window that paints the breathing blue edge-glow + status chip while Vance is
// watching the screen. Created hidden at boot; shown/hidden via IPC from the
// overlay's eye toggle. Pure signal: pointer events pass straight through.
function createScreenViewWindow(isDev, baseUrl) {
  const { bounds } = screen.getPrimaryDisplay();

  screenViewWindow = new BrowserWindow({
    x: bounds.x,
    y: bounds.y,
    width: bounds.width,
    height: bounds.height,
    frame: false,
    transparent: true,
    alwaysOnTop: true,
    skipTaskbar: true,
    resizable: false,
    movable: false,
    focusable: false,
    show: false,
    hasShadow: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false, // keep the breathing vignette smooth while unfocused
    },
  });

  screenViewWindow.setAlwaysOnTop(true, 'screen-saver');
  screenViewWindow.setIgnoreMouseEvents(true); // click-through
  screenViewWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });

  const screenViewUrl = isDev
    ? `${baseUrl}?screenview=true`
    : `file://${path.join(__dirname, '../dist/index.html')}?screenview=true`;
  screenViewWindow.loadURL(screenViewUrl);

  screenViewWindow.on('closed', () => {
    screenViewWindow = null;
  });
}

// ── IPC handlers ────────────────────────────────────────────────────────────

// ── Version + shell IPC ──────────────────────────────────────────────────────

ipcMain.handle('app:get-version', () => app.getVersion());

// ── Crash marker IPC ──────────────────────────────────────────────────────────

ipcMain.handle('crash:read-last', () => {
  try {
    const file = path.join(app.getPath('userData'), 'last_crash.json');
    if (!fs.existsSync(file)) return null;
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
});

ipcMain.handle('crash:clear-last', () => {
  try {
    const file = path.join(app.getPath('userData'), 'last_crash.json');
    if (fs.existsSync(file)) fs.unlinkSync(file);
  } catch {}
});

ipcMain.handle('shell:open-external', (_event, url) => {
  // Only allow http(s) and mailto to prevent abuse
  if (typeof url === 'string' && /^(https?:|mailto:)/.test(url)) {
    shell.openExternal(url);
    return true;
  }
  return false;
});

ipcMain.handle('overlay:show', () => {
  if (overlayWindow) {
    overlayWindow.show();
    overlayWindow.focus();
  }
});

ipcMain.handle('overlay:hide', () => {
  if (overlayWindow) {
    overlayWindow.hide();
  }
});

// Capture the display under the cursor and return it as a PNG data URL so the
// overlay can let an agent "see the current screen" on request. Returns null on
// failure (the overlay treats that as "no screen attached"), never throws.
ipcMain.handle('overlay:capture-screen', async () => {
  try {
    const point = screen.getCursorScreenPoint();
    const display = screen.getDisplayNearestPoint(point);
    const sources = await desktopCapturer.getSources({
      types: ['screen'],
      thumbnailSize: { width: display.size.width, height: display.size.height },
    });
    const match = sources.find((s) => String(s.display_id) === String(display.id)) || sources[0];
    return match ? match.thumbnail.toDataURL() : null;
  } catch (err) {
    console.error('[overlay] capture-screen failed:', err);
    return null;
  }
});

// Native folder picker for the import flow. Returns the first selected absolute
// folder path, or null if the user cancels. Never throws.
ipcMain.handle('dialog:open-folder', async () => {
  try {
    const win = BrowserWindow.getFocusedWindow() || mainWindow;
    const result = await dialog.showOpenDialog(win, { properties: ['openDirectory'] });
    if (result.canceled || !result.filePaths || result.filePaths.length === 0) return null;
    return result.filePaths[0];
  } catch (err) {
    console.error('[dialog] open-folder failed:', err);
    return null;
  }
});

ipcMain.handle('overlay:toggle', () => {
  if (!overlayWindow) return;
  if (overlayWindow.isVisible()) {
    overlayWindow.hide();
  } else {
    overlayWindow.show();
    overlayWindow.focus();
  }
});

// Screen-view signal: show/hide the full-desktop breathing vignette window.
// showInactive so it never steals focus from the overlay prompt; stays click-through.
ipcMain.handle('overlay:screenview-show', () => {
  if (!screenViewWindow || screenViewWindow.isDestroyed()) return;
  screenViewWindow.showInactive();
  screenViewWindow.setIgnoreMouseEvents(true);
});

ipcMain.handle('overlay:screenview-hide', () => {
  if (!screenViewWindow || screenViewWindow.isDestroyed()) return;
  screenViewWindow.hide();
});

// ── App lifecycle ────────────────────────────────────────────────────────────

app.on('ready', async () => {
  // Ensure legacy Ghost userData is migrated before any userData read/write in
  // this handler (window state, preflight cache). Idempotent (marker-guarded),
  // so running here as well as in whenReady() is safe regardless of fire order.
  migrateLegacyUserData();
  // BUGFIX 2026-05-06: previously checked process.env.NODE_ENV === 'development',
  // but `npm run electron:dev` does not set NODE_ENV, so isDev was always false in
  // dev mode. Electron loaded file://../dist/index.html (the prod build) instead
  // of the Vite dev server, producing a blank screen if dist was stale/missing.
  // The rest of this file uses !app.isPackaged — match that convention.
  const isDev = !app.isPackaged;
  const baseUrl = isDev
    ? 'http://localhost:5173'
    : `file://${path.join(__dirname, '../dist/index.html')}`;
  console.log(`[main] isDev=${isDev}, baseUrl=${baseUrl}`);
  console.log(`[main] Electron bundled Node version: ${process.versions.node}`);

  // Beta-blocker fix (2026-05-03 / G33): kill the default Electron application
  // menu (File / Edit / View / Window). Testers should never see dev chrome.
  // Setting it to null on the app removes the menu globally on Windows/Linux
  // and hides the macOS app menu bar entries we never customized.
  Menu.setApplicationMenu(null);

  // Start backend in parallel with window creation — LaunchScreen covers the startup wait
  const startBackendAsync = async () => {
    // Preflight first — if Python is missing, do not even attempt to spawn.
    // The renderer reads preflight via IPC and shows a clean instruction
    // screen (we don't want the launcher hanging on a process that can't run).
    lastPreflight = await runPreflight();
    if (!lastPreflight.python.ok) {
      console.warn('[preflight] Python missing or below 3.11 — skipping backend spawn.');
      return;
    }
    if (!lastPreflight.config.ok) {
      console.warn('[preflight] No config (.env.local or repo .env) — backend will fail validation. Spawn skipped.');
      return;
    }
    if (!isDev) {
      const backendDir = path.join(process.resourcesPath, 'vance-core');
      const pythonCmd = process.platform === 'win32' ? 'python' : 'python3';
      await ensureDependencies(backendDir, pythonCmd);
    }
    backendProcess = startBackend();
    // Refresh preflight after spawn so /health flips to ok once backend is up.
    setTimeout(async () => { lastPreflight = await runPreflight(); }, 4000);
  };
  startBackendAsync().catch((err) => console.error('[backend] Startup error:', err));

  // OpenClaw gateway: spawned/adopted/restarted by vance-core's supervisor —
  // see startBackend(). Electron deliberately does not double-spawn it.

  // Main window — shown immediately so user sees LaunchScreen during backend startup.
  // Beta-blocker fix (2026-05-02): use the OS-native title bar on Windows /
  // Linux so testers get working move / resize / minimize / maximize / close
  // out of the box. macOS keeps the inset traffic-light look. The previous
  // titleBarStyle: 'hidden' removed the chrome with no custom titlebar to
  // replace it, so the window was effectively un-controllable.
  const windowState = loadWindowState();
  const iconPath = path.join(__dirname, '..', 'build', 'icon.ico');
  const hasIcon = (() => { try { return fs.existsSync(iconPath); } catch { return false; } })();
  mainWindow = new BrowserWindow({
    width: windowState.width || 1200,
    height: windowState.height || 800,
    x: windowState.x,
    y: windowState.y,
    minWidth: 900,
    minHeight: 600,
    resizable: true,
    movable: true,
    minimizable: true,
    maximizable: true,
    closable: true,
    show: false, // reveal after loadURL to avoid blank flash
    title: 'Goon Agent',
    icon: hasIcon && process.platform !== 'darwin' ? iconPath : undefined,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      nodeIntegration: false,
      contextIsolation: true,
    },
    ...(process.platform === 'darwin' ? { titleBarStyle: 'hiddenInset' } : {}),
    backgroundColor: '#0c0c11',
  });

  // Belt-and-suspenders: ensure the menu bar (and any Alt-key reveal of it) is
  // gone on Windows/Linux. autoHideMenuBar alone leaves it accessible via Alt.
  try {
    mainWindow.setMenuBarVisibility(false);
    mainWindow.setMenu(null);
  } catch {}

  mainWindow.on('close', () => saveWindowState(mainWindow));

  // ── Diagnostic listeners (added 2026-05-06 to surface blank-screen causes) ──
  mainWindow.webContents.on('did-fail-load', (_e, errorCode, errorDescription, validatedURL) => {
    console.error(`[loader] did-fail-load code=${errorCode} url=${validatedURL} desc=${errorDescription}`);
    if (isDev && errorCode !== -3 /* ABORTED */) {
      // Render an inline diagnostic so the user sees something instead of blank
      mainWindow.webContents.executeJavaScript(`
        document.body.innerHTML = '<div style="font:14px/1.5 system-ui;padding:32px;background:#0e0e10;color:#e8e8ea;height:100vh;box-sizing:border-box">' +
          '<h2 style="margin:0 0 12px;font-weight:500">Could not load app</h2>' +
          '<p style="margin:0 0 8px;color:#83838a">Code ${errorCode}: ${errorDescription.replace(/'/g, "\\'")}</p>' +
          '<p style="margin:0 0 8px;color:#83838a">URL: ${validatedURL}</p>' +
          '<p style="margin:16px 0 0;font-size:12px;color:#56565c">In dev: ensure Vite is running on http://localhost:5173. Run \\\`npm run dev\\\` separately, or use \\\`npm run electron:dev\\\` which spawns both.</p>' +
        '</div>';
      `).catch(() => {});
    }
  });
  mainWindow.webContents.on('did-finish-load', () => {
    console.log(`[loader] did-finish-load url=${mainWindow.webContents.getURL()}`);
  });
  mainWindow.webContents.on('render-process-gone', (_e, details) => {
    console.error(`[renderer] render-process-gone reason=${details.reason} exitCode=${details.exitCode}`);
  });
  mainWindow.webContents.on('preload-error', (_e, preloadPath, error) => {
    console.error(`[preload] error in ${preloadPath}:`, error);
  });
  mainWindow.webContents.on('console-message', (_e, level, message, line, sourceId) => {
    if (level >= 2 /* warning + error */) {
      console.log(`[renderer-console] ${level === 3 ? 'ERROR' : 'WARN'}: ${message} (${sourceId}:${line})`);
    }
  });

  mainWindow.loadURL(baseUrl).catch((err) => {
    console.error(`[loader] loadURL threw:`, err);
  });

  // Show window as soon as first paint is ready — LaunchScreen covers the backend startup wait
  mainWindow.once('ready-to-show', () => {
    mainWindow.show();
  });

  // Fallback: if ready-to-show never fires (e.g. renderer is stuck on a hung
  // network call), reveal the window after 6 s anyway so the user sees the
  // diagnostic overlay or the actual UI rather than nothing.
  setTimeout(() => {
    if (mainWindow && !mainWindow.isDestroyed() && !mainWindow.isVisible()) {
      console.warn('[loader] ready-to-show did not fire after 6s — forcing window.show()');
      mainWindow.show();
    }
  }, 6000);

  if (isDev) {
    mainWindow.webContents.openDevTools();
  }

  // Open external links in the system browser
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://') || url.startsWith('http://')) {
      shell.openExternal(url);
    }
    return { action: 'deny' };
  });

  // Safety net: never let the renderer navigate to an external https URL
  // (e.g. an OAuth authorize endpoint that returns JSON). Bounce it to the
  // system browser so the user never sees raw JSON inside Ghost.
  mainWindow.webContents.on('will-navigate', (event, url) => {
    try {
      const parsed = new URL(url);
      const currentUrl = mainWindow.webContents.getURL();
      const currentOrigin = currentUrl ? new URL(currentUrl).origin : null;
      const isSameOrigin = currentOrigin && parsed.origin === currentOrigin;
      const isDevHost =
        parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1';
      const isFile = parsed.protocol === 'file:';
      if (!isSameOrigin && !isDevHost && !isFile) {
        if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
          event.preventDefault();
          if (isDev) {
            console.log(`[nav] Bouncing external navigation to system browser: ${parsed.host}`);
          }
          shell.openExternal(url);
        }
      }
    } catch {
      // Malformed URL — let Electron handle it.
    }
  });

  // Overlay window
  createOverlayWindow(isDev, isDev ? 'http://localhost:5173' : baseUrl);
  // Full-desktop screen-view signal window (hidden until screen-view is turned on).
  createScreenViewWindow(isDev, isDev ? 'http://localhost:5173' : baseUrl);

  // Global shortcut: Ctrl+Shift+Space (Cmd+Shift+Space on macOS) toggles overlay
  globalShortcut.register('CommandOrControl+Shift+Space', () => {
    if (!overlayWindow) return;
    if (overlayWindow.isVisible()) {
      overlayWindow.hide();
    } else {
      overlayWindow.show();
      overlayWindow.focus();
    }
    // Also forward the event into the overlay renderer so React can react
    if (overlayWindow && !overlayWindow.isDestroyed()) {
      overlayWindow.webContents.send('overlay:toggle');
    }
  });
});

app.on('before-quit', () => {
  if (backendProcess) {
    backendProcess.kill();
    backendProcess = null;
  }
});

app.on('will-quit', () => {
  globalShortcut.unregisterAll();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) app.emit('ready');
});
