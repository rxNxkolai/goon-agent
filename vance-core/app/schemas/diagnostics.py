"""Typed shape for the additive `token_optimization` diagnostics block.

Kept as a thin model so the diagnostics route emits a stable shape. No
secrets, no raw prompts with user data — only status/aggregate numbers.
"""

from __future__ import annotations

from typing import Any

from pydantic import BaseModel, Field


class TokenOptimizationDiag(BaseModel):
    enabled: bool = True
    model_router: dict[str, Any] = Field(default_factory=dict)
    budgets_enabled: bool = True
    budget_guard: dict[str, Any] = Field(default_factory=dict)
    cost_tracker: dict[str, Any] = Field(default_factory=dict)
    prompt_templates: dict[str, Any] = Field(default_factory=dict)
    context_compressor: dict[str, Any] = Field(default_factory=dict)
    tool_output_limiter: dict[str, Any] = Field(default_factory=dict)
    estimated_session_cost_usd: float = 0.0
    estimated: bool = True
    last_budget_warnings: list[dict[str, Any]] = Field(default_factory=list)
    last_budget_exceeded: list[dict[str, Any]] = Field(default_factory=list)
