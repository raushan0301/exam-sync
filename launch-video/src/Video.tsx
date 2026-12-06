import React from 'react';
import { AbsoluteFill, Audio, Sequence, interpolate, staticFile, useCurrentFrame } from 'remotion';
import { beats } from './scenes';
import { FPS } from './theme';
import durations from './durations.json';

const LEAD = 0.35; // seconds of picture before the voice starts
const FADE = 8; // crossfade frames

export const timeline = (() => {
  let at = 0;
  return beats.map((b) => {
    const vo = b.voice === false ? 0 : (durations as Record<string, number>)[b.id] ?? 0;
    const secs = Math.max(b.min ?? 0, vo + LEAD + (b.pad ?? 1.4));
    const frames = Math.round(secs * FPS);
    const item = { ...b, from: at, frames, vo };
    at += frames - FADE;
    return item;
  });
})();

export const totalFrames = timeline[timeline.length - 1].from + timeline[timeline.length - 1].frames;

const Fade: React.FC<{ frames: number; children: React.ReactNode; first: boolean; last: boolean }> = ({ frames, children, first, last }) => {
  const f = useCurrentFrame();
  const o = Math.min(first ? 1 : interpolate(f, [0, FADE], [0, 1], { extrapolateRight: 'clamp' }),
    last ? interpolate(f, [frames - 20, frames], [1, 0], { extrapolateLeft: 'clamp' }) : 1);
  return <AbsoluteFill style={{ opacity: o }}>{children}</AbsoluteFill>;
};

export const ExamSyncLaunch: React.FC = () => (
  <AbsoluteFill style={{ background: 'black' }}>
    {timeline.map((b, i) => (
      <Sequence key={b.id} from={b.from} durationInFrames={b.frames} name={b.id}>
        <Fade frames={b.frames} first={i === 0} last={i === timeline.length - 1}>{b.el}</Fade>
        {b.vo > 0 && (
          <Sequence from={Math.round(LEAD * FPS)} layout="none">
            <Audio src={staticFile(`vo/${b.id}.wav`)} />
          </Sequence>
        )}
      </Sequence>
    ))}
  </AbsoluteFill>
);
