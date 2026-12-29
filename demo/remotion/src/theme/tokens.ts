// Brand tokens mirrored VERBATIM from src/dashboard/web/theme.css so the
// scripted Remotion scenes feel continuous with the embedded dashboard clip.
// MU-TH-UR amber phosphor on warm near-black. Do not invent colors here.

export const COLORS = {
  // Surfaces
  bg: '#0A0700', // warm near-black
  surface: '#15100A', // panel fill
  recess: '#0F0B05', // inset wells

  // Phosphor primary (amber)
  primary: '#FFB000', // default text + telemetry (AAA on bg)
  accent: '#FFC838', // the single FOCUSED value; brighter amber
  dim: '#C77800', // secondary labels only (AA)

  // Status channel (always glyph + text too — color is one of four channels)
  ok: '#33FF66',
  warn: '#FFCC66', // gave_up / caution
  danger: '#CC0000', // LCARS red (never #FF0000)
  running: '#54E6F0', // cyan
  focus: '#54E6F0',

  // Per-CLI identity
  cliCodex: '#FFB000',
  cliClaudeCode: '#FFC838',
  cliOpencode: '#C77800',
  cliAladeen: '#54E6F0',

  // Replay CTA gradient (in-canon hot-amber → white)
  replayFrom: '#FFB000',
  replayTo: '#FFF4D6',

  bootBg: '#050300',
} as const;

export const FONTS = {
  // Resolved at runtime by @remotion/google-fonts (see src/theme/fonts.ts).
  display:
    "'Orbitron', ui-sans-serif, system-ui, sans-serif",
  mono:
    "'IBM Plex Mono', ui-monospace, 'Cascadia Mono', 'Consolas', 'Courier New', monospace",
} as const;

// 4px spacing base, matching theme.css.
export const SP = {
  1: 4,
  2: 8,
  3: 12,
  4: 16,
  5: 24,
  6: 32,
  7: 48,
  8: 64,
} as const;

// Glow: same hue, never white, never on number widgets (per theme.css rule).
export const GLOW = {
  sm: '0 0 1px currentColor',
  md: '0 0 1px currentColor, 0 0 4px currentColor',
  // A slightly larger display glow for the wordmark only.
  display: '0 0 2px rgba(255,176,0,0.55), 0 0 18px rgba(255,176,0,0.25)',
  danger: '0 0 8px rgba(204,0,0,0.45)',
} as const;
