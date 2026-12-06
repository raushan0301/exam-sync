import React from 'react';
import { Composition } from 'remotion';
import { ExamSyncLaunch, totalFrames } from './Video';
import { FPS } from './theme';

export const RemotionRoot: React.FC = () => (
  <Composition id="ExamSyncLaunch" component={ExamSyncLaunch} durationInFrames={totalFrames} fps={FPS} width={1920} height={1080} />
);
