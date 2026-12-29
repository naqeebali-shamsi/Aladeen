import React from 'react';
import {
  AbsoluteFill,
  interpolate,
  OffthreadVideo,
  spring,
  staticFile,
  useCurrentFrame,
  useVideoConfig,
} from 'remotion';
import { CrtOverlay } from './components/CrtOverlay';
import { COLORS, GLOW, SP } from './theme/tokens';
import { fontFamilyDisplay, fontFamilyMono } from './theme/fonts';

/**
 * AladeenDemoVertical — 1080×1920 TikTok/Reels/Shorts cut.
 *
 * Native vertical layout (top → bottom):
 *   [VIDEO     ~608px]  — 16:9 faah render, full-width 1080px, pinned near top
 *   [CAPTIONS  ~1060px] — BIG sequenced meme text fills the space under the clip
 *   [STRIP     ~130px]  — persistent "npm i -g aladeen" + wordmark, pinned bottom
 *
 * The video carries the FAAH audio. Captions are timed to the clip's beats.
 */

// ── Canonical beat frames (mirrored from timing.ts + AudioBed.tsx) ──────────
const F = {
  hook: 180,        // 6.0s — stats appear
  faah: 258,        // 8.6s — 21× FAAH punch / drop
  terminal: 390,    // 13.0s — terminal section
  bigNum: 476,      // 15.9s — 1710× edit-loop reveal
  remedy: 870,      // 29.0s — remedy beat
  dashboard: 1170,  // 39.0s — dashboard
  cta: 1650,        // 55.0s — CTA / close
  end: 1920,
} as const;

// ── Dimensions / layout ──────────────────────────────────────────────────────
const W = 1080;
const H = 1920;
const VID_W = W;
const VID_H = Math.round(W * (9 / 16)); // 608

const STRIP_H = 130;
const VID_TOP = 64;                       // clip pinned near the top
const CAP_TOP = VID_TOP + VID_H + 44;     // caption band starts below the clip
const CAP_H = H - CAP_TOP - STRIP_H - 28;  // fills down to just above the strip (~1056px)

// ── Big number punch (21×, 1710×) ────────────────────────────────────────────
const BigPunch: React.FC<{
  value: string;
  sub: string;
  fromFrame: number;
  toFrame: number;
  color?: string;
}> = ({ value, sub, fromFrame, toFrame, color = COLORS.danger }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const p = spring({ frame: frame - fromFrame, fps, config: { damping: 160, mass: 0.5 }, durationInFrames: 14 });
  const outP = spring({ frame: frame - (toFrame - 16), fps, config: { damping: 200, mass: 0.5 }, durationInFrames: 14 });
  const opacity = interpolate(p, [0, 1], [0, 1]) * interpolate(outP, [0, 1], [1, 0]);
  const scale = interpolate(p, [0, 0.6, 1], [0.6, 1.12, 1]);
  if (frame < fromFrame - 5 || frame > toFrame + 10) return null;
  return (
    <div style={{ opacity, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 10, textAlign: 'center' }}>
      <div
        style={{
          transform: `scale(${scale})`,
          fontFamily: fontFamilyDisplay,
          fontWeight: 900,
          fontSize: 160,
          color,
          lineHeight: 1,
          whiteSpace: 'nowrap',
          textShadow: `0 0 40px ${color}66`,
          letterSpacing: '0.03em',
        }}
      >
        {value}
      </div>
      <div style={{ fontFamily: fontFamilyMono, fontSize: 40, color: COLORS.primary, letterSpacing: '0.02em', opacity: 0.92, whiteSpace: 'nowrap' }}>
        {sub}
      </div>
    </div>
  );
};

// ── Text caption card ────────────────────────────────────────────────────────
const Card: React.FC<{
  children: React.ReactNode;
  fromFrame: number;
  toFrame: number;
  size?: number;
  color?: string;
  mono?: boolean;
}> = ({ children, fromFrame, toFrame, size = 70, color, mono = false }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const inP = spring({ frame: frame - fromFrame, fps, config: { damping: 200, mass: 0.65 }, durationInFrames: 16 });
  const outP = spring({ frame: frame - (toFrame - 14), fps, config: { damping: 200, mass: 0.5 }, durationInFrames: 14 });
  const opacity = interpolate(inP, [0, 1], [0, 1]) * interpolate(outP, [0, 1], [1, 0]);
  const y = interpolate(inP, [0, 1], [26, 0]) + interpolate(outP, [0, 1], [0, -14]);
  if (frame < fromFrame - 5 || frame > toFrame + 10) return null;
  return (
    <div
      style={{
        opacity,
        transform: `translateY(${y}px)`,
        textAlign: 'center',
        padding: `0 ${SP[6]}px`,
        fontFamily: mono ? fontFamilyMono : fontFamilyDisplay,
        fontWeight: mono ? 500 : 800,
        fontSize: size,
        color: color ?? COLORS.primary,
        letterSpacing: mono ? '0.01em' : '0.04em',
        lineHeight: 1.18,
        textShadow: `0 0 24px ${(color ?? COLORS.primary)}44`,
      }}
    >
      {children}
    </div>
  );
};

// ── Caption band (fills the space under the clip) ────────────────────────────
const CaptionBand: React.FC = () => (
  <div
    style={{
      position: 'absolute',
      top: CAP_TOP,
      left: 0,
      width: W,
      height: CAP_H,
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      overflow: 'hidden',
    }}
  >
    <Card fromFrame={0} toFrame={F.faah - 6} size={64} mono>
      your AI agents keep failing
      <br />
      <span style={{ color: COLORS.dim, fontSize: 48 }}>in the same place, every run</span>
    </Card>

    <BigPunch value="21×" sub="same error · 3 projects" fromFrame={F.faah} toFrame={F.terminal - 4} color={COLORS.danger} />

    <Card fromFrame={F.terminal} toFrame={F.bigNum - 4} size={50} mono>
      one agent edited ONE file…
    </Card>

    <BigPunch value="1710×" sub="edits · in 2 minutes 💀" fromFrame={F.bigNum} toFrame={F.remedy - 4} color={COLORS.warn} />

    <Card fromFrame={F.remedy} toFrame={F.dashboard - 4} size={84} color={COLORS.accent}>
      KNOWN FIX
      <br />
      <span style={{ fontSize: 48, fontFamily: fontFamilyMono, fontWeight: 400, color: COLORS.primary }}>
        for the worst repeater
      </span>
    </Card>

    <Card fromFrame={F.dashboard} toFrame={F.cta - 4} size={70}>
      is anything on fire?
      <br />
      <span style={{ color: COLORS.running, fontSize: 48, fontFamily: fontFamilyMono, fontWeight: 400 }}>
        now you'll know.
      </span>
    </Card>

    <Card fromFrame={F.cta} toFrame={F.end} size={60} color={COLORS.accent} mono>
      npm i -g aladeen
      <br />
      <span style={{ color: COLORS.dim, fontSize: 40, fontFamily: fontFamilyDisplay, letterSpacing: '0.1em', fontWeight: 400 }}>
        free · local · read-only
      </span>
    </Card>
  </div>
);

// ── Bottom CTA strip ─────────────────────────────────────────────────────────
const BottomStrip: React.FC = () => {
  const frame = useCurrentFrame();
  const caretOn = frame % 18 < 10;
  return (
    <div
      style={{
        position: 'absolute',
        bottom: 0,
        left: 0,
        width: W,
        height: STRIP_H,
        background: COLORS.recess,
        borderTop: `1px solid rgba(255,176,0,0.22)`,
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 6,
        boxShadow: '0 -4px 32px rgba(255,176,0,0.08)',
      }}
    >
      <div style={{ fontFamily: fontFamilyMono, fontSize: 38, color: COLORS.primary, letterSpacing: '0.01em' }}>
        <span style={{ color: COLORS.accent }}>$ </span>
        npm i -g aladeen
        <span
          style={{
            display: 'inline-block',
            width: '0.45em',
            height: '1em',
            background: caretOn ? COLORS.accent : 'transparent',
            verticalAlign: '-0.12em',
            marginLeft: 3,
          }}
        />
      </div>
      <div
        style={{
          fontFamily: fontFamilyDisplay,
          fontWeight: 900,
          fontSize: 22,
          letterSpacing: '0.3em',
          color: COLORS.dim,
          textShadow: GLOW.sm,
          textTransform: 'uppercase',
        }}
      >
        ALADEEN
      </div>
    </div>
  );
};

// ── Main composition ─────────────────────────────────────────────────────────
export const AladeenDemoVertical: React.FC = () => {
  return (
    <AbsoluteFill style={{ backgroundColor: COLORS.bg, width: W, height: H, overflow: 'hidden' }}>
      {/* warm radial glow behind the clip + caption band */}
      <div
        style={{
          position: 'absolute',
          inset: 0,
          background: `radial-gradient(ellipse 110% 55% at 50% 42%, rgba(255,176,0,0.05) 0%, transparent 65%), ${COLORS.bg}`,
        }}
      />

      {/* The 16:9 baked render — full-width, near the top, carries FAAH audio */}
      <div style={{ position: 'absolute', top: VID_TOP, left: 0, width: VID_W, height: VID_H }}>
        <OffthreadVideo src={staticFile('aladeen-demo-faah.mp4')} style={{ width: VID_W, height: VID_H, display: 'block' }} />
      </div>

      {/* thin amber rules framing the clip */}
      <div style={{ position: 'absolute', top: VID_TOP - 2, left: 0, width: W, height: 2, background: 'linear-gradient(90deg, transparent, rgba(255,176,0,0.5) 30%, rgba(255,176,0,0.5) 70%, transparent)' }} />
      <div style={{ position: 'absolute', top: VID_TOP + VID_H, left: 0, width: W, height: 2, background: 'linear-gradient(90deg, transparent, rgba(255,176,0,0.5) 30%, rgba(255,176,0,0.5) 70%, transparent)' }} />

      {/* BIG meme captions fill the band under the clip */}
      <CaptionBand />

      <CrtOverlay scanAlpha={0.2} vignetteAlpha={0.45} roll />

      <BottomStrip />
    </AbsoluteFill>
  );
};
