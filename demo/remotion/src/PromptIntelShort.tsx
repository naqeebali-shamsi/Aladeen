import React from 'react';
import {
  AbsoluteFill,
  interpolate,
  Sequence,
  spring,
  useCurrentFrame,
  useVideoConfig,
} from 'remotion';
import { Backdrop, CrtOverlay } from './components/CrtOverlay';
import { TerminalWindow, PromptLine } from './components/Terminal';
import { useTypewriter, Caret } from './components/Typewriter';
import { RevealLines } from './components/RevealLines';
import { Caption, Hi, Good, Kicker, Wordmark, DrawRule } from './components/Bits';
import { COLORS, SP, GLOW } from './theme/tokens';
import { fontFamilyMono, fontFamilyDisplay } from './theme/fonts';

/**
 * STANDALONE 0.5.0 SHORT — "PROMPT INTELLIGENCE" (~16s @ 30fps = 480 frames)
 * Same CRT/amber universe as the flagship. Four sequenced beats:
 *   title (0–75) → aladeen learn (75–225) → aladeen lessons (225–390) → CTA (390–480)
 * All numbers/statements are VERBATIM from the real store (199 sessions, 150
 * candidates, 33 lessons, 2 user-prompt lessons; statements condensed for screen
 * but truthful to `aladeen lessons`).
 */

const T_TITLE = 75;
const T_LEARN = 150;
const T_LESSONS = 165;
const T_CLOSE = 90;
export const PROMPT_INTEL_FRAMES = T_TITLE + T_LEARN + T_LESSONS + T_CLOSE; // 480

export const PromptIntelShort: React.FC = () => (
  <AbsoluteFill>
    <Backdrop />
    <Sequence durationInFrames={T_TITLE} name="title">
      <Title />
    </Sequence>
    <Sequence from={T_TITLE} durationInFrames={T_LEARN} name="learn">
      <LearnBeat />
    </Sequence>
    <Sequence from={T_TITLE + T_LEARN} durationInFrames={T_LESSONS} name="lessons">
      <LessonsBeat />
    </Sequence>
    <Sequence from={T_TITLE + T_LEARN + T_LESSONS} name="close">
      <ShortClose />
    </Sequence>
    <CrtOverlay />
  </AbsoluteFill>
);

// ── Title ────────────────────────────────────────────────────────────────
const Title: React.FC = () => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const p = spring({ frame: frame - 4, fps, config: { damping: 200 }, durationInFrames: 20 });
  const exit = interpolate(frame, [T_TITLE - 14, T_TITLE], [1, 0], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });
  return (
    <AbsoluteFill
      style={{
        alignItems: 'center',
        justifyContent: 'center',
        flexDirection: 'column',
        gap: SP[5],
        opacity: interpolate(p, [0, 1], [0, 1]) * exit,
        transform: `translateY(${interpolate(p, [0, 1], [14, 0])}px)`,
      }}
    >
      <Kicker color={COLORS.accent}>v0.5.0 · PROMPT INTELLIGENCE</Kicker>
      <div
        style={{
          fontFamily: fontFamilyDisplay,
          fontWeight: 700,
          fontSize: 80,
          color: COLORS.primary,
          textShadow: GLOW.display,
          letterSpacing: '0.04em',
        }}
      >
        It learns how you steer.
      </div>
      <DrawRule appearAt={10} width={560} />
      <div style={{ fontFamily: fontFamilyMono, fontSize: 28, color: COLORS.dim, letterSpacing: '0.02em' }}>
        reading your prompts now — not just the agent's mistakes
      </div>
    </AbsoluteFill>
  );
};

// ── Beat A: aladeen learn ──────────────────────────────────────────────────
const LearnBeat: React.FC = () => {
  const { fps } = useVideoConfig();
  const frame = useCurrentFrame();
  const { shown, done } = useTypewriter('aladeen learn', { startFrame: 6, cps: 22, fps });
  const outStart = 30;
  const exit = interpolate(frame, [T_LEARN - 16, T_LEARN], [1, 0], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });
  const dim: React.CSSProperties = { color: COLORS.dim };
  const rows: React.ReactNode[] = [
    <Row><span style={dim}>Scanned </span><Hi>199</Hi><span style={dim}> ingested sessions</span></Row>,
    <Row><span style={dim}>Detected </span><Hi>150</Hi><span style={dim}> candidate occurrences</span></Row>,
    <Spacer />,
    <Row>
      <span style={dim}>Lessons: </span><Hi>33</Hi><span style={dim}> total · </span>
      <Good>2 new</Good>{'   '}<span style={{ color: COLORS.accent }}>[user-prompt]</span>
    </Row>,
  ];
  return (
    <AbsoluteFill style={{ alignItems: 'center', justifyContent: 'center', opacity: exit }}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: SP[5], width: 1180 }}>
        <Kicker>NOW IT READS YOUR PROMPTS</Kicker>
        <TerminalWindow title="aladeen — learn" width={1180}>
          <div style={{ lineHeight: 1.5 }}>
            <PromptLine>{shown}{!done ? <Caret color={COLORS.accent} /> : null}</PromptLine>
            <div style={{ height: SP[3] }} />
            <RevealLines rows={rows} startFrame={outStart} stagger={5} />
          </div>
        </TerminalWindow>
        <Caption appearAt={outStart + 52} accent>
          It used to learn from the agent's mistakes. Now it learns from yours.
        </Caption>
      </div>
    </AbsoluteFill>
  );
};

// ── Beat B: aladeen lessons (the payoff) ───────────────────────────────────
const LessonsBeat: React.FC = () => {
  const { fps } = useVideoConfig();
  const frame = useCurrentFrame();
  const { shown, done } = useTypewriter('aladeen lessons', { startFrame: 8, cps: 22, fps });
  const outStart = 34;
  const exit = interpolate(frame, [T_LESSONS - 14, T_LESSONS], [1, 0], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });
  const dim: React.CSSProperties = { color: COLORS.dim };
  const bar: React.CSSProperties = { color: COLORS.primary, letterSpacing: '0.06em' };
  const tag: React.CSSProperties = { color: COLORS.accent };
  const indent: React.CSSProperties = { paddingLeft: SP[5] };
  const rows: React.ReactNode[] = [
    <Row><span style={bar}>█████</span>{'  '}<span style={tag}>[user-prompt]</span>{'  '}<span style={dim}>claude-code · codex · universal</span></Row>,
    <Row style={indent}><span style={{ color: COLORS.primary }}>Course-corrections after the agent acts (</span><Hi>"no…"</Hi><span style={{ color: COLORS.primary }}>, </span><Hi>"revert"</Hi><span style={{ color: COLORS.primary }}>)</span></Row>,
    <Row style={indent}><span style={{ color: COLORS.accent }}>→ confirm the approach with one question first.</span>{'   '}<span style={dim}>17×</span></Row>,
    <Spacer />,
    <Row><span style={bar}>█████</span>{'  '}<span style={tag}>[user-prompt]</span>{'  '}<span style={dim}>claude-code</span></Row>,
    <Row style={indent}><span style={{ color: COLORS.primary }}>Opening ask names no file, code, or acceptance criteria</span></Row>,
    <Row style={indent}><span style={{ color: COLORS.accent }}>→ restate the goal; ask what "done" means first.</span>{'   '}<span style={dim}>2×</span></Row>,
  ];
  return (
    <AbsoluteFill style={{ alignItems: 'center', justifyContent: 'center', opacity: exit }}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: SP[5], width: 1320 }}>
        <Kicker>THE PAYOFF</Kicker>
        <TerminalWindow title="aladeen — lessons" width={1320} fontSize={25}>
          <div style={{ lineHeight: 1.5 }}>
            <PromptLine>{shown}{!done ? <Caret color={COLORS.accent} /> : null}</PromptLine>
            <div style={{ height: SP[3] }} />
            <RevealLines rows={rows} startFrame={outStart} stagger={6} />
          </div>
        </TerminalWindow>
        <Caption appearAt={outStart + 76} accent>
          Patterns in how you steer — written where the next agent reads them.
        </Caption>
      </div>
    </AbsoluteFill>
  );
};

// ── Close / CTA ────────────────────────────────────────────────────────────
const ShortClose: React.FC = () => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const a = spring({ frame: frame - 2, fps, config: { damping: 200 }, durationInFrames: 16 });
  const b = spring({ frame: frame - 18, fps, config: { damping: 200, mass: 0.7 }, durationInFrames: 16 });
  const caretOn = frame % 16 < 9;
  return (
    <AbsoluteFill style={{ alignItems: 'center', justifyContent: 'center', flexDirection: 'column', gap: SP[6] }}>
      <div
        style={{
          opacity: interpolate(a, [0, 1], [0, 1]),
          transform: `translateY(${interpolate(a, [0, 1], [12, 0])}px)`,
          fontFamily: fontFamilyMono,
          fontSize: 34,
          color: COLORS.accent,
          letterSpacing: '0.03em',
        }}
      >
        It learns how you prompt.
      </div>
      <div
        style={{
          opacity: interpolate(b, [0, 1], [0, 1]),
          transform: `scale(${interpolate(b, [0, 1], [0.95, 1])})`,
          background: COLORS.recess,
          border: '1px solid rgba(255,176,0,0.3)',
          padding: `${SP[3]}px ${SP[7]}px`,
          boxShadow: '0 0 0 1px rgba(255,176,0,0.06), 0 20px 60px rgba(0,0,0,0.6)',
        }}
      >
        <span style={{ fontFamily: fontFamilyMono, fontSize: 48, color: COLORS.primary }}>
          <span style={{ color: COLORS.accent }}>$ </span>npm i -g aladeen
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
      <div style={{ opacity: interpolate(b, [0, 1], [0, 1]) }}>
        <Wordmark size={72} />
      </div>
    </AbsoluteFill>
  );
};

// ── layout helpers (mirrors TerminalProof) ─────────────────────────────────
const Row: React.FC<{ children: React.ReactNode; style?: React.CSSProperties }> = ({ children, style }) => (
  <div style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word', fontFamily: fontFamilyMono, ...style }}>
    {children}
  </div>
);

const Spacer: React.FC = () => <div style={{ height: '0.5em' }} />;
