import { Config } from '@remotion/cli/config';

Config.setVideoImageFormat('jpeg');
Config.setOverwriteOutput(true);
// 1080p H.264 with a high quality bar — this is a public launch asset.
Config.setCodec('h264');
Config.setCrf(17);
// Standard video colours, so every site and player shows the same amber.
Config.setColorSpace('bt709');
Config.setChromiumOpenGlRenderer('angle');
