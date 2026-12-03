'use client';

import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQueries, useQueryClient } from '@tanstack/react-query';
import { Alert, Card, ErrorState, SkeletonText } from '@/components/ui';
import { SeatMap } from '@/components/seating/SeatMap';
import { PrintSeatingPlan } from '@/components/seating/PrintSeatingPlan';
import { AttendanceQuickMarkPanel } from '@/components/exam-session/AttendanceQuickMarkPanel';
import { apiFetch } from '@/lib/api-client';
import { fetchList } from '@/lib/queries/fetch-list';
import { queryKeys } from '@/lib/queries/queryKeys';
import { useRoomSeats } from '@/lib/queries/useRoomSeats';
import { mapError } from '@/lib/error-mapping';
import type {
  Attendance,
  AttendanceOverviewRow,
  AttendanceStatus,
  ExamSessionRoom,
  SeatingAssignment,
  SeatingPlan,
} from '@/lib/queries/types';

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
  const assignments = useMemo(
    () => planQueries.flatMap((q) => (q.data?.status === 'FINALIZED' ? q.data.assignments : [])),
    [planQueries],
  );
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
  const [autoFilled, setAutoFilled] = useState<Set<string>>(new Set());
  const [autoFillErrors, setAutoFillErrors] = useState<string[]>([]);
  useEffect(() => {
    exams.forEach((exam, i) => {
      const plan = planQueries[i]?.data;
      const attendance = attendanceQueries[i];
      if (autoFilled.has(exam.id) || plan?.status !== 'FINALIZED' || !attendance?.isSuccess) return;
      const marked = new Set((attendance.data?.items ?? []).map((a) => a.seatId));
      if (!plan.assignments.some((a) => !marked.has(a.seatId))) return;
      setAutoFilled((prev) => new Set(prev).add(exam.id));
      // mutateAsync: each exam's request reports its own failure (two `mutate` calls would drop the first's callbacks).
      markAllPresentMutation.mutateAsync(exam.id).catch((err) => {
        setAutoFillErrors((prev) => [...prev, `${shared ? `${exam.name}: ` : ''}${mapError(err).description}`]);
      });
    });
  }, [exams, planQueries, attendanceQueries, autoFilled, markAllPresentMutation, shared]);

  const statusOf = (seatId: string) => optimisticStatusBySeatId.get(seatId) ?? attendanceBySeatId.get(seatId)?.status;
  const countsFor = (list: SeatingAssignment[]) => {
    const marked = list.filter((a) => statusOf(a.seatId) !== undefined).length;
    const absent = list.filter((a) => statusOf(a.seatId) === 'ABSENT').length;
    return { marked, absent, present: marked - absent, total: list.length };
  };
  const total = countsFor(assignments);

  const anyPlanLoading = planIdQueries.some((q) => q.isLoading) || planQueries.some((q, i) => !!planIds[i] && q.isLoading);
  const lookupError = planIdQueries.find((q) => q.isError)?.error ?? planQueries.find((q) => q.isError)?.error;
  const missingPlan = !anyPlanLoading && !lookupError && planIdQueries.every((q) => q.isSuccess) && planIds.every((id) => !id);
  const notFinalized = planQueries
    .map((q, i) => (q.data && q.data.status !== 'FINALIZED' ? `${exams[i].name} (${q.data.status})` : null))
    .filter(Boolean);
  const markingPending = markAllPresentMutation.isPending;

  function onSeatClick(assignment: SeatingAssignment, attendance: Attendance | undefined) {
    setToggleError(null);
    const examId = examIdBySeatId.get(assignment.seatId);
    if (!examId) return;
    // A locked record needs a reason before it can change (BR-035) — that goes through the panel below.
    if (attendance?.locked) {
      setActiveSeat({ examId, assignment, attendance });
      return;
    }
    const nextStatus: AttendanceStatus = attendance?.status === 'PRESENT' ? 'ABSENT' : 'PRESENT';
    setOptimisticStatusBySeatId((prev) => new Map(prev).set(assignment.seatId, nextStatus));
    const promise = attendance
      ? updateMutation.mutateAsync({ examId, attendanceId: attendance.id, status: nextStatus })
      : markMutation.mutateAsync({ examId, studentId: assignment.student.id, status: nextStatus });
    promise.catch((err) => {
      setToggleError(mapError(err).description);
      setOptimisticStatusBySeatId((prev) => {
        const next = new Map(prev);
        next.delete(assignment.seatId);
        return next;
      });
    });
  }

  return (
    <Card
      header={
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-sm font-semibold text-text">
            {room.building} · Floor {room.floor} · Room {room.roomNumber}
          </h3>
          {mainPlan && mainPlanId && (
            <PrintSeatingPlan
              session={session}
              room={room}
              seats={seatsQuery.data ?? []}
              assignments={mainPlan.assignments}
              takenByOthers={mainPlan.takenByOthers}
              statusLabel={mainPlan.status === 'FINALIZED' ? 'Finalized' : 'Draft — not finalized yet'}
              disabled={seatsQuery.isLoading}
            />
          )}
        </div>
      }
      padding="dense"
    >
      <div className="flex flex-col gap-3">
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

        {!anyPlanLoading && assignments.length > 0 && (
          <div className="flex flex-col gap-3">
            {shared && (
              <Alert color="info" title="Shared room — every exam in one grid">
                This room is shared by {exams.map((e) => e.name).join(' and ')}. All their students are below; each seat is
                marked for its own exam. Hover a seat to see the student&apos;s roll no. and quiz.
              </Alert>
            )}
            <Alert color="info" title="All students are marked Present">
              Mark only the absentees: tap a student&apos;s seat to mark them Absent (it turns red). Tap it again to undo.
            </Alert>
            <p className="text-sm text-text-muted" data-testid="attendance-counts">
              {markingPending
                ? 'Marking everyone present…'
                : `${total.present} present · ${total.absent} absent${total.marked < total.total ? ` · ${total.total - total.marked} not marked` : ''} — ${total.total} students`}
            </p>
            {shared && !markingPending && (
              <ul className="flex flex-col gap-0.5 text-xs text-text-muted" data-testid="attendance-counts-by-exam">
                {exams.map((exam) => {
                  const c = countsFor(assignments.filter((a) => examIdBySeatId.get(a.seatId) === exam.id));
                  return (
                    <li key={exam.id}>
                      {exam.name}: {c.present} present · {c.absent} absent — {c.total} students
                    </li>
                  );
                })}
              </ul>
            )}
            {autoFillErrors.length > 0 && (
              <Alert color="warning" title="Couldn't mark everyone present">
                {autoFillErrors.join(' ')} Students not yet marked show grey; tap a seat to mark it.
              </Alert>
            )}
            {toggleError && (
              <Alert color="danger" title="Couldn't record attendance">
                {toggleError}
              </Alert>
            )}
            {seatsQuery.isLoading ? (
              <SkeletonText lines={4} />
            ) : (
              <SeatMap
                seats={seatsQuery.data ?? []}
                assignments={assignments}
                coloring="attendance"
                takenByOthers={takenByOthers}
                attendanceBySeatId={attendanceBySeatId}
                attendanceOverrideBySeatId={optimisticStatusBySeatId}
                onAttendanceSeatClick={onSeatClick}
              />
            )}
            {activeSeat && (
              <AttendanceQuickMarkPanel
                examSessionId={activeSeat.examId}
                assignment={activeSeat.assignment}
                attendance={activeSeat.attendance}
                onClose={() => setActiveSeat(null)}
              />
            )}
          </div>
        )}
      </div>
    </Card>
  );
}
