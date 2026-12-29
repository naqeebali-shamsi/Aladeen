import React from 'react';
import { Audio, Sequence, staticFile, interpolate } from 'remotion';

/**
 * Trailer audio bed.
 * - Low drone + riser build into the first FAAH at frame 258 (the 21× punch).
 * - A SOURCED trap beat (samraiblade "fahh" remix, from 36.5s) drops on that first hit
 *   and rides out — social/Faah cut ONLY (copyrighted; git-ignored). Eases down under
 *   the closing CTA. Sits below the FAAHs so they punch through at full volume.
 * - Keyboard clacks under each typed terminal command (both cuts; license-free synth).
 * - Clean cut UI sounds replace the meme FAAHs when `faah` is disabled.
 *
 * Frame map @30fps: coldOpen 0–180 · hook 180–390 (21× punch ≈ 258) ·
 * terminal 390–870 · remedy 870–1170 · dashboard 1170–1650 · close 1650–1920.
 */
const HIT1 = 258; // 21× punch / first FAAH
const END = 1920;

type Cue = {
  from: number;
  durationInFrames: number;
  name: string;
  file: string;
  volume: number;
};

const openingCues: Cue[] = [
  { from: 0, durationInFrames: 300, name: 'aud · drone (build)', file: 'audio/drone.wav', volume: 0.26 },
  { from: HIT1 - 108, durationInFrames: 108, name: 'aud · riser', file: 'audio/riser.wav', volume: 0.55 },
  { from: HIT1, durationInFrames: 64, name: 'aud · impact', file: 'audio/boom.wav', volume: 0.7 },
];

const keyCues: Cue[] = [
  { from: 396, durationInFrames: 22, name: 'aud · keys (report)', file: 'audio/keys.wav', volume: 0.45 },
  { from: 636, durationInFrames: 36, name: 'aud · keys (replay)', file: 'audio/keys.wav', volume: 0.45 },
  { from: 876, durationInFrames: 32, name: 'aud · keys (remedy none)', file: 'audio/keys.wav', volume: 0.45 },
  { from: 1014, durationInFrames: 32, name: 'aud · keys (remedy fix)', file: 'audio/keys.wav', volume: 0.45 },
];

const cleanCues: Cue[] = [
  { from: 258, durationInFrames: 18, name: 'aud · error (21x)', file: 'audio/error.wav', volume: 0.5 },
  { from: 440, durationInFrames: 30, name: 'aud · ting (completed 189)', file: 'audio/ting.wav', volume: 0.95 },
  { from: 474, durationInFrames: 18, name: 'aud · error (1710x loop)', file: 'audio/error.wav', volume: 0.5 },
  { from: 702, durationInFrames: 18, name: 'aud · error (tool_error)', file: 'audio/error.wav', volume: 0.5 },
  { from: 912, durationInFrames: 18, name: 'aud · error (remedy NONE)', file: 'audio/error.wav', volume: 0.5 },
  { from: 1050, durationInFrames: 30, name: 'aud · ting (KNOWN FIX)', file: 'audio/ting.wav', volume: 1.0 },
  { from: 1190, durationInFrames: 18, name: 'aud · error (anomaly)', file: 'audio/error.wav', volume: 0.5 },
];

const lateCues: Cue[] = [
  { from: 476, durationInFrames: 64, name: 'aud · impact (1710x)', file: 'audio/boom.wav', volume: 0.5 },
  { from: 1185, durationInFrames: 372, name: 'aud · drone (dashboard)', file: 'audio/drone.wav', volume: 0.3 },
  { from: 1185, durationInFrames: 64, name: 'aud · dashboard impact', file: 'audio/boom.wav', volume: 0.42 },
];

const CueAudio: React.FC<Cue> = ({ from, durationInFrames, name, file, volume }) => (
  <Sequence from={from} durationInFrames={durationInFrames} name={name}>
    <Audio src={staticFile(file)} volume={volume} />
  </Sequence>
);

export const AudioBed: React.FC<{ faah?: boolean }> = ({ faah = true }) => (
  <>
    {openingCues.map((cue) => (
      <CueAudio key={cue.name} {...cue} />
    ))}

    {faah ? (
      <>
        <Sequence from={HIT1} durationInFrames={64} name="aud · FAAH">
          <Audio src={staticFile('audio/faah.mp3')} volume={0.92} />
        </Sequence>
        <Sequence from={HIT1} durationInFrames={END - HIT1} name="aud · beat (sourced)">
          <Audio
            src={staticFile('audio/beat.mp3')}
            volume={(f) =>
              interpolate(f, [0, 1392, END - HIT1], [0.5, 0.5, 0.18], {
                extrapolateLeft: 'clamp',
                extrapolateRight: 'clamp',
              })
            }
          />
        </Sequence>
      </>
    ) : null}

    {keyCues.map((cue) => (
      <CueAudio key={cue.name} {...cue} />
    ))}

    {!faah
      ? cleanCues.map((cue) => <CueAudio key={cue.name} {...cue} />)
      : null}

    {lateCues.map((cue) => (
      <CueAudio key={cue.name} {...cue} />
    ))}
  </>
);
