# Vance Voice Gateway

Use Vance as the **brain behind a voice/phone agent**. Vance exposes an
OpenAI-compatible `POST /v1/chat/completions`, so a voice platform like
**ElevenLabs Agents** can call Vance as a **Custom LLM**. ElevenLabs handles
speech, turn-taking, TTS/STT, and (optionally) Twilio phone numbers; Vance
handles the reasoning, memory, privacy routing, approvals, and receipts.

```
ElevenLabs / voice / phone  →  Vance /v1/chat/completions  →  Vance runtime
                                                              (memory · privacy routing ·
                                                               approvals · receipts · tools)
```

> ⚠️ **Do not paste any API key or secret into Claude or any chat.** Set keys as
> environment variables only. Vance never logs, returns, or shows your key.

## Status (v1)

This is the **runtime side**, built first and **off by default**. It is a safe,
honest text bridge:
- ✅ OpenAI-compatible `/v1/health` + `/v1/chat/completions` (streaming + non-streaming)
- ✅ Bearer-key auth, default-OFF, no public binding
- ✅ Privacy routing + payment hard-block + voice-safe policy preserved
- ⏳ **Tools are NOT executed over voice yet** (documented blocker below)
- ⏳ Real phone numbers / Twilio / ElevenLabs system-tool *execution* are deferred

## Env vars

| Var | Default | Meaning |
|-----|---------|---------|
| `VANCE_API_SERVER_ENABLED` | `0` (off) | Master switch for the `/v1` API server. Off → `/v1/chat/completions` returns 404. |
| `VANCE_API_SERVER_KEY` | _(unset)_ | The Bearer key ElevenLabs must send. Required when enabled (else 503). **Secret — env only.** |
| `VANCE_VOICE_GATEWAY_ENABLED` | `0` (off) | Enables the voice-safe runtime bridge behind `/v1`. |
| `VANCE_API_SERVER_EXTERNAL_URL` | _(unset)_ | Your public HTTPS base URL (for readiness display). Not a secret. |

## Local setup

1. **Enable + set a key** (PowerShell, this shell only — or persist with `setx`):
   ```powershell
   $env:VANCE_API_SERVER_ENABLED = '1'
   $env:VANCE_VOICE_GATEWAY_ENABLED = '1'
   $env:VANCE_API_SERVER_KEY = '<a-long-random-string-you-generate>'
   $env:VANCE_DEV_MODE = '1'
   python scripts/run_backend.py     # binds 127.0.0.1:5055
   ```
2. **Smoke test locally** (no ElevenLabs needed):
   ```bash
   curl http://127.0.0.1:5055/v1/health
   curl -X POST http://127.0.0.1:5055/v1/chat/completions \
     -H "Authorization: Bearer $VANCE_API_SERVER_KEY" \
     -H "Content-Type: application/json" \
     -d '{"model":"vance","messages":[{"role":"user","content":"what is my last task status"}]}'
   ```
   Streaming: add `"stream": true` and you'll get `data: {chunk}` lines ending in `data: [DONE]`.

## Expose to ElevenLabs (ngrok)

ElevenLabs needs a **public HTTPS URL**. For local dev, use ngrok (only when *you*
choose to — Vance never exposes itself by default):
```bash
ngrok http 5055
# → https://<random>.ngrok-free.app
```
Set `VANCE_API_SERVER_EXTERNAL_URL` to that URL so readiness reflects it.

## ElevenLabs Custom LLM setup

In the ElevenLabs Agent config → **Custom LLM**:
- **Server URL**: `https://<your-public-url>/v1`
- **Model ID**: `vance`
- **API key / secret**: the same `VANCE_API_SERVER_KEY`

ElevenLabs will then call `POST <ServerURL>/chat/completions` with a Bearer header.
`/v1/models` is not required.

## Optional Twilio / phone path (deferred)

ElevenLabs handles Twilio phone-number attachment on their side. Vance does **not**
configure Twilio and makes no calls. `transfer_to_number` is intentionally **not**
honored in v1 (toll-fraud risk). Wire a phone number later, in ElevenLabs, only
when you explicitly choose to.

## What voice can and cannot do

**Voice CAN** — ask questions, summarize status, check the last run/task, create
*draft-first* tasks, stage memory candidates, and *propose* (not run) browser/search
tasks.

**Voice CANNOT** — bypass approvals, execute payments, send emails or calendar
invites, run shell commands, expose secrets, or execute tools. These are blocked
**server-side regardless of what the model says** — a jailbroken caller cannot talk
Vance into them.

**Approval behavior** — if a turn would need approval (e.g. "submit the form"), the
spoken reply says it needs your approval **in the Vance app** and nothing runs.
Sends/payments/destructive/shell/secret actions are refused outright over voice.

## Privacy / local-model behavior

The voice bridge runs the same **privacy routing** as the rest of Vance: private or
highly-sensitive turns prefer a local model and never silently go to the cloud, and
secrets are never echoed or routed out. If no reply model is available, Vance says so
honestly rather than fabricating a reply.

## ElevenLabs system tools

`end_call`, `language_detection`, `transfer_to_agent`, `transfer_to_number`,
`skip_turn` are passed by ElevenLabs as OpenAI `tools`. In v1 Vance **does not emit
tool calls for them** (no real phone transfer); it answers with plain text. Faithful
pass-through of the safe ones (`end_call`, `language_detection`, `skip_turn`) is a
documented next step.

## Documented blocker (why tools aren't run over voice yet)

Vance's real tool/agent execution is **asynchronous** (task-engine, approval gates,
receipts) and depends on the OpenClaw gateway — too slow and too privileged for a
synchronous, low-trust phone turn. So v1 is **text-first and honest**: it reasons,
reports real status, drafts, and routes safely, but does not execute tools through
voice. Real local generation requires a local model (Ollama) to be running; otherwise
the bridge returns an honest "reply model offline" message.

## Security warnings

- Treat the voice endpoint as a **low-trust, public** surface. Anyone with the URL +
  key can talk to it. Use a long random key; rotate it; never commit it.
- Keep `VANCE_API_SERVER_ENABLED=0` unless you are actively using it.
- The endpoint binds to `127.0.0.1` by default; only ngrok/your reverse proxy makes
  it public — and only when you start it.
- Voice is hard-limited server-side; do not rely on prompt instructions for safety.

## Testing commands

```bash
cd vance-core
python -m pytest app/tests/test_voice_gateway.py -q     # voice gateway tests
python -m pytest app/tests/ -q                          # full suite (576 pass / 1 skip)
python scripts/alpha_smoke.py                            # includes voice_gateway guardrail
```
