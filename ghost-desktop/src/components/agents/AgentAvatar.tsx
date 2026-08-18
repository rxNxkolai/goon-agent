/**
 * AgentAvatar - minimalist, theme-colored avatars for agents.
 *
 * Replaces the old "first initial in a circle" pfp with a small set of
 * minimalist line-art persona archetypes (neutral, female, male, robot,
 * executive, creative, analyst, scholar, operator, scout). The figure and its
 * tinted disc are colored by the agent's own accent_hex, so each agent reads as
 * a distinct character that recolors with its theme.
 *
 * An agent's avatar comes from `avatar_type` when set (a user or Vance can pick
 * one), otherwise it is derived from the agent's role via roleToAvatarType.
 * House style: no em dashes.
 */

import type { ReactNode } from "react";
import type { AgentRole, AvatarType } from "../../types/agents";
import { roleToAvatarType } from "../../types/agents";

const DEFAULT_ACCENT = "#c8a87a";

// Shared parts. Strokes use currentColor (set to the accent on the wrapper).
const shoulders = (
  <path d="M5 20c0-3.6 3.1-5.6 7-5.6s7 2 7 5.6" />
);

/** Minimalist 24x24 line figures, keyed by avatar type. */
const AVATARS: Record<AvatarType, ReactNode> = {
  neutral: (
    <>
      <circle cx="12" cy="8" r="3.5" />
      {shoulders}
    </>
  ),
  female: (
    <>
      <circle cx="12" cy="8.2" r="3.3" />
      <path d="M8.5 8.2c-1.3 1.6-1.5 4.3-.7 6.4" />
      <path d="M15.5 8.2c1.3 1.6 1.5 4.3.7 6.4" />
      {shoulders}
    </>
  ),
  male: (
    <>
      <circle cx="12" cy="8.4" r="3.4" />
      <path d="M8.7 7c.9-1.5 5.7-1.5 6.6 0" />
      {shoulders}
    </>
  ),
  robot: (
    <>
      <rect x="8.1" y="5.6" width="7.8" height="7" rx="1.9" />
      <path d="M12 5.6V3.4" />
      <circle cx="12" cy="2.7" r="0.95" fill="currentColor" stroke="none" />
      <circle cx="10.4" cy="9.1" r="0.75" fill="currentColor" stroke="none" />
      <circle cx="13.6" cy="9.1" r="0.75" fill="currentColor" stroke="none" />
      <path d="M6 20v-1.2c0-1.8 1.4-3.1 3.1-3.1h5.8c1.7 0 3.1 1.3 3.1 3.1V20" />
    </>
  ),
  executive: (
    <>
      <circle cx="12" cy="8" r="3.4" />
      <path d="M9.4 14.6 12 16.8l2.6-2.2" />
      <path d="M12 16.8 11 21h2z" />
      {shoulders}
    </>
  ),
  creative: (
    <>
      <circle cx="11.4" cy="8.4" r="3.3" />
      <path d="M5 20c0-3.5 3-5.5 6.6-5.5 1 0 2 .2 2.8.5" />
      <path d="M17.6 4.2v3.2M16 5.8h3.2M16.5 4.7l2.2 2.2M18.7 4.7l-2.2 2.2" />
    </>
  ),
  analyst: (
    <>
      <circle cx="12" cy="8" r="3.5" />
      <circle cx="10.4" cy="8" r="1.35" />
      <circle cx="13.6" cy="8" r="1.35" />
      <path d="M11.75 8h.5" />
      {shoulders}
    </>
  ),
  scholar: (
    <>
      <circle cx="12" cy="9.6" r="3.1" />
      <path d="M6.4 7 12 4.6 17.6 7 12 9.4z" />
      <path d="M17.6 7v2.6" />
      {shoulders}
    </>
  ),
  operator: (
    <>
      <circle cx="12" cy="8.6" r="3.3" />
      <path d="M7.4 9a4.6 4.6 0 0 1 9.2 0" />
      <path d="M7.4 9v2.2M16.6 9v2.2" />
      <path d="M16.6 11.2c-1 .8-2 1.2-3.1 1.4" />
      {shoulders}
    </>
  ),
  scout: (
    <>
      <circle cx="12" cy="9" r="3.2" />
      <path d="M7.6 7.6h8.8" />
      <path d="M8.7 7.6c0-2 1.5-3.2 3.3-3.2s3.3 1.2 3.3 3.2" />
      {shoulders}
    </>
  ),
};

export type AgentAvatarProps = {
  /** Explicit avatar type. Falls back to role-derived, then neutral. */
  type?: AvatarType | null;
  /** Agent role used to derive an avatar when `type` is not set. */
  role?: AgentRole;
  /** The agent's accent color; tints the disc and the figure. */
  accentHex?: string;
  /** Pixel diameter of the disc. */
  size?: number;
  className?: string;
  title?: string;
};

export function AgentAvatar({
  type,
  role,
  accentHex,
  size = 38,
  className,
  title,
}: AgentAvatarProps) {
  // Resolve to a type that actually exists in AVATARS. Guards against a blank or
  // legacy avatar_type (empty string slips past ??) and any role the mapper does
  // not cover, so the figure always renders instead of an empty disc.
  const fromRole: AvatarType = role ? roleToAvatarType(role) : "neutral";
  const resolved: AvatarType =
    type && AVATARS[type] ? type : AVATARS[fromRole] ? fromRole : "neutral";
  const accent = accentHex || DEFAULT_ACCENT;
  const inner = Math.round(size * 0.64);
  return (
    <span
      className={`agent-avatar${className ? ` ${className}` : ""}`}
      title={title}
      aria-hidden="true"
      style={{
        width: size,
        height: size,
        flexShrink: 0,
        borderRadius: "50%",
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
        // Figure is mixed toward the theme foreground so it stays legible even
        // when the accent is dark/low-luminance (dark accent on a dark disc was
        // washing the figure out). Works on both light and dark themes.
        color: `color-mix(in srgb, ${accent} 64%, var(--ink) 36%)`,
        background: `color-mix(in srgb, ${accent} 18%, transparent)`,
        boxShadow: `inset 0 0 0 0.5px color-mix(in srgb, ${accent} 45%, transparent)`,
      }}
    >
      <svg
        width={inner}
        height={inner}
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth={1.7}
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        {AVATARS[resolved] ?? AVATARS.neutral}
      </svg>
    </span>
  );
}

/** All selectable avatar types, with human labels (for pickers). */
export const AVATAR_TYPES: { type: AvatarType; label: string }[] = [
  { type: "neutral", label: "Neutral" },
  { type: "female", label: "Female" },
  { type: "male", label: "Male" },
  { type: "robot", label: "Robot" },
  { type: "executive", label: "Executive" },
  { type: "creative", label: "Creative" },
  { type: "analyst", label: "Analyst" },
  { type: "scholar", label: "Scholar" },
  { type: "operator", label: "Operator" },
  { type: "scout", label: "Scout" },
];

export default AgentAvatar;
