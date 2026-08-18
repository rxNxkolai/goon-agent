"""Playbooks, installable, visible templates for the autonomous vision.

A Playbook bundles everything Vance needs to take on a real, ongoing job:
a trigger spec, OPTIONAL connectors (a fast path, never required), a
connectorless path (a computer-use agent driving the app/site through the
browser), a workforce plan (the sub-agents Vance would spin up), the boundary
scope it must respect, example steps, and the honest list of what it still
needs (a funded model, user OAuth, etc.).

Honesty posture (non-negotiable):
  * Connectors are an OPTIONAL fast path. Every playbook also states a
    ``connectorless_path`` so the vision never *requires* a connector.
  * Payments are HARD-BLOCKED by design. The coffee-restock playbook DRAFTS a
    restock order and logs it; it never pays. ``boundary_scope`` says so.
  * Installing a playbook does NOT start anything running. It creates a PAUSED,
    dry-run trigger and returns the plan plus the honest ``needs`` list. Enable
    + fund a model to actually run.

Trigger creation degrades gracefully: if ``app.services.triggers.TriggerStore``
is not available at runtime, install still returns the full plan (with a
``trigger_id`` of None and a note explaining the trigger layer is not wired).
The seeded catalog is in-memory + read-only; there is nothing secret to persist.
"""

from __future__ import annotations

import threading
from dataclasses import dataclass, field
from typing import Any


@dataclass
class Playbook:
    id: str
    title: str
    summary: str
    trigger_spec: dict[str, Any]
    connectors_optional: list[str]
    connectorless_path: str
    workforce_plan: list[dict[str, str]]
    boundary_scope: list[str]
    example_steps: list[str]
    needs: list[str] = field(default_factory=list)

    def public(self) -> dict[str, Any]:
        return {
            "id": self.id,
            "title": self.title,
            "summary": self.summary,
            "trigger_spec": dict(self.trigger_spec),
            "connectors_optional": list(self.connectors_optional),
            "connectorless_path": self.connectorless_path,
            "workforce_plan": [dict(r) for r in self.workforce_plan],
            "boundary_scope": list(self.boundary_scope),
            "example_steps": list(self.example_steps),
            "needs": list(self.needs),
        }


def _seed() -> dict[str, Playbook]:
    """The three starter playbooks. Each is expressible WITH or WITHOUT a
    connector; connectors are only ever a fast path."""
    return {p.id: p for p in (
        Playbook(
            id="school-assistant",
            title="School assistant",
            summary=("Watches Google Classroom, plans and drafts assignments, "
                     "and builds study tools. Drafts only: never submits work "
                     "without your approval."),
            trigger_spec={
                "kind": "watch",
                "source": "google_classroom",
                "poll": "hourly",
                "on": "new_or_updated_coursework",
            },
            connectors_optional=["google_classroom", "google_drive"],
            connectorless_path=(
                "A computer-use agent (browser-use / OpenClaw) signs into "
                "Classroom in the browser and reads coursework directly. No API "
                "connector is required, it just makes the read faster and tidier."
            ),
            workforce_plan=[
                {"role": "watcher",
                 "goal": "Notice new or changed coursework and due dates."},
                {"role": "planner",
                 "goal": "Break each assignment into a reviewable plan with a timeline."},
                {"role": "drafter",
                 "goal": "Draft the work as a starting point for the student to edit."},
                {"role": "tool-builder",
                 "goal": "Build study tools: flashcards, a quiz, a revision sheet."},
            ],
            boundary_scope=[
                "never_submit_work_without_approval",
                "draft_only",
                "no_payments",
                "safe_text_only_unattended",
            ],
            example_steps=[
                "Detect a new assignment posted in Classroom.",
                "Draft a plan: what to read, what to write, a suggested timeline.",
                "Draft the assignment as an editable starting point.",
                "Build flashcards and a short practice quiz from the material.",
                "Wait for your review before anything is submitted.",
            ],
            needs=["funded model",
                   "Google sign-in (connector) OR a browser session for the "
                   "connectorless path"],
        ),
        Playbook(
            id="executive-assistant",
            title="Executive assistant",
            summary=("Always-on help with your inbox, calendar, documents, and "
                     "filing, inside boundaries you set. Drafts and proposes: "
                     "never sends or files without your approval."),
            trigger_spec={
                "kind": "watch",
                "source": "inbox_calendar",
                "poll": "every_15m",
                "on": "new_message_or_event",
            },
            connectors_optional=["gmail", "google_calendar", "google_drive"],
            connectorless_path=(
                "A computer-use agent drives Gmail, Calendar, and Docs through "
                "the browser. Connectors are an optional fast path, not a "
                "requirement."
            ),
            workforce_plan=[
                {"role": "triage",
                 "goal": "Sort incoming mail and events by importance and urgency."},
                {"role": "drafter",
                 "goal": "Draft replies and calendar holds for your approval."},
                {"role": "filer",
                 "goal": "Propose where documents should be filed; never moves without approval."},
                {"role": "summarizer",
                 "goal": "Produce a short daily brief of what needs your attention."},
            ],
            boundary_scope=[
                "never_send_without_approval",
                "never_file_or_move_without_approval",
                "no_payments",
                "respect_quiet_hours",
                "safe_text_only_unattended",
            ],
            example_steps=[
                "Triage new mail and flag what needs you.",
                "Draft replies for the messages you choose.",
                "Propose calendar holds for follow-ups.",
                "Suggest a filing location for new documents.",
                "Send the daily brief; wait for approval before any send or file.",
            ],
            needs=["funded model",
                   "Google sign-in (connector) OR a browser session for the "
                   "connectorless path",
                   "your boundaries: quiet hours, who may be contacted"],
        ),
        Playbook(
            id="coffee-restock",
            title="Coffee shop restock",
            summary=("Watches inventory (or a camera) and, when stock is low, "
                     "drafts a restock order against a budget and logs it to a "
                     "sheet. Payment policy is pending, so it never pays: it "
                     "drafts the order for a human to place."),
            trigger_spec={
                "kind": "threshold",
                "source": "inventory_or_camera",
                "poll": "daily",
                "on": "stock_below_reorder_point",
            },
            connectors_optional=["inventory_sheet", "supplier_catalog"],
            connectorless_path=(
                "A computer-use agent reads the inventory sheet and supplier "
                "catalog in the browser, then writes the draft order back to a "
                "sheet. No payment connector exists by design."
            ),
            workforce_plan=[
                {"role": "monitor",
                 "goal": "Watch stock levels against reorder points."},
                {"role": "buyer",
                 "goal": "Draft a restock order that fits the budget, picking quantities."},
                {"role": "bookkeeper",
                 "goal": "Log the drafted order to a sheet for a human to place."},
            ],
            boundary_scope=[
                "payment_policy_pending",
                "drafts_order_only",
                "never_pays",
                "stay_within_budget",
                "logs_to_sheet_for_human",
            ],
            example_steps=[
                "Detect that beans and oat milk dropped below the reorder point.",
                "Draft a restock order sized to the weekly budget.",
                "Log the draft order to the restock sheet.",
                "Notify the owner that a draft order is ready to place.",
                "Stop. Payment is hard-blocked: a human places and pays the order.",
            ],
            needs=["funded model",
                   "an inventory source: a sheet (connector) OR a browser "
                   "session for the connectorless path",
                   "a budget figure",
                   "payment policy (pending by design: Vance never pays)"],
        ),
        Playbook(
            id="workforce-builder",
            title="Workforce builder",
            summary=("Describe something you want built and Vance staffs a "
                     "small agent team that plans, splits the roles, builds "
                     "it, and hands you a runnable artifact with a receipt. "
                     "The flagship on-demand demo (W3)."),
            trigger_spec={
                "kind": "manual",
                "source": "workspace_prompt",
                "poll": "on_demand",
                "on": "user_asks_for_a_build",
            },
            connectors_optional=[],
            connectorless_path=(
                "Fully connectorless: the team plans deterministically and "
                "writes the deliverable with the configured model (local "
                "Ollama or a BYOK cloud key), assembling a self-contained "
                "artifact on disk."
            ),
            workforce_plan=[
                {"role": "planner",
                 "goal": "Turn the ask into a build plan with clear roles."},
                {"role": "builder",
                 "goal": "Write the code or content for each part of the plan."},
                {"role": "assembler",
                 "goal": "Assemble one runnable, self-contained deliverable."},
                {"role": "verifier",
                 "goal": "Check the deliverable opens and runs; note anything rough."},
            ],
            boundary_scope=[
                "writes_only_to_the_sandboxed_deliverables_folder",
                "no_payments",
                "no_sends",
                "honest_needs_model_state_when_no_model",
            ],
            example_steps=[
                "You ask: build me a working pomodoro timer page.",
                "The planner splits the work and staffs the team.",
                "Builders write the pieces; the assembler produces index.html.",
                "The verifier opens the artifact and checks it runs.",
                "You get the artifact path and the receipt with cost.",
            ],
            needs=["a model: local Ollama works, a BYOK cloud key is better"],
        ),
    )}


class PlaybookStore:
    """In-memory catalog of seeded playbooks + install/uninstall against the
    trigger layer (which it imports lazily and degrades from gracefully)."""

    def __init__(self) -> None:
        self._lock = threading.RLock()
        self._playbooks: dict[str, Playbook] = _seed()
        # playbook_id + user_id -> trigger_id (so uninstall can find it).
        self._installs: dict[str, str] = {}

    # --- catalog --------------------------------------------------------
    def list(self) -> list[Playbook]:
        with self._lock:
            return list(self._playbooks.values())

    def get(self, playbook_id: str) -> Playbook | None:
        with self._lock:
            return self._playbooks.get(playbook_id)

    @staticmethod
    def _install_key(playbook_id: str, user_id: str) -> str:
        return f"{playbook_id}::{user_id}"

    # --- trigger layer (optional, degrades gracefully) ------------------
    @staticmethod
    def _trigger_store() -> Any | None:
        """Resolve TriggerStore if the triggers service is present, else None.

        The triggers layer may not be wired yet. We never hard-depend on it:
        install still returns the full plan when it is missing."""
        try:
            from app.services.triggers import TriggerStore  # type: ignore
        except Exception:  # noqa: BLE001, module may not exist this sprint
            return None
        try:
            # Prefer a module-level singleton if the service exposes one.
            from app.services import triggers as _t  # type: ignore
            for name in ("TRIGGERS", "TRIGGER_STORE", "STORE"):
                inst = getattr(_t, name, None)
                if inst is not None:
                    return inst
            return TriggerStore()
        except Exception:  # noqa: BLE001
            return None

    # --- install / uninstall -------------------------------------------
    def install(self, playbook_id: str, user_id: str = "local") -> dict[str, Any]:
        """Create a PAUSED, dry-run trigger for this playbook (if the trigger
        layer is available) and return the plan. Installing starts nothing."""
        pb = self.get(playbook_id)
        if pb is None:
            return {"installed": False, "reason": "not_found",
                    "playbook_id": playbook_id}

        trigger_id: str | None = None
        trigger_note = ""
        store = self._trigger_store()
        if store is not None:
            try:
                trig = store.create(
                    name=pb.title,
                    spec=dict(pb.trigger_spec),
                    paused=True,
                    dry_run=True,
                    user_id=user_id,
                    source=f"playbook:{pb.id}",
                )
                # The store may return an object with .id or a dict/string.
                trigger_id = (getattr(trig, "id", None)
                              or (trig.get("id") if isinstance(trig, dict) else None)
                              or (trig if isinstance(trig, str) else None))
            except Exception:  # noqa: BLE001, degrade, never fail the install
                trigger_id = None
                trigger_note = "trigger layer present but create failed; plan returned"
        else:
            trigger_note = ("trigger layer not wired yet; plan returned without a "
                            "live trigger")

        if trigger_id is not None:
            with self._lock:
                self._installs[self._install_key(pb.id, user_id)] = trigger_id

        missing = self._missing_connectors(pb)
        note = ("installed paused in dry-run; enable + fund a model to run")
        if trigger_note:
            note = f"{note} ({trigger_note})"
        return {
            "installed": True,
            "playbook_id": pb.id,
            "trigger_id": trigger_id,
            "paused": True,
            "dry_run": True,
            "needs": list(pb.needs),
            "missing_connectors": missing,
            "connectorless_path": pb.connectorless_path,
            "boundary_scope": list(pb.boundary_scope),
            "note": note,
        }

    def uninstall(self, playbook_id: str, user_id: str = "local") -> dict[str, Any]:
        """Remove the trigger created by install (if any)."""
        pb = self.get(playbook_id)
        if pb is None:
            return {"uninstalled": False, "reason": "not_found",
                    "playbook_id": playbook_id}
        key = self._install_key(playbook_id, user_id)
        with self._lock:
            trigger_id = self._installs.pop(key, None)
        removed = False
        if trigger_id is not None:
            store = self._trigger_store()
            if store is not None:
                try:
                    removed = bool(store.delete(trigger_id))
                except Exception:  # noqa: BLE001
                    removed = False
        return {
            "uninstalled": True,
            "playbook_id": pb.id,
            "trigger_id": trigger_id,
            "trigger_removed": removed,
            "note": ("trigger removed" if removed else
                     "no live trigger was attached (plan-only install)"),
        }

    @staticmethod
    def _missing_connectors(pb: Playbook) -> list[str]:
        """Which optional connectors are not configured. We cannot detect real
        OAuth wiring this sprint, so every optional connector is reported as
        not-yet-configured. This is honest: a connector is only ever an
        optional fast path, and the connectorless path always exists."""
        return list(pb.connectors_optional)

    def status(self) -> dict[str, Any]:
        with self._lock:
            return {
                "ok": True,
                "count": len(self._playbooks),
                "ids": list(self._playbooks.keys()),
                "installs": len(self._installs),
                "trigger_layer": ("wired" if self._trigger_store() is not None
                                  else "not_wired"),
                "note": ("connectors are an optional fast path; every playbook "
                         "also has a connectorless computer-use path; payments "
                         "are hard-blocked"),
            }


PLAYBOOKS = PlaybookStore()
