import React from 'react';
import {
  AbsoluteFill,
  interpolate,
  Sequence,
  useCurrentFrame,
  useVideoConfig,
} from 'remotion';
import { Backdrop, CrtOverlay } from '../components/CrtOverlay';
import { TerminalWindow, PromptLine } from '../components/Terminal';
import { useTypewriter, Caret } from '../components/Typewriter';
import { RevealLines } from '../components/RevealLines';
import { Caption, Hi, Bad, Good, Kicker } from '../components/Bits';
import { COLORS, SP } from '../theme/tokens';
import { fontFamilyMono } from '../theme/fonts';

/**
 * SCENE 3 — TERMINAL PROOF (~16s)
 * Two real commands typed into a styled terminal, revealing real output with
 * the key numbers highlighted. Everything verbatim from demo/data/report.txt
 * and demo/data/replay.txt. We show only the lines that LAND.
 *
 * Beat A (0–238):  aladeen report  → outcomes + 37 fingerprints + 1710× hello.ts
 * Beat B (238–480): aladeen replay f62bd339 → 21 sessions · tool_error×61 + err
 */
const BEAT_B_START = 238;

export const TerminalProof: React.FC = () => {
  return (
    <AbsoluteFill>
      <Backdrop />
      <Sequence durationInFrames={BEAT_B_START} name="report">
        <ReportBeat />
      </Sequence>
      <Sequence from={BEAT_B_START} name="replay">
        <ReplayBeat />
      </Sequence>
      <CrtOverlay />
    </AbsoluteFill>
  );
};

// ── Beat A: aladeen report ───────────────────────────────────────────────
const ReportBeat: React.FC = () => {
  const { fps } = useVideoConfig();
  const frame = useCurrentFrame();
  const cmd = 'aladeen report';
  const { shown, done } = useTypewriter(cmd, { startFrame: 6, cps: 22, fps });
  const outStart = 34; // after command typed

  // exit fade as Beat B takes over
  const exit = interpolate(frame, [BEAT_B_START - 16, BEAT_B_START], [1, 0], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });

  const lineH = 1.5;
  const dim: React.CSSProperties = { color: COLORS.dim };

  const rows: React.ReactNode[] = [
    <Row><span style={dim}>Ingested sessions: </span><Hi>199</Hi></Row>,
    <Spacer />,
    <Row><span style={dim}>Outcomes</span></Row>,
    <Row><span style={dim}>────────</span></Row>,
    <Row>{'  '}completed{'    '}<Good>189</Good></Row>,
    <Row>{'  '}gave_up{'      '}<span style={{ color: COLORS.warn }}>8</span></Row>,
    <Row>{'  '}running{'      '}<span style={{ color: COLORS.running }}>1</span></Row>,
    <Row>{'  '}errored{'      '}<Bad>1</Bad></Row>,
    <Spacer />,
    <Row><span style={dim}>Failure fingerprints: </span><Hi>37</Hi></Row>,
    <Spacer />,
    <Row><span style={dim}>Edit loops (file edited &gt;3× in one session): 18</span></Row>,
    <Row>
      {'  '}<Bad>1710×</Bad>{'  '}
      <span style={{ color: COLORS.primary }}>src/hello.ts</span>{'  '}
      <span style={{ ...dim, fontSize: '0.8em' }}>(one 2-minute session)</span>
    </Row>,
  ];

  return (
    <AbsoluteFill
      style={{ opacity: exit, alignItems: 'center', justifyContent: 'center' }}
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: SP[5], width: 1340 }}>
        <Kicker color={COLORS.dim}>SEE EVERYTHING</Kicker>
        <TerminalWindow title="aladeen — report" width={1340}>
          <div style={{ lineHeight: lineH }}>
            <PromptLine>
              {shown}
              {!done ? <Caret color={COLORS.accent} /> : null}
            </PromptLine>
            <div style={{ height: SP[3] }} />
            <RevealLines rows={rows} startFrame={outStart} stagger={4} />
          </div>
        </TerminalWindow>
        <Caption appearAt={outStart + 70} accent>
          completed ≠ clean.
        </Caption>
      </div>
    </AbsoluteFill>
  );
};

// ── Beat B: aladeen replay f62bd339 ──────────────────────────────────────
const ReplayBeat: React.FC = () => {
  const { fps } = useVideoConfig();
  const cmd = 'aladeen replay f62bd339';
  const { shown, done } = useTypewriter(cmd, { startFrame: 8, cps: 22, fps });
  const outStart = 44;

  const dim: React.CSSProperties = { color: COLORS.dim };
  // The real recurring error line, condensed to what lands (from replay.txt).
  const errLine =
    "Program 'rg.exe' failed to run: Access is denied";
  const errLine2 =
    '~\\…\\WindowsPowerShell\\Microsoft.PowerShell_profile.ps1 : Cannot dot-source this command';

  const rows: React.ReactNode[] = [
    <Row><span style={dim}># Replay </span><span style={{ color: COLORS.primary }}>f62bd339c7ea8cec</span></Row>,
    <Spacer />,
    <Row><span style={dim}>Agent CLI:        </span><span style={{ color: COLORS.primary }}>codex</span></Row>,
    <Row><span style={dim}>Outcome:          </span><Good>completed</Good></Row>,
    <Row><span style={dim}>Matching sessions: </span><Hi>21</Hi></Row>,
    <Spacer />,
    <Row><span style={dim}>Errors across the bucket:</span>{'  '}<Bad>tool_error×61</Bad></Row>,
    <Spacer />,
    <Row><span style={dim}>first failure (tool_error):</span></Row>,
    <Row style={{ paddingLeft: SP[4] }}><Bad>{errLine}</Bad></Row>,
    <Row style={{ paddingLeft: SP[4] }}><span style={{ color: COLORS.warn }}>{errLine2}</span></Row>,
  ];

  return (
    <AbsoluteFill style={{ alignItems: 'center', justifyContent: 'center' }}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: SP[5], width: 1340 }}>
        <Kicker color={COLORS.dim}>THEN GO DEEPER</Kicker>
        <TerminalWindow title="aladeen — replay f62bd339" width={1340}>
          <div style={{ lineHeight: 1.5 }}>
            <PromptLine>
              {shown}
              {!done ? <Caret color={COLORS.accent} /> : null}
            </PromptLine>
            <div style={{ height: SP[3] }} />
            <RevealLines rows={rows} startFrame={outStart} stagger={5} />
          </div>
        </TerminalWindow>
        <Caption appearAt={outStart + 62} accent>
          the same failure. 21 times.
        </Caption>
      </div>
    </AbsoluteFill>
  );
};

// ── tiny layout helpers ──────────────────────────────────────────────────
const Row: React.FC<{ children: React.ReactNode; style?: React.CSSProperties }> = ({
  children,
  style,
}) => (
  <div
    style={{
      whiteSpace: 'pre-wrap',
      wordBreak: 'break-word',
      fontFamily: fontFamilyMono,
      ...style,
    }}
  >
    {children}
  </div>
);

const Spacer: React.FC = () => <div style={{ height: '0.5em' }} />;
