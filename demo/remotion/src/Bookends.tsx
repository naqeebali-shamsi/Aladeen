import React from 'react';
import { AbsoluteFill } from 'remotion';
import { Appear, Mark, MOVE, rise, Typed, useSeconds, Window } from './parts';
import { C, DISPLAY, MONO, SANS } from './theme';
import timeline from './timeline.json';

const { cues, scenes } = timeline;

/** Fades a scene in and out around its place on the timeline. */
const Scene: React.FC<{ id: keyof typeof scenes; children: React.ReactNode; hold?: boolean }> = ({ id, children, hold }) => {
  const now = useSeconds();
  const { start, end } = scenes[id];
  if (now < start - 0.1 || (now > end + 0.3 && !hold)) return null;
  const opacity = rise(now, start - 0.05, 0.35) - (hold ? 0 : rise(now, end - 0.2, 0.35));
  return <AbsoluteFill style={{ opacity }}>{children}</AbsoluteFill>;
};

export const Hook: React.FC = () => {
  const now = useSeconds();
  const swap = rise(now, cues.ask - 1.1, 0.9, MOVE);
  return (
    <Scene id="hook">
      <div style={{ position: 'absolute', left: 380, top: 190, translate: `${-swap * 1920}px 0px` }}>
        <Window title="Your AI coding tool" width={1160} height={600}>
          <div style={{ fontSize: 38 }}>
            <div style={{ color: C.soft }}>Fixing 3 files</div>
            <Appear at={0.5} style={{ marginTop: 22, display: 'flex', gap: 18, alignItems: 'center' }}><Mark pass size={38} />First file done</Appear>
            <Appear at={1.1} style={{ marginTop: 22 }}>Now the second file...</Appear>
            <Appear at={cues.limit} style={{ marginTop: 60, padding: '26px 32px', borderRadius: 12, background: C.fail, color: C.ink, fontFamily: SANS, fontWeight: 700, fontSize: 50 }}>You’ve hit your usage limit</Appear>
          </div>
        </Window>
      </div>
      <div style={{ position: 'absolute', left: 380, top: 190, translate: `${(1 - swap) * 1920}px 0px` }}>
        <Window title="Another AI coding tool" width={1160} height={600}>
          <div style={{ marginTop: 90, textAlign: 'center', fontFamily: SANS, fontWeight: 700, fontSize: 76, lineHeight: 1.2 }}>
            <Appear at={cues.ask}>What are we<br />working on?</Appear>
          </div>
        </Window>
      </div>
    </Scene>
  );
};

const TOOLS = ['Codex', 'Claude Code', 'Claude Desktop', 'OMP'];

export const Promise: React.FC = () => {
  const now = useSeconds();
  const up = rise(now, cues.command - 0.35, 0.6, MOVE);
  return (
    <Scene id="promise">
      <div style={{ position: 'absolute', left: 0, right: 0, top: 330 - up * 170, textAlign: 'center', fontFamily: SANS, fontWeight: 700, fontSize: 104, lineHeight: 1.16, color: C.ink }}>
        <Appear at={cues.stop}>Stop in one AI tool.</Appear>
        <Appear at={cues.carry} style={{ marginTop: 22 }}><span style={{ background: C.window, color: C.amber, padding: '0 28px', borderRadius: 14 }}>Carry on in another.</span></Appear>
      </div>
      <Appear at={cues.command - 0.2} style={{ position: 'absolute', left: 560, width: 800, top: 500, padding: '30px 0', textAlign: 'center', borderRadius: 14, background: C.window, border: `2px solid ${C.line}`, fontFamily: MONO, fontWeight: 600, fontSize: 56, color: C.text }}>
        <Typed at={cues.command} text="aladeen connect" speed={20} />
      </Appear>
      <div style={{ position: 'absolute', left: 0, right: 0, top: 720, display: 'flex', justifyContent: 'center', gap: 28 }}>
        {TOOLS.map((tool, index) => (
          <Appear key={tool} at={cues.connected + index * 0.14} style={{ display: 'flex', alignItems: 'center', gap: 16, padding: '18px 30px', borderRadius: 12, background: C.window, border: `3px solid ${C.pass}`, fontFamily: SANS, fontWeight: 700, fontSize: 40, color: C.text }}>
            <Mark pass size={36} />{tool}
          </Appear>
        ))}
      </div>
    </Scene>
  );
};

// Counts from `aladeen report` on the author's own sessions, 30 December 2026.
const PATTERNS = [29, 28, 15, 12, 12];

export const Patterns: React.FC = () => {
  const now = useSeconds();
  const count = (to: number, at: number) => Math.round(to * rise(now, at, 1)).toLocaleString('en');
  return (
    <Scene id="patterns">
      <div style={{ position: 'absolute', left: 170, top: 150, fontFamily: MONO, fontWeight: 600, fontSize: 48, color: C.ink }}>
        <span>&gt; </span><Typed at={scenes.patterns.start + 0.25} text="aladeen report" speed={22} />
      </div>
      <div style={{ position: 'absolute', left: 170, top: 290, width: 640, fontFamily: SANS, color: C.ink }}>
        <Appear at={cues.sessions - 0.2}>
          <div style={{ fontWeight: 700, fontSize: 150, lineHeight: 1 }}>{count(853, cues.sessions - 0.2)}</div>
          <div style={{ fontWeight: 500, fontSize: 40, color: C.inkSoft }}>past sessions read</div>
        </Appear>
        <Appear at={cues.sessions + 0.6} style={{ marginTop: 50 }}>
          <div style={{ fontWeight: 700, fontSize: 150, lineHeight: 1 }}>{count(125, cues.sessions + 0.6)}</div>
          <div style={{ fontWeight: 500, fontSize: 40, color: C.inkSoft }}>failure patterns found</div>
        </Appear>
      </div>
      <div style={{ position: 'absolute', left: 860, top: 292, width: 890, fontFamily: SANS, color: C.ink }}>
        <Appear at={cues.failures - 0.2} style={{ fontWeight: 700, fontSize: 40, marginBottom: 26 }}>Sessions that hit the same pattern</Appear>
        {PATTERNS.map((value, index) => {
          const grown = rise(now, cues.failures + index * 0.1, 0.8);
          return (
            <div key={index} style={{ display: 'flex', alignItems: 'center', gap: 24, marginBottom: 22, opacity: Math.min(1, grown * 3) }}>
              <div style={{ width: (value / 29) * 740 * grown, height: 62, borderRadius: 8, background: index === 0 ? C.window : C.inkSoft }} />
              <span style={{ fontWeight: 700, fontSize: 46, fontVariantNumeric: 'tabular-nums' }}>{value}</span>
            </div>
          );
        })}
      </div>
      <Appear at={cues.sessions} from={0} style={{ position: 'absolute', right: 90, bottom: 34, fontFamily: SANS, fontWeight: 500, fontSize: 28, color: C.ink }}>The author’s own sessions</Appear>
    </Scene>
  );
};

export const Close: React.FC = () => (
  <Scene id="close" hold>
    <div style={{ position: 'absolute', left: 0, right: 0, top: 170, textAlign: 'center', color: C.ink, fontFamily: SANS }}>
      <Appear at={scenes.close.start + 0.1} style={{ fontFamily: DISPLAY, fontWeight: 900, fontSize: 170, letterSpacing: '0.08em', lineHeight: 1 }}>ALADEEN</Appear>
      <div style={{ marginTop: 44, fontWeight: 700, fontSize: 72, display: 'flex', justifyContent: 'center', gap: 28 }}>
        <Appear at={cues.stopHere}>Stop here.</Appear>
        <Appear at={cues.continueThere}>Continue there.</Appear>
      </div>
      <Appear at={scenes.close.voice + 0.4} style={{ margin: '60px auto 0', width: 900, padding: '32px 0', borderRadius: 14, background: C.window, border: `2px solid ${C.line}`, fontFamily: MONO, fontWeight: 600, fontSize: 60, color: C.text }}>npm i -g aladeen</Appear>
      <Appear at={scenes.close.voice + 1.2} style={{ marginTop: 34, fontWeight: 500, fontSize: 40, color: C.inkSoft }}>github.com/naqeebali-shamsi/Aladeen</Appear>
    </div>
  </Scene>
);
