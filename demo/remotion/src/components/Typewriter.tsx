import React from 'react';
import { useCurrentFrame } from 'remotion';

/**
 * Reveal text character-by-character based on the local frame.
 * `startFrame` delays the start; `cps` is characters-per-second (at the comp
 * fps). Returns the visible substring + whether it has finished.
 */
export function useTypewriter(
  text: string,
  opts: { startFrame?: number; cps?: number; fps: number },
): { shown: string; done: boolean; started: boolean } {
  const frame = useCurrentFrame();
  const startFrame = opts.startFrame ?? 0;
  const cps = opts.cps ?? 42;
  const elapsed = frame - startFrame;
  if (elapsed < 0) return { shown: '', done: false, started: false };
  const charsPerFrame = cps / opts.fps;
  const count = Math.min(text.length, Math.floor(elapsed * charsPerFrame));
  return {
    shown: text.slice(0, count),
    done: count >= text.length,
    started: true,
  };
}

/** A blinking block caret (matches the dashboard's amber caret). */
export const Caret: React.FC<{ color: string; on?: boolean }> = ({
  color,
  on = true,
}) => {
  const frame = useCurrentFrame();
  const visible = on && frame % 16 < 9; // ~530ms blink at 30fps
  return (
    <span
      style={{
        display: 'inline-block',
        width: '0.58em',
        height: '1.05em',
        background: visible ? color : 'transparent',
        verticalAlign: '-0.15em',
        marginLeft: '1px',
      }}
    />
  );
};
