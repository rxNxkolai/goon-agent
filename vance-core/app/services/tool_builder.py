"""Tool Forge, Vance building its own tools.

The registry + governance are REAL and persisted. RUNNING a tool is GATED:

  * Tools never execute in-process. Arbitrary authored code (python/node) is
    untrusted and is run ONLY through an available OpenClaw exec runtime
    (`OPENCLAW_HTTP.tools_invoke`). If no exec runtime is reachable the run
    returns ``{"ran": false, "reason": "runtime_unavailable"}``, honest, never
    faked.
  * A tool must be ``registered`` to run (a ``draft`` or ``disabled`` tool
    returns ``{"ran": false, "reason": "not_registered"}``).

Safety posture mirrors the scheduler sandbox: no payment, no real sends, no
messaging. Even with a runtime present, this only requests an exec; risky
real-world actions still defer to the approval engine downstream.

Persistence: a small JSON file (VANCE_FORGE_STORE, default
app/storage/forge_tools.json) so dev tools survive restart. Tests point it at a
temp file. The stored ``code`` is user/agent-authored text (not a secret).
"""

from __future__ import annotations

import json
import os
import time
import uuid
from dataclasses import dataclass, field, asdict
from threading import Lock
from typing import Any

_VALID_LANGUAGE = {"python", "node"}
_VALID_STATUS = {"draft", "registered", "disabled"}


def _store_path() -> str:
    env = os.environ.get("VANCE_FORGE_STORE", "").strip()
    if env:
        return env
    here = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))  # app/
    return os.path.join(here, "storage", "forge_tools.json")


def _runtime_available() -> bool:
    """True only if an OpenClaw exec runtime is actually reachable. Honest by
    default (disabled / not live => False), so a gated run reports
    runtime_unavailable rather than pretending it ran."""
    try:
        from app.config import _truthy
        if _truthy("VANCE_DISABLE_OPENCLAW"):
            return False
        from app.services.runtime import STATE
        return STATE.openclaw.status == "live"
    except Exception:  # noqa: BLE001, availability check must never raise
        return False


@dataclass
class ForgeTool:
    name: str
    description: str = ""
    input_schema: dict[str, Any] = field(default_factory=dict)
    language: str = "python"          # python | node
    code: str = ""
    status: str = "draft"             # draft | registered | disabled
    created_by: str = "local"
    id: str = field(default_factory=lambda: f"forge_{uuid.uuid4().hex[:12]}")
    created_at: float = field(default_factory=time.time)

    def public(self) -> dict:
        return asdict(self)


class ToolBuilder:
    """In-memory tool registry with JSON persistence. Running is gated."""

    def __init__(self) -> None:
        self._tools: dict[str, ForgeTool] = {}
        self._lock = Lock()
        self._loaded = False
        self._load_error: str | None = None

    # --- persistence ----------------------------------------------------
    def _ensure_loaded(self) -> None:
        if self._loaded:
            return
        path = _store_path()
        try:
            if os.path.exists(path):
                with open(path, encoding="utf-8") as fh:
                    for raw in json.load(fh):
                        t = ForgeTool(**raw)
                        self._tools[t.id] = t
        except Exception as exc:  # noqa: BLE001
            self._load_error = type(exc).__name__
        self._loaded = True

    def _persist(self) -> None:
        path = _store_path()
        try:
            os.makedirs(os.path.dirname(path), exist_ok=True)
            with open(path, "w", encoding="utf-8") as fh:
                json.dump([asdict(t) for t in self._tools.values()], fh, indent=2)
        except Exception:  # noqa: BLE001
            pass  # best-effort; dev persistence only

    # --- CRUD -----------------------------------------------------------
    def create(self, *, name: str, description: str = "",
               input_schema: dict[str, Any] | None = None,
               language: str = "python", code: str = "",
               created_by: str = "local") -> ForgeTool:
        if not (name or "").strip():
            raise ValueError("name is required")
        lang = (language or "python").lower()
        if lang not in _VALID_LANGUAGE:
            raise ValueError(f"language must be one of {sorted(_VALID_LANGUAGE)}")
        with self._lock:
            self._ensure_loaded()
            t = ForgeTool(name=name.strip(), description=description,
                          input_schema=dict(input_schema or {}), language=lang,
                          code=code, created_by=created_by)
            self._tools[t.id] = t
            self._persist()
            return t

    def list(self) -> list[ForgeTool]:
        with self._lock:
            self._ensure_loaded()
            return sorted(self._tools.values(), key=lambda t: t.created_at,
                          reverse=True)

    def get(self, tool_id: str) -> ForgeTool | None:
        with self._lock:
            self._ensure_loaded()
            return self._tools.get(tool_id)

    def patch(self, tool_id: str, **fields: Any) -> ForgeTool | None:
        with self._lock:
            self._ensure_loaded()
            t = self._tools.get(tool_id)
            if t is None:
                return None
            for k, v in fields.items():
                if v is None:
                    continue
                if k == "language":
                    v = str(v).lower()
                    if v not in _VALID_LANGUAGE:
                        raise ValueError(
                            f"language must be one of {sorted(_VALID_LANGUAGE)}")
                if hasattr(t, k) and k not in ("id", "created_at", "status"):
                    setattr(t, k, v)
            self._persist()
            return t

    def register(self, tool_id: str) -> ForgeTool | None:
        """Promote a draft to registered (governed: only valid statuses)."""
        with self._lock:
            self._ensure_loaded()
            t = self._tools.get(tool_id)
            if t is None:
                return None
            t.status = "registered"
            self._persist()
            return t

    def disable(self, tool_id: str) -> ForgeTool | None:
        with self._lock:
            self._ensure_loaded()
            t = self._tools.get(tool_id)
            if t is None:
                return None
            t.status = "disabled"
            self._persist()
            return t

    def delete(self, tool_id: str) -> bool:
        with self._lock:
            self._ensure_loaded()
            existed = self._tools.pop(tool_id, None) is not None
            if existed:
                self._persist()
            return existed

    # --- gated run (NEVER executes untrusted code in-process) -----------
    def run(self, tool_id: str, args: dict[str, Any] | None = None) -> dict[str, Any]:
        """GATED run. Returns a content-free result dict. Never runs the
        authored code in this process. Routes to an available OpenClaw exec
        runtime; if none is reachable, returns runtime_unavailable (honest)."""
        t = self.get(tool_id)
        if t is None:
            return {"ran": False, "reason": "not_found"}
        if t.status != "registered":
            return {"ran": False, "reason": "not_registered",
                    "status": t.status}
        if not _runtime_available():
            return {"ran": False, "reason": "runtime_unavailable",
                    "detail": ("no OpenClaw exec runtime is live; authored code "
                               "is never executed in-process")}
        # A runtime is live. Request the exec through it (owner-power single
        # tool invoke). We do NOT await here in the sync service path; the
        # route layer performs the async invoke and records the outcome. We
        # return a descriptor the caller hands to the runtime.
        return {
            "ran": False,
            "reason": "runtime_dispatch",
            "tool_id": t.id,
            "language": t.language,
            "code": t.code,
            "args": dict(args or {}),
            "detail": ("runtime is live, dispatch to OpenClaw exec; risky "
                       "real-world actions still defer to approval"),
        }

    def status(self) -> dict:
        with self._lock:
            self._ensure_loaded()
            registered = sum(1 for t in self._tools.values()
                             if t.status == "registered")
            return {
                "ok": self._load_error is None,
                "count": len(self._tools),
                "registered": registered,
                "runtime_available": _runtime_available(),
                "run_gated": True,
                "sandbox": ["no_payment", "no_real_sends", "no_messaging",
                            "no_in_process_exec", "approval_for_actions"],
                "store": os.path.basename(_store_path()),
                "load_error": self._load_error,
            }


TOOL_BUILDER = ToolBuilder()
