# Ghost auth setup — Supabase + Google

Why this doc exists: the Google OAuth error
`{"code":400,"error_code":"validation_failed","msg":"Unsupported provider: provider is not enabled"}`
is a Supabase **dashboard** configuration, not a code bug. The Electron app
opens the system browser correctly; Supabase rejects the request because the
Google provider is off for the project. Follow the three steps below exactly.

**Current project ref:** `dyxzgpxefuyxgustwtul`
**Supabase project URL:** `https://dyxzgpxefuyxgustwtul.supabase.co`
**Supabase OAuth callback (must be in Google Cloud Console):**
`https://dyxzgpxefuyxgustwtul.supabase.co/auth/v1/callback`

## 1. Enable Google in Supabase

1. Open the Supabase dashboard for the project whose URL is in
   `ghost-desktop/.env` as `VITE_SUPABASE_URL`. If unsure, log
   `import.meta.env.VITE_SUPABASE_URL` in dev and compare.
2. Go to **Authentication → Providers → Google**.
3. Toggle **Enable Sign in with Google** ON.
4. Paste your **Client ID** and **Client Secret** from Google Cloud Console
   (create an OAuth 2.0 credential at
   https://console.cloud.google.com/apis/credentials if you haven't).
5. Save.

## 2. Register redirect URLs

In Supabase: **Authentication → URL Configuration → Redirect URLs**,
add all of these:

- `http://localhost:5173` (Vite dev)
- `http://localhost:5173/**`
- `ghost://auth/callback` (Electron deep-link — packaged build)

In Google Cloud Console → your OAuth credential → **Authorized redirect URIs**,
add exactly this entry (verbatim, current Ghost project ref baked in):

- `https://dyxzgpxefuyxgustwtul.supabase.co/auth/v1/callback`

That URL is the Supabase "master" callback. Supabase then redirects from
there to the per-client `redirectTo` you pass in code (`ghost://auth/callback`
in Electron, your dev origin in the browser build).

> Distinct from the **backend** Google connect callback used by
> `useGoogle.onConnectGoogle` for Gmail/Drive scopes:
> `http://localhost:5055/connect/google/callback`.
> Both are needed — the Supabase one for *sign-in*, the backend one for
> *connecting Google data scopes after sign-in*. Add both to the same Google
> Cloud OAuth credential's Authorized redirect URIs list.

## 3. Custom protocol (Windows)

On Windows the `ghost://` protocol is registered at install-time by the
Electron builder. For `electron-builder` add to `package.json > build`:

```json
"protocols": [
  {
    "name": "Ghost",
    "schemes": ["ghost"]
  }
]
```

On macOS the protocol is declared in the Info.plist, which
`electron-builder` generates automatically from the same `protocols` block.

The code-side handler already lives in `electron/main.cjs` (the
`setAsDefaultProtocolClient` + `open-url` / `second-instance` wiring), and the
renderer picks the callback up via the `electronAPI.deepLink.onCallback`
bridge in `electron/preload.cjs`, forwarded into `useAuth.ts`.

## Verifying end-to-end

After completing steps 1 & 2:

- Dev (Vite): `npm run electron:dev`, click **Continue with Google**, expect
  the system browser to open, complete the consent, and Supabase redirects
  back into the dev window. Session lands via `onAuthStateChange`.
- Packaged: `npm run dist` → install → **Continue with Google** opens the
  system browser → complete consent → browser calls `ghost://auth/callback` →
  main process forwards to renderer → `useAuth` calls
  `supabase.auth.setSession`/`exchangeCodeForSession` → pill shows `Ready`.

## If it still fails

The `AuthScreen` now translates raw Supabase errors into UI messages:

| Supabase error                                              | Shown to user                                                                                                                                                |
| ----------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `provider is not enabled` / `unsupported provider` / `validation_failed` | *Google sign-in is not enabled for this Ghost project. Enable Google in Supabase Auth providers (Dashboard → Authentication → Providers → Google), then try again. Magic link works in the meantime.* |
| `redirect ...` / `invalid URL`                              | *Sign-in redirect isn't configured for this build. Use magic link.*                                                                                          |
| rate-limit                                                  | *Too many attempts. Give it a minute.*                                                                                                                       |
| invalid credentials                                         | *That email and password don't match.*                                                                                                                       |
| network                                                     | *Network hiccup. Check your connection.*                                                                                                                     |

> Note: when the user is already in the system browser (after `shell.openExternal`),
> Supabase's JSON error renders directly in Chrome — Ghost can't intercept it.
> The provider toggle in Supabase Dashboard is the only fix; restart Ghost and
> click Continue with Google again afterwards. Until enabled, magic-link is
> the supported path.

The magic-link path works even if Google is disabled, as long as
Supabase's default email provider (or a configured SMTP) is enabled under
**Authentication → Providers → Email**.

## Env checklist

`ghost-desktop/.env` must contain:

```
VITE_SUPABASE_URL=https://<project-ref>.supabase.co
VITE_SUPABASE_ANON_KEY=<anon-public-key>
VITE_GHOST_CORE_URL=http://localhost:5055
```

After editing `.env`, restart `npm run electron:dev` — Vite only reads env
at process start.

## Two-factor authentication (TOTP)

Ghost ships TOTP-based 2FA for beta:

- **Enroll:** Security panel → "Enable two-factor" → scan QR in Authy /
  1Password / Google Authenticator → enter 6-digit code.
- **Unenroll:** Security panel → "Remove" next to an existing factor.
- **Sign-in:** Supabase's `signInWithPassword` / OAuth returns an AAL1
  session, and `supabase.auth.mfa.getAuthenticatorAssuranceLevel()`
  reports `nextLevel === "aal2"` when a verified factor is on the account.
  The app prompts for a code before reaching AAL2-gated routes.

### Supabase dashboard

1. **Authentication → Providers → Email**, enable.
2. **Authentication → Multi-Factor Authentication**, ensure TOTP is
   enabled (it is by default on modern Supabase projects).
3. No extra keys required — Supabase manages TOTP factor records.

### Sign out everywhere

Security panel → "Sign out of all sessions" calls
`supabase.auth.signOut({ scope: "global" })`. All refresh tokens for the
user are invalidated across every device.

## Custom MFA email template (optional)

When paid plans land, add a recovery email template under Supabase →
**Authentication → Email Templates** that matches Ghost white-gold brand.
Use inline HTML with the Ghost mark asset from `ghost-desktop/build/`.
