'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { AlertTriangle, CheckCircle2, Circle, Clock, Siren, Timer } from 'lucide-react';
import { Button, ErrorState, SkeletonText, cn } from '@/components/ui';
import { INCIDENT_TYPE_OPTIONS } from '@/components/incident/IncidentForm';
import { examInstant, examWallClock, formatCountdown } from '@/lib/exam-clock';
import { formatTimeRange } from '@/lib/format-time';
import { mapError } from '@/lib/error-mapping';
import { useExamSessionLive } from '@/lib/queries/useExamSessionLive';
import type { ExamSessionDetail, IncidentSeverity, LiveAttendanceCounts, LiveIncident, LiveRoom } from '@/lib/queries/types';
import { SectionCard } from './SectionCard';
import { seatNameFromLabel } from '@/lib/seat-name';

const SEVERITY: Record<IncidentSeverity, { label: string; className: string }> = {
  LOW: { label: 'Low', className: 'bg-neutral-100 text-text-muted' },
  MEDIUM: { label: 'Medium', className: 'bg-warning-bg text-warning-text' },
  HIGH: { label: 'High', className: 'bg-danger-bg text-danger-text' },
  CRITICAL: { label: 'Critical', className: 'bg-danger-text text-white' },
};

const typeLabel = (type: string) => INCIDENT_TYPE_OPTIONS.find((o) => o.value === type)?.label ?? type;

function clock(iso: string): string {
  return new Date(iso).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', hour12: true, timeZone: 'Asia/Kolkata' });
}

export interface ExamDayLivePanelProps {
  session: ExamSessionDetail;
  readOnly: boolean;
  /** Start / complete open the detail view's own confirmation dialogs. */
  onStart: () => void;
  onComplete: () => void;
  startPending?: boolean;
  completePending?: boolean;
  /** When the start button unlocks (30 minutes before the exam). */
  earliestStart: Date | null;
}

/**
 * Exam day monitor, shown at the top of the session while it is ready to start or running: a countdown, Start /
 * Complete, attendance totals, one card per room (invigilator, attendance bar, incident count, Open room) and the
 * newest incidents. Before the start it is a checklist with "Start exam session". Polls while the exam runs.
 */
export function ExamDayLivePanel({ session, readOnly, onStart, onComplete, startPending, completePending, earliestStart }: ExamDayLivePanelProps) {
  const running = session.status === 'IN_PROGRESS';
  const liveQuery = useExamSessionLive(session.id, { poll: running });
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  const start = examInstant(session.sessionDate, session.startTime);
  const end = examInstant(session.sessionDate, session.endTime);
  const startTooEarly = !!earliestStart && now < earliestStart.getTime();
  const live = liveQuery.data;

  let countdown: { label: string; tone: 'dark' | 'warning' | 'muted' } | null = null;
  if (running && end) {
    countdown =
      now < end.getTime()
        ? { label: `Ends in ${formatCountdown(end.getTime() - now)}`, tone: 'dark' }
        : now - end.getTime() < 60 * 60_000
          ? { label: `Time up · ${formatCountdown(now - end.getTime())} over`, tone: 'warning' }
          : { label: `Was due to end ${examWallClock(end)}`, tone: 'warning' };
  } else if (!running && start) {
    countdown =
      now < start.getTime()
        ? { label: `Starts in ${formatCountdown(start.getTime() - now)}`, tone: 'muted' }
        : { label: 'Due to start', tone: 'warning' };
  }

  return (
    <section aria-label="Exam day" data-testid="exam-day-live" className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-surface p-4 shadow-sm">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-lg font-semibold text-text">{running ? 'Exam day — live' : 'Exam day — before start'}</h2>
          <span className="inline-flex items-center gap-1.5 rounded border border-border bg-neutral-50 px-2 py-1 tabular-nums text-xs text-text">
            <Clock size={13} aria-hidden="true" />
            {formatTimeRange(session.startTime, session.endTime)}
          </span>
          <span
            className={cn(
              'inline-flex items-center gap-1.5 rounded px-2 py-1 text-xs font-medium',
              running ? 'bg-success-bg text-success-text' : 'bg-info-bg text-info-text',
            )}
          >
            <span className={cn('h-1.5 w-1.5 rounded-full', running ? 'bg-success-text' : 'bg-info-text')} aria-hidden="true" />
            {running ? 'In progress' : 'Ready to start'}
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {countdown && (
            <span
              role="timer"
              aria-live="off"
              data-testid="exam-countdown"
              className={cn(
                'inline-flex h-9 items-center gap-2 rounded-md px-3 tabular-nums text-sm font-semibold',
                countdown.tone === 'dark' && 'bg-primary-900 text-white',
                countdown.tone === 'warning' && 'border border-warning-border bg-warning-bg text-warning-text',
                countdown.tone === 'muted' && 'border border-border bg-neutral-50 text-text',
              )}
            >
              <Timer size={15} aria-hidden="true" />
              {countdown.label}
            </span>
          )}
          {!readOnly && !running && (
            <>
              {startTooEarly && earliestStart && (
                <span className="text-xs text-text-muted" data-testid="start-opens-at">
                  Can be started from {examWallClock(earliestStart)} (30 minutes before the exam).
                </span>
              )}
              <Button onClick={onStart} loading={startPending} disabled={startTooEarly}>
                Start Exam Session
              </Button>
            </>
          )}
          {!readOnly && running && (
            <Button onClick={onComplete} loading={completePending} variant={end && now >= end.getTime() ? 'primary' : 'secondary'}>
              Complete Exam Session
            </Button>
          )}
        </div>
      </div>

      {liveQuery.isLoading && (
        <div className="rounded-xl border border-border bg-surface p-5">
          <SkeletonText lines={5} />
        </div>
      )}
      {liveQuery.isError && (
        <ErrorState title="Couldn't load the exam-day view" description={mapError(liveQuery.error).description} onRetry={() => liveQuery.refetch()} />
      )}

      {live && (
        <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_340px]">
          <div className="flex min-w-0 flex-col gap-3">
            {running ? (
              <Totals totals={live.totals} />
            ) : (
              <PreStartChecklist rooms={live.rooms} earliestStart={earliestStart} startTooEarly={startTooEarly} />
            )}
            <ul className="flex flex-col gap-3" aria-label="Rooms">
              {live.rooms.map((room) => (
                <RoomCard
                  key={room.roomId}
                  room={room}
                  running={running}
                  href={!readOnly && room.mine && running ? `/faculty/exam-sessions/${session.id}/attendance#room-${room.roomId}` : undefined}
                />
              ))}
            </ul>
          </div>
          <IncidentFeed incidents={live.incidents} readOnly={readOnly} canReport={running} sessionId={session.id} />
        </div>
      )}
    </section>
  );
}

function Totals({ totals }: { totals: LiveAttendanceCounts }) {
  const cells = [
    { label: 'Present', value: totals.present, className: 'text-success-text' },
    { label: 'Absent', value: totals.absent, className: 'text-danger-text' },
    // Attendance is Present/Absent only; "Late" appears just for older sessions that still have late marks.
    ...(totals.late > 0 ? [{ label: 'Late', value: totals.late, className: 'text-warning-text' }] : []),
    { label: 'Unmarked', value: totals.unmarked, suffix: ` / ${totals.seated}`, className: 'text-text' },
  ];
  return (
    <dl
      className={cn(
        'grid grid-cols-2 gap-4 rounded-xl border border-border bg-surface p-4 shadow-sm',
        cells.length === 4 ? 'sm:grid-cols-4' : 'sm:grid-cols-3',
      )}
      data-testid="attendance-totals"
    >
      {cells.map((c) => (
        <div key={c.label}>
          <dt className="text-2xs font-semibold uppercase tracking-wide text-text-muted">{c.label}</dt>
          <dd className={cn('tabular-nums text-2xl font-semibold', c.className)}>
            {c.value}
            {c.suffix && <span className="text-text">{c.suffix}</span>}
          </dd>
        </div>
      ))}
      {totals.other > 0 && <p className="col-span-full text-xs text-text-muted">{totals.other} excused, medical or other.</p>}
    </dl>
  );
}

function PreStartChecklist({ rooms, earliestStart, startTooEarly }: { rooms: LiveRoom[]; earliestStart: Date | null; startTooEarly: boolean }) {
  const seated = rooms.reduce((n, r) => n + r.seated, 0);
  const items = [
    { done: rooms.length > 0 && rooms.every((r) => r.seated > 0), text: `Seating finalized in every room (${seated} students seated)` },
    { done: rooms.length > 0 && rooms.every((r) => r.invigilators.length > 0), text: 'An invigilator assigned to every room' },
    {
      done: !startTooEarly,
      text: startTooEarly && earliestStart ? `Start opens at ${examWallClock(earliestStart)}` : 'Start window is open',
    },
  ];
  return (
    <SectionCard title="Before you start" aria-label="Pre-start checklist">
      <ul className="flex flex-col gap-2 text-sm" data-testid="pre-start-checklist">
        {items.map((item) => (
          <li key={item.text} className="flex items-center gap-2">
            {item.done ? (
              <CheckCircle2 size={16} className="text-success-text" aria-label="Done" />
            ) : (
              <Circle size={16} className="text-text-subtle" aria-label="Not yet" />
            )}
            <span className={item.done ? 'text-text' : 'text-text-muted'}>{item.text}</span>
          </li>
        ))}
      </ul>
      <p className="mt-3 text-xs text-text-muted">
        Starting lets invigilators mark attendance. Every seated student starts as Present when the invigilator opens the room.
      </p>
    </SectionCard>
  );
}

function RoomCard({ room, running, href }: { room: LiveRoom; running: boolean; href?: string }) {
  const lead = room.invigilators[0];
  const pct = (n: number) => (room.seated > 0 ? `${(n / room.seated) * 100}%` : '0%');
  const severity = room.incidents.highestOpenSeverity;
  return (
    <li className="rounded-xl border border-border bg-surface p-4 shadow-sm" data-testid={`live-room-${room.roomId}`}>
      <div className="flex flex-wrap items-center gap-3">
        <span className="rounded-md bg-primary-50 px-2 py-1 tabular-nums text-sm font-semibold text-primary-800">{room.roomNumber}</span>
        <span className="min-w-0 flex-1 truncate text-sm text-text">
          <span className="text-text-muted">Invigilator: </span>
          {lead ? (
            <span className="font-medium">
              {lead.name}
              {room.invigilators.length > 1 && <span className="font-normal text-text-muted"> +{room.invigilators.length - 1}</span>}
            </span>
          ) : (
            <span className="text-warning-text">none assigned</span>
          )}
        </span>
        <span
          className={cn(
            'inline-flex items-center gap-1 rounded px-2 py-1 text-xs font-medium',
            room.incidents.open === 0
              ? 'bg-neutral-100 text-text-muted'
              : severity === 'HIGH' || severity === 'CRITICAL'
                ? 'bg-danger-bg text-danger-text'
                : 'bg-warning-bg text-warning-text',
          )}
          data-testid="room-incidents"
        >
          {room.incidents.open > 0 && <AlertTriangle size={12} aria-hidden="true" />}
          {room.incidents.open > 0
            ? `${room.incidents.open} open incident${room.incidents.open === 1 ? '' : 's'}`
            : `${room.incidents.total} incident${room.incidents.total === 1 ? '' : 's'}`}
        </span>
        {href && (
          <Link
            href={href}
            className="inline-flex h-8 items-center rounded-md bg-primary-800 px-3 text-xs font-semibold text-white hover:bg-primary-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500"
            aria-label={`Open room ${room.roomNumber}`}
          >
            Open room
          </Link>
        )}
      </div>
      <div
        className="mt-3 flex h-2 w-full overflow-hidden rounded-full bg-neutral-200"
        role="img"
        aria-label={`${room.roomNumber}: ${room.present} present, ${room.absent} absent,${room.late > 0 ? ` ${room.late} late,` : ''} ${room.unmarked} unmarked of ${room.seated}`}
      >
        <span className="h-full bg-success-text" style={{ width: pct(room.present) }} />
        <span className="h-full bg-danger-text" style={{ width: pct(room.absent) }} />
        <span className="h-full bg-warning-text" style={{ width: pct(room.late) }} />
        <span className="h-full bg-info-text" style={{ width: pct(room.other) }} />
      </div>
      <p className="mt-2 tabular-nums text-xs text-text-muted" data-testid="room-attendance-line">
        {running ? (
          <>
            Present {room.present} · Absent {room.absent}
            {room.late > 0 && ` · Late ${room.late}`}
            {room.other > 0 && ` · Other ${room.other}`} · Unmarked {room.unmarked} / {room.seated}
          </>
        ) : (
          <>
            {room.seated} seated · {room.building} · Floor {room.floor}
          </>
        )}
      </p>
    </li>
  );
}

function IncidentFeed({
  incidents,
  readOnly,
  canReport,
  sessionId,
}: {
  incidents: LiveIncident[];
  readOnly: boolean;
  canReport: boolean;
  sessionId: string;
}) {
  return (
    <SectionCard
      title="Live incident feed"
      className="self-start"
      aside={
        !readOnly && canReport ? (
          <Link
            href={`/faculty/incidents/new?session=${sessionId}`}
            className="inline-flex h-8 items-center gap-1.5 rounded-md bg-danger-text px-3 text-xs font-semibold text-white hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500"
          >
            <Siren size={14} aria-hidden="true" />
            Report incident
          </Link>
        ) : undefined
      }
    >
      {incidents.length === 0 ? (
        <p className="text-sm text-text-muted">No incidents reported{readOnly ? '' : ' by you'} for this exam.</p>
      ) : (
        <ul className="flex flex-col gap-3" aria-label="Incidents">
          {incidents.map((i) => (
            <li key={i.id} className="rounded-lg border border-border bg-neutral-50 p-3 text-sm">
              <div className="flex items-start justify-between gap-2">
                <span className={cn('rounded px-1.5 py-0.5 text-2xs font-semibold', SEVERITY[i.severity].className)}>
                  {SEVERITY[i.severity].label} · {typeLabel(i.type)}
                </span>
                <time className="shrink-0 tabular-nums text-xs text-text-muted" dateTime={i.createdAt}>
                  {clock(i.createdAt)}
                </time>
              </div>
              {(i.studentLabel || i.roomNumber) && (
                <p className="mt-2 tabular-nums text-xs text-text">
                  {i.studentLabel && <span className="font-semibold">{i.studentLabel}</span>}
                  {i.studentLabel && i.roomNumber && ' · '}
                  {i.roomNumber && `Room ${i.roomNumber}${i.seatLabel ? ` · ${seatNameFromLabel(i.seatLabel)}` : ''}`}
                </p>
              )}
              <p className="mt-1 text-xs text-text-muted">Reported by {i.reportedBy}</p>
            </li>
          ))}
        </ul>
      )}
    </SectionCard>
  );
}
