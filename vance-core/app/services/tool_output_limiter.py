"""Tool-output limiting (TOKEN_OPTIMIZATION_PLAN §tool_output_limits).

Large tool output (browser DOM, file dumps, search) is NOT injected raw
into a model prompt. It is deduped, capped with a clear truncation
marker, secret-redacted, and — if huge — written to an artifact file in
`app/storage/` and referenced instead of re-fed. Records the
original→kept compression ratio for the cost tracker.
"""

from __future__ import annotations

import hashlib
import time
from dataclasses import dataclass
from pathlib import Path

from app.services.secret_redactor import redact

_STORAGE = Path(__file__).resolve().parent.parent / "storage"
_CAP_CHARS = 4_000          # max chars fed back into the model
_ARTIFACT_THRESHOLD = 8_000  # above this, persist full output as artifact
_TRUNC = "\n…[truncated by Vance tool-output limiter]…"


@dataclass
class LimitedOutput:
    summary: str
    truncated: bool
    artifact_ref: str | None
    original_chars: int
    kept_chars: int

    @property
    def ratio(self) -> float:
        if not self.original_chars:
            return 1.0
        return round(self.kept_chars / self.original_chars, 4)

    def as_dict(self) -> dict:
        return {"summary": self.summary, "truncated": self.truncated,
                "artifact_ref": self.artifact_ref,
                "original_chars": self.original_chars,
                "kept_chars": self.kept_chars, "ratio": self.ratio}


def _dedupe_lines(text: str) -> str:
    seen: set[str] = set()
    out: list[str] = []
    for line in text.splitlines():
        k = line.strip()
        if k and k in seen:
            continue
        if k:
            seen.add(k)
        out.append(line)
    return "\n".join(out)


def limit(output: str, *, kind: str = "generic",
          persist: bool = True) -> LimitedOutput:
    raw = output or ""
    original = len(raw)
    deduped = _dedupe_lines(raw)
    # Redact BEFORE anything is stored or summarized — no secrets leak.
    safe = redact(deduped)

    artifact_ref: str | None = None
    if persist and original > _ARTIFACT_THRESHOLD:
        try:
            _STORAGE.mkdir(parents=True, exist_ok=True)
            h = hashlib.sha1(safe.encode("utf-8", "ignore")).hexdigest()[:12]
            name = f"artifact-{kind}-{int(time.time())}-{h}.txt"
            (_STORAGE / name).write_text(safe, encoding="utf-8")
            artifact_ref = name
        except OSError:
            artifact_ref = None

    truncated = len(safe) > _CAP_CHARS
    kept = safe[:_CAP_CHARS] + (_TRUNC if truncated else "")
    if artifact_ref:
        kept += f"\n[full output stored as artifact: {artifact_ref}]"
    return LimitedOutput(summary=kept, truncated=truncated,
                         artifact_ref=artifact_ref, original_chars=original,
                         kept_chars=len(kept))


def status() -> dict:
    return {"ok": True, "cap_chars": _CAP_CHARS,
            "artifact_threshold": _ARTIFACT_THRESHOLD,
            "dedupes": True, "redacts_secrets": True}


TOOL_OUTPUT_LIMITER_STATUS = status
