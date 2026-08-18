"""Redacting log filter — strips secrets from all log records.

Redacts: Bearer tokens, sk-/anthropic keys, JWTs, OpenClaw gateway
token/password, cookies, auth headers. Installed on the root logger so
no subsystem can leak a secret to stdout/files.
"""

from __future__ import annotations

import logging
import re

_PATTERNS: list[tuple[re.Pattern[str], str]] = [
    (re.compile(r"(?i)bearer\s+[A-Za-z0-9._\-]+"), "Bearer [REDACTED]"),
    (re.compile(r"sk-[A-Za-z0-9._\-]{8,}"), "sk-[REDACTED]"),
    (re.compile(r"sk-ant-[A-Za-z0-9._\-]{8,}"), "sk-ant-[REDACTED]"),
    (re.compile(r"eyJ[A-Za-z0-9._\-]{10,}"), "[JWT_REDACTED]"),
    (re.compile(r"(?i)(authorization|cookie|x-openclaw-token)\s*[:=]\s*\S+"), r"\1: [REDACTED]"),
    (
        re.compile(r"(?i)(OPENCLAW_GATEWAY_(?:TOKEN|PASSWORD)|GHOST_OPENCLAW_TOKEN)\s*[:=]\s*\S+"),
        r"\1=[REDACTED]",
    ),
]


def redact(text: str) -> str:
    for pat, repl in _PATTERNS:
        text = pat.sub(repl, text)
    return text


class SecretRedactFilter(logging.Filter):
    def filter(self, record: logging.LogRecord) -> bool:
        # Render with the ORIGINAL typed args first (so e.g. httpx's
        # `%d` status-code arg formats correctly), then redact the final
        # string and clear args. This keeps the redaction guarantee
        # without ever breaking %-formatting downstream.
        try:
            rendered = record.getMessage()
        except Exception:
            rendered = str(record.msg)
        record.msg = redact(rendered)
        record.args = ()
        return True


def install(level: int = logging.INFO) -> None:
    root = logging.getLogger()
    if not root.handlers:
        logging.basicConfig(level=level)
    flt = SecretRedactFilter()
    root.addFilter(flt)
    for h in root.handlers:
        h.addFilter(flt)
