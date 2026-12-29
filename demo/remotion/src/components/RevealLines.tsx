import React from 'react';
import { interpolate, useCurrentFrame } from 'remotion';

/**
 * Reveal an array of output rows one-by-one, each fading + nudging in.
 * `startFrame` = when the first row appears; `stagger` = frames between rows.
 * Rows past the reveal point are hidden. Lets a styled terminal feel like it's
 * streaming output rather than dumping a wall of text.
 */
export const RevealLines: React.FC<{
  rows: React.ReactNode[];
  startFrame: number;
  stagger?: number;
  rowGap?: number;
}> = ({ rows, startFrame, stagger = 5, rowGap = 0 }) => {
  const frame = useCurrentFrame();
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: rowGap }}>
      {rows.map((row, i) => {
        const at = startFrame + i * stagger;
        const local = frame - at;
        const opacity = interpolate(local, [0, 6], [0, 1], {
          extrapolateLeft: 'clamp',
          extrapolateRight: 'clamp',
        });
        const x = interpolate(local, [0, 6], [-10, 0], {
          extrapolateLeft: 'clamp',
          extrapolateRight: 'clamp',
        });
        return (
          <div key={i} style={{ opacity, transform: `translateX(${x}px)` }}>
            {row}
          </div>
        );
      })}
    </div>
  );
};
