/**
 * Vance — Theme presets (Sprint 6 full palette + font revamp).
 *
 * Token sets per Section 12 of the Sprint 6 spec. Each theme picks its
 * own --font-display and --font-ui (DM Sans is the universal UI font;
 * --font-display varies by theme).
 */

export type ThemeId = "vance" | "night" | "library" | "garden" | "studio" | "flower" | "cosmic" | "warm" | "ocean" | "dark";

export interface ThemeTokens {
  bg: string;
  bg2: string;
  bg3: string;
  surface: string;

  ink: string;
  ink2: string;
  ink3: string;
  ink4: string;

  border: string;
  border2: string;
  border3: string;

  accent: string;

  /** secondary / signature accent (comet cyan, bioluminescent, cold-blue micro). */
  accent2?: string;

  /** elevation — two-layer, hue-tinted shadows + a pop level for hover. */
  shadow1: string;
  shadow2: string;
  shadowPop: string;

  /** dark-theme raised surface (nearer = lighter) + top inner highlight. */
  surfaceRaised: string;
  rimHighlight: string;

  /** glass material for FLOATING chrome only (top bar, palette, popovers). */
  glassBg: string;
  glassStrong: string;
  glassBorder: string;
  glassHi: string;
  glassLo: string;
  glassBlur: string;   // e.g. "20px"
  glassSat: string;    // e.g. "1.6"

  approval: string;
  approvalBg: string;
  approvalBorder: string;
  approvalInk: string;
  approvalInk2: string;

  success: string;
  successBg: string;
  warning: string;
  error: string;

  fontDisplay: string;
  fontUi: string;
  fontMono: string;
  fontCode: string;

  patternColor?: string;
  patternOpacity?: number;
}

export interface ThemePreset {
  id: ThemeId;
  name: string;
  description: string;
  tokens: ThemeTokens;
}

const FONT_DM_SERIF      = "'DM Serif Display', Georgia, serif";
const FONT_LIBRE_BASK    = "'Libre Baskerville', Georgia, serif";
const FONT_PLAYFAIR      = "'Playfair Display', Georgia, serif";
const FONT_CORMORANT     = "'Cormorant Garamond', Georgia, serif";
const FONT_UI            = "'Hanken Grotesk', 'Geist', system-ui, -apple-system, sans-serif";
const FONT_MONO          = "'Geist Mono', ui-monospace, SFMono-Regular, monospace";
const FONT_CODE          = "'Geist Mono', ui-monospace, SFMono-Regular, monospace";

// ── Shared material constants ───────────────────────────────────────────────
const LIGHT_SHADOWS = {
  shadow1:   "0 1px 2px rgba(26,26,26,0.05), 0 4px 16px rgba(26,26,26,0.08)",
  shadow2:   "0 2px 6px rgba(26,26,26,0.06), 0 14px 44px rgba(26,26,26,0.10)",
  shadowPop: "0 8px 28px rgba(26,26,26,0.12), 0 2px 6px rgba(26,26,26,0.06)",
} as const;
const DARK_SHADOWS = {
  shadow1:   "0 1px 2px rgba(0,0,0,0.30), 0 6px 18px rgba(0,0,0,0.34)",
  shadow2:   "0 2px 8px rgba(0,0,0,0.38), 0 18px 50px rgba(0,0,0,0.46)",
  shadowPop: "0 10px 34px rgba(0,0,0,0.50), 0 2px 8px rgba(0,0,0,0.40)",
} as const;
const GLASS_BLUR = "20px";
const GLASS_SAT  = "1.6";

const APPROVAL_TOKENS = {
  approval: "#A26B19",
  approvalBg: "#FAF6EC",
  approvalBorder: "#D9C58A",
  approvalInk: "#6B5A2C",
  approvalInk2: "#854F0B",
} as const;

// ── vanceLight — cool gallery white ─────────────────────────────────────────
const vanceLight: ThemeTokens = {
  bg: "#FBFBFA", bg2: "#F2F3F4", bg3: "#FFFFFF", surface: "#FFFFFF",
  ink: "#16181C", ink2: "#5E6168", ink3: "#93969C", ink4: "#C2C4C8",
  border: "#E6E8EA", border2: "#DADCE0", border3: "#BCC0C6",
  accent: "#16181C",
  ...APPROVAL_TOKENS,
  success: "#0F6E56", successBg: "rgba(15,110,86,0.10)",
  warning: "#BA7517", error: "#A32D2D",
  // Brand default: Cormorant headlines (matches wordmark + website + favicon).
  fontDisplay: FONT_CORMORANT, fontUi: FONT_UI, fontMono: FONT_MONO, fontCode: FONT_CODE,
  ...LIGHT_SHADOWS,
  surfaceRaised: "#FFFFFF", rimHighlight: "rgba(255,255,255,0.70)",
  // surface #FFFFFF → rgb(255,255,255)
  glassBg: "rgba(255,255,255,0.60)", glassStrong: "rgba(255,255,255,0.82)", glassHi: "rgba(255,255,255,0.70)",
  glassBorder: "rgba(26,26,26,0.08)", glassLo: "rgba(26,26,26,0.04)",
  glassBlur: GLASS_BLUR, glassSat: GLASS_SAT,
};

// ── nightDark — cold colorless dark ─────────────────────────────────────────
const nightDark: ThemeTokens = {
  bg: "#0B0C0E", bg2: "#121417", bg3: "#181B1F", surface: "#16181B",
  ink: "#EAEDF2", ink2: "#8A9099", ink3: "#585E66", ink4: "#3A3F46",
  border: "#23262B", border2: "#2F333A", border3: "#444A52",
  accent: "#EAEDF2", accent2: "#7FA8D8",
  // dark amber approval
  approval: "#E8C77A",
  approvalBg: "#211B10",
  approvalBorder: "#4A3E1F",
  approvalInk: "#E8D6A4",
  approvalInk2: "#F0D98A",
  success: "#5BBF9A", successBg: "rgba(91,191,154,0.12)",
  warning: "#E6A24A", error: "#E36464",
  fontDisplay: FONT_DM_SERIF, fontUi: FONT_UI, fontMono: FONT_MONO, fontCode: FONT_CODE,
  patternColor: "#EAEDF2", patternOpacity: 0.04,
  ...DARK_SHADOWS,
  surfaceRaised: "#1C1F23", rimHighlight: "rgba(235,238,242,0.06)",
  // surface #16181B → rgb(22,24,27)
  glassBg: "rgba(22,24,27,0.55)", glassStrong: "rgba(22,24,27,0.78)", glassBorder: "rgba(255,255,255,0.10)",
  glassHi: "rgba(255,255,255,0.08)", glassLo: "rgba(0,0,0,0.18)",
  glassBlur: GLASS_BLUR, glassSat: GLASS_SAT,
};

// ── libraryWarm — warm paper ─────────────────────────────────────────────────
const libraryWarm: ThemeTokens = {
  bg: "#F2EAD9", bg2: "#EBE0C9", bg3: "#FAF4E7", surface: "#FBF6EB",
  ink: "#2A1D12", ink2: "#6E5A45", ink3: "#9C8868", ink4: "#C6B79B",
  border: "#D8CBB2", border2: "#C9B89A", border3: "#A8946F",
  accent: "#5A3A2E",
  ...APPROVAL_TOKENS,
  success: "#3F6E4E", successBg: "rgba(63,110,78,0.10)",
  warning: "#B07417", error: "#9B2D2D",
  fontDisplay: FONT_LIBRE_BASK, fontUi: FONT_UI, fontMono: FONT_MONO, fontCode: FONT_CODE,
  patternColor: "#5A3A2E", patternOpacity: 0.05,
  ...LIGHT_SHADOWS,
  surfaceRaised: "#FBF6EB", rimHighlight: "rgba(255,253,247,0.72)",
  // surface #FBF6EB → rgb(251,246,235)
  glassBg: "rgba(251,246,235,0.60)", glassStrong: "rgba(251,246,235,0.82)", glassHi: "rgba(255,253,247,0.72)",
  glassBorder: "rgba(26,26,26,0.08)", glassLo: "rgba(26,26,26,0.04)",
  glassBlur: GLASS_BLUR, glassSat: GLASS_SAT,
};

// ── gardenSage — cool sage ───────────────────────────────────────────────────
const gardenSage: ThemeTokens = {
  bg: "#E4EBE0", bg2: "#D6E0CF", bg3: "#EEF3EA", surface: "#EEF3EA",
  ink: "#1C2B19", ink2: "#52684C", ink3: "#84997C", ink4: "#AABFA2",
  border: "#C2D0BA", border2: "#AFC0A4", border3: "#8FA585",
  accent: "#27502A",
  // sage-derived approval
  approval: "#5A7A2E",
  approvalBg: "#EEF2E2",
  approvalBorder: "#CBD8A8",
  approvalInk: "#4A6020",
  approvalInk2: "#3E5618",
  success: "#2F6B1E", successBg: "rgba(47,107,30,0.10)",
  warning: "#B07417", error: "#A32D2D",
  fontDisplay: FONT_DM_SERIF, fontUi: FONT_UI, fontMono: FONT_MONO, fontCode: FONT_CODE,
  patternColor: "#27502A", patternOpacity: 0.06,
  ...LIGHT_SHADOWS,
  surfaceRaised: "#EEF3EA", rimHighlight: "rgba(250,252,246,0.72)",
  // surface #EEF3EA → rgb(238,243,234)
  glassBg: "rgba(238,243,234,0.60)", glassStrong: "rgba(238,243,234,0.82)", glassHi: "rgba(250,252,246,0.72)",
  glassBorder: "rgba(26,26,26,0.08)", glassLo: "rgba(26,26,26,0.04)",
  glassBlur: GLASS_BLUR, glassSat: GLASS_SAT,
};

// ── studioCoral — oat + loud coral ───────────────────────────────────────────
const studioCoral: ThemeTokens = {
  bg: "#EDE7DC", bg2: "#E4DBCB", bg3: "#F6F1E8", surface: "#FBF8F2",
  ink: "#241A0E", ink2: "#6E5A44", ink3: "#9C886C", ink4: "#C5B79B",
  border: "#D4CBBC", border2: "#C3B6A0", border3: "#A89478",
  accent: "#E2552F",
  ...APPROVAL_TOKENS,
  success: "#0F6E56", successBg: "rgba(15,110,86,0.10)",
  warning: "#E2552F", error: "#A32D2D",
  fontDisplay: FONT_PLAYFAIR, fontUi: FONT_UI, fontMono: FONT_MONO, fontCode: FONT_CODE,
  patternColor: "#241A0E", patternOpacity: 0.04,
  ...LIGHT_SHADOWS,
  surfaceRaised: "#FBF8F2", rimHighlight: "rgba(255,251,245,0.72)",
  // surface #FBF8F2 → rgb(251,248,242)
  glassBg: "rgba(251,248,242,0.60)", glassStrong: "rgba(251,248,242,0.82)", glassHi: "rgba(255,251,245,0.72)",
  glassBorder: "rgba(26,26,26,0.08)", glassLo: "rgba(26,26,26,0.04)",
  glassBlur: GLASS_BLUR, glassSat: GLASS_SAT,
};

// ── flowerPink — cool blush ───────────────────────────────────────────────────
const flowerPink: ThemeTokens = {
  bg: "#F7EDF1", bg2: "#F0E2EA", bg3: "#FCF5F9", surface: "#FEF8FB",
  ink: "#2A1420", ink2: "#7A5068", ink3: "#AA8598", ink4: "#CBADBC",
  border: "#E2CCD6", border2: "#D3B6C5", border3: "#BC93A9",
  accent: "#B33A6E",
  ...APPROVAL_TOKENS,
  success: "#0F6E56", successBg: "rgba(15,110,86,0.10)",
  warning: "#BA7517", error: "#A32D2D",
  fontDisplay: FONT_CORMORANT, fontUi: FONT_UI, fontMono: FONT_MONO, fontCode: FONT_CODE,
  patternColor: "#B33A6E", patternOpacity: 0.08,
  ...LIGHT_SHADOWS,
  surfaceRaised: "#FEF8FB", rimHighlight: "rgba(255,250,252,0.72)",
  // surface #FEF8FB → rgb(254,248,251)
  glassBg: "rgba(254,248,251,0.60)", glassStrong: "rgba(254,248,251,0.82)", glassHi: "rgba(255,250,252,0.72)",
  glassBorder: "rgba(26,26,26,0.08)", glassLo: "rgba(26,26,26,0.04)",
  glassBlur: GLASS_BLUR, glassSat: GLASS_SAT,
};

// ── cosmicPurple — chromatic violet dark ─────────────────────────────────────
const cosmicPurple: ThemeTokens = {
  bg: "#0C0A16", bg2: "#131023", bg3: "#19142E", surface: "#16122A",
  ink: "#EAE6F4", ink2: "#8878B8", ink3: "#564B7A", ink4: "#3A3358",
  border: "#2A2545", border2: "#362F58", border3: "#4A4170",
  accent: "#9B6AE8", accent2: "#5EF0E0",
  // violet approval
  approval: "#C9A6FF",
  approvalBg: "#1C1633",
  approvalBorder: "#3A2F5E",
  approvalInk: "#CDBBF0",
  approvalInk2: "#D9C2FF",
  success: "#5EF5A0", successBg: "rgba(94,245,160,0.10)",
  warning: "#F5B05E", error: "#F56B6B",
  fontDisplay: FONT_DM_SERIF, fontUi: FONT_UI, fontMono: FONT_MONO, fontCode: FONT_CODE,
  patternColor: "#9B6AE8", patternOpacity: 0.18,
  ...DARK_SHADOWS,
  surfaceRaised: "#1C1736", rimHighlight: "rgba(155,106,232,0.10)",
  // surface #16122A → rgb(22,18,42)
  glassBg: "rgba(22,18,42,0.55)", glassStrong: "rgba(22,18,42,0.78)", glassBorder: "rgba(180,150,255,0.12)",
  glassHi: "rgba(255,255,255,0.08)", glassLo: "rgba(0,0,0,0.18)",
  glassBlur: GLASS_BLUR, glassSat: GLASS_SAT,
};

// ── warmAmber — golden dusk ───────────────────────────────────────────────────
// accent nudged #B5731E → #A86318 to pass WCAG 3:1 on bg #F2E4C9
const warmAmber: ThemeTokens = {
  bg: "#F2E4C9", bg2: "#E9D6B0", bg3: "#F8EED6", surface: "#FBF1DC",
  ink: "#221A0E", ink2: "#7A6448", ink3: "#AA9068", ink4: "#C9B594",
  border: "#DCC9A4", border2: "#CDB78C", border3: "#B29A6E",
  accent: "#A86318",
  ...APPROVAL_TOKENS,
  success: "#0F6E56", successBg: "rgba(15,110,86,0.10)",
  warning: "#A86318", error: "#A32D2D",
  fontDisplay: FONT_PLAYFAIR, fontUi: FONT_UI, fontMono: FONT_MONO, fontCode: FONT_CODE,
  patternColor: "#A86318", patternOpacity: 0.05,
  ...LIGHT_SHADOWS,
  surfaceRaised: "#FBF1DC", rimHighlight: "rgba(255,249,238,0.72)",
  // surface #FBF1DC → rgb(251,241,220)
  glassBg: "rgba(251,241,220,0.60)", glassStrong: "rgba(251,241,220,0.82)", glassHi: "rgba(255,249,238,0.72)",
  glassBorder: "rgba(26,26,26,0.08)", glassLo: "rgba(26,26,26,0.04)",
  glassBlur: GLASS_BLUR, glassSat: GLASS_SAT,
};

// ── oceanDeep — teal dark ─────────────────────────────────────────────────────
const oceanDeep: ThemeTokens = {
  bg: "#07171F", bg2: "#0A2029", bg3: "#0E2A33", surface: "#0E2A33",
  ink: "#DCEEF0", ink2: "#6E97A0", ink3: "#46656D", ink4: "#2B454C",
  border: "#1B3A44", border2: "#244A55", border3: "#33606C",
  accent: "#2DD4D4", accent2: "#5EF0E0",
  // teal approval
  approval: "#5ED9D9",
  approvalBg: "#0C2630",
  approvalBorder: "#1F4A52",
  approvalInk: "#AFE5E5",
  approvalInk2: "#7FE8E8",
  success: "#3FE0B0", successBg: "rgba(63,224,176,0.12)",
  warning: "#E6B25E", error: "#F07070",
  fontDisplay: FONT_DM_SERIF, fontUi: FONT_UI, fontMono: FONT_MONO, fontCode: FONT_CODE,
  ...DARK_SHADOWS,
  surfaceRaised: "#143540", rimHighlight: "rgba(94,240,224,0.08)",
  // ocean glass: leave as-is per instruction
  glassBg: "rgba(10,32,41,0.52)", glassStrong: "rgba(14,42,51,0.74)",
  glassBorder: "rgba(45,212,212,0.14)", glassHi: "rgba(94,240,224,0.08)",
  glassLo: "rgba(0,0,0,0.22)", glassBlur: GLASS_BLUR, glassSat: GLASS_SAT,
  patternColor: "#2DD4D4", patternOpacity: 0.16,
};

// ── darkMode — clean, neutral dark (no personality). Note: the former "light"
//    theme was removed as a redundant duplicate of "vance" (both neutral white
//    + near-black ink). Existing `light` selections are remapped to `vance` in
//    ThemeProvider. ───────────────────────────────────────────────────────────
/**
 * Dark — the dashboard redesign ramp (Nikolai's working brief, 2026-07-17).
 * Flat near-black, high-contrast text ramp, one gold accent for live states
 * and the send button, green for checks only, red for blocked/failed only.
 * Brand faces stay (Hanken/Geist Mono fill the brief's Inter/JetBrains roles).
 */
const darkMode: ThemeTokens = {
  bg: "#0B0B0D", bg2: "#17171B", bg3: "#121215", surface: "#121215",
  ink: "#EDEDF2", ink2: "#8E8E98", ink3: "#5E5E68", ink4: "#3A3A42",
  border: "#1E1E23", border2: "#26262C", border3: "#3A3A42",
  accent: "#E8B04B",
  approval: "#E8B04B",
  approvalBg: "rgba(232,176,75,0.10)",
  approvalBorder: "rgba(232,176,75,0.35)",
  approvalInk: "#C79440",
  approvalInk2: "#E8B04B",
  success: "#3DD68C", successBg: "rgba(61,214,140,0.10)",
  warning: "#E8B04B", error: "#E5484D",
  fontDisplay: FONT_DM_SERIF, fontUi: FONT_UI, fontMono: FONT_MONO, fontCode: FONT_CODE,
  patternColor: "#EDEDF2", patternOpacity: 0,
  ...DARK_SHADOWS,
  surfaceRaised: "#17171B", rimHighlight: "rgba(255,255,255,0.05)",
  glassBg: "rgba(18,18,21,0.55)", glassStrong: "rgba(18,18,21,0.80)", glassBorder: "rgba(255,255,255,0.08)",
  glassHi: "rgba(255,255,255,0.06)", glassLo: "rgba(0,0,0,0.20)",
  glassBlur: GLASS_BLUR, glassSat: GLASS_SAT,
};

export const THEMES: ThemePreset[] = [
  { id: "vance",   name: "Vance",   description: "Clarity, nothing in the way.",     tokens: vanceLight },
  { id: "night",   name: "Night",   description: "Quiet hours, full focus.",         tokens: nightDark },
  { id: "library", name: "Library", description: "Settle in for the long read.",     tokens: libraryWarm },
  { id: "garden",  name: "Garden",  description: "Calm, growing, unhurried.",        tokens: gardenSage },
  { id: "studio",  name: "Studio",  description: "Built for making things.",         tokens: studioCoral },
  { id: "flower",  name: "Flower",  description: "Soft, open, a little curious.",    tokens: flowerPink },
  { id: "cosmic",  name: "Cosmic",  description: "Wide-open, deep-focus dark.",      tokens: cosmicPurple },
  { id: "warm",    name: "Warm",    description: "The easy light of late afternoon.", tokens: warmAmber },
  { id: "ocean",   name: "Ocean",   description: "Underwater, deep-focus dark.",     tokens: oceanDeep },
  { id: "dark",    name: "Dark",    description: "Simple and dark.",                 tokens: darkMode },
];

/**
 * Theme metadata — the "world" each theme inhabits, beyond its color tokens.
 * A theme is not a color swap: it owns an atmosphere (its background
 * personality), a motion temperament, and one signature easter egg. This is the
 * source of truth the Settings gallery and the personality overlays describe.
 * (Implementation of the atmosphere/easter-egg lives in
 * components/themes/personalities/<Theme>Personality.tsx.)
 */
export interface ThemeMeta {
  /** one-phrase artistic concept */
  concept: string;
  /** what the ambient background does */
  atmosphere: string;
  /** the temperament of motion in this world */
  motion: string;
  /** the signature hidden interaction + how to trigger it */
  easterEgg: string;
  /** true when the world relies on motion that reduced-motion will quiet */
  motionSensitive: boolean;
}

export const THEME_META: Record<ThemeId, ThemeMeta> = {
  vance: {
    concept: "The blank canvas: clarity, nothing in the way.",
    atmosphere: "Almost empty: a faint vignette and one slow breathing mark.",
    motion: "Stillness. Motion only when you act.",
    easterEgg: "Triple-click anywhere to draw the V-mark in hairline, then watch it fade.",
    motionSensitive: false,
  },
  night: {
    concept: "Quiet hours, full focus.",
    atmosphere: "A hand-placed starfield, gently twinkling.",
    motion: "Slow and nocturnal.",
    easterEgg: "Press space for a shooting star, or wait: one streaks past on its own.",
    motionSensitive: true,
  },
  library: {
    concept: "Settle in for the long read.",
    atmosphere: "Warm paper grain with a single drifting dust mote.",
    motion: "Unhurried, page-turning calm.",
    easterEgg: "After dark, a soft lamp-glow warms the edges of the room.",
    motionSensitive: false,
  },
  garden: {
    concept: "Calm, growing, unhurried.",
    atmosphere: "Slow seed-specks falling through sage light.",
    motion: "Organic, breeze-like.",
    easterEgg: "Move the cursor and tiny sprouts bloom in its wake.",
    motionSensitive: true,
  },
  studio: {
    concept: "Built for making things.",
    atmosphere: "A faint drafting dot-grid.",
    motion: "Crisp and deliberate.",
    easterEgg: "Click to flick a small accent of paint that splatters and fades.",
    motionSensitive: true,
  },
  flower: {
    concept: "Soft, open, a little curious.",
    atmosphere: "Petals drifting gently downward.",
    motion: "Light and playful.",
    easterEgg: "Hold still and a petal drifts over to follow your cursor.",
    motionSensitive: true,
  },
  cosmic: {
    concept: "Wide-open, deep-focus dark.",
    atmosphere: "A deep nebula with layered stars.",
    motion: "Floating, weightless parallax.",
    easterEgg: "Rare comets cross the dark; the stars drift as you move.",
    motionSensitive: true,
  },
  warm: {
    concept: "The easy light of late afternoon.",
    atmosphere: "Soft diagonal light rays with dust adrift in them.",
    motion: "Golden-hour slow.",
    easterEgg: "The light warms and strengthens as the real afternoon wears on.",
    motionSensitive: false,
  },
  ocean: {
    concept: "Underwater deep-focus: calm, submerged, alive.",
    atmosphere: "Caustic light drifting down through deep teal water.",
    motion: "Slow current; gentle inertia.",
    easterEgg: "Tap a surface and a bioluminescent bloom radiates and fades.",
    motionSensitive: true,
  },
  dark: {
    concept: "A clean, simple dark mode.",
    atmosphere: "Minimal, just the essentials.",
    motion: "Calm.",
    easterEgg: "Boo drifts by while you're away.",
    motionSensitive: false,
  },
};

export const DEFAULT_THEME_ID: ThemeId = "dark";

export function getThemeById(id: string): ThemePreset {
  return THEMES.find((t) => t.id === id) ?? THEMES[0];
}

export function isThemeId(id: string): id is ThemeId {
  return THEMES.some((t) => t.id === id);
}

/**
 * Map each token to its CSS custom-property name. Kept here so the provider
 * and any consumer that needs a token value at runtime can share one source.
 */
export const CSS_VAR_MAP: Record<keyof ThemeTokens, string> = {
  bg: "--bg",
  bg2: "--bg-2",
  bg3: "--bg-3",
  surface: "--surface",
  ink: "--ink",
  ink2: "--ink-2",
  ink3: "--ink-3",
  ink4: "--ink-4",
  border: "--border",
  border2: "--border-2",
  border3: "--border-3",
  accent: "--accent",
  accent2: "--accent-2",
  shadow1: "--shadow-1",
  shadow2: "--shadow-2",
  shadowPop: "--shadow-pop",
  surfaceRaised: "--surface-raised",
  rimHighlight: "--rim-hi",
  glassBg: "--glass-bg",
  glassStrong: "--glass-strong",
  glassBorder: "--glass-border",
  glassHi: "--glass-hi",
  glassLo: "--glass-lo",
  glassBlur: "--glass-blur",
  glassSat: "--glass-sat",
  approval: "--approval",
  approvalBg: "--approval-bg",
  approvalBorder: "--approval-border",
  approvalInk: "--approval-ink",
  approvalInk2: "--approval-ink-2",
  success: "--success",
  successBg: "--success-bg",
  warning: "--warning",
  error: "--error",
  fontDisplay: "--font-display",
  fontUi: "--font-ui",
  fontMono: "--font-mono",
  fontCode: "--font-code",
  patternColor: "--pattern-color",
  patternOpacity: "--pattern-opacity",
};
