import type { FC } from 'react';
import { AbsoluteFill, interpolate, OffthreadVideo, staticFile, useCurrentFrame } from 'remotion';
import { CrtOverlay } from '../components/CrtOverlay';
import { Caption, Kicker } from '../components/Bits';
import { COLORS, SP } from '../theme/tokens';

/**
 * SCENE 5 — DASHBOARD SHOWPIECE (~16s)
 * Full-bleed clip of the live ALADEEN dashboard with a thin caption bar over
 * the key beats. demo/remotion/public/dashboard.mp4 is the source of truth.
 */
export const DashboardShowpiece: FC = () => {
  const frame = useCurrentFrame();

  // Intro fade-in from the remedy beat, outro fade toward the CTA.
  const intro = interpolate(frame, [0, 14], [0, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });
  const outro = interpolate(frame, [462, 480], [1, 0], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });

  return (
    <AbsoluteFill style={{ background: COLORS.bg, opacity: intro * outro }}>
      <AbsoluteFill>
        <OffthreadVideo
          src={staticFile('dashboard.mp4')}
          muted
          // Skip the first ~5s (QUICK START dialog dismissal); open on the live BRIDGE.
          trimBefore={150}
          playbackRate={1}
          // contain (not cover) so the clip's own macOS window chrome + rounded
          // corners survive; aspect is near-16:9 so side pillarbox is ~75px and
          // blends into the matching near-black bg.
          style={{ width: '100%', height: '100%', objectFit: 'contain' }}
        />
      </AbsoluteFill>

      {/* Subtle darkening at top + bottom so captions stay legible over UI */}
      <AbsoluteFill
        style={{
          background:
            'linear-gradient(to bottom, rgba(10,7,0,0.55) 0%, transparent 18%, transparent 78%, rgba(10,7,0,0.78) 100%)',
          pointerEvents: 'none',
        }}
      />

      {/* Top kicker */}
      <div style={{ position: 'absolute', top: SP[7], left: SP[7] }}>
        <Kicker color={COLORS.accent}>LIVE · ALADEEN DASHBOARD</Kicker>
      </div>

      {/* Caption bar over the key beats (lower third). Two beats, timed. */}
      <div style={{ position: 'absolute', bottom: SP[7], left: SP[7], right: SP[7] }}>
        {frame < 240 ? (
          <Caption appearAt={24} align="left" accent>
            one glance: is anything on fire?
          </Caption>
        ) : (
          <Caption appearAt={246} align="left" accent>
            click a pattern → the fix.
          </Caption>
        )}
      </div>

      <CrtOverlay roll={false} scanAlpha={0.16} vignetteAlpha={0.45} />
    </AbsoluteFill>
  );
};

