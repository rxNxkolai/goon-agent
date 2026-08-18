/**
 * Vance v3 — global toast host. Mounted once at the shell, renders into a
 * fixed container at z-index 400 so toasts always sit above modals, popovers,
 * compose cards, and theme decorations. Listens for the `vance:toast` window
 * event so any component can fire one without prop drilling.
 */
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";

interface Toast {
  id: number;
  message: string;
}

export function ToastHost() {
  const [toasts, setToasts] = useState<Toast[]>([]);

  useEffect(() => {
    const handler = (e: Event) => {
      const detail = (e as CustomEvent<{ message?: string }>).detail;
      const message = detail?.message;
      if (!message) return;
      const id = Date.now() + Math.random();
      setToasts((prev) => [...prev, { id, message }]);
      setTimeout(() => setToasts((prev) => prev.filter((t) => t.id !== id)), 2400);
    };
    window.addEventListener("vance:toast", handler);
    return () => window.removeEventListener("vance:toast", handler);
  }, []);

  if (typeof document === "undefined") return null;

  return createPortal(
    <div style={{
      position: "fixed",
      bottom: 24,
      left: "50%",
      transform: "translateX(-50%)",
      display: "flex",
      flexDirection: "column",
      gap: 8,
      zIndex: 400,
      pointerEvents: "none",
    }}>
      {toasts.map((t) => (
        <div
          key={t.id}
          className="ghost-fade-in"
          style={{
            background: "var(--ink)",
            color: "var(--bg)",
            fontSize: 12,
            padding: "8px 14px",
            borderRadius: 8,
            fontFamily: "var(--font-ui)",
            pointerEvents: "auto",
            boxShadow: "0 4px 14px rgba(0,0,0,0.12)",
          }}
        >
          {t.message}
        </div>
      ))}
    </div>,
    document.body,
  );
}
