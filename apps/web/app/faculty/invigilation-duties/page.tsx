'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { ArrowLeft, ClipboardCheck, Lock, Armchair, UserRound, Users } from 'lucide-react';
import { Button, ErrorState, SkeletonText, StatusBadge, cn } from '@/components/ui';
import { useMyFaculty } from '@/lib/queries/useFaculty';
import { useInvigilationDuties } from '@/lib/queries/useInvigilationDuties';
import { formatTime } from '@/lib/format-time';
import { examInstant } from '@/lib/exam-clock';
import { mapError } from '@/lib/error-mapping';
import { groupDutiesByRoom, type DutyGroup } from '@/lib/group-duties';
import type { InvigilatorDuty, InvigilatorRole } from '@/lib/queries/types';

const ROLE: Record<InvigilatorRole, string> = { LEAD_INVIGILATOR: 'Lead', ASSISTANT_INVIGILATOR: 'Assistant' };
const BASE = '/faculty/exam-sessions';

const isHistorical = (d: InvigilatorDuty) => d.examSession.status === 'COMPLETED' || d.examSession.status === 'CANCELLED';
const sortKey = (d: InvigilatorDuty) => `${d.examSession.sessionDate.slice(0, 10)}${formatClock24(d.examSession.startTime)}`;

function formatClock24(t: string): string {
  const m = /(\d{2}):(\d{2})/.exec(t.includes('T') ? t.split('T')[1] : t);
  return m ? `${m[1]}:${m[2]}` : t;
}

function longDay(iso: string): string {
  return new Date(`${iso.slice(0, 10)}T00:00:00Z`).toLocaleDateString('en-GB', { weekday: 'short', day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' });
}
function shortDay(iso: string): string {
  return new Date(`${iso.slice(0, 10)}T00:00:00Z`).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', timeZone: 'UTC' });
}
const range = (d: InvigilatorDuty) => `${formatTime(d.examSession.startTime)} – ${formatTime(d.examSession.endTime)}`;

function countdown(d: InvigilatorDuty, now: number): string | null {
  const start = examInstant(d.examSession.sessionDate, d.examSession.startTime);
  if (!start) return null;
  const ms = start.getTime() - now;
  if (ms <= 0) return d.examSession.status === 'IN_PROGRESS' ? 'In progress' : null;
  const mins = Math.ceil(ms / 60_000);
  if (mins < 60) return `In ${mins} min`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `In ${hours} h ${mins % 60} min`;
  const days = Math.floor(hours / 24);
  return `In ${days} day${days === 1 ? '' : 's'}`;
}

/** The duty in a group to act on: the running exam if there is one, else the first. */
const lead = (g: DutyGroup) => g.duties.find((d) => d.examSession.status === 'IN_PROGRESS') ?? g.duties[0];

/**
 * Which section a not-yet-closed duty belongs in. "ongoing": the exam is running, or its start time has passed but the
 * session was never closed (still listed so it can be finished). "upcoming": it has not started yet.
 */
function dutyPhase(g: DutyGroup, now: number): 'ongoing' | 'upcoming' {
  const d = lead(g);
  if (d.examSession.status === 'IN_PROGRESS') return 'ongoing';
  const start = examInstant(d.examSession.sessionDate, d.examSession.startTime);
  return start && start.getTime() <= now ? 'ongoing' : 'upcoming';
}

/** "In progress" while inside the exam window, "Ended · not closed" once its end time has passed. */
function ongoingLabel(g: DutyGroup, now: number): { text: string; tone: string } {
  const d = lead(g);
  const end = examInstant(d.examSession.sessionDate, d.examSession.endTime);
  return end && end.getTime() < now
    ? { text: 'Ended · not closed', tone: 'bg-warning-bg text-warning-text' }
    : { text: 'In progress', tone: 'bg-success-bg text-success-text' };
}

function action(g: DutyGroup): { label: string; href: string; tone: 'primary' | 'secondary' } {
  const d = lead(g);
  const shared = g.duties.length > 1 ? ` · ${g.duties.length} exams` : '';
  if (d.examSession.status === 'IN_PROGRESS') return { label: `Mark attendance${shared}`, href: `${BASE}/${d.examSessionId}/attendance#room-${d.roomId}`, tone: 'primary' };
  return { label: 'View seating', href: `${BASE}/${d.examSessionId}#section-seating`, tone: 'secondary' };
}

const subjects = (g: DutyGroup) => g.duties.flatMap((d) => d.quizzes ?? []);
const seated = (g: DutyGroup) => subjects(g).reduce((n, q) => n + q.students, 0);
const coInvigilators = (g: DutyGroup) => [...new Map(g.duties.flatMap((d) => d.coInvigilators ?? []).map((c) => [c.name, c])).values()];
const title = (g: DutyGroup) => g.duties.map((d) => d.examSession.name).join(' + ');

function NextDuty({ group, now }: { group: DutyGroup; now: number }) {
  const d = lead(group);
  const act = action(group);
  const co = coInvigilators(group);
  const when = countdown(d, now);
  return (
    <section aria-label="Next duty" className="flex flex-col gap-3">
      <div className="flex items-center justify-between">
        <h2 className="text-lg font-semibold text-text">Next duty</h2>
        {when && (
          <span className="rounded bg-info-bg px-2 py-0.5 text-xs font-semibold text-info-text" data-testid="next-duty-countdown">
            {when}
          </span>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-6 rounded-xl border border-border bg-surface p-5 shadow-sm" data-testid="next-duty">
        <div className="flex min-w-[220px] flex-col items-center rounded-lg bg-primary-900 px-6 py-4 text-white">
          <span className="text-[11px] font-semibold uppercase tracking-wide opacity-80">Assigned room</span>
          <span className="font-mono text-4xl font-semibold" data-testid="next-duty-room">
            {d.room.roomNumber}
          </span>
          <span className="text-xs opacity-80">
            {d.room.building}
            {d.room.floor !== undefined ? ` · Floor ${d.room.floor}` : ''}
          </span>
        </div>
        <div className="min-w-0 flex-1">
          <p className="flex flex-wrap items-center gap-2">
            <span className="rounded bg-info-bg px-2 py-0.5 text-xs font-semibold text-info-text">{ROLE[d.role]}</span>
            <span className="font-mono text-sm text-text">
              {longDay(d.examSession.sessionDate)} · {range(d)}
            </span>
          </p>
          <p className="mt-1 text-xl font-semibold text-text">{title(group)}</p>
          {group.duties.length > 1 && <p className="text-xs font-medium text-info-text">Shared room · {group.duties.length} exams</p>}
          <div className="mt-2 flex flex-wrap gap-2">
            {subjects(group).map((q) => (
              <span key={q.quizId} className="rounded bg-neutral-100 px-2 py-0.5 text-xs text-text">
                {q.subjectCode ? `${q.subjectCode} · ${q.subjectName}` : q.title}
              </span>
            ))}
          </div>
          <p className="mt-2 flex flex-wrap items-center gap-4 text-xs text-text-muted">
            <span className="inline-flex items-center gap-1">
              <Users size={14} aria-hidden="true" /> <strong className="text-text">{seated(group)}</strong> students
            </span>
            {co.length > 0 && (
              <span className="inline-flex items-center gap-1">
                <UserRound size={14} aria-hidden="true" /> Co-invigilator: <strong className="text-text">{co.map((c) => `${c.name} (${ROLE[c.role]})`).join(', ')}</strong>
              </span>
            )}
          </p>
        </div>
        <div className="flex w-full flex-col items-stretch gap-1 sm:w-auto sm:min-w-[220px]">
          <Link
            href={act.href}
            className={cn(
              'inline-flex h-11 items-center justify-center gap-2 rounded-md px-5 text-sm font-semibold',
              act.tone === 'primary' ? 'bg-success-text text-white hover:opacity-90' : 'bg-primary-900 text-white hover:bg-primary-800',
            )}
          >
            {act.tone === 'primary' ? <ClipboardCheck size={16} aria-hidden="true" /> : <Armchair size={16} aria-hidden="true" />}
            {act.label}
          </Link>
          {act.tone === 'secondary' && <span className="text-center text-xs text-text-muted">Attendance opens once the exam starts</span>}
        </div>
      </div>
    </section>
  );
}

/** One duty in the Ongoing / Upcoming lists: date, exam, time and room, role, and its action button. */
function DutyRow({ group, badge, onOpen }: { group: DutyGroup; badge?: { text: string; tone: string }; onOpen: (href: string) => void }) {
  const d = lead(group);
  const act = action(group);
  const running = d.examSession.status === 'IN_PROGRESS';
  return (
    <li className="flex flex-wrap items-center gap-4 rounded-xl border border-border bg-surface p-4 shadow-sm" data-testid="duty-group">
      <span className={cn('rounded-md px-2.5 py-1 font-mono text-sm font-semibold', running ? 'bg-primary-900 text-white' : 'bg-neutral-100 text-text')}>
        {shortDay(d.examSession.sessionDate)}
      </span>
      <div className="min-w-0 flex-1">
        <p className="flex flex-wrap items-center gap-2">
          <span className="font-semibold text-text">{title(group)}</span>
          {group.duties.length > 1 && <span className="rounded bg-info-bg px-2 py-0.5 text-xs font-medium text-info-text">Shared room · {group.duties.length} exams</span>}
          <StatusBadge status={d.examSession.status} />
          {badge && (
            <span className={cn('rounded px-2 py-0.5 text-xs font-semibold', badge.tone)} data-testid="duty-phase">
              {badge.text}
            </span>
          )}
        </p>
        <p className="font-mono text-xs text-text-muted">
          {range(d)} · Room {d.room.roomNumber}
        </p>
      </div>
      <span className="rounded bg-neutral-100 px-2 py-0.5 text-xs font-medium text-text-muted">{ROLE[d.role]}</span>
      <Button size="sm" variant={act.tone === 'primary' ? 'primary' : 'secondary'} onClick={() => onOpen(act.href)}>
        {act.label}
      </Button>
    </li>
  );
}

/**
 * FACULTY "My Invigilation Duties": the next duty that has not started yet, large (room to walk to, time, subjects,
 * students, co-invigilator and its button); then the ongoing ones (running, or past their time but not closed), the
 * other upcoming duties, and finished ones with their attendance. A room
 * shared by two exams at overlapping times is one duty (groupDutiesByRoom) with one attendance page.
 */
export default function FacultyInvigilationDutiesPage() {
  const router = useRouter();
  const me = useMyFaculty();
  const query = useInvigilationDuties(me.data?.id, { all: true });
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(t);
  }, []);

  const items = query.data?.items ?? [];
  const active = items.filter((d) => !isHistorical(d)).sort((a, b) => sortKey(a).localeCompare(sortKey(b)));
  const history = items.filter(isHistorical).sort((a, b) => sortKey(b).localeCompare(sortKey(a)));
  const groups = groupDutiesByRoom(active);
  // Next = the earliest duty that has not started; running or past-but-unclosed duties go in the "Ongoing" list.
  const ongoing = groups.filter((g) => dutyPhase(g, now) === 'ongoing').reverse(); // most recent first
  const [next, ...upcoming] = groups.filter((g) => dutyPhase(g, now) === 'upcoming');

  return (
    <div className="flex flex-col gap-6">
      <header className="border-b border-border pb-5">
        <Link href="/faculty/dashboard" className="inline-flex items-center gap-1 text-xs font-semibold text-primary-800 hover:underline">
          <ArrowLeft size={12} aria-hidden="true" /> Dashboard
        </Link>
        <h1 className="mt-1 text-2xl font-semibold text-text">My Invigilation Duties</h1>
        <p className="mt-1 text-sm text-text-muted">Rooms you are supervising.</p>
      </header>

      {me.isLoading || (me.data && query.isLoading) ? (
        <SkeletonText lines={6} />
      ) : me.isError ? (
        <ErrorState title="Not available" description="Couldn't resolve your faculty record — an administrator can tell you which rooms you're assigned to invigilate." />
      ) : query.isError ? (
        <ErrorState title="Couldn't load your invigilation duties" description={mapError(query.error).description} onRetry={() => query.refetch()} retrying={query.isFetching} />
      ) : items.length === 0 ? (
        <div className="flex flex-col items-center gap-2 rounded-xl border border-border bg-surface px-6 py-12 text-center" data-testid="duties-empty">
          <span className="rounded-full bg-neutral-100 p-3 text-text-muted" aria-hidden="true">
            <ClipboardCheck size={22} />
          </span>
          <p className="text-base font-semibold text-text">No invigilation duties assigned.</p>
          <p className="max-w-md text-sm text-text-muted">When you are assigned to supervise an exam room, its schedule and room appear here.</p>
        </div>
      ) : (
        <>
          {next ? (
            <NextDuty group={next} now={now} />
          ) : (
            <p className="rounded-xl border border-dashed border-border bg-surface px-4 py-3 text-sm text-text-muted" data-testid="no-next-duty">
              No upcoming duties.
            </p>
          )}

          {ongoing.length > 0 && (
            <section aria-label="Ongoing" className="flex flex-col gap-3">
              <div className="flex items-baseline justify-between">
                <h2 className="text-lg font-semibold text-text">Ongoing</h2>
                <span className="text-xs text-text-muted">Started and not closed yet</span>
              </div>
              <ul className="flex flex-col gap-3">
                {ongoing.map((g) => (
                  <DutyRow key={g.key} group={g} badge={ongoingLabel(g, now)} onOpen={(href) => router.push(href)} />
                ))}
              </ul>
            </section>
          )}

          {upcoming.length > 0 && (
            <section aria-label="Upcoming" className="flex flex-col gap-3">
              <div className="flex items-baseline justify-between">
                <h2 className="text-lg font-semibold text-text">Upcoming</h2>
                <span className="text-xs text-text-muted">
                  {upcoming.length} {upcoming.length === 1 ? 'duty' : 'duties'} scheduled
                </span>
              </div>
              <ul className="flex flex-col gap-3">
                {upcoming.map((g) => (
                  <DutyRow key={g.key} group={g} onOpen={(href) => router.push(href)} />
                ))}
              </ul>
            </section>
          )}

          {history.length > 0 && (
            <section aria-label="History" className="overflow-hidden rounded-xl border border-border bg-surface shadow-sm">
              <header className="flex items-baseline justify-between border-b border-border px-5 py-4">
                <h2 className="text-lg font-semibold text-text">History</h2>
                <span className="text-xs text-text-muted">Completed and cancelled duties</span>
              </header>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[760px] text-[13px]">
                  <thead>
                    <tr className="border-b border-border bg-neutral-50 text-left text-xs font-semibold uppercase tracking-wide text-text-muted">
                      <th className="px-5 py-2.5">Date</th>
                      <th className="px-5 py-2.5">Time</th>
                      <th className="px-5 py-2.5">Exam session</th>
                      <th className="px-5 py-2.5">Room</th>
                      <th className="px-5 py-2.5">Role</th>
                      <th className="px-5 py-2.5">Status</th>
                      <th className="px-5 py-2.5">Attendance</th>
                    </tr>
                  </thead>
                  <tbody>
                    {history.map((d) => (
                      <tr key={d.id} className="border-b border-border last:border-0" data-testid="duty-history-row">
                        <td className="px-5 py-3 font-mono">{shortDay(d.examSession.sessionDate)}</td>
                        <td className="px-5 py-3 font-mono text-text-muted">{range(d)}</td>
                        <td className="px-5 py-3 font-semibold text-text">{d.examSession.name}</td>
                        <td className="px-5 py-3 font-mono">{d.room.roomNumber}</td>
                        <td className="px-5 py-3">{ROLE[d.role]}</td>
                        <td className="px-5 py-3">
                          <StatusBadge status={d.examSession.status} />
                        </td>
                        <td className="px-5 py-3">
                          {d.examSession.status === 'COMPLETED' ? (
                            <Link href={`${BASE}/${d.examSessionId}/attendance`} className="inline-flex items-center gap-1 font-mono text-primary-800 hover:underline">
                              <Lock size={12} aria-hidden="true" />
                              {d.attendance ? `${d.attendance.present} present · ${d.attendance.absent} absent` : 'View attendance'}
                            </Link>
                          ) : (
                            <span className="text-text-subtle">—</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}
        </>
      )}
    </div>
  );
}
