"""Web search — thin Vance wrapper over the OpenClaw `web_search` tool.

This is NOT a scraper. It invokes the gateway's SSRF-guarded `web_search`
capability (OPENCLAW_CAPABILITY_MAP §3 → tools/web.py) via the internal
`/tools/invoke` owner channel, then normalizes the result into safe metadata
(title / url / snippet). When the gateway is disabled or the tool is
unavailable it returns an HONEST disabled/unavailable status — never fake
results.

Safety posture:
  * results are READ-ONLY links + snippets; Vance never auto-navigates them.
  * snippet/url text is UNTRUSTED page content (RESEARCH §1) — the response
    flags `untrusted_content=true` so callers never treat snippets as
    instructions.
  * each result is annotated `domain_allowlisted` against the browser
    allow-list so a follow-up *browse* action knows what's pre-approved
    (search itself is not filtered — you search the open web).
  * query length + result count are capped; secrets are redacted from output.
"""

from __future__ import annotations

import os
import re
import time
from typing import Any
from urllib.parse import urlparse

# OpenClaw wraps fetched/searched text in content-boundary markers
# (<<<EXTERNAL_UNTRUSTED_CONTENT ...>>> … <<<END_EXTERNAL_UNTRUSTED_CONTENT>>>) as an
# injection-defense. Strip them for display — we keep untrusted_content=True and
# never interpret the text as instructions, so the marker is redundant in the UI.
_BOUNDARY = re.compile(r"<<<\s*/?\s*(END_)?EXTERNAL_UNTRUSTED_CONTENT[^>\n]*?>>>"
                       r"|<<<\s*/?\s*(END_)?EXTERNAL_UNTRUSTED_CONTENT[^\n]*", re.I)

# OpenClaw prefixes each result with a "Source: Web Search\n---\n" header — strip
# it so the title/snippet is the actual content, not the boilerplate label.
_SOURCE_PREFIX = re.compile(r"^\s*Source:\s*[^\n]*\n\s*-{2,}\s*\n?", re.I)


def _strip_markers(s: str) -> str:
    s = _BOUNDARY.sub("", s)
    s = _SOURCE_PREFIX.sub("", s)
    return s.strip()


# DuckDuckGo ad/redirect results route through duckduckgo.com/y.js → bing aclick
# trackers and carry ad_domain/ad_provider params. Detect them so they can be
# tagged and dropped from the default result set (a search shouldn't surface ads).
_AD_MARKERS = ("/y.js", "ad_domain=", "ad_provider=", "/aclick", "duckduckgo.com/l/")


def _is_ad(url: str) -> bool:
    u = (url or "").lower()
    host = _host(url)
    if host.endswith("duckduckgo.com") and any(m in u for m in ("/y.js", "/l/")):
        return True
    return any(m in u for m in _AD_MARKERS)

from app.config import browser_allowed_domains, openclaw_disabled
from app.services.openclaw_http import OPENCLAW_HTTP
from app.services.secret_redactor import redact as redact_secrets

MAX_QUERY = 400
MAX_RESULTS = 10


def _redact(text: str) -> str:
    try:
        return redact_secrets(text)
    except Exception:  # noqa: BLE001 — redactor name/shape may differ; fail safe
        return text


def _host(url: str) -> str:
    try:
        return (urlparse(url).hostname or "").lower().lstrip("www.")
    except Exception:  # noqa: BLE001
        return ""


def _allowlisted(url: str, allow: tuple[str, ...]) -> bool:
    host = _host(url)
    if not host or not allow:
        return False
    return any(host == d or host.endswith("." + d) for d in (a.lower() for a in allow))


def _find_items(data: Any, _depth: int = 0) -> list:
    """Find the first list of result objects, unwrapping common single-object
    wrappers (`result`/`data`/`response`) — OpenClaw returns {ok, result: {...}}."""
    if isinstance(data, list):
        return data
    if isinstance(data, dict) and _depth < 4:
        for key in ("results", "items", "hits", "entries", "organic", "links",
                    "webPages", "data"):
            v = data.get(key)
            if isinstance(v, list):
                return v
            if isinstance(v, dict):
                inner = _find_items(v, _depth + 1)
                if inner:
                    return inner
        # Unwrap single-object wrappers and recurse. OpenClaw's web_search nests
        # the real list at result.details.results, so `details` must be unwrapped
        # too (and BEFORE we'd ever mistake the MCP `content` envelope for results).
        for wrap in ("result", "details", "response", "body", "output"):
            if isinstance(data.get(wrap), (dict, list)):
                inner = _find_items(data[wrap], _depth + 1)
                if inner:
                    return inner
    return []


def _normalize(data: Any, limit: int) -> list[dict]:
    """Map a variety of gateway shapes into [{title,url,snippet}]. Defensive."""
    items: list = _find_items(data)
    allow = browser_allowed_domains()
    out: list[dict] = []
    for it in items[:limit]:
        if not isinstance(it, dict):
            continue
        url = str(it.get("url") or it.get("link") or it.get("href") or "")
        title = _strip_markers(str(it.get("title") or it.get("name") or it.get("heading") or ""))
        snippet = _strip_markers(str(it.get("snippet") or it.get("description")
                                     or it.get("text") or it.get("body") or ""))
        out.append({
            "title": _redact(title)[:200],
            "url": _redact(url)[:500],
            "snippet": _redact(snippet)[:400],
            "domain_allowlisted": _allowlisted(url, allow),
            "is_ad": _is_ad(url),
        })
    return out


def _describe_shape(data: Any, _depth: int = 0) -> str:
    """A SAFE, value-free description of a response shape for diagnostics
    (keys + types + nested-one-level for dict wrappers; never any values)."""
    if isinstance(data, dict):
        parts = []
        for k, v in list(data.items())[:12]:
            if isinstance(v, list):
                inner = _describe_shape(v[0], _depth + 1) if (v and _depth < 2) else ""
                parts.append(f"{k}:list[{len(v)}]{('of ' + inner) if inner else ''}")
            elif isinstance(v, dict):
                parts.append(f"{k}:" + (_describe_shape(v, _depth + 1) if _depth < 2 else "dict"))
            else:
                parts.append(f"{k}:{type(v).__name__}")
        return "dict{" + ", ".join(parts) + "}"
    if isinstance(data, list):
        return f"list[{len(data)}]"
    return type(data).__name__


class WebSearch:
    def __init__(self) -> None:
        self._last_query: str | None = None
        self._last_count: int = 0
        self._last_ok: bool | None = None
        self._last_error: str | None = None
        self._last_latency_ms: float = 0.0
        self._last_raw_shape: str | None = None

    async def search(self, query: str, *, limit: int = 5) -> dict:
        q = (query or "").strip()
        if not q:
            return {"ok": False, "status": "error", "reason": "query required",
                    "results": [], "count": 0}
        if len(q) > MAX_QUERY:
            q = q[:MAX_QUERY]
        limit = max(1, min(int(limit or 5), MAX_RESULTS))

        if openclaw_disabled():
            self._last_ok = False
            self._last_error = "openclaw_disabled"
            return {"ok": False, "status": "disabled", "available": False,
                    "reason": "OpenClaw is disabled (VANCE_DISABLE_OPENCLAW); "
                              "web_search runs through the gateway tool only.",
                    "query": q, "results": [], "count": 0, "source": "openclaw:web_search"}

        t0 = time.time()
        try:
            res = await OPENCLAW_HTTP.tools_invoke("web_search", {"query": q, "limit": limit})
        except Exception as exc:  # noqa: BLE001
            self._last_ok = False
            self._last_error = type(exc).__name__
            return {"ok": False, "status": "unavailable", "available": False,
                    "reason": f"gateway invoke failed ({type(exc).__name__})",
                    "query": q, "results": [], "count": 0, "source": "openclaw:web_search"}

        self._last_latency_ms = round((time.time() - t0) * 1000, 1)
        self._last_query = q
        if not res.ok:
            self._last_ok = False
            self._last_error = _redact(res.error or f"http-{res.status_code}")
            return {"ok": False, "status": "unavailable", "available": False,
                    "reason": f"web_search tool error ({self._last_error})",
                    "query": q, "results": [], "count": 0, "source": "openclaw:web_search"}

        normalized = _normalize(res.data, limit)
        # Drop ad/redirect results from the default set — a search must not surface
        # ads. They're tagged is_ad and counted (ads_filtered) for transparency.
        results = [r for r in normalized if not r.get("is_ad")]
        ads_filtered = len(normalized) - len(results)
        self._last_ok = True
        self._last_error = None
        self._last_count = len(results)
        # Record the raw response SHAPE (keys/types only, never values) so a
        # 0-results outcome is diagnosable: distinguishes "gateway returned an
        # empty result set" from "Vance normalizer didn't match the shape".
        self._last_raw_shape = _describe_shape(res.data)
        out = {
            "ok": True, "status": "ok", "available": True, "query": q,
            "results": results, "count": len(results),
            "ads_filtered": ads_filtered,
            "untrusted_content": True,
            "source": "openclaw:web_search",
            "latency_ms": self._last_latency_ms,
        }
        if not results:
            out["note"] = ("the gateway web_search tool returned no results — "
                           "DuckDuckGo (the configured provider) often returns "
                           "empty for automated requests; see diagnostics "
                           "web_search.last_raw_shape")
        if os.environ.get("VANCE_WEB_SEARCH_DEBUG", "").strip().lower() in {"1", "true", "yes"}:
            out["raw_shape"] = self._last_raw_shape
        return out

    def status(self) -> dict:
        return {
            "enabled": not openclaw_disabled(),
            "provider": "openclaw:web_search",
            "is_scraper": False,
            "last_query": self._last_query,
            "last_ok": self._last_ok,
            "last_count": self._last_count,
            "last_error": self._last_error,
            "last_raw_shape": self._last_raw_shape,
            "empty_results_hint": (
                "provider returned ok but 0 results (DuckDuckGo is keyless and "
                "often empty for automated requests; set a different provider in "
                "~/.openclaw tools.web.search to improve recall)"
                if (self._last_ok and self._last_count == 0) else None),
            "note": ("real gateway web_search tool (SSRF-guarded); honest "
                     "disabled/unavailable when the gateway is off — never fakes results"),
        }


WEB_SEARCH = WebSearch()
