"""Memory inbox routes.

User-gated memory writes. Every memory candidate the runtime produces
sits in `pending` status until the user explicitly approves or rejects.
No automatic permanent memory write.
"""

from __future__ import annotations

from fastapi import APIRouter, Body, Depends
from fastapi.responses import JSONResponse

from app.auth import Principal, require_principal
from app.services.memory_inbox import MEMORY_INBOX

router = APIRouter(prefix="/api/v3/memory")


def _resolve_receipt(task_id: str | None):
    """Return the receipt for a task_id, or None. Honest about availability."""
    if not task_id:
        return None
    try:
        from app.services.receipt_builder import build_receipt
        from app.services.receipt_store import RECEIPT_STORE
        return build_receipt(task_id) or RECEIPT_STORE.get(task_id)
    except Exception:  # noqa: BLE001
        return None


def _with_source(item) -> dict:
    """Public memory item enriched with an HONEST source-linkage block.

    `known` is True only when the candidate carries a source task; `receipt_available`
    is resolved against the real receipt store — never asserted. Unknown-origin
    candidates are marked honestly (origin: 'unknown')."""
    pub = item.public()
    task_id = item.task_id
    receipt = _resolve_receipt(task_id)
    pub["source"] = {
        "known": bool(task_id),
        "origin": "task" if task_id else "unknown",
        "task_id": task_id,
        "receipt_id": item.receipt_id,
        "receipt_available": receipt is not None,
        "receipt_endpoint": (f"/api/v3/memory/{item.id}/receipt"
                             if receipt is not None else None),
    }
    return pub


@router.get("/pending")
async def list_pending(limit: int = 50,
                       _p: Principal = Depends(require_principal)) -> dict:
    items = [_with_source(i) for i in MEMORY_INBOX.pending(limit)]
    return {"count": len(items), "items": items}


@router.get("/all")
async def list_all(limit: int = 200,
                   _p: Principal = Depends(require_principal)) -> dict:
    items = [_with_source(i) for i in MEMORY_INBOX.all(limit)]
    return {"count": len(items), "items": items}


@router.get("/{item_id}/receipt")
async def memory_receipt(item_id: str,
                         _p: Principal = Depends(require_principal)):
    """The receipt for the source task of a memory candidate. Honest 404s:
    unknown item, no source task, or no receipt for that task."""
    item = MEMORY_INBOX.get(item_id)
    if item is None:
        return JSONResponse({"detail": "memory_item_not_found"}, status_code=404)
    if not item.task_id:
        return JSONResponse({"detail": "no_source_task", "origin": "unknown"},
                            status_code=404)
    receipt = _resolve_receipt(item.task_id)
    if receipt is None:
        return JSONResponse({"detail": "no_receipt_for_source_task",
                             "task_id": item.task_id}, status_code=404)
    return {"memory_id": item_id, "task_id": item.task_id, "receipt": receipt}


@router.get("/recall")
async def recall(q: str = "", limit: int = 5,
                 _p: Principal = Depends(require_principal)) -> dict:
    """Growing-memory recall. Flag-gated (VANCE_MEMORY_RECALL_ENABLED): with the
    flag off this returns an honest empty result. Never raises."""
    from app.services.memory_store import MEMORY_STORE
    return MEMORY_STORE.recall_at_task_start(q, limit=limit)


@router.get("/store/status")
async def store_status(_p: Principal = Depends(require_principal)) -> dict:
    from app.services.memory_store import MEMORY_STORE
    return MEMORY_STORE.status()


@router.get("/search")
async def memory_search(q: str = "", scope: str = "active", limit: int = 10,
                        _p: Principal = Depends(require_principal)) -> dict:
    """Search learned memories. scope ∈ active | archived | all. The 'what Vance
    learned' surface — direct query, not recall-gated."""
    from app.services.memory_store import MEMORY_STORE
    scope = scope if scope in ("active", "archived", "all") else "active"
    results = (MEMORY_STORE.recent(scope=scope, limit=limit) if not q.strip()
               else MEMORY_STORE.search(q, scope=scope, limit=limit))
    return {"scope": scope, "query": q, "results": results}


@router.get("/sessions/search")
async def sessions_search(q: str = "", mode: str = "discovery",
                          session_id: str = "", anchor_id: str = "",
                          window: int = 2, before: int = 5, after: int = 5,
                          limit: int = 10,
                          _p: Principal = Depends(require_principal)) -> dict:
    """Hermes-style session transcript recall (zero-LLM, lexical only).

    mode ∈ discovery | scroll | browse
      * discovery — FTS5 `q` → top sessions, each with a ±window context window.
      * scroll    — anchored window into `session_id` (around `anchor_id`).
      * browse    — most-recent sessions (no query), lineage-deduped.
    """
    from app.services.session_search import SESSION_TRANSCRIPTS
    mode = mode.lower().strip()
    if mode not in ("discovery", "scroll", "browse"):
        mode = "discovery"
    if mode == "scroll":
        result = SESSION_TRANSCRIPTS.scroll(
            session_id, anchor_id=anchor_id or None, before=before, after=after)
        return {"mode": "scroll", "result": result}
    if mode == "browse":
        return {"mode": "browse", "query": "",
                "results": SESSION_TRANSCRIPTS.browse(limit=limit)}
    return {"mode": "discovery", "query": q,
            "results": SESSION_TRANSCRIPTS.discovery(q, window=window, limit=limit)}


@router.get("/sessions/status")
async def sessions_status(_p: Principal = Depends(require_principal)) -> dict:
    from app.services.session_search import SESSION_TRANSCRIPTS
    return SESSION_TRANSCRIPTS.status()


@router.post("/curate")
async def memory_curate(body: dict = Body(default={}),
                        _p: Principal = Depends(require_principal)) -> dict:
    """Run a VanceCurator sweep — archive-not-delete stale + de-duplicate exact
    copies; pinned memories are never touched. Idempotent, safe to re-run."""
    import os
    from app.services.memory_store import MEMORY_STORE
    days = float((body or {}).get("archive_after_days")
                 or os.environ.get("VANCE_MEMORY_ARCHIVE_AFTER_DAYS", "90"))
    return MEMORY_STORE.sweep(archive_after_days=days)


@router.post("/{item_id}/pin")
async def memory_pin(item_id: str, body: dict = Body(default={}),
                     _p: Principal = Depends(require_principal)):
    """Pin/unpin a learned memory (pinned bypasses archival + curator)."""
    from app.services.memory_store import MEMORY_STORE
    pinned = bool((body or {}).get("pinned", True))
    ok = MEMORY_STORE.pin(item_id, pinned)
    if not ok:
        return JSONResponse({"detail": "memory_not_found"}, status_code=404)
    return {"ok": True, "id": item_id, "pinned": pinned}


@router.post("/{item_id}/approve")
async def approve(item_id: str, body: dict = Body(default={}),
                  _p: Principal = Depends(require_principal)):
    reason = (body or {}).get("reason", "")
    item = MEMORY_INBOX.approve(item_id, reason=reason)
    if item is None:
        return JSONResponse({"detail": "not_found_or_not_pending"}, status_code=404)
    # Growing memory: an APPROVED candidate is indexed into the durable recall
    # store with its source linkage. Best-effort — never blocks the approval.
    indexed_id = None
    try:
        from app.services.memory_store import MEMORY_STORE
        indexed_id = MEMORY_STORE.add(
            item.content, task_id=item.task_id, receipt_id=item.receipt_id,
            source="approved", kind=item.kind,
            pinned=bool((item.metadata or {}).get("pinned")))
    except Exception:  # noqa: BLE001
        indexed_id = None
    return {"ok": True, "item": item.public(), "indexed_memory_id": indexed_id}


@router.post("/{item_id}/reject")
async def reject(item_id: str, body: dict = Body(default={}),
                 _p: Principal = Depends(require_principal)):
    reason = (body or {}).get("reason", "")
    item = MEMORY_INBOX.reject(item_id, reason=reason)
    if item is None:
        return JSONResponse({"detail": "not_found_or_not_pending"}, status_code=404)
    return {"ok": True, "item": item.public()}


@router.post("/stage")
async def stage(body: dict = Body(...),
                principal: Principal = Depends(require_principal)) -> dict:
    """Dev-mode staging endpoint — promotes a candidate to pending status
    without an agent run. Used by tests and the desktop dev shell to seed
    the inbox; production memory candidates come from task event hooks.
    """
    content = (body or {}).get("content", "")
    if not content.strip():
        return JSONResponse({"detail": "content_required"}, status_code=400)
    item = MEMORY_INBOX.stage(
        content=content,
        task_id=(body or {}).get("task_id"),
        receipt_id=(body or {}).get("receipt_id"),
        user_id=principal.user_id,
        kind=(body or {}).get("kind", "fact"),
        risk_level=(body or {}).get("risk_level", "low"),
        metadata=(body or {}).get("metadata") or {},
    )
    return {"ok": True, "item": item.public()}
