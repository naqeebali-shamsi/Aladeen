import React from 'react';
import {
  AbsoluteFill,
  interpolate,
  Sequence,
  spring,
  useCurrentFrame,
  useVideoConfig,
} from 'remotion';
import { Backdrop, CrtOverlay } from '../components/CrtOverlay';
import { TerminalWindow, PromptLine } from '../components/Terminal';
import { useTypewriter, Caret } from '../components/Typewriter';
import { Caption, TierBadge, Hi, Kicker } from '../components/Bits';
import { COLORS, SP } from '../theme/tokens';
import { fontFamilyMono } from '../theme/fonts';

/**
 * SCENE 4 — REMEDY BEAT (~10s) — the climax. Show the contrast:
 *   A (0–138):  aladeen remedy f62bd339 → NONE. "It won't fake a fix."
 *   B (138–300): aladeen remedy 0bf55f47 → KNOWN FIX + citation. "...the file and line."
 * Text verbatim from demo/data/remedy-honest.txt and demo/data/remedy.txt.
 */
const B_START = 138;

export const RemedyBeat: React.FC = () => {
  return (
    <AbsoluteFill>
      <Backdrop />
      <Sequence durationInFrames={B_START} name="remedy-none">
        <NoneBeat />
      </Sequence>
      <Sequence from={B_START} name="remedy-known">
        <KnownFixBeat />
      </Sequence>
      <CrtOverlay />
    </AbsoluteFill>
  );
};

// ── Beat A: NONE — it won't fake a fix ───────────────────────────────────
const NoneBeat: React.FC = () => {
  const { fps } = useVideoConfig();
  const frame = useCurrentFrame();
  const cmd = 'aladeen remedy f62bd339';
  const { shown, done } = useTypewriter(cmd, { startFrame: 6, cps: 24, fps });
  const reveal = 40;

  const badgeP = spring({
    frame: frame - reveal,
    fps,
    config: { damping: 200 },
    durationInFrames: 16,
  });
  const exit = interpolate(frame, [B_START - 16, B_START], [1, 0], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });

  return (
    <AbsoluteFill
      style={{ opacity: exit, alignItems: 'center', justifyContent: 'center' }}
    >
      <div style={{ width: 1340, display: 'flex', flexDirection: 'column', gap: SP[5] }}>
        <Kicker color={COLORS.dim}>ASK FOR THE FIX</Kicker>
        <TerminalWindow title="aladeen — remedy f62bd339" width={1340}>
          <div style={{ lineHeight: 1.55 }}>
            <PromptLine>
              {shown}
              {!done ? <Caret color={COLORS.accent} /> : null}
            </PromptLine>
            <div style={{ height: SP[4] }} />
            <div style={{ opacity: interpolate(badgeP, [0, 1], [0, 1]) }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: SP[3] }}>
                <span style={{ color: COLORS.dim }}>Tier:</span>
                <TierBadge tier="NONE" scale={1.1} />
              </div>
              <div style={{ height: SP[4] }} />
              <div style={{ fontFamily: fontFamilyMono, color: COLORS.primary, fontSize: 30 }}>
                No comparable resolved session in your history yet.
              </div>
              <div style={{ height: SP[2] }} />
              <div style={{ fontFamily: fontFamilyMono, color: COLORS.dim, fontSize: 22 }}>
                Read-only drill-down only.{'  '}(n_failed=0, n_resolved=0)
              </div>
            </div>
          </div>
        </TerminalWindow>
        <Caption appearAt={reveal + 24} accent>
          It won't fake a fix.
        </Caption>
      </div>
    </AbsoluteFill>
  );
};

// ── Beat B: KNOWN FIX — the file and line ────────────────────────────────
const KnownFixBeat: React.FC = () => {
  const { fps } = useVideoConfig();
  const frame = useCurrentFrame();
  const cmd = 'aladeen remedy 0bf55f47';
  const { shown, done } = useTypewriter(cmd, { startFrame: 6, cps: 24, fps });
  const reveal = 40;

  const badgeP = spring({
    frame: frame - reveal,
    fps,
    config: { damping: 200, mass: 0.7 },
    durationInFrames: 18,
  });
  const citeP = spring({
    frame: frame - (reveal + 26),
    fps,
    config: { damping: 200 },
    durationInFrames: 18,
  });
  const guardP = spring({
    frame: frame - (reveal + 52),
    fps,
    config: { damping: 200 },
    durationInFrames: 18,
  });

  return (
    <AbsoluteFill style={{ alignItems: 'center', justifyContent: 'center' }}>
      <div style={{ width: 1340, display: 'flex', flexDirection: 'column', gap: SP[5] }}>
        <Kicker color={COLORS.dim}>ASK FOR THE FIX</Kicker>
        <TerminalWindow title="aladeen — remedy 0bf55f47" width={1340}>
          <div style={{ lineHeight: 1.55 }}>
            <PromptLine>
              {shown}
              {!done ? <Caret color={COLORS.accent} /> : null}
            </PromptLine>
            <div style={{ height: SP[4] }} />

            <div style={{ opacity: interpolate(badgeP, [0, 1], [0, 1]), transform: `translateY(${interpolate(badgeP, [0, 1], [8, 0])}px)` }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: SP[3] }}>
                <span style={{ color: COLORS.dim }}>Tier:</span>
                <TierBadge tier="KNOWN FIX" scale={1.15} />
              </div>
              <div style={{ height: SP[3] }} />
              <div style={{ fontFamily: fontFamilyMono, color: COLORS.primary, fontSize: 27 }}>
                Matches a known bug in your own engine —{' '}
                <Hi color={COLORS.ok}>a git worktree without its deps.</Hi>
              </div>
            </div>

            {/* citation */}
            <div
              style={{
                opacity: interpolate(citeP, [0, 1], [0, 1]),
                transform: `translateX(${interpolate(citeP, [0, 1], [-12, 0])}px)`,
                marginTop: SP[4],
                marginLeft: SP[4],
              }}
            >
              <span style={{ color: COLORS.accent, fontFamily: fontFamilyMono, fontSize: 25 }}>
                src/blueprints/implement-feature.ts:88-99
              </span>
              <div style={{ color: COLORS.dim, fontFamily: fontFamilyMono, fontSize: 21, marginTop: 4 }}>
                the 'bootstrap-deps' node installs in the worktree before any gate
              </div>
            </div>

            {/* guardrail */}
            <div
              style={{
                opacity: interpolate(guardP, [0, 1], [0, 1]),
                marginTop: SP[4],
                fontFamily: fontFamilyMono,
                fontSize: 21,
                color: COLORS.dim,
              }}
            >
              Read-only by default —{' '}
              <span style={{ color: COLORS.primary }}>or --apply to run it in an isolated worktree.</span>
            </div>
          </div>
        </TerminalWindow>
        <Caption appearAt={reveal + 70} accent>
          It knows this one. Now, on your command, it fixes it.
        </Caption>
      </div>
    </AbsoluteFill>
  );
};
