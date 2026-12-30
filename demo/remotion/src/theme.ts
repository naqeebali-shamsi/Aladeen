import { loadFont as loadMono } from '@remotion/google-fonts/IBMPlexMono';
import { loadFont as loadSans } from '@remotion/google-fonts/IBMPlexSans';
import { loadFont as loadDisplay } from '@remotion/google-fonts/Orbitron';

// These loaders hold the render until each font is ready.
const latin = { subsets: ['latin' as const] };
export const MONO = loadMono('normal', { weights: ['400', '600'], ...latin }).fontFamily;
export const SANS = loadSans('normal', { weights: ['500', '700'], ...latin }).fontFamily;
export const DISPLAY = loadDisplay('normal', { weights: ['900'], ...latin }).fontFamily;

export const C = {
  background: '#F7A600',
  glow: '#FFB91F',
  window: '#17110A',
  bar: '#2B2011',
  line: '#17110A',
  text: '#FFF3DC',
  soft: '#E6CFA3',
  amber: '#FFB000',
  ink: '#1C1300',
  inkSoft: '#5C3D00',
  paper: '#FFF6E2',
  pass: '#5FE38F',
  fail: '#FF7A66',
} as const;
