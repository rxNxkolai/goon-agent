"""Playbook schemas, the response shapes for /api/v3/playbooks.

These mirror ``app.services.playbooks.Playbook.public()`` so the desktop has a
typed contract. Connectors are always optional (a fast path); a
``connectorless_path`` is always present so the vision never requires a
connector. Install responses are honest about what is still needed.
"""

from __future__ import annotations

from typing import Any

from pydantic import BaseModel, Field


class WorkforceRole(BaseModel):
    role: str
    goal: str


class PlaybookOut(BaseModel):
    id: str
    title: str
    summary: str
    trigger_spec: dict[str, Any] = Field(default_factory=dict)
    connectors_optional: list[str] = Field(default_factory=list)
    connectorless_path: str = ""
    workforce_plan: list[WorkforceRole] = Field(default_factory=list)
    boundary_scope: list[str] = Field(default_factory=list)
    example_steps: list[str] = Field(default_factory=list)
    needs: list[str] = Field(default_factory=list)


class PlaybookListOut(BaseModel):
    count: int
    playbooks: list[PlaybookOut] = Field(default_factory=list)


class InstallOut(BaseModel):
    installed: bool
    playbook_id: str
    trigger_id: str | None = None
    paused: bool = True
    dry_run: bool = True
    needs: list[str] = Field(default_factory=list)
    missing_connectors: list[str] = Field(default_factory=list)
    connectorless_path: str = ""
    boundary_scope: list[str] = Field(default_factory=list)
    note: str = ""


class UninstallOut(BaseModel):
    uninstalled: bool
    playbook_id: str
    trigger_id: str | None = None
    trigger_removed: bool = False
    note: str = ""
