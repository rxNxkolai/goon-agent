/**
 * PlusMenu — the composer's attach and power menu (engine primitive).
 * Connectors and agents are @-mentioned, skills and plugins live behind
 * slash, files come in through Import. Every item routes to something real.
 */
import { useEffect, useRef, useState } from "react";
import {
  IconFolderPlus, IconPlug, IconPlus, IconPuzzle, IconSlash, IconUsers,
} from "@tabler/icons-react";

interface Props {
  onInsert: (prefix: string) => void;
  onNavigate: (view: string) => void;
}

export function PlusMenu({ onInsert, onNavigate }: Props) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    window.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const item = (label: string, hint: string, Icon: typeof IconPlus, run: () => void) => (
    <button key={label} type="button" className="eng-menuopt" onClick={() => { run(); setOpen(false); }}>
      <Icon size={14} stroke={1.9} style={{ color: "var(--ink-2)" }} />
      <span style={{ color: "var(--ink)" }}>{label}</span>
      <span className="eng-menuopt-hint">{hint}</span>
    </button>
  );

  return (
    <div ref={wrapRef} style={{ position: "relative", display: "inline-flex" }}>
      <button
        type="button"
        className="eng-iconbtn"
        title="Add"
        aria-label="Add connectors, plugins, files, or agents"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        <IconPlus size={13} stroke={2} />
      </button>
      {open && (
        <div className="eng-menu" style={{ left: 0, right: "auto", minWidth: 236 }} role="menu" aria-label="Add">
          {item("Agents", "@ one or several", IconUsers, () => onInsert("@"))}
          {item("Connectors", "@ mention them", IconPlug, () => onNavigate("connectors"))}
          {item("Slash commands", "skills and playbooks", IconSlash, () => onInsert("/"))}
          {item("Plugins", "from the Marketplace", IconPuzzle, () => onNavigate("marketplace"))}
          {item("Files and folders", "attach through Import", IconFolderPlus, () => onNavigate("import"))}
        </div>
      )}
    </div>
  );
}
