import React from 'react';
import { Composition, continueRender, delayRender } from 'remotion';
import { AladeenDemo } from './AladeenDemo';
import { AladeenDemoVertical } from './Vertical';
import { PromptIntelShort, PROMPT_INTEL_FRAMES } from './PromptIntelShort';
import { TOTAL_FRAMES, FPS } from './timing';
import { fontsReady } from './theme/fonts';

/**
 * Registers the single composition "AladeenDemo": 1920×1080, 30fps,
 * durationInFrames computed from the <Series> in timing.ts (1920f = 64.0s).
 * Fonts (Orbitron + IBM Plex Mono via @remotion/google-fonts) are gated with
 * delayRender so rendered frames never show a font-swap flash.
 */
export const RemotionRoot: React.FC = () => {
  const [handle] = React.useState(() => delayRender('loading-brand-fonts'));

  React.useEffect(() => {
    fontsReady.then(() => continueRender(handle)).catch(() => continueRender(handle));
  }, [handle]);

  return (
    <>
      <Composition
        id="AladeenDemo"
        component={AladeenDemo}
        defaultProps={{ faah: true }}
        durationInFrames={TOTAL_FRAMES}
        fps={FPS}
        width={1920}
        height={1080}
      />
      <Composition
        id="AladeenDemoClean"
        component={AladeenDemo}
        defaultProps={{ faah: false }}
        durationInFrames={TOTAL_FRAMES}
        fps={FPS}
        width={1920}
        height={1080}
      />
      <Composition
        id="AladeenDemoVertical"
        component={AladeenDemoVertical}
        durationInFrames={1920}
        fps={30}
        width={1080}
        height={1920}
      />
      <Composition
        id="PromptIntelShort"
        component={PromptIntelShort}
        durationInFrames={PROMPT_INTEL_FRAMES}
        fps={FPS}
        width={1920}
        height={1080}
      />
    </>
  );
};
