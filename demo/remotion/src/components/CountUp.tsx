import React from 'react';
import { interpolate, spring, useCurrentFrame, useVideoConfig } from 'remotion';
import { fontFamilyDisplay } from '../theme/fonts';
import { COLORS } from '../theme/tokens';

/**
 * An odometer-style count-up. Eases from 0 → value over `durationInFrames`
 * starting at `startFrame`. Number widgets never glow-bloom (theme.css rule),
 * so no text-shadow here.
 */
export const CountUp: React.FC<{
  value: number;
  startFrame?: number;
  durationInFrames?: number;
  size?: number;
  color?: string;
  suffix?: string;
}> = ({
  value,
  startFrame = 0,
  durationInFrames = 28,
  size = 120,
  color = COLORS.primary,
  suffix = '',
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const p = spring({
    frame: frame - startFrame,
    fps,
    config: { damping: 200, mass: 0.9 },
    durationInFrames,
  });
  const current = Math.round(interpolate(p, [0, 1], [0, value]));
  return (
    <span
      style={{
        fontFamily: fontFamilyDisplay,
        fontWeight: 700,
        fontSize: size,
        color,
        lineHeight: 1,
        fontVariantNumeric: 'tabular-nums',
        textShadow: 'none',
      }}
    >
      {current.toLocaleString('en-US')}
      {suffix}
    </span>
  );
};
