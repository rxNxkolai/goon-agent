"""Vance desktop computer-use operator (capability T2a).

OS-level desktop control (mouse / keyboard / screen) via Agent-S (gui-agents,
Apache 2.0). This is a clearly-labelled BETA: OFF by default and gated
server-side (config.desktop_operator_beta_enabled). The BROWSER computer-use
path stays on OpenClaw; this module is ONLY the desktop operator.

Safety (non-negotiable):
  * Every proposed action is returned for APPROVAL first. Nothing executes until
    execute_approved() is called for an approved action id.
  * Only an allowlist of action types can execute (click / type / scroll / move).
    No shell, no file delete, no registry, ever, through this operator.
  * Hard per-task action cap (config.desktop_max_actions).
  * Windows DPI awareness is set so pyautogui coordinates do not drift.
  * Honest gating: if the optional deps are missing the operator is
    "operator_unavailable"; if no vision model is reachable it is "needs_model".
    It NEVER fabricates an action or a success.

The single seam tests mock is `_run_vision_model(instruction, screen_b64)`.
The pyautogui EXECUTION mechanism is real; the Agent-S vision PLANNER wiring is
completed at live verification (needs a vision model + a display) and is marked
as such, never claimed working before it is proven.
"""
from __future__ import annotations

import uuid
from typing import Any, Optional

ALLOWED_ACTIONS = {"click", "type", "scroll", "move"}


class DesktopOperatorUnavailable(Exception):
    """Raised when the operator cannot run. Carries a machine-checkable `reason`
    ('operator_unavailable' | 'needs_model'). The caller reports it honestly."""

    def __init__(self, reason: str, detail: str = "") -> None:
        self.reason = reason
        self.detail = detail
        super().__init__(f"{reason}: {detail}" if detail else reason)


def deps_available() -> bool:
    """True when the optional desktop extra (mss + pyautogui) is importable."""
    try:
        import mss  # noqa: F401
        import pyautogui  # noqa: F401
        return True
    except Exception:  # noqa: BLE001
        return False


def model_available() -> tuple[bool, Optional[str]]:
    """Probe for a usable vision model. Reuses the workforce model probe (a BYOK
    key configured, or local Ollama reachable). No completion is run, no secret
    is read out."""
    try:
        from app.services.workforce_executor import model_available as _wf
        return _wf()
    except Exception:  # noqa: BLE001
        return False, None


def _set_dpi_awareness() -> None:
    """Windows: make pyautogui coordinates match the logical display (prevents
    click drift at 125%/150% scaling)."""
    try:
        import ctypes
        ctypes.windll.shcore.SetProcessDpiAwareness(2)  # PER_MONITOR_DPI_AWARE
    except Exception:  # noqa: BLE001
        pass


def capture_screen() -> str:
    """Grab the primary display as a base64 PNG data URL. Raises
    DesktopOperatorUnavailable when the screen-capture dep is missing."""
    try:
        import base64
        import mss
        import mss.tools
    except Exception as e:  # noqa: BLE001
        raise DesktopOperatorUnavailable("operator_unavailable", f"mss missing: {e}")
    with mss.mss() as sct:
        mons = sct.monitors
        # mons[0] is the combined virtual screen across all monitors; grab the
        # primary physical monitor (mons[1]) so the image is smaller and the
        # coordinates map to pyautogui's primary-display space.
        target = mons[1] if len(mons) > 1 else mons[0]
        shot = sct.grab(target)
        png = mss.tools.to_png(shot.rgb, shot.size)
    return "data:image/png;base64," + base64.b64encode(png).decode("ascii")


# --- the single mockable seam ----------------------------------------------
def _run_vision_model(instruction: str, screen_b64: Optional[str]) -> dict[str, Any]:
    """Plan ONE desktop action from an instruction + screenshot, using the same
    BYOK-first / local-vision resolution as the rest of Vance. Returns a
    proposed-action dict {type, x?, y?, text?, amount?, rationale?}. Raises
    DesktopOperatorUnavailable('needs_model') when no vision model is reachable,
    or ('operator_unavailable') when the Agent-S dep is not installed.

    This is the function tests patch. The real Agent-S call is wired here at
    live verification; until then it raises honestly rather than faking a plan.
    """
    ok, _label = model_available()
    if not ok:
        raise DesktopOperatorUnavailable("needs_model", "no BYOK key and no local vision model")
    if not screen_b64:
        screen_b64 = capture_screen()
    b64 = screen_b64.split(",", 1)[1] if "," in screen_b64 else screen_b64
    import json
    import os
    import urllib.request

    # Local path: an Ollama vision model (e.g. qwen2.5vl). A BYOK frontier vision
    # model gives far better grounding and is the recommended path; branching to a
    # BYOK provider here is a future addition. Honest: any failure raises rather
    # than inventing an action.
    host = os.environ.get("VANCE_OLLAMA_HOST", "http://127.0.0.1:11434").rstrip("/")
    model = os.environ.get("VANCE_DESKTOP_VISION_MODEL", "qwen2.5vl:7b")
    system = (
        "You are a desktop GUI operator. Look at the screenshot and the instruction, "
        "then return ONLY one compact JSON object for the single next action: "
        '{"type":"click|type|scroll|move","x":<int>,"y":<int>,"text":"<for type>",'
        '"amount":<int for scroll>,"rationale":"<short>"}. '
        "Coordinates are pixels from the top-left of the screenshot. JSON only, no prose."
    )
    payload = {
        "model": model,
        "stream": False,
        "format": "json",
        "options": {"temperature": 0, "num_ctx": 16384},
        "messages": [
            {"role": "system", "content": system},
            {"role": "user", "content": instruction, "images": [b64]},
        ],
    }
    timeout_s = float(os.environ.get("VANCE_DESKTOP_VISION_TIMEOUT_S", "120"))
    req = urllib.request.Request(
        host + "/api/chat",
        data=json.dumps(payload).encode("utf-8"),
        headers={"Content-Type": "application/json"},
    )
    try:
        with urllib.request.urlopen(req, timeout=timeout_s) as resp:
            data = json.loads(resp.read().decode("utf-8"))
    except Exception as e:  # noqa: BLE001
        raise DesktopOperatorUnavailable("operator_unavailable", f"vision model call failed: {e}")
    content = ((data.get("message") or {}).get("content") or "").strip()
    try:
        action = json.loads(content)
    except Exception:  # noqa: BLE001
        raise DesktopOperatorUnavailable("operator_unavailable", f"vision model returned non-JSON: {content[:120]!r}")
    if not isinstance(action, dict):
        raise DesktopOperatorUnavailable("operator_unavailable", "vision model did not return an action object")
    return action


class DesktopOperator:
    """Plan -> approve -> execute, with a pending-action store and a per-task cap.
    Planning never executes; only execute_approved() actuates input."""

    def __init__(self) -> None:
        self._pending: dict[str, dict[str, Any]] = {}
        self._executed_in_task: dict[str, int] = {}

    def plan_action(self, instruction: str, screen_b64: Optional[str] = None,
                    task_id: Optional[str] = None) -> dict[str, Any]:
        shot = screen_b64 or capture_screen()
        action = _run_vision_model(instruction, shot)
        atype = str(action.get("type", "")).lower()
        if atype not in ALLOWED_ACTIONS:
            raise ValueError(f"action_not_allowed: {atype!r} (allowed: {sorted(ALLOWED_ACTIONS)})")
        action_id = uuid.uuid4().hex
        self._pending[action_id] = {"action": action, "task_id": task_id or action_id}
        return {"id": action_id, "proposed_action": action}

    def reject(self, action_id: str) -> bool:
        return self._pending.pop(action_id, None) is not None

    def execute_approved(self, action_id: str) -> dict[str, Any]:
        from app.config import desktop_max_actions
        rec = self._pending.pop(action_id, None)
        if rec is None:
            raise KeyError("unknown_or_already_handled_action")
        task_id = rec["task_id"]
        count = self._executed_in_task.get(task_id, 0)
        if count >= desktop_max_actions():
            raise RuntimeError("max_actions_exceeded")
        result = self._do_execute(rec["action"])
        self._executed_in_task[task_id] = count + 1
        return {"executed": True, "action": rec["action"], "result": result}

    def _do_execute(self, action: dict[str, Any]) -> dict[str, Any]:
        """Real input injection, lazily imported + DPI-safe. Gated upstream by the
        beta flag + an explicit approval; only allowlisted actions reach here."""
        try:
            import pyautogui
        except Exception as e:  # noqa: BLE001
            raise DesktopOperatorUnavailable("operator_unavailable", f"pyautogui missing: {e}")
        _set_dpi_awareness()
        pyautogui.FAILSAFE = True  # mouse to a screen corner aborts: panic stop
        atype = str(action.get("type", "")).lower()
        if atype == "click":
            pyautogui.click(action.get("x"), action.get("y"))
        elif atype == "move":
            pyautogui.moveTo(action.get("x"), action.get("y"))
        elif atype == "scroll":
            pyautogui.scroll(int(action.get("amount", 0)))
        elif atype == "type":
            pyautogui.typewrite(str(action.get("text", "")), interval=0.02)
        else:
            raise ValueError(f"action_not_allowed: {atype!r}")
        return {"ok": True}


OPERATOR = DesktopOperator()
