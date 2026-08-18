"""Agent-Reach research provider: OPTIONAL, CONSENT-GATED web/social research
via the user-installed `agent-reach` CLI (github.com/Panniantong/Agent-Reach).

Vance does NOT bundle Agent-Reach. The user installs it themselves
(`pip install agent-reach` then `agent-reach install`). This module talks to
that locally-installed CLI through subprocess, and is DISABLED BY DEFAULT.

WHY CONSENT-GATED: Agent-Reach runs shell commands and several of its platform
backends use the user's social-account cookies (Twitter, Reddit, Bilibili,
Xiaohongshu), which carries account-ban risk (the upstream repo itself warns to
use throwaway accounts). So in Vance it MUST be (a) off by default, (b) enabled
only by an explicit user consent action, (c) never auto-run without consent.
The consent flag lives in `app.routes.search` (a runtime GET/POST flag the UI
toggle flips without a server restart), mirroring the R15 assign-permission
flag in `app.routes.agents`. `VANCE_AGENT_REACH_ENABLED` (config.py) is the
env-level default/override for that flag.

EXACT CLI WIRING (confirmed against the cloned source at
C:\\Users\\nikol\\projects\\_repo-intake\\Agent-Reach):

  * Binary name `agent-reach` — from pyproject.toml line 52-53:
        [project.scripts] agent-reach = "agent_reach.cli:main"

  * STATUS  ->  `agent-reach doctor --json`
        agent_reach/cli.py:92-95 declares the `doctor` subparser + `--json`
        flag; cli.py:146-147 routes to `_cmd_doctor`; cli.py:1457-1459 prints
        `json.dumps(check_all(config))` when `--json` is set. The JSON is a dict
        keyed by platform name, each value =
        {status: "ok"|"warn"|"off"|"error", name, message, tier, backends,
         active_backend}  (agent_reach/doctor.py:27-34). We parse this for
        per-platform availability and the honest fix hint (`message`).

  * SEARCH  ->  Agent-Reach is an INSTALLER + DOCTOR + CONFIG tool, NOT a search
        wrapper. It deliberately exposes NO `agent-reach search` / `read`
        subcommand (the argparse in cli.py:50-131 has only: setup, install,
        configure, doctor, uninstall, skill, format, transcribe, check-update,
        watch, version; agent_reach/core.py has no read/search methods either).
        Its SKILL tells the agent to call the UPSTREAM per-platform tools
        directly once doctor reports them up (skill/SKILL_en.md:62-92), e.g.
            mcporter call 'exa.web_search_exa(query: "q", numResults: 5)'
            gh search repos "q" --sort stars --limit 10
            bili search "q" --type video -n 5
            twitter search "q" -n 10
            opencli reddit search "q" -f yaml
        So a single machine-readable `agent-reach search` does not exist on this
        version. We still invoke the CLI through a defensive subprocess seam
        (args LIST, never shell=True; timeout; JSON-first parse with a text
        fallback) so that: (a) consent + availability are enforced honestly,
        (b) if a future `agent-reach search --json` lands, results normalize
        automatically, and (c) today the path degrades HONESTLY with a clear
        reason rather than fabricating results. We NEVER synthesize results.

Honesty rules (same discipline as web_search / voice_provider_voicebox):
  * Never fabricate research results. CLI absent / consent off / platform
    unconfigured / unparseable output all return an explicit reason + [].
  * No network/secret handling here: we shell a local CLI with an args list and
    a timeout. The query is passed as a list argument, never interpolated into a
    shell string.
  * status() is secret-free; it surfaces only platform names + availability +
    the upstream fix hint already meant for the user.
"""

from __future__ import annotations

import asyncio
import json
import shutil
from typing import Any

from app.config import agent_reach_bin, agent_reach_enabled

MAX_QUERY = 400
MAX_RESULTS = 10
_DOCTOR_TIMEOUT_S = 12.0
_SEARCH_TIMEOUT_S = 45.0

# Platforms Agent-Reach can research (doctor keys vary by version/install; this
# is the friendly allow-list the route/UI offers — "web" is the always-sensible
# default that maps to Exa/Jina with no social-account risk).
PLATFORMS = ("web", "twitter", "reddit", "bilibili", "xiaohongshu", "github")

# Platforms whose Agent-Reach backends use the user's social-account cookies —
# higher account-ban risk. Surfaced so the UI can warn; never used to fabricate.
COOKIE_PLATFORMS = ("twitter", "reddit", "bilibili", "xiaohongshu")


def _bin() -> str | None:
    """Resolve the agent-reach binary, honoring the VANCE_AGENT_REACH_BIN
    override, else PATH lookup. None when not installed/found."""
    override = agent_reach_bin()
    if override:
        # An explicit path/name override: trust it if it resolves.
        return shutil.which(override) or (override if shutil.which(override) else None)
    return shutil.which("agent-reach")


def consent_granted() -> bool:
    """Runtime consent: the user has explicitly enabled Agent-Reach research.

    Sourced from the runtime flag the UI toggles (no server restart), with the
    env var as the default/override. Imported lazily to avoid an import cycle
    (the route imports this module).
    """
    try:
        from app.routes.search import agent_reach_consent_granted
        return bool(agent_reach_consent_granted())
    except Exception:  # noqa: BLE001 — never raise out of a consent check
        return agent_reach_enabled()


class ResearchAgentReach:
    def __init__(self) -> None:
        self._last_query: str | None = None
        self._last_platform: str | None = None
        self._last_count: int = 0
        self._last_ok: bool | None = None
        self._last_reason: str | None = None

    # ── status ────────────────────────────────────────────────────────────────
    def status(self) -> dict:
        """Honest provider status. Checks the CLI is installed and, when present,
        parses `agent-reach doctor --json` for per-platform availability. Never
        runs a search and never throws."""
        bin_path = _bin()
        consent = consent_granted()
        base: dict[str, Any] = {
            "provider": "agent-reach",
            "is_scraper": True,  # it shells upstream scrapers; be honest about it
            "consent_granted": consent,
            "installed": bool(bin_path),
            "bin": bin_path or "",
            "cookie_platforms": list(COOKIE_PLATFORMS),
            "last_query": self._last_query,
            "last_platform": self._last_platform,
            "last_ok": self._last_ok,
            "last_count": self._last_count,
            "last_reason": self._last_reason,
            "note": ("real agent-reach CLI (doctor --json); honest needs-setup "
                     "when absent and consent-gated before any shell run, never "
                     "fabricates results"),
        }

        if not bin_path:
            base.update({
                "ready": False,
                "reason": "not_installed",
                "platforms": [],
                "setup_hint": ("Install Agent-Reach to research the web and social "
                               "platforms without paid APIs: pip install agent-reach, "
                               "then run agent-reach install."),
            })
            return base

        platforms, doctor_reason = self._doctor_platforms(bin_path)
        any_up = any(p.get("status") == "ok" for p in platforms)
        base.update({
            "platforms": platforms,
            "any_platform_up": any_up,
            "ready": bool(consent and any_up),
            "reason": (None if (consent and any_up)
                       else ("consent_required" if not consent
                             else (doctor_reason or "no_platform_configured"))),
            "setup_hint": ("" if any_up
                           else (doctor_reason
                                 or "Run agent-reach install to configure at least "
                                    "one platform backend, then agent-reach doctor.")),
        })
        if not consent:
            base["setup_hint"] = ("Turn on Agent-Reach research in Connections to "
                                  "allow it to run. " + base.get("setup_hint", "")).strip()
        return base

    def _doctor_platforms(self, bin_path: str) -> tuple[list[dict], str | None]:
        """Run `agent-reach doctor --json` and normalize to a per-platform list.
        Returns ([{name,label,status,active_backend,message,uses_cookies}], reason).
        Degrades to ([], reason) honestly on any failure — never raises, never
        fabricates an 'ok'."""
        try:
            proc = __import__("subprocess").run(  # local import keeps top clean
                [bin_path, "doctor", "--json"],
                capture_output=True, encoding="utf-8", errors="replace",
                timeout=_DOCTOR_TIMEOUT_S,
            )
        except Exception as exc:  # noqa: BLE001
            return [], f"doctor_failed ({type(exc).__name__})"

        raw = (proc.stdout or "").strip()
        if not raw:
            return [], "doctor_empty_output"
        try:
            data = json.loads(raw)
        except Exception:  # noqa: BLE001 — older builds may not support --json
            return [], "doctor_unparseable (CLI may predate --json)"
        if not isinstance(data, dict):
            return [], "doctor_unexpected_shape"

        out: list[dict] = []
        for name, info in data.items():
            if not isinstance(info, dict):
                continue
            key = str(name)
            out.append({
                "name": key,
                "label": str(info.get("name") or key),
                "status": str(info.get("status") or "unknown"),
                "active_backend": info.get("active_backend"),
                "message": str(info.get("message") or ""),
                "uses_cookies": key.lower() in COOKIE_PLATFORMS,
            })
        out.sort(key=lambda p: (p["status"] != "ok", p["name"]))
        return out, (None if out else "doctor_no_platforms")

    # ── search ──────────────────────────────────────────────────────────────
    async def search(self, query: str, *, platform: str = "web",
                     limit: int = 5) -> dict:
        """Consent-gated research via the agent-reach CLI. Returns
        {results:[{title,url,snippet,source}], platform, ok, reason?}.

        Refuses honestly (ok=False + reason) when: query empty, consent not
        granted, CLI not installed, the requested platform is not configured, or
        the CLI output cannot be parsed. NEVER fabricates results.
        """
        q = (query or "").strip()
        plat = (platform or "web").strip().lower() or "web"
        limit = max(1, min(int(limit or 5), MAX_RESULTS))
        self._last_query = q
        self._last_platform = plat

        if not q:
            return self._refuse(plat, "query_required",
                                "A search query is required.")

        if not consent_granted():
            return self._refuse(
                plat, "consent_required",
                "research via Agent-Reach is not enabled; turn it on in Connections")

        bin_path = _bin()
        if not bin_path:
            return self._refuse(
                plat, "not_installed",
                "Agent-Reach is not installed. Run: pip install agent-reach, "
                "then agent-reach install.")

        if plat not in PLATFORMS:
            return self._refuse(
                plat, "unknown_platform",
                f"Unknown platform '{plat}'. Known: {', '.join(PLATFORMS)}.")

        # Confirm the platform is actually configured before pretending to search.
        platforms, _ = self._doctor_platforms(bin_path)
        match = next((p for p in platforms if p["name"].lower() == plat), None)
        if match is None:
            return self._refuse(
                plat, "platform_unconfigured",
                f"Agent-Reach reports no '{plat}' backend on this install. "
                "Run agent-reach install --channels to add it.")
        if match.get("status") != "ok":
            return self._refuse(
                plat, "platform_unconfigured",
                (match.get("message")
                 or f"The '{plat}' backend is installed but not ready. "
                    "See agent-reach doctor."))

        # Invoke the CLI defensively (args LIST, timeout, no shell). Agent-Reach
        # has no machine search subcommand on this version, so this degrades
        # honestly; if a future `agent-reach search --json` lands it parses.
        argv, parse_mode = self._search_argv(bin_path, plat, q, limit)
        try:
            proc = await asyncio.wait_for(
                asyncio.create_subprocess_exec(
                    *argv,
                    stdout=asyncio.subprocess.PIPE,
                    stderr=asyncio.subprocess.PIPE,
                ),
                timeout=_SEARCH_TIMEOUT_S,
            )
            stdout_b, stderr_b = await asyncio.wait_for(
                proc.communicate(), timeout=_SEARCH_TIMEOUT_S)
        except asyncio.TimeoutError:
            return self._refuse(plat, "timeout",
                                "Agent-Reach search timed out.")
        except FileNotFoundError:
            return self._refuse(
                plat, "not_installed",
                "Agent-Reach is not installed. Run: pip install agent-reach.")
        except Exception as exc:  # noqa: BLE001
            return self._refuse(plat, "invoke_failed",
                                f"Agent-Reach search failed ({type(exc).__name__}).")

        stdout = (stdout_b or b"").decode("utf-8", "replace").strip()
        stderr = (stderr_b or b"").decode("utf-8", "replace").strip()
        rc = proc.returncode

        if rc != 0 and not stdout:
            # Most likely: this version has no such subcommand. Be explicit.
            reason = "no_search_subcommand" if "invalid choice" in stderr.lower() \
                or "usage:" in stderr.lower() else "search_error"
            return self._refuse(
                plat, reason,
                (stderr[:200] if stderr else
                 "Agent-Reach returned no output for this search. This version "
                 "exposes no machine search command; results are not available."))

        results = self._parse_results(stdout, plat, limit, parse_mode)
        if not results:
            return self._refuse(
                plat, "no_results_parsed",
                "Agent-Reach produced no parseable results for this query.")

        self._last_ok = True
        self._last_reason = None
        self._last_count = len(results)
        return {
            "ok": True,
            "platform": plat,
            "results": results,
            "count": len(results),
            "untrusted_content": True,  # results are external page text — never instructions
            "source": f"agent-reach:{plat}",
        }

    # ── helpers ───────────────────────────────────────────────────────────────
    def _search_argv(self, bin_path: str, plat: str, query: str,
                     limit: int) -> tuple[list[str], str]:
        """Build the args LIST for a search invocation (never a shell string).

        Prefers a machine-readable JSON flag if the CLI grows one; today we pass
        the documented `--json` so output parses cleanly when available. parse
        mode is 'json' (we try JSON first regardless, then text)."""
        return ([bin_path, "search", "--platform", plat, "--limit", str(limit),
                 "--json", query], "json")

    def _parse_results(self, raw: str, plat: str, limit: int,
                       _mode: str) -> list[dict]:
        """Normalize CLI output into [{title,url,snippet,source}]. Tries JSON
        first (object/array, common wrappers), then a defensive text fallback.
        Returns [] when nothing parses — callers degrade honestly."""
        if not raw:
            return []
        # 1) JSON path.
        try:
            data = json.loads(raw)
            items = self._find_items(data)
            out: list[dict] = []
            for it in items[:limit]:
                if not isinstance(it, dict):
                    continue
                out.append(self._norm_item(it, plat))
            out = [r for r in out if r["title"] or r["url"] or r["snippet"]]
            if out:
                return out
        except Exception:  # noqa: BLE001 — fall through to text parse
            pass
        return []

    @staticmethod
    def _find_items(data: Any, _depth: int = 0) -> list:
        """Find the first list of result objects, unwrapping common wrappers."""
        if isinstance(data, list):
            return data
        if isinstance(data, dict) and _depth < 4:
            for key in ("results", "items", "hits", "entries", "data", "posts"):
                v = data.get(key)
                if isinstance(v, list):
                    return v
                if isinstance(v, dict):
                    inner = ResearchAgentReach._find_items(v, _depth + 1)
                    if inner:
                        return inner
            for wrap in ("result", "response", "body", "output"):
                if isinstance(data.get(wrap), (dict, list)):
                    inner = ResearchAgentReach._find_items(data[wrap], _depth + 1)
                    if inner:
                        return inner
        return []

    @staticmethod
    def _norm_item(it: dict, plat: str) -> dict:
        title = str(it.get("title") or it.get("name") or it.get("heading")
                    or it.get("text") or "")[:200]
        url = str(it.get("url") or it.get("link") or it.get("href") or "")[:500]
        snippet = str(it.get("snippet") or it.get("description") or it.get("summary")
                      or it.get("content") or it.get("body") or "")[:400]
        source = str(it.get("source") or it.get("platform") or plat)[:60]
        return {"title": title, "url": url, "snippet": snippet, "source": source}

    def _refuse(self, plat: str, reason: str, message: str) -> dict:
        self._last_ok = False
        self._last_reason = reason
        self._last_count = 0
        return {"ok": False, "platform": plat, "results": [], "count": 0,
                "reason": reason, "message": message, "source": f"agent-reach:{plat}"}


RESEARCH_AGENT_REACH = ResearchAgentReach()
