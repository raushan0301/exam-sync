import { loadFont as loadSans } from '@remotion/google-fonts/IBMPlexSans';
import { loadFont as loadMono } from '@remotion/google-fonts/IBMPlexMono';

export const sans = loadSans('normal', { weights: ['400', '500', '600', '700'], subsets: ['latin'] }).fontFamily;
export const mono = loadMono('normal', { weights: ['400', '500'], subsets: ['latin'] }).fontFamily;

// Exam-Sync brand ramp (apps/web/tailwind.config.ts)
export const P = {
  50: '#eff8fa', 100: '#dceff3', 200: '#b8dfe7', 300: '#89c8d6', 400: '#4fa8bc',
  500: '#2e8aa1', 600: '#256f83', 700: '#20596a', 800: '#1d4a58', 900: '#1a3e4a', 950: '#0d2731',
};
export const INK = '#181b21';
export const MUTED = '#5b6573';
export const BG = '#f7f8f9';
export const RED = '#c2362f';
export const GREEN = '#1e8a4a';
export const FPS = 30;
