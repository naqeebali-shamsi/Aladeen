import React from 'react';
import { AbsoluteFill } from 'remotion';
import { Appear, Mark, MOVE, Prompt, rise, useSeconds, Window } from './parts';
import { C, MONO, SANS } from './theme';
import timeline from './timeline.json';

// Every prompt, note, test name and code line below is copied from the recorded
// run: Codex, then Claude Code, then OMP, on the same small project. Some are
// shortened; none are reworded. "Picked up the note" stands for the tool calling
// resume_project, and "Edited" for its file edits.
const { cues, scenes } = timeline;

const TESTS = [
  { file: 'quote.js', at: cues.pass1 },
  { file: 'invoice.js', at: cues.pass2 },
  { file: 'refund.js', at: cues.pass3 },
];

const Scoreboard: React.FC = () => {
  const now = useSeconds();
  return (
    <Appear at={scenes.codex.start + 0.2} from={-20} style={{ position: 'absolute', left: 90, right: 90, top: 54, display: 'flex', alignItems: 'center', gap: 28, fontFamily: MONO, fontSize: 36 }}>
      <span style={{ fontFamily: SANS, fontWeight: 700, color: C.ink, marginRight: 'auto' }}>Prices off by a cent</span>
      {TESTS.map((test) => {
        const pass = now >= test.at;
        const pop = pass ? 1 + 0.12 * (1 - rise(now, test.at, 0.5)) : 1;
        return (
          <span key={test.file} style={{ display: 'flex', alignItems: 'center', gap: 16, padding: '12px 26px', borderRadius: 12, background: C.window, border: `3px solid ${pass ? C.pass : C.fail}`, color: C.text, scale: String(pop) }}>
            <Mark pass={pass} size={34} />{test.file}
          </span>
        );
      })}
    </Appear>
  );
};

const Edited: React.FC<{ at: number; file: string; children?: React.ReactNode }> = ({ at, file, children }) => (
  <Appear at={at} style={{ marginTop: 26 }}>
    <div style={{ color: C.soft }}>Edited <span style={{ color: C.text, fontWeight: 600 }}>{file}</span></div>
    {children ? <div style={{ marginTop: 12, padding: '14px 22px', background: 'rgba(95,227,143,0.13)', borderRadius: 10, fontSize: 27, whiteSpace: 'pre' }}>{children}</div> : null}
  </Appear>
);

const Passed: React.FC<{ at: number; children: React.ReactNode }> = ({ at, children }) => (
  <Appear at={at} style={{ marginTop: 26, display: 'flex', gap: 18, alignItems: 'center' }}><Mark pass size={34} />{children}</Appear>
);

const ReadNote: React.FC<{ at: number; from: string }> = ({ at, from }) => (
  <Appear at={at} style={{ marginTop: 26, color: C.amber }}>aladeen: picked up the note from {from}</Appear>
);

const Row: React.FC<{ at: number; label: string; children: React.ReactNode }> = ({ at, label, children }) => (
  <Appear at={at} style={{ marginTop: 24 }}>
    <div style={{ fontFamily: SANS, fontWeight: 700, fontSize: 28, color: '#8A5A00' }}>{label}</div>
    <div style={{ marginTop: 4, fontSize: 30, lineHeight: 1.34 }}>{children}</div>
  </Appear>
);

const NOTE = { left: 1220, top: 216, width: 620 };

/** The note does not move when the tool changes: that is the whole point of the product. */
const Note: React.FC = () => {
  const now = useSeconds();
  if (now < cues.note1) return null;
  const second = now >= cues.note2;
  const arrive = rise(now, second ? cues.note2 : cues.note1, 0.55);
  const lifted = [cues.switch1, cues.switch2].reduce((sum, at) => sum + rise(now, at, 0.45, MOVE) - rise(now, at + 0.75, 0.45, MOVE), 0);
  return (
    <div
      style={{
        position: 'absolute', ...NOTE, minHeight: 560, boxSizing: 'border-box', padding: '34px 38px', borderRadius: 18, background: C.paper, color: C.ink, fontFamily: MONO,
        boxShadow: `0 ${24 + lifted * 34}px ${60 + lifted * 60}px rgba(0,0,0,${0.4 + lifted * 0.15})`,
        opacity: second ? 1 : arrive,
        scale: String(1 + lifted * 0.045),
        translate: second ? '0px 0px' : `0px ${(1 - arrive) * 60}px`,
      }}
    >
      <div style={{ fontFamily: SANS, fontWeight: 700, fontSize: 40 }}>{second ? 'Note from Claude Code' : 'Note from Codex'}</div>
      {second ? (
        <>
          <Row at={cues.note2 + 0.1} label="Decided">Moved roundCents from quote.js into a new shared src/money.js</Row>
          <Row at={cues.note2 + 0.3} label="Next step">fix src/refund.js with roundCents from src/money.js and rerun node --test</Row>
        </>
      ) : (
        <>
          <Row at={cues.decided} label="Decided">Use whole cents internally and no decimal library</Row>
          <Row at={cues.tried} label="Didn’t work">Simple Math.round undercharged a 29% surcharge on 50 cents</Row>
          <Row at={cues.next} label="Next step">fix their rounding using whole cents and rerun node --test</Row>
        </>
      )}
    </div>
  );
};

export const Relay: React.FC = () => {
  const now = useSeconds();
  if (now < scenes.codex.start - 0.1 || now > scenes.omp.end + 0.5) return null;
  const camera = rise(now, cues.switch1, 1.1, MOVE) + rise(now, cues.switch2, 1.1, MOVE);
  const windows = [
    <Window key="codex" title="Codex" width={1160} height={670}>
      <Prompt at={cues.prompt1 - 0.7} speed={62} text="Prices are off by a cent in quote, invoice and refund. Keep money in whole cents, and don't add a decimal library. I have to stop soon, so fix only quote.js now." />
      <Edited at={cues.fix1} file="src/quote.js">const fuelCents = roundCents(netCents * fuelRate);</Edited>
      <Passed at={cues.pass1}>a quote is rounded to the cent</Passed>
    </Window>,
    <Window key="claude" title="Claude Code" width={1160} height={670}>
      <Prompt at={cues.prompt2} speed={18} text="Continue, but stop after the next fix." />
      <ReadNote at={cues.read2} from="Codex" />
      <Edited at={cues.keeps} file="src/money.js">{'// roundCents, moved out of quote.js'}</Edited>
      <Edited at={cues.fix2} file="src/invoice.js">const vatCents = roundCents(netCents * vatRate);</Edited>
      <Passed at={cues.pass2}>net, VAT and total add up to the cent</Passed>
    </Window>,
    <Window key="omp" title="OMP" width={1160} height={670}>
      <Prompt at={cues.prompt3} speed={18} text="Continue" />
      <ReadNote at={cues.prompt3 + 0.75} from="Claude Code" />
      <Edited at={cues.fix3} file="src/refund.js">return roundCents((paidCents * missing) / parcels) / 100;</Edited>
      <Passed at={cues.pass3 - 0.12}>a refund is rounded to the cent</Passed>
      <Appear at={cues.pass3 + 0.15} style={{ marginTop: 26, fontSize: 44, fontWeight: 600, color: C.pass }}>pass 3, fail 0</Appear>
    </Window>,
  ];
  return (
    <AbsoluteFill style={{ opacity: rise(now, scenes.codex.start - 0.1, 0.4) - rise(now, scenes.omp.end - 0.1, 0.4) }}>
      {windows.map((tool, index) => (
        <div key={tool.key} style={{ position: 'absolute', left: 90, top: 178, translate: `${(index - camera) * 1920}px 0px` }}>{tool}</div>
      ))}
      <Scoreboard />
      <Note />
      <Appear at={scenes.codex.start + 0.6} from={0} style={{ position: 'absolute', right: 90, bottom: 34, fontFamily: SANS, fontWeight: 500, fontSize: 28, color: C.ink }}>Real run, shortened</Appear>
    </AbsoluteFill>
  );
};
