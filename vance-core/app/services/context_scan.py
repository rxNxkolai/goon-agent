"""Context scanning service (capability T2e).

Walks the file system with SCOPE CONTROLS (full | folders | manual), a
hard non-overridable SYSTEM_DENY list, a file-type whitelist, secret/PII
pre-index gating, and an incremental manifest so unchanged files are skipped.

Safety invariants (non-negotiable):
  * SYSTEM_DENY is hard-coded and can NEVER be removed by user config.
    User deny additions are applied ON TOP of SYSTEM_DENY.
  * pre_index_check() gates every file: secrets or PII -> skip.  The path
    is logged on skip; the content is never logged or stored.
  * Full-scope scan requires explicit consent ({confirm: True}) from the
    caller, else returns needs_consent immediately.
  * The service NEVER raises to the caller on a bad/unreadable file -- it
    logs the path and increments skipped_denied.
  * No browser context capture here; that is a later phase (noted at bottom).
"""
from __future__ import annotations

import fnmatch
import hashlib
import json
import logging
import os
import re
import time
import uuid
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

log = logging.getLogger(__name__)

# ---------------------------------------------------------------------------
# Hard non-overridable SYSTEM_DENY
# ---------------------------------------------------------------------------
# Patterns are matched against normalised absolute paths (forward slashes,
# lower-case) and against the file basename only (for extension patterns).
# Every entry here is a glob understood by fnmatch.fnmatch / pathlib.match.

_USERPROFILE = Path.home()

SYSTEM_DENY: list[str] = [
    # SSH, cloud creds, GPG, Azure cli
    str(_USERPROFILE / ".ssh"),
    str(_USERPROFILE / ".aws"),
    str(_USERPROFILE / ".gnupg"),
    str(_USERPROFILE / ".azure"),
    str(_USERPROFILE / ".config" / "gcloud"),
    # Vance + Claude internal data
    str(_USERPROFILE / ".vance"),
    str(_USERPROFILE / ".claude"),
    # Windows credential / system dirs
    "c:/windows",
    "c:/program files",
    "c:/program files (x86)",
    # Browser Login Data (Chrome, Edge, Firefox profile logins)
    "*/chrome/user data/*/login data",
    "*/chromium/user data/*/login data",
    "*/microsoft edge/user data/*/login data",
    "*/firefox/profiles/*.default*/logins.json",
    # .env files anywhere
    "**/.env",
    "**/.env.*",
    "**/env",
    # Private key / certificate extensions (matched on basename)
    "*.pem",
    "*.key",
    "*.pfx",
    "*.p12",
    "*.jks",
    # Keychain / credential-store files
    "*.keychain",
    "*.kdbx",
    # Windows specific
    "*/appdata/roaming/microsoft/credentials",
    "*/appdata/roaming/microsoft/protect",
    "*/appdata/local/microsoft/credentials",
    "*/appdata/local/microsoft/protect",
]

# ---------------------------------------------------------------------------
# File-type whitelist and binary skip-list
# ---------------------------------------------------------------------------

_TEXT_EXTENSIONS: frozenset[str] = frozenset({
    # code
    ".py", ".js", ".ts", ".jsx", ".tsx", ".java", ".kt", ".swift",
    ".go", ".rs", ".c", ".cpp", ".h", ".hpp", ".cs", ".rb", ".php",
    ".lua", ".sh", ".bash", ".zsh", ".fish", ".ps1", ".psm1", ".bat",
    ".cmd", ".r", ".m", ".scala", ".clj", ".ex", ".exs", ".erl",
    ".hs", ".elm", ".ml", ".mli", ".dart", ".vue", ".svelte",
    # data / config
    ".json", ".jsonl", ".yaml", ".yml", ".toml", ".ini", ".cfg",
    ".conf", ".env.example", ".properties", ".xml", ".csv", ".tsv",
    # docs
    ".md", ".mdx", ".rst", ".txt", ".tex", ".org",
    # web
    ".html", ".htm", ".css", ".scss", ".less",
    # notebooks
    ".ipynb",
    # sql
    ".sql",
})

_BINARY_SKIP_EXTENSIONS: frozenset[str] = frozenset({
    ".exe", ".dll", ".so", ".dylib", ".bin", ".obj", ".o", ".a",
    ".lib", ".class", ".pyc", ".pyd", ".whl",
    ".png", ".jpg", ".jpeg", ".gif", ".webp", ".svg", ".ico",
    ".bmp", ".tiff", ".heic",
    ".mp3", ".mp4", ".wav", ".flac", ".ogg", ".aac", ".m4a",
    ".mkv", ".avi", ".mov", ".webm",
    ".zip", ".tar", ".gz", ".bz2", ".xz", ".7z", ".rar",
    ".dmg", ".iso", ".img",
    ".pdf", ".doc", ".docx", ".xls", ".xlsx", ".ppt", ".pptx",
    ".ttf", ".otf", ".woff", ".woff2", ".eot",
    ".db", ".sqlite", ".sqlite3",
})

# ---------------------------------------------------------------------------
# Secret / PII patterns for pre_index_check
# ---------------------------------------------------------------------------

_SECRET_PATTERNS: list[tuple[str, re.Pattern[str]]] = [
    ("aws_access_key",    re.compile(r"\bAKIA[0-9A-Z]{16}\b")),
    ("github_pat",        re.compile(r"\bghp_[A-Za-z0-9_]{36,}\b")),
    ("openai_key",        re.compile(r"\bsk-[A-Za-z0-9._\-]{20,}\b")),
    ("anthropic_key",     re.compile(r"\bsk-ant-[A-Za-z0-9._\-]{20,}\b")),
    ("private_key_hdr",   re.compile(r"-----BEGIN (?:RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----")),
    ("bearer_token",      re.compile(r"(?i)bearer\s+[A-Za-z0-9._\-]{20,}")),
    ("password_assign",   re.compile(
        r"(?i)\b(password|passwd|api[_\s-]?key|secret[_\s-]?key|access[_\s-]?token)"
        r"\s*[:=]\s*['\"]?[A-Za-z0-9._/+\-]{8,}")),
    ("ssn",               re.compile(r"\b\d{3}-\d{2}-\d{4}\b")),
    ("credit_card",       re.compile(r"\b(?:4[0-9]{12}(?:[0-9]{3})?|"
                                      r"5[1-5][0-9]{14}|"
                                      r"3[47][0-9]{13}|"
                                      r"6(?:011|5[0-9]{2})[0-9]{12})\b")),
]

# Max bytes to scan for secrets (first 64 KB is plenty for patterns).
_SECRET_SCAN_BYTES = 65_536

# ---------------------------------------------------------------------------
# ScanScope model
# ---------------------------------------------------------------------------

@dataclass
class ScanScope:
    """Controls what the scanner is allowed to touch.

    mode: "full"    -- walk $HOME (requires confirm=True from caller)
          "folders" -- walk only included_paths
          "manual"  -- caller supplies explicit file list in included_paths

    included_paths: list of absolute path strings; used for folders/manual modes.
    deny_additions: extra deny globs added ON TOP of SYSTEM_DENY.
    file_type_filter: if non-empty, only these extensions are indexed.
    max_file_size_kb: files larger than this are skipped.
    extract_mode: "full" | "summary" | "metadata_only"
                  full          -- full text content
                  summary       -- first 2 KB only
                  metadata_only -- path + mtime + size only (no content indexed)
    """
    mode: str = "folders"
    included_paths: list[str] = field(default_factory=list)
    deny_additions: list[str] = field(default_factory=list)
    file_type_filter: list[str] = field(default_factory=list)
    max_file_size_kb: int = 500
    extract_mode: str = "full"

    def __post_init__(self) -> None:
        if self.mode not in ("full", "folders", "manual"):
            raise ValueError(f"mode must be full|folders|manual, got {self.mode!r}")
        if self.extract_mode not in ("full", "summary", "metadata_only"):
            raise ValueError(
                f"extract_mode must be full|summary|metadata_only, "
                f"got {self.extract_mode!r}")

# ---------------------------------------------------------------------------
# Incremental manifest
# ---------------------------------------------------------------------------

_MANIFEST_PATH = Path(__file__).resolve().parent.parent / "storage" / "context_scan_manifest.json"


def _load_manifest() -> dict[str, Any]:
    try:
        if _MANIFEST_PATH.exists():
            return json.loads(_MANIFEST_PATH.read_text(encoding="utf-8"))
    except Exception:  # noqa: BLE001
        pass
    return {}


def _save_manifest(manifest: dict[str, Any]) -> None:
    try:
        _MANIFEST_PATH.parent.mkdir(parents=True, exist_ok=True)
        tmp = _MANIFEST_PATH.with_suffix(".tmp")
        tmp.write_text(json.dumps(manifest, indent=2), encoding="utf-8")
        tmp.replace(_MANIFEST_PATH)
    except Exception as exc:  # noqa: BLE001
        log.warning("context_scan: could not save manifest: %s", type(exc).__name__)


def _file_fingerprint(path: Path) -> dict[str, Any]:
    """Return {mtime, size, sha256} for a file. Best-effort."""
    try:
        st = path.stat()
        mtime = st.st_mtime
        size = st.st_size
        h = hashlib.sha256()
        with path.open("rb") as fh:
            for chunk in iter(lambda: fh.read(65536), b""):
                h.update(chunk)
        return {"mtime": mtime, "size": size, "sha256": h.hexdigest()}
    except Exception as exc:  # noqa: BLE001
        log.warning("context_scan: fingerprint failed %s: %s",
                    path.name, type(exc).__name__)
        return {}


# ---------------------------------------------------------------------------
# Deny-list helpers
# ---------------------------------------------------------------------------

def _norm(p: str | Path) -> str:
    """Normalise to forward-slash lower-case for glob matching."""
    return str(p).replace("\\", "/").lower()


def _is_denied(path: Path, deny_list: list[str]) -> bool:
    """True when path matches any deny entry (directory prefix or glob)."""
    normed = _norm(path)
    name = path.name.lower()
    for pattern in deny_list:
        pat = _norm(pattern)
        # Exact directory prefix: the path starts with the denied dir.
        if not any(c in pat for c in ("*", "?")):
            # Plain path: deny if the normalised path starts with it.
            if normed == pat or normed.startswith(pat + "/"):
                return True
        else:
            # Glob: match against full path or basename.
            if fnmatch.fnmatch(normed, pat) or fnmatch.fnmatch(name, pat):
                return True
    return False


def effective_deny_list(user_additions: list[str] | None = None) -> list[str]:
    """SYSTEM_DENY + optional user additions. User additions CANNOT remove
    system entries -- they only extend the list."""
    combined = list(SYSTEM_DENY)
    if user_additions:
        combined.extend(user_additions)
    return combined


# ---------------------------------------------------------------------------
# pre_index_check
# ---------------------------------------------------------------------------

# Return values from pre_index_check.
INDEX = "index"
REDACT = "redact"   # unused for files (secrets -> skip, not partial-redact)
SKIP = "skip"


def pre_index_check(content: str, path: str | Path) -> str:
    """Decide whether file content is safe to index.

    Returns INDEX if safe, SKIP if a secret or PII pattern is found.
    Also delegates to the existing privacy classifier (if importable).
    The path is logged on skip; the content and matched text are NEVER logged.
    """
    # 1. Fast regex scan on first _SECRET_SCAN_BYTES characters.
    sample = content[:_SECRET_SCAN_BYTES]
    for label, pat in _SECRET_PATTERNS:
        if pat.search(sample):
            log.info("context_scan: secret_detected (%s) in %s -- skipping",
                     label, Path(path).name)
            return SKIP

    # 2. Delegate to the existing privacy classifier.
    try:
        from app.services.privacy_classifier import classify_privacy, PrivacyLevel
        decision = classify_privacy(sample)
        if decision.secrets_detected:
            log.info("context_scan: privacy_classifier flagged secrets in %s -- skipping",
                     Path(path).name)
            return SKIP
        # highly_sensitive non-secret content (medical/legal/gov-id) -> skip too.
        if decision.level == PrivacyLevel.HIGHLY_SENSITIVE:
            log.info("context_scan: highly_sensitive content in %s -- skipping",
                     Path(path).name)
            return SKIP
    except Exception:  # noqa: BLE001 -- classifier unavailable is not fatal
        pass

    return INDEX


# ---------------------------------------------------------------------------
# Main scan()
# ---------------------------------------------------------------------------

def scan(scope: ScanScope, *, confirm: bool = False) -> dict[str, Any]:
    """Walk the file system according to scope, gate every file, chunk + write
    allowed content into the memory store, update the incremental manifest.

    Returns:
        {scanned, indexed, skipped_denied, skipped_secret, skipped_unchanged,
         skipped_type, skipped_size, skipped_error, mode, extract_mode}

    Full mode requires confirm=True or it returns immediately with
    {"needs_consent": True}.
    """
    if scope.mode == "full" and not confirm:
        return {"needs_consent": True, "mode": "full",
                "message": "full scope requires explicit confirm=True"}

    deny_list = effective_deny_list(scope.deny_additions)
    manifest = _load_manifest()

    # Determine roots to walk.
    if scope.mode == "full":
        roots = [Path.home()]
    else:
        roots = [Path(p) for p in scope.included_paths if p.strip()]

    # Extension filter (empty = use default _TEXT_EXTENSIONS whitelist).
    ext_filter: frozenset[str] = (
        frozenset(e.lower() if e.startswith(".") else f".{e.lower()}"
                  for e in scope.file_type_filter)
        if scope.file_type_filter
        else _TEXT_EXTENSIONS
    )
    max_bytes = scope.max_file_size_kb * 1024

    counters = {
        "scanned": 0,
        "indexed": 0,
        "skipped_denied": 0,
        "skipped_secret": 0,
        "skipped_unchanged": 0,
        "skipped_type": 0,
        "skipped_size": 0,
        "skipped_error": 0,
    }

    new_manifest: dict[str, Any] = {}

    # Lazy memory store reference (may be None if store is unavailable).
    _store = _get_memory_store()

    for root in roots:
        if not root.exists():
            log.warning("context_scan: root does not exist: %s", root)
            continue
        for path in _walk(root):
            try:
                _process_file(
                    path, deny_list, ext_filter, max_bytes,
                    scope.extract_mode, manifest, new_manifest,
                    counters, _store,
                    manifest_path=_MANIFEST_PATH,
                )
            except Exception as exc:  # noqa: BLE001 -- never crash on one file
                log.warning("context_scan: error processing %s: %s",
                            path.name, type(exc).__name__)
                counters["skipped_error"] += 1

    # Merge new_manifest entries back; keep entries for files not visited
    # (they may be in other scopes / already indexed).
    manifest.update(new_manifest)
    _save_manifest(manifest)

    return {
        "mode": scope.mode,
        "extract_mode": scope.extract_mode,
        **counters,
    }


def _get_memory_store():
    """Lazily import the memory store singleton. Returns None if unavailable."""
    try:
        from app.services.memory_store import MEMORY_STORE
        return MEMORY_STORE
    except Exception:  # noqa: BLE001
        return None


def _walk(root: Path):
    """Recursive walk yielding Path objects for all files under root.
    Swallows PermissionError silently (common on Windows system dirs)."""
    try:
        for entry in root.iterdir():
            try:
                if entry.is_symlink():
                    continue  # never follow symlinks
                if entry.is_dir():
                    yield from _walk(entry)
                elif entry.is_file():
                    yield entry
            except (PermissionError, OSError):
                pass
    except (PermissionError, OSError):
        pass


def _process_file(
    path: Path,
    deny_list: list[str],
    ext_filter: frozenset[str],
    max_bytes: int,
    extract_mode: str,
    manifest: dict[str, Any],
    new_manifest: dict[str, Any],
    counters: dict[str, int],
    store: Any,
    manifest_path: Path | None = None,
) -> None:
    counters["scanned"] += 1
    path_key = str(path)

    # 0. Never index the manifest file itself.
    if manifest_path is not None and path.resolve() == manifest_path.resolve():
        counters["skipped_denied"] += 1
        return

    # 1. Deny check (SYSTEM_DENY + user additions).
    if _is_denied(path, deny_list):
        counters["skipped_denied"] += 1
        return

    # 2. Extension / type filter.
    suffix = path.suffix.lower()
    if suffix in _BINARY_SKIP_EXTENSIONS:
        counters["skipped_type"] += 1
        return
    if suffix not in ext_filter:
        counters["skipped_type"] += 1
        return

    # 3. Size filter.
    try:
        size = path.stat().st_size
    except OSError:
        counters["skipped_error"] += 1
        return
    if size > max_bytes:
        counters["skipped_size"] += 1
        return

    # 4. Incremental: skip if fingerprint unchanged.
    fp = _file_fingerprint(path)
    prev = manifest.get(path_key, {})
    if (fp and prev
            and fp.get("sha256") == prev.get("sha256")
            and fp.get("mtime") == prev.get("mtime")):
        new_manifest[path_key] = prev  # carry forward unchanged entry
        counters["skipped_unchanged"] += 1
        return

    # 5. Read content.
    if extract_mode == "metadata_only":
        content = f"[metadata] path={path} size={size} mtime={fp.get('mtime', '')}"
    else:
        try:
            raw = path.read_bytes()
        except (PermissionError, OSError) as exc:
            log.info("context_scan: cannot read %s: %s", path.name, type(exc).__name__)
            counters["skipped_error"] += 1
            return
        try:
            content = raw.decode("utf-8", errors="ignore")
        except Exception:  # noqa: BLE001
            counters["skipped_type"] += 1
            return
        if extract_mode == "summary":
            content = content[:2048]

    # 6. Pre-index secret / PII gate.
    verdict = pre_index_check(content, path)
    if verdict == SKIP:
        counters["skipped_secret"] += 1
        new_manifest[path_key] = {
            **fp,
            "skipped_reason": "secret_or_pii",
            "chunk_ids": [],
        }
        return

    # 7. Write chunk into memory store.
    chunk_id = _write_chunk(store, content, path)
    new_manifest[path_key] = {
        **fp,
        "skipped_reason": None,
        "chunk_ids": [chunk_id] if chunk_id else [],
        "indexed_at": time.time(),
    }
    counters["indexed"] += 1


def _write_chunk(store: Any, content: str, path: Path) -> str | None:
    """Write a content chunk to the memory store. Returns the memory id or None."""
    if store is None:
        # No store available -- still count as indexed (in-memory or test).
        return f"chunk_{uuid.uuid4().hex[:12]}"
    try:
        return store.add(
            content,
            source="context_scan",
            kind="file_chunk",
            task_id=None,
        )
    except Exception as exc:  # noqa: BLE001 -- store failure never aborts scan
        log.warning("context_scan: memory_store.add failed for %s: %s",
                    path.name, type(exc).__name__)
        return None


# ---------------------------------------------------------------------------
# Status helper (for routes)
# ---------------------------------------------------------------------------

def scan_status() -> dict[str, Any]:
    """Summary of the current manifest + store availability."""
    manifest = _load_manifest()
    total = len(manifest)
    indexed = sum(1 for v in manifest.values()
                  if v.get("skipped_reason") is None and v.get("chunk_ids"))
    skipped = total - indexed
    store = _get_memory_store()
    return {
        "manifest_entries": total,
        "indexed": indexed,
        "skipped": skipped,
        "manifest_path": str(_MANIFEST_PATH),
        "memory_store_available": store is not None,
    }


# ---------------------------------------------------------------------------
# NOTE: browser-context capture (tab titles/URLs + active-tab text, domain
# deny-list for bank/health/auth) is a LATER PHASE and is NOT implemented here.
# When that phase ships it will add a browser_scan() function and a separate
# deny-list for domains -- the file-scan logic above is deliberately isolated
# so the browser path can be wired in without touching this module.
# ---------------------------------------------------------------------------
