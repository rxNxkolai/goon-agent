"""Environment + runtime config for Vance Core.

Secrets are loaded from the environment (and an optional .env file) at
process start. Values are NEVER logged or returned to clients — only
presence booleans are exposed via diagnostics.

.env resolution order (first existing wins):
  1. $VANCE_ENV_FILE
  2. vance-core/.env.local
"""

from __future__ import annotations

import os
from pathlib import Path

_REPO = Path(__file__).resolve().parent.parent          # vance-core/


def _candidate_env_files() -> list[Path]:
    out: list[Path] = []
    override = os.environ.get("VANCE_ENV_FILE")
    if override:
        out.append(Path(override))
    out.append(_REPO / ".env.local")
    return out


def load_env() -> str | None:
    """Load ALL available .env candidates into os.environ (no overwrite).

    Loads every file in _candidate_env_files() that exists, in order, with
    override=False so earlier files win. Returns the first path loaded (for
    logging) or None. Never prints contents.

    Rationale: .env.local may hold dev-mode flags and API keys; it is
    loaded so Vance Core sees all env vars that the supervisor passes to
    the OpenClaw gateway process.
    """
    first: str | None = None
    for path in _candidate_env_files():
        try:
            if not path.is_file():
                continue
        except OSError:
            continue
        try:
            try:
                from dotenv import load_dotenv  # type: ignore

                load_dotenv(path, override=False)
            except Exception:
                _manual_load(path)
            if first is None:
                first = str(path)
        except Exception:
            continue
    return first


def _manual_load(path: Path) -> None:
    for raw in path.read_text(encoding="utf-8", errors="ignore").splitlines():
        line = raw.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, _, val = line.partition("=")
        key = key.strip()
        val = val.strip().strip('"').strip("'")
        if key and key not in os.environ:
            os.environ[key] = val


def _b(name: str) -> bool:
    return bool(os.environ.get(name, "").strip())


def desktop_operator_beta_enabled() -> bool:
    """Desktop OS-level computer-use operator (Agent-S). OFF by default: this is
    a clearly-labelled BETA, gated server-side so it can be killed remotely."""
    return os.environ.get("VANCE_DESKTOP_OPERATOR_BETA", "").strip().lower() in {
        "1",
        "true",
        "yes",
        "on",
    }


def desktop_max_actions() -> int:
    """Hard per-task cap on operator actions (safety ceiling)."""
    try:
        return max(1, int(os.environ.get("VANCE_DESKTOP_MAX_ACTIONS", "10")))
    except ValueError:
        return 10


def desktop_execution_visibility() -> str:
    """How the operator shows its work on Windows: 'annotated' (draw an overlay
    of the next action target) or 'silent'. True headless needs a VM, so this is
    the practical mapping of the headless-vs-visible setting."""
    v = os.environ.get("VANCE_DESKTOP_EXECUTION_VISIBILITY", "annotated").strip().lower()
    return v if v in {"annotated", "silent"} else "annotated"


def is_dev_mode() -> bool:
    """Dev mode enables the `dev-token` skip-login principal."""
    return os.environ.get("VANCE_DEV_MODE", os.environ.get("VITE_DEV_MODE", "")).strip().lower() in {
        "1",
        "true",
        "yes",
        "on",
    }


def bridge_enabled() -> bool:
    """OpenClaw bridge. Vance Core supervises OpenClaw and defaults the
    bridge ON."""
    val = os.environ.get("GHOST_OPENCLAW_BRIDGE", "1").strip().lower()
    return val in {"1", "true", "yes", "on"}


def openclaw_disabled() -> bool:
    """Hard kill-switch for the OpenClaw runtime (tests / isolated boot).

    When `VANCE_DISABLE_OPENCLAW` is truthy the supervisor + WS do not
    start and the HTTP client fails fast instead of doing slow connect
    retries. This is an explicit, documented switch — never the default.
    """
    return os.environ.get("VANCE_DISABLE_OPENCLAW", "").strip().lower() in {
        "1",
        "true",
        "yes",
        "on",
    }


def dev_native_tools_enabled() -> bool:
    """Native desktop fallback (guarded Notepad) is a DEV-ONLY diagnostic,
    NOT product routing. It is used only when `VANCE_DEV_NATIVE_TOOLS` is
    explicitly truthy. Product tasks route to the OpenClaw session/agent
    loop; if that is unavailable they degrade honestly (never silently
    fall back to native)."""
    return os.environ.get("VANCE_DEV_NATIVE_TOOLS", "").strip().lower() in {
        "1",
        "true",
        "yes",
        "on",
    }


def openclaw_warmup_enabled() -> bool:
    """OpenClaw cold-start warm-up. DISABLED by default. When truthy, Vance
    issues ONE minimal embedded turn after gateway-ready so the ~130s
    pre-prompt bootstrap is paid once at boot instead of on the first user
    /chat. Spends a tiny model call — only when explicitly enabled."""
    return os.environ.get("VANCE_OPENCLAW_WARMUP_ENABLED", "").strip().lower() in {
        "1",
        "true",
        "yes",
        "on",
    }


def openclaw_warmup_prompt() -> str:
    """Fixed, minimal, non-risky warm-up prompt. Overridable but defaults
    safe (no payment/purchase/send/delete verbs)."""
    return (os.environ.get("VANCE_OPENCLAW_WARMUP_PROMPT", "Reply with OK.").strip()
            or "Reply with OK.")


def _truthy(name: str, default: str = "") -> bool:
    return os.environ.get(name, default).strip().lower() in {"1", "true", "yes", "on"}


VANCE_MODES = ("simple", "dev", "your_own")


def vance_mode_raw() -> str:
    """The VANCE_MODE env value, normalized (hyphens → underscores), unvalidated."""
    return (os.environ.get("VANCE_MODE", "simple").strip().lower()
            .replace("-", "_") or "simple")


def vance_mode() -> str:
    """Active VanceMode (simple|dev|your_own). Invalid values fall back SAFELY to
    'simple' (the most restricted surface) — never raises, never a provider call."""
    m = vance_mode_raw()
    return m if m in VANCE_MODES else "simple"


def vance_mode_valid() -> bool:
    """Whether the configured VANCE_MODE is a recognized mode (vs fell back)."""
    return vance_mode_raw() in VANCE_MODES


def provider_ollama_enabled() -> bool:
    """Whether the local Ollama provider ADAPTER is active. Default OFF. When
    off, the adapter makes NO network call and Ollama stays a non-routed
    candidate (resolution unchanged → OpenClaw)."""
    return _truthy("VANCE_PROVIDER_OLLAMA_ENABLED")


# ── Voice provider (local default vs optional Voicebox) ───────────────────────
VOICE_PROVIDERS = ("local", "voicebox")


def voice_provider() -> str:
    """Active voice (STT/TTS) provider: 'local' (DEFAULT, existing faster-whisper
    + kokoro-onnx) or 'voicebox' (optional, user-installed local voice studio).
    Invalid/unset values fall back SAFELY to 'local' so existing voice behavior
    never regresses and no network call is ever made by default."""
    v = os.environ.get("VANCE_VOICE_PROVIDER", "local").strip().lower()
    return v if v in VOICE_PROVIDERS else "local"


def voicebox_url() -> str:
    """Base URL for a locally-running Voicebox (voicebox.sh). Defaults to the
    documented local host/port (matches Voicebox's REST API + MCP server at
    127.0.0.1:17493). This is a LOCAL address, never a secret. Always
    normalized without a trailing slash."""
    raw = os.environ.get("VANCE_VOICEBOX_URL", "http://127.0.0.1:17493").strip()
    return (raw or "http://127.0.0.1:17493").rstrip("/")


# ── Agent-Reach research (optional, user-installed, CONSENT-GATED) ────────────

def agent_reach_enabled() -> bool:
    """Env-level DEFAULT/override for the consent-gated Agent-Reach research
    tool. Default OFF. This is only the default for the runtime consent flag the
    UI toggles (app.routes.search) — Agent-Reach shells the user's installed CLI
    and some platforms use social-account cookies, so it never runs until the
    user explicitly consents. Honest needs-setup when the CLI is absent."""
    return _truthy("VANCE_AGENT_REACH_ENABLED")


def agent_reach_bin() -> str:
    """Optional explicit path/name for the `agent-reach` executable
    (VANCE_AGENT_REACH_BIN). Empty (default) means resolve `agent-reach` on
    PATH. This is a local binary reference, never a secret."""
    return os.environ.get("VANCE_AGENT_REACH_BIN", "").strip()


# ── Privacy-aware local routing (default OFF — byte-identical when off) ───────
PRIVACY_LEVELS = ("normal", "private", "highly_sensitive")


def privacy_routing_enabled() -> bool:
    """Whether privacy-aware local model routing is active. Default OFF. When
    off, classification/gating is skipped entirely and provider resolution is
    byte-identical to today (normal/public tasks → OpenClaw)."""
    return _truthy("VANCE_PRIVACY_ROUTING_ENABLED")


def privacy_default_level() -> str:
    """Baseline privacy level applied when no signal escalates further.
    `VANCE_PRIVACY_DEFAULT_LEVEL` ∈ normal|private|highly_sensitive. Invalid or
    unset values fall back to the most-cautious sensible default for the active
    mode (simple → 'private', dev/your_own → 'normal')."""
    raw = os.environ.get("VANCE_PRIVACY_DEFAULT_LEVEL", "").strip().lower()
    if raw in PRIVACY_LEVELS:
        return raw
    return "private" if vance_mode() == "simple" else "normal"


def privacy_cloud_fallback_policy() -> str:
    """Cloud-fallback handling for private/highly_sensitive work with no capable
    local model. 'block' (DEFAULT) refuses honestly; 'approve' routes through an
    EXPLICIT human approval (never auto-approved). Any other value → 'block'.
    NOTE: this never softens the secrets/forbid_cloud hard-block."""
    v = os.environ.get("VANCE_PRIVACY_CLOUD_FALLBACK", "block").strip().lower()
    return "approve" if v == "approve" else "block"


def privacy_secrets_never_cloud() -> bool:
    """Secrets/credentials must NEVER leave the device. Default ON. In simple
    mode it is FORCED ON (env cannot disable it); in dev/your_own a power user
    may disable it via VANCE_PRIVACY_SECRETS_NEVER_CLOUD=0 (explicit + advanced).
    """
    if vance_mode() == "simple":
        return True
    return os.environ.get("VANCE_PRIVACY_SECRETS_NEVER_CLOUD", "1").strip().lower() \
        not in {"0", "false", "no", "off"}


def orchestrator_enabled() -> bool:
    """Whether the Vance-native serial orchestrator v1 is active. Default OFF.
    When off, the orchestrator refuses to run (honest disabled), executing
    nothing — so it can never change behavior until explicitly enabled."""
    return _truthy("VANCE_ORCHESTRATOR_ENABLED")


def browser_provider_name() -> str:
    """Active browser provider. 'disabled' by default — browser automation is
    OFF until explicitly selected (e.g. 'browser-use-mcp')."""
    return (os.environ.get("VANCE_BROWSER_PROVIDER", "disabled").strip().lower()
            or "disabled")


def browser_allowed_domains() -> tuple[str, ...]:
    """Comma-separated allowlist. EMPTY by default → navigation refused even
    when a provider is enabled (deny-by-default)."""
    raw = os.environ.get("VANCE_BROWSER_ALLOWED_DOMAINS", "").strip()
    return tuple(d.strip().lower() for d in raw.split(",") if d.strip())


def browser_max_session_seconds() -> int:
    raw = os.environ.get("VANCE_BROWSER_MAX_SESSION_SECONDS", "120").strip()
    try:
        v = int(float(raw))
        return v if v > 0 else 120
    except ValueError:
        return 120


def browser_telemetry_disabled() -> bool:
    # Telemetry off by default; only an explicit falsey value re-enables it.
    return os.environ.get("VANCE_BROWSER_TELEMETRY_DISABLED", "1").strip().lower() \
        not in {"0", "false", "no", "off"}


def browser_approval_actions() -> set[str]:
    """Action classes that REQUIRE approval. All on by default; an env flag
    set to falsey removes that class from the gate (advanced/explicit)."""
    gates = {
        "form_submit": "VANCE_BROWSER_REQUIRE_APPROVAL_FOR_FORMS",
        "login": "VANCE_BROWSER_REQUIRE_APPROVAL_FOR_LOGIN",
        "download": "VANCE_BROWSER_REQUIRE_APPROVAL_FOR_DOWNLOADS",
        "file_upload": "VANCE_BROWSER_REQUIRE_APPROVAL_FOR_UPLOADS",
        "purchase": "VANCE_BROWSER_REQUIRE_APPROVAL_FOR_PURCHASES",
        "checkout": "VANCE_BROWSER_REQUIRE_APPROVAL_FOR_PURCHASES",
        # Page interactions: gated by default (a click/type can submit a form,
        # follow a link, or enter data). Screenshot is read-only → never gated.
        "click": "VANCE_BROWSER_REQUIRE_APPROVAL_FOR_CLICK",
        "type": "VANCE_BROWSER_REQUIRE_APPROVAL_FOR_TYPE",
    }
    # Mode policy: Simple mode FORCES the full approval set (safest — env
    # reductions are ignored). Dev / Your Own honor the per-class env toggles so
    # a power user can auto-run more. Payment/checkout/credential is ALWAYS
    # hard-gated separately in the provider preflight (a reduced approval set can
    # never bypass it).
    mode = vance_mode()
    if mode == "simple":
        return set(gates.keys())
    out: set[str] = set()
    for action, env in gates.items():
        # default-on: present-and-falsey removes it; otherwise required.
        if os.environ.get(env, "1").strip().lower() not in {"0", "false", "no", "off"}:
            out.add(action)
    return out


def browser_power_user_unsafe_allowed() -> bool:
    """Your Own mode ONLY: an explicit power-user flag to auto-run interaction
    actions. NEVER affects the payment/checkout/credential hard-block. Off by
    default; ignored outside 'your_own' mode."""
    return vance_mode() == "your_own" and _truthy("VANCE_BROWSER_POWER_USER_UNSAFE")


def browser_approval_policy() -> dict:
    """Diagnostics view of the mode-based browser approval policy. Read-only
    actions auto-run; payment/credential always hard-gated."""
    mode = vance_mode()
    return {
        "mode": mode,
        "approval_required": sorted(browser_approval_actions()),
        "read_only_auto": ["navigate", "screenshot", "scroll", "extract_content",
                           "get_html", "go_back", "list_tabs"],
        "session_mgmt_auto": ["switch_tab", "close_tab", "list_sessions",
                              "close_session", "close_all"],
        "payment_hard_blocked": True,  # always, independent of the approval set
        "power_user_unsafe_allowed": browser_power_user_unsafe_allowed(),
        "note": ("simple = safest (full approval set forced); dev/your_own honor "
                 "per-class toggles; payment never auto-runs"),
    }


def browser_execution_confirmed() -> bool:
    """Second explicit confirmation required before Vance will spawn the real
    browser MCP child (heavy first-run install + live automation). Off by
    default — without it, run_task honestly reports execution_not_wired."""
    return _truthy("VANCE_BROWSER_EXECUTION_CONFIRMED")


def browser_payment_policy() -> str:
    """Payment/checkout handling policy.

    'block' (DEFAULT) — payment/checkout targets are hard-blocked, always.
    'approve'          — payment/checkout is routed through EXPLICIT human
                         approval (never auto-approved, never auto-spawned).
    Any other/unset value falls back to 'block'. This is the only switch that
    can soften the payment hard-block, and it can never reach auto-execution."""
    v = os.environ.get("VANCE_BROWSER_PAYMENT_POLICY", "block").strip().lower()
    return "approve" if v == "approve" else "block"


def openclaw_warmup_timeout_s() -> float:
    raw = os.environ.get("VANCE_OPENCLAW_WARMUP_TIMEOUT_S", "300").strip()
    try:
        v = float(raw)
        return v if v > 0 else 300.0
    except ValueError:
        return 300.0


# ── Voice Gateway / OpenAI-compatible API server (default OFF) ────────────────
# The API server exposes an OpenAI-compatible /v1 surface so an external Custom
# LLM consumer (e.g. ElevenLabs) can reach Vance. It is DISABLED by default —
# when off the /v1 endpoints return 404 (endpoint not available) and there is
# zero behavior change. The key is NEVER logged or surfaced in diagnostics; only
# its presence (a boolean) is ever exposed.

def api_server_enabled() -> bool:
    """Whether the OpenAI-compatible /v1 API server surface is mounted/active.
    Default OFF — when off, /v1/chat/completions returns 404 (no behavior
    change, no public exposure)."""
    return _truthy("VANCE_API_SERVER_ENABLED")


def api_server_key() -> str | None:
    """The bearer key ElevenLabs (or any /v1 caller) must present. NEVER logged,
    NEVER returned to clients — only its presence is exposed via diagnostics.
    Returns None when unset."""
    val = os.environ.get("VANCE_API_SERVER_KEY", "").strip()
    return val or None


def api_server_key_configured() -> bool:
    """Presence boolean only — whether VANCE_API_SERVER_KEY is set. Never the
    value."""
    return api_server_key() is not None


def voice_gateway_enabled() -> bool:
    """Whether the voice gateway bridge (voice-safe policy + OpenAI bridge) is
    active. Default OFF. Mirrors the API server flag by default — if the API
    server is enabled the voice gateway is enabled too — but can be independently
    forced via VANCE_VOICE_GATEWAY_ENABLED."""
    raw = os.environ.get("VANCE_VOICE_GATEWAY_ENABLED", "").strip().lower()
    if raw in {"1", "true", "yes", "on"}:
        return True
    if raw in {"0", "false", "no", "off"}:
        return False
    # Unset → mirror the API server flag.
    return api_server_enabled()


def api_server_external_url() -> str | None:
    """The public HTTPS URL (e.g. an ngrok tunnel) ElevenLabs should call. This
    is NOT a secret — it is shown in readiness/diagnostics to help wire up the
    Custom LLM. Returns None when unset."""
    val = os.environ.get("VANCE_API_SERVER_EXTERNAL_URL", "").strip()
    return val or None


def cors_origins() -> list[str]:
    raw = os.environ.get("CORS_ORIGINS", "").strip()
    if raw:
        return [o.strip() for o in raw.split(",") if o.strip()]
    return [
        "http://localhost:5173",
        "http://127.0.0.1:5173",
        "http://localhost:5174",
        "http://127.0.0.1:5174",
        "null",
    ]


def env_presence() -> dict[str, bool]:
    """Presence booleans only — never values."""
    return {
        "openai": _b("OPENAI_API_KEY"),
        "anthropic": _b("ANTHROPIC_API_KEY"),
        "supabase": _b("SUPABASE_URL") and _b("SUPABASE_ANON_KEY"),
        "jwt_secret": _b("JWT_SECRET"),
        "google": _b("GOOGLE_CLIENT_ID") and _b("GOOGLE_CLIENT_SECRET"),
        "openclaw_token": _b("OPENCLAW_GATEWAY_TOKEN") or _b("GHOST_OPENCLAW_TOKEN"),
    }


# Loaded once at import.
ENV_FILE_USED = load_env()
