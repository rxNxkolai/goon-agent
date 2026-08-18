---
name: daily-digest
description: Prepare a short daily digest and preview when it would run.
tools: summarize, schedule_dry_run
tier: T0
---
# Daily digest

1. Gather the text the user wants digested (notes, tasks, messages they paste).
2. Use `summarize` to produce a concise digest (runs on a cheap local model
   when available).
3. Optionally `schedule_dry_run` a daily run — preview only; nothing executes
   and nothing is sent until the user sets it up and approves.

Purely text + scheduling preview. No sends, no payments.
