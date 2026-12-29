import React from 'react';
import { AbsoluteFill, Series } from 'remotion';
import { COLORS } from './theme/tokens';
import { SCENE } from './timing';
import { ColdOpen } from './scenes/ColdOpen';
import { Hook } from './scenes/Hook';
import { TerminalProof } from './scenes/TerminalProof';
import { RemedyBeat } from './scenes/RemedyBeat';
import { DashboardShowpiece } from './scenes/DashboardShowpiece';
import { Close } from './scenes/Close';
import { AudioBed } from './components/AudioBed';

/**
 * The full ~64s Product Hunt demo. Scenes are butted together with <Series>;
 * each scene owns its own intro/exit fade so cuts read clean without an extra
 * transitions dependency. Every on-screen number is real (see demo/data/*).
 *
 * Optional voiceover/music hook for later:
 *   import { Audio, staticFile } from 'remotion';
 *   <Audio src={staticFile('voiceover.mp3')} />
 * Designed to read SILENT with captions — no audio required.
 */
export const AladeenDemo: React.FC<{ faah?: boolean }> = ({ faah = true }) => {
  return (
    <AbsoluteFill style={{ backgroundColor: COLORS.bg }}>
      <AudioBed faah={faah} />
      <Series>
        <Series.Sequence durationInFrames={SCENE.coldOpen} name="01 · Cold Open">
          <ColdOpen />
        </Series.Sequence>
        <Series.Sequence durationInFrames={SCENE.hook} name="02 · Hook">
          <Hook />
        </Series.Sequence>
        <Series.Sequence durationInFrames={SCENE.terminal} name="03 · Terminal Proof">
          <TerminalProof />
        </Series.Sequence>
        <Series.Sequence durationInFrames={SCENE.remedy} name="04 · Remedy">
          <RemedyBeat />
        </Series.Sequence>
        <Series.Sequence durationInFrames={SCENE.dashboard} name="05 · Dashboard">
          <DashboardShowpiece />
        </Series.Sequence>
        <Series.Sequence durationInFrames={SCENE.close} name="06 · Close / CTA">
          <Close />
        </Series.Sequence>
      </Series>
    </AbsoluteFill>
  );
};
