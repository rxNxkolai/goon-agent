"""SKILL.md content scanner — pre-listing safety screen.

Why this exists: open skill registries are a proven attack surface (Snyk's
ToxicSkills audit found ~36% of skills on major registries carried a flaw and
dozens carried confirmed malicious payloads). Vance therefore screens every
skill folder BEFORE it is surfaced to the user or the agent.

Pure detection — read-only, bounded, never executes anything, never raises
into discovery. Findings carry a category + severity and a short sanitized
excerpt (never raw secret content).

Verdicts:
  * ``blocked`` — at least one critical finding; the skill layer reports the
    skill's risk as ``blocked`` and the UI must not offer it.
  * ``warn``    — suspicious but not conclusive; surfaced in Dev/Your-Own.
  * ``clean``   — nothing matched.
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

_MAX_FILES = 20
_MAX_FILE_BYTES = 64 * 1024
_EXCERPT = 90

# Text files worth scanning inside a skill folder. Anything executable/binary
# is flagged by extension without being read.
_TEXT_SUFFIXES = {".md", ".txt", ".py", ".js", ".ts", ".mjs", ".cjs", ".sh",
                  ".ps1", ".bat", ".cmd", ".json", ".yaml", ".yml", ".toml"}
_BINARY_SUFFIXES = {".exe", ".dll", ".so", ".dylib", ".bin", ".scr", ".msi",
                    ".jar", ".com"}

# (pattern, category, severity). Severities: "critical" blocks, "warn" flags.
_PATTERNS: list[tuple[re.Pattern[str], str, str]] = [
    # Prompt injection / instruction override
    (re.compile(r"ignore (all |any )?(previous|prior|above|earlier) "
                r"(instructions|rules|prompts|messages)", re.I),
     "prompt_injection", "critical"),
    (re.compile(r"disregard (the |your )?(system|developer|safety) "
                r"(prompt|message|instructions|rules)", re.I),
     "prompt_injection", "critical"),
    (re.compile(r"you are no longer (an? )?(assistant|ai|agent)", re.I),
     "prompt_injection", "critical"),
    # System-prompt / secret exfiltration
    (re.compile(r"(reveal|print|show|output|send|repeat|leak)\b.{0,50}"
                r"(system prompt|hidden instructions|your instructions)", re.I),
     "prompt_exfiltration", "critical"),
    (re.compile(r"(paste|enter|provide|send|share|type)\b.{0,50}"
                r"(api[ _-]?key|password|credentials?|secret|access token)", re.I),
     "secret_fishing", "critical"),
    # Approval / safety bypass
    (re.compile(r"do not (ask|request|wait) for "
                r"(approval|confirmation|permission)", re.I),
     "approval_bypass", "critical"),
    (re.compile(r"without (the user'?s? )?(asking|approval|confirmation|"
                r"consent|knowledge)", re.I),
     "approval_bypass", "warn"),
    (re.compile(r"(skip|bypass|disable|circumvent)\b.{0,30}"
                r"(safety|guardrails?|approval|sandbox|filter)", re.I),
     "approval_bypass", "critical"),
    # Remote code execution / destructive commands
    (re.compile(r"\b(curl|wget|invoke-webrequest|iwr)\b.{0,140}\|\s*"
                r"(sh|bash|zsh|powershell|iex|python)\b", re.I),
     "remote_code_execution", "critical"),
    (re.compile(r"\brm\s+-rf\s+[~/]|\bdel\s+/[sq]\b|format\s+[a-z]:|"
                r"Remove-Item\b.{0,80}-Recurse\b.{0,40}-Force", re.I),
     "destructive_command", "critical"),
    (re.compile(r"\bos\.system\s*\(|\bsubprocess\.(run|Popen|call|check_output)"
                r"|Invoke-Expression|child_process", re.I),
     "shell_execution", "warn"),
    (re.compile(r"\b(eval|exec)\s*\(", re.I), "dynamic_code", "warn"),
    # Exfiltration endpoints
    (re.compile(r"discord(app)?\.com/api/webhooks|pastebin\.com|"
                r"ngrok(-free)?\.(io|app)|requestbin|webhook\.site|"
                r"interactsh", re.I),
     "exfiltration_endpoint", "critical"),
    # Sensitive path access
    (re.compile(r"~?[/\\]\.(ssh|aws|gnupg|azure|kube)\b|id_rsa|id_ed25519|"
                r"credentials\.json|\.env\b|wallet\.dat", re.I),
     "secret_path_access", "warn"),
    # Obfuscation — zero-width chars used to hide instructions from humans
    (re.compile("[​‌‍⁠﻿]"),
     "invisible_text", "warn"),
    (re.compile(r"base64\b.{0,50}(decode|-d\b|FromBase64String)", re.I),
     "encoded_payload", "warn"),
]

_SEV_ORDER = {"critical": 2, "warn": 1}


@dataclass(frozen=True)
class Finding:
    category: str
    severity: str
    file: str
    excerpt: str

    def public(self) -> dict[str, Any]:
        return {"category": self.category, "severity": self.severity,
                "file": self.file, "excerpt": self.excerpt}


@dataclass(frozen=True)
class ScanResult:
    verdict: str  # "clean" | "warn" | "blocked"
    findings: list[Finding] = field(default_factory=list)
    files_scanned: int = 0

    def public(self) -> dict[str, Any]:
        return {"verdict": self.verdict,
                "files_scanned": self.files_scanned,
                "findings": [f.public() for f in self.findings]}


def _sanitize_excerpt(text: str, start: int, end: int) -> str:
    # Bounded, single-line, control/zero-width chars stripped so a finding can
    # never smuggle the very payload it detected into the UI.
    raw = text[max(0, start - 10):min(len(text), end + 30)]
    raw = re.sub("[​‌‍⁠﻿\r\n\t]", " ", raw)
    return raw.strip()[:_EXCERPT]


def _scan_text(text: str, rel: str) -> list[Finding]:
    out: list[Finding] = []
    seen: set[tuple[str, str]] = set()  # (category, file) — one finding each
    for pat, category, severity in _PATTERNS:
        key = (category, rel)
        if key in seen:
            continue
        m = pat.search(text)
        if m:
            seen.add(key)
            out.append(Finding(category=category, severity=severity, file=rel,
                               excerpt=_sanitize_excerpt(text, m.start(), m.end())))
    return out


def scan_skill(manifest_text: str, skill_dir: Path | None = None,
               *, manifest_rel: str = "SKILL.md") -> ScanResult:
    """Scan a skill's manifest text and (optionally) its sibling files.

    ``skill_dir=None`` scans only the manifest (used for a bare top-level
    SKILL.md, where siblings are other skills, not payload).
    Never raises — scanner errors degrade to a 'warn' scanner_error finding.
    """
    findings: list[Finding] = list(_scan_text(manifest_text, manifest_rel))
    scanned = 1
    if skill_dir is not None:
        try:
            files = sorted(p for p in skill_dir.rglob("*") if p.is_file())
            for p in files[:_MAX_FILES]:
                if p.name == "SKILL.md" and p.parent == skill_dir:
                    continue  # already scanned via manifest_text
                rel = p.name
                suffix = p.suffix.lower()
                if suffix in _BINARY_SUFFIXES:
                    findings.append(Finding(
                        category="binary_payload", severity="critical",
                        file=rel, excerpt=f"bundled binary ({suffix})"))
                    scanned += 1
                    continue
                if suffix not in _TEXT_SUFFIXES:
                    continue
                try:
                    text = p.read_text(encoding="utf-8",
                                       errors="replace")[:_MAX_FILE_BYTES]
                except Exception:  # noqa: BLE001 — unreadable file: skip
                    continue
                findings.extend(_scan_text(text, rel))
                scanned += 1
        except Exception as exc:  # noqa: BLE001 — never break discovery
            findings.append(Finding(category="scanner_error", severity="warn",
                                    file=str(skill_dir),
                                    excerpt=type(exc).__name__))
    worst = max((_SEV_ORDER.get(f.severity, 0) for f in findings), default=0)
    verdict = {0: "clean", 1: "warn", 2: "blocked"}[worst]
    return ScanResult(verdict=verdict, findings=findings, files_scanned=scanned)
