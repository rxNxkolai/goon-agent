"""Workforce orchestration schemas.

A `Team` is Vance decomposing an objective into a set of sub-agent ROLES.
Planning is deterministic (no model needed): a template maps an objective into
the existing Vance agent roles (research / operator / writer / inbox /
calendar / planner). Until a funded model or OpenClaw runtime actually runs a
role, its status is honest: "planned" or "needs_model", never "done".
"""

from __future__ import annotations

from pydantic import BaseModel, Field

# Honest lifecycle for a role. A role only becomes "running"/"done" when a real
# model/runtime executes it; deterministic planning can only ever emit the
# pre-run states.
RoleStatus = ("planned", "needs_model", "running", "done", "blocked")
TeamStatus = ("planned", "needs_model", "running", "done", "cancelled")


class TeamRole(BaseModel):
    role: str
    goal: str
    agent_id: str | None = None       # maps to an existing BackendAgent id when known
    status: str = "planned"           # see RoleStatus


class Team(BaseModel):
    id: str
    objective: str
    roles: list[TeamRole] = Field(default_factory=list)
    status: str = "planned"           # see TeamStatus
    created_at: float = 0.0
    # Honest note surfaced to the UI so it never implies work has run.
    note: str = ""


class CreateTeam(BaseModel):
    objective: str
