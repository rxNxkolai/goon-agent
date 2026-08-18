---
name: safe-browsing
description: Open an allow-listed page and read it, asking before any interaction.
tools: navigate, scroll, extract_content
tier: T1
---
# Safe browsing

1. `navigate` to an allow-listed URL (off-list domains are refused).
2. `scroll` to load the part of the page you need (read-only).
3. `extract_content` to read the visible text.

Any click/type is a separate, approval-gated step. This skill never logs in,
never downloads, and never submits payment.
