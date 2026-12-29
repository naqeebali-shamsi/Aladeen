// Load the exact brand fonts via @remotion/google-fonts (bundled locally at
// build time — no runtime CDN). Orbitron = display/wordmark, IBM Plex Mono =
// terminal + data. VT323 (the dashboard's ambient face) is not needed in the
// scripted scenes; the terminal/data use IBM Plex Mono to read crisp at 1080p.
import { loadFont as loadOrbitron } from '@remotion/google-fonts/Orbitron';
import { loadFont as loadPlexMono } from '@remotion/google-fonts/IBMPlexMono';

const orbitron = loadOrbitron('normal', {
  weights: ['400', '700', '900'],
  subsets: ['latin'],
});

const plexMono = loadPlexMono('normal', {
  weights: ['400', '500', '600'],
  subsets: ['latin'],
});

export const fontFamilyDisplay = orbitron.fontFamily;
export const fontFamilyMono = plexMono.fontFamily;

// waitUntilDone() lets us gate rendering on fonts being ready (avoids FOUT in
// the rendered frames). Re-exported so delayRender can await them in Root.
export const fontsReady = Promise.all([
  orbitron.waitUntilDone(),
  plexMono.waitUntilDone(),
]);
