"""Workforce orchestration, Vance spinning up a team of sub-agents.

PLANNING IS DETERMINISTIC (no model needed). `plan(objective)` decomposes an
objective into a set of ROLES using a fixed template that maps to the existing
Vance agent roles (research / operator / writer / inbox / calendar / planner).
The role keywords picked depend only on the objective text, so the same
objective always yields the same plan.

RUNNING a role needs a funded model or an OpenClaw runtime. Until one runs a
role, its status is honest: a role mapped to an agent is "planned"; a role with
no resolvable agent (or when no runtime is reachable) is "needs_model". This
service NEVER claims a role ran. `advance` / `cancel` only move status; there is
no in-service executor.

Safety posture mirrors the scheduler/sandbox: no payment, no real sends, no
messaging. Real unattended actions defer to approval. This module only plans +
tracks state; it performs no actions.

Persistence: a small JSON file (VANCE_WORKFORCE_STORE, default
app/storage/workforce.json) so dev teams survive restart. Tests point it at a
temp file. No secrets are stored (objectives are user-authored text).
"""

from __future__ import annotations

import json
import os
import time
import uuid
from dataclasses import dataclass, field, asdict
from threading import Lock


def _store_path() -> str:
    env = os.environ.get("VANCE_WORKFORCE_STORE", "").strip()
    if env:
        return env
    here = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))  # app/
    return os.path.join(here, "storage", "workforce.json")


# Deterministic role template. Each entry: (agent_id, role label, keyword cues,
# goal phrasing). The planner always includes the planner+research+writer spine
# and adds operator/inbox/calendar roles only when the objective text cues them.
# agent_id values match seed_agents() in app/schemas/agents.py.
_SPINE = [
    ("mira", "planner", "Break the objective into reviewable, ordered steps."),
    ("iris", "research", "Gather sources and facts the work depends on. No purchases."),
    ("echo", "writer", "Draft the deliverable text. Draft-first: nothing is sent."),
]

# (agent_id, role, cue-keywords, goal)
_OPTIONAL = [
    ("echo", "inbox",
     ("email", "inbox", "message", "reply", "respond"),
     "Triage relevant messages and draft replies. Never sends without approval."),
    ("echo", "calendar",
     ("calendar", "schedule", "meeting", "event", "appointment", "remind"),
     "Draft calendar entries for review. Never creates invites unattended."),
    ("atlas", "operator",
     ("file", "open", "app", "download", "organize", "rename", "folder",
      "watch", "monitor", "inventory", "order", "restock", "classroom",
      "site", "website", "browse", "fill"),
     "Operate apps/sites and files within boundaries. Risky steps defer to approval."),
]


@dataclass
class TeamRole:
    role: str
    goal: str
    agent_id: str | None = None
    status: str = "planned"          # planned | needs_model | running | done | blocked
    # The real text a model produced for this role. Empty until a model runs it.
    # Never populated unless an actual model call returned content (no fakes).
    output: str = ""

    def public(self) -> dict:
        return asdict(self)


@dataclass
class Team:
    objective: str
    roles: list[TeamRole] = field(default_factory=list)
    status: str = "planned"          # planned | needs_model | running | done | cancelled
    id: str = field(default_factory=lambda: f"team_{uuid.uuid4().hex[:12]}")
    created_at: float = field(default_factory=time.time)
    note: str = ""
    # Real file artifacts written by the executor to the workspace dir, each
    # {name, path, bytes}. Empty until execution genuinely produces a file.
    deliverables: list[dict] = field(default_factory=list)

    def public(self) -> dict:
        # asdict recurses into the TeamRole dataclasses already.
        return asdict(self)


# Honest note attached to every freshly planned team so the UI never implies
# work has run.
_PLAN_NOTE = (
    "Plan is deterministic and ran no model. Roles stay planned/needs_model "
    "until a funded model or OpenClaw runtime executes them. No payment, no "
    "real sends, no messaging; risky steps defer to approval."
)


def _runtime_available() -> bool:
    """True only if an OpenClaw exec runtime is actually reachable. Honest by
    default: when the runtime is disabled or not live, returns False so roles
    are marked needs_model rather than implying they can run."""
    try:
        from app.config import _truthy
        if _truthy("VANCE_DISABLE_OPENCLAW"):
            return False
        from app.services.runtime import STATE
        return STATE.openclaw.status == "live"
    except Exception:  # noqa: BLE001, availability check must never raise
        return False


def plan(objective: str) -> list[TeamRole]:
    """Deterministically decompose an objective into roles. No model is called.

    Always returns the planner/research/writer spine, then adds operator/inbox/
    calendar roles when the objective text cues them. Role status is honest:
    a role keeps "planned" only if its agent is resolvable AND a runtime is
    reachable; otherwise it is "needs_model".
    """
    text = (objective or "").lower()
    runtime = _runtime_available()

    def _status(agent_id: str | None) -> str:
        return "planned" if (agent_id and runtime) else "needs_model"

    roles: list[TeamRole] = []
    for agent_id, role, goal in _SPINE:
        roles.append(TeamRole(role=role, goal=goal, agent_id=agent_id,
                              status=_status(agent_id)))
    for agent_id, role, cues, goal in _OPTIONAL:
        if any(c in text for c in cues):
            roles.append(TeamRole(role=role, goal=goal, agent_id=agent_id,
                                  status=_status(agent_id)))
    return roles


class Workforce:
    """In-memory team registry with JSON persistence. Plans only, no executor."""

    def __init__(self) -> None:
        self._teams: dict[str, Team] = {}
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
                        raw_roles = raw.pop("roles", [])
                        t = Team(**raw)
                        t.roles = [TeamRole(**r) for r in raw_roles]
                        self._teams[t.id] = t
        except Exception as exc:  # noqa: BLE001
            self._load_error = type(exc).__name__
        self._loaded = True

    def _persist(self) -> None:
        path = _store_path()
        try:
            os.makedirs(os.path.dirname(path), exist_ok=True)
            with open(path, "w", encoding="utf-8") as fh:
                json.dump([self._serialize(t) for t in self._teams.values()],
                          fh, indent=2)
        except Exception:  # noqa: BLE001
            pass  # best-effort; dev persistence only

    @staticmethod
    def _serialize(t: Team) -> dict:
        d = asdict(t)
        return d

    # --- CRUD -----------------------------------------------------------
    def create(self, *, objective: str) -> Team:
        if not (objective or "").strip():
            raise ValueError("objective is required")
        roles = plan(objective.strip())
        # Team status is the honest aggregate: needs_model if every role does.
        status = "needs_model" if all(r.status == "needs_model" for r in roles) \
            else "planned"
        with self._lock:
            self._ensure_loaded()
            t = Team(objective=objective.strip(), roles=roles, status=status,
                     note=_PLAN_NOTE)
            self._teams[t.id] = t
            self._persist()
            return t

    def list(self) -> list[Team]:
        with self._lock:
            self._ensure_loaded()
            return sorted(self._teams.values(), key=lambda t: t.created_at,
                          reverse=True)

    def get(self, team_id: str) -> Team | None:
        with self._lock:
            self._ensure_loaded()
            return self._teams.get(team_id)

    def cancel(self, team_id: str) -> Team | None:
        """Cancel a team: mark it + every non-terminal role cancelled/blocked."""
        with self._lock:
            self._ensure_loaded()
            t = self._teams.get(team_id)
            if t is None:
                return None
            t.status = "cancelled"
            for r in t.roles:
                if r.status not in ("done",):
                    r.status = "blocked"
            self._persist()
            return t

    def advance(self, team_id: str, role: str, status: str) -> Team | None:
        """Move ONE role to a new honest status (used by a real runner once a
        model/runtime exists). Refuses unknown statuses. Recomputes the team
        aggregate. This service itself never runs a role, it only records
        state a caller obtained from a real execution."""
        valid = {"planned", "needs_model", "running", "done", "blocked"}
        if status not in valid:
            raise ValueError(f"status must be one of {sorted(valid)}")
        with self._lock:
            self._ensure_loaded()
            t = self._teams.get(team_id)
            if t is None:
                return None
            found = False
            for r in t.roles:
                if r.role == role:
                    r.status = status
                    found = True
            if not found:
                return None
            t.status = self._aggregate(t.roles)
            self._persist()
            return t

    @staticmethod
    def _aggregate(roles: list[TeamRole]) -> str:
        states = {r.status for r in roles}
        if not roles:
            return "planned"
        if states == {"done"}:
            return "done"
        if "running" in states:
            return "running"
        if states <= {"needs_model"}:
            return "needs_model"
        return "planned"

    def status(self) -> dict:
        with self._lock:
            self._ensure_loaded()
            return {
                "ok": self._load_error is None,
                "count": len(self._teams),
                "runtime_available": _runtime_available(),
                "deterministic_planning": True,
                "sandbox": ["no_payment", "no_real_sends", "no_messaging",
                            "approval_for_actions"],
                "store": os.path.basename(_store_path()),
                "load_error": self._load_error,
            }


WORKFORCE = Workforce()
