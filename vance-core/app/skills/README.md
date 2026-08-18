# Vance skills (SKILL.md procedural layer)

Each skill is a folder containing a `SKILL.md` manifest. This is Vance's
procedural-memory layer, inspired by the Hermes / OpenClaw / Claude skill
convention — **adapted, not vendored**. Skills here are Vance-authored examples.

## Format

```markdown
---
name: web-research
description: One-line, user-facing summary of what the skill does.
tools: web_search, extract_content      # comma/newline separated
tier: T1                                 # T0 safe · T1 low · T2 medium · T3 high
---
# Title

Step-by-step procedure the agent can follow…
```

## How Vance uses it

- **Discovery is read-only.** Vance reads only `SKILL.md`; it never reads
  arbitrary or secret files (`.env`, `*.key`, `*.pem`, `credentials*`, `auth*`
  are skipped). It never executes a skill from this layer.
- **Tools are mapped + checked.** Each declared tool is mapped to a known safe
  action class. Declaring a forbidden class (payment / login / credential /
  download / upload / delete / send) flags the skill `blocked` — it is never
  silently trusted.
- **Mode-aware.** Simple mode shows a friendly "what it can do" summary; Dev /
  Your-Own see the full tool mapping, source path, and a body summary.
- **Invocation is separate.** A skill is only ever run through the normal
  `/chat` + task engine path, with the usual risk/approval gates — never from
  this layer.

To add your own skills, set `VANCE_SKILL_LAYER_DIR` to a folder of
`<skill-name>/SKILL.md` directories.
