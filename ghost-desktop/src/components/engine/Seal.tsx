/**
 * Seal — the agent avatar ring (engine primitive, plan 2026-07-17).
 * Agent-colored ring with the agent's tool icon inside; Vance wears the V.
 * Icons over initials per Nikolai's v6.1 review.
 */
import type { ReactElement } from "react";
import {
  IconCalendarEvent,
  IconMail,
  IconPencil,
  IconSearch,
  IconTerminal2,
} from "@tabler/icons-react";
import { SEAL_COLORS, type SealName } from "./engineLogic";

const SEAL_ICONS: Record<Exclude<SealName, "vance">, typeof IconMail> = {
  iris: IconMail,
  atlas: IconSearch,
  rex: IconTerminal2,
  echo: IconPencil,
  mira: IconCalendarEvent,
};

interface Props {
  name: SealName;
  size?: number;
  title?: string;
}

export function Seal({ name, size = 19, title }: Props): ReactElement {
  const { ring, ink } = SEAL_COLORS[name];
  const Icon = name === "vance" ? null : SEAL_ICONS[name];
  return (
    <span
      title={title}
      aria-label={title ?? name}
      style={{
        width: size, height: size, flex: "none", borderRadius: "50%",
        display: "inline-grid", placeItems: "center",
        background: "var(--bg-3)", border: `1.5px solid ${ring}`, color: ink,
        boxSizing: "border-box",
      }}
    >
      {Icon ? (
        <Icon size={Math.round(size * 0.58)} stroke={1.9} />
      ) : (
        <span style={{ font: `600 ${Math.round(size * 0.44)}px/1 var(--font-ui)` }}>V</span>
      )}
    </span>
  );
}
