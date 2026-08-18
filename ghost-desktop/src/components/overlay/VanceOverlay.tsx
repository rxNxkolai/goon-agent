/**
 * VanceOverlay -- the always-on-top liquid-glass command overlay for Vance.
 *
 * Rendered ONLY on the overlay route (main.tsx branches on ?overlay=true).
 * The overlay window is frame:false + transparent:true, so this component
 * paints just the floating glass pills; the page background stays transparent
 * (main.tsx adds the .overlay-root class which forces that).
 *
 * Visual language (from the Vance command-overlay design handoff):
 *   - Two stacked, centered glass pills: a slim tool-pill (connectors, attach,
 *     agent, model) on top, and the primary prompt pill below.
 *   - Liquid glass: translucent, backdrop-blurred, theme-tinted, with drifting
 *     caustic light + a traveling specular sheen. The glass recolors with the
 *     app's active theme (tokens derived from theme CSS vars in overlay.css).
 *   - Ochre (--accent) is reserved for trust/approval cues ONLY (the secure
 *     connector dot). Never decorative.
 *
 * Behavior is unchanged from the prior overlay:
 *   - Type a prompt (or "/" for command hints), pick an agent/model, optionally
 *     attach files or include a screen snapshot, then Run (Enter or the submit
 *     button). It POSTs to /chat reusing the app payload shape + backend URL,
 *     then follows the live /stream SSE to the real outcome.
 *   - Push-to-talk voice (T2c): hold the mic button to stream PCM to /ws/voice,
 *     release to transcribe; the text is pasted into the prompt.
 *   - Esc hides the overlay (the draft persists; the window is only hidden).
 *
 * House style: no em dashes.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { MutableRefObject } from "react";
import {
  IconMicrophone,
  IconEye,
  IconArrowUp,
  IconPlug,
  IconPaperclip,
  IconSparkles,
  IconCpu,
  IconX,
  IconLoader2,
} from "@tabler/icons-react";
import { supabase } from "../../supabase";
import { getBackendBaseUrlSync } from "../../lib/backendConfig";
import { friendlyErrorStructured } from "../../lib/errorCopy";
import { MODELS } from "../../hooks/useSettings";
import {
  buildOverlayChatPayload,
  canSendOverlay,
  genOverlayRequestId,
  matchSlashHints,
  type OverlayAgentOption,
  type OverlayAttachmentMeta,
} from "./overlayPayload";
import "./overlay.css";
import { Dropdown } from "../ui/Dropdown";

/** Read the cached AI Team agents from localStorage (same key useChat reads). */
function loadOverlayAgents(): OverlayAgentOption[] {
  try {
    const raw = localStorage.getItem("ghost:agents:v1");
    if (!raw) return [];
    const list = JSON.parse(raw) as Array<Record<string, unknown>>;
    return list
      .filter((a) => a.enabled !== false && !a.archived)
      .map((a) => ({ id: String(a.id), name: String(a.name), role: a.role ? String(a.role) : undefined }));
  } catch {
    return [];
  }
}

/** Auth headers from the live Supabase session. Mirrors useAuth.getAuthHeaders. */
async function overlayAuthHeaders(): Promise<Record<string, string>> {
  try {
    const { data } = await supabase.auth.getSession();
    const token = data.session?.access_token;
    if (token) {
      return { "Content-Type": "application/json", Authorization: `Bearer ${token}` };
    }
  } catch {
    /* fall through to unauthenticated headers; backend returns a clean 401 */
  }
  return { "Content-Type": "application/json" };
}

const TEXT_FILE_RE = /\.(txt|md|csv|json|xml|html|css|js|ts|tsx|py|yaml|yml|toml|ini|cfg|log)$/i;

// --- Prompt history (QOL): ArrowUp recalls recent prompts, like a shell ----
const HISTORY_KEY = "vance:overlay:history:v1";
const HISTORY_MAX = 20;

function loadPromptHistory(): string[] {
  try {
    const raw = localStorage.getItem(HISTORY_KEY);
    if (!raw) return [];
    const list = JSON.parse(raw) as unknown;
    if (!Array.isArray(list)) return [];
    return list.filter((x): x is string => typeof x === "string").slice(0, HISTORY_MAX);
  } catch {
    return [];
  }
}

/** Newest first. Consecutive duplicates collapse so Up never repeats itself. */
function pushPromptHistory(prompt: string): string[] {
  const trimmed = prompt.trim();
  if (!trimmed) return loadPromptHistory();
  const next = [trimmed, ...loadPromptHistory().filter((p) => p !== trimmed)].slice(0, HISTORY_MAX);
  try { localStorage.setItem(HISTORY_KEY, JSON.stringify(next)); } catch { /* ignore */ }
  return next;
}

/** Read attachments into the /chat metadata shape (text content for text files). */
async function readFiles(files: File[]): Promise<OverlayAttachmentMeta[]> {
  return Promise.all(
    files.map(async (file) => {
      const meta: OverlayAttachmentMeta = {
        filename: file.name,
        content_type: file.type || "application/octet-stream",
        size_bytes: file.size,
      };
      if (file.type.startsWith("text/") || TEXT_FILE_RE.test(file.name)) {
        try {
          meta.content_text = await file.text();
        } catch {
          /* skip unreadable */
        }
      }
      return meta;
    }),
  );
}

type ReplyState =
  | { kind: "none" }
  | { kind: "working"; status: string }
  | { kind: "ok"; text: string }
  | { kind: "error"; title: string; message: string; hint?: string };

/** Minimal shape of a /stream SSE event (subset of useExecutionStream's type). */
interface OverlayStreamEvent {
  event_type?: string;
  summary?: string;
  metadata?: { reason?: string };
}

/** Terminal event types that end a run. */
const TERMINAL_EVENTS = new Set(["workflow_completed", "workflow_failed"]);
/** All event types the backend emits on /stream/{id} (mirrors useExecutionStream). */
const STREAM_EVENT_TYPES = [
  "workflow_started", "workflow_completed", "workflow_failed",
  "step_started", "step_succeeded", "step_failed", "step_retrying",
  "step_waiting_approval", "step_cancelled", "step_feedback",
  "agent_reasoning", "screenshot_available", "browser_state_updated",
  "computer_state_updated", "heartbeat",
];

type VoiceState =
  | { kind: "idle" }
  | { kind: "requesting" }       // waiting for mic permission
  | { kind: "listening" }        // PTT held, streaming PCM
  | { kind: "transcribing" }     // end sentinel sent, waiting for result
  | { kind: "error"; message: string };

// --- Push-to-talk helpers ------------------------------------------------

/** Convert the backend http:// URL to a ws:// (or wss://) WebSocket URL. */
function toWsUrl(httpBase: string, path: string): string {
  return httpBase.replace(/^http/, "ws") + path;
}

/**
 * Resample a Float32Array (from AudioContext analysis) to 16 kHz 16-bit mono
 * PCM suitable for faster-whisper. Returns a Uint8Array of raw LE int16 bytes.
 */
function floatToPcm16(float32: Float32Array): Uint8Array {
  const buf = new Int16Array(float32.length);
  for (let i = 0; i < float32.length; i++) {
    const s = Math.max(-1, Math.min(1, float32[i]!));
    buf[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
  }
  return new Uint8Array(buf.buffer);
}

/** Reusable PTT session: captures mic, streams to /ws/voice, returns transcript. */
async function runPttSession(
  token: string,
  backendBase: string,
  onPcmChunk: (chunk: Uint8Array) => void,
  wsRef: MutableRefObject<WebSocket | null>,
): Promise<string> {
  const wsUrl = toWsUrl(backendBase, `/ws/voice?token=${encodeURIComponent(token)}`);

  return new Promise<string>((resolve, reject) => {
    let stream: MediaStream | null = null;
    let ctx: AudioContext | null = null;
    let processor: ScriptProcessorNode | null = null;
    let source: MediaStreamAudioSourceNode | null = null;

    const cleanup = () => {
      try { processor?.disconnect(); } catch { /* ignore */ }
      try { source?.disconnect(); } catch { /* ignore */ }
      try { ctx?.close(); } catch { /* ignore */ }
      stream?.getTracks().forEach((t) => t.stop());
      wsRef.current = null;
    };

    const ws = new WebSocket(wsUrl);
    wsRef.current = ws;

    ws.onopen = async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: { sampleRate: 16000, channelCount: 1, echoCancellation: true },
        });
        ctx = new AudioContext({ sampleRate: 16000 });
        source = ctx.createMediaStreamSource(stream);
        // ScriptProcessorNode is deprecated but widely supported in Electron/Chromium.
        // Buffer size 4096 ~ 256 ms at 16 kHz.
        processor = ctx.createScriptProcessor(4096, 1, 1);
        processor.onaudioprocess = (e) => {
          const float32 = e.inputBuffer.getChannelData(0);
          const pcm = floatToPcm16(float32);
          onPcmChunk(pcm);
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(pcm);
          }
        };
        source.connect(processor);
        processor.connect(ctx.destination);
      } catch (err) {
        cleanup();
        reject(err);
      }
    };

    ws.onmessage = (ev) => {
      try {
        const msg = JSON.parse(String(ev.data)) as {
          type: string;
          text?: string;
          reason?: string;
          detail?: string;
        };
        cleanup();
        if (msg.type === "transcript" && msg.text) {
          resolve(msg.text);
        } else if (msg.type === "silence") {
          resolve("");
        } else if (msg.type === "error") {
          reject(new Error(msg.reason ?? "stt_unavailable"));
        } else {
          resolve("");
        }
      } catch {
        cleanup();
        reject(new Error("Invalid response from voice server"));
      }
    };

    ws.onerror = () => {
      cleanup();
      reject(new Error("fetch_failed"));
    };

    ws.onclose = (ev) => {
      if (ev.code === 4401) {
        cleanup();
        reject(new Error("not_authenticated"));
      }
    };
  });
}

export function VanceOverlay() {
  const [prompt, setPrompt] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const [agentId, setAgentId] = useState<string>("");
  const [modelId, setModelId] = useState<string>("");
  const [includeScreen, setIncludeScreen] = useState(false);
  const [voiceState, setVoiceState] = useState<VoiceState>({ kind: "idle" });
  const [busy, setBusy] = useState(false);
  const [reply, setReply] = useState<ReplyState>({ kind: "none" });
  const voiceWsRef = useRef<WebSocket | null>(null);
  // Live execution stream for the in-flight request (mirrors the main app's SSE).
  const streamRef = useRef<EventSource | null>(null);
  const streamWatchdogRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Prompt history navigation (shell-style). null = not navigating; otherwise
  // the index into historyRef (0 = most recent). draftRef stashes what the
  // user was typing when navigation began so ArrowDown can restore it.
  const historyRef = useRef<string[]>(loadPromptHistory());
  const [histIdx, setHistIdx] = useState<number | null>(null);
  const draftRef = useRef("");

  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const agents = useMemo(() => loadOverlayAgents(), []);
  const slashHints = useMemo(() => matchSlashHints(prompt), [prompt]);
  const selectedAgent = useMemo(
    () => agents.find((a) => a.id === agentId) ?? null,
    [agents, agentId],
  );
  const selectedModel = useMemo(() => MODELS.find((m) => m.id === modelId) ?? null, [modelId]);

  /** Grow the prompt textarea with its content, up to a calm cap. */
  const autoGrow = useCallback((el: HTMLTextAreaElement | null) => {
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 132)}px`;
  }, []);

  const focusInput = useCallback(() => {
    requestAnimationFrame(() => {
      const el = textareaRef.current;
      if (el) {
        el.focus();
        autoGrow(el);
      }
    });
  }, [autoGrow]);

  const hideOverlay = useCallback(() => {
    const api = (window as unknown as { electronAPI?: { overlay?: { hide?: () => void } } }).electronAPI;
    api?.overlay?.hide?.();
  }, []);

  // Esc hides the overlay. The draft persists (the window is hidden, not closed).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      hideOverlay();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [hideOverlay]);

  // Focus the input on first mount so the overlay is ready to type into.
  useEffect(() => {
    focusInput();
  }, [focusInput]);

  // The main process forwards the global Ctrl+Shift+Space toggle into the
  // renderer. When the window is shown, focus the prompt input.
  useEffect(() => {
    const api = (window as unknown as {
      electronAPI?: { overlay?: { onToggle?: (cb: () => void) => void } };
    }).electronAPI;
    api?.overlay?.onToggle?.(() => focusInput());
  }, [focusInput]);

  const onPickFiles = useCallback((list: FileList | null) => {
    if (!list || list.length === 0) return;
    setFiles((prev) => [...prev, ...Array.from(list)]);
  }, []);

  const removeFile = useCallback((idx: number) => {
    setFiles((prev) => prev.filter((_, i) => i !== idx));
  }, []);

  const captureScreen = useCallback(async (): Promise<string | null> => {
    const api = (window as unknown as {
      electronAPI?: { overlay?: { captureScreen?: () => Promise<string | null> } };
    }).electronAPI;
    if (!api?.overlay?.captureScreen) return null;
    try {
      return await api.overlay.captureScreen();
    } catch {
      return null;
    }
  }, []);

  /** Toggle screen-view: flips includeScreen and shows/hides the full-desktop
   *  breathing "Vance is viewing your screen" signal window. */
  const toggleScreenView = useCallback(() => {
    setIncludeScreen((v) => {
      const next = !v;
      const api = (window as unknown as {
        electronAPI?: { overlay?: { screenViewShow?: () => void; screenViewHide?: () => void } };
      }).electronAPI;
      try {
        if (next) api?.overlay?.screenViewShow?.();
        else api?.overlay?.screenViewHide?.();
      } catch { /* ignore */ }
      return next;
    });
  }, []);

  // --- Push-to-talk: press starts mic capture, release sends end sentinel ----

  const onVoiceStart = useCallback(async () => {
    if (voiceState.kind === "listening" || voiceState.kind === "requesting") return;
    setVoiceState({ kind: "requesting" });

    // Get a bearer token for the WS auth query param.
    let token = "dev-token";
    try {
      const { data } = await supabase.auth.getSession();
      const t = data.session?.access_token;
      if (t) token = t;
    } catch { /* fall through to dev-token */ }

    const base = getBackendBaseUrlSync();
    setVoiceState({ kind: "listening" });

    try {
      const text = await runPttSession(
        token,
        base,
        () => { /* chunk sent inline inside runPttSession */ },
        voiceWsRef,
      );
      setVoiceState({ kind: "idle" });
      if (text) {
        setPrompt((prev) => (prev ? `${prev} ${text}` : text));
        // Focus textarea so the user can edit/send immediately.
        focusInput();
      }
    } catch (err) {
      const { message } = friendlyErrorStructured(err, "voice");
      setVoiceState({ kind: "error", message });
      // Auto-clear the error after 4 s so the button resets.
      setTimeout(() => setVoiceState({ kind: "idle" }), 4000);
    }
  }, [voiceState.kind, focusInput]);

  const onVoiceEnd = useCallback(() => {
    // Signal end of audio to the backend so it transcribes.
    const ws = voiceWsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: "end" }));
      setVoiceState({ kind: "transcribing" });
    } else {
      setVoiceState({ kind: "idle" });
    }
  }, []);

  // Cleanup WS + execution stream on unmount.
  useEffect(() => {
    return () => {
      try { voiceWsRef.current?.close(); } catch { /* ignore */ }
      if (streamWatchdogRef.current) clearTimeout(streamWatchdogRef.current);
      try { streamRef.current?.close(); } catch { /* ignore */ }
    };
  }, []);

  /** Close any open execution stream + clear its watchdog. */
  const closeStream = useCallback(() => {
    if (streamWatchdogRef.current) { clearTimeout(streamWatchdogRef.current); streamWatchdogRef.current = null; }
    try { streamRef.current?.close(); } catch { /* ignore */ }
    streamRef.current = null;
  }, []);

  /**
   * Subscribe to the live execution stream for this request_id, exactly like the
   * main app's useExecutionStream. Updates the overlay status as steps run and
   * resolves the reply with the real outcome on a terminal event. `fallback` is
   * the immediate /chat reply text, shown if the stream never reaches a terminal
   * event (so the overlay never hangs on "Working on it").
   */
  const subscribeToStream = useCallback((requestId: string, fallback: string) => {
    closeStream();
    const base = getBackendBaseUrlSync();
    let es: EventSource;
    try {
      es = new EventSource(`${base}/stream/${requestId}`);
    } catch {
      // No stream available: fall back to the immediate reply, honestly.
      setBusy(false);
      setReply({ kind: "ok", text: fallback });
      return;
    }
    streamRef.current = es;

    const finish = (state: ReplyState) => {
      closeStream();
      setBusy(false);
      setReply(state);
    };

    const onStreamEvent = (raw: MessageEvent) => {
      let evt: OverlayStreamEvent;
      try { evt = JSON.parse(String(raw.data)) as OverlayStreamEvent; } catch { return; }
      const type = evt.event_type ?? "";
      if (TERMINAL_EVENTS.has(type)) {
        const ok = type === "workflow_completed";
        const summary = (evt.summary ?? "").trim();
        if (ok) {
          finish({ kind: "ok", text: summary || "Done. Open the app for the full result." });
        } else {
          const timedOut = evt.metadata?.reason === "timeout";
          finish({
            kind: "ok",
            text: summary || (timedOut
              ? "That took longer than expected and timed out. Try again, or add a faster model key in Settings."
              : "That didn't finish. Give it another go in a moment."),
          });
        }
        return;
      }
      // Non-terminal progress: surface the latest human-readable line.
      const status = (evt.summary ?? "").trim();
      if (status) setReply({ kind: "working", status });
    };

    for (const t of STREAM_EVENT_TYPES) es.addEventListener(t, onStreamEvent);
    es.addEventListener("stream_end", () => {
      // Stream closed without a terminal payload: keep the immediate reply.
      if (streamRef.current) finish({ kind: "ok", text: fallback });
    });
    es.onerror = () => {
      // SSE auto-reconnects; only give up when permanently closed.
      if (es.readyState === EventSource.CLOSED && streamRef.current) {
        finish({ kind: "ok", text: fallback });
      }
    };

    // Watchdog: never hang on "Working on it". After 3 min, settle on the
    // immediate reply so the overlay always resolves.
    streamWatchdogRef.current = setTimeout(() => {
      if (streamRef.current) finish({ kind: "ok", text: fallback });
    }, 180_000);
  }, [closeStream]);

  const onSend = useCallback(async () => {
    if (busy) return;
    if (!canSendOverlay({ prompt, files, screenB64: includeScreen ? "pending" : null })) return;

    setBusy(true);
    setReply({ kind: "working", status: "Working on it" });
    closeStream();
    // One request id used for BOTH the POST and the live stream subscription, so
    // the overlay follows the same task the main app does.
    const requestId = genOverlayRequestId();
    try {
      const screenB64 = includeScreen ? await captureScreen() : null;
      const fileMetas = files.length > 0 ? await readFiles(files) : [];
      const payload = buildOverlayChatPayload(
        {
          prompt,
          model: selectedModel?.id ?? null,
          provider: selectedModel?.provider ?? null,
          agent: selectedAgent,
          screenB64,
          files: fileMetas,
        },
        requestId,
      );

      const headers = await overlayAuthHeaders();
      const base = getBackendBaseUrlSync();

      // 90s timeout mirrors the main composer so a hung backend unwinds.
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 90_000);
      let res: Response;
      try {
        res = await fetch(`${base}/chat`, {
          method: "POST",
          headers,
          body: JSON.stringify(payload),
          signal: ctrl.signal,
        });
      } finally {
        clearTimeout(timer);
      }

      if (!res.ok) {
        let detail = `Request failed (${res.status})`;
        try {
          const body = (await res.json()) as { detail?: string };
          if (body.detail) detail = body.detail;
        } catch {
          /* keep status fallback */
        }
        const e = friendlyErrorStructured(detail || res.status, "overlay");
        setReply({ kind: "error", title: e.title, message: e.message, hint: e.hint });
        setBusy(false);
        return;
      }

      const body = (await res.json()) as { reply?: string };
      const immediate = (body.reply ?? "").trim();
      // The /chat reply is an immediate ack; the real outcome streams over SSE
      // (same as the main app). Clear the composer, then follow the stream and
      // resolve into the live status + final result. Keeps busy=true until the
      // stream settles (subscribeToStream flips it off on a terminal event).
      historyRef.current = pushPromptHistory(prompt);
      setHistIdx(null);
      draftRef.current = "";
      setPrompt("");
      setFiles([]);
      requestAnimationFrame(() => autoGrow(textareaRef.current));
      subscribeToStream(
        requestId,
        immediate || "Vance acted on that. Open the app for the full result.",
      );
    } catch (err) {
      const e = friendlyErrorStructured(err, "overlay");
      setReply({ kind: "error", title: e.title, message: e.message, hint: e.hint });
      setBusy(false);
    }
  }, [busy, prompt, files, includeScreen, captureScreen, selectedModel, selectedAgent, closeStream, subscribeToStream, autoGrow]);

  /** Apply a history entry (or the stashed draft) to the composer. */
  const applyHistory = useCallback((idx: number | null) => {
    const el = textareaRef.current;
    const value = idx === null ? draftRef.current : historyRef.current[idx] ?? "";
    setHistIdx(idx);
    setPrompt(value);
    requestAnimationFrame(() => {
      if (el) {
        autoGrow(el);
        const end = value.length;
        el.setSelectionRange(end, end);
      }
    });
  }, [autoGrow]);

  const onTextareaKey = useCallback(
    (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
      // Enter (or Ctrl+Enter) sends; Shift+Enter inserts a newline.
      if (e.key === "Enter" && !e.shiftKey) {
        e.preventDefault();
        void onSend();
        return;
      }
      // Shell-style history: ArrowUp recalls recent prompts when the caret is
      // on the first line (or the composer is empty); ArrowDown walks back
      // toward the stashed draft. Typing anything exits navigation (onChange).
      const el = e.currentTarget;
      const hist = historyRef.current;
      if (e.key === "ArrowUp" && hist.length > 0) {
        const caretAtStart = el.selectionStart === el.selectionEnd &&
          el.value.slice(0, el.selectionStart ?? 0).indexOf("\n") === -1;
        if (prompt === "" || histIdx !== null || caretAtStart) {
          e.preventDefault();
          if (histIdx === null) draftRef.current = prompt;
          const next = histIdx === null ? 0 : Math.min(histIdx + 1, hist.length - 1);
          applyHistory(next);
        }
        return;
      }
      if (e.key === "ArrowDown" && histIdx !== null) {
        e.preventDefault();
        applyHistory(histIdx === 0 ? null : histIdx - 1);
      }
    },
    [onSend, prompt, histIdx, applyHistory],
  );

  const sendable = canSendOverlay({ prompt, files, screenB64: includeScreen ? "pending" : null });
  const listening = voiceState.kind === "listening";
  const voiceBusy = voiceState.kind === "transcribing" || voiceState.kind === "requesting";

  return (
    <div className="ovl-root">
      <div className="ovl-stack ovl-anim-in">

        {/* ---- Tool pill: connectors / attach / agent / model ---- */}
        <div className="ovl-toolpill ovl-glass">
          <span className="ovl-caustic ovl-caustic-b" aria-hidden="true" />
          <div className="ovl-toolpill-row">
            <button type="button" className="ovl-chip" title="Connectors (cloud sources)">
              <IconPlug size={15} stroke={1.75} className="ovl-chip-ic" />
              <span className="ovl-chip-label">Connectors</span>
              <span className="ovl-trustdot" title="Connected and verified" />
            </button>

            <button
              type="button"
              className="ovl-iconbtn-sm"
              title="Attach files"
              onClick={() => fileInputRef.current?.click()}
            >
              <IconPaperclip size={17} stroke={1.75} />
            </button>

            <span className="ovl-divider-v" />

            <Dropdown
              ariaLabel="Agent"
              triggerClassName="ovl-chip ovl-chip-select"
              leadingIcon={<IconSparkles size={15} stroke={1.75} className="ovl-chip-ic" />}
              value={agentId}
              placeholder="Auto agent"
              menuWidth={210}
              options={[
                { value: "", label: "Auto agent", hint: "Vance routes it" },
                ...agents.map((a) => ({ value: a.id, label: a.name, hint: a.role })),
              ]}
              onChange={setAgentId}
            />

            <Dropdown
              ariaLabel="Model"
              triggerClassName="ovl-chip ovl-chip-select"
              leadingIcon={<IconCpu size={15} stroke={1.75} className="ovl-chip-ic" />}
              value={modelId}
              placeholder="Default model"
              menuWidth={240}
              options={[
                { value: "", label: "Default model", hint: "balanced" },
                ...MODELS.map((m) => ({ value: m.id, label: m.name, hint: m.provider })),
              ]}
              onChange={setModelId}
            />
          </div>
        </div>

        {/* ---- Prompt pill: monogram / input / voice / screen / submit ---- */}
        <div className="ovl-promptpill ovl-glass" data-screen={includeScreen}>
          <span className="ovl-caustic" aria-hidden="true" />
          <span className="ovl-caustic ovl-caustic-b" aria-hidden="true" />
          <span className="ovl-sheen" aria-hidden="true" />

          <div className="ovl-promptpill-row">
            <div className="ovl-vmark" aria-hidden="true">V</div>

            <textarea
              ref={textareaRef}
              className="ovl-input"
              rows={1}
              placeholder="Message Vance, or type / for a command"
              value={prompt}
              onChange={(e) => { setPrompt(e.target.value); setHistIdx(null); autoGrow(e.target); }}
              onKeyDown={onTextareaKey}
              aria-label="Prompt"
            />

            {/* Push-to-talk voice (T2c): hold to record, release to transcribe. */}
            <button
              type="button"
              className="ovl-circlebtn ovl-voicebtn"
              data-listening={listening}
              aria-pressed={listening}
              onMouseDown={() => void onVoiceStart()}
              onMouseUp={onVoiceEnd}
              onMouseLeave={onVoiceEnd}
              onTouchStart={(e) => { e.preventDefault(); void onVoiceStart(); }}
              onTouchEnd={onVoiceEnd}
              disabled={voiceBusy}
              title={
                voiceState.kind === "error"
                  ? voiceState.message
                  : voiceState.kind === "transcribing"
                  ? "Transcribing..."
                  : listening
                  ? "Release to transcribe"
                  : "Hold to speak"
              }
            >
              {listening && <span className="ovl-pulsering" aria-hidden="true" />}
              <IconMicrophone size={19} stroke={1.75} />
            </button>

            {/* Screen-view: include a snapshot of the current screen with the run. */}
            <button
              type="button"
              className="ovl-circlebtn ovl-eyebtn"
              data-on={includeScreen}
              aria-pressed={includeScreen}
              onClick={toggleScreenView}
              title="Show on screen. Let Vance see and act"
            >
              <IconEye size={19} stroke={1.75} />
            </button>

            <span className="ovl-divider-v" />

            <button
              type="button"
              className="ovl-submitbtn"
              onClick={() => void onSend()}
              disabled={!sendable || busy}
              title="Run (Enter)"
              aria-label="Run"
            >
              {busy
                ? <IconLoader2 size={20} stroke={2} className="ovl-spin" />
                : <IconArrowUp size={20} stroke={2} />}
            </button>
          </div>
        </div>

        {/* ---- Shortcut hint: whisper-quiet, only when idle and empty ---- */}
        <div
          className="ovl-hintline"
          aria-hidden={!(reply.kind === "none" && !busy && prompt === "")}
          data-show={reply.kind === "none" && !busy && prompt === ""}
        >
          {historyRef.current.length > 0
            ? "Enter to run · Up for recent · Esc to hide"
            : "Enter to run · Shift+Enter for a new line · Esc to hide"}
        </div>

        {/* ---- Slash command hints ---- */}
        {slashHints.length > 0 && (
          <div className="ovl-panel ovl-slashpanel ovl-glass" role="listbox" aria-label="Slash commands">
            {slashHints.map((h) => (
              <div className="ovl-slash-row" key={h.token} role="option" aria-selected="false">
                <span className="ovl-slash-token">{h.token}</span>
                <span className="ovl-slash-label">{h.label}</span>
              </div>
            ))}
          </div>
        )}

        {/* ---- Attached file chips ---- */}
        {files.length > 0 && (
          <div className="ovl-filechips">
            {files.map((f, i) => (
              <span className="ovl-filechip ovl-glass" key={`${f.name}-${i}`}>
                <span className="ovl-filechip-name" title={f.name}>{f.name}</span>
                <button
                  type="button"
                  className="ovl-filechip-x"
                  onClick={() => removeFile(i)}
                  aria-label={`Remove ${f.name}`}
                >
                  <IconX size={13} stroke={2} />
                </button>
              </span>
            ))}
          </div>
        )}

        {/* ---- Inline reply / status ---- */}
        {reply.kind === "working" && (
          <div className="ovl-panel ovl-reply ovl-glass" role="status" aria-live="polite">
            <span className="ovl-busy">
              <IconLoader2 size={14} stroke={2} className="ovl-spin" /> {reply.status}
            </span>
          </div>
        )}
        {reply.kind === "ok" && (
          <div className="ovl-panel ovl-reply ovl-glass" role="status" aria-live="polite">
            <p className="ovl-reply-label">VANCE</p>
            <p className="ovl-reply-body">{reply.text}</p>
          </div>
        )}
        {reply.kind === "error" && (
          <div className="ovl-panel ovl-reply ovl-glass" data-error="true" role="alert">
            <div className="ovl-reply-title">{reply.title}</div>
            <div className="ovl-reply-body">{reply.message}</div>
            {reply.hint && <div className="ovl-reply-hint">{reply.hint}</div>}
          </div>
        )}

        {/* Hidden native file picker, triggered by the Attach button. */}
        <input
          ref={fileInputRef}
          type="file"
          multiple
          style={{ display: "none" }}
          onChange={(e) => {
            onPickFiles(e.target.files);
            e.target.value = "";
          }}
        />
      </div>
    </div>
  );
}

export default VanceOverlay;
