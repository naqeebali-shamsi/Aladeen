import React from 'react';
import {
  AbsoluteFill,
  interpolate,
  spring,
  useCurrentFrame,
  useVideoConfig,
  random,
} from 'remotion';
import { Backdrop, CrtOverlay } from '../components/CrtOverlay';
import { Wordmark, Kicker, DrawRule } from '../components/Bits';
import { COLORS, SP } from '../theme/tokens';
import { fontFamilyMono } from '../theme/fonts';

/**
 * SCENE 1 — COLD OPEN (~6s)
 * ALADEEN wordmark powers on with a brief phosphor flicker, then the product's
 * own tagline + the CLI subline. Amber on near-black, CRT scanline + vignette.
 */
export const ColdOpen: React.FC = () => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  // Wordmark: a short "power-on" flicker (frames 6-22), then steady glow.
  const powerOn = spring({
    frame: frame - 6,
    fps,
    config: { damping: 200, mass: 0.8 },
    durationInFrames: 26,
  });
  // CRT power-on flicker: a couple of random dips in the first ~16 frames.
  const flicker =
    frame < 24
      ? 0.45 + 0.55 * random(`flk-${Math.floor(frame / 2)}`)
      : 1;
  const markOpacity = interpolate(powerOn, [0, 1], [0, 1]) * flicker;
  const markScale = interpolate(powerOn, [0, 1], [0.94, 1]);
  // A thin horizontal "scan" wipe that sweeps over the wordmark as it powers on.
  const wipe = interpolate(frame, [6, 30], [0, 100], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });

  // Tagline + subline appear after the mark settles.
  const taglineP = spring({
    frame: frame - 44,
    fps,
    config: { damping: 200 },
    durationInFrames: 20,
  });
  const sublineP = spring({
    frame: frame - 64,
    fps,
    config: { damping: 200 },
    durationInFrames: 20,
  });

  // Gentle exit fade in the last 14 frames.
  const exit = interpolate(frame, [166, 180], [1, 0], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });

  return (
    <AbsoluteFill style={{ opacity: exit }}>
      <Backdrop />
      <AbsoluteFill
        style={{
          alignItems: 'center',
          justifyContent: 'center',
          flexDirection: 'column',
          gap: SP[5],
        }}
      >
        <div style={{ opacity: interpolate(powerOn, [0, 1], [0, 1]) }}>
          <Kicker color={COLORS.dim}>OBSERVABILITY FOR CODING AGENTS</Kicker>
        </div>

        <div
          style={{
            position: 'relative',
            opacity: markOpacity,
            transform: `scale(${markScale})`,
          }}
        >
          <Wordmark size={172} />
          {/* power-on scan wipe */}
          {frame >= 6 && frame <= 32 ? (
            <AbsoluteFill
              style={{
                background: `linear-gradient(to bottom, transparent ${wipe - 6}%, rgba(255,200,56,0.5) ${wipe}%, transparent ${wipe + 6}%)`,
                mixBlendMode: 'screen',
              }}
            />
          ) : null}
        </div>

        <DrawRule appearAt={40} width={560} color={COLORS.dim} />

        {/* Tagline — product's own words */}
        <div
          style={{
            opacity: interpolate(taglineP, [0, 1], [0, 1]),
            transform: `translateY(${interpolate(taglineP, [0, 1], [12, 0])}px)`,
            fontFamily: fontFamilyMono,
            fontSize: 34,
            color: COLORS.primary,
            textAlign: 'center',
            maxWidth: 1180,
            lineHeight: 1.4,
            letterSpacing: '0.01em',
          }}
        >
          See exactly where your agents get stuck.
        </div>

        {/* Subline */}
        <div
          style={{
            opacity: interpolate(sublineP, [0, 1], [0, 1]),
            transform: `translateY(${interpolate(sublineP, [0, 1], [10, 0])}px)`,
            fontFamily: fontFamilyMono,
            fontSize: 21,
            color: COLORS.dim,
            letterSpacing: '0.06em',
          }}
        >
          {'read-only · '}
          <span style={{ color: COLORS.primary }}>Claude Code</span>
          {'  ·  '}
          <span style={{ color: COLORS.primary }}>Codex</span>
          {'  ·  '}
          <span style={{ color: COLORS.primary }}>Gemini</span>
          {'  ·  '}
          <span style={{ color: COLORS.primary }}>OpenCode</span>
        </div>
      </AbsoluteFill>
      <CrtOverlay />
    </AbsoluteFill>
  );
};
