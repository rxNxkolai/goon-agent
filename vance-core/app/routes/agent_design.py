"""Agent design (Vance authoring its own agents).

`POST /api/v3/agents/design` takes a short brief and asks the on-device model to
design a new specialist agent: a name, role, minimalist avatar type, accent
color, plain-language description, a short first-person personality, the smallest
useful tool set, and an autonomy level. It returns a validated, coerced spec for
the frontend to preview and add to the team (publish). It does NOT persist and it
does NOT run anything.

Honest by construction, exactly like the prompt-assist text path:
  * No on-device model reachable -> {"ok": false, "reason": "no_local_model"};
    never fabricates a spec, never falls back to a cloud provider.
  * Unparseable model output -> {"ok": false, "reason": "unparseable"}.

Safety: the authored spec covers only creative/role fields. It NEVER grants
permissions or a spending policy; the frontend fills those with conservative
defaults (read-only-ish, money off, approval on) when it creates the agent. The
returned autonomy_level is clamped so an authored agent never starts fully
autonomous.

Wire into main.py with::

    from app.routes import agent_design as agent_design_routes
    app.include_router(agent_design_routes.router)
"""

from __future__ import annotations

import json
import re

from fastapi import APIRouter, Body, Depends
from fastapi.concurrency import run_in_threadpool

from app.auth import Principal, require_principal

router = APIRouter(prefix="/api/v3/agents")

# Allowed value sets, mirrored from the frontend types/agents.ts model so the
# coerced spec always maps onto a real Agent the UI can render and run.
_ROLES = {
    "inbox", "browser", "operator", "shopping", "calendar", "research",
    "writer", "coding", "support", "bug_reporter", "custom",
}
_AVATAR_TYPES = {
    "neutral", "female", "male", "robot", "executive", "creative",
    "analyst", "scholar", "operator", "scout",
}
_TOOL_FAMILIES = {
    "email", "calendar", "browser", "computer", "files", "research",
    "code", "notes", "shopping", "screen",
}
# Authored agents may only start at ask-always or auto-safe; never auto-medium or
# higher. The user can raise autonomy later, deliberately.
_AUTONOMY = {"ASK_ALWAYS", "AUTO_SAFE"}

# Tasteful muted accents (match the persona palette already used in the app).
_ACCENTS = [
    "#C8923A", "#5D7A99", "#4A6E50", "#7C6B9A", "#993C1D",
    "#bca0d4", "#a8c4a0", "#d4b89c", "#9cb4d4", "#c8a87a",
]

# Default avatar archetype per role; mirrors roleToAvatarType on the frontend.
_ROLE_AVATAR = {
    "inbox": "executive", "browser": "scout", "operator": "robot",
    "shopping": "scout", "calendar": "analyst", "research": "scholar",
    "writer": "creative", "coding": "robot", "support": "operator",
    "bug_reporter": "analyst", "custom": "neutral",
}

_DESIGN_SYSTEM = (
    "You are Vance, designing a new specialist agent for the user's team. "
    "Read the brief and output a SINGLE JSON object and nothing else (no prose, "
    "no markdown, no code fence) with EXACTLY these keys:\n"
    'name: a short human first name or title, one or two words.\n'
    'role: one of inbox, browser, operator, shopping, calendar, research, '
    'writer, coding, support, bug_reporter, custom.\n'
    'avatar_type: one of neutral, female, male, robot, executive, creative, '
    'analyst, scholar, operator, scout.\n'
    'accent_hex: a tasteful muted hex color, for example #5D7A99.\n'
    'description: one or two plain-language sentences on what it does.\n'
    'personality: two or three sentences in a first-person voice describing its '
    'working style and tone.\n'
    'tools_allowed: an array using only email, calendar, browser, computer, '
    'files, research, code, notes, shopping, screen. Pick the smallest set the '
    'role truly needs.\n'
    'autonomy_level: ASK_ALWAYS or AUTO_SAFE.\n'
    "Do not use em dashes. Output ONLY the JSON object."
)

_MAX_BRIEF = 2000


def _role_avatar(role: str) -> str:
    return _ROLE_AVATAR.get(role, "neutral")


def _extract_json(text: str) -> dict | None:
    """Pull the first balanced {...} object out of a model response. Tolerates a
    leading code fence or trailing chatter. Returns None if nothing parses."""
    t = text.strip()
    if t.startswith("```"):
        t = re.sub(r"^```[a-zA-Z0-9]*\n?", "", t)
        t = re.sub(r"\n?```$", "", t).strip()
    start = t.find("{")
    if start == -1:
        return None
    depth = 0
    for i in range(start, len(t)):
        c = t[i]
        if c == "{":
            depth += 1
        elif c == "}":
            depth -= 1
            if depth == 0:
                try:
                    obj = json.loads(t[start:i + 1])
                    return obj if isinstance(obj, dict) else None
                except Exception:
                    return None
    return None


def _coerce_spec(raw: dict, existing_names: list[str]) -> dict:
    """Coerce a raw model dict into a safe, valid agent spec. Every field is
    clamped to an allowed value so the result always maps onto a real Agent."""
    name = (str(raw.get("name") or "").strip() or "New Agent")[:40]
    taken = {n.strip().lower() for n in existing_names if str(n).strip()}
    if name.lower() in taken:
        i = 2
        while f"{name} {i}".lower() in taken:
            i += 1
        name = f"{name} {i}"

    role = str(raw.get("role") or "").strip().lower()
    if role not in _ROLES:
        role = "custom"

    avatar = str(raw.get("avatar_type") or "").strip().lower()
    if avatar not in _AVATAR_TYPES:
        avatar = _role_avatar(role)

    accent = str(raw.get("accent_hex") or "").strip()
    if not re.fullmatch(r"#?[0-9a-fA-F]{6}", accent):
        accent = _ACCENTS[sum(ord(c) for c in name) % len(_ACCENTS)]
    if not accent.startswith("#"):
        accent = "#" + accent

    description = str(raw.get("description") or "").strip()[:280]
    personality = str(raw.get("personality") or "").strip()[:600]

    tools_in = raw.get("tools_allowed") or []
    if not isinstance(tools_in, list):
        tools_in = []
    tools: list[str] = []
    for t in tools_in:
        key = str(t).strip().lower()
        if key in _TOOL_FAMILIES and key not in tools:
            tools.append(key)
    tools = tools[:6] or ["research"]

    autonomy = str(raw.get("autonomy_level") or "").strip().upper()
    if autonomy not in _AUTONOMY:
        autonomy = "ASK_ALWAYS"

    return {
        "name": name,
        "role": role,
        "avatar_type": avatar,
        "accent_hex": accent,
        "description": description,
        # The frontend stores personality as system_instructions on the Agent.
        "system_instructions": personality,
        "tools_allowed": tools,
        "autonomy_level": autonomy,
    }


def _design(brief: str, existing_names: list[str]) -> dict:
    """Run one agent-design pass. Pure + synchronous (called off the event loop
    via run_in_threadpool). Honest: no local model -> no_local_model."""
    from app.services.providers.ollama_provider import OLLAMA_PROVIDER

    res = OLLAMA_PROVIDER.complete(
        {"tier": "T1", "prompt": f"Brief: {brief}", "system": _DESIGN_SYSTEM}
    )
    if not res.get("ok"):
        reason = res.get("reason", "ollama_error")
        if reason in ("ollama_disabled", "ollama_unreachable", "ollama_no_model"):
            return {"ok": False, "reason": "no_local_model",
                    "detail": ("no on-device model is available to design an "
                               "agent; switch on a local model or add a model key")}
        return {"ok": False, "reason": reason,
                "detail": res.get("detail", "agent design failed")}

    raw = _extract_json(res.get("text") or "")
    if raw is None:
        return {"ok": False, "reason": "unparseable",
                "detail": "the local model did not return a usable agent spec"}

    spec = _coerce_spec(raw, existing_names)
    return {"ok": True, "agent": spec, "provider": "ollama", "model": res.get("model")}


@router.post("/design")
async def design_agent(
    body: dict = Body(default={}),
    _p: Principal = Depends(require_principal),
) -> dict:
    """Design a new agent from a short brief.

    Body:
        brief: str             -- what the agent should do (required, non-empty)
        existing_names: [str]  -- current team names, to avoid collisions (optional)

    Returns:
        {ok: true, agent: {name, role, avatar_type, accent_hex, description,
                           system_instructions, tools_allowed, autonomy_level},
         provider, model}
        {ok: false, reason: "empty_brief" | "no_local_model" | "unparseable" |
                            "ollama_error", detail: "..."}

    Never persists, never runs anything. The frontend previews the spec and adds
    it to the team with conservative permission defaults on the user's go.
    """
    body = body or {}
    brief = str(body.get("brief", "")).strip()
    if not brief:
        return {"ok": False, "reason": "empty_brief",
                "detail": "describe the agent you want Vance to design"}
    if len(brief) > _MAX_BRIEF:
        brief = brief[:_MAX_BRIEF]
    existing = [str(n) for n in (body.get("existing_names") or []) if str(n).strip()]

    return await run_in_threadpool(_design, brief, existing)


@router.get("/design/status")
async def design_status(_p: Principal = Depends(require_principal)) -> dict:
    """Whether Vance can design agents locally right now. The frontend uses this
    to disable the control with a clear reason rather than a dead button."""
    from app.services.providers.ollama_provider import status as _oll_status
    oll = _oll_status()
    return {
        "available": bool(oll.get("available")),
        "provider": "ollama",
        "reason": None if oll.get("available") else "no_local_model",
    }
