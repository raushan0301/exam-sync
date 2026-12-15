'use client';

import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import type { ExamSessionDetail } from '@/lib/queries/types';
import {
  AlertTriangle,
  CalendarDays,
  ClipboardCheck,
  Clock,
  DoorOpen,
  FileText,
  LayoutDashboard,
  LayoutGrid,
  ListChecks,
  ShieldCheck,
  Users,
} from 'lucide-react';
import { Card, StatusBadge, Button, Alert, SkeletonText, ErrorState, ConfirmationDialog, Breadcrumb, cn } from '@/components/ui';
import { useExamSessionOverview } from '@/lib/queries/useExamSessionOverview';
import { SessionOverview, roomLabel, sessionFacts, type SessionFacts } from './SessionOverview';
import { useExamSession } from '@/lib/queries/useExamSession';
import { useSessionInvigilators } from '@/lib/queries/useInvigilationDuties';
import { mapError } from '@/lib/error-mapping';
import { formatTimeRange } from '@/lib/format-time';
import { earliestStartInstant, examInstant, examWallClock } from '@/lib/exam-clock';
import { useCheckExamSessionConflicts } from '@/lib/mutations/useExamSessionMutations';
import { useStartExamSession, useCompleteExamSession } from '@/lib/mutations/useExamSessionLifecycleMutations';
import { SessionStatusProgress } from './SessionStatusProgress';
import { QuizAttachPanel } from './QuizAttachPanel';
import { RescheduleModal } from './RescheduleModal';
import { SuspensionRequestDialog } from './SuspensionRequestDialog';
import { SuspensionStatusBanner } from './SuspensionStatusBanner';
import { useSuspensionRequests } from '@/lib/queries/useSuspensionRequests';
import { ConflictResultDisplay } from './ConflictResultDisplay';
import { RoomRequestPanel } from './RoomRequestPanel';
import { RoomApprovalPanel } from './RoomApprovalPanel';
import { RequestMoreRoomsDialog } from './RequestMoreRoomsDialog';
import { AllocatedRoomsCard } from './AllocatedRoomsCard';
import { RoomRequestDeclinedNotice, RoomRequestPendingPanel } from './RoomRequestStatusPanel';
import { useExtraRooms, useRoomRequests } from '@/lib/queries/useRoomRequests';
import { RosterPanel } from './RosterPanel';
import { SeatingPanel } from './SeatingPanel';
import { InvigilatorPanel } from './InvigilatorPanel';
import { AttendanceOverviewPanel } from './AttendanceOverviewPanel';
import { ExamDayLivePanel } from './ExamDayLivePanel';
import { SessionIncidentsPanel } from './SessionIncidentsPanel';
import { CompletedSummaryPanel } from './CompletedSummaryPanel';

const NON_CANCELLABLE_STATUSES = new Set(['IN_PROGRESS', 'COMPLETED', 'CANCELLED']);

export interface ExamSessionDetailViewProps {
  sessionId: string;
  /**
   * Faculty-lifecycle-ownership change: FACULTY now exclusively drives the
   * whole lifecycle (quiz attach/detach, reschedule, cancel, assign
   * students, room allocation, seating, invigilators) for sessions built
   * from their own quizzes; ADMIN keeps full read-only visibility into
   * every session, unscoped, but every action control below is hidden for
   * them — mirrors `QuizDetailView`'s existing `role` prop precedent.
   * Defaults to `'FACULTY'` for backward compatibility with any caller
   * that hasn't been updated yet.
   */
  role?: 'ADMIN' | 'FACULTY';
}

/**
 * Exam-session detail hub, shared by the admin (read-only) and faculty
 * (fully actionable) routes: session info + StatusBadge + a visual
 * progress stepper, attached quizzes, rooms, roster, seating,
 * invigilators, and attendance. See `role` above for what differs.
 */
export function ExamSessionDetailView({ sessionId, role = 'FACULTY' }: ExamSessionDetailViewProps) {
  const readOnly = role === 'ADMIN';
  const sessionQuery = useExamSession(sessionId);
  // Shares InvigilatorPanel's own cached query (same key) — no extra
  // request, just reads the same data to drive the progress stepper's
  // "Assign Invigilator" step below.
  const invigilatorsForProgress = useSessionInvigilators(sessionId, {
    all: true,
  });
  const conflictsMutation = useCheckExamSessionConflicts(sessionId);
  const startMutation = useStartExamSession(sessionId);
  const completeMutation = useCompleteExamSession(sessionId);

  const [rescheduleOpen, setRescheduleOpen] = useState(false);
  const [suspendOpen, setSuspendOpen] = useState(false);
  // Newest request first — drives the banner and whether "Request Suspension" is still available.
  const latestSuspension = useSuspensionRequests({
    examSessionId: sessionId,
    limit: 1,
  }).data?.items[0];
  const suspensionPending = latestSuspension?.status === 'PENDING';
  // "More rooms" requests: while one is pending the session sits in the Rooms step and seating is paused.
  const roomRequestsQuery = useRoomRequests({
    examSessionId: sessionId,
    limit: 5,
  });
  const roomRequests = roomRequestsQuery.data?.items ?? [];
  const pendingRoomRequest = roomRequests.find((r) => r.status === 'PENDING');
  const declinedRoomRequest = roomRequests[0]?.status === 'REJECTED' ? roomRequests[0] : undefined;
  const [moreRoomsOpen, setMoreRoomsOpen] = useState(false);
  const seatingStarted = sessionQuery.data?.status === 'SEATING_GENERATION' || sessionQuery.data?.status === 'READY_FOR_FINALIZATION';
  const extraRoomsQuery = useExtraRooms(sessionId, !readOnly && seatingStarted);
  const canRequestMoreRooms = !readOnly && !!extraRoomsQuery.data?.canRequest;
  const [startOpen, setStartOpen] = useState(false);
  // Re-checked every 30 s so the Start button enables on its own when the start window opens.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);
  const [completeOpen, setCompleteOpen] = useState(false);
  const overviewQuery = useExamSessionOverview(sessionId);
  const [activeSection, setActiveSection] = useState<SectionId>('overview');
  const sectionsRef = useRef<HTMLDivElement>(null);
  // After a jump the chosen section stays highlighted until the person scrolls: the last sections can't reach the top.
  const jumpedRef = useRef(false);
  // Highlight the section nearest the top of the screen in the left menu as the page scrolls.
  useEffect(() => {
    const root = sectionsRef.current;
    if (!root || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (jumpedRef.current) return;
        const visible = entries.filter((e) => e.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
        const id = visible[0]?.target.id.replace('section-', '');
        if (id) setActiveSection(id as SectionId);
      },
      { rootMargin: '0px 0px -65% 0px' },
    );
    root.querySelectorAll('section[id^="section-"]').forEach((el) => observer.observe(el));
    const release = () => {
      jumpedRef.current = false;
    };
    for (const name of USER_SCROLL_EVENTS) window.addEventListener(name, release, { passive: true });
    return () => {
      observer.disconnect();
      for (const name of USER_SCROLL_EVENTS) window.removeEventListener(name, release);
      stopFollowing?.();
    };
  }, [sessionQuery.data?.id]);
  // Links such as the list page's "Next step" arrive with #section-seating — jump there once the sections exist.
  useEffect(() => {
    if (!sessionQuery.data?.id || typeof window === 'undefined') return;
    const hash = window.location.hash.slice(1);
    if (!hash.startsWith('section-')) return;
    const timer = setTimeout(() => {
      jumpedRef.current = true;
      setActiveSection(hash.replace('section-', '') as SectionId);
      scrollToSection(document.getElementById(hash), 'auto');
    }, 50);
    return () => clearTimeout(timer);
  }, [sessionQuery.data?.id]);

  if (sessionQuery.isLoading) {
    return (
      <Card>
        <SkeletonText lines={6} />
      </Card>
    );
  }

  if (sessionQuery.isError) {
    const mapped = mapError(sessionQuery.error);
    return (
      <ErrorState
        title={mapped.kind === 'not-found' || mapped.kind === 'forbidden' ? "Couldn't load this exam session" : mapped.title}
        description={mapped.description}
        onRetry={() => sessionQuery.refetch()}
      />
    );
  }

  const session = sessionQuery.data;
  if (!session) return null;

  const canReschedule = session.status === 'DRAFT';
  const canCancel = !NON_CANCELLABLE_STATUSES.has(session.status);
  // Start / complete are FACULTY-only (ownership-scoped on the API); the exam-day panel hides them when `readOnly`.
  // The API refuses a start more than 30 minutes before the scheduled time (India time); the panel shows when it opens.
  const earliestStart = earliestStartInstant(session.sessionDate, session.startTime);
  // What still blocks "Start Exam Session" while the session sits in Seating Generation: every room needs finalized
  // seating AND at least one invigilator (ExamSessionsService.maybeAdvanceToReadyForFinalization).
  const invigilatedRoomIds = new Set((invigilatorsForProgress.data?.items ?? []).map((inv) => inv.roomId));
  const roomsWithoutInvigilator = invigilatorsForProgress.data ? session.rooms.filter((r) => !invigilatedRoomIds.has(r.id)) : [];
  const allRoomsInvigilated = invigilatorsForProgress.data ? roomsWithoutInvigilator.length === 0 && session.rooms.length > 0 : undefined;
  const blockers: string[] = [];
  if (session.status === 'SEATING_GENERATION') {
    if (!session.seatingReady) blockers.push('Generate, validate and finalize the seating for every room.');
    if (roomsWithoutInvigilator.length > 0) {
      blockers.push(`Assign an invigilator to ${roomsWithoutInvigilator.map(roomLabel).join(', ')} (every room needs one).`);
    }
  }
  // Exam day: from "ready to start" until it is completed, the live monitor replaces the next-step bar.
  const showLive = session.status === 'READY_FOR_FINALIZATION' || session.status === 'IN_PROGRESS';
  // Once completed, the summary (KPIs, per-room attendance, incidents, timeline) takes the next-step bar's place.
  const showSummary = session.status === 'COMPLETED';
  const scheduledEnd = examInstant(session.sessionDate, session.endTime);
  const endsEarly = !!scheduledEnd && now < scheduledEnd.getTime();

  async function onStart() {
    try {
      await startMutation.mutateAsync();
      setStartOpen(false);
    } catch {
      setStartOpen(false);
    }
  }
  async function onComplete() {
    try {
      await completeMutation.mutateAsync();
      setCompleteOpen(false);
    } catch {
      setCompleteOpen(false);
    }
  }

  function goTo(id: SectionId) {
    jumpedRef.current = true;
    setActiveSection(id);
    scrollToSection(document.getElementById(`section-${id}`), 'smooth');
  }

  const overview = overviewQuery.data;
  const facts = sessionFacts(
    session,
    overview,
    invigilatorsForProgress.data?.items.map((i) => i.roomId),
  );
  const listHref = readOnly ? '/admin/exam-sessions' : '/faculty/exam-sessions';
  const next = nextStep({
    session,
    facts,
    readOnly,
    pendingRoomRequest: !!pendingRoomRequest,
    rosterLoaded: !!overview,
  });

  const navItems: NavItem[] = [
    {
      id: 'overview',
      label: 'Overview',
      icon: <LayoutDashboard size={16} />,
      tone: 'neutral',
    },
    {
      id: 'quizzes',
      label: 'Quizzes',
      icon: <FileText size={16} />,
      count: String(session.quizzes.length),
      tone: session.quizzes.length ? 'success' : 'neutral',
    },
    {
      id: 'roster',
      label: 'Students',
      icon: <Users size={16} />,
      count: overview ? String(overview.roster.total) : undefined,
      tone: facts.students ? 'success' : 'neutral',
    },
    {
      id: 'rooms',
      label: 'Rooms',
      icon: <DoorOpen size={16} />,
      count: String(facts.roomCount),
      tone: pendingRoomRequest ? 'warning' : facts.roomCount ? 'success' : 'neutral',
    },
    {
      id: 'seating',
      label: 'Seating',
      icon: <LayoutGrid size={16} />,
      count: `${facts.plans} plan${facts.plans === 1 ? '' : 's'}`,
      tone: facts.roomCount && facts.seatedRooms === facts.roomCount ? 'success' : facts.plans ? 'warning' : 'neutral',
    },
    {
      id: 'invigilators',
      label: 'Invigilators',
      icon: <ShieldCheck size={16} />,
      count: `${facts.coveredRooms}/${facts.roomCount}`,
      tone: facts.roomCount && facts.coveredRooms === facts.roomCount ? 'success' : facts.coveredRooms ? 'warning' : 'neutral',
    },
    {
      id: 'attendance',
      label: 'Attendance',
      icon: <ClipboardCheck size={16} />,
      tone: session.status === 'COMPLETED' ? 'success' : 'neutral',
    },
    {
      id: 'incidents',
      label: 'Incidents',
      icon: <AlertTriangle size={16} />,
      count: overview ? String(overview.incidents.total) : undefined,
      tone: overview?.incidents.open ? 'danger' : 'neutral',
    },
  ];

  return (
    <div className="flex flex-col gap-6">
      {/* ── Header ── */}
      <header className="flex flex-col gap-5 border-b border-border pb-6">
        <Breadcrumb items={[{ label: 'Exam Sessions', href: listHref }, { label: session.name }]} />
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="text-2xl font-semibold text-text sm:text-3xl">{session.name}</h1>
            <span className="inline-flex items-center gap-1.5 rounded border border-border bg-surface px-2.5 py-1 text-xs font-medium text-text">
              <CalendarDays size={14} aria-hidden="true" />
              {formatSessionDate(session.sessionDate)}
            </span>
            <span className="inline-flex items-center gap-1.5 rounded border border-border bg-surface px-2.5 py-1 font-mono text-xs text-text">
              <Clock size={14} aria-hidden="true" />
              {formatTimeRange(session.startTime, session.endTime)}
            </span>
            <StatusBadge status={session.status} />
          </div>
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" onClick={() => conflictsMutation.mutate()} loading={conflictsMutation.isPending}>
              Check Conflicts
            </Button>
            {!readOnly && canReschedule && (
              <Button variant="secondary" onClick={() => setRescheduleOpen(true)}>
                Reschedule
              </Button>
            )}
            {!readOnly && canCancel && (
              <Button variant="tertiary" className="text-danger-text" onClick={() => setSuspendOpen(true)} disabled={suspensionPending}>
                {suspensionPending ? 'Suspension Requested' : 'Request Suspension'}
              </Button>
            )}
          </div>
        </div>

        <SessionStatusProgress
          status={session.status}
          invigilatorCount={invigilatorsForProgress.data?.items.length}
          seatingReady={session.seatingReady}
          allRoomsInvigilated={allRoomsInvigilated}
        />

        {/* ── Next step ── */}
        {next && !showLive && !showSummary && (
          <div className="flex flex-col gap-3 rounded-lg border border-primary-200 bg-primary-50 p-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-start gap-3">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-surface text-primary-700" aria-hidden="true">
                <ListChecks size={18} />
              </span>
              <p className="text-sm text-text" data-testid="next-step">
                <span className="font-semibold">{next.title}</span> {next.detail}
              </p>
            </div>
            <div className="flex shrink-0 flex-wrap items-center gap-2">
              {next.section && <Button onClick={() => goTo(next.section!)}>{next.action}</Button>}
            </div>
          </div>
        )}

        {!readOnly && blockers.length > 0 && (
          <Alert color="info" title="Before you can start the exam">
            <ul className="list-disc pl-5" data-testid="start-blockers">
              {blockers.map((b) => (
                <li key={b}>{b}</li>
              ))}
            </ul>
            <p className="mt-1">The Start Exam Session button appears here once these are done.</p>
          </Alert>
        )}
        {startMutation.isError && (
          <Alert color="danger" title="Couldn't start exam session">
            {mapError(startMutation.error).description}
          </Alert>
        )}
        {completeMutation.isError && (
          <Alert color="danger" title="Couldn't complete exam session">
            {mapError(completeMutation.error).description}
          </Alert>
        )}
      </header>

      {showLive && (
        <ExamDayLivePanel
          session={session}
          readOnly={readOnly}
          onStart={() => setStartOpen(true)}
          onComplete={() => setCompleteOpen(true)}
          startPending={startMutation.isPending}
          completePending={completeMutation.isPending}
          earliestStart={earliestStart}
        />
      )}

      {showSummary && <CompletedSummaryPanel session={session} isAdmin={readOnly} onShowIncidents={() => goTo('incidents')} />}

      <SuspensionStatusBanner request={latestSuspension} isAdmin={readOnly} />

      {conflictsMutation.isSuccess && (
        <Card header={<h2 className="text-sm font-semibold text-text">Conflict Check Result</h2>} padding="dense">
          <ConflictResultDisplay hard={conflictsMutation.data.hard} warnings={conflictsMutation.data.warnings} />
        </Card>
      )}
      {conflictsMutation.isError && (
        <Alert color="danger" title="Couldn't check conflicts">
          {mapError(conflictsMutation.error).description}
        </Alert>
      )}

      <div className="flex flex-col gap-6 lg:flex-row lg:items-start">
        {/* ── Section menu ── */}
        <nav
          aria-label="Exam session sections"
          className="-mx-1 flex gap-1 overflow-x-auto px-1 lg:sticky lg:top-4 lg:mx-0 lg:w-60 lg:shrink-0 lg:flex-col lg:rounded-lg lg:border lg:border-border lg:bg-surface lg:p-2 lg:shadow-card"
        >
          {navItems.map((item) => (
            <SectionNavButton key={item.id} item={item} active={activeSection === item.id} onClick={() => goTo(item.id)} />
          ))}
        </nav>

        <div ref={sectionsRef} className="flex min-w-0 flex-1 flex-col gap-6">
          <Section id="overview" title="Overview" hideTitle>
            <SessionOverview session={session} overview={overview} facts={facts} pendingRoomRequest={!!pendingRoomRequest} />
          </Section>

          <Section id="quizzes" title="Quizzes">
            <QuizAttachPanel session={session} readOnly={readOnly} />
          </Section>

          <Section id="roster" title="Students" lazy>
            <RosterPanel session={session} readOnly={readOnly} />
          </Section>

          <Section id="rooms" title="Rooms">
            {(() => {
              const actionCard = pendingRoomRequest ? (
                <RoomRequestPendingPanel request={pendingRoomRequest} isAdmin={readOnly} />
              ) : readOnly ? (
                <RoomApprovalPanel session={session} />
              ) : (
                <RoomRequestPanel session={session} readOnly={readOnly} />
              );
              const declined = declinedRoomRequest && !pendingRoomRequest ? <RoomRequestDeclinedNotice request={declinedRoomRequest} /> : null;
              const allocated =
                session.rooms.length > 0 ? (
                  <AllocatedRoomsCard
                    session={session}
                    overview={overview}
                    invigilators={invigilatorsForProgress.data?.items}
                    onRequestMoreRooms={canRequestMoreRooms && !pendingRoomRequest ? () => setMoreRoomsOpen(true) : undefined}
                  />
                ) : null;
              // The request/approval card and the allocated rooms sit side by side on wide screens when both show.
              const hasAction = !!pendingRoomRequest || session.status === 'ASSIGNING_STUDENTS' || session.status === 'ROOM_ALLOCATION';
              if (!allocated) {
                return (
                  <div className="flex flex-col gap-3">
                    {declined}
                    {actionCard}
                    {!hasAction && <p className="text-sm text-text-muted">No rooms allocated yet.</p>}
                  </div>
                );
              }
              return (
                <div className={cn('grid gap-4', hasAction && 'lg:grid-cols-2')}>
                  {hasAction && <div className="flex min-w-0 flex-col gap-3">{actionCard}</div>}
                  <div className="flex min-w-0 flex-col gap-3">
                    {declined}
                    {allocated}
                  </div>
                </div>
              );
            })()}
            {canRequestMoreRooms && <RequestMoreRoomsDialog open={moreRoomsOpen} onOpenChange={setMoreRoomsOpen} session={session} />}
          </Section>

          <Section id="seating" title="Seating" lazy>
            <SeatingPanel
              session={session}
              readOnly={readOnly}
              paused={!!pendingRoomRequest}
              onRequestMoreRooms={canRequestMoreRooms ? () => setMoreRoomsOpen(true) : undefined}
              detainedCount={overview?.roster.detained ?? 0}
            />
          </Section>

          <Section id="invigilators" title="Invigilators" lazy>
            <InvigilatorPanel session={session} readOnly={readOnly} />
          </Section>

          <Section id="attendance" title="Attendance Overview" lazy>
            <AttendanceOverviewPanel session={session} />
          </Section>

          <Section id="incidents" title="Incidents" hideTitle lazy>
            <SessionIncidentsPanel session={session} isAdmin={readOnly} />
          </Section>
        </div>
      </div>

      <RescheduleModal open={rescheduleOpen} onOpenChange={setRescheduleOpen} session={session} />
      <SuspensionRequestDialog open={suspendOpen} onOpenChange={setSuspendOpen} sessionId={session.id} sessionName={session.name} />

      <ConfirmationDialog
        open={startOpen}
        onOpenChange={(next) => {
          setStartOpen(next);
          if (!next) startMutation.reset();
        }}
        title="Start Exam Session"
        description="This transitions the session to IN_PROGRESS, allowing invigilators to begin marking attendance. Every allocated room must already have a finalized seating plan."
        confirmLabel="Start"
        loading={startMutation.isPending}
        onConfirm={onStart}
      />
      <ConfirmationDialog
        open={completeOpen}
        onOpenChange={(next) => {
          setCompleteOpen(next);
          if (!next) completeMutation.reset();
        }}
        title="Complete Exam Session"
        description={`${
          endsEarly && scheduledEnd ? `The exam is scheduled to end at ${examWallClock(scheduledEnd)} — completing now ends it early. ` : ''
        }This transitions the session to COMPLETED and locks every attendance record for this session — further status changes will require a reason. This cannot be undone.`}
        confirmLabel="Complete"
        loading={completeMutation.isPending}
        onConfirm={onComplete}
      />
    </div>
  );
}

/** What a person does to move the page themselves. */
const USER_SCROLL_EVENTS = ['wheel', 'touchstart', 'pointerdown', 'keydown'] as const;

/** Ends the jump still being followed, so a new one (or leaving the page) never fights with it. */
let stopFollowing: (() => void) | null = null;

/**
 * Scrolls only the app's main content panel to a section. `scrollIntoView` would also scroll the fixed-height shell
 * around it and push the top bar off screen.
 *
 * Sections on the way load while the page scrolls past them and push the target down, so the target is followed
 * until the page has been still for a moment — or the person scrolls, taps or types, which always wins.
 */
export function scrollToSection(el: HTMLElement | null, behavior: ScrollBehavior) {
  stopFollowing?.();
  if (!el) return;
  const panel = el.closest('main');
  if (!panel || typeof panel.scrollTo !== 'function') {
    el.scrollIntoView?.({ behavior, block: 'start' });
    return;
  }
  const go = () => panel.scrollTo({ top: el.getBoundingClientRect().top - panel.getBoundingClientRect().top + panel.scrollTop - 16, behavior });
  go();
  if (typeof ResizeObserver === 'undefined' || !el.parentElement) return;

  let timer = 0;
  const stop = () => {
    window.clearTimeout(timer);
    observer.disconnect();
    for (const name of USER_SCROLL_EVENTS) window.removeEventListener(name, stop);
    if (stopFollowing === stop) stopFollowing = null;
  };
  const settle = () => {
    window.clearTimeout(timer);
    timer = window.setTimeout(stop, 2500);
  };
  const observer = new ResizeObserver(() => {
    go();
    settle();
  });
  observer.observe(el.parentElement);
  for (const name of USER_SCROLL_EVENTS) window.addEventListener(name, stop, { passive: true });
  settle();
  stopFollowing = stop;
}

type SectionId = 'overview' | 'quizzes' | 'roster' | 'rooms' | 'seating' | 'invigilators' | 'attendance' | 'incidents';
type Tone = 'success' | 'warning' | 'danger' | 'neutral';

interface NavItem {
  id: SectionId;
  label: string;
  icon: ReactNode;
  count?: string;
  tone: Tone;
}

const TONE_DOT: Record<Tone, string> = {
  success: 'bg-success-text',
  warning: 'bg-warning-text',
  danger: 'bg-danger-text',
  neutral: 'bg-neutral-300',
};

function SectionNavButton({ item, active, onClick }: { item: NavItem; active: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-current={active ? 'location' : undefined}
      aria-label={item.count !== undefined ? `${item.label}, ${item.count}` : item.label}
      className={cn(
        'flex min-h-[40px] shrink-0 items-center gap-2.5 whitespace-nowrap rounded-md px-3 text-sm transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary-500',
        active ? 'bg-primary-50 font-semibold text-primary-800' : 'text-text hover:bg-neutral-100',
      )}
    >
      <span className={active ? 'text-primary-700' : 'text-text-muted'} aria-hidden="true">
        {item.icon}
      </span>
      <span className="flex-1 text-left">{item.label}</span>
      {item.count !== undefined && <span className="font-mono text-xs text-text-muted">{item.count}</span>}
      <span className={cn('h-2 w-2 rounded-full', TONE_DOT[item.tone])} aria-hidden="true" />
    </button>
  );
}

/**
 * One section of the session page. A `lazy` section mounts its contents — and so starts its data requests — only once
 * it comes within a screen or so of the viewport (or is jumped to from the menu), so opening a session asks the API
 * for the overview first instead of ~20 requests at once for sections nobody has scrolled to yet. Without
 * IntersectionObserver (old browsers, tests) everything mounts straight away.
 */
function Section({
  id,
  title,
  hideTitle,
  lazy,
  children,
}: {
  id: SectionId;
  title: string;
  hideTitle?: boolean;
  lazy?: boolean;
  children: ReactNode;
}) {
  const ref = useRef<HTMLElement>(null);
  const [shown, setShown] = useState(() => !lazy || typeof IntersectionObserver === 'undefined');
  useEffect(() => {
    const el = ref.current;
    if (shown || !el) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setShown(true);
          observer.disconnect();
        }
      },
      { rootMargin: '600px 0px' },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [shown]);

  const body = shown ? children : <SkeletonText lines={4} />;
  return (
    <section ref={ref} id={`section-${id}`} className="scroll-mt-4">
      {hideTitle ? (
        shown ? (
          children
        ) : (
          <Card padding="dense">{body}</Card>
        )
      ) : (
        <Card header={<h2 className="text-sm font-semibold text-text">{title}</h2>} padding="dense">
          {body}
        </Card>
      )}
    </section>
  );
}

function formatSessionDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(0, 10);
  return d.toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

interface NextStep {
  title: string;
  detail: string;
  action?: string;
  section?: SectionId;
}

/** One sentence on what the session is waiting for, and where to do it. */
function nextStep({
  session,
  facts,
  readOnly,
  pendingRoomRequest,
  rosterLoaded,
}: {
  session: ExamSessionDetail;
  facts: SessionFacts;
  readOnly: boolean;
  pendingRoomRequest: boolean;
  rosterLoaded: boolean;
}): NextStep | null {
  const who = readOnly ? 'Waiting on faculty:' : 'Next step:';
  switch (session.status) {
    case 'CANCELLED':
      return null;
    case 'DRAFT':
    case 'ASSIGNING_STUDENTS':
      if (session.quizzes.length === 0)
        return {
          title: who,
          detail: 'attach an approved quiz to this session.',
          action: 'Attach quiz',
          section: 'quizzes',
        };
      if (rosterLoaded && facts.students === 0)
        return {
          title: who,
          detail: 'add the students who sit this exam.',
          action: 'Add students',
          section: 'roster',
        };
      return {
        title: who,
        detail: `request rooms for ${facts.students} students.`,
        action: 'Request rooms',
        section: 'rooms',
      };
    case 'ROOM_ALLOCATION':
      if (pendingRoomRequest) {
        return readOnly
          ? {
              title: 'Waiting on you:',
              detail: 'the faculty asked for more rooms — review it under Room Requests.',
            }
          : {
              title: 'Waiting on admin:',
              detail: 'your request for more rooms is pending approval.',
              action: 'View request',
              section: 'rooms',
            };
      }
      if (session.requestedRoomIds.length > 0) {
        return readOnly
          ? {
              title: 'Pending your approval:',
              detail: 'the faculty has asked for rooms.',
              action: 'Review rooms',
              section: 'rooms',
            }
          : {
              title: 'Waiting on admin:',
              detail: 'your room request is pending approval.',
              action: 'View request',
              section: 'rooms',
            };
      }
      return {
        title: who,
        detail: `request rooms for ${facts.students} students.`,
        action: 'Request rooms',
        section: 'rooms',
      };
    case 'SEATING_GENERATION': {
      if (pendingRoomRequest)
        return {
          title: 'Seating is paused:',
          detail: 'a request for more rooms is waiting for admin approval.',
          action: 'View request',
          section: 'rooms',
        };
      const unseated = facts.roomCount - facts.seatedRooms;
      if (unseated > 0 || !session.seatingReady) {
        return {
          title: who,
          detail: `${facts.seatedRooms} of ${facts.roomCount} rooms seated${facts.unseatedRoomLabels.length ? ` (${facts.unseatedRoomLabels.join(', ')} still unseated)` : ''}. Generate seating for ${facts.students} students.`,
          action: 'Set up seating',
          section: 'seating',
        };
      }
      if (facts.coveredRooms < facts.roomCount) {
        return {
          title: who,
          detail: `assign an invigilator to ${facts.uncoveredRoomLabels.join(', ')}.`,
          action: 'Assign invigilator',
          section: 'invigilators',
        };
      }
      return {
        title: who,
        detail: 'finalize the seating for every room.',
        action: 'Review seating',
        section: 'seating',
      };
    }
    case 'READY_FOR_FINALIZATION':
      return {
        title: 'Everything is ready.',
        detail: readOnly
          ? 'The faculty can start the exam from 30 minutes before the start time.'
          : 'You can start the exam from 30 minutes before the start time.',
      };
    case 'FINALIZED':
    case 'NOTIFIED':
      return {
        title: 'Seating is final.',
        detail: 'Students can see their room and seat.',
      };
    case 'IN_PROGRESS':
      return {
        title: 'Exam in progress.',
        detail: readOnly ? 'Invigilators are marking attendance.' : 'Mark attendance in each room, then complete the exam when it ends.',
        action: 'View attendance',
        section: 'attendance',
      };
    case 'COMPLETED':
      return {
        title: 'Exam completed.',
        detail: 'Attendance is locked — changes need a written reason.',
        action: 'View attendance',
        section: 'attendance',
      };
    default:
      return null;
  }
}
