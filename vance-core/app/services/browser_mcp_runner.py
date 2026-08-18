"""Minimal browser-use MCP-child runner (stdlib only — no new dependency).

Spawns `uvx browser-use[cli] --mcp` as an isolated child and drives it over
newline-delimited JSON-RPC (the MCP stdio transport): initialize →
notifications/initialized → tools/call. Runs ONE minimal, no-LLM, no-form
smoke (`browser_navigate` + `browser_get_state`) and tears the child down
cleanly. Telemetry is forced off in the child env. No secrets logged.

This is intentionally small and browser-smoke-scoped (not a general MCP
client) so it is easy to reason about and test. All blocking I/O runs in a
worker thread under an overall wall-clock deadline; on timeout/error the child
process tree is killed (taskkill /T on Windows).

Safety note: this module performs NO gating itself — the caller
(BrowserUseMCPProvider) runs the full safety preflight first and only invokes
this after the allowlist/payment/approval checks pass.
"""

from __future__ import annotations

import json
import logging
import os
import shutil
import subprocess
import sys
import threading
import time
from typing import Any, Callable

log = logging.getLogger("vance-core.browser.mcp")

_PROTOCOL_VERSION = "2024-11-05"

# Deterministic session/tab-management actions → their browser-use MCP tool
# names. These manage Vance's own ephemeral automation browser (read or
# reversible state); they never navigate, log in, download, or pay.
_SESSION_TOOL_MAP = {
    "switch_tab": "browser_switch_tab",
    "close_tab": "browser_close_tab",
    "list_sessions": "browser_list_sessions",
    "close_session": "browser_close_session",
    "close_all": "browser_close_all",
}


def _kill_tree(proc: subprocess.Popen) -> None:
    if proc.poll() is not None:
        return
    try:
        if sys.platform == "win32":
            subprocess.run(["taskkill", "/PID", str(proc.pid), "/T", "/F"],
                           stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                           check=False)
        else:
            proc.kill()
    except Exception:  # noqa: BLE001
        pass


class _Conn:
    """Newline-delimited JSON-RPC over a child's stdio (blocking)."""

    def __init__(self, proc: subprocess.Popen) -> None:
        self.proc = proc
        self._id = 0

    def _next_id(self) -> int:
        self._id += 1
        return self._id

    def send(self, method: str, params: dict | None = None,
             *, notify: bool = False) -> int | None:
        msg: dict[str, Any] = {"jsonrpc": "2.0", "method": method}
        if params is not None:
            msg["params"] = params
        rid: int | None = None
        if not notify:
            rid = self._next_id()
            msg["id"] = rid
        line = json.dumps(msg) + "\n"
        assert self.proc.stdin is not None
        self.proc.stdin.write(line.encode("utf-8"))
        self.proc.stdin.flush()
        return rid

    def read_result(self, want_id: int) -> dict[str, Any]:
        """Read lines until the response with `want_id` arrives. Skips server
        notifications/logs (messages without that id). Raises on EOF."""
        assert self.proc.stdout is not None
        while True:
            raw = self.proc.stdout.readline()
            if not raw:
                raise RuntimeError("mcp child closed stdout (EOF)")
            try:
                msg = json.loads(raw.decode("utf-8", "replace").strip())
            except Exception:  # noqa: BLE001 — skip non-JSON log noise
                continue
            if msg.get("id") == want_id:
                if "error" in msg:
                    raise RuntimeError(f"mcp error: {str(msg['error'])[:200]}")
                return msg.get("result") or {}


def _exchange(url: str, *, allowed_domains: list[str], cmd: list[str],
              env: dict[str, str], holder: dict | None = None,
              cancelled: Callable[[], bool] | None = None,
              action: str = "navigate",
              action_args: dict | None = None) -> dict[str, Any]:
    """Blocking: spawn child, init, navigate, get_state, return structured
    result. Always tears the child down. Runs inside a worker thread.

    `holder` (when given) receives the child handle as `holder["proc"]`
    immediately after spawn so the outer wall-clock guard can kill the child
    tree mid-run on a timeout (the worker is daemonized and unreachable
    otherwise)."""
    actions: list[dict] = []
    started = time.monotonic()
    proc = subprocess.Popen(  # noqa: S603 — trusted local launcher, gated upstream
        cmd, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
        stderr=subprocess.DEVNULL, env=env,
        shell=(sys.platform == "win32"),
    )
    if holder is not None:
        holder["proc"] = proc
    try:
        conn = _Conn(proc)
        rid = conn.send("initialize", {
            "protocolVersion": _PROTOCOL_VERSION,
            "capabilities": {},
            "clientInfo": {"name": "vance-core", "version": "0.2.0"},
        })
        conn.read_result(rid)  # type: ignore[arg-type]
        conn.send("notifications/initialized", {}, notify=True)
        actions.append({"step": "mcp_initialized"})

        if cancelled is not None and cancelled():
            actions.append({"step": "cancelled", "before": "navigate"})
            return {"status": "cancelled", "executed": False,
                    "reason": "user_cancelled", "actions": actions}

        # Session/tab management acts on the existing browser, not a navigation
        # target — skip the initial navigate + get_state when there's no URL.
        session_mgmt = action in _SESSION_TOOL_MAP and not (url or "").strip()
        preview = ""
        if not session_mgmt:
            rid = conn.send("tools/call", {
                "name": "browser_navigate",
                "arguments": {"url": url},
            })
            nav = conn.read_result(rid)  # type: ignore[arg-type]
            actions.append({"step": "navigate", "target": url,
                            "ok": not nav.get("isError", False)})

            rid = conn.send("tools/call", {
                "name": "browser_get_state",
                "arguments": {"include_screenshot": False},
            })
            state = conn.read_result(rid)  # type: ignore[arg-type]
            # Extract a short, safe text preview (no screenshots, no secrets).
            for block in (state.get("content") or []):
                if isinstance(block, dict) and isinstance(block.get("text"), str):
                    preview = block["text"][:400]
                    break
            actions.append({"step": "get_state", "preview_chars": len(preview)})

        # Optional gated interaction after navigate (screenshot is read-only;
        # click/type only reach here post-approval via the proceed path).
        result_extra: dict[str, Any] = {}
        args = action_args or {}
        if action == "screenshot":
            rid = conn.send("tools/call", {
                "name": "browser_get_state",
                "arguments": {"include_screenshot": True},
            })
            shot = conn.read_result(rid)  # type: ignore[arg-type]
            # Record ONLY that a screenshot was captured + its size — never the
            # image bytes (avoid leaking page contents through the API).
            nbytes = 0
            for block in (shot.get("content") or []):
                if isinstance(block, dict) and isinstance(block.get("data"), str):
                    nbytes = len(block["data"])
                    break
            actions.append({"step": "screenshot", "captured": nbytes > 0,
                            "bytes": nbytes})
            result_extra["screenshot_captured"] = nbytes > 0
        elif action == "click":
            rid = conn.send("tools/call", {
                "name": "browser_click",
                "arguments": {k: v for k, v in args.items()
                              if k in {"index", "selector"}},
            })
            clicked = conn.read_result(rid)  # type: ignore[arg-type]
            actions.append({"step": "click", "ok": not clicked.get("isError", False)})
        elif action == "type":
            # Never log the typed text value (it may be sensitive, e.g. an email).
            rid = conn.send("tools/call", {
                "name": "browser_type",
                "arguments": {k: v for k, v in args.items()
                              if k in {"index", "selector", "text"}},
            })
            typed = conn.read_result(rid)  # type: ignore[arg-type]
            actions.append({"step": "type", "ok": not typed.get("isError", False),
                            "field": args.get("selector") or args.get("index")})
        elif action == "scroll":
            # Read-only viewport scroll (up/down). No page mutation.
            rid = conn.send("tools/call", {
                "name": "browser_scroll",
                "arguments": {"direction": str(args.get("direction", "down"))},
            })
            sc = conn.read_result(rid)  # type: ignore[arg-type]
            actions.append({"step": "scroll", "ok": not sc.get("isError", False),
                            "direction": str(args.get("direction", "down"))})
        elif action == "extract_content":
            # Read-only content extraction. Record a SHORT preview only (bounded;
            # untrusted page content — caller marks it untrusted).
            rid = conn.send("tools/call", {
                "name": "browser_extract_content",
                "arguments": {"query": str(args.get("query", "")),
                              "extract_links": bool(args.get("extract_links", False))},
            })
            ex = conn.read_result(rid)  # type: ignore[arg-type]
            text = ""
            for block in (ex.get("content") or []):
                if isinstance(block, dict) and isinstance(block.get("text"), str):
                    text = block["text"]
                    break
            actions.append({"step": "extract_content", "ok": not ex.get("isError", False),
                            "chars": len(text)})
            result_extra["extracted_preview"] = text[:600]
            result_extra["untrusted_content"] = True
        elif action == "get_html":
            # Read-only HTML fetch — record LENGTH only (never the raw HTML, which
            # could be large / carry injected instructions).
            rid = conn.send("tools/call", {
                "name": "browser_get_html",
                "arguments": {k: v for k, v in args.items() if k in {"selector"}},
            })
            ht = conn.read_result(rid)  # type: ignore[arg-type]
            nchars = sum(len(b.get("text", "")) for b in (ht.get("content") or [])
                         if isinstance(b, dict))
            actions.append({"step": "get_html", "ok": not ht.get("isError", False),
                            "html_chars": nchars})
            result_extra["html_chars"] = nchars
        elif action == "go_back":
            rid = conn.send("tools/call", {"name": "browser_go_back", "arguments": {}})
            gb = conn.read_result(rid)  # type: ignore[arg-type]
            actions.append({"step": "go_back", "ok": not gb.get("isError", False)})
        elif action == "list_tabs":
            rid = conn.send("tools/call", {"name": "browser_list_tabs", "arguments": {}})
            lt = conn.read_result(rid)  # type: ignore[arg-type]
            ntabs = len(lt.get("content") or [])
            actions.append({"step": "list_tabs", "ok": not lt.get("isError", False),
                            "tabs": ntabs})
            result_extra["tab_count"] = ntabs
        elif action in _SESSION_TOOL_MAP:
            # Deterministic session/tab management. switch_tab/close_tab take a
            # tab index/id; close_session/close_all/list_sessions take no args.
            tool = _SESSION_TOOL_MAP[action]
            call_args: dict[str, Any] = {}
            if action in ("switch_tab", "close_tab"):
                # accept tab index or id; default to the active/first tab.
                if "tab_index" in args:
                    call_args["tab_index"] = args["tab_index"]
                elif "tab_id" in args:
                    call_args["tab_id"] = args["tab_id"]
            rid = conn.send("tools/call", {"name": tool, "arguments": call_args})
            sm = conn.read_result(rid)  # type: ignore[arg-type]
            actions.append({"step": action, "tool": tool,
                            "ok": not sm.get("isError", False)})
            result_extra["session_action"] = action
        return {"status": "executed", "executed": True, "actions": actions,
                "duration_s": round(time.monotonic() - started, 1),
                "page_state_preview": preview, **result_extra}
    finally:
        try:
            if proc.stdin:
                proc.stdin.close()
        except Exception:  # noqa: BLE001
            pass
        _kill_tree(proc)


def run_smoke(url: str, *, allowed_domains: list[str],
              timeout_s: float, telemetry_disabled: bool = True,
              action: str = "navigate", action_args: dict | None = None,
              holder: dict[str, Any] | None = None,
              cancelled: Callable[[], bool] | None = None) -> dict[str, Any]:
    """Run the minimal navigate+get_state smoke against `url`. Returns a
    structured result; on timeout/error returns an honest error result (never
    fakes success). Blocking — call via asyncio.to_thread from async code.

    `holder` (when given) receives the child handle so an external canceller can
    kill the tree mid-run. `cancelled()` is polled cooperatively — when it goes
    true the child tree is killed and a HONEST `cancelled` result is returned."""
    # Already cancelled before we even look for the runtime → stop honestly.
    if cancelled is not None and cancelled():
        return {"status": "cancelled", "executed": False,
                "reason": "user_cancelled", "child_killed": False, "actions": []}
    uvx = shutil.which("uvx")
    if not uvx:
        return {"status": "unavailable", "executed": False,
                "reason": "uvx_not_found", "actions": []}
    cmd = [uvx, "--from", "browser-use[cli]", "browser-use", "--mcp"]
    env = {**os.environ}
    # The MCP child is uv's OWN managed Python — Vance Core runs under a different
    # Python. Inheriting our interpreter's PYTHONPATH/PYTHONHOME makes the child
    # load a foreign stdlib and die with "AssertionError: SRE module mismatch"
    # (→ the MCP server closes stdout immediately, "EOF"). Strip them so uvx's
    # Python is clean.
    for _k in ("PYTHONPATH", "PYTHONHOME", "PYTHONSTARTUP", "PYTHONEXECUTABLE"):
        env.pop(_k, None)
    # Windows: browser-use emits Unicode (e.g. ✓) but the child's default stdout
    # is cp1252 → it crashes with UnicodeEncodeError. Force UTF-8 child IO.
    env["PYTHONIOENCODING"] = "utf-8"
    env["PYTHONUTF8"] = "1"
    if telemetry_disabled:
        env["ANONYMIZED_TELEMETRY"] = "false"
        env["BROWSER_USE_TELEMETRY"] = "false"

    result: dict[str, Any] = {}
    error: list[BaseException] = []
    if holder is None:
        holder = {}

    def _worker() -> None:
        try:
            result.update(_exchange(url, allowed_domains=allowed_domains,
                                    cmd=cmd, env=env, holder=holder,
                                    cancelled=cancelled, action=action,
                                    action_args=action_args or {}))
        except BaseException as exc:  # noqa: BLE001
            error.append(exc)

    t = threading.Thread(target=_worker, name="browser-mcp-smoke", daemon=True)
    t.start()
    # Poll so a cooperative cancel kills the in-flight child promptly, while
    # still honouring the wall-clock timeout.
    deadline = time.monotonic() + timeout_s
    while t.is_alive():
        t.join(timeout=0.25)
        if cancelled is not None and cancelled():
            proc = holder.get("proc")
            killed = False
            if proc is not None:
                _kill_tree(proc)
                killed = True
            t.join(timeout=2.0)
            return {"status": "cancelled", "executed": False,
                    "reason": "user_cancelled", "child_killed": killed,
                    "actions": result.get("actions", [])}
        if time.monotonic() >= deadline:
            break
    if t.is_alive():
        # Timed out (likely heavy first-run install). Explicitly kill the
        # spawned child tree mid-run — the worker shares its handle via
        # `holder`, so we don't have to wait for OS reaping at process exit.
        proc = holder.get("proc")
        killed = False
        if proc is not None:
            _kill_tree(proc)
            killed = True
        t.join(timeout=2.0)  # let the worker unwind on the broken pipe
        return {"status": "timeout", "executed": False,
                "reason": "browser_smoke_timeout",
                "detail": (f"no result within {timeout_s}s "
                           f"(child killed: {killed})"),
                "child_killed": killed,
                "actions": []}
    if error:
        return {"status": "error", "executed": False,
                "reason": "browser_smoke_error",
                "detail": f"{type(error[0]).__name__}: {str(error[0])[:160]}",
                "actions": []}
    return result or {"status": "error", "executed": False,
                      "reason": "no_result", "actions": []}
