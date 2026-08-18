"""Workforce executor, the part that makes a planned team actually RUN.

Honesty is the whole point of this module:

  * A role is marked "done" ONLY after a real model call returned text. If no
    model is reachable (no BYOK key AND local Ollama unreachable), nothing runs:
    the team's roles stay "needs_model" and `run()` returns ran=False with
    reason="no_model_available". No fake success, ever.
  * The deliverable is whatever the model genuinely produced. On the local 7B it
    will be rough; that is fine and honest. The model that produced it is always
    labelled (run result `.model`, output payload `.model`).
  * File writes are confined to app/storage/workforce_out/{team_id}/. The writer
    output is the only file written, and the resolved path is verified to live
    under that workspace dir before any byte is written. Nothing else on the
    filesystem is touched.
  * Payments are hard-blocked, no real sends, no messaging. This executor only
    produces TEXT and writes it inside the workspace. Risky real-world actions
    are NOT performed here; they would still defer to approval.
  * Execution is USER-INITIATED via POST /run. There is no unattended trigger.

Model resolution order (first reachable wins):
  1. BYOK direct API (OpenAI / OpenAI-compatible / Anthropic) using the key the
     user configured through user_settings (read from os.environ, never logged).
  2. Local Ollama (only when the adapter flag is on and the daemon is reachable).

The single seam the tests mock is `_run_model(prompt, system)`. It returns
(text, model_label) on a real completion or raises ModelUnavailable when no
model is reachable. The executor NEVER invents text on its own.
"""

from __future__ import annotations

import json
import os
import re
import urllib.error
import urllib.request
from pathlib import Path
from threading import Lock
from typing import Any

from app.services import workforce as _wf

# Workspace root: app/storage/workforce_out/. Each team gets its own subdir.
# Overridable via VANCE_WORKFORCE_OUT so tests never touch the real dir.
_OUT_ENV = "VANCE_WORKFORCE_OUT"

_OPENAI_DEFAULT_BASE = "https://api.openai.com/v1"
_ANTHROPIC_BASE = "https://api.anthropic.com/v1"
_ANTHROPIC_VERSION = "2023-06-01"
_HTTP_TIMEOUT_S = 60.0


class ModelUnavailable(Exception):
    """Raised when NO model is reachable (no BYOK key and Ollama unreachable).

    The executor catches this and reports an honest ran=False result; it never
    fabricates output to paper over an unavailable model.
    """


def _out_root() -> Path:
    env = os.environ.get(_OUT_ENV, "").strip()
    if env:
        return Path(env)
    here = Path(__file__).resolve().parent.parent  # app/
    return here / "storage" / "workforce_out"


def workspace_dir(team_id: str) -> Path:
    """The sandboxed workspace dir for a team: app/storage/workforce_out/{id}/.

    The team_id is sanitized to a safe slug so a crafted id can never escape the
    workspace root. The returned path is always a direct child of the root.
    """
    safe = re.sub(r"[^A-Za-z0-9_.-]", "_", str(team_id or "")).strip("._") or "team"
    return _out_root() / safe


def _confined_path(team_id: str, filename: str) -> Path:
    """Resolve {workspace}/{filename} and PROVE it stays inside the workspace.

    Refuses any filename that, once resolved, escapes the team workspace dir
    (path traversal, absolute paths, symlinks). Raises ValueError on a breakout
    attempt so a write is never performed outside the sandbox.
    """
    root = workspace_dir(team_id).resolve()
    safe_name = re.sub(r"[^A-Za-z0-9_.-]", "_", str(filename or "")).strip("._") \
        or "deliverable.txt"
    target = (root / safe_name).resolve()
    # The resolved target MUST be the root itself's child.
    if root != target.parent and root not in target.parents:
        raise ValueError("path escapes workspace")
    return target


def _byok_status() -> dict[str, Any]:
    try:
        from app.services.user_settings import SETTINGS
        return SETTINGS.model_key_status()
    except Exception:  # noqa: BLE001 — availability check must not raise
        return {"configured": False}


def _ollama_ready() -> bool:
    try:
        from app.services.providers import ollama_provider as op
        return bool(op.enabled() and op.reachable() and op.usable_models())
    except Exception:  # noqa: BLE001
        return False


def model_available() -> tuple[bool, str | None]:
    """Whether ANY real model is reachable, and a label for the chosen path.

    Returns (True, provider_label) when a BYOK key is configured or local Ollama
    is reachable with a model. Returns (False, None) otherwise. Purely a probe,
    no completion is run, no secret is read out.
    """
    st = _byok_status()
    if st.get("configured"):
        return True, str(st.get("provider") or "byok")
    if _ollama_ready():
        return True, "ollama"
    return False, None


# --- the single mockable model seam ----------------------------------------
def _run_model(prompt: str, system: str) -> tuple[str, str]:
    """Run ONE real completion. Returns (text, model_label).

    Tries BYOK direct API first (OpenAI / OpenAI-compatible / Anthropic), then
    local Ollama. Raises ModelUnavailable when nothing is reachable. This is the
    one function tests patch: patch it to return a string to simulate a real
    model, or raise ModelUnavailable to simulate the no-model path.
    """
    st = _byok_status()
    if st.get("configured"):
        provider = str(st.get("provider") or "openai").lower()
        model = str(st.get("model") or "").strip()
        if provider == "anthropic":
            return _anthropic_complete(prompt, system, model)
        return _openai_complete(prompt, system, model, st.get("base_url"))

    # Local fallback: Ollama (only if reachable with a model). Use a generous
    # timeout: a role may ask the local 7B to emit a whole self-contained file,
    # which takes far longer than the provider's 30s default (and a cold model
    # reload adds more). Overridable via VANCE_WORKFORCE_MODEL_TIMEOUT_S.
    if _ollama_ready():
        from app.services.providers.ollama_provider import OLLAMA_PROVIDER
        timeout_s = float(os.environ.get("VANCE_WORKFORCE_MODEL_TIMEOUT_S", "240"))
        res = OLLAMA_PROVIDER.complete({"prompt": prompt, "system": system,
                                        "tier": "T2", "timeout_s": timeout_s})
        if res.get("ok") and (res.get("text") or "").strip():
            return str(res["text"]).strip(), f"ollama/{res.get('model', 'local')}"
        # Ollama said unavailable / produced nothing usable -> honest failure.
        raise ModelUnavailable(str(res.get("reason") or "ollama_no_output"))

    raise ModelUnavailable("no_model_available")


def _openai_complete(prompt: str, system: str, model: str,
                     base_url: str | None) -> tuple[str, str]:
    key = os.environ.get("OPENAI_API_KEY", "").strip()
    if not key:
        raise ModelUnavailable("openai_key_missing")
    base = (base_url or os.environ.get("OPENAI_BASE_URL", "")).strip() \
        or _OPENAI_DEFAULT_BASE
    use_model = model or "gpt-4o-mini"
    payload = {
        "model": use_model,
        "messages": [
            {"role": "system", "content": system},
            {"role": "user", "content": prompt},
        ],
    }
    data = _post_json(f"{base.rstrip('/')}/chat/completions", payload,
                      {"Authorization": f"Bearer {key}"})
    text = (((data.get("choices") or [{}])[0].get("message") or {})
            .get("content") or "").strip()
    if not text:
        raise ModelUnavailable("openai_empty")
    return text, f"openai/{use_model}"


def _anthropic_complete(prompt: str, system: str, model: str) -> tuple[str, str]:
    key = os.environ.get("ANTHROPIC_API_KEY", "").strip()
    if not key:
        raise ModelUnavailable("anthropic_key_missing")
    use_model = model or "claude-3-5-haiku-latest"
    payload = {
        "model": use_model,
        "max_tokens": 1024,
        "system": system,
        "messages": [{"role": "user", "content": prompt}],
    }
    data = _post_json(f"{_ANTHROPIC_BASE}/messages", payload,
                      {"x-api-key": key, "anthropic-version": _ANTHROPIC_VERSION})
    blocks = data.get("content") or []
    text = "".join(b.get("text", "") for b in blocks
                   if isinstance(b, dict) and b.get("type") == "text").strip()
    if not text:
        raise ModelUnavailable("anthropic_empty")
    return text, f"anthropic/{use_model}"


def _post_json(url: str, payload: dict, headers: dict) -> dict:
    body = json.dumps(payload).encode("utf-8")
    h = {"Content-Type": "application/json", **headers}
    req = urllib.request.Request(url, data=body, headers=h, method="POST")
    try:
        with urllib.request.urlopen(req, timeout=_HTTP_TIMEOUT_S) as resp:
            return json.loads(resp.read().decode("utf-8", "replace"))
    except urllib.error.HTTPError as exc:
        # 401/403 -> key dead; treat any HTTP error as model unavailable so the
        # run is honest rather than half-finished.
        raise ModelUnavailable(f"http_{exc.code}") from exc
    except Exception as exc:  # noqa: BLE001
        raise ModelUnavailable(type(exc).__name__) from exc


def _role_prompt(objective: str, role: str, goal: str,
                 prior: list[tuple[str, str]]) -> str:
    """Build the per-role prompt from the objective, the role goal, and the text
    earlier roles produced (so the writer can build on research, etc.)."""
    parts = [f"Objective: {objective}", "", f"Your role: {role}", f"Goal: {goal}"]
    if prior:
        parts.append("")
        parts.append("Work produced so far by the team:")
        for r, out in prior:
            snippet = out if len(out) <= 1500 else out[:1500] + " ..."
            parts.append(f"- [{r}] {snippet}")
    parts.append("")
    if _wants_artifact(objective) and role in ("writer", "operator"):
        parts.append(
            "This objective needs a runnable artifact. Output ONE complete, "
            "self-contained file in a SINGLE fenced code block. For a web "
            "artifact use a ```html block with ALL CSS inside a <style> tag and "
            "ALL JavaScript inside a <script> tag, inline, with no external files "
            "(no <link> and no <script src>). It must run by just opening the "
            "file. Do not pay for anything, send messages, or take real-world "
            "actions.")
    else:
        parts.append("Produce your part of the deliverable now. Be concrete and "
                     "useful. Do not pay for anything, do not send messages, do "
                     "not take real-world actions; draft text only.")
    return "\n".join(parts)


_SYSTEM = (
    "You are one specialist on a small team executing a user's objective. "
    "Produce only your part. When the objective needs a runnable artifact, output "
    "one complete self-contained file in a single fenced code block. Otherwise "
    "produce plain text. No payments, no real sends, no messaging, no destructive "
    "actions; draft only."
)

# --- objective shape: does this need a runnable file artifact? ---------------
_ARTIFACT_CUES = ("game", "website", "web page", "webpage", "html", "page",
                  "app", "script", "tool", "landing", "site", "ui", "component",
                  "file", "program", "demo", "dashboard", "calculator")


def _wants_artifact(objective: str) -> bool:
    low = (objective or "").lower()
    return any(c in low for c in _ARTIFACT_CUES)


# --- deliverable assembly: turn model code blocks into runnable files ---------
_CODE_BLOCK_RE = re.compile(r"```([A-Za-z0-9_+.\-]*)\s*\n(.*?)```", re.S)

_LANG_EXT = {
    "python": "py", "py": "py", "javascript": "js", "js": "js",
    "typescript": "ts", "ts": "ts", "html": "html", "htm": "html",
    "css": "css", "json": "json", "bash": "sh", "sh": "sh", "shell": "sh",
    "sql": "sql", "yaml": "yaml", "yml": "yaml", "markdown": "md", "md": "md",
}


def _extract_blocks(text: str) -> list[tuple[str, str]]:
    """Fenced ```lang code blocks as (lang_lower, code) pairs."""
    return [(m.group(1).lower(), m.group(2).strip())
            for m in _CODE_BLOCK_RE.finditer(text or "")]


def _ext_for_lang(lang: str) -> str:
    return _LANG_EXT.get((lang or "").lower(), "txt")


def _build_runnable_html(blocks: list[tuple[str, str]]) -> str | None:
    """If the blocks contain an HTML document, return ONE self-contained HTML
    string with any sibling CSS/JS blocks inlined (external <link>/<script src>
    references are stripped and replaced). Returns None when no HTML is present."""
    html: str | None = None
    css_parts: list[str] = []
    js_parts: list[str] = []
    for lang, code in blocks:
        low = code.lower()
        if html is None and (lang in ("html", "htm")
                             or "<!doctype" in low or "<html" in low):
            html = code
        elif lang == "css":
            css_parts.append(code)
        elif lang in ("javascript", "js"):
            js_parts.append(code)
    if html is None:
        return None
    out = html
    css = "\n\n".join(p for p in css_parts if p.strip())
    js = "\n\n".join(p for p in js_parts if p.strip())
    if css:
        out = re.sub(r"<link\b[^>]*rel=[\"']?stylesheet[\"']?[^>]*>", "",
                     out, flags=re.I)
        style = "<style>\n" + css + "\n</style>"
        if re.search(r"</head>", out, flags=re.I):
            out = re.sub(r"</head>", style + "\n</head>", out, count=1, flags=re.I)
        else:
            out = style + "\n" + out
    if js:
        out = re.sub(r"<script\b[^>]*\bsrc=[^>]*>\s*</script>", "",
                     out, flags=re.I)
        script = "<script>\n" + js + "\n</script>"
        if re.search(r"</body>", out, flags=re.I):
            out = re.sub(r"</body>", script + "\n</body>", out, count=1, flags=re.I)
        else:
            out = out + "\n" + script
    return out


def _pick_deliverables(prior: list[tuple[str, str]]) -> list[tuple[str, str]]:
    """Decide which file(s) to write from the team's role outputs.

    Primary artifact preference: (1) a self-contained index.html assembled from
    html/css/js code blocks; (2) a single code block written with its language
    extension; then (3) always deliverable.md with the full writeup. The runnable
    artifact, when present, is listed first so the UI surfaces it as the result.
    """
    writer = next((out for role, out in prior if role == "writer"), None)
    full = writer if writer is not None else \
        "\n\n".join(f"## {role}\n{out}" for role, out in prior)
    src = writer if (writer and "```" in writer) else \
        "\n\n".join(out for _, out in prior)
    blocks = _extract_blocks(src)
    files: list[tuple[str, str]] = []
    runnable = _build_runnable_html(blocks)
    if runnable:
        files.append(("index.html", runnable))
    elif len(blocks) == 1:
        lang, code = blocks[0]
        files.append((f"deliverable.{_ext_for_lang(lang)}", code))
    files.append(("deliverable.md", full))
    return files


class WorkforceExecutor:
    """Runs a team's roles against a real model, honestly. Per-team lock so two
    concurrent /run calls on the same team cannot interleave."""

    def __init__(self) -> None:
        self._locks: dict[str, Lock] = {}
        self._guard = Lock()

    def _team_lock(self, team_id: str) -> Lock:
        with self._guard:
            lk = self._locks.get(team_id)
            if lk is None:
                lk = Lock()
                self._locks[team_id] = lk
            return lk

    def run(self, team_id: str) -> dict[str, Any]:
        """Execute every runnable role of a team against the configured model.

        Returns an honest result dict:
          {ok, ran, team, model?, reason?}

        ran=False with reason="not_found"        -> unknown team id
        ran=False with reason="cancelled"        -> team already cancelled
        ran=False with reason="no_model_available" -> no BYOK key and no Ollama;
            roles are left needs_model, NOTHING is marked done.
        ran=True  with model=<label>            -> at least one role really ran
            against that model and its output was recorded.
        """
        team = _wf.WORKFORCE.get(team_id)
        if team is None:
            return {"ok": False, "ran": False, "team": None, "reason": "not_found"}
        if team.status == "cancelled":
            return {"ok": False, "ran": False, "team": team.public(),
                    "reason": "cancelled"}

        # Honest pre-flight: if no model is reachable, run nothing and report it.
        available, _label = model_available()
        if not available:
            # Leave every non-terminal role at needs_model (never done).
            self._mark_all(team_id, "needs_model")
            t = _wf.WORKFORCE.get(team_id)
            return {"ok": True, "ran": False,
                    "team": t.public() if t else None,
                    "reason": "no_model_available"}

        prior: list[tuple[str, str]] = []
        used_model: str | None = None
        ran_any = False
        with self._team_lock(team_id):
            # Snapshot the role list (role labels) to iterate; advance() updates
            # the persisted team between steps.
            roles = [(r.role, r.goal) for r in team.roles]
            for role, goal in roles:
                _wf.WORKFORCE.advance(team_id, role, "running")
                try:
                    text, model_label = _run_model(
                        _role_prompt(team.objective, role, goal, prior), _SYSTEM)
                except ModelUnavailable as exc:
                    # The model dropped mid-run. Be honest: this role did NOT
                    # complete. Roll it back to needs_model and stop; never mark
                    # done on a failed call.
                    self._set_output(team_id, role, "", "needs_model")
                    return self._finish_partial(team_id, ran_any, used_model,
                                                reason=str(exc))
                used_model = used_model or model_label
                ran_any = True
                prior.append((role, text))
                self._set_output(team_id, role, text, "done")

            # Writer output (or, if none, the last role's output) becomes the
            # team's single file deliverable, written inside the sandbox only.
            if ran_any:
                self._write_deliverable(team_id, prior)

        t = _wf.WORKFORCE.get(team_id)
        result = {"ok": True, "ran": ran_any,
                  "team": t.public() if t else None}
        if ran_any:
            result["model"] = used_model
        else:  # defensive — model_available was True but nothing ran
            result["reason"] = "no_model_available"
        return result

    # --- helpers --------------------------------------------------------
    def _set_output(self, team_id: str, role: str, text: str, status: str) -> None:
        """Record the real text + new status for one role, then persist via the
        workforce service (which recomputes the team aggregate)."""
        # Write the output field directly on the stored role, then advance() to
        # update status + aggregate + persist.
        team = _wf.WORKFORCE.get(team_id)
        if team is not None:
            for r in team.roles:
                if r.role == role:
                    r.output = text
        _wf.WORKFORCE.advance(team_id, role, status)

    def _mark_all(self, team_id: str, status: str) -> None:
        team = _wf.WORKFORCE.get(team_id)
        if team is None:
            return
        for r in team.roles:
            if r.status not in ("done",):
                _wf.WORKFORCE.advance(team_id, r.role, status)

    def _finish_partial(self, team_id: str, ran_any: bool, used_model: str | None,
                        *, reason: str) -> dict[str, Any]:
        if ran_any:
            self._write_deliverable(team_id, self._collect_outputs(team_id))
        t = _wf.WORKFORCE.get(team_id)
        out = {"ok": True, "ran": ran_any, "team": t.public() if t else None}
        if ran_any:
            out["model"] = used_model
            out["reason"] = reason  # honest: model dropped before finishing
        else:
            out["reason"] = "no_model_available"
        return out

    def _collect_outputs(self, team_id: str) -> list[tuple[str, str]]:
        team = _wf.WORKFORCE.get(team_id)
        if team is None:
            return []
        return [(r.role, r.output) for r in team.roles if (r.output or "").strip()]

    def _write_deliverable(self, team_id: str,
                           prior: list[tuple[str, str]]) -> None:
        """Write the team's deliverable text into the sandboxed workspace dir.

        Prefers the writer role's output; falls back to the concatenation of
        every produced role. The path is confined to the workspace, verified
        before any byte is written. Best-effort: a write failure never marks a
        role done falsely (roles are already done from real model output).
        """
        if not prior:
            return
        recorded: list[dict[str, Any]] = []
        for name, content in _pick_deliverables(prior):
            try:
                target = _confined_path(team_id, name)
                target.parent.mkdir(parents=True, exist_ok=True)
                target.write_text(content, encoding="utf-8")
                recorded.append({"name": target.name, "path": str(target),
                                 "bytes": target.stat().st_size})
            except Exception:  # noqa: BLE001 — each write is best-effort
                continue
        if not recorded:
            return
        # Record the real artifacts on the team (runnable artifact first).
        team = _wf.WORKFORCE.get(team_id)
        if team is not None:
            team.deliverables = recorded
            # Persist the new deliverables list (advance() persists; re-advance
            # a done role to its current status to trigger a save).
            done_role = next((r.role for r in team.roles if r.status == "done"),
                             None)
            if done_role:
                _wf.WORKFORCE.advance(team_id, done_role, "done")

    def output(self, team_id: str) -> dict[str, Any] | None:
        """Per-role text + file deliverables (with real content) for a team.

        Returns None for an unknown team. The deliverable `content` is read back
        from the sandboxed file so the UI shows exactly what was written.
        """
        team = _wf.WORKFORCE.get(team_id)
        if team is None:
            return None
        roles = [{"role": r.role, "status": r.status, "output": r.output or ""}
                 for r in team.roles]
        deliverables: list[dict[str, Any]] = []
        for d in (team.deliverables or []):
            entry = dict(d)
            try:
                p = Path(str(d.get("path", "")))
                # Only read back files that still live inside the workspace.
                root = workspace_dir(team_id).resolve()
                if p.resolve().parent == root or root in p.resolve().parents:
                    entry["content"] = p.read_text(encoding="utf-8")
            except Exception:  # noqa: BLE001
                entry["content"] = ""
            deliverables.append(entry)
        # Label the model that produced the work, when any role really ran.
        model = None
        if any((r.output or "").strip() for r in team.roles):
            _, model = model_available()
        return {"ok": True, "model": model, "roles": roles,
                "deliverables": deliverables}


EXECUTOR = WorkforceExecutor()
