import React from 'react';
import {
  AbsoluteFill,
  interpolate,
  spring,
  useCurrentFrame,
  useVideoConfig,
} from 'remotion';
import { Backdrop, CrtOverlay } from '../components/CrtOverlay';
import { Wordmark, DrawRule } from '../components/Bits';
import { COLORS, SP } from '../theme/tokens';
import { fontFamilyDisplay, fontFamilyMono } from '../theme/fonts';

/**
 * SCENE 6 — CLOSE / CTA (~9s)
 * Trust line → install command → npm package + Product Hunt → ALADEEN sign-off.
 * Source stays private; the CTA points at the public npm package page.
 */
const REPO_URL = 'npmjs.com/package/aladeen';

export const Close: React.FC = () => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  const trustP = spring({ frame: frame - 4, fps, config: { damping: 200 }, durationInFrames: 18 });
  const installP = spring({ frame: frame - 40, fps, config: { damping: 200, mass: 0.7 }, durationInFrames: 18 });
  const linksP = spring({ frame: frame - 80, fps, config: { damping: 200 }, durationInFrames: 18 });
  const signP = spring({ frame: frame - 120, fps, config: { damping: 200, mass: 0.9 }, durationInFrames: 22 });

  // caret blink on the install line
  const caretOn = frame % 16 < 9;

  const fadeIn = (p: number) => interpolate(p, [0, 1], [0, 1]);
  const lift = (p: number, d = 12) => interpolate(p, [0, 1], [d, 0]);

  return (
    <AbsoluteFill>
      <Backdrop />
      <AbsoluteFill
        style={{
          alignItems: 'center',
          justifyContent: 'center',
          flexDirection: 'column',
          gap: SP[6],
        }}
      >
        {/* Trust line — the product's spine */}
        <div
          style={{
            opacity: fadeIn(trustP),
            transform: `translateY(${lift(trustP)}px)`,
            display: 'flex',
            gap: SP[5],
            alignItems: 'center',
            fontFamily: fontFamilyMono,
            fontSize: 30,
            color: COLORS.primary,
            letterSpacing: '0.02em',
          }}
        >
          <Pill>100% local</Pill>
          <Dotsep />
          <Pill>Read-only by default</Pill>
          <Dotsep />
          <span style={{ color: COLORS.accent }}>Nothing runs without you.</span>
        </div>

        {/* Install command — the hero CTA */}
        <div
          style={{
            opacity: fadeIn(installP),
            transform: `scale(${interpolate(installP, [0, 1], [0.94, 1])})`,
            background: COLORS.recess,
            border: `1px solid rgba(255,176,0,0.3)`,
            padding: `${SP[4]}px ${SP[7]}px`,
            boxShadow: '0 0 0 1px rgba(255,176,0,0.06), 0 20px 60px rgba(0,0,0,0.6)',
          }}
        >
          <span
            style={{
              fontFamily: fontFamilyMono,
              fontSize: 56,
              color: COLORS.primary,
              letterSpacing: '0.01em',
            }}
          >
            <span style={{ color: COLORS.accent }}>$ </span>
            npm i -g aladeen
            <span
              style={{
                display: 'inline-block',
                width: '0.5em',
                height: '1em',
                background: caretOn ? COLORS.accent : 'transparent',
                verticalAlign: '-0.12em',
                marginLeft: 4,
              }}
            />
          </span>
        </div>

        <DrawRule appearAt={70} width={620} color={COLORS.dim} />

        {/* Repo URL + Product Hunt */}
        <div
          style={{
            opacity: fadeIn(linksP),
            transform: `translateY(${lift(linksP)}px)`,
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            gap: SP[3],
          }}
        >
          <div style={{ fontFamily: fontFamilyMono, fontSize: 26, color: COLORS.primary }}>
            {REPO_URL}
          </div>
          <div
            style={{
              fontFamily: fontFamilyDisplay,
              fontSize: 20,
              letterSpacing: '0.18em',
              textTransform: 'uppercase',
              color: COLORS.accent,
            }}
          >
            ▲ Find us on Product Hunt
          </div>
        </div>

        {/* Sign-off: epochal closer + wordmark */}
        <div
          style={{
            opacity: fadeIn(signP),
            transform: `scale(${interpolate(signP, [0, 1], [0.96, 1])})`,
            marginTop: SP[4],
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            gap: SP[4],
          }}
        >
          <div
            style={{
              fontFamily: fontFamilyMono,
              fontSize: 30,
              color: COLORS.accent,
              letterSpacing: '0.04em',
            }}
          >
            Blind runs are over.
          </div>
          <Wordmark size={84} />
        </div>
      </AbsoluteFill>
      <CrtOverlay />
    </AbsoluteFill>
  );
};

const Pill: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <span
    style={{
      border: `1px solid rgba(255,176,0,0.35)`,
      padding: `4px 16px`,
      color: COLORS.primary,
      letterSpacing: '0.04em',
    }}
  >
    {children}
  </span>
);

const Dotsep: React.FC = () => (
  <span style={{ color: COLORS.dim }}>·</span>
);
