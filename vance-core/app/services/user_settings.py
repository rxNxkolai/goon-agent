"""User settings + BYOK model-key handling.

Two responsibilities, kept honest and secret-safe:

  1. NON-secret preferences (provider choice, base_url, model, autonomy level,
     misc flags) persisted to a small JSON file (app/storage/settings.json).
  2. The model KEY (the secret). The secret is written to the .env file the
     OpenClaw gateway inherits, applied to os.environ in-process, and NEVER
     persisted to settings.json, NEVER logged, NEVER returned to a client. Only
     a masked status (configured / provider / base_url / model / last4 / source)
     ever leaves this module.

Why the .env file: the supervisor's _spawn() does env = {**os.environ, ...};
subprocess.Popen(cmd, env=env). So a new key applies to a *future* gateway
process by (a) updating os.environ here, then (b) calling SUPERVISOR.restart()
so the gateway respawns inheriting it. Persisting to .env makes it survive a
full Vance Core restart too.

The .env write is atomic and preserves every other line: only the one target
variable is rewritten. The target path is overridable via VANCE_ENV_FILE (and
otherwise resolves to app.config's resolved .env) so tests never touch the real
one.
"""

from __future__ import annotations

import json
import os
import tempfile
import urllib.error
import urllib.request
from pathlib import Path
from threading import Lock
from typing import Any

# Providers we accept. `openai` and `openai_compatible` both use OPENAI_API_KEY
# (the latter also writes OPENAI_BASE_URL, e.g. OpenRouter); `anthropic` uses
# ANTHROPIC_API_KEY.
_VALID_PROVIDERS = {"openai", "anthropic", "openai_compatible"}

# Env var NAMES the OpenClaw providers read. We only ever write these names —
# values come from the request body, never echoed back.
_KEY_VAR = {
    "openai": "OPENAI_API_KEY",
    "openai_compatible": "OPENAI_API_KEY",
    "anthropic": "ANTHROPIC_API_KEY",
}
_BASE_URL_VAR = "OPENAI_BASE_URL"

_DEFAULT_OPENAI_BASE = "https://api.openai.com/v1"
_ANTHROPIC_BASE = "https://api.anthropic.com/v1"
_ANTHROPIC_VERSION = "2023-06-01"
_PROBE_TIMEOUT_S = 8.0

# Non-secret pref keys we accept from update_settings. Anything else is ignored
# (so a stray "api_key" in a prefs payload can never sneak into the JSON store).
_PREF_KEYS = {"provider", "base_url", "model", "autonomy_level"}
_DEFAULT_PREFS: dict[str, Any] = {
    "provider": "",
    "base_url": "",
    "model": "",
    "autonomy_level": "strict",
    "flags": {},
}


def _store_path() -> str:
    here = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))  # app/
    return os.path.join(here, "storage", "settings.json")


def _env_file_path() -> Path:
    """The .env file the model key is persisted to.

    Overridable via VANCE_ENV_FILE so tests point it at a temp file. Otherwise
    use the .env file app.config actually loaded (so what we write is what the
    gateway inherits); fall back to vance-core/.env if none was loaded.
    """
    override = os.environ.get("VANCE_ENV_FILE", "").strip()
    if override:
        return Path(override)
    from app import config
    used = getattr(config, "ENV_FILE_USED", None)
    if used:
        return Path(used)
    # Fall back to .env.local, which IS in config._candidate_env_files(), so a
    # key written here is loaded on the next Vance Core boot (vance-core/.env is
    # NOT a load candidate and would silently lose the key on restart).
    return config._REPO / ".env.local"


def _last4(secret: str) -> str:
    s = secret or ""
    return s[-4:] if len(s) >= 4 else ""


def _write_env_var(path: Path, updates: dict[str, str]) -> None:
    """Atomically rewrite `path` setting each var in `updates`, preserving every
    other line/key. Only the target variables are changed; comments, blanks, and
    other keys are kept verbatim. Never logs values."""
    lines: list[str] = []
    if path.is_file():
        lines = path.read_text(encoding="utf-8", errors="ignore").splitlines()

    remaining = dict(updates)
    out: list[str] = []
    for raw in lines:
        stripped = raw.strip()
        if not stripped or stripped.startswith("#") or "=" not in stripped:
            out.append(raw)
            continue
        key = stripped.split("=", 1)[0].strip()
        if key in remaining:
            out.append(f"{key}={remaining.pop(key)}")
        else:
            out.append(raw)
    # Append any vars not already present.
    for key, val in remaining.items():
        out.append(f"{key}={val}")

    path.parent.mkdir(parents=True, exist_ok=True)
    text = "\n".join(out) + "\n"
    # Atomic: write to a temp file in the same dir, then os.replace.
    fd, tmp = tempfile.mkstemp(dir=str(path.parent), prefix=".env.", suffix=".tmp")
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as fh:
            fh.write(text)
        os.replace(tmp, path)
    except Exception:
        try:
            os.unlink(tmp)
        except OSError:
            pass
        raise


class UserSettings:
    """JSON-persisted non-secret prefs + secret-safe model-key handling."""

    def __init__(self) -> None:
        self._lock = Lock()
        self._prefs: dict[str, Any] = dict(_DEFAULT_PREFS)
        self._loaded = False

    # --- persistence (non-secret prefs only) ---------------------------
    def _ensure_loaded(self) -> None:
        if self._loaded:
            return
        path = _store_path()
        try:
            if os.path.exists(path):
                with open(path, encoding="utf-8") as fh:
                    data = json.load(fh)
                if isinstance(data, dict):
                    merged = dict(_DEFAULT_PREFS)
                    for k, v in data.items():
                        if k in _DEFAULT_PREFS:
                            merged[k] = v
                    self._prefs = merged
        except Exception:  # noqa: BLE001 — best-effort; keep defaults
            self._prefs = dict(_DEFAULT_PREFS)
        self._loaded = True

    def _persist(self) -> None:
        path = _store_path()
        try:
            os.makedirs(os.path.dirname(path), exist_ok=True)
            with open(path, "w", encoding="utf-8") as fh:
                json.dump(self._prefs, fh, indent=2)
        except Exception:  # noqa: BLE001 — best-effort dev persistence
            pass

    # --- non-secret prefs API ------------------------------------------
    def get_settings(self) -> dict[str, Any]:
        with self._lock:
            self._ensure_loaded()
            return dict(self._prefs)

    def update_settings(self, patch: dict[str, Any] | None) -> dict[str, Any]:
        patch = patch or {}
        with self._lock:
            self._ensure_loaded()
            for k, v in patch.items():
                if k in _PREF_KEYS:
                    self._prefs[k] = v
                elif k == "flags" and isinstance(v, dict):
                    flags = dict(self._prefs.get("flags") or {})
                    flags.update(v)
                    self._prefs["flags"] = flags
            self._persist()
            return dict(self._prefs)

    # --- model key (secret) --------------------------------------------
    def set_model_credentials(self, provider: str, api_key: str,
                              base_url: str | None = None,
                              model: str | None = None) -> dict[str, Any]:
        """Persist the secret to .env, apply to os.environ, store non-secret
        prefs. Returns the masked status (NEVER the key)."""
        provider = (provider or "").strip().lower()
        if provider not in _VALID_PROVIDERS:
            raise ValueError(f"provider must be one of {sorted(_VALID_PROVIDERS)}")
        api_key = (api_key or "").strip()
        if not api_key:
            raise ValueError("api_key is required")

        key_var = _KEY_VAR[provider]
        env_updates: dict[str, str] = {key_var: api_key}

        resolved_base = (base_url or "").strip()
        if provider == "openai_compatible":
            if not resolved_base:
                raise ValueError("base_url is required for openai_compatible")
            env_updates[_BASE_URL_VAR] = resolved_base

        # 1) persist secret to the .env file (atomic, preserve other lines)
        _write_env_var(_env_file_path(), env_updates)
        # 2) apply in-process (so the next gateway respawn inherits it)
        for k, v in env_updates.items():
            os.environ[k] = v

        # 3) persist NON-secret prefs (never the key)
        patch: dict[str, Any] = {"provider": provider}
        if resolved_base:
            patch["base_url"] = resolved_base
        if model is not None:
            patch["model"] = (model or "").strip()
        self.update_settings(patch)

        return self.model_key_status()

    def model_key_status(self) -> dict[str, Any]:
        """Masked status only. No secret. `source` distinguishes a key set in
        this process (env) from one inherited at boot (env_boot) — both are just
        os.environ to a probe, so we report `env`."""
        with self._lock:
            self._ensure_loaded()
            provider = (self._prefs.get("provider") or "").strip().lower()

        # Determine which env var holds the key for the configured provider.
        # If no provider chosen yet, infer from whichever key is present.
        if provider in _VALID_PROVIDERS:
            key_var = _KEY_VAR[provider]
        elif os.environ.get("ANTHROPIC_API_KEY", "").strip():
            key_var, provider = "ANTHROPIC_API_KEY", "anthropic"
        else:
            key_var, provider = "OPENAI_API_KEY", (provider or "openai")

        secret = os.environ.get(key_var, "").strip()
        configured = bool(secret)
        base_url = os.environ.get(_BASE_URL_VAR, "").strip() or \
            (self.get_settings().get("base_url") or "")
        return {
            "configured": configured,
            "provider": provider if configured else (provider or ""),
            "base_url": base_url,
            "model": self.get_settings().get("model") or "",
            "last4": _last4(secret) if configured else "",
            "source": "env" if configured else "not_configured",
        }

    def clear_model_key(self) -> dict[str, Any]:
        """Blank the key var(s) in .env and os.environ. Keeps non-secret prefs
        (provider/base_url/model) so the UI still shows the chosen provider."""
        # Blank both possible key vars (covers a provider switch) + base url.
        env_updates = {
            "OPENAI_API_KEY": "",
            "ANTHROPIC_API_KEY": "",
        }
        _write_env_var(_env_file_path(), env_updates)
        for k in env_updates:
            os.environ.pop(k, None)
        return self.model_key_status()

    # --- real connection probe -----------------------------------------
    def test_credentials(self, provider: str | None = None,
                         api_key: str | None = None,
                         base_url: str | None = None) -> dict[str, Any]:
        """A real, cheap probe of the saved (or supplied) credentials.

        Honest: makes one GET to the provider's models endpoint and maps the
        result to {ok, reason, provider}. Reasons: ok | invalid_key |
        unreachable | needs_key | bad_provider. NEVER logs or returns the key.
        """
        prov = (provider or self.get_settings().get("provider") or "").strip().lower()
        if not prov:
            # No explicit provider and none saved: infer from present env keys.
            if os.environ.get("ANTHROPIC_API_KEY", "").strip():
                prov = "anthropic"
            else:
                prov = "openai"
        if prov not in _VALID_PROVIDERS:
            return {"ok": False, "reason": "bad_provider", "provider": prov}

        key = (api_key or "").strip() or os.environ.get(_KEY_VAR[prov], "").strip()
        if not key:
            return {"ok": False, "reason": "needs_key", "provider": prov}

        if prov == "anthropic":
            url = f"{_ANTHROPIC_BASE}/models"
            headers = {"x-api-key": key, "anthropic-version": _ANTHROPIC_VERSION}
        else:
            base = (base_url or "").strip() or \
                os.environ.get(_BASE_URL_VAR, "").strip() or _DEFAULT_OPENAI_BASE
            url = f"{base.rstrip('/')}/models"
            headers = {"Authorization": f"Bearer {key}"}

        return self._probe(url, headers, prov)

    @staticmethod
    def _probe(url: str, headers: dict[str, str], provider: str) -> dict[str, Any]:
        req = urllib.request.Request(url, headers=headers, method="GET")
        try:
            with urllib.request.urlopen(req, timeout=_PROBE_TIMEOUT_S) as resp:
                ok = 200 <= resp.status < 300
                return {"ok": ok, "reason": "ok" if ok else "invalid_key",
                        "provider": provider}
        except urllib.error.HTTPError as exc:
            # 401/403 → bad key; other statuses → treat as reachable-but-error.
            reason = "invalid_key" if exc.code in (401, 403) else "unreachable"
            return {"ok": False, "reason": reason, "provider": provider}
        except urllib.error.URLError:
            return {"ok": False, "reason": "unreachable", "provider": provider}
        except Exception:  # noqa: BLE001 — never leak the key in an error
            return {"ok": False, "reason": "unreachable", "provider": provider}


SETTINGS = UserSettings()
