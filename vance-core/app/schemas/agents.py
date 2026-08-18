"""Agent registry schema + the 6 baseline Vance agents.

`BackendAgent` is the exact shape ghost-desktop's `useAgents`/`agentsApi`
expects (VANCE_CORE_API_CONTRACT §6). This is a baseline runtime registry
only — NOT multi-agent orchestration (that is a later phase). Each agent
carries a risk/spending policy and a token-budget tier so later phases can
enforce them.
"""

from __future__ import annotations

import time
from typing import Any

from pydantic import BaseModel, Field

_DEFAULT_PERMS = {
    "can_read_email": False,
    "can_send_email": False,
    "can_open_apps": True,
    "can_browse_web": True,
    "can_read_files": True,
    "can_write_files": False,
    "can_delete_files": False,
    "can_take_screenshots": True,
}


class BackendAgent(BaseModel):
    id: str
    user_id: str = "dev-user-id"
    name: str
    role: str
    description: str = ""
    avatar_glyph: str = "●"
    accent_hex: str = "#6C8CFF"
    status: str = "active"
    enabled: bool = True
    archived: bool = False
    is_default: bool = False
    tools_allowed: list[str] = Field(default_factory=list)
    # R15 — marketplace skill/plugin ids assigned to this agent. Separate from
    # tools_allowed (a fixed tool-family enum); these reference installable
    # skills/plugins the agent may use.
    assigned_skills: list[str] = Field(default_factory=list)
    permissions: dict[str, bool] = Field(default_factory=lambda: dict(_DEFAULT_PERMS))
    memory_scope: str = "project"
    model_preference: str = "auto"
    autonomy_level: str = "ASK_ALWAYS"
    spending_policy: dict[str, Any] = Field(
        default_factory=lambda: {
            "can_spend_money": False,
            "requires_approval": True,
            "per_task_limit_usd": 0.0,
            "monthly_limit_usd": 0.0,
            "merchant_allowlist": [],
            "blocked_categories": ["payment", "crypto"],
            "receipt_required": True,
            "human_approval_required": True,
        }
    )
    system_instructions: str | None = None
    created_at: float = Field(default_factory=time.time)
    updated_at: float = Field(default_factory=time.time)
    # Vance runtime extras (non-breaking additive fields).
    allowed_modes: list[str] = Field(
        default_factory=lambda: ["ASK_ALWAYS", "AUTO_SAFE"]
    )
    risk_policy: str = "safe_only"
    model_tier: str = "T1"
    token_budget: int = 100_000


def _agent(
    aid: str,
    name: str,
    role: str,
    glyph: str,
    accent: str,
    desc: str,
    tools: list[str],
    *,
    is_default: bool = False,
    risk_policy: str = "safe_only",
    model_tier: str = "T1",
    modes: list[str] | None = None,
) -> BackendAgent:
    return BackendAgent(
        id=aid,
        name=name,
        role=role,
        avatar_glyph=glyph,
        accent_hex=accent,
        description=desc,
        tools_allowed=tools,
        is_default=is_default,
        risk_policy=risk_policy,
        model_tier=model_tier,
        allowed_modes=modes or ["ASK_ALWAYS", "AUTO_SAFE"],
    )


def seed_agents() -> list[BackendAgent]:
    """The 6 baseline Vance agents (frontend seeds when /agents is empty)."""
    return [
        _agent(
            "vance",
            "Vance",
            "Generalist orchestrator",
            "◆",
            "#6C8CFF",
            "Primary assistant. Plans tasks, routes work, asks before risky actions.",
            ["browser", "files_read", "open_app", "web_search", "screenshot"],
            is_default=True,
            risk_policy="ask_medium",
            model_tier="T2",
            modes=["ASK_ALWAYS", "AUTO_SAFE", "AUTO_MEDIUM"],
        ),
        _agent(
            "iris",
            "Iris",
            "Research & web",
            "○",
            "#54D2A0",
            "Web research, price comparison, source gathering. No purchases.",
            ["browser", "web_search", "web_fetch", "screenshot", "files_read"],
            risk_policy="safe_only",
            model_tier="T1",
        ),
        _agent(
            "atlas",
            "Atlas",
            "Files & desktop",
            "▣",
            "#F2B65A",
            "Local file reading and opening desktop apps (e.g. Notepad).",
            ["files_read", "files_write", "open_app", "screenshot"],
            risk_policy="ask_medium",
            model_tier="T1",
            modes=["ASK_ALWAYS", "AUTO_SAFE", "AUTO_MEDIUM"],
        ),
        _agent(
            "rex",
            "Rex",
            "Shell (guarded)",
            "▶",
            "#E06C75",
            "Guarded shell/exec. Every command is approval-gated.",
            ["shell_guarded", "files_read"],
            risk_policy="always_ask",
            model_tier="T2",
            modes=["ASK_ALWAYS"],
        ),
        _agent(
            "echo",
            "Echo",
            "Comms drafting",
            "✎",
            "#C678DD",
            "Drafts email/calendar. Draft-first: never sends without approval.",
            ["gmail_create_draft", "calendar_draft", "web_search"],
            risk_policy="draft_only",
            model_tier="T1",
        ),
        _agent(
            "mira",
            "Mira",
            "Planner",
            "✦",
            "#56B6C2",
            "Breaks goals into reviewable plans. Plans only, no execution.",
            ["web_search", "files_read"],
            risk_policy="plan_only",
            model_tier="T1",
        ),
    ]
