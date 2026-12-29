// Scene durations in frames @ 30fps. Total drives durationInFrames in Root.
export const FPS = 30;

export const SCENE = {
  coldOpen: 180, // 6.0s
  hook: 210, // 7.0s
  terminal: 480, // 16.0s
  remedy: 300, // 10.0s
  dashboard: 480, // 16.0s
  close: 270, // 9.0s
} as const;

export const TOTAL_FRAMES =
  SCENE.coldOpen +
  SCENE.hook +
  SCENE.terminal +
  SCENE.remedy +
  SCENE.dashboard +
  SCENE.close; // 1920 frames = 64.0s
