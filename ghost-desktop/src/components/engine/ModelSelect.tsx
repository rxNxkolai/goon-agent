/**
 * ModelSelect — the model picker (engine primitive).
 * Nikolai 2026-07-18: real model names with provider marks, a compact chip
 * (icon + name only), and a "More models" second page inside the popup.
 * Hints stay honest: keyed models say they need your key; nothing claims
 * to be configured until the dispatch wiring reads the real gateway.
 */
import { useEffect, useRef, useState } from "react";
import {
  IconArrowLeft, IconAsterisk, IconBrandGoogle, IconBrandMeta,
  IconBrandOpenai, IconChevronRight, IconCpu, IconSparkles,
} from "@tabler/icons-react";

export interface ModelEntry {
  id: string;
  name: string;
  hint: string;
  Icon: typeof IconSparkles;
  primary?: boolean;
}

export const MODEL_CATALOG: ModelEntry[] = [
  { id: "auto", name: "Auto", hint: "Vance picks per job", Icon: IconSparkles, primary: true },
  { id: "gpt-5.5", name: "GPT-5.5", hint: "Needs your key", Icon: IconBrandOpenai, primary: true },
  { id: "claude-sonnet-5", name: "Claude Sonnet 5", hint: "Needs your key", Icon: IconAsterisk, primary: true },
  { id: "qwen2.5-local", name: "Qwen2.5 local", hint: "This machine, $0", Icon: IconCpu, primary: true },
  { id: "gpt-5.5-mini", name: "GPT-5.5 mini", hint: "Needs your key", Icon: IconBrandOpenai },
  { id: "claude-haiku-4.5", name: "Claude Haiku 4.5", hint: "Needs your key", Icon: IconAsterisk },
  { id: "gemini-3-pro", name: "Gemini 3 Pro", hint: "Needs your key", Icon: IconBrandGoogle },
  { id: "llama-4", name: "Llama 4", hint: "Needs your key", Icon: IconBrandMeta },
];

export function modelById(id: string): ModelEntry {
  return MODEL_CATALOG.find((m) => m.id === id) ?? MODEL_CATALOG[0];
}

interface Props {
  value: string;
  onChange: (id: string) => void;
}

export function ModelSelect({ value, onChange }: Props) {
  const [open, setOpen] = useState(false);
  const [page, setPage] = useState<"main" | "all">("main");
  const wrapRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) { setOpen(false); setPage("main"); }
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") { setOpen(false); setPage("main"); } };
    window.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const cur = modelById(value);
  const CurIcon = cur.Icon;
  const list = page === "main" ? MODEL_CATALOG.filter((m) => m.primary) : MODEL_CATALOG;

  const pick = (id: string) => { onChange(id); setOpen(false); setPage("main"); };

  return (
    <div ref={wrapRef} style={{ position: "relative", display: "inline-flex" }}>
      <button
        type="button"
        className="eng-sel2"
        title={`Model: ${cur.name}`}
        aria-label={`Model: ${cur.name}. Click to pick.`}
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        <CurIcon size={13} stroke={1.9} style={{ color: "var(--ink-2)" }} />
        <span style={{ color: "var(--ink)" }}>{cur.name}</span>
      </button>

      {open && (
        <div className="eng-menu" role="listbox" aria-label="Model">
          {page === "all" && (
            <button type="button" className="eng-menuopt" onClick={() => setPage("main")}>
              <IconArrowLeft size={14} stroke={1.9} style={{ color: "var(--ink-3)" }} />
              <span style={{ color: "var(--ink-2)" }}>Back</span>
            </button>
          )}
          {list.map((m) => {
            const Icon = m.Icon;
            return (
              <button
                key={m.id}
                type="button"
                role="option"
                aria-selected={m.id === value}
                className="eng-menuopt"
                onClick={() => pick(m.id)}
              >
                <Icon size={14} stroke={1.9} style={{ color: "var(--ink-2)" }} />
                <span style={{ color: "var(--ink)", fontWeight: m.id === value ? 500 : 400 }}>{m.name}</span>
                <span className="eng-menuopt-hint">{m.hint}</span>
                {m.id === value && <span style={{ color: "var(--ink-2)" }}>✓</span>}
              </button>
            );
          })}
          {page === "main" && (
            <button type="button" className="eng-menuopt" onClick={() => setPage("all")}>
              <IconChevronRight size={14} stroke={1.9} style={{ color: "var(--ink-3)" }} />
              <span style={{ color: "var(--ink-2)" }}>More models</span>
            </button>
          )}
        </div>
      )}
    </div>
  );
}
