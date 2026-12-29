import { Config } from '@remotion/cli/config';

Config.setVideoImageFormat('jpeg');
Config.setOverwriteOutput(true);
// 1080p H.264 with a high quality bar — this is a public launch asset.
Config.setCodec('h264');
Config.setCrf(18);
// The dashboard webm decode is the heavy part; keep concurrency modest on
// Windows so OffthreadVideo frame extraction stays stable.
Config.setChromiumOpenGlRenderer('angle');
