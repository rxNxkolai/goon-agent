# Vendored OpenClaw — pinned

| Field | Value |
|---|---|
| Upstream | `https://github.com/openclaw/openclaw.git` (branch `main`) |
| **Pinned commit** | `cde21de82854a7136ab020d04cd11399a6bca555` |
| describe | `v2026.4.11-beta.1-47-gcde21de828` |
| Package | `openclaw` v`2026.4.11-beta.1` (MIT) |
| Wire protocol | `PROTOCOL_VERSION = 3` |
| Node engine | `>= 22.14` (verified running on 25.8.1) |
| Pkg manager | `pnpm@10.32.1` · build `node scripts/build-all.mjs` · UI `pnpm ui:build` |

## Vendoring strategy (decision)

A multi-GB byte copy of the built monorepo (with `node_modules`) into the
repo was rejected: slow on Windows, bloats git, and the build is already
reproducible from the pin. Instead:

1. **Pin of record:** this file + the commit hash above are authoritative.
2. **Reproducible vendor:** `scripts/vendor-openclaw.ps1` does a pinned
   shallow clone + `git checkout cde21de8…` + install + build into
   `vance-core/vendor/openclaw/`.
3. **Active source:** the OpenClaw supervisor resolves the runtime dir via
   `OPENCLAW_DIR` env, defaulting to this `vendor/openclaw/` if populated,
   else the existing built clone at
   `C:\Users\nikol\projects\ghost-claw-integration\openclaw` (already at
   commit `cde21de8…`, `dist/entry.js` built, gateway verified live).

This keeps the pin authoritative and the runtime working today without a
wasteful copy. Do NOT edit OpenClaw internals — all Vance behavior lives
in `vance-core/app`.

## Hard rules

- No OpenClaw identifier renames.
- No marketplace / ClawHub / unreviewed plugin loading (in-process, unsandboxed).
- The gateway shared secret (`OPENCLAW_GATEWAY_TOKEN`) = full operator power;
  it stays private to Vance Core and is never exposed to the frontend.
