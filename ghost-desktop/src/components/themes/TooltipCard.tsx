import type { CSSProperties, ReactNode } from "react";

interface Props {
  children: ReactNode;
  visible: boolean;
  style?: CSSProperties;
  tone?: "default" | "cursive" | "italic";
}

/**
 * Shared tooltip / floating quote card for theme personalities. Renders nothing
 * structural — just a styled bubble. Caller is responsible for positioning.
 */
export function TooltipCard({ children, visible, style, tone = "default" }: Props) {
  const family =
    tone === "cursive" ? "'Caveat', 'Dancing Script', cursive" :
    tone === "italic"  ? "'Cormorant Garamond', Georgia, serif" :
                         "var(--font-ui)";
  const fontStyle = tone === "italic" ? "italic" : "normal";
  const fontSize = tone === "italic" ? 14 : 12;

  return (
    <div
      role="tooltip"
      style={{
        position: "absolute",
        background: "var(--surface)",
        border: "0.5px solid var(--border)",
        borderRadius: 10,
        padding: "10px 14px",
        fontFamily: family,
        fontSize,
        fontStyle,
        color: "var(--ink)",
        boxShadow: "0 8px 24px rgba(0,0,0,0.12)",
        opacity: visible ? 1 : 0,
        transform: visible ? "translateY(0)" : "translateY(4px)",
        transition: "opacity 220ms ease, transform 220ms ease",
        pointerEvents: visible ? "auto" : "none",
        whiteSpace: "normal",
        maxWidth: 220,
        lineHeight: 1.4,
        zIndex: 4,
        ...style,
      }}
    >
      {children}
    </div>
  );
}
