# Docs index

Start at [README.md](../README.md) (project overview and run commands) and [ARCHITECTURE.md](../ARCHITECTURE.md) (system design).

---

## dev/

Agent workflow, test commands, and context files for AI-assisted development.

- [AGENT_HANDOFF.md](dev/AGENT_HANDOFF.md): current work state and handoff notes between sessions.
- [AGENT_WORKFLOW.md](dev/AGENT_WORKFLOW.md): multi-agent coordination workflow (Codex + Claude pattern).
- [TASK_QUEUE.md](dev/TASK_QUEUE.md): current task queue and sprint priorities.
- [TEST_COMMANDS.md](dev/TEST_COMMANDS.md): all test, smoke-eval, and build commands.
- [CODEx_BOOT_CONTEXT.md](dev/CODEx_BOOT_CONTEXT.md): Codex session boot context.
- [GHOST_CONTEXT_PACK.md](dev/GHOST_CONTEXT_PACK.md): compressed codebase context for new agent sessions.
- [GHOST_DEV_COUNCIL.md](dev/GHOST_DEV_COUNCIL.md): multi-agent council protocol and roles.

---

## internal/

Build plans, specs, and alignment documents. These informed the current implementation.

- [EXECUTION_PLAN.md](internal/EXECUTION_PLAN.md): sprint execution plan.
- [BACKEND_HANDOFF_2026-05-15.md](internal/BACKEND_HANDOFF_2026-05-15.md): backend audit and handoff from the pre-Sprint-11 state.
- [VANCE_CORE_REBUILD_PLAN.md](internal/VANCE_CORE_REBUILD_PLAN.md): the plan that produced the current vance-core architecture.
- [VANCE_VISION_ALIGNMENT_REVIEW.md](internal/VANCE_VISION_ALIGNMENT_REVIEW.md): vision vs. implementation alignment review.
- [SAFETY_AND_APPROVAL_SPEC.md](internal/SAFETY_AND_APPROVAL_SPEC.md): approval system and safety model specification.
- [TOKEN_OPTIMIZATION_PLAN.md](internal/TOKEN_OPTIMIZATION_PLAN.md): token and cost optimization strategy.
- [OPENCLAW_CAPABILITY_MAP.md](internal/OPENCLAW_CAPABILITY_MAP.md): what the OpenClaw runtime can and cannot do.
- [HERMES_CORE_LEVERAGE_PLAN.md](internal/HERMES_CORE_LEVERAGE_PLAN.md): which Hermes patterns Vance adapts (patterns only, not vendored code).

---

## product/

Authoritative product and API specifications.

- [VANCE_CORE_API_CONTRACT.md](product/VANCE_CORE_API_CONTRACT.md): the full REST and SSE API contract that vance-core must serve and ghost-desktop depends on.
- [MODES_AND_PROVIDER_ABSTRACTION.md](product/MODES_AND_PROVIDER_ABSTRACTION.md): Simple/Dev/Your-Own mode design and provider abstraction interface.
- [FRONTEND_BACKEND_COMPATIBILITY_MATRIX.md](product/FRONTEND_BACKEND_COMPATIBILITY_MATRIX.md): frontend/backend version compatibility tracking.
- [feature_list.json](product/feature_list.json): machine-readable feature state list.

---

## archive/

Research, market analysis, and planning documents from earlier phases. Kept for reference.

- FABLE_MARKET_AND_FEATURE_RESEARCH.md
- FABLE_PRODUCT_TRUTH_AUDIT.md
- FABLE_RUNTIME_PROOF.md
- FABLE_VANCE_GAP_MATRIX.md
- FABLE_VANCE_MASTER_PLAN.md
- MARKET_UPDATE_RESEARCH.md
- TWITTER_MARKET_SIGNAL_REPORT.md
- RESEARCH.md
- PRODUCT_TRUTH_AUDIT.md
- OPEN_SOURCE_LEVERAGE_REPORT.md
- UI_UX_REBUILD_REVIEW.md
- INTERNAL_ALPHA_DEMO.md
- VANCE_FEASIBILITY_ARCHITECTURE_ROADMAP.md
- brand-rebrand/ (brand naming, visual identity, and redesign history)
