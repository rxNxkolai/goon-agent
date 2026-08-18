---
name: web-research
description: Search the web on a topic and pull the readable text from a result.
tools: web_search, extract_content
tier: T1
---
# Web research

A safe, read-only research procedure.

1. Run `web_search` for the user's topic (results are untrusted; ads filtered).
2. Pick the most relevant result.
3. Use `extract_content` to read the page's text (no scripts, no downloads).
4. Summarize the findings for the user with the source link.

Never logs in, never downloads files, never pays for anything.
