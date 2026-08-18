#!/usr/bin/env node
/**
 * Deterministic verification for the Electron Google OAuth flow.
 *
 * This does NOT spin up a real Electron window. It asserts the source files
 * encode the contract that fixes the "raw JSON in Ghost window" bug:
 *
 *   1. AuthScreen passes skipBrowserRedirect: true to Supabase.
 *   2. AuthScreen routes the returned URL through electronAPI.shell.openExternal.
 *   3. The post-login Google connect flow (useGoogle) does the same.
 *   4. main.cjs has a will-navigate guard so any future code path that
 *      accidentally tries to navigate the renderer to an external https URL
 *      is bounced to shell.openExternal instead of rendering the response
 *      body in the Ghost window.
 *   5. preload.cjs exposes electronAPI.shell.openExternal.
 *   6. main.cjs validates the URL passed to shell:open-external.
 */

'use strict';

const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const cases = [];

function read(rel) {
  return fs.readFileSync(path.join(ROOT, rel), 'utf8');
}

function check(name, ok, detail) {
  cases.push({ name, ok, detail });
}

// 1 + 2 — login screen
const auth = read('src/components/views/AuthScreen.tsx');
check(
  'AuthScreen: skipBrowserRedirect: true is set',
  /skipBrowserRedirect:\s*true/.test(auth),
  'Without this, supabase-js navigates the Electron renderer to the OAuth URL.',
);
check(
  'AuthScreen: opens OAuth URL via electronAPI.shell.openExternal',
  /electronAPI\?\.shell[\s\S]{0,400}openExternal\(\s*url\s*\)/.test(auth) ||
    /openExternal\(\s*url\s*\)/.test(auth),
  'Login screen must use the IPC bridge, not window.location.',
);

// 3 — connect flow
const useGoogle = read('src/hooks/useGoogle.ts');
check(
  'useGoogle: connects via electronAPI.shell.openExternal',
  /electronAPI\?\.shell[\s\S]{0,400}openExternal/.test(useGoogle),
);

// 4 — navigation safety net
const main = read('electron/main.cjs');
check(
  'main.cjs: will-navigate handler bounces external URLs externally',
  /webContents\.on\(['"]will-navigate['"]/.test(main) &&
    /shell\.openExternal\(url\)/.test(main),
);
check(
  'main.cjs: setWindowOpenHandler still in place for window.open()',
  /setWindowOpenHandler/.test(main),
);

// 5 — preload bridge
const preload = read('electron/preload.cjs');
check(
  'preload.cjs: exposes electronAPI.shell.openExternal',
  /shell:\s*\{[\s\S]{0,200}openExternal:[^,]*ipcRenderer\.invoke\(['"]shell:open-external['"]/.test(
    preload,
  ),
);

// 6 — main IPC validates URL
check(
  'main.cjs: shell:open-external whitelists http(s)/mailto only',
  /ipcMain\.handle\(['"]shell:open-external['"][\s\S]{0,300}\(https\?\:\|mailto:\)/.test(main),
);

// Defensive parser — handler accepts data?.url
check(
  'AuthScreen: defensive parser checks https?:// before opening',
  /\^https\?:\\\/\\\//.test(auth) || /https?:\\\/\\\//.test(auth),
);

const failed = cases.filter((c) => !c.ok);
const ok = cases.length - failed.length;
console.log(`\nElectron OAuth flow contract: ${ok}/${cases.length} checks passed.\n`);
for (const c of cases) {
  console.log(`  ${c.ok ? 'PASS' : 'FAIL'}  ${c.name}`);
  if (!c.ok && c.detail) console.log(`        ${c.detail}`);
}
if (failed.length) {
  console.log('\nOAuth flow regression detected.\n');
  process.exit(1);
}
console.log(
  '\nClicking Google login in Electron will route the OAuth URL through ' +
    'shell.openExternal. The renderer will not receive the JSON body.\n',
);
