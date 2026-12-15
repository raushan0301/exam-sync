'use client';

import { useState, type ReactNode } from 'react';
import { Check, Circle, Clock3, Mail } from 'lucide-react';
import { cn } from '@/components/ui';
import type { ExamSessionDetail, ExamSessionOverview } from '@/lib/queries/types';

/** Order of the forward statuses, to tell whether students have been notified yet. */
const STATUS_ORDER = [
  'DRAFT',
  'ASSIGNING_STUDENTS',
  'ROOM_ALLOCATION',
  'SEATING_GENERATION',
  'READY_FOR_FINALIZATION',
  'FINALIZED',
  'NOTIFIED',
  'IN_PROGRESS',
  'COMPLETED',
] as const;

/** Short room name for lists and sentences — the room number alone ("A-101"); the building shows on the room card. */
export function roomLabel(room: { building: string; roomNumber: string }): string {
  return room.roomNumber;
}

const ACTIVITY_PREVIEW = 5;

export interface SessionFacts {
  students: number;
  detained: number;
  seats: number;
  roomCount: number;
  seatedRooms: number;
  unseatedRoomLabels: string[];
  finalizedRooms: number;
  coveredRooms: number;
  uncoveredRoomLabels: string[];
  plans: number;
}

/** The numbers every part of the command centre shares, worked out once. */
export function sessionFacts(session: ExamSessionDetail, overview: ExamSessionOverview | undefined, invigilatedRoomIds?: string[]): SessionFacts {
  const seating = new Map((overview?.roomSeating ?? []).map((r) => [r.roomId, r.status]));
  const covered = new Set(invigilatedRoomIds ?? overview?.invigilatedRoomIds ?? []);
  const seated = session.rooms.filter((r) => {
    const s = seating.get(r.id);
    return s === 'VALIDATED' || s === 'FINALIZED';
  });
  const detained = overview?.roster.detained ?? 0;
  return {
    students: Math.max(0, (overview?.roster.total ?? 0) - detained),
    detained,
    seats: session.rooms.reduce((sum, r) => sum + (r.allocatedCapacity || r.capacity), 0),
    roomCount: session.rooms.length,
    seatedRooms: seated.length,
    unseatedRoomLabels: session.rooms.filter((r) => !seated.includes(r)).map(roomLabel),
    finalizedRooms: session.rooms.filter((r) => seating.get(r.id) === 'FINALIZED').length,
    coveredRooms: session.rooms.filter((r) => covered.has(r.id)).length,
    uncoveredRoomLabels: session.rooms.filter((r) => !covered.has(r.id)).map(roomLabel),
    plans: session.rooms.filter((r) => seating.get(r.id)).length,
  };
}

function KpiTile({
  label,
  value,
  note,
  tone = 'muted',
}: {
  label: string;
  value: ReactNode;
  note: ReactNode;
  tone?: 'muted' | 'warning' | 'success';
}) {
  return (
    <div className="rounded-lg border border-border bg-surface p-5 shadow-card">
      <p className="text-xs font-semibold uppercase tracking-wide text-text-muted">{label}</p>
      <p className="mt-2 font-mono text-3xl font-semibold text-text">{value}</p>
      <p
        className={cn(
          'mt-1 text-xs',
          tone === 'warning' && 'font-medium text-warning-text',
          tone === 'success' && 'font-medium text-success-text',
          tone === 'muted' && 'text-text-muted',
        )}
      >
        {note}
      </p>
    </div>
  );
}

type ItemState = 'done' | 'partial' | 'todo';

function ReadinessItem({ state, title, detail, icon }: { state: ItemState; title: string; detail: string; icon?: ReactNode }) {
  return (
    <li className="flex gap-3 border-b border-border py-3.5 last:border-b-0">
      <span
        className={cn(
          'mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full',
          state === 'done' && 'bg-success-bg text-success-text',
          state === 'partial' && 'bg-warning-bg text-warning-text',
          state === 'todo' && 'bg-neutral-100 text-text-subtle',
        )}
        aria-hidden="true"
      >
        {state === 'done' ? <Check size={14} strokeWidth={2.5} /> : (icon ?? (state === 'partial' ? <Clock3 size={14} /> : <Circle size={10} />))}
      </span>
      <div className="min-w-0">
        <p className="text-sm font-semibold text-text">
          {title}
          <span className="sr-only"> — {state === 'done' ? 'done' : state === 'partial' ? 'in progress' : 'not started'}</span>
        </p>
        <p className={cn('mt-0.5 text-xs', state === 'partial' ? 'text-warning-text' : 'text-text-muted')}>{detail}</p>
      </div>
    </li>
  );
}

const TONE_DOT: Record<ExamSessionOverview['activity'][number]['tone'], string> = {
  primary: 'bg-primary-700',
  success: 'bg-success-text',
  danger: 'bg-danger-text',
  neutral: 'bg-neutral-300',
};

function activityTime(iso: string): string {
  const at = new Date(iso);
  const today = new Date();
  const yesterday = new Date(today.getTime() - 86_400_000);
  const time = at.toLocaleTimeString('en-IN', {
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'Asia/Kolkata',
  });
  const day = (d: Date) => d.toLocaleDateString('en-GB', { timeZone: 'Asia/Kolkata' });
  if (day(at) === day(today)) return `Today · ${time}`;
  if (day(at) === day(yesterday)) return `Yesterday · ${time}`;
  return `${at.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' })} · ${time}`;
}

export interface SessionOverviewProps {
  session: ExamSessionDetail;
  overview: ExamSessionOverview | undefined;
  facts: SessionFacts;
  pendingRoomRequest: boolean;
}

/** Overview section of the session detail page: four counts, the readiness checklist and the activity timeline. */
export function SessionOverview({ session, overview, facts, pendingRoomRequest }: SessionOverviewProps) {
  const [showAllActivity, setShowAllActivity] = useState(false);
  const statusIndex = STATUS_ORDER.indexOf(session.status as (typeof STATUS_ORDER)[number]);
  const notified = statusIndex >= STATUS_ORDER.indexOf('NOTIFIED');
  const spare = facts.seats - facts.students;
  const unseated = facts.roomCount - facts.seatedRooms;

  const quizState: ItemState = session.quizzes.length > 0 ? 'done' : 'todo';
  const rosterState: ItemState = facts.students > 0 ? 'done' : 'todo';
  const roomsState: ItemState = pendingRoomRequest ? 'partial' : facts.roomCount > 0 ? 'done' : 'todo';
  const seatingState: ItemState = facts.roomCount > 0 && facts.seatedRooms === facts.roomCount ? 'done' : facts.plans > 0 ? 'partial' : 'todo';
  const invigilatorState: ItemState =
    facts.roomCount > 0 && facts.coveredRooms === facts.roomCount ? 'done' : facts.coveredRooms > 0 ? 'partial' : 'todo';
  const states = [quizState, rosterState, roomsState, seatingState, invigilatorState, notified ? 'done' : 'todo'];
  const doneCount = states.filter((s) => s === 'done').length;

  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-2 gap-4 xl:grid-cols-4">
        <KpiTile
          label="Students"
          value={overview ? facts.students : '—'}
          note={facts.detained > 0 ? `${facts.detained} detained excluded` : 'Sitting this exam'}
        />
        <KpiTile
          label="Seats available"
          value={facts.seats}
          note={facts.roomCount === 0 ? 'No rooms yet' : spare >= 0 ? `${spare} spare buffer seats` : `${-spare} students without a seat`}
          tone={spare < 0 ? 'warning' : 'muted'}
        />
        <KpiTile
          label="Rooms"
          value={facts.roomCount}
          note={
            facts.roomCount === 0 ? 'Not requested yet' : unseated > 0 ? `${unseated} room${unseated === 1 ? '' : 's'} unseated` : 'All rooms seated'
          }
          tone={facts.roomCount === 0 ? 'muted' : unseated > 0 ? 'warning' : 'success'}
        />
        <KpiTile
          label="Invigilators"
          value={`${facts.coveredRooms}/${facts.roomCount}`}
          note={
            facts.roomCount === 0
              ? 'Rooms come first'
              : facts.coveredRooms === facts.roomCount
                ? 'All rooms covered'
                : `${facts.roomCount - facts.coveredRooms} room${facts.roomCount - facts.coveredRooms === 1 ? '' : 's'} without one`
          }
          tone={facts.roomCount === 0 ? 'muted' : facts.coveredRooms === facts.roomCount ? 'success' : 'warning'}
        />
      </div>

      <div className="grid gap-4 xl:grid-cols-2">
        <section className="rounded-lg border border-border bg-surface p-5 shadow-card" aria-labelledby="readiness-heading">
          <div className="flex items-baseline justify-between border-b border-border pb-3">
            <h3 id="readiness-heading" className="text-base font-semibold text-text">
              Session readiness
            </h3>
            <span className="font-mono text-xs text-text-muted">{doneCount}/6 complete</span>
          </div>
          <ul>
            <ReadinessItem
              state={quizState}
              title="Quizzes attached"
              detail={
                session.quizzes.length > 0 ? `${session.quizzes.map((q) => q.title).join(' & ')} · approved` : 'Attach at least one approved quiz'
              }
            />
            <ReadinessItem
              state={rosterState}
              title="Students added"
              detail={
                overview
                  ? `${facts.students} eligible student${facts.students === 1 ? '' : 's'}${facts.detained ? ` · ${facts.detained} detained` : ''}`
                  : 'Loading…'
              }
            />
            <ReadinessItem
              state={roomsState}
              title="Rooms approved"
              detail={
                pendingRoomRequest
                  ? 'Room request waiting for admin approval'
                  : facts.roomCount > 0
                    ? `${session.rooms.map(roomLabel).join(', ')}${session.backupRoom ? ' (+1 backup)' : ''}`
                    : 'Request rooms for these students'
              }
            />
            <ReadinessItem
              state={seatingState}
              title="Seating ready for all rooms"
              detail={
                facts.roomCount === 0
                  ? 'Needs rooms first'
                  : seatingState === 'done'
                    ? `${facts.finalizedRooms} of ${facts.roomCount} finalized`
                    : `${facts.seatedRooms} of ${facts.roomCount} rooms seated · ${facts.unseatedRoomLabels.join(', ')} still unseated`
              }
            />
            <ReadinessItem
              state={invigilatorState}
              title="Invigilator per room"
              detail={
                facts.roomCount === 0
                  ? 'Needs rooms first'
                  : invigilatorState === 'done'
                    ? `${facts.coveredRooms} room${facts.coveredRooms === 1 ? '' : 's'} covered`
                    : `Missing for ${facts.uncoveredRoomLabels.join(', ')}`
              }
            />
            <ReadinessItem
              state={notified ? 'done' : 'todo'}
              title="Students notified"
              detail={notified ? 'Students can see their room and seat' : 'Unlocks once all seating plans are finalized'}
              icon={<Mail size={13} />}
            />
          </ul>
        </section>

        <section className="rounded-lg border border-border bg-surface p-5 shadow-card" aria-labelledby="activity-heading">
          <div className="flex items-baseline justify-between border-b border-border pb-3">
            <h3 id="activity-heading" className="text-base font-semibold text-text">
              Activity timeline
            </h3>
            <span className="text-xs font-medium text-text-muted">Recent updates</span>
          </div>
          {!overview ? (
            <p className="py-4 text-sm text-text-muted">Loading activity…</p>
          ) : overview.activity.length === 0 ? (
            <p className="py-4 text-sm text-text-muted">No activity recorded yet.</p>
          ) : (
            <>
              <ol className="mt-3 flex flex-col gap-4">
                {(showAllActivity ? overview.activity : overview.activity.slice(0, ACTIVITY_PREVIEW)).map((a) => (
                  <li key={a.id} className="flex gap-3">
                    <span className={cn('mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full', TONE_DOT[a.tone])} aria-hidden="true" />
                    <div className="min-w-0">
                      <p className="text-sm text-text">
                        <span className="font-semibold">{a.actorName}</span> {a.summary}.
                      </p>
                      <p className="mt-0.5 font-mono text-xs text-text-muted">{activityTime(a.at)}</p>
                    </div>
                  </li>
                ))}
              </ol>
              {overview.activity.length > ACTIVITY_PREVIEW && (
                <button
                  type="button"
                  onClick={() => setShowAllActivity((v) => !v)}
                  className="mt-4 text-sm font-medium text-primary-700 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary-500"
                  aria-expanded={showAllActivity}
                >
                  {showAllActivity ? 'Show less' : `Show all ${overview.activity.length} updates`}
                </button>
              )}
            </>
          )}
        </section>
      </div>
    </div>
  );
}
