import React from 'react';
import {
  AbsoluteFill,
  interpolate,
  spring,
  useCurrentFrame,
  useVideoConfig,
} from 'remotion';
import { Backdrop, CrtOverlay } from '../components/CrtOverlay';
import { CountUp } from '../components/CountUp';
import { Kicker } from '../components/Bits';
import { COLORS, SP } from '../theme/tokens';
import { fontFamilyDisplay, fontFamilyMono } from '../theme/fonts';

/**
 * SCENE 2 — HOOK (~7s)
 * Three stats count up: 199 sessions · 4 agent CLIs · 37 recurring failure
 * patterns. Then a punch-in: "The worst repeats 21× — the same error, across
 * 3 projects." (Projects are NOT named.) All numbers verbatim from report.txt.
 */
export const Hook: React.FC = () => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  // The three stats fade in as a row, count-ups staggered.
  const rowP = spring({
    frame: frame - 6,
    fps,
    config: { damping: 200 },
    durationInFrames: 16,
  });

  // The stat row lifts up + dims slightly when the punch-in arrives.
  // Punch lands sooner now (shorter build into the first FAAH).
  const PUNCH = 78;
  const punchP = spring({
    frame: frame - PUNCH,
    fps,
    config: { damping: 200, mass: 0.7 },
    durationInFrames: 18,
  });
  const rowShiftY = interpolate(punchP, [0, 1], [0, -70]);
  const rowDim = interpolate(punchP, [0, 1], [1, 0.4]);

  // "21×" gets a hard scale punch.
  const punchScale = interpolate(punchP, [0, 0.6, 1], [0.7, 1.08, 1]);

  const exit = interpolate(frame, [196, 210], [1, 0], {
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
        }}
      >
        {/* Stat row */}
        <div
          style={{
            transform: `translateY(${rowShiftY}px)`,
            opacity: rowDim,
            display: 'flex',
            alignItems: 'flex-end',
            gap: SP[8] + 24,
          }}
        >
          <Stat
            value={199}
            label="SESSIONS READ"
            startFrame={10}
            color={COLORS.primary}
            visibleP={rowP}
          />
          <Divider p={rowP} />
          <Stat
            value={4}
            label="AGENT CLIs"
            startFrame={20}
            color={COLORS.running}
            visibleP={rowP}
          />
          <Divider p={rowP} />
          <Stat
            value={37}
            label="FAILURE PATTERNS"
            startFrame={30}
            color={COLORS.accent}
            visibleP={rowP}
          />
        </div>

        {/* Punch-in line */}
        <div
          style={{
            position: 'absolute',
            top: '58%',
            opacity: interpolate(punchP, [0, 1], [0, 1]),
            textAlign: 'center',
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
              color: COLORS.primary,
              letterSpacing: '0.01em',
            }}
          >
            one pattern repeats
          </div>
          <div
            style={{
              transform: `scale(${punchScale})`,
              fontFamily: fontFamilyDisplay,
              fontWeight: 900,
              fontSize: 150,
              color: COLORS.danger,
              lineHeight: 1,
              textShadow: '0 0 14px rgba(204,0,0,0.4)',
            }}
          >
            21×
          </div>
          <div
            style={{
              fontFamily: fontFamilyMono,
              fontSize: 30,
              color: COLORS.primary,
              letterSpacing: '0.01em',
              maxWidth: 1100,
            }}
          >
            the same error, across{' '}
            <span style={{ color: COLORS.accent }}>3 projects</span>.
          </div>
        </div>
      </AbsoluteFill>
      <CrtOverlay />
    </AbsoluteFill>
  );
};

const Stat: React.FC<{
  value: number;
  label: string;
  startFrame: number;
  color: string;
  visibleP: number;
}> = ({ value, label, startFrame, color, visibleP }) => (
  <div
    style={{
      display: 'flex',
      flexDirection: 'column',
      alignItems: 'center',
      gap: SP[3],
      opacity: visibleP,
      textShadow: `0 0 28px ${color}55`,
    }}
  >
    <CountUp value={value} startFrame={startFrame} size={140} color={color} />
    <Kicker color={COLORS.dim}>{label}</Kicker>
  </div>
);

const Divider: React.FC<{ p: number }> = ({ p }) => (
  <div
    style={{
      width: 1,
      height: 120 * p,
      background: 'rgba(255,176,0,0.25)',
      marginBottom: 30,
    }}
  />
);
