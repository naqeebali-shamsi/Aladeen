import React from 'react';
import { AbsoluteFill, useCurrentFrame } from 'remotion';
import { COLORS } from '../theme/tokens';

/**
 * CRT ambience matching src/dashboard/web/theme.css `.crt-overlay`:
 * fine horizontal scanlines (multiply) + a radial vignette. Adds a very slow
 * vertical "roll" highlight so the still frame feels alive without jank.
 * Sits above scene content (zIndex high) but below captions if needed.
 */
export const CrtOverlay: React.FC<{
  scanAlpha?: number;
  vignetteAlpha?: number;
  roll?: boolean;
}> = ({ scanAlpha = 0.26, vignetteAlpha = 0.55, roll = true }) => {
  const frame = useCurrentFrame();
  // Slow drifting horizontal sweep (one pass ~ 8s), subtle.
  const sweepY = roll ? ((frame % 240) / 240) * 100 : -1000;

  return (
    <AbsoluteFill style={{ pointerEvents: 'none', zIndex: 50 }}>
      {/* Scanlines */}
      <AbsoluteFill
        style={{
          backgroundImage: `repeating-linear-gradient(to bottom, rgba(0,0,0,${scanAlpha}) 0px, rgba(0,0,0,${scanAlpha}) 1px, transparent 1px, transparent 3px)`,
          mixBlendMode: 'multiply',
        }}
      />
      {/* Vignette */}
      <AbsoluteFill
        style={{
          background: `radial-gradient(130% 120% at 50% 50%, transparent 52%, rgba(0,0,0,${vignetteAlpha}) 100%)`,
        }}
      />
      {/* Faint moving phosphor sweep */}
      {roll ? (
        <AbsoluteFill
          style={{
            background: `linear-gradient(to bottom, transparent ${sweepY - 8}%, rgba(255,176,0,0.035) ${sweepY}%, transparent ${sweepY + 8}%)`,
            mixBlendMode: 'screen',
          }}
        />
      ) : null}
    </AbsoluteFill>
  );
};

/** The base warm-black backdrop with a hair of top warmth, like .bezel. */
export const Backdrop: React.FC<{ children?: React.ReactNode }> = ({
  children,
}) => (
  <AbsoluteFill
    style={{
      background: `radial-gradient(120% 90% at 50% -10%, rgba(255,176,0,0.05), transparent 60%), ${COLORS.bg}`,
    }}
  >
    {children}
  </AbsoluteFill>
);
