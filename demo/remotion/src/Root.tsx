import React from 'react';
import { Composition } from 'remotion';
import { HandoffDemo } from './HandoffDemo';
import timeline from './timeline.json';

const FPS = 30;

export const RemotionRoot: React.FC = () => (
  <Composition id="HandoffDemo" component={HandoffDemo} durationInFrames={Math.ceil(timeline.duration * FPS)} fps={FPS} width={1920} height={1080} />
);
