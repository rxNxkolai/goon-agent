# Ghost Beta — Troubleshooting

Quick fixes for the 20 most common install and run issues.

---

## Installer shows a SmartScreen warning

**Why:** Beta builds are unsigned. Windows SmartScreen flags any unsigned executable.

**Fix:** Click **More info** → **Run anyway**. The installer is safe; it's just missing a code-signing cert for this beta.

Mac Gatekeeper equivalent: right-click the `.dmg` → **Open** → **Open** again in the confirmation dialog.

---

## "Backend offline" pill won't clear

**Why:** A stale Python process from a previous session is holding the port.

**Fix (Windows):**
```
taskkill /F /IM python.exe
```
Then restart Ghost. If the pill clears within 5 seconds, you're done.

**Fix (Mac/Linux):**
```
pkill -f "ghost.*main.py"
```

If it persists, check that port 5055 is free:
```
# Windows
netstat -ano | findstr :5055

# Mac/Linux
lsof -i :5055
```
Kill the PID shown, then restart.

---

## Gmail connection didn't complete

**Why:** The Google consent window was closed before approving, the OAuth redirect timed out, or a browser popup blocker intercepted it.

**Fix:**
1. Click **Try again** in the banner.
2. When the Google consent window opens, approve all requested scopes.
3. Do not close the window until the redirect completes.

If the browser opens but immediately closes: disable popup blockers for `localhost` in your browser settings.

---

## Triage got cost-capped mid-run

**Why:** Ghost has a default per-run LLM spend cap to prevent runaway costs.

**Fix:** Set the environment variable before launching the backend:
```
GHOST_MAX_COST_USD=0.10
```
Restart the backend after setting it. Default is `0.02`.

---

## Filing a bug

Open Ghost → bottom-left menu → **Send Feedback**. Include what you clicked and what you expected to happen. Screenshots welcome.
