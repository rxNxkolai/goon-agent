/**
 * AudioManager — license-clean notification chimes via the Web Audio API.
 *
 * No audio asset files: every chime is synthesized live with OscillatorNode +
 * GainNode, so the bundle stays asset-free and there is nothing to license.
 *
 * Browsers block autoplay until a user gesture, so the AudioContext is created
 * lazily on the first playChime() call (which always follows a click in our
 * surfaces). Everything is guarded for SSR / no-AudioContext environments
 * (node test runner, older webviews) so construction and persistence never
 * throw — playChime simply becomes a no-op when no AudioContext exists.
 *
 * Enabled + volume persist to localStorage key "vance:sound".
 */

const KEY = "vance:sound";

export type ChimeName = "complete" | "approval" | "blip" | "error";

export interface SoundState {
  enabled: boolean;
  /** 0..1 master volume. */
  volume: number;
}

type Listener = (state: SoundState) => void;

const DEFAULT_STATE: SoundState = { enabled: true, volume: 0.5 };

function clamp01(n: number): number {
  if (Number.isNaN(n)) return 0;
  if (n < 0) return 0;
  if (n > 1) return 1;
  return n;
}

// A short voice per chime: a small arpeggio (Hz) plus an oscillator shape.
// Pitch + shape differ per name so each event sounds distinct.
const VOICES: Record<ChimeName, { notes: number[]; type: OscillatorType; step: number }> = {
  // Rising major third + fifth — calm "all done".
  complete: { notes: [523.25, 659.25, 783.99], type: "sine", step: 0.085 },
  // Two warm notes — a gentle "needs you" nudge.
  approval: { notes: [587.33, 880.0], type: "triangle", step: 0.11 },
  // Single bright tick — neutral acknowledgement.
  blip: { notes: [987.77], type: "sine", step: 0.07 },
  // Falling minor step — soft "something went wrong".
  error: { notes: [392.0, 311.13], type: "sawtooth", step: 0.12 },
};

type WebAudioCtor = typeof AudioContext;

function getAudioContextCtor(): WebAudioCtor | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as {
    AudioContext?: WebAudioCtor;
    webkitAudioContext?: WebAudioCtor;
  };
  return w.AudioContext ?? w.webkitAudioContext ?? null;
}

function readState(): SoundState {
  try {
    const raw = typeof localStorage !== "undefined" ? localStorage.getItem(KEY) : null;
    if (!raw) return { ...DEFAULT_STATE };
    const parsed = JSON.parse(raw) as Partial<SoundState>;
    return {
      enabled: typeof parsed.enabled === "boolean" ? parsed.enabled : DEFAULT_STATE.enabled,
      volume: typeof parsed.volume === "number" ? clamp01(parsed.volume) : DEFAULT_STATE.volume,
    };
  } catch {
    return { ...DEFAULT_STATE };
  }
}

export class AudioManager {
  private state: SoundState;
  private ctx: AudioContext | null = null;
  private muted = false; // transient (window blur); not persisted
  private listeners = new Set<Listener>();
  private blurBound = false;

  constructor() {
    this.state = readState();
  }

  // ── State accessors ─────────────────────────────────────────────────────────

  isEnabled(): boolean {
    return this.state.enabled;
  }

  getVolume(): number {
    return this.state.volume;
  }

  setEnabled(enabled: boolean): void {
    this.state = { ...this.state, enabled };
    this.persist();
    this.emit();
  }

  setVolume(volume: number): void {
    this.state = { ...this.state, volume: clamp01(volume) };
    this.persist();
    this.emit();
  }

  /** Transient mute (e.g. window blur). Does not touch the persisted enabled flag. */
  setMuted(muted: boolean): void {
    this.muted = muted;
  }

  subscribe(fn: Listener): () => void {
    this.listeners.add(fn);
    return () => void this.listeners.delete(fn);
  }

  // ── Playback ────────────────────────────────────────────────────────────────

  /**
   * Synthesize and play a short chime. Safe to call anywhere: a no-op when
   * sound is disabled, transiently muted, or no AudioContext is available.
   */
  playChime(name: ChimeName): void {
    if (!this.state.enabled || this.muted || this.state.volume <= 0) return;
    const ctx = this.ensureContext();
    if (!ctx) return;

    try {
      // Some browsers start the context "suspended" until a gesture resumes it.
      if (ctx.state === "suspended") void ctx.resume();

      const voice = VOICES[name];
      const now = ctx.currentTime;
      const peak = 0.18 * this.state.volume; // keep well below clipping
      const noteDur = 0.16;

      voice.notes.forEach((freq, i) => {
        const start = now + i * voice.step;
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = voice.type;
        osc.frequency.setValueAtTime(freq, start);

        // Quick attack, smooth exponential release — a pleasant pluck, no clicks.
        gain.gain.setValueAtTime(0.0001, start);
        gain.gain.exponentialRampToValueAtTime(peak, start + 0.012);
        gain.gain.exponentialRampToValueAtTime(0.0001, start + noteDur);

        osc.connect(gain).connect(ctx.destination);
        osc.start(start);
        osc.stop(start + noteDur + 0.02);
      });
    } catch {
      /* never let a chime break the calling flow */
    }
  }

  // ── Internals ───────────────────────────────────────────────────────────────

  private ensureContext(): AudioContext | null {
    if (this.ctx) return this.ctx;
    const Ctor = getAudioContextCtor();
    if (!Ctor) return null;
    try {
      this.ctx = new Ctor();
      this.bindBlur();
      return this.ctx;
    } catch {
      return null;
    }
  }

  // Auto-mute while the window is in the background; restore on focus.
  private bindBlur(): void {
    if (this.blurBound || typeof window === "undefined") return;
    this.blurBound = true;
    window.addEventListener("blur", () => this.setMuted(true));
    window.addEventListener("focus", () => this.setMuted(false));
  }

  private persist(): void {
    try {
      if (typeof localStorage === "undefined") return;
      localStorage.setItem(KEY, JSON.stringify(this.state));
    } catch {
      /* ignore quota / unavailable */
    }
  }

  private emit(): void {
    const snapshot = { ...this.state };
    for (const fn of this.listeners) fn(snapshot);
  }
}

// Singleton used by the app (tests construct their own instances).
export const audioManager = new AudioManager();
