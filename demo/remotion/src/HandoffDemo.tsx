import React from 'react';
import { AbsoluteFill, Audio, staticFile } from 'remotion';
import { Close, Hook, Patterns, Promise } from './Bookends';
import { useSeconds } from './parts';
import { Relay } from './Relay';
import { C, SANS } from './theme';
import timeline from './timeline.json';

type Phrase = { text: string; from: number; to: number };

/** One phrase per clause. Long clauses split near the middle, so no word is left alone. */
const PHRASES: Phrase[] = Object.values(timeline.scenes).flatMap((scene) => {
  const clauses: Phrase[][] = [[]];
  for (const [text, from, to] of scene.words as [string, number, number][]) {
    const clause = clauses[clauses.length - 1];
    clause.push({ text, from, to });
    const length = clause.map((word) => word.text).join(' ').length;
    if (/[.?!]$/.test(text) || (/[,:]$/.test(text) && length > 14)) clauses.push([]);
  }
  return clauses.filter((clause) => clause.length > 0).flatMap((clause) => {
    const parts = clause.map((word) => word.text).join(' ').length > 42 ? 2 : 1;
    const size = Math.ceil(clause.length / parts);
    return Array.from({ length: parts }, (_, part) => clause.slice(part * size, (part + 1) * size)).map((words) => ({
      text: words.map((word) => word.text).join(' '), from: words[0].from, to: words[words.length - 1].to,
    }));
  });
});

// The headline already shows these words at full size.
const { cues } = timeline;
const HEADLINES = [[cues.ask, cues.stop - 1], [cues.stop, cues.command], [cues.name, timeline.duration]];

const Captions: React.FC = () => {
  const now = useSeconds();
  if (HEADLINES.some(([from, to]) => now >= from - 0.1 && now < to - 0.1)) return null;
  const index = PHRASES.findLastIndex((phrase) => now >= phrase.from - 0.08);
  const phrase = PHRASES[index];
  if (!phrase) return null;
  const next = PHRASES[index + 1];
  if (now > Math.min(phrase.to + 0.5, next ? next.from : Infinity)) return null;
  return (
    <div style={{ position: 'absolute', left: 0, right: 0, bottom: 84, textAlign: 'center' }}>
      <span style={{ fontFamily: SANS, fontWeight: 700, fontSize: 48, color: C.text, padding: '12px 28px', borderRadius: 12, background: C.window }}>{phrase.text}</span>
    </div>
  );
};

export const HandoffDemo: React.FC = () => (
  <AbsoluteFill style={{ background: `radial-gradient(100% 100% at 50% 15%, ${C.glow}, ${C.background} 75%)` }}>
    <Hook />
    <Promise />
    <Relay />
    <Patterns />
    <Close />
    <Captions />
    <Audio src={staticFile('audio/mix.wav')} />
  </AbsoluteFill>
);
