"""Scoped trust-rule endpoints ("trust this action").

Create/list/revoke standing approval rules. A rule auto-proceeds a browser
action ONLY inside its exact scope (domain + action class) and ONLY for safe,
reversible classes. Payment/checkout/login/credentials/destructive are NEVER
rule-able — the create endpoint refuses them (HTTP 400).
"""

from __future__ import annotations

from fastapi import APIRouter, Body, Depends
from fastapi.responses import JSONResponse

from app.auth import Principal, require_principal
from app.services.trust_rules import TRUST_RULES

router = APIRouter(prefix="/api/v3/trust")


@router.get("/status")
async def trust_status(_p: Principal = Depends(require_principal)) -> dict:
    return TRUST_RULES.status()


@router.get("/rules")
async def list_rules(_p: Principal = Depends(require_principal)) -> dict:
    return {"rules": TRUST_RULES.list()}


@router.post("/rules")
async def create_rule(body: dict = Body(...),
                      principal: Principal = Depends(require_principal)):
    domain = str((body or {}).get("domain", "")).strip()
    action_class = str((body or {}).get("action_class", "")).strip()
    if not domain or not action_class:
        return JSONResponse({"detail": "domain_and_action_class_required"}, status_code=400)
    rule = TRUST_RULES.add(
        domain, action_class,
        ttl_seconds=(body or {}).get("ttl_seconds"),
        max_uses=(body or {}).get("max_uses"),
        created_by=principal.user_id)
    if rule is None:
        return JSONResponse(
            {"detail": "not_ruleable",
             "reason": (f"'{action_class}' is not a trustable action class — "
                        "payment/login/credentials/destructive are never rule-able"),
             "ruleable_classes": sorted(__import__("app.services.trust_rules",
                                                   fromlist=["RULEABLE"]).RULEABLE)},
            status_code=400)
    return {"ok": True, "rule": rule.public()}


@router.delete("/rules/{rule_id}")
async def revoke_rule(rule_id: str, _p: Principal = Depends(require_principal)):
    if not TRUST_RULES.revoke(rule_id):
        return JSONResponse({"detail": "rule_not_found"}, status_code=404)
    return {"ok": True, "revoked": rule_id}
