/**
 * backendConfig — single source of truth for the backend base URL.
 *
 * Resolution order (first hit wins):
 *
 *   1. ``VITE_GHOST_CORE_URL`` build-time override (developer .env).
 *   2. ``electronAPI.backend.getUrl()`` — reads
 *      ``$GHOST_CONFIG_DIR/backend.json`` written by the launcher
 *      ``ghost-core/scripts/run_backend.py``. Required for the case
 *      where Windows rejects bind on 5055 (WinError 10013) and the
 *      launcher fell back to 5056..5059 or an ephemeral port.
 *   3. ``http://localhost:5055`` — default for browser / non-Electron
 *      contexts.
 *
 * ``BACKEND_BASE_URL`` is a *live* value: it's a String wrapper whose
 * ``Symbol.toPrimitive`` resolves to the latest URL at coercion time.
 * Template literals (``${BACKEND_BASE_URL}/api/...``) and string
 * concatenation re-read the URL on every fetch, so call sites that
 * were written against the previous ``const`` keep working without
 * edits even after the Electron-discovered URL replaces the default.
 */

const VITE_OVERRIDE = (import.meta.env.VITE_GHOST_CORE_URL as string | undefined)?.replace(/\/$/, "");

// Use the IPv4 literal, not "localhost": on Windows, browsers/Chromium often
// resolve "localhost" to IPv6 ::1 first, but the dev backend binds 127.0.0.1
// only, so a "localhost" URL gets connection-refused ("cannot reach backend").
// 127.0.0.1 is unambiguous and always matches the bind.
const FALLBACK_URL = "http://127.0.0.1:5199";

let resolvedUrl: string = VITE_OVERRIDE || FALLBACK_URL;
let resolvedSource: string = VITE_OVERRIDE ? "VITE_GHOST_CORE_URL" : "default";

type ElectronBackendBridge = { backend?: { getUrl?: () => Promise<string> } };

async function discoverFromElectron(): Promise<string | null> {
  if (VITE_OVERRIDE) return null;
  if (typeof window === "undefined") return null;
  const api = (window as unknown as { electronAPI?: ElectronBackendBridge }).electronAPI;
  const getUrl = api?.backend?.getUrl;
  if (typeof getUrl !== "function") return null;
  try {
    const url = (await getUrl())?.replace(/\/$/, "");
    return url && /^https?:\/\//.test(url) ? url : null;
  } catch {
    return null;
  }
}

export const ready: Promise<string> = (async () => {
  const fromElectron = await discoverFromElectron();
  if (fromElectron) {
    resolvedUrl = fromElectron;
    resolvedSource = "electron backend.json";
  }
  console.info(`[ghost] Backend URL: ${resolvedUrl} (${resolvedSource})`);
  return resolvedUrl;
})();

export function getBackendBaseUrl(): Promise<string> {
  return ready;
}

export function getBackendBaseUrlSync(): string {
  return resolvedUrl;
}

// Live string-coercible value. Template literals invoke
// ``Symbol.toPrimitive`` per evaluation, so callers using
// ``${BACKEND_BASE_URL}/path`` always see the current URL.
const liveUrl = Object.freeze({
  [Symbol.toPrimitive]: () => resolvedUrl,
  toString: () => resolvedUrl,
  valueOf: () => resolvedUrl,
  // String.prototype methods most commonly used by callers — keep
  // ``.replace(...)`` working for the ``running · host:port`` display
  // in SettingsView without forcing every call site to change.
  replace: (...args: Parameters<string["replace"]>) =>
    resolvedUrl.replace(...args),
  startsWith: (...args: Parameters<string["startsWith"]>) =>
    resolvedUrl.startsWith(...args),
  endsWith: (...args: Parameters<string["endsWith"]>) =>
    resolvedUrl.endsWith(...args),
  slice: (...args: Parameters<string["slice"]>) => resolvedUrl.slice(...args),
});

export const BACKEND_BASE_URL = liveUrl as unknown as string;
