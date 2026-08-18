"""Tool Forge schemas.

A `ForgeTool` is a tool Vance (or the user) authored. The registry and its
governance are real and persisted; RUNNING a tool is gated (it can only run
through an available OpenClaw exec runtime, never in-process). Status is
honest: draft / registered / disabled.
"""

from __future__ import annotations

from typing import Any

from pydantic import BaseModel, Field

ToolStatus = ("draft", "registered", "disabled")
ToolLanguage = ("python", "node")


class ForgeTool(BaseModel):
    id: str
    name: str
    description: str = ""
    input_schema: dict[str, Any] = Field(default_factory=dict)
    language: str = "python"          # python | node
    code: str = ""
    status: str = "draft"             # draft | registered | disabled
    created_by: str = "local"
    created_at: float = 0.0


class CreateForgeTool(BaseModel):
    name: str
    description: str = ""
    input_schema: dict[str, Any] = Field(default_factory=dict)
    language: str = "python"
    code: str = ""


class PatchForgeTool(BaseModel):
    name: str | None = None
    description: str | None = None
    input_schema: dict[str, Any] | None = None
    language: str | None = None
    code: str | None = None


class RunForgeTool(BaseModel):
    args: dict[str, Any] = Field(default_factory=dict)
