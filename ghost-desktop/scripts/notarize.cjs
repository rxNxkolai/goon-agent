/**
 * macOS notarization hook for electron-builder.
 *
 * Skips silently when:
 *   - building on a non-Mac platform
 *   - notarization env vars are not set (so dev/test builds still work)
 *
 * To enable, set in the build environment:
 *   APPLE_ID="apple-id@example.com"
 *   APPLE_APP_SPECIFIC_PASSWORD="xxxx-xxxx-xxxx-xxxx"
 *   APPLE_TEAM_ID="ABCD123456"
 *
 * See ../release/MAC_BUILD_GUIDE.md for full setup.
 */
const { execSync } = require('child_process');
const path = require('path');

exports.default = async function notarize(context) {
  const { electronPlatformName, appOutDir, packager } = context;
  if (electronPlatformName !== 'darwin') return;

  const { APPLE_ID, APPLE_APP_SPECIFIC_PASSWORD, APPLE_TEAM_ID } = process.env;
  if (!APPLE_ID || !APPLE_APP_SPECIFIC_PASSWORD || !APPLE_TEAM_ID) {
    console.warn('[notarize] Skipping — APPLE_ID / APPLE_APP_SPECIFIC_PASSWORD / APPLE_TEAM_ID not all set.');
    console.warn('[notarize] Build will produce an UNNOTARIZED .app — Gatekeeper will block it on first launch.');
    return;
  }

  const appName = packager.appInfo.productFilename;
  const appPath = path.join(appOutDir, `${appName}.app`);

  console.log(`[notarize] Submitting ${appPath} to Apple…`);
  try {
    execSync(
      [
        'xcrun notarytool submit',
        `"${appPath}"`,
        `--apple-id "${APPLE_ID}"`,
        `--password "${APPLE_APP_SPECIFIC_PASSWORD}"`,
        `--team-id "${APPLE_TEAM_ID}"`,
        '--wait',
      ].join(' '),
      { stdio: 'inherit' },
    );
    console.log('[notarize] Stapling ticket to .app…');
    execSync(`xcrun stapler staple "${appPath}"`, { stdio: 'inherit' });
    console.log('[notarize] Done.');
  } catch (err) {
    console.error('[notarize] Failed:', err.message);
    throw err;
  }
};
