'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { Lock, Search, Siren } from 'lucide-react';
import { useMutation, useQueries, useQueryClient } from '@tanstack/react-query';
import { Alert, Button, ConfirmationDialog, ErrorState, SkeletonText, cn } from '@/components/ui';
import { PrintSeatingPlan } from '@/components/seating/PrintSeatingPlan';
import { AttendanceQuickMarkPanel } from '@/components/exam-session/AttendanceQuickMarkPanel';
import { AttendanceList, AttendanceSeatGrid, matchesSearch } from '@/components/exam-session/AttendanceMarking';
import { apiFetch } from '@/lib/api-client';
import { fetchList } from '@/lib/queries/fetch-list';
import { queryKeys } from '@/lib/queries/queryKeys';
import { useRoomSeats } from '@/lib/queries/useRoomSeats';
import { useIncidents } from '@/lib/queries/useIncidents';
import { mapError } from '@/lib/error-mapping';
import type { Attendance, AttendanceOverviewRow, AttendanceStatus, ExamSessionRoom, SeatingAssignment, SeatingPlan } from '@/lib/queries/types';
import { compareSeatLabels } from '@/lib/seat-name';

/** One exam held in this room. The first one is the page's own session. */
export interface RoomExam {
  id: string;
  name: string;
}

const ATTENDANCE_QUERY = { all: 'true' } as const;

/**
 * Attendance for one room. When the room is shared with another exam at the same time — and this faculty member
 * invigilates it for that exam too — both exams' students are shown in ONE seat grid: each seat is marked against
 * its own exam (its own plan, attendance list and "everyone present" fill), so the invigilator never has to switch
 * pages to mark the same room.
 *
 * Plans are found with the read-only `GET .../seating/current?room_id=`, which an invigilator may call (the owner-only
 * "generate" endpoint 404s for an invigilator who does not own the session).
 */
export function RoomAttendanceCard({
  exams,
  session,
  room,
}: {
  exams: RoomExam[];
  session: { name: string; sessionDate: string; startTime: string; endTime: string };
  room: ExamSessionRoom;
}) {
  const queryClient = useQueryClient();
  const shared = exams.length > 1;

  const planIdQueries = useQueries({
    queries: exams.map((exam) => ({
      queryKey: queryKeys.currentSeatingPlan(exam.id, room.id),
      queryFn: () => apiFetch<{ seating_plan_id: string | null }>(`/exam-sessions/${exam.id}/seating/current?room_id=${room.id}`),
      staleTime: 60_000,
    })),
  });
  const planIds = planIdQueries.map((q) => q.data?.seating_plan_id ?? undefined);
  const planQueries = useQueries({
    queries: exams.map((_, i) => ({
      queryKey: queryKeys.seatingPlan(planIds[i] ?? ''),
      queryFn: () => apiFetch<SeatingPlan>(`/seating-plans/${planIds[i]}`),
      enabled: !!planIds[i],
      staleTime: 10_000,
    })),
  });
  const attendanceQueries = useQueries({
    queries: exams.map((exam) => ({
      queryKey: queryKeys.sessionAttendance(exam.id, ATTENDANCE_QUERY),
      queryFn: () => fetchList<AttendanceOverviewRow>(`/exam-sessions/${exam.id}/attendance`, ATTENDANCE_QUERY),
      staleTime: 10_000,
    })),
  });

  const mainPlanId = planIds[0];
  const mainPlan = planQueries[0]?.data;
  const seatsQuery = useRoomSeats(planIds.some(Boolean) ? room.id : undefined);

  // Only used for a LOCKED record (BR-035 needs a reason before it can change); the common case toggles on click.
  const [activeSeat, setActiveSeat] = useState<{ examId: string; assignment: SeatingAssignment; attendance: Attendance | undefined } | null>(null);
  const [toggleError, setToggleError] = useState<string | null>(null);
  // Display-only optimistic status per seat (see SeatMap's `attendanceOverrideBySeatId`), reconciled below.
  const [optimisticStatusBySeatId, setOptimisticStatusBySeatId] = useState<Map<string, AttendanceStatus>>(new Map());

  function invalidateAttendance(examId: string) {
    queryClient.invalidateQueries({ queryKey: ['exam-sessions', 'attendance', examId] });
  }
  const markMutation = useMutation({
    mutationFn: ({ examId, studentId, status }: { examId: string; studentId: string; status: AttendanceStatus }) =>
      apiFetch<Attendance>(`/exam-sessions/${examId}/attendance`, {
        method: 'POST',
        body: { student_id: studentId, status, method: 'SEAT_BASED' },
      }),
    onSuccess: (_d, v) => {
      invalidateAttendance(v.examId);
      queryClient.invalidateQueries({ queryKey: queryKeys.examSession(v.examId) });
    },
  });
  const updateMutation = useMutation({
    mutationFn: ({ attendanceId, status }: { examId: string; attendanceId: string; status: AttendanceStatus }) =>
      apiFetch<Attendance>(`/attendance/${attendanceId}`, { method: 'PATCH', body: { status } }),
    onSuccess: (_d, v) => {
      invalidateAttendance(v.examId);
      queryClient.invalidateQueries({ queryKey: ['students', 'attendance-history'] });
    },
  });
  const markAllPresentMutation = useMutation({
    mutationFn: (examId: string) =>
      apiFetch<{ created: number }>(`/exam-sessions/${examId}/rooms/${room.id}/attendance/mark-all-present`, { method: 'POST' }),
    onSuccess: (_d, examId) => invalidateAttendance(examId),
  });

  // Every exam's seats in one list, each remembering which exam it belongs to.
  const examIdBySeatId = useMemo(() => {
    const map = new Map<string, string>();
    planQueries.forEach((q, i) => {
      if (q.data?.status === 'FINALIZED') for (const a of q.data.assignments) map.set(a.seatId, exams[i].id);
    });
    return map;
  }, [planQueries, exams]);
  const assignments = useMemo(() => planQueries.flatMap((q) => (q.data?.status === 'FINALIZED' ? q.data.assignments : [])), [planQueries]);
  const attendanceBySeatId = useMemo(() => {
    const map = new Map<string, Attendance>();
    for (const q of attendanceQueries) for (const a of q.data?.items ?? []) map.set(a.seatId, a);
    return map;
  }, [attendanceQueries]);
  // Seats of an exam this faculty member does NOT invigilate here stay greyed out with that exam's name.
  const takenByOthers = useMemo(() => {
    const seen = new Map<string, { seatId: string; quizTitle: string }>();
    for (const q of planQueries) {
      for (const t of q.data?.takenByOthers ?? []) {
        if (!examIdBySeatId.has(t.seatId)) seen.set(t.seatId, { seatId: t.seatId, quizTitle: t.quizTitle });
      }
    }
    return [...seen.values()];
  }, [planQueries, examIdBySeatId]);

  // Once the refetched real data agrees with an optimistic guess, drop it.
  useEffect(() => {
    if (optimisticStatusBySeatId.size === 0) return;
    setOptimisticStatusBySeatId((prev) => {
      let changed = false;
      const next = new Map(prev);
      for (const [seatId, status] of prev) {
        if (attendanceBySeatId.get(seatId)?.status === status) {
          next.delete(seatId);
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [attendanceBySeatId, optimisticStatusBySeatId]);

  // Everyone starts as Present: per exam, once its finalized plan and attendance list are loaded, any seated student
  // without a record yet is marked Present in one go (once per visit), so the invigilator only marks absentees.
  // A ref, not state: starting the request pushes a synchronous query update that re-runs this effect before a
  // state update would land, so a state guard could fire the request again and again.
  const autoFilled = useRef<Set<string>>(new Set());
  const [autoFillErrors, setAutoFillErrors] = useState<string[]>([]);
  useEffect(() => {
    exams.forEach((exam, i) => {
      const plan = planQueries[i]?.data;
      const attendance = attendanceQueries[i];
      if (autoFilled.current.has(exam.id) || plan?.status !== 'FINALIZED' || !attendance?.isSuccess) return;
      const marked = new Set((attendance.data?.items ?? []).map((a) => a.seatId));
      if (!plan.assignments.some((a) => !marked.has(a.seatId))) return;
      autoFilled.current.add(exam.id);
      // mutateAsync: each exam's request reports its own failure (two `mutate` calls would drop the first's callbacks).
      markAllPresentMutation.mutateAsync(exam.id).catch((err) => {
        setAutoFillErrors((prev) => [...prev, `${shared ? `${exam.name}: ` : ''}${mapError(err).description}`]);
      });
    });
  }, [exams, planQueries, attendanceQueries, markAllPresentMutation, shared]);

  const statusOf = (seatId: string) => optimisticStatusBySeatId.get(seatId) ?? attendanceBySeatId.get(seatId)?.status;

  // This room's incidents for the printed attendance record (a faculty member sees the ones they reported).
  const incidentsQuery = useIncidents({ examSessionId: exams[0].id, all: true });
  const roomIncidents = useMemo(() => {
    const seatIds = new Set((seatsQuery.data ?? []).map((s) => s.id));
    return (incidentsQuery.data?.items ?? []).filter((i) => i.roomId === room.id || (!!i.seatId && seatIds.has(i.seatId)));
  }, [incidentsQuery.data, seatsQuery.data, room.id]);
  const countsFor = (list: SeatingAssignment[]) => {
    const present = list.filter((a) => statusOf(a.seatId) === 'PRESENT').length;
    const absent = list.filter((a) => statusOf(a.seatId) === 'ABSENT').length;
    const unmarked = list.filter((a) => statusOf(a.seatId) === undefined).length;
    return { present, absent, other: list.length - present - absent - unmarked, unmarked, total: list.length };
  };
  const total = countsFor(assignments);
  const countsLine = (c: ReturnType<typeof countsFor>) =>
    `Present ${c.present} · Absent ${c.absent}${c.other ? ` · Other ${c.other}` : ''} · Unmarked ${c.unmarked} / ${c.total}`;

  const anyPlanLoading = planIdQueries.some((q) => q.isLoading) || planQueries.some((q, i) => !!planIds[i] && q.isLoading);
  const lookupError = planIdQueries.find((q) => q.isError)?.error ?? planQueries.find((q) => q.isError)?.error;
  const missingPlan = !anyPlanLoading && !lookupError && planIdQueries.every((q) => q.isSuccess) && planIds.every((id) => !id);
  const notFinalized = planQueries
    .map((q, i) => (q.data && q.data.status !== 'FINALIZED' ? `${exams[i].name} (${q.data.status})` : null))
    .filter(Boolean);
  const markingPending = markAllPresentMutation.isPending;
  const anyLocked = [...attendanceBySeatId.values()].some((a) => a.locked);

  const [view, setView] = useState<'map' | 'list'>('map');
  const [search, setSearch] = useState('');
  const [confirmMarkAll, setConfirmMarkAll] = useState(false);
  // Save indicator: how many writes are in flight, when the last one landed.
  const [inFlight, setInFlight] = useState(0);
  const [lastSavedAt, setLastSavedAt] = useState<number | null>(null);
  const [clock, setClock] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setClock(Date.now()), 5000);
    return () => clearInterval(timer);
  }, []);
  function track<T>(promise: Promise<T>): Promise<T> {
    setInFlight((n) => n + 1);
    return promise.then(
      (v) => {
        setInFlight((n) => n - 1);
        setLastSavedAt(Date.now());
        setClock(Date.now());
        return v;
      },
      (err) => {
        setInFlight((n) => n - 1);
        throw err;
      },
    );
  }

  /** Sets a student's status; `next` omitted switches Present ↔ Absent. Locked records go through the reason panel. */
  function setStatus(assignment: SeatingAssignment, next?: 'PRESENT' | 'ABSENT') {
    setToggleError(null);
    const examId = examIdBySeatId.get(assignment.seatId);
    if (!examId) return;
    const attendance = attendanceBySeatId.get(assignment.seatId);
    // A locked record needs a reason before it can change (BR-035) — that goes through the panel below.
    if (attendance?.locked) {
      setActiveSeat({ examId, assignment, attendance });
      return;
    }
    const nextStatus: AttendanceStatus = next ?? (statusOf(assignment.seatId) === 'PRESENT' ? 'ABSENT' : 'PRESENT');
    if (statusOf(assignment.seatId) === nextStatus) return;
    setOptimisticStatusBySeatId((prev) => new Map(prev).set(assignment.seatId, nextStatus));
    const promise = attendance
      ? updateMutation.mutateAsync({ examId, attendanceId: attendance.id, status: nextStatus })
      : markMutation.mutateAsync({ examId, studentId: assignment.student.id, status: nextStatus });
    track(promise).catch((err) => {
      setToggleError(mapError(err).description);
      setOptimisticStatusBySeatId((prev) => {
        const nextMap = new Map(prev);
        nextMap.delete(assignment.seatId);
        return nextMap;
      });
    });
  }

  async function markAllUnmarked() {
    setConfirmMarkAll(false);
    setToggleError(null);
    const examIds = new Set(assignments.filter((a) => statusOf(a.seatId) === undefined).map((a) => examIdBySeatId.get(a.seatId)));
    for (const examId of examIds) {
      if (!examId) continue;
      await track(markAllPresentMutation.mutateAsync(examId)).catch((err) => setToggleError(mapError(err).description));
    }
  }

  const seatLabelById = useMemo(() => new Map((seatsQuery.data ?? []).map((s) => [s.id, s.seatLabel])), [seatsQuery.data]);
  const assignmentBySeatId = useMemo(() => new Map(assignments.map((a) => [a.seatId, a])), [assignments]);
  const takenMap = useMemo(() => new Map(takenByOthers.map((t) => [t.seatId, t.quizTitle])), [takenByOthers]);
  const listRows = useMemo(() => {
    const rows = assignments.map((a) => ({ seatLabel: seatLabelById.get(a.seatId) ?? '—', assignment: a }));
    rows.sort((x, y) => compareSeatLabels(x.seatLabel, y.seatLabel));
    return rows;
  }, [assignments, seatLabelById]);

  const saveText =
    inFlight > 0 || markingPending
      ? 'Saving…'
      : toggleError
        ? "Last change wasn't saved"
        : lastSavedAt
          ? `Saved · ${Math.max(0, Math.round((clock - lastSavedAt) / 1000))}s ago`
          : 'All changes saved';
  const ready = !anyPlanLoading && assignments.length > 0;

  return (
    <section aria-label={`Room ${room.roomNumber} attendance`} className="relative rounded-xl border border-border bg-surface shadow-sm">
      {/* ── Sticky header: room, counts, search, view toggle ── */}
      <header className="sticky top-0 z-10 flex flex-col gap-3 rounded-t-xl border-b border-border bg-surface/95 p-4 backdrop-blur">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="rounded-md bg-primary-900 px-2 py-1 tabular-nums text-sm font-semibold text-white">{room.roomNumber}</span>
              <h3 className="truncate text-base font-semibold text-text">{session.name}</h3>
            </div>
            <p className="mt-1 text-xs text-text-muted">
              {room.building} · Floor {room.floor}
            </p>
            <p className="mt-1 tabular-nums text-xs text-text" data-testid="attendance-counts">
              {markingPending && total.unmarked > 0 ? 'Marking everyone present…' : countsLine(total)}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Link
              href={`/faculty/incidents/new?session=${exams[0].id}&room=${room.id}`}
              className="inline-flex h-8 items-center gap-1.5 rounded-md border border-danger-border bg-danger-bg px-3 text-xs font-semibold text-danger-text hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500"
            >
              <Siren size={14} aria-hidden="true" />
              Report incident
            </Link>
            {mainPlan && mainPlanId && (
              <PrintSeatingPlan
                session={session}
                room={room}
                seats={seatsQuery.data ?? []}
                assignments={mainPlan.assignments}
                takenByOthers={mainPlan.takenByOthers}
                statusLabel={mainPlan.status === 'FINALIZED' ? 'Finalized' : 'Draft — not finalized yet'}
                attendance={{ statusOf, incidents: roomIncidents }}
                disabled={seatsQuery.isLoading}
              />
            )}
          </div>
        </div>
        {ready && (
          <div className="flex flex-wrap items-center gap-2">
            <label className="relative min-w-0 flex-1">
              <span className="sr-only">Search by roll number or name</span>
              <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-text-subtle" aria-hidden="true" />
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Roll or name…"
                className="h-10 w-full rounded-md border border-border bg-neutral-50 pl-9 pr-3 text-sm text-text placeholder:text-text-subtle focus:border-primary-500 focus:outline-none focus:ring-2 focus:ring-primary-200"
              />
            </label>
            <div className="flex rounded-md border border-border bg-neutral-100 p-0.5" role="group" aria-label="View">
              {(
                [
                  ['map', 'Seat map'],
                  ['list', 'List'],
                ] as const
              ).map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  aria-pressed={view === value}
                  onClick={() => setView(value)}
                  className={cn(
                    'h-9 rounded px-3 text-xs font-semibold',
                    view === value ? 'bg-surface text-text shadow-sm' : 'text-text-muted hover:text-text',
                  )}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
        )}
      </header>

      <div className="flex flex-col gap-3 p-4">
        {anyPlanLoading && <SkeletonText lines={4} />}

        {!anyPlanLoading && lookupError && (
          <ErrorState title="Couldn't find a seating plan for this room" description={mapError(lookupError).description} />
        )}
        {missingPlan && <ErrorState title="Couldn't find a seating plan for this room" description="This room has no seating plan yet." />}

        {notFinalized.length > 0 && (
          <Alert color="warning" title="This plan isn't finalized">
            Attendance can only be marked against a FINALIZED seating plan: {notFinalized.join(', ')}.
          </Alert>
        )}

        {ready && (
          <>
            {anyLocked && (
              <div className="flex items-start gap-2 rounded-lg border border-warning-border bg-warning-bg px-3 py-2 text-sm text-warning-text">
                <Lock size={16} className="mt-0.5 shrink-0" aria-hidden="true" />
                <span>
                  <span className="font-semibold">Attendance is locked.</span> The exam has completed — changing a status needs a written reason.
                </span>
              </div>
            )}
            {shared && (
              <Alert color="info" title="Shared room — every exam in one grid">
                This room is shared by {exams.map((e) => e.name).join(' and ')}. All their students are below; each seat is marked for its own exam.
              </Alert>
            )}
            {shared && !markingPending && (
              <ul className="flex flex-col gap-0.5 tabular-nums text-xs text-text-muted" data-testid="attendance-counts-by-exam">
                {exams.map((exam) => (
                  <li key={exam.id}>
                    {exam.name}: {countsLine(countsFor(assignments.filter((a) => examIdBySeatId.get(a.seatId) === exam.id)))}
                  </li>
                ))}
              </ul>
            )}
            {!anyLocked && <p className="text-xs text-text-muted">Everyone starts as Present — mark only the absentees. Tap again to undo.</p>}
            {autoFillErrors.length > 0 && (
              <Alert color="warning" title="Couldn't mark everyone present">
                {autoFillErrors.join(' ')} Students not yet marked show ···; tap a seat to mark it.
              </Alert>
            )}
            {toggleError && (
              <Alert color="danger" title="Couldn't record attendance">
                {toggleError}
              </Alert>
            )}

            {seatsQuery.isLoading ? (
              <SkeletonText lines={4} />
            ) : view === 'map' ? (
              <AttendanceSeatGrid
                seats={seatsQuery.data ?? []}
                assignmentBySeatId={assignmentBySeatId}
                statusOf={statusOf}
                takenByOthers={takenMap}
                search={search}
                onSeatClick={(a) => setStatus(a)}
              />
            ) : (
              <AttendanceList rows={listRows.filter((r) => matchesSearch(r.assignment, search))} statusOf={statusOf} onSet={setStatus} />
            )}

            {activeSeat && (
              <AttendanceQuickMarkPanel
                examSessionId={activeSeat.examId}
                assignment={activeSeat.assignment}
                attendance={activeSeat.attendance}
                onClose={() => setActiveSeat(null)}
              />
            )}
          </>
        )}
      </div>

      {/* ── Sticky action bar ── */}
      {ready && (
        <footer className="sticky bottom-0 z-10 flex flex-wrap items-center justify-between gap-3 rounded-b-xl border-t border-border bg-surface/95 px-4 py-3 backdrop-blur">
          <span className="flex items-center gap-2 text-xs text-text-muted" role="status" data-testid="save-status">
            <span
              className={cn(
                'h-2 w-2 rounded-full',
                inFlight > 0 || markingPending ? 'bg-warning-text' : toggleError ? 'bg-danger-text' : 'bg-success-text',
              )}
              aria-hidden="true"
            />
            {saveText}
          </span>
          {total.unmarked > 0 && !anyLocked && (
            <Button onClick={() => setConfirmMarkAll(true)} loading={markingPending} className="w-full sm:w-auto">
              Mark all unmarked as Present ({total.unmarked})
            </Button>
          )}
        </footer>
      )}

      <ConfirmationDialog
        open={confirmMarkAll}
        onOpenChange={setConfirmMarkAll}
        title="Mark all unmarked as Present?"
        description={`${total.unmarked} student${total.unmarked === 1 ? '' : 's'} not yet marked will be recorded as Present. Students you already marked keep their status.`}
        confirmLabel="Mark Present"
        onConfirm={markAllUnmarked}
      />
    </section>
  );
}
