# Goon Agent

A local-first desktop AI operator. It runs on your machine, connects to your tools and
accounts, and carries out multi-step work tasks on your behalf, with your approval and a
receipt for every action it takes.

Goon Agent is not a chat wrapper. The loop is: you describe a task, it plans, it asks
permission before anything that touches the outside world, it executes, and it writes down
what it did and what it cost.

**Status: early-access beta.** The core loop (chat, browser tasks, approvals, receipts,
BYOK model keys) works end to end. Connectors, multi-agent orchestration, and voice are
partly built and partly scaffolded. The repo is honest about which is which: anything
marked dry-run, sandbox, or needs-model does not yet do the real thing.

## A note on the name

The project is **Goon Agent**. The assistant inside the app is called **Vance**, which is
also the name the code uses internally (`vance-core`, `VANCE_*` environment variables). The
two names are deliberate and separate, the way a product and the assistant it ships are
separate. Earlier names (Ghost, Theo) survive in some directory names and asset files.

## Repo layout

```
goon-agent/
  vance-core/       Python FastAPI backend. Supervises the OpenClaw gateway, runs the
                    chat and task engine, approvals, receipts, the BYOK key, connectors,
                    triggers, playbooks, the workforce executor, and memory.
  ghost-desktop/    Electron + React + TypeScript desktop app.
  docs/product/     API contract, provider abstraction, frontend/backend compat matrix.
  ARCHITECTURE.md   System components, data flow, safety model, key directories.
```

## Requirements

- Python 3.11 or newer
- Node.js 20 or newer
- Optional: [Ollama](https://ollama.com) for free local models. Without it you need an API
  key from a cloud provider.

## Quickstart

### Backend

```bash
cd vance-core
cp .env.example .env
python -m uvicorn app.main:app --port 5199 --host 127.0.0.1
```

Useful development settings in `.env`:

```
VANCE_DEV_MODE=1
VANCE_PROVIDER_OLLAMA_ENABLED=1
VANCE_PRIVACY_ROUTING_ENABLED=0
```

### Frontend

```bash
cd ghost-desktop
cp .env.example .env
npm install
npm run electron:dev
```

`npm run dev` starts the Vite server alone, without the Electron window, which is handy
for UI work.

The frontend expects the backend at the URL in `VITE_GHOST_CORE_URL`. Point it at the port
you started the backend on.

## Bring your own key

Goon Agent has no hosted service and ships with no API key. You supply your own, either
through Settings in the app or in `vance-core/.env`. Anthropic, OpenAI, and local Ollama
models are supported. Running entirely on Ollama costs nothing and keeps every prompt on
your machine.

## Tests

```bash
cd vance-core && python -m pytest      # 946 passing, 1 skipped
cd ghost-desktop && npm test           # 182 passing
```

The frontend suite needs `ghost-desktop/.env` to exist, because one hook reads Supabase
configuration at import time. Copying `.env.example` is enough; the placeholder values are
never contacted during tests.

## Safety model

Anything that leaves the machine goes through the approval layer first. Approvals are
scoped, every executed action writes a receipt recording what ran and what it cost, and
spend is capped per task. Four autonomy modes (`ASK_ALWAYS`, `AUTO_SAFE`, `AUTO_MEDIUM`,
`POWER`) set the default for which actions need a human. A payment guard hard-blocks
payment, checkout, and credential actions in every mode, including `POWER`. The details are
in [ARCHITECTURE.md](ARCHITECTURE.md).

Secrets are redacted before prompts are sent to a model, and never written to receipts or
logs.

## License

MIT. See [LICENSE](LICENSE).
