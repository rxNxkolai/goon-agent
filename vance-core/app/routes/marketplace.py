"""Agent Skills Marketplace (curated catalog + install).

Serves a curated catalog of skills/tools/MCPs with author credit, description,
and source link (data/marketplace_catalog.json). For `skill`/`plugin` entries,
install downloads the repo zipball (no git dependency on the user's machine),
extracts it safely (zip-slip guarded), discovers every pack inside, and runs the
existing import pipeline (classify -> scan -> register) on each. `tool`/`mcp`
entries integrate via Settings or developer setup, so install returns an honest
"manual_integration" result rather than pretending.

House style: no em dashes. Honest by construction: never fakes an install.
"""

from __future__ import annotations

import io
import json
import re
import shutil
import urllib.request
import zipfile
from pathlib import Path
from typing import Any

from fastapi import APIRouter, Body, Depends
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import JSONResponse

from app.auth import Principal, require_principal
from app.services import skill_import

router = APIRouter(prefix="/api/v3/marketplace")

_CATALOG_PATH = Path(__file__).resolve().parent.parent / "data" / "marketplace_catalog.json"
_REF_RE = re.compile(r"^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$")
_INSTALLABLE = {"skill", "plugin"}
# Manifests that mark a directory as an importable pack.
_PACK_MARKERS = ("SKILL.md", "skill.md", ".mcp.json", "mcp.json", "plugin.json")
_SKIP_DIRS = {".git", "node_modules", "__pycache__", ".venv", "venv", "dist", "build"}
_MAX_PACKS = 300
_DL_TIMEOUT = 60
_MAX_ZIP_BYTES = 80 * 1024 * 1024  # 80 MB guard


def load_catalog() -> dict[str, Any]:
    try:
        return json.loads(_CATALOG_PATH.read_text(encoding="utf-8"))
    except FileNotFoundError:
        return {"version": 0, "items": []}
    except Exception:  # noqa: BLE001 - a malformed catalog must not 500 the app
        return {"version": 0, "items": [], "error": "catalog_parse_failed"}


def _entry(catalog: dict[str, Any], item_id: str) -> dict[str, Any] | None:
    for it in catalog.get("items", []):
        if it.get("id") == item_id:
            return it
    return None


@router.get("/catalog")
async def get_catalog(category: str | None = None,
                      _p: Principal = Depends(require_principal)) -> dict:
    cat = load_catalog()
    items = cat.get("items", [])
    if category:
        items = [i for i in items if i.get("category") == category]
    categories = sorted({i.get("category", "Other") for i in cat.get("items", [])})
    return {"version": cat.get("version", 0), "updated": cat.get("updated"),
            "count": len(items), "items": items, "categories": categories}


@router.get("/categories")
async def get_categories(_p: Principal = Depends(require_principal)) -> dict:
    cat = load_catalog()
    cats = sorted({i.get("category", "Other") for i in cat.get("items", [])})
    return {"categories": cats}


# --- Local library: the user's own ~/.claude skills + plugins ----------------
_CLAUDE_DIR = Path.home() / ".claude"
_LOCAL_SKIP = {"node_modules", ".git", "__pycache__"}
_MAX_LOCAL = 500


def _fm_field(fm: str, key: str) -> str:
    for line in fm.splitlines():
        s = line.strip()
        if s.lower().startswith(key + ":"):
            return s.split(":", 1)[1].strip().strip("\"'")
    return ""


def _skill_meta(md: Path) -> tuple[str, str]:
    try:
        raw = md.read_text(encoding="utf-8", errors="ignore")[:4000]
    except Exception:  # noqa: BLE001
        return ("", "")
    if raw.startswith("---"):
        end = raw.find("---", 3)
        fm = raw[3:end] if end > 0 else raw
        return (_fm_field(fm, "name"), _fm_field(fm, "description"))
    return ("", "")


def _plugin_meta(manifest: Path) -> tuple[str, str]:
    try:
        d = json.loads(manifest.read_text(encoding="utf-8", errors="ignore"))
        return (str(d.get("name", "")), str(d.get("description", "")))
    except Exception:  # noqa: BLE001
        return ("", "")


def _find_files(root: Path, filename: str, max_depth: int, cap: int) -> list[Path]:
    """Bounded walk that prunes noise dirs (avoids descending node_modules)."""
    out: list[Path] = []

    def walk(d: Path, depth: int) -> None:
        if depth > max_depth or len(out) >= cap:
            return
        try:
            entries = list(d.iterdir())
        except Exception:  # noqa: BLE001
            return
        for e in entries:
            if len(out) >= cap:
                return
            if e.is_dir():
                if e.name not in _LOCAL_SKIP:
                    walk(e, depth + 1)
            elif e.name == filename:
                out.append(e)

    walk(root, 0)
    return out


def _local_entry(item_id: str, name: str, desc: str, kind: str, path: Path) -> dict[str, Any]:
    return {
        "id": item_id, "name": name, "summary": (desc[:160] if desc else f"Local {kind} on your machine."),
        "description": desc, "author": "Your library", "author_url": "", "repo_url": "",
        "install_ref": "", "kind": kind, "category": "My Library", "tags": ["local", kind],
        "license": "local", "verified": True, "source": "local", "installed": True,
        "path": str(path),
    }


def _scan_local() -> list[dict[str, Any]]:
    items: list[dict[str, Any]] = []
    sdir = _CLAUDE_DIR / "skills"
    if sdir.is_dir():
        for d in sorted([p for p in sdir.iterdir() if p.is_dir()]):
            md = d / "SKILL.md"
            if not md.exists():
                continue
            name, desc = _skill_meta(md)
            items.append(_local_entry(f"local-skill-{d.name}", name or d.name, desc, "skill", d))
    pdir = _CLAUDE_DIR / "plugins"
    if pdir.is_dir():
        seen: set[str] = set()
        for manifest in _find_files(pdir, "plugin.json", max_depth=6, cap=_MAX_LOCAL):
            name, desc = _plugin_meta(manifest)
            key = (name or manifest.parent.name).strip()
            if not key or key in seen:
                continue
            seen.add(key)
            items.append(_local_entry(f"local-plugin-{key}", name or manifest.parent.name, desc, "plugin", manifest.parent))
            if len(items) >= _MAX_LOCAL:
                break
    return items


@router.get("/local")
async def get_local(_p: Principal = Depends(require_principal)) -> dict:
    items = await run_in_threadpool(_scan_local)
    cats = sorted({i.get("category", "My Library") for i in items})
    return {"count": len(items), "items": items, "categories": cats}


def _safe_extract(zf: zipfile.ZipFile, dest: Path) -> Path:
    """Extract a zip under dest, guarding against zip-slip. Returns the single
    top-level dir GitHub zipballs wrap everything in (or dest)."""
    dest.mkdir(parents=True, exist_ok=True)
    dest_resolved = dest.resolve()
    tops: set[str] = set()
    for member in zf.infolist():
        name = member.filename
        if not name or name.endswith("/"):
            top = name.split("/", 1)[0]
            if top:
                tops.add(top)
            continue
        target = (dest / name).resolve()
        if not str(target).startswith(str(dest_resolved)):
            raise ValueError(f"zip_slip_blocked: {name}")
        tops.add(name.split("/", 1)[0])
        target.parent.mkdir(parents=True, exist_ok=True)
        with zf.open(member) as src, open(target, "wb") as out:
            shutil.copyfileobj(src, out)
    # GitHub zipballs wrap in one top dir like "owner-repo-<sha>".
    if len(tops) == 1:
        only = dest / next(iter(tops))
        if only.is_dir():
            return only
    return dest


def _discover_packs(root: Path) -> list[Path]:
    """Find every directory that contains a pack marker. Dedupes by directory."""
    found: list[Path] = []
    seen: set[Path] = set()
    for p in root.rglob("*"):
        if p.is_dir():
            continue
        if any(part in _SKIP_DIRS for part in p.parts):
            continue
        if p.name in _PACK_MARKERS:
            d = p.parent
            if d not in seen:
                seen.add(d)
                found.append(d)
                if len(found) >= _MAX_PACKS:
                    break
    return found


def _do_install(entry: dict[str, Any]) -> dict[str, Any]:
    """Blocking: download zipball, extract, import every discovered pack."""
    install_ref = str(entry.get("install_ref", ""))
    if not _REF_RE.match(install_ref):
        return {"ok": False, "reason": "bad_install_ref", "install_ref": install_ref}

    staging = skill_import.packs_root() / ".marketplace_staging" / entry["id"]
    if staging.exists():
        shutil.rmtree(staging, ignore_errors=True)
    try:
        url = f"https://api.github.com/repos/{install_ref}/zipball"
        req = urllib.request.Request(url, headers={"User-Agent": "Vance-Marketplace"})
        with urllib.request.urlopen(req, timeout=_DL_TIMEOUT) as resp:  # noqa: S310 - trusted catalog URL
            raw = resp.read(_MAX_ZIP_BYTES + 1)
        if len(raw) > _MAX_ZIP_BYTES:
            return {"ok": False, "reason": "archive_too_large", "id": entry["id"]}
        with zipfile.ZipFile(io.BytesIO(raw)) as zf:
            top = _safe_extract(zf, staging)
    except Exception as e:  # noqa: BLE001 - report honest failure, never raise
        shutil.rmtree(staging, ignore_errors=True)
        return {"ok": False, "reason": "download_failed", "detail": str(e),
                "id": entry["id"]}

    packs = _discover_packs(top)
    if not packs:
        shutil.rmtree(staging, ignore_errors=True)
        return {"ok": False, "reason": "no_packs_found", "id": entry["id"]}

    installed: list[dict] = []
    blocked: list[dict] = []
    failed: list[dict] = []
    for d in packs:
        res = skill_import.import_pack(d)
        name = (res.get("manifest") or {}).get("name") or d.name
        row = {"name": name, "type": res.get("type"), "risk": res.get("risk")}
        if res.get("ok") and res.get("registered"):
            installed.append(row)
        elif res.get("ok") and res.get("risk") == "BLOCK":
            blocked.append({**row, "reasons": res.get("reasons", [])})
        else:
            failed.append({**row, "reason": res.get("reason", "unknown")})

    shutil.rmtree(staging, ignore_errors=True)
    return {"ok": True, "id": entry["id"], "name": entry.get("name"),
            "installed": installed, "blocked": blocked, "failed": failed,
            "counts": {"installed": len(installed), "blocked": len(blocked),
                       "failed": len(failed), "discovered": len(packs)}}


@router.post("/install")
async def install(payload: dict = Body(default={}),
                  _p: Principal = Depends(require_principal)):
    item_id = str((payload or {}).get("id", "")).strip()
    if not item_id:
        return JSONResponse({"ok": False, "reason": "missing_id"}, status_code=400)
    entry = _entry(load_catalog(), item_id)
    if entry is None:
        return JSONResponse({"ok": False, "reason": "not_in_catalog", "id": item_id},
                            status_code=404)
    kind = entry.get("kind", "")
    if kind not in _INSTALLABLE:
        return {"ok": False, "reason": "manual_integration", "kind": kind,
                "id": item_id,
                "message": ("This integrates through Settings or developer setup, "
                            "not a one-click skill install.")}
    return await run_in_threadpool(_do_install, entry)
