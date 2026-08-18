const { contextBridge, ipcRenderer } = require('electron');

// ── Voice recognition singleton ──────────────────────────────────────────────
let recognition = null;
let voiceCallback = null;

function buildVoiceAPI() {
  return {
    isSupported: () => {
      // This runs in the renderer; webkitSpeechRecognition is available there.
      // We expose a flag here so callers can check synchronously.
      return typeof window !== 'undefined' && 'webkitSpeechRecognition' in window;
    },

    startListening: (cb) => {
      if (typeof window === 'undefined' || !('webkitSpeechRecognition' in window)) return;
      voiceCallback = cb;
      // eslint-disable-next-line no-undef
      recognition = new webkitSpeechRecognition();
      recognition.continuous = false;
      recognition.interimResults = false;
      recognition.lang = 'en-US';
      recognition.onresult = (event) => {
        const transcript = event.results[0][0].transcript;
        if (voiceCallback) voiceCallback(transcript);
      };
      recognition.onerror = () => {
        recognition = null;
      };
      recognition.onend = () => {
        recognition = null;
      };
      recognition.start();
    },

    stopListening: () => {
      if (recognition) {
        recognition.stop();
        recognition = null;
      }
    },
  };
}

contextBridge.exposeInMainWorld('electronAPI', {
  // Legacy electron info kept for compatibility
  version: process.versions.electron,
  platform: process.platform,
  ipc: {
    send: (channel, data) => ipcRenderer.send(channel, data),
    on: (channel, callback) => {
      ipcRenderer.on(channel, (_, ...args) => callback(...args));
    },
  },

  // App version
  getVersion: () => ipcRenderer.invoke('app:get-version'),

  // Shell — open external URLs (http/https/mailto only; main validates)
  shell: {
    openExternal: (url) => ipcRenderer.invoke('shell:open-external', url),
  },

  // Overlay control
  overlay: {
    show: () => ipcRenderer.invoke('overlay:show'),
    hide: () => ipcRenderer.invoke('overlay:hide'),
    toggle: () => ipcRenderer.invoke('overlay:toggle'),
    onToggle: (cb) => ipcRenderer.on('overlay:toggle', (_event) => cb()),
    captureScreen: () => ipcRenderer.invoke('overlay:capture-screen'),
    screenViewShow: () => ipcRenderer.invoke('overlay:screenview-show'),
    screenViewHide: () => ipcRenderer.invoke('overlay:screenview-hide'),
  },

  // Native folder picker for the import flow (ImportView probes dialog.openFolder).
  dialog: {
    openFolder: () => ipcRenderer.invoke('dialog:open-folder'),
  },

  // Voice (Web Speech API — bootstrapped in renderer context)
  voice: buildVoiceAPI(),

  // Crash marker — written by main on render-process-gone / child-process-gone
  readLastCrash: () => ipcRenderer.invoke('crash:read-last'),
  clearLastCrash: () => ipcRenderer.invoke('crash:clear-last'),

  // First-launch preflight — main runs Python / config / backend / OpenClaw
  // detection and surfaces the result here so the launch screen can show a
  // clean per-prerequisite status (no raw JSON in the UI).
  preflight: {
    get: () => ipcRenderer.invoke('preflight:get'),
    refresh: () => ipcRenderer.invoke('preflight:refresh'),
  },

  // Backend URL discovery — reads $GHOST_CONFIG_DIR/backend.json which
  // the launcher writes after picking a port. The helper falls back
  // from 5055 if Windows blocks the bind (WinError 10013), so the
  // renderer must not assume 5055.
  backend: {
    getUrl: () => ipcRenderer.invoke('backend:get-url'),
  },

  // Deep-link / OAuth callback bridge.
  // Main dispatches `ghost:deep-link` with the full callback URL when the OS
  // opens e.g. `ghost://auth/callback#access_token=...`. The renderer extracts
  // the tokens and hands them to Supabase via setSession.
  deepLink: {
    onCallback: (cb) => {
      const handler = (_event, url) => {
        try { cb(url); } catch (e) { console.error('[deep-link] handler error', e); }
      };
      ipcRenderer.on('ghost:deep-link', handler);
      return () => ipcRenderer.removeListener('ghost:deep-link', handler);
    },
  },
});
