import React from 'react';
import { AbsoluteFill, Img, interpolate, spring, staticFile, useCurrentFrame, useVideoConfig, Easing } from 'remotion';
import { P, INK, MUTED, sans, mono } from './theme';

export const ease = Easing.bezier(0.22, 1, 0.36, 1);
export const clamp = { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' } as const;

export const useIn = (delay = 0, damping = 18) => {
  const f = useCurrentFrame();
  const { fps } = useVideoConfig();
  return spring({ frame: f - delay, fps, config: { damping, mass: 0.8 } });
};

/** Fade/slide out over the last frames of a beat. */
export const useOut = (frames = 10) => {
  const f = useCurrentFrame();
  const { durationInFrames } = useVideoConfig();
  return interpolate(f, [durationInFrames - frames, durationInFrames], [1, 0], clamp);
};

// ---------- Backgrounds ----------
export const LightBg: React.FC<{ children?: React.ReactNode }> = ({ children }) => {
  const f = useCurrentFrame();
  const x = 50 + Math.sin(f / 90) * 8;
  const y = 40 + Math.cos(f / 110) * 8;
  return (
    <AbsoluteFill
      style={{
        background: `radial-gradient(1200px 800px at ${x}% ${y}%, ${P[100]} 0%, rgba(255,255,255,0) 60%),
          radial-gradient(900px 700px at ${100 - x}% ${100 - y}%, #e7f0ff 0%, rgba(255,255,255,0) 60%), #fbfdfe`,
        fontFamily: sans,
        color: INK,
      }}
    >
      <Grid color="rgba(46,138,161,0.07)" />
      {children}
    </AbsoluteFill>
  );
};

export const DarkBg: React.FC<{ children?: React.ReactNode; black?: boolean }> = ({ children, black }) => {
  const f = useCurrentFrame();
  const x = 50 + Math.sin(f / 80) * 12;
  return (
    <AbsoluteFill
      style={{
        background: black
          ? `radial-gradient(900px 600px at ${x}% 50%, ${P[950]} 0%, #000 70%)`
          : `radial-gradient(1300px 900px at ${x}% 30%, ${P[600]} 0%, ${P[900]} 45%, ${P[950]} 100%)`,
        fontFamily: sans,
        color: 'white',
      }}
    >
      {!black && <Grid color="rgba(255,255,255,0.05)" />}
      {children}
    </AbsoluteFill>
  );
};

const Grid: React.FC<{ color: string }> = ({ color }) => (
  <AbsoluteFill
    style={{
      backgroundImage: `linear-gradient(${color} 1px, transparent 1px), linear-gradient(90deg, ${color} 1px, transparent 1px)`,
      backgroundSize: '64px 64px',
      maskImage: 'radial-gradient(ellipse at center, black 30%, transparent 75%)',
      WebkitMaskImage: 'radial-gradient(ellipse at center, black 30%, transparent 75%)',
    }}
  />
);

// ---------- Kinetic typography ----------
/** Words appear one by one. Wrap a word in *stars* to highlight it. "/" forces a line break. */
export const Kinetic: React.FC<{
  text: string;
  size?: number;
  dark?: boolean;
  delay?: number;
  stagger?: number;
  align?: 'center' | 'left';
  weight?: number;
  maxWidth?: number;
}> = ({ text, size = 84, dark, delay = 4, stagger = 3, align = 'center', weight = 600, maxWidth = 1500 }) => {
  const f = useCurrentFrame();
  const { fps } = useVideoConfig();
  // Mark each word highlighted or not; a *phrase* may span several words.
  let on = false;
  const lines = text.split('/').map((l) =>
    l.trim().split(/\s+/).map((w) => {
      const starts = w.startsWith('*');
      const ends = /\*[.,!?]?$/.test(w);
      const hl = on || starts;
      if (starts) on = true;
      if (ends) on = false;
      return { w: w.replace(/\*/g, ''), hl };
    }),
  );
  let i = 0;
  return (
    <div style={{ maxWidth, textAlign: align, lineHeight: 1.12, letterSpacing: -1.5, fontWeight: weight, fontSize: size }}>
      {lines.map((words, li) => (
        <div key={li}>
          {words.map(({ w: word, hl }, wi) => {
            const idx = i++;
            const s = spring({ frame: f - delay - idx * stagger, fps, config: { damping: 16, mass: 0.7 } });
            return (
              <span
                key={wi}
                style={{
                  display: 'inline-block',
                  marginRight: size * 0.26,
                  opacity: s,
                  transform: `translateY(${(1 - s) * size * 0.6}px)`,
                  filter: `blur(${(1 - s) * 8}px)`,
                  color: hl ? (dark ? P[300] : P[500]) : undefined,
                }}
              >
                {word}
              </span>
            );
          })}
        </div>
      ))}
    </div>
  );
};

export const Center: React.FC<{ children: React.ReactNode; gap?: number; style?: React.CSSProperties }> = ({ children, gap = 36, style }) => (
  <AbsoluteFill style={{ alignItems: 'center', justifyContent: 'center', flexDirection: 'column', gap, padding: 120, ...style }}>{children}</AbsoluteFill>
);

export const Eyebrow: React.FC<{ children: React.ReactNode; dark?: boolean; delay?: number }> = ({ children, dark, delay = 0 }) => {
  const s = useIn(delay);
  return (
    <div
      style={{
        fontFamily: mono,
        fontSize: 26,
        letterSpacing: 4,
        textTransform: 'uppercase',
        color: dark ? P[200] : P[600],
        opacity: s,
        transform: `translateY(${(1 - s) * 16}px)`,
        display: 'flex',
        alignItems: 'center',
        gap: 14,
      }}
    >
      <span style={{ width: 40, height: 2, background: dark ? P[300] : P[500], display: 'inline-block' }} />
      {children}
    </div>
  );
};

// ---------- Logo ----------
export const LogoMark: React.FC<{ size?: number; light?: boolean }> = ({ size = 120, light }) => {
  const f = useCurrentFrame();
  const draw = interpolate(f, [0, 30], [0, 1], { ...clamp, easing: ease });
  const c = light ? 'white' : P[500];
  return (
    <svg width={size} height={size} viewBox="0 0 120 120">
      <rect x="6" y="6" width="108" height="108" rx="26" fill={light ? 'rgba(255,255,255,0.08)' : P[50]} stroke={c} strokeWidth="4"
        strokeDasharray={440} strokeDashoffset={440 * (1 - draw)} />
      {[0, 1, 2].map((r) =>
        [0, 1, 2].map((col) => {
          const on = (r + col) % 2 === 0;
          const k = interpolate(f, [10 + (r * 3 + col) * 2, 22 + (r * 3 + col) * 2], [0, 1], clamp);
          return (
            <rect key={`${r}${col}`} x={28 + col * 24} y={28 + r * 24} width="16" height="16" rx="4"
              fill={on ? c : light ? P[300] : P[300]} opacity={k * (on ? 1 : 0.55)} transform={`translate(${(1 - k) * 0} ${(1 - k) * 8})`} />
          );
        }),
      )}
    </svg>
  );
};

// ---------- Screenshot with 3D float ----------
export type Focus = { x: number; y: number; scale: number }; // x/y = 0..1 point in the image to zoom towards
export const Shot: React.FC<{
  src: string;
  tilt?: number;
  from?: Focus;
  to?: Focus;
  width?: number;
  aspect?: number; // height / width of the visible window
  dark?: boolean;
}> = ({ src, tilt = 1, from = { x: 0.5, y: 0.5, scale: 1 }, to = { x: 0.5, y: 0.5, scale: 1.06 }, width = 1500, aspect = 9 / 16, dark }) => {
  const f = useCurrentFrame();
  const { durationInFrames } = useVideoConfig();
  const enter = useIn(0, 20);
  const t = interpolate(f, [0, durationInFrames], [0, 1], { ...clamp, easing: Easing.inOut(Easing.cubic) });
  const scale = from.scale + (to.scale - from.scale) * t;
  const fx = from.x + (to.x - from.x) * t;
  const fy = from.y + (to.y - from.y) * t;
  const rotX = (1 - enter) * 18 * tilt + 6 * tilt * (1 - t);
  const rotY = (1 - enter) * -14 * tilt - 4 * tilt * (1 - t);
  const height = width * aspect;
  return (
    <div style={{ perspective: 2200 }}>
      <div
        style={{
          width,
          height,
          borderRadius: 18,
          overflow: 'hidden',
          background: 'white',
          transform: `rotateX(${rotX}deg) rotateY(${rotY}deg) translateY(${(1 - enter) * 120}px) scale(${0.92 + enter * 0.08})`,
          opacity: enter,
          boxShadow: dark
            ? '0 60px 120px rgba(0,0,0,0.55), 0 0 0 1px rgba(255,255,255,0.12)'
            : '0 50px 100px rgba(13,39,49,0.22), 0 0 0 1px rgba(13,39,49,0.08)',
          position: 'relative',
        }}
      >
        <Img
          src={staticFile(`shots/${src}`)}
          style={{
            position: 'absolute',
            width: '100%',
            left: 0,
            top: 0,
            transformOrigin: `${fx * 100}% ${fy * 100}%`,
            transform: `scale(${scale})`,
          }}
        />
      </div>
    </div>
  );
};

/** Caption chip for demo shots. */
export const Caption: React.FC<{ step?: string; title: string; dark?: boolean; delay?: number }> = ({ step, title, dark, delay = 8 }) => {
  const s = useIn(delay);
  return (
    <div
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: 18,
        opacity: s,
        transform: `translateY(${(1 - s) * 24}px)`,
        background: dark ? 'rgba(255,255,255,0.1)' : 'white',
        border: `1px solid ${dark ? 'rgba(255,255,255,0.2)' : P[200]}`,
        borderRadius: 999,
        padding: '14px 30px 14px 16px',
        boxShadow: '0 12px 30px rgba(13,39,49,0.12)',
        fontSize: 34,
        fontWeight: 600,
      }}
    >
      {step && (
        <span style={{ fontFamily: mono, fontSize: 22, background: P[500], color: 'white', borderRadius: 999, padding: '6px 14px' }}>{step}</span>
      )}
      {title}
    </div>
  );
};

/** Card used in lists/grids. */
export const Card: React.FC<{
  i: number;
  title: string;
  body?: string;
  icon?: React.ReactNode;
  dark?: boolean;
  delay?: number;
  width?: number;
  accent?: string;
}> = ({ i, title, body, icon, dark, delay = 0, width = 520, accent = P[500] }) => {
  const s = useIn(delay + i * 6);
  return (
    <div
      style={{
        width,
        opacity: s,
        transform: `translateY(${(1 - s) * 50}px) scale(${0.96 + 0.04 * s})`,
        background: dark ? 'rgba(255,255,255,0.07)' : 'rgba(255,255,255,0.92)',
        border: `1px solid ${dark ? 'rgba(255,255,255,0.14)' : P[100]}`,
        borderRadius: 22,
        padding: '30px 34px',
        boxShadow: dark ? 'none' : '0 20px 50px rgba(13,39,49,0.08)',
        display: 'flex',
        gap: 24,
        alignItems: 'flex-start',
      }}
    >
      {icon !== undefined && (
        <div
          style={{
            minWidth: 64,
            height: 64,
            borderRadius: 16,
            background: dark ? 'rgba(255,255,255,0.12)' : P[50],
            color: dark ? P[200] : accent,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            fontFamily: mono,
            fontSize: 28,
            fontWeight: 600,
          }}
        >
          {icon}
        </div>
      )}
      <div>
        <div style={{ fontSize: 34, fontWeight: 600, lineHeight: 1.2, color: dark ? 'white' : INK }}>{title}</div>
        {body && <div style={{ fontSize: 25, lineHeight: 1.4, marginTop: 10, color: dark ? P[100] : MUTED }}>{body}</div>}
      </div>
    </div>
  );
};

/** Counts up to `to`. */
export const Counter: React.FC<{ to: number; delay?: number; suffix?: string; dur?: number }> = ({ to, delay = 0, suffix = '', dur = 40 }) => {
  const f = useCurrentFrame();
  const v = interpolate(f, [delay, delay + dur], [0, to], { ...clamp, easing: ease });
  return (
    <span>
      {Math.round(v).toLocaleString('en-US')}
      {suffix}
    </span>
  );
};

/** Section label shown in the corner for the whole section. */
export const SectionTag: React.FC<{ n: string; label: string; dark?: boolean }> = ({ n, label, dark }) => {
  const s = useIn(2);
  return (
    <div
      style={{
        position: 'absolute',
        top: 54,
        left: 72,
        fontFamily: mono,
        fontSize: 22,
        letterSpacing: 3,
        textTransform: 'uppercase',
        color: dark ? P[200] : P[600],
        opacity: s * 0.9,
        display: 'flex',
        gap: 14,
        alignItems: 'center',
      }}
    >
      <span style={{ fontWeight: 600 }}>{n}</span>
      <span style={{ width: 28, height: 1.5, background: 'currentColor' }} />
      {label}
    </div>
  );
};

export const Wordmark: React.FC<{ dark?: boolean }> = ({ dark }) => (
  <div style={{ position: 'absolute', top: 46, right: 72, display: 'flex', alignItems: 'center', gap: 12, opacity: 0.85 }}>
    <svg width="34" height="34" viewBox="0 0 120 120">
      <rect x="6" y="6" width="108" height="108" rx="26" fill="none" stroke={dark ? 'white' : P[500]} strokeWidth="8" />
      {[0, 1, 2].map((r) => [0, 1, 2].map((c) => (
        <rect key={`${r}${c}`} x={28 + c * 24} y={28 + r * 24} width="16" height="16" rx="4" fill={dark ? 'white' : P[500]} opacity={(r + c) % 2 === 0 ? 1 : 0.45} />
      )))}
    </svg>
    <span style={{ fontFamily: sans, fontWeight: 600, fontSize: 26, color: dark ? 'white' : INK }}>Exam-Sync</span>
  </div>
);
