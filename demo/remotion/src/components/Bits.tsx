import React from 'react';
import {
  interpolate,
  spring,
  useCurrentFrame,
  useVideoConfig,
} from 'remotion';
import { COLORS, GLOW, SP } from '../theme/tokens';
import { fontFamilyDisplay, fontFamilyMono } from '../theme/fonts';

/** Highlight a value inside terminal output (brighter amber, subtle weight). */
export const Hi: React.FC<{ children: React.ReactNode; color?: string }> = ({
  children,
  color = COLORS.accent,
}) => (
  <span style={{ color, fontWeight: 700, textShadow: `0 0 14px ${color}66` }}>{children}</span>
);

/** Danger-tinted inline value (errors, runaway counts). */
export const Bad: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <span style={{ color: COLORS.danger, fontWeight: 700, textShadow: `0 0 14px ${COLORS.danger}66` }}>{children}</span>
);

/** OK-tinted inline value. */
export const Good: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <span style={{ color: COLORS.ok, fontWeight: 700, textShadow: `0 0 14px ${COLORS.ok}66` }}>{children}</span>
);

/**
 * A lower-third caption bar in brand style. Fades + lifts in on `appearAt`.
 * Used over the terminal and dashboard scenes for the beats that "land".
 */
export const Caption: React.FC<{
  children: React.ReactNode;
  appearAt?: number;
  align?: 'left' | 'center';
  accent?: boolean;
}> = ({ children, appearAt = 0, align = 'center', accent = false }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const p = spring({
    frame: frame - appearAt,
    fps,
    config: { damping: 200, mass: 0.6 },
    durationInFrames: 18,
  });
  const opacity = interpolate(p, [0, 1], [0, 1]);
  const y = interpolate(p, [0, 1], [16, 0]);
  return (
    <div
      style={{
        opacity,
        transform: `translateY(${y}px)`,
        display: 'flex',
        justifyContent: align === 'center' ? 'center' : 'flex-start',
        width: '100%',
      }}
    >
      <div
        style={{
          fontFamily: fontFamilyMono,
          fontSize: 30,
          letterSpacing: '0.02em',
          color: accent ? COLORS.accent : COLORS.primary,
          paddingLeft: SP[4],
          paddingTop: SP[2],
          paddingBottom: SP[2],
          background:
            'linear-gradient(90deg, rgba(21,16,10,0.85), rgba(21,16,10,0.0))',
        }}
      >
        {children}
      </div>
    </div>
  );
};

/** Small uppercase Orbitron eyebrow/kicker label. */
export const Kicker: React.FC<{
  children: React.ReactNode;
  color?: string;
}> = ({ children, color = COLORS.dim }) => (
  <div
    style={{
      fontFamily: fontFamilyDisplay,
      fontSize: 18,
      letterSpacing: '0.32em',
      textTransform: 'uppercase',
      color,
    }}
  >
    {children}
  </div>
);

/** The ALADEEN wordmark in Orbitron with amber glow. */
export const Wordmark: React.FC<{
  size?: number;
  glow?: boolean;
  weight?: number;
  color?: string;
}> = ({ size = 150, glow = true, weight = 900, color = COLORS.primary }) => (
  <div
    style={{
      fontFamily: fontFamilyDisplay,
      fontWeight: weight,
      fontSize: size,
      letterSpacing: '0.14em',
      color,
      textShadow: glow ? GLOW.display : 'none',
      lineHeight: 1,
    }}
  >
    ALADEEN
  </div>
);

/**
 * A confidence-tier badge matching the dashboard's .remedy-badge
 * (bordered, Orbitron, tier-colored). Used in the remedy beat.
 */
export const TierBadge: React.FC<{
  tier: 'KNOWN FIX' | 'NONE' | 'MEDIUM' | 'LOW';
  scale?: number;
}> = ({ tier, scale = 1 }) => {
  const color =
    tier === 'KNOWN FIX'
      ? COLORS.ok
      : tier === 'MEDIUM'
        ? COLORS.accent
        : tier === 'LOW'
          ? COLORS.warn
          : COLORS.dim;
  return (
    <span
      style={{
        display: 'inline-block',
        fontFamily: fontFamilyDisplay,
        fontSize: 22 * scale,
        letterSpacing: '0.1em',
        padding: `${4 * scale}px ${14 * scale}px`,
        border: `2px solid ${color}`,
        color,
        textTransform: 'uppercase',
        textShadow: `0 0 6px ${color}55`,
      }}
    >
      {tier}
    </span>
  );
};

/** Thin animated top/bottom rule that "draws" in — used to frame title scenes. */
export const DrawRule: React.FC<{
  appearAt?: number;
  width?: number | string;
  color?: string;
  thickness?: number;
}> = ({ appearAt = 0, width = 520, color = COLORS.dim, thickness = 2 }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const p = spring({
    frame: frame - appearAt,
    fps,
    config: { damping: 200 },
    durationInFrames: 22,
  });
  return (
    <div
      style={{
        height: thickness,
        width: typeof width === 'number' ? width * p : width,
        background: color,
        opacity: 0.6,
      }}
    />
  );
};
