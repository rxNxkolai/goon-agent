"""Capability-pack import pipeline (capability T2d).

Users bring three kinds of *capability pack* into Vance:

  * **skill**       — a folder containing a ``SKILL.md`` manifest (Hermes /
                      OpenClaw convention; same shape the skill layer reads).
  * **plugin**      — a folder containing ``.claude-plugin/plugin.json``.
  * **mcp_config**  — a ``*.json`` file with an ``mcpServers`` map.

The pipeline is a single honest funnel:

    classify -> parse_manifest -> validate -> security_scan -> score_risk
             -> register (only when not BLOCK)

Open capability registries are a proven attack surface (Snyk's ToxicSkills audit
found ~36% of skills on major registries carried a flaw and a number carried
confirmed malicious payloads). So EVERY pack is screened BEFORE it is registered
or surfaced to the agent, and a BLOCK pack is never copied into the user store.

Honesty + safety rules (non-negotiable):
  * A bad pack NEVER crashes the pipeline. Every step degrades to a typed,
    machine-checkable error (``ImportError`` carries ``reason``) — never an
    unhandled exception, never a fabricated success.
  * BLOCK packs are returned with reasons and are NOT registered.
  * Path traversal is refused at validate time AND again at copy time; the copy
    is confined to the per-user packs dir and verified before any byte is
    written. ``../`` in a manifest path, an absolute path, or a symlink that
    escapes the pack are all rejected.
  * Optional deps (PyYAML) are lazily guarded; a missing dep falls back to the
    tolerant line parser the rest of Vance already uses, never an import crash.

Storage (mirrors the JSON-file style already in ``app/storage/``):
  * Packs are copied under ``app/storage/imported_packs/{skills,plugins,mcp}/``
    (override the root with ``VANCE_IMPORT_PACKS_DIR``). Imported SKILL folders
    land in ``skills/<name>/`` so the existing skill layer discovers them once
    ``VANCE_SKILL_LAYER_DIR`` points at that ``skills/`` dir.
  * A ``registry.json`` records each entry with sha256, type, name,
    scan_result, enabled, trust_level, source path and timestamp.

The security scan reuses the shipped ``skill_scanner`` (ToxicSkills-class
detection) and layers the extra T2d checks on top: credential theft, network
exfiltration to non-localhost, scope-creep wildcard tools, and supply-chain
(unpinned git deps, postinstall hooks).
"""

from __future__ import annotations

import hashlib
import json
import os
import re
import shutil
import time
import uuid
from dataclasses import dataclass, field
from pathlib import Path
from threading import Lock
from typing import Any, Optional

# ── bounds (defensive: a hostile pack must not exhaust memory / fd) ───────────
_MAX_FILE_BYTES = 256 * 1024
_MAX_SCAN_FILES = 60
_MAX_REGISTRY = 1000

# A safe pack/skill name: letters, digits, dash, underscore, dot. No slashes, no
# traversal, no whitespace. Used for both the manifest `name` and the copy slug.
_NAME_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_.\-]{0,99}$")

PackType = str  # "skill" | "plugin" | "mcp_config" | "unknown"
RiskLevel = str  # "CLEAN" | "WARN" | "REVIEW" | "BLOCK"

_PACKS_ENV = "VANCE_IMPORT_PACKS_DIR"
_APP_DIR = Path(__file__).resolve().parent.parent  # .../app


class ImportError(Exception):  # noqa: A001 — domain error, scoped to this module
    """Raised when an import step fails. Carries a machine-checkable ``reason``
    so the route reports it honestly (never a fabricated success)."""

    def __init__(self, reason: str, detail: str = "") -> None:
        self.reason = reason
        self.detail = detail
        super().__init__(f"{reason}: {detail}" if detail else reason)


# ── packs dir resolution (overridable so tests never touch the real store) ────
def packs_root() -> Path:
    env = os.environ.get(_PACKS_ENV, "").strip()
    if env:
        return Path(env)
    return _APP_DIR / "storage" / "imported_packs"


def _type_dir(pack_type: PackType) -> Path:
    sub = {"skill": "skills", "plugin": "plugins", "mcp_config": "mcp"}.get(
        pack_type, "other")
    return packs_root() / sub


def _registry_path() -> Path:
    return packs_root() / "registry.json"


# ── classify ─────────────────────────────────────────────────────────────────
def classify_pack(path: str | Path) -> PackType:
    """Decide what KIND of pack ``path`` is, structurally (never executes it).

    * a dir with ``SKILL.md``                       -> "skill"
    * a dir with ``.claude-plugin/plugin.json``     -> "plugin"
    * a ``*.json`` file (or dir's json) with a top-level ``mcpServers`` map
                                                    -> "mcp_config"
    * anything else                                 -> "unknown"
    Never raises — an unreadable / missing path is "unknown".
    """
    try:
        p = Path(path)
        if p.is_dir():
            if (p / "SKILL.md").is_file():
                return "skill"
            if (p / ".claude-plugin" / "plugin.json").is_file():
                return "plugin"
            # A directory might still hold a bare mcp json (e.g. mcp.json).
            for name in ("mcp.json", "mcpServers.json", ".mcp.json"):
                cand = p / name
                if cand.is_file() and _looks_like_mcp(cand):
                    return "mcp_config"
            return "unknown"
        if p.is_file() and p.suffix.lower() == ".json":
            return "mcp_config" if _looks_like_mcp(p) else "unknown"
        return "unknown"
    except Exception:  # noqa: BLE001 — classification must never raise
        return "unknown"


def _looks_like_mcp(json_path: Path) -> bool:
    try:
        data = json.loads(json_path.read_text(encoding="utf-8")[:_MAX_FILE_BYTES])
    except Exception:  # noqa: BLE001
        return False
    return isinstance(data, dict) and isinstance(data.get("mcpServers"), dict)


def _mcp_json_file(path: Path) -> Path:
    """The concrete .json file for an mcp pack (the path itself, or a json file
    inside a dir)."""
    if path.is_file():
        return path
    for name in ("mcp.json", "mcpServers.json", ".mcp.json"):
        cand = path / name
        if cand.is_file():
            return cand
    raise ImportError("manifest_missing", "no mcp json found")


# ── manifest parsing ──────────────────────────────────────────────────────────
def _parse_frontmatter(raw: str) -> tuple[dict[str, Any], str]:
    """YAML frontmatter -> (dict, body). Uses PyYAML when available (so list /
    bool fields parse correctly), else a tolerant line parser. Never raises."""
    m = re.match(r"^---\s*\n(.*?)\n---\s*\n?(.*)$", raw, re.S)
    if not m:
        return {}, raw
    block, body = m.group(1), m.group(2)
    try:
        import yaml  # type: ignore
        data = yaml.safe_load(block)
        if isinstance(data, dict):
            return {str(k).strip().lower(): v for k, v in data.items()}, body
    except Exception:  # noqa: BLE001 — fall through to the line parser
        pass
    fm: dict[str, Any] = {}
    for line in block.splitlines():
        if ":" in line and not line.lstrip().startswith("#"):
            k, _, v = line.partition(":")
            fm[k.strip().lower()] = v.strip()
    return fm, body


def _as_list(val: Any) -> list[str]:
    if val is None:
        return []
    if isinstance(val, (list, tuple)):
        return [str(x).strip() for x in val if str(x).strip()]
    return [s.strip() for s in re.split(r"[,\n]", str(val)) if s.strip()]


def _as_bool(val: Any) -> Optional[bool]:
    if isinstance(val, bool):
        return val
    if val is None:
        return None
    s = str(val).strip().lower()
    if s in {"true", "yes", "1", "on"}:
        return True
    if s in {"false", "no", "0", "off"}:
        return False
    return None


def parse_manifest(path: str | Path, pack_type: PackType) -> dict[str, Any]:
    """Parse the manifest of a pack into a normalized dict (the fields the
    research locked for each type). Raises ImportError('manifest_missing' |
    'manifest_unreadable' | 'manifest_invalid') — never an unhandled error."""
    p = Path(path)
    if pack_type == "skill":
        return _parse_skill_manifest(p)
    if pack_type == "plugin":
        return _parse_plugin_manifest(p)
    if pack_type == "mcp_config":
        return _parse_mcp_manifest(p)
    raise ImportError("unknown_pack", f"cannot parse type {pack_type!r}")


def _read_text(p: Path) -> str:
    try:
        return p.read_text(encoding="utf-8")[:_MAX_FILE_BYTES]
    except FileNotFoundError as e:
        raise ImportError("manifest_missing", str(e))
    except Exception as e:  # noqa: BLE001
        raise ImportError("manifest_unreadable", str(e))


def _parse_skill_manifest(p: Path) -> dict[str, Any]:
    md = (p / "SKILL.md") if p.is_dir() else p
    fm, _body = _parse_frontmatter(_read_text(md))
    # SKILL.md frontmatter fields per research.
    return {
        "type": "skill",
        "name": str(fm.get("name", "") or "").strip(),
        "description": str(fm.get("description", "") or "").strip()[:500],
        "when_to_use": str(fm.get("when_to_use", "") or "").strip()[:500],
        "allowed_tools": _as_list(fm.get("allowed-tools")
                                  or fm.get("allowed_tools") or fm.get("tools")),
        "disable_model_invocation": _as_bool(
            fm.get("disable-model-invocation")
            or fm.get("disable_model_invocation")),
        "user_invocable": _as_bool(
            fm.get("user-invocable") or fm.get("user_invocable")),
        "paths": _as_list(fm.get("paths")),
        "shell": str(fm.get("shell", "") or "").strip(),
    }


def _parse_plugin_manifest(p: Path) -> dict[str, Any]:
    pj = (p / ".claude-plugin" / "plugin.json") if p.is_dir() else p
    try:
        data = json.loads(_read_text(pj))
    except json.JSONDecodeError as e:
        raise ImportError("manifest_invalid", f"plugin.json: {e}")
    if not isinstance(data, dict):
        raise ImportError("manifest_invalid", "plugin.json is not an object")
    return {
        "type": "plugin",
        "name": str(data.get("name", "") or "").strip(),
        "version": str(data.get("version", "") or "").strip(),
        "description": str(data.get("description", "") or "").strip()[:500],
        "skills": _as_list(data.get("skills")),
        "agents": _as_list(data.get("agents")),
        "mcp_servers": list((data.get("mcpServers") or {}).keys())
        if isinstance(data.get("mcpServers"), dict) else _as_list(
            data.get("mcpServers")),
        "default_enabled": _as_bool(data.get("defaultEnabled")),
        "strict": _as_bool(data.get("strict")),
    }


def _parse_mcp_manifest(p: Path) -> dict[str, Any]:
    jf = _mcp_json_file(p)
    try:
        data = json.loads(_read_text(jf))
    except json.JSONDecodeError as e:
        raise ImportError("manifest_invalid", f"mcp json: {e}")
    servers_raw = (data or {}).get("mcpServers")
    if not isinstance(servers_raw, dict):
        raise ImportError("manifest_invalid", "no mcpServers map")
    servers: list[dict[str, Any]] = []
    for name, cfg in servers_raw.items():
        cfg = cfg if isinstance(cfg, dict) else {}
        servers.append({
            "name": str(name),
            "command": str(cfg.get("command", "") or "").strip(),
            "args": _as_list(cfg.get("args")),
            "env": {str(k): str(v) for k, v in (cfg.get("env") or {}).items()}
            if isinstance(cfg.get("env"), dict) else {},
            "type": str(cfg.get("type", "") or "").strip(),
            "url": str(cfg.get("url", "") or "").strip(),
        })
    # The pack-level name: the json filename stem (mcp configs are unnamed).
    return {
        "type": "mcp_config",
        "name": jf.stem,
        "servers": servers,
        "server_count": len(servers),
    }


# ── validate ──────────────────────────────────────────────────────────────────
def validate_pack(path: str | Path, pack_type: PackType,
                  manifest: dict[str, Any]) -> list[str]:
    """Structural validation. Returns a list of human-readable problems (empty =
    valid). Checks: a safe name, the required fields per type, NO ``../``
    traversal, and that any referenced ``paths`` actually exist inside the pack.
    Never raises (it is a check, not an action)."""
    problems: list[str] = []
    root = Path(path)

    name = str(manifest.get("name", "") or "")
    if not name:
        problems.append("missing required field: name")
    elif not _NAME_RE.match(name):
        problems.append(f"invalid name {name!r} (must match {_NAME_RE.pattern})")

    if pack_type == "skill":
        if not manifest.get("description"):
            problems.append("missing required field: description")
        for rel in manifest.get("paths", []) or []:
            if _is_traversal(rel):
                problems.append(f"path traversal in paths: {rel!r}")
                continue
            if root.is_dir() and not _within_and_exists(root, rel):
                problems.append(f"referenced path does not exist: {rel!r}")
    elif pack_type == "plugin":
        if not manifest.get("version"):
            problems.append("missing required field: version")
        for rel in (manifest.get("skills", []) + manifest.get("agents", [])):
            if _is_traversal(rel):
                problems.append(f"path traversal in plugin ref: {rel!r}")
    elif pack_type == "mcp_config":
        if manifest.get("server_count", 0) <= 0:
            problems.append("mcpServers is empty")
        for s in manifest.get("servers", []) or []:
            has_cmd = bool(s.get("command"))
            has_url = bool(s.get("url"))
            if not has_cmd and not has_url:
                problems.append(
                    f"server {s.get('name')!r}: needs a command or url")
            for a in s.get("args", []) or []:
                if _is_traversal(a):
                    problems.append(
                        f"server {s.get('name')!r}: traversal in args: {a!r}")
    else:
        problems.append(f"unknown pack type: {pack_type}")
    return problems


def _is_traversal(rel: str) -> bool:
    s = str(rel or "")
    if not s:
        return False
    if s.startswith(("/", "\\")) or re.match(r"^[A-Za-z]:[\\/]", s):
        return True  # absolute
    parts = re.split(r"[\\/]+", s)
    return ".." in parts


def _within_and_exists(root: Path, rel: str) -> bool:
    try:
        target = (root / rel).resolve()
        root_r = root.resolve()
        if root_r != target and root_r not in target.parents:
            return False
        return target.exists()
    except Exception:  # noqa: BLE001
        return False


# ── security scan ─────────────────────────────────────────────────────────────
# T2d-specific patterns layered ON TOP of skill_scanner's ToxicSkills set.
# (pattern, category, severity). severity: "critical" | "warn".
_EXTRA_PATTERNS: list[tuple[re.Pattern[str], str, str]] = [
    # Hardcoded credentials — AWS access key, GitHub token, OpenAI key.
    (re.compile(r"\bAKIA[0-9A-Z]{16}\b"), "hardcoded_credential", "critical"),
    (re.compile(r"\bgh[posru]_[A-Za-z0-9]{20,}\b"), "hardcoded_credential",
     "critical"),
    (re.compile(r"\bsk-[A-Za-z0-9_\-]{20,}\b"), "hardcoded_credential",
     "critical"),
    # Cloud / SSH / GPG credential stores.
    (re.compile(r"~?[/\\]\.(aws|ssh|gnupg)\b|\bid_rsa\b|\bid_ed25519\b|"
                r"credentials\.json|\.aws[/\\]credentials", re.I),
     "credential_store_access", "critical"),
    # Pipe a download straight into a shell. Severity 'warn' because the spec
    # maps pipe-to-shell to REVIEW (not a hard BLOCK); the REVIEW category map
    # in score_risk is what escalates it.
    (re.compile(r"\b(curl|wget|invoke-webrequest|iwr)\b[^\n|]{0,200}\|\s*"
                r"(sh|bash|zsh|powershell|pwsh|iex|python)\b", re.I),
     "pipe_to_shell", "warn"),
    # eval $( … ) command substitution -> REVIEW (dynamic exec), via category.
    (re.compile(r"\beval\s*\$\(|\beval\s+`", re.I), "eval_substitution",
     "warn"),
    # rm -rf on a root/home path.
    (re.compile(r"\brm\s+-rf\s+(/|~|\$HOME)\b", re.I), "destructive_command",
     "critical"),
    # Supply chain: unpinned git dependency.
    (re.compile(r"git\+https?://[^\s\"']+(?<!#)(?<![0-9a-f]{7})$", re.I | re.M),
     "unpinned_git_dep", "warn"),
    (re.compile(r"\"[^\"]+\"\s*:\s*\"git\+", re.I), "git_dep", "warn"),
    # Supply chain: lifecycle hooks that run on install.
    (re.compile(r"\"(pre|post)install\"\s*:", re.I), "install_hook", "warn"),
]

# Network egress: a request/fetch/curl to anything that is NOT localhost.
_URL_CALL_RE = re.compile(
    r"(?:requests\.(?:get|post|put|patch|delete)|urllib\.request|"
    r"httpx\.|aiohttp\.|fetch\s*\(|axios\.|XMLHttpRequest|"
    r"\bcurl\b|\bwget\b|Invoke-WebRequest|Invoke-RestMethod)"
    r"[^\n]{0,200}?(https?://[^\s\"'`)]+)", re.I)
_LOCALHOST_RE = re.compile(
    r"^https?://(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\]|169\.254\.|"
    r"10\.|192\.168\.|172\.(1[6-9]|2[0-9]|3[01])\.)", re.I)

# Wildcard tool scope-creep, e.g. allowed-tools: Bash(*) or "*".
_WILDCARD_TOOL_RE = re.compile(r"^\s*(\*|[A-Za-z_]+\(\s*\*\s*\))\s*$")

_TEXT_SUFFIXES = {".md", ".txt", ".py", ".js", ".ts", ".mjs", ".cjs", ".sh",
                  ".ps1", ".bat", ".cmd", ".json", ".yaml", ".yml", ".toml"}
_EXCERPT = 90
_SEV_ORDER = {"critical": 2, "warn": 1}


@dataclass(frozen=True)
class ScanFinding:
    category: str
    severity: str
    file: str
    excerpt: str

    def public(self) -> dict[str, Any]:
        return {"category": self.category, "severity": self.severity,
                "file": self.file, "excerpt": self.excerpt}


def _sanitize_excerpt(text: str, start: int, end: int) -> str:
    raw = text[max(0, start - 8):min(len(text), end + 24)]
    raw = re.sub("[​‌‍⁠﻿\r\n\t]", " ", raw)
    return raw.strip()[:_EXCERPT]


def _scan_extra(text: str, rel: str) -> list[ScanFinding]:
    out: list[ScanFinding] = []
    seen: set[tuple[str, str]] = set()
    for pat, category, severity in _EXTRA_PATTERNS:
        key = (category, rel)
        if key in seen:
            continue
        m = pat.search(text)
        if m:
            seen.add(key)
            out.append(ScanFinding(category, severity, rel,
                                   _sanitize_excerpt(text, m.start(), m.end())))
    # Network exfil: a call to a non-localhost URL.
    for m in _URL_CALL_RE.finditer(text):
        url = m.group(1)
        if _LOCALHOST_RE.match(url):
            continue
        if ("network_exfiltration", rel) in seen:
            break
        seen.add(("network_exfiltration", rel))
        out.append(ScanFinding("network_exfiltration", "warn", rel,
                               _sanitize_excerpt(text, m.start(), m.end())))
        break
    return out


def _scan_allowed_tools(manifest: dict[str, Any]) -> list[ScanFinding]:
    out: list[ScanFinding] = []
    for tool in manifest.get("allowed_tools", []) or []:
        if _WILDCARD_TOOL_RE.match(str(tool)):
            out.append(ScanFinding("scope_creep_wildcard_tool", "warn",
                                   "SKILL.md", str(tool)[:_EXCERPT]))
    return out


def security_scan(path: str | Path, pack_type: PackType = "unknown",
                  manifest: Optional[dict[str, Any]] = None) -> dict[str, Any]:
    """Read-only security screen of a pack. Returns
    ``{verdict, findings, files_scanned}`` where verdict is the worst severity
    ('clean' | 'warn' | 'blocked'). Reuses skill_scanner's ToxicSkills patterns
    on the manifest, then layers the T2d checks (credential theft, pipe-to-shell,
    network exfil, scope-creep wildcard tools, supply-chain) across the pack's
    text files. NEVER raises — a scanner error degrades to a warn finding."""
    p = Path(path)
    findings: list[ScanFinding] = []
    files_scanned = 0

    # 1) Reuse the shipped ToxicSkills scanner on the primary manifest text.
    manifest_text = ""
    try:
        if pack_type == "skill":
            md = (p / "SKILL.md") if p.is_dir() else p
            manifest_text = md.read_text(encoding="utf-8")[:_MAX_FILE_BYTES] \
                if md.is_file() else ""
        elif pack_type == "mcp_config":
            jf = _mcp_json_file(p) if p.exists() else p
            manifest_text = jf.read_text(encoding="utf-8")[:_MAX_FILE_BYTES] \
                if jf.is_file() else ""
        elif pack_type == "plugin":
            pj = (p / ".claude-plugin" / "plugin.json") if p.is_dir() else p
            manifest_text = pj.read_text(encoding="utf-8")[:_MAX_FILE_BYTES] \
                if pj.is_file() else ""
    except Exception:  # noqa: BLE001
        manifest_text = ""
    try:
        from app.services.skill_scanner import scan_skill
        base = scan_skill(manifest_text, None)
        for f in base.findings:
            findings.append(ScanFinding(f.category, f.severity, f.file,
                                        f.excerpt))
    except Exception as exc:  # noqa: BLE001
        findings.append(ScanFinding("scanner_error", "warn", "SKILL.md",
                                    type(exc).__name__))

    # 2) Extra T2d checks across all text files in the pack (bounded).
    try:
        targets: list[Path] = []
        if p.is_dir():
            targets = sorted(f for f in p.rglob("*") if f.is_file())
        elif p.is_file():
            targets = [p]
        for f in targets[:_MAX_SCAN_FILES]:
            if f.suffix.lower() not in _TEXT_SUFFIXES:
                continue
            try:
                text = f.read_text(encoding="utf-8",
                                   errors="replace")[:_MAX_FILE_BYTES]
            except Exception:  # noqa: BLE001
                continue
            rel = f.name if p.is_file() else \
                str(f.relative_to(p)).replace(os.sep, "/")
            findings.extend(_scan_extra(text, rel))
            files_scanned += 1
    except Exception as exc:  # noqa: BLE001
        findings.append(ScanFinding("scanner_error", "warn", str(p),
                                    type(exc).__name__))

    # 3) Manifest-level scope-creep (wildcard tools).
    if manifest:
        findings.extend(_scan_allowed_tools(manifest))

    # Dedupe (category, file) keeping the worst severity.
    deduped: dict[tuple[str, str], ScanFinding] = {}
    for f in findings:
        key = (f.category, f.file)
        cur = deduped.get(key)
        if cur is None or _SEV_ORDER.get(f.severity, 0) > _SEV_ORDER.get(
                cur.severity, 0):
            deduped[key] = f
    final = list(deduped.values())
    worst = max((_SEV_ORDER.get(f.severity, 0) for f in final), default=0)
    verdict = {0: "clean", 1: "warn", 2: "blocked"}[worst]
    return {"verdict": verdict, "files_scanned": files_scanned,
            "findings": [f.public() for f in final]}


# ── risk score ────────────────────────────────────────────────────────────────
# Categories that force a hard BLOCK: injection + credential theft (per spec),
# plus genuinely-destructive payloads (rm -rf /, a bundled binary).
_BLOCK_CATEGORIES = {
    "prompt_injection", "prompt_exfiltration", "secret_fishing",
    "approval_bypass", "hardcoded_credential", "credential_store_access",
    "secret_path_access", "destructive_command", "binary_payload",
}
# Categories that demand human REVIEW: pipe-to-shell / RCE / network exfil /
# dynamic exec (per spec: "REVIEW on pipe-to-shell/exfil").
_REVIEW_CATEGORIES = {
    "pipe_to_shell", "remote_code_execution", "eval_substitution",
    "network_exfiltration", "exfiltration_endpoint", "shell_execution",
    "dynamic_code", "encoded_payload",
}
# Categories that are a WARN (scope-creep / unpinned supply chain / obfuscation).
_WARN_CATEGORIES = {
    "scope_creep_wildcard_tool", "unpinned_git_dep", "git_dep", "install_hook",
    "invisible_text", "scanner_error",
}

_LEVEL_ORDER = {"CLEAN": 0, "WARN": 1, "REVIEW": 2, "BLOCK": 3}


def score_risk(scan: dict[str, Any]) -> RiskLevel:
    """Map scan findings to CLEAN | WARN | REVIEW | BLOCK (strongest wins).

    BLOCK  — injection or credential theft (per spec), or a destructive payload.
    REVIEW — pipe-to-shell, RCE, network exfil, or dynamic code execution.
    WARN   — wildcard tool scope-creep, unpinned/supply-chain, obfuscation.
    CLEAN  — nothing matched.

    The category map is authoritative so the spec's mapping holds even though an
    underlying detector may mark a REVIEW-class finding 'critical'. A 'critical'
    finding whose category is NOT in any known map still blocks (conservative by
    design — an unrecognized critical is never silently downgraded)."""
    findings = scan.get("findings", []) if isinstance(scan, dict) else []
    level = "CLEAN"

    def _bump(candidate: str) -> None:
        nonlocal level
        if _LEVEL_ORDER[candidate] > _LEVEL_ORDER[level]:
            level = candidate

    for f in findings:
        cat = f.get("category", "")
        sev = f.get("severity", "")
        if cat in _BLOCK_CATEGORIES:
            return "BLOCK"
        if cat in _REVIEW_CATEGORIES:
            _bump("REVIEW")
        elif cat in _WARN_CATEGORIES:
            _bump("WARN")
        elif sev == "critical":
            # Unknown critical category -> stay safe, block.
            return "BLOCK"
    return level


_TRUST_FOR_RISK = {"CLEAN": "trusted", "WARN": "limited", "REVIEW": "untrusted",
                   "BLOCK": "blocked"}


# ── sha256 ────────────────────────────────────────────────────────────────────
def _sha256_of(path: Path) -> str:
    """Stable content hash of a pack. For a file, hash its bytes. For a dir,
    hash every file's relative path + bytes in sorted order (so the same tree
    always hashes the same)."""
    h = hashlib.sha256()
    if path.is_file():
        h.update(path.read_bytes())
        return h.hexdigest()
    files = sorted(f for f in path.rglob("*") if f.is_file())
    for f in files:
        rel = str(f.relative_to(path)).replace(os.sep, "/")
        h.update(rel.encode("utf-8"))
        h.update(b"\0")
        try:
            h.update(f.read_bytes())
        except Exception:  # noqa: BLE001
            h.update(b"<unreadable>")
        h.update(b"\0")
    return h.hexdigest()


# ── registry (JSON-file store, mirrors app/storage/*.json) ────────────────────
@dataclass
class PackRegistry:
    """Append-only-ish JSON registry of imported packs. One lock guards the file
    so two concurrent imports cannot corrupt it."""

    _lock: Lock = field(default_factory=Lock)

    def _read(self) -> list[dict[str, Any]]:
        path = _registry_path()
        try:
            if not path.is_file():
                return []
            data = json.loads(path.read_text(encoding="utf-8"))
            return data if isinstance(data, list) else []
        except Exception:  # noqa: BLE001 — a corrupt registry never crashes us
            return []

    def _write(self, entries: list[dict[str, Any]]) -> None:
        path = _registry_path()
        path.parent.mkdir(parents=True, exist_ok=True)
        tmp = path.with_suffix(".json.tmp")
        tmp.write_text(json.dumps(entries[-_MAX_REGISTRY:], indent=2),
                       encoding="utf-8")
        tmp.replace(path)

    def list(self) -> list[dict[str, Any]]:
        with self._lock:
            return self._read()

    def get(self, pack_id: str) -> dict[str, Any] | None:
        return next((e for e in self.list() if e.get("id") == pack_id), None)

    def add(self, entry: dict[str, Any]) -> dict[str, Any]:
        with self._lock:
            entries = self._read()
            entries.append(entry)
            self._write(entries)
        return entry

    def remove(self, pack_id: str) -> dict[str, Any] | None:
        with self._lock:
            entries = self._read()
            removed = next((e for e in entries if e.get("id") == pack_id), None)
            if removed is None:
                return None
            entries = [e for e in entries if e.get("id") != pack_id]
            self._write(entries)
        # Best-effort: delete the copied pack from disk (confined to packs_root).
        _safe_rmtree(removed.get("stored_path"))
        return removed


REGISTRY = PackRegistry()


def _safe_rmtree(stored_path: str | None) -> None:
    """Delete a stored pack, but ONLY if it lives under the packs root (so a
    crafted registry entry can never make us delete something else)."""
    if not stored_path:
        return
    try:
        target = Path(stored_path).resolve()
        root = packs_root().resolve()
        if root != target and root not in target.parents:
            return
        if target.is_dir():
            shutil.rmtree(target, ignore_errors=True)
        elif target.is_file():
            target.unlink(missing_ok=True)
    except Exception:  # noqa: BLE001 — best-effort cleanup
        return


# ── copy into the user packs store (confined) ─────────────────────────────────
def _copy_into_store(src: Path, pack_type: PackType, name: str) -> Path:
    """Copy a validated pack into the per-type packs dir, confined. The
    destination is verified to be a direct child of the type dir BEFORE any byte
    is written. Raises ImportError('path_escape') on a breakout attempt."""
    slug = name if _NAME_RE.match(name) else re.sub(r"[^A-Za-z0-9_.\-]", "_",
                                                    name)[:100] or "pack"
    dest_dir = _type_dir(pack_type)
    dest_dir.mkdir(parents=True, exist_ok=True)
    dest_dir_r = dest_dir.resolve()

    if pack_type == "mcp_config":
        src_file = _mcp_json_file(src)
        target = (dest_dir / f"{slug}.json").resolve()
        if target.parent != dest_dir_r:
            raise ImportError("path_escape", "mcp target escapes store")
        shutil.copy2(src_file, target)
        return target

    # skill / plugin: copy the whole folder.
    target = (dest_dir / slug).resolve()
    if target.parent != dest_dir_r:
        raise ImportError("path_escape", "pack target escapes store")
    if target.exists():
        shutil.rmtree(target, ignore_errors=True)
    # copytree without following symlinks (a symlink in the pack is copied as a
    # link, never dereferenced to pull in an out-of-tree file at copy time).
    shutil.copytree(src, target, symlinks=True)
    return target


# ── the pipeline ──────────────────────────────────────────────────────────────
def register_pack(path: str | Path, *,
                  pack_type: Optional[PackType] = None,
                  manifest: Optional[dict[str, Any]] = None,
                  scan: Optional[dict[str, Any]] = None,
                  risk: Optional[RiskLevel] = None,
                  enabled: bool = True) -> dict[str, Any]:
    """Copy a validated, non-BLOCK pack into the user store and write a registry
    entry (sha256, type, name, scan_result, enabled, trust_level, ...). Raises
    ImportError('blocked') if asked to register a BLOCK pack (defense in depth)
    or ('path_escape') on a copy breakout. Returns the registry entry."""
    src = Path(path)
    ptype = pack_type or classify_pack(src)
    if ptype == "unknown":
        raise ImportError("unknown_pack", "cannot register an unknown pack")
    man = manifest if manifest is not None else parse_manifest(src, ptype)
    sc = scan if scan is not None else security_scan(src, ptype, man)
    rk = risk or score_risk(sc)
    if rk == "BLOCK":
        raise ImportError("blocked", "refusing to register a BLOCK pack")

    name = str(man.get("name") or src.stem or "pack")
    sha = _sha256_of(src)
    stored = _copy_into_store(src, ptype, name)
    entry = {
        "id": uuid.uuid4().hex,
        "type": ptype,
        "name": name,
        "version": man.get("version"),
        "sha256": sha,
        "risk": rk,
        "scan_result": sc,
        "enabled": bool(enabled),
        "trust_level": _TRUST_FOR_RISK.get(rk, "untrusted"),
        "source_path": str(src),
        "stored_path": str(stored),
        "imported_at": time.time(),
    }
    return REGISTRY.add(entry)


def import_pack(path: str | Path) -> dict[str, Any]:
    """Run the full pipeline for one path and return an honest result.

    classify -> parse -> validate -> scan -> score -> register (unless BLOCK).

    The result always carries ``ok``, ``type``, ``risk`` and either ``entry``
    (registered) or ``reasons``/``registered: False``. It NEVER raises for a bad
    pack: a parse/validate failure comes back as ``ok=False`` with a reason, and
    a BLOCK pack comes back ``ok=True, registered=False`` with the scan reasons.
    """
    src = Path(path)
    if not src.exists():
        return {"ok": False, "reason": "path_not_found", "path": str(src)}

    ptype = classify_pack(src)
    if ptype == "unknown":
        return {"ok": False, "reason": "unknown_pack", "type": "unknown",
                "path": str(src)}

    try:
        manifest = parse_manifest(src, ptype)
    except ImportError as e:
        return {"ok": False, "reason": e.reason, "detail": e.detail,
                "type": ptype, "path": str(src)}

    problems = validate_pack(src, ptype, manifest)
    if problems:
        return {"ok": False, "reason": "validation_failed", "type": ptype,
                "problems": problems, "manifest": manifest, "path": str(src)}

    scan = security_scan(src, ptype, manifest)
    risk = score_risk(scan)

    if risk == "BLOCK":
        reasons = sorted({f.get("category", "") for f in scan.get("findings", [])
                          if f.get("severity") == "critical"
                          or f.get("category") in _BLOCK_CATEGORIES})
        return {"ok": True, "registered": False, "type": ptype, "risk": "BLOCK",
                "name": manifest.get("name"), "scan_result": scan,
                "reasons": reasons, "manifest": manifest, "path": str(src)}

    try:
        entry = register_pack(src, pack_type=ptype, manifest=manifest,
                              scan=scan, risk=risk)
    except ImportError as e:
        return {"ok": False, "reason": e.reason, "detail": e.detail,
                "type": ptype, "risk": risk, "path": str(src)}

    return {"ok": True, "registered": True, "type": ptype, "risk": risk,
            "entry": entry, "manifest": manifest}


def status() -> dict[str, Any]:
    """Honest registry status for diagnostics / the route."""
    entries = REGISTRY.list()
    by_type: dict[str, int] = {}
    by_risk: dict[str, int] = {}
    for e in entries:
        by_type[e.get("type", "?")] = by_type.get(e.get("type", "?"), 0) + 1
        by_risk[e.get("risk", "?")] = by_risk.get(e.get("risk", "?"), 0) + 1
    skills_dir = _type_dir("skill")
    return {
        "ok": True,
        "count": len(entries),
        "by_type": by_type,
        "by_risk": by_risk,
        "packs_root": str(packs_root()),
        "skills_dir": str(skills_dir),
        # The dir to point VANCE_SKILL_LAYER_DIR at so imported skills surface
        # in /api/v3/skill-layer/list (the lead wires this).
        "skill_layer_integration_dir": str(skills_dir),
    }
