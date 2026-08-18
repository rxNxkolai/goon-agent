/**
 * ToastHost — app-wide transient confirmations (QoL, UI revamp 2026-06-10).
 *
 * Mounted once in App.tsx. Listens for UI_EVENTS.toast and renders a bottom-
 * center stack of .v-toast pills. Each toast auto-dismisses after its own
 * `duration` (0 = sticky), plays the .v-toast--leaving exit animation, then
 * unmounts. Success/error variants come straight from the detail.type.
 *
 * Presentational only — no app data, no hooks beyond local state. Themed via
 * the shared .v-toast-host / .v-toast CSS (never restyled inline).
 */
import { useEffect, useRef, useState } from "react";
import { IconCheck, IconAlertTriangle } from "@tabler/icons-react";
import { UI_EVENTS, type ToastDetail } from "../../lib/uiEvents";

interface ActiveToast extends ToastDetail {
  /** true once the exit animation has started; drives .v-toast--leaving. */
  leaving: boolean;
}

const EXIT_MS = 200; // matches vToastOut in index.css

export function ToastHost() {
  const [toasts, setToasts] = useState<ActiveToast[]>([]);
  // Track per-toast timers so we can clear them on unmount / early dismiss.
  const timers = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());

  // Begin the exit animation, then remove after it finishes.
  function dismiss(id: string) {
    setToasts((prev) => prev.map((t) => (t.id === id ? { ...t, leaving: true } : t)));
    const exit = setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
      timers.current.delete(id);
    }, EXIT_MS);
    timers.current.set(`${id}:exit`, exit);
  }

  useEffect(() => {
    const onToast = (e: Event) => {
      const detail = (e as CustomEvent<ToastDetail>).detail;
      if (!detail || !detail.message) return;
      setToasts((prev) => [...prev, { ...detail, leaving: false }]);
      if (detail.duration > 0) {
        const t = setTimeout(() => dismiss(detail.id), detail.duration);
        timers.current.set(detail.id, t);
      }
    };
    window.addEventListener(UI_EVENTS.toast, onToast as EventListener);
    const snapshot = timers.current;
    return () => {
      window.removeEventListener(UI_EVENTS.toast, onToast as EventListener);
      snapshot.forEach((t) => clearTimeout(t));
      snapshot.clear();
    };
  }, []);

  if (toasts.length === 0) return null;

  return (
    <div className="v-toast-host" role="status" aria-live="polite">
      {toasts.map((t) => (
        <button
          key={t.id}
          type="button"
          onClick={() => dismiss(t.id)}
          aria-label={`${t.message} (dismiss)`}
          className={[
            "v-toast",
            t.type === "success" && "v-toast--success",
            t.type === "error" && "v-toast--error",
            t.leaving && "v-toast--leaving",
          ]
            .filter(Boolean)
            .join(" ")}
          style={{ border: "none", cursor: "pointer", fontFamily: "var(--font-ui)" }}
        >
          {t.type === "success" && <IconCheck size={15} stroke={2} />}
          {t.type === "error" && <IconAlertTriangle size={15} stroke={2} />}
          <span>{t.message}</span>
        </button>
      ))}
    </div>
  );
}
