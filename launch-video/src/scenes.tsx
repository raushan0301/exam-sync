import React from 'react';
import { AbsoluteFill, Img, interpolate, staticFile, useCurrentFrame, useVideoConfig } from 'remotion';
import { P, INK, MUTED, RED, GREEN, sans, mono } from './theme';
import {
  Card, Caption, Center, Counter, DarkBg, Eyebrow, Kinetic, LightBg, LogoMark, SectionTag, Shot, Wordmark, clamp, ease, useIn,
} from './kit';
import { mentor, project, team, Person } from './team';

export type Beat = {
  id: string;
  section: number;
  /** Seconds; the beat lasts max(min, voice + pad). */
  min?: number;
  pad?: number;
  voice?: boolean;
  dark?: boolean;
  el: React.ReactNode;
};

export const SECTIONS = ['Project & Team', 'The Problem', 'Challenges', 'Our Solution', 'Workflow', 'Live Demo', 'Results & Outcomes', 'Conclusion'];

// ---------------------------------------------------------------------------
// Shared little visuals
// ---------------------------------------------------------------------------
const SectionCard: React.FC<{ n: number }> = ({ n }) => {
  const f = useCurrentFrame();
  const line = interpolate(f, [4, 30], [0, 1], { ...clamp, easing: ease });
  return (
    <DarkBg>
      <Center gap={28}>
        <div style={{ fontFamily: mono, fontSize: 30, letterSpacing: 6, color: P[300], opacity: line }}>
          {String(n).padStart(2, '0')} / 08
        </div>
        <Kinetic dark text={SECTIONS[n - 1]} size={128} stagger={4} weight={700} />
        <div style={{ width: 360 * line, height: 3, background: P[300], borderRadius: 2 }} />
      </Center>
    </DarkBg>
  );
};

/** A small seat map; `pattern` decides colours of seats. */
const SeatMap: React.FC<{ rows: number; cols: number; color: (r: number, c: number) => string; delay?: number; size?: number; mark?: (r: number, c: number) => boolean }> = ({
  rows, cols, color, delay = 0, size = 58, mark,
}) => {
  const f = useCurrentFrame();
  return (
    <div style={{ display: 'grid', gridTemplateColumns: `repeat(${cols}, ${size}px)`, gap: 10, padding: 26, background: 'white', borderRadius: 22, boxShadow: '0 30px 70px rgba(13,39,49,0.14)' }}>
      {Array.from({ length: rows * cols }).map((_, k) => {
        const r = Math.floor(k / cols);
        const c = k % cols;
        const s = interpolate(f, [delay + (r + c) * 1.5, delay + (r + c) * 1.5 + 10], [0, 1], clamp);
        const m = mark?.(r, c);
        return (
          <div key={k} style={{
            width: size, height: size, borderRadius: 10, background: color(r, c), opacity: s, transform: `scale(${0.6 + 0.4 * s})`,
            boxShadow: m ? `0 0 0 4px ${RED}` : 'none',
          }} />
        );
      })}
    </div>
  );
};

const Pill: React.FC<{ children: React.ReactNode; i?: number; delay?: number; dark?: boolean; color?: string }> = ({ children, i = 0, delay = 0, dark, color }) => {
  const s = useIn(delay + i * 5);
  return (
    <div style={{
      opacity: s, transform: `translateY(${(1 - s) * 20}px)`, padding: '14px 28px', borderRadius: 999, fontSize: 30, fontWeight: 600,
      background: dark ? 'rgba(255,255,255,0.1)' : 'white', color: color ?? (dark ? 'white' : P[700]),
      border: `1px solid ${dark ? 'rgba(255,255,255,0.2)' : P[200]}`,
    }}>{children}</div>
  );
};

// ---------------------------------------------------------------------------
// 01 Project & team
// ---------------------------------------------------------------------------
const IntroLogo: React.FC = () => {
  const s = useIn(18);
  return (
    <DarkBg>
      <Center gap={30}>
        <LogoMark size={190} light />
        <div style={{ fontSize: 150, fontWeight: 700, letterSpacing: -4, opacity: s, transform: `translateY(${(1 - s) * 40}px)` }}>{project.title}</div>
        <div style={{ fontSize: 40, color: P[200], opacity: useIn(30), fontWeight: 500 }}>{project.subtitle}</div>
      </Center>
    </DarkBg>
  );
};

const Avatar: React.FC<{ p: Person; size: number; ring?: string }> = ({ p, size, ring = P[300] }) => {
  const initials = p.name.replace(/^(Dr|Prof|Mr|Ms|Mrs)\.?\s+/i, '').split(/\s+/).map((w) => w[0]).slice(0, 2).join('').toUpperCase();
  return p.photo ? (
    <Img src={staticFile(`team/${p.photo}`)} style={{ width: size, height: size, borderRadius: '50%', objectFit: 'cover', border: `4px solid ${ring}` }} />
  ) : (
    <div style={{ width: size, height: size, borderRadius: '50%', background: `linear-gradient(135deg, ${P[400]}, ${P[700]})`, border: `4px solid ${ring}`,
      display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'white', fontSize: size * 0.36, fontWeight: 600 }}>{initials}</div>
  );
};

const IntroTeam: React.FC = () => {
  const head = useIn(0);
  const m = useIn(30);
  return (
    <LightBg>
      <AbsoluteFill style={{ padding: '90px 110px', flexDirection: 'column', gap: 48 }}>
        <div style={{ opacity: head, transform: `translateY(${(1 - head) * 20}px)` }}>
          <div style={{ fontFamily: mono, fontSize: 24, letterSpacing: 4, color: P[600], textTransform: 'uppercase' }}>{project.institution} · {project.year}</div>
          <div style={{ fontSize: 76, fontWeight: 700, letterSpacing: -2, marginTop: 10 }}>{project.title} <span style={{ color: P[500], fontWeight: 500 }}>— {project.subtitle}</span></div>
        </div>
        <div style={{ display: 'flex', gap: 60, alignItems: 'stretch' }}>
          <div style={{ flex: 1, display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 26 }}>
            {team.map((p, i) => {
              const s = useIn(8 + i * 6);
              return (
                <div key={i} style={{ display: 'flex', gap: 26, alignItems: 'center', background: 'white', borderRadius: 22, padding: '26px 30px', border: `1px solid ${P[100]}`,
                  boxShadow: '0 18px 40px rgba(13,39,49,0.08)', opacity: s, transform: `translateY(${(1 - s) * 40}px)` }}>
                  <Avatar p={p} size={104} />
                  <div>
                    <div style={{ fontSize: 36, fontWeight: 600 }}>{p.name}</div>
                    <div style={{ fontSize: 25, color: P[600], marginTop: 4 }}>{p.role}</div>
                    {p.id && <div style={{ fontFamily: mono, fontSize: 21, color: MUTED, marginTop: 6 }}>{p.id}</div>}
                  </div>
                </div>
              );
            })}
          </div>
          <div style={{ width: 470, borderRadius: 26, padding: 40, background: `linear-gradient(160deg, ${P[700]}, ${P[950]})`, color: 'white', display: 'flex', flexDirection: 'column',
            alignItems: 'center', justifyContent: 'center', gap: 22, opacity: m, transform: `translateX(${(1 - m) * 60}px)` }}>
            <div style={{ fontFamily: mono, fontSize: 22, letterSpacing: 4, color: P[200], textTransform: 'uppercase' }}>Guided by</div>
            <Avatar p={mentor} size={210} ring="white" />
            <div style={{ fontSize: 40, fontWeight: 600, textAlign: 'center' }}>{mentor.name}</div>
            <div style={{ fontSize: 26, color: P[200] }}>{mentor.role}{mentor.id ? ` · ${mentor.id}` : ''}</div>
          </div>
        </div>
      </AbsoluteFill>
    </LightBg>
  );
};

// ---------------------------------------------------------------------------
// 02 Problem
// ---------------------------------------------------------------------------
const P3Stats: React.FC = () => {
  const items: [number, string, string][] = [[10000, '+', 'students'], [300, '+', 'quizzes'], [40, '+', 'exam rooms'], [1, '', 'exam week']];
  return (
    <LightBg>
      <SectionTag n="02" label="The Problem" />
      <Center gap={70}>
        <Kinetic text="One university. *Same* exam week." size={70} />
        <div style={{ display: 'flex', gap: 40 }}>
          {items.map(([n, suf, label], i) => {
            const s = useIn(14 + i * 8);
            return (
              <div key={i} style={{ width: 360, padding: '40px 20px', borderRadius: 26, background: 'white', border: `1px solid ${P[100]}`, textAlign: 'center',
                boxShadow: '0 24px 60px rgba(13,39,49,0.1)', opacity: s, transform: `translateY(${(1 - s) * 50}px)` }}>
                <div style={{ fontSize: 100, fontWeight: 700, color: P[500], letterSpacing: -3 }}><Counter to={n} suffix={suf} delay={14 + i * 8} /></div>
                <div style={{ fontSize: 32, color: MUTED, marginTop: 6 }}>{label}</div>
              </div>
            );
          })}
        </div>
      </Center>
    </LightBg>
  );
};

const P4People: React.FC = () => {
  const people = [
    ['AD', 'Exam cell admins', 'Juggle rooms, approvals and last-minute changes.'],
    ['FA', 'Faculty', 'Chase dates, rooms and invigilation duties.'],
    ['IN', 'Invigilators', 'Mark attendance on paper, report incidents by phone.'],
    ['ST', 'Students', 'Discover their room and seat at the last minute.'],
  ];
  return (
    <LightBg>
      <SectionTag n="02" label="Who faces it" />
      <Center gap={60}>
        <Kinetic text="The pain is *shared.*" size={76} />
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 28 }}>
          {people.map(([ic, t, b], i) => <Card key={i} i={i} delay={30 + i * 34} icon={ic} title={t} body={b} width={720} />)}
        </div>
      </Center>
    </LightBg>
  );
};

const P5Clash: React.FC = () => {
  const s1 = useIn(10);
  const s2 = useIn(60);
  const f = useCurrentFrame();
  const pulse = 0.6 + 0.4 * Math.abs(Math.sin(f / 8));
  const sameBatch = (r: number, c: number) => (r * 6 + c) % 2 === 0 ? P[500] : P[300];
  return (
    <LightBg>
      <SectionTag n="02" label="What goes wrong" />
      <AbsoluteFill style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 90 }}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 26, opacity: s1, transform: `translateX(${(1 - s1) * -60}px)` }}>
          {[['10:00 – 11:30', 'DBMS Mid-Semester'], ['10:00 – 11:00', 'OS Unit Test']].map(([t, n], i) => (
            <div key={i} style={{ width: 640, padding: '26px 32px', borderRadius: 20, background: 'white', borderLeft: `8px solid ${RED}`, boxShadow: '0 20px 50px rgba(13,39,49,0.1)' }}>
              <div style={{ fontFamily: mono, fontSize: 26, color: RED }}>{t} · Mon 14 Dec</div>
              <div style={{ fontSize: 40, fontWeight: 600, marginTop: 6 }}>{n}</div>
              <div style={{ fontSize: 24, color: MUTED, marginTop: 4 }}>Student 23CSEA001</div>
            </div>
          ))}
          <div style={{ fontSize: 34, fontWeight: 700, color: RED, opacity: pulse }}>⚠ Two exams. Same time.</div>
        </div>
        <div style={{ opacity: s2, transform: `scale(${0.9 + 0.1 * s2})`, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 20 }}>
          <SeatMap rows={4} cols={6} delay={60} color={() => P[500]} mark={(r, c) => r === 1 && (c === 2 || c === 3)} />
          <div style={{ fontSize: 30, fontWeight: 600, color: INK }}>Same subject, side by side</div>
        </div>
      </AbsoluteFill>
    </LightBg>
  );
};

// ---------------------------------------------------------------------------
// 03 Challenges
// ---------------------------------------------------------------------------
const C2Tech: React.FC = () => {
  const items = [
    ['01', 'Conflict detection', 'Students, rooms and invigilators across overlapping times.'],
    ['02', 'Shared rooms', 'Several sessions in one room — never one seat too many.'],
    ['03', 'Constraint seating', 'Keep same-subject and same-batch students apart.'],
    ['04', 'Concurrency', 'Two admins, one room, the same second.'],
    ['05', 'Scale', 'From 10,000 to 100,000+ students.'],
  ];
  const step = 92;
  return (
    <LightBg>
      <SectionTag n="03" label="Technical challenges" />
      <AbsoluteFill style={{ padding: '150px 120px', flexDirection: 'row', gap: 80, alignItems: 'center' }}>
        <div style={{ width: 520 }}>
          <Eyebrow>Technical</Eyebrow>
          <div style={{ marginTop: 24 }}><Kinetic text="Hard *problems* hiding in a timetable." size={72} align="left" maxWidth={520} /></div>
        </div>
        <div style={{ flex: 1, display: 'grid', gridTemplateColumns: '1fr', gap: 18 }}>
          {items.map(([n, t, b], i) => <Card key={i} i={0} delay={20 + i * step} icon={n} title={t} body={b} width={1060} />)}
        </div>
      </AbsoluteFill>
    </LightBg>
  );
};

const C3Practical: React.FC = () => {
  const items = ['Detained students', 'Rooms under maintenance', 'Rescheduled sessions', 'Withdrawn approvals', 'Everyone notified — instantly'];
  return (
    <DarkBg>
      <SectionTag n="03" label="Practical challenges" dark />
      <Center gap={60}>
        <Kinetic dark text="Real exams *keep changing.*" size={88} />
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 22, justifyContent: 'center', maxWidth: 1400 }}>
          {items.map((t, i) => <Pill key={i} i={i} delay={40} dark>{t}</Pill>)}
        </div>
      </Center>
    </DarkBg>
  );
};

// ---------------------------------------------------------------------------
// 04 Solution
// ---------------------------------------------------------------------------
const S1Reveal: React.FC = () => {
  const s = useIn(4);
  return (
    <DarkBg>
      <Center gap={34}>
        <div style={{ fontSize: 44, color: P[200], opacity: s }}>So we built</div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 36, transform: `scale(${0.85 + 0.15 * s})`, opacity: s }}>
          <LogoMark size={150} light />
          <div style={{ fontSize: 150, fontWeight: 700, letterSpacing: -4 }}>Exam-Sync</div>
        </div>
      </Center>
    </DarkBg>
  );
};

const S2Approach: React.FC = () => {
  const steps = ['Quiz', 'Approval', 'Session', 'Rooms', 'Seating', 'Exam day'];
  const f = useCurrentFrame();
  return (
    <LightBg>
      <SectionTag n="04" label="Approach" />
      <Center gap={70}>
        <Kinetic text="From a faculty member's *quiz* / to a confirmed *seat* for every student." size={70} />
        <div style={{ display: 'flex', alignItems: 'center', gap: 0 }}>
          {steps.map((s, i) => {
            const k = interpolate(f, [40 + i * 14, 54 + i * 14], [0, 1], clamp);
            return (
              <React.Fragment key={s}>
                <div style={{ padding: '18px 30px', borderRadius: 16, background: k > 0.5 ? P[500] : 'white', color: k > 0.5 ? 'white' : P[700], fontSize: 30, fontWeight: 600,
                  border: `2px solid ${P[300]}`, opacity: 0.3 + 0.7 * k, transform: `scale(${0.9 + 0.1 * k})` }}>{s}</div>
                {i < steps.length - 1 && <div style={{ width: 60, height: 3, background: P[300], transformOrigin: 'left', transform: `scaleX(${interpolate(f, [54 + i * 14, 62 + i * 14], [0, 1], clamp)})` }} />}
              </React.Fragment>
            );
          })}
        </div>
        <div style={{ fontSize: 34, color: MUTED, opacity: useIn(150) }}>Every rule enforced by the <b style={{ color: P[600] }}>server</b> — not by memory.</div>
      </Center>
    </LightBg>
  );
};

const Box: React.FC<{ x: number; y: number; w: number; h: number; title: string; sub?: string; delay: number; tone?: 'teal' | 'dark' | 'light' }> = ({ x, y, w, h, title, sub, delay, tone = 'light' }) => {
  const s = useIn(delay);
  const bg = tone === 'teal' ? P[500] : tone === 'dark' ? P[900] : 'white';
  const fg = tone === 'light' ? INK : 'white';
  return (
    <div style={{ position: 'absolute', left: x, top: y, width: w, height: h, borderRadius: 20, background: bg, color: fg, border: tone === 'light' ? `2px solid ${P[200]}` : 'none',
      boxShadow: '0 20px 50px rgba(13,39,49,0.14)', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', textAlign: 'center',
      opacity: s, transform: `translateY(${(1 - s) * 30}px) scale(${0.94 + 0.06 * s})` }}>
      <div style={{ fontSize: 34, fontWeight: 700 }}>{title}</div>
      {sub && <div style={{ fontSize: 22, marginTop: 6, opacity: 0.8, padding: '0 16px' }}>{sub}</div>}
    </div>
  );
};

const Arrow: React.FC<{ x1: number; y1: number; x2: number; y2: number; delay: number; label?: string; dashed?: boolean }> = ({ x1, y1, x2, y2, delay, label, dashed }) => {
  const f = useCurrentFrame();
  const k = interpolate(f, [delay, delay + 18], [0, 1], { ...clamp, easing: ease });
  const len = Math.hypot(x2 - x1, y2 - y1);
  const flow = (f * 2) % 40;
  return (
    <>
      <svg style={{ position: 'absolute', left: 0, top: 0, overflow: 'visible' }} width={1920} height={1080}>
        <defs>
          <marker id={`ah${delay}`} markerWidth="12" markerHeight="12" refX="9" refY="6" orient="auto">
            <path d="M0,0 L12,6 L0,12 z" fill={P[500]} opacity={k} />
          </marker>
        </defs>
        <line x1={x1} y1={y1} x2={x1 + (x2 - x1) * k} y2={y1 + (y2 - y1) * k} stroke={P[500]} strokeWidth={4}
          strokeDasharray={dashed ? '10 10' : `${len}`} strokeDashoffset={dashed ? -flow : 0} markerEnd={`url(#ah${delay})`} />
      </svg>
      {label && (
        <div style={{ position: 'absolute', left: (x1 + x2) / 2 - 62, top: (y1 + y2) / 2 - 58, fontFamily: mono, fontSize: 20, color: P[700], opacity: k,
          background: 'rgba(255,255,255,0.9)', padding: '4px 10px', borderRadius: 8 }}>{label}</div>
      )}
    </>
  );
};

const S3Arch: React.FC = () => {
  const { fps } = useVideoConfig();
  const t = (s: number) => Math.round(s * fps);
  return (
    <LightBg>
      <SectionTag n="04" label="System architecture" />
      <AbsoluteFill>
        {/* clients */}
        <Box x={120} y={170} w={330} h={120} title="Admin" sub="exam cell" delay={t(0.3)} />
        <Box x={120} y={320} w={330} h={120} title="Faculty" sub="quizzes · sessions" delay={t(0.5)} />
        <Box x={120} y={470} w={330} h={120} title="Invigilator" sub="attendance · incidents" delay={t(0.7)} />
        <Box x={120} y={620} w={330} h={120} title="Student" sub="schedule · seat" delay={t(0.9)} />
        <Box x={560} y={330} w={360} h={250} title="Next.js 14" sub="Web app · React Query · Tailwind" delay={t(1.2)} tone="teal" />
        <Arrow x1={450} y1={455} x2={555} y2={455} delay={t(1.3)} />
        <Box x={1050} y={280} w={400} h={350} title="NestJS API" sub="Auth & RBAC · Conflict engine · Room holds · Audit" delay={t(2.4)} tone="dark" />
        <Arrow x1={920} y1={455} x2={1045} y2={455} delay={t(2.6)} label="REST + JWT" />
        <Box x={1560} y={170} w={300} h={170} title="PostgreSQL" sub="via Prisma · constraints" delay={t(4.6)} />
        <Arrow x1={1450} y1={360} x2={1555} y2={265} delay={t(4.8)} />
        <Box x={1560} y={560} w={300} h={150} title="Redis" sub="BullMQ queues" delay={t(9.5)} />
        <Arrow x1={1450} y1={560} x2={1555} y2={630} delay={t(9.7)} dashed />
        {/* workers */}
        <Box x={1050} y={800} w={250} h={120} title="Seating" sub="worker" delay={t(11.5)} tone="teal" />
        <Box x={1330} y={800} w={250} h={120} title="Notify" sub="worker" delay={t(12.3)} tone="teal" />
        <Box x={1610} y={800} w={250} h={120} title="Export" sub="worker" delay={t(13.1)} tone="teal" />
        <Arrow x1={1710} y1={710} x2={1710} y2={795} delay={t(11.3)} dashed />
        <div style={{ position: 'absolute', left: 120, top: 830, fontSize: 30, color: MUTED, maxWidth: 820, opacity: useIn(t(5.5)) }}>
          <b style={{ color: INK }}>One source of truth.</b> Critical rules are guarded by database constraints and transactions, not just the UI.
        </div>
      </AbsoluteFill>
    </LightBg>
  );
};

const S4Stack: React.FC = () => {
  const stack = [
    ['TS', 'TypeScript', 'end to end'], ['N', 'Next.js 14', 'web app'], ['RQ', 'React Query', 'data layer'], ['TW', 'Tailwind', 'design system'],
    ['NE', 'NestJS', 'modular API'], ['PR', 'Prisma', 'ORM + migrations'], ['PG', 'PostgreSQL', 'database'], ['RD', 'Redis', 'cache + queues'],
    ['BQ', 'BullMQ', 'workers'], ['DK', 'Docker', 'containers'], ['RE', 'Render', 'API hosting'], ['VC', 'Vercel', 'web hosting'],
  ];
  return (
    <LightBg>
      <SectionTag n="04" label="Tech stack" />
      <Center gap={50}>
        <Kinetic text="Built with a *modern,* typed stack." size={68} />
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 22 }}>
          {stack.map(([ic, t, b], i) => <Card key={i} i={i} delay={12} icon={ic} title={t} body={b} width={390} />)}
        </div>
      </Center>
    </LightBg>
  );
};

const S5Features: React.FC = () => {
  const { fps } = useVideoConfig();
  const feats = [
    ['01', 'Quiz approval workflow', 'Submit, approve, reject with a reason.'],
    ['02', 'Combined sessions', 'Many subjects, batches and faculty — one session.'],
    ['03', 'Smart room allocation', 'Capacity-aware, shared safely across sessions.'],
    ['04', 'Anti-cheating seating', 'Alternate-subject, random and sequential strategies.'],
    ['05', 'Live invigilation', 'Tap-to-mark attendance on a seat map; incidents.'],
    ['06', 'Notifications & audit', 'Everyone informed, every action recorded.'],
  ];
  const at = [0.2, 2.4, 5.0, 8.6, 11.3, 15.2];
  return (
    <LightBg>
      <SectionTag n="04" label="Key features" />
      <Center gap={50}>
        <Kinetic text="Everything an exam cell needs, *in one place.*" size={64} />
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 24 }}>
          {feats.map(([ic, t, b], i) => <Card key={i} i={0} delay={Math.round(at[i] * fps)} icon={ic} title={t} body={b} width={540} />)}
        </div>
      </Center>
    </LightBg>
  );
};

const S6Innov: React.FC = () => {
  const { fps } = useVideoConfig();
  const items = [
    ['Conflict engine', 'Blocks student, room and invigilator clashes before anything is saved.', 2.4],
    ['Seat-level room holds', 'Shared rooms are split by real seats — never overbooked.', 6.6],
    ['Seating quality score', 'Shows how well each plan keeps neighbours apart.', 9.6],
  ] as const;
  return (
    <DarkBg>
      <SectionTag n="04" label="Innovations" dark />
      <Center gap={60}>
        <Kinetic dark text="What makes it *different.*" size={84} />
        <div style={{ display: 'flex', gap: 30 }}>
          {items.map(([t, b, s], i) => <Card key={i} i={0} delay={Math.round(s * fps)} dark icon={`0${i + 1}`} title={t} body={b} width={520} />)}
        </div>
      </Center>
    </DarkBg>
  );
};

// ---------------------------------------------------------------------------
// 05 Workflow
// ---------------------------------------------------------------------------
const W1Flow: React.FC = () => {
  const { fps } = useVideoConfig();
  const f = useCurrentFrame();
  const steps: [string, string, number][] = [
    ['Quiz created', 'Faculty', 2.2], ['Admin approval', 'Admin', 3.6], ['Exam session', 'Faculty', 5.4], ['Students assigned', 'Faculty', 6.6],
    ['Rooms allocated', 'Admin', 8.0], ['Seating generated', 'Engine', 9.4], ['Invigilators assigned', 'Faculty', 11.2], ['Finalized', 'Faculty', 12.6],
    ['Students notified', 'System', 13.8], ['Exam live', 'Invigilator', 16.0], ['Completed & reports', 'Admin', 19.4],
  ];
  // snake layout: 2 rows
  const pos = (i: number) => {
    const row = i < 6 ? 0 : 1;
    const col = row === 0 ? i : 10 - i;
    return { x: 120 + col * 290, y: row === 0 ? 300 : 640 };
  };
  return (
    <LightBg>
      <SectionTag n="05" label="End-to-end workflow" />
      <AbsoluteFill>
        <div style={{ position: 'absolute', top: 130, width: '100%', display: 'flex', justifyContent: 'center' }}>
          <Kinetic text="From *quiz* to *results* — one guided flow." size={60} />
        </div>
        <svg width={1920} height={1080} style={{ position: 'absolute' }}>
          {steps.slice(0, -1).map((_, i) => {
            const a = pos(i), b = pos(i + 1);
            const k = interpolate(f, [steps[i + 1][2] * fps - 10, steps[i + 1][2] * fps], [0, 1], clamp);
            const ax = a.x + 120, ay = a.y + 70, bx = b.x + 120, by = b.y + 70;
            return <line key={i} x1={ax} y1={ay} x2={ax + (bx - ax) * k} y2={ay + (by - ay) * k} stroke={P[400]} strokeWidth={4} strokeDasharray="8 8" strokeDashoffset={-f} />;
          })}
        </svg>
        {steps.map(([t, who, s], i) => {
          const { x, y } = pos(i);
          const k = useIn(Math.round(s * fps));
          const live = i === 9;
          return (
            <div key={i} style={{ position: 'absolute', left: x, top: y, width: 240, height: 140, borderRadius: 20, padding: '18px 20px',
              background: live ? P[500] : 'white', color: live ? 'white' : INK, border: `2px solid ${live ? P[500] : P[200]}`,
              boxShadow: '0 18px 40px rgba(13,39,49,0.12)', opacity: k, transform: `scale(${0.8 + 0.2 * k})` }}>
              <div style={{ fontFamily: mono, fontSize: 20, color: live ? P[100] : P[600] }}>{String(i + 1).padStart(2, '0')} · {who}</div>
              <div style={{ fontSize: 30, fontWeight: 600, marginTop: 8, lineHeight: 1.15 }}>{t}</div>
            </div>
          );
        })}
      </AbsoluteFill>
    </LightBg>
  );
};

// ---------------------------------------------------------------------------
// 06 Demo shots
// ---------------------------------------------------------------------------
const Demo: React.FC<{ src: string; step: string; title: string; from?: { x: number; y: number; scale: number }; to?: { x: number; y: number; scale: number }; aspect?: number; width?: number }> = ({
  src, step, title, from, to, aspect, width = 1560,
}) => (
  <LightBg>
    <SectionTag n="06" label="Live demo" />
    <Wordmark />
    <AbsoluteFill style={{ alignItems: 'center', justifyContent: 'center', paddingTop: 10 }}>
      <Shot src={src} from={from} to={to} aspect={aspect} width={width} />
    </AbsoluteFill>
    <div style={{ position: 'absolute', left: 0, right: 0, bottom: 44, display: 'flex', justifyContent: 'center' }}>
      <Caption step={step} title={title} />
    </div>
  </LightBg>
);

// ---------------------------------------------------------------------------
// 07 Results
// ---------------------------------------------------------------------------
const R1Tests: React.FC = () => {
  const rows: [string, number][] = [['API unit tests', 885], ['End-to-end API tests', 343], ['Web app tests', 311], ['Domain-logic tests', 94]];
  const max = 885;
  return (
    <LightBg>
      <SectionTag n="07" label="Results" />
      <AbsoluteFill style={{ padding: '170px 140px', flexDirection: 'row', gap: 100, alignItems: 'center' }}>
        <div style={{ width: 640 }}>
          <Eyebrow>Automated tests</Eyebrow>
          <div style={{ fontSize: 210, fontWeight: 700, color: P[500], letterSpacing: -8, lineHeight: 1 }}><Counter to={1633} delay={10} dur={60} /></div>
          <div style={{ fontSize: 40, color: MUTED, marginTop: 12 }}>tests, all passing</div>
        </div>
        <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 34 }}>
          {rows.map(([l, n], i) => {
            const s = useIn(30 + i * 12);
            return (
              <div key={l}>
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 30, fontWeight: 600, marginBottom: 10 }}>
                  <span>{l}</span><span style={{ fontFamily: mono, color: P[600] }}><Counter to={n} delay={30 + i * 12} /></span>
                </div>
                <div style={{ height: 22, borderRadius: 11, background: P[100] }}>
                  <div style={{ height: 22, borderRadius: 11, width: `${(n / max) * 100 * s}%`, background: `linear-gradient(90deg, ${P[400]}, ${P[600]})` }} />
                </div>
              </div>
            );
          })}
        </div>
      </AbsoluteFill>
    </LightBg>
  );
};

const R2Scenarios: React.FC = () => {
  const f = useCurrentFrame();
  const done = Math.round(interpolate(f, [10, 90], [0, 328], { ...clamp, easing: ease }));
  return (
    <DarkBg>
      <SectionTag n="07" label="Scenario testing" dark />
      <Center gap={40}>
        <div style={{ fontSize: 200, fontWeight: 700, letterSpacing: -6 }}>{done}<span style={{ color: P[300] }}>/328</span></div>
        <div style={{ fontSize: 42, color: P[100] }}>real-world scenario checks passed</div>
        <div style={{ display: 'flex', gap: 18, marginTop: 20 }}>
          {['Combined sessions', 'Shared rooms', 'Detained students', 'Live exams'].map((t, i) => <Pill key={t} i={i} delay={70} dark>✓ {t}</Pill>)}
        </div>
      </Center>
    </DarkBg>
  );
};

const R3Seating: React.FC = () => {
  const { fps } = useVideoConfig();
  const seq = (r: number, c: number) => (r < 2 ? P[500] : '#e0a43a');
  const alt = (r: number, c: number) => ((r + c) % 2 === 0 ? P[500] : '#e0a43a');
  const bar = (pct: number, delay: number, color: string) => {
    const s = useIn(delay);
    return <div style={{ height: 26, width: 520 * (pct / 100) * s, background: color, borderRadius: 13 }} />;
  };
  return (
    <LightBg>
      <SectionTag n="07" label="Seating quality" />
      <AbsoluteFill style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 120 }}>
        {[
          ['Sequential', seq, '14 of 15', 93, 0.2, RED],
          ['Alternate subject', alt, '4 of 14', 29, 5.0, GREEN],
        ].map(([name, fn, txt, pct, at, col], i) => (
          <div key={i} style={{ display: 'flex', flexDirection: 'column', gap: 26, alignItems: 'flex-start', opacity: useIn(Math.round((at as number) * fps)) }}>
            <div style={{ fontSize: 46, fontWeight: 700 }}>{name as string}</div>
            <SeatMap rows={4} cols={6} size={64} delay={Math.round((at as number) * fps)} color={fn as (r: number, c: number) => string} />
            <div style={{ fontSize: 30, color: MUTED }}>Neighbouring pairs sharing a subject</div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 20 }}>
              {bar(pct as number, Math.round((at as number) * fps) + 20, col as string)}
              <span style={{ fontFamily: mono, fontSize: 34, fontWeight: 600, color: col as string }}>{txt as string}</span>
            </div>
          </div>
        ))}
      </AbsoluteFill>
      <div style={{ position: 'absolute', bottom: 70, width: '100%', textAlign: 'center', fontSize: 44, fontWeight: 700, color: P[600], opacity: useIn(Math.round(10 * fps)) }}>
        ≈ 70% fewer same-subject neighbours
      </div>
      <div style={{ position: 'absolute', bottom: 30, width: '100%', textAlign: 'center', fontSize: 20, color: MUTED, opacity: useIn(Math.round(10 * fps)) }}>
        Measured on Exam-Sync's own seating engine with a mixed two-subject roster.
      </div>
    </LightBg>
  );
};

const R4Impact: React.FC = () => {
  const items = [['0', 'double-booked seats'], ['0', 'student clashes let through'], ['10', 'guided steps, draft to completed']];
  return (
    <LightBg>
      <SectionTag n="07" label="Real-world impact" />
      <Center gap={70}>
        <Kinetic text="From days of spreadsheets / to a *guided flow.*" size={76} delay={90} />
        <div style={{ display: 'flex', gap: 40 }}>
          {items.map(([n, l], i) => {
            const s = useIn(i * 30);
            return (
              <div key={i} style={{ width: 460, textAlign: 'center', opacity: s, transform: `translateY(${(1 - s) * 40}px)` }}>
                <div style={{ fontSize: 150, fontWeight: 700, color: P[500], letterSpacing: -4 }}>{n}</div>
                <div style={{ fontSize: 32, color: MUTED }}>{l}</div>
              </div>
            );
          })}
        </div>
      </Center>
    </LightBg>
  );
};

// ---------------------------------------------------------------------------
// 08 Conclusion
// ---------------------------------------------------------------------------
const K1: React.FC = () => (
  <LightBg>
    <SectionTag n="08" label="Key takeaways" />
    <Center gap={50}>
      <Kinetic text="From *guesswork* to a *system.*" size={96} />
      <div style={{ display: 'flex', gap: 22 }}>
        {['Every rule enforced', 'Every seat accounted for', 'Every person informed'].map((t, i) => <Pill key={t} i={i} delay={110 + i * 20}>{t}</Pill>)}
      </div>
    </Center>
  </LightBg>
);

const K2: React.FC = () => {
  const items = [['QR', 'QR-code attendance', 'Scan in at the door.'], ['M', 'Invigilator mobile app', 'Attendance offline-first.'],
    ['AI', 'Smart timetables', 'Suggested clash-free slots.'], ['ERP', 'ERP & LMS integration', 'Sync students and results.']];
  return (
    <LightBg>
      <SectionTag n="08" label="Future scope" />
      <Center gap={56}>
        <Kinetic text="What's *next.*" size={90} />
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 24 }}>
          {items.map(([ic, t, b], i) => <Card key={i} i={i} delay={24} icon={ic} title={t} body={b} width={700} />)}
        </div>
      </Center>
    </LightBg>
  );
};

const K3: React.FC = () => (
  <DarkBg>
    <SectionTag n="08" label="Acknowledgements" dark />
    <Center gap={40}>
      <Kinetic dark text="Thank you to our *mentor* / and our *department.*" size={80} />
      <div style={{ fontSize: 34, color: P[200], opacity: useIn(30) }}>{mentor.name} · {project.institution}</div>
    </Center>
  </DarkBg>
);

const K4: React.FC = () => {
  const s = useIn(16);
  return (
    <DarkBg black>
      <Center gap={30}>
        <LogoMark size={170} light />
        <div style={{ fontSize: 130, fontWeight: 700, letterSpacing: -4, opacity: s }}>Exam-Sync</div>
        <div style={{ fontSize: 44, color: P[200], opacity: useIn(30) }}>Exams, in sync.</div>
        <div style={{ fontSize: 28, color: P[300], opacity: useIn(50), marginTop: 30, fontFamily: mono }}>{team.map((t) => t.name).join('  ·  ')}</div>
      </Center>
    </DarkBg>
  );
};

// ---------------------------------------------------------------------------
// Beat list
// ---------------------------------------------------------------------------
const K = (text: string, opts: { dark?: boolean; n: string; label: string; size?: number }) => {
  const Bg = opts.dark ? DarkBg : LightBg;
  return (
    <Bg>
      <SectionTag n={opts.n} label={opts.label} dark={opts.dark} />
      <Center><Kinetic text={text} dark={opts.dark} size={opts.size ?? 92} /></Center>
    </Bg>
  );
};

const sec = (n: number): Beat => ({ id: `sec${n}`, section: n, voice: false, min: 2.2, el: <SectionCard n={n} /> });

export const beats: Beat[] = [
  // 01
  { id: 'intro_logo', section: 1, min: 4.5, el: <IntroLogo /> },
  { id: 'intro_team', section: 1, min: 8, el: <IntroTeam /> },
  // 02
  sec(2),
  { id: 'p1', section: 2, el: K('Every semester, *thousands* of students sit exams. / Each needs a *date,* a *room,* and a *seat.*', { n: '02', label: 'The Problem', size: 80 }) },
  { id: 'p2', section: 2, dark: true, el: K('Still planned on *spreadsheets,* / *paper registers* and *group chats.*', { n: '02', label: 'The Problem', dark: true, size: 84 }) },
  { id: 'p3', section: 2, el: <P3Stats /> },
  { id: 'p4', section: 2, el: <P4People /> },
  { id: 'p5', section: 2, el: <P5Clash /> },
  { id: 'p6', section: 2, dark: true, min: 8, el: K('Delayed results. Malpractice. / Lost *trust* in the exam itself.', { n: '02', label: 'Why it matters', dark: true, size: 88 }) },
  // 03
  sec(3),
  { id: 'c1', section: 3, el: K('Harder than it *looks.*', { n: '03', label: 'Challenges', size: 110 }) },
  { id: 'c2', section: 3, el: <C2Tech /> },
  { id: 'c3', section: 3, dark: true, el: <C3Practical /> },
  // 04
  sec(4),
  { id: 's1', section: 4, min: 3.2, dark: true, el: <S1Reveal /> },
  { id: 's2', section: 4, el: <S2Approach /> },
  { id: 's3', section: 4, el: <S3Arch />, pad: 2.5 },
  { id: 's4', section: 4, el: <S4Stack /> },
  { id: 's5', section: 4, el: <S5Features />, pad: 2.5 },
  { id: 's6', section: 4, dark: true, el: <S6Innov /> },
  // 05
  sec(5),
  { id: 'w1', section: 5, el: <W1Flow />, pad: 3 },
  // 06
  sec(6),
  { id: 'd1', section: 6, min: 5, el: <Demo src="z01_login.png" step="Login" title="Role-based sign in" from={{ x: 0.85, y: 0.5, scale: 1 }} to={{ x: 0.85, y: 0.5, scale: 1.35 }} /> },
  { id: 'd2', section: 6, min: 8, el: <Demo src="f02_quizzes.png" step="Faculty" title="Quizzes approved by the admin" from={{ x: 0.5, y: 0.2, scale: 1 }} to={{ x: 0.55, y: 0.2, scale: 1.4 }} /> },
  { id: 'd3', section: 6, min: 8, el: <Demo src="f05_s1_top.png" step="Session" title="Two subjects, one mid-semester session" from={{ x: 0.5, y: 0.3, scale: 1 }} to={{ x: 0.6, y: 0.4, scale: 1.35 }} /> },
  { id: 'd4', section: 6, min: 9, el: <Demo src="f10_conflict.png" step="Conflict" title="Clash blocked before it is saved" from={{ x: 0.5, y: 0.5, scale: 1 }} to={{ x: 0.55, y: 0.66, scale: 1.55 }} /> },
  { id: 'd5', section: 6, min: 8, el: <Demo src="f06_s1_rooms.png" step="Rooms" title="Capacity-aware room allocation" from={{ x: 0.5, y: 0.8, scale: 1 }} to={{ x: 0.6, y: 0.85, scale: 1.45 }} /> },
  { id: 'd6', section: 6, min: 8, el: <Demo src="f08_s1_seatgrid.png" step="Seating" title="Alternate-subject seat map + quality score" aspect={1250 / 2600} from={{ x: 0.3, y: 0.4, scale: 1 }} to={{ x: 0.2, y: 0.75, scale: 1.4 }} /> },
  { id: 'd7', section: 6, min: 7, el: <Demo src="s01_dashboard.png" step="Student" title="Exam, room and exact seat" from={{ x: 0.3, y: 0.2, scale: 1.1 }} to={{ x: 0.25, y: 0.3, scale: 1.6 }} /> },
  { id: 'd8', section: 6, min: 6, el: <Demo src="i01_duties.png" step="Invigilator" title="My invigilation duties" from={{ x: 0.5, y: 0.2, scale: 1 }} to={{ x: 0.6, y: 0.15, scale: 1.4 }} /> },
  { id: 'd9', section: 6, min: 9, el: <Demo src="i02_attendance.png" step="Attendance" title="Tap a seat to mark absent" from={{ x: 0.5, y: 0.55, scale: 1 }} to={{ x: 0.55, y: 0.5, scale: 1.4 }} /> },
  { id: 'd10', section: 6, min: 8, el: <Demo src="i03_incidents.png" step="Incident" title="Reported with severity, from the room" from={{ x: 0.4, y: 0.2, scale: 1 }} to={{ x: 0.5, y: 0.2, scale: 1.5 }} /> },
  { id: 'd11', section: 6, min: 8, el: <Demo src="a07_live.png" step="Admin" title="Every exam, live, on one screen" from={{ x: 0.5, y: 0.3, scale: 1 }} to={{ x: 0.75, y: 0.4, scale: 1.4 }} /> },
  { id: 'd12', section: 6, min: 7, el: <Demo src="a09_reports.png" step="Reports" title="Reports and a full audit trail" from={{ x: 0.3, y: 0.3, scale: 1 }} to={{ x: 0.35, y: 0.3, scale: 1.35 }} /> },
  // 07
  sec(7),
  { id: 'r1', section: 7, el: <R1Tests /> },
  { id: 'r2', section: 7, dark: true, el: <R2Scenarios /> },
  { id: 'r3', section: 7, el: <R3Seating />, pad: 2.5 },
  { id: 'r4', section: 7, el: <R4Impact /> },
  // 08
  sec(8),
  { id: 'k1', section: 8, el: <K1 /> },
  { id: 'k2', section: 8, el: <K2 /> },
  { id: 'k3', section: 8, dark: true, min: 6, el: <K3 /> },
  { id: 'k4', section: 8, min: 7, el: <K4 /> },
];
