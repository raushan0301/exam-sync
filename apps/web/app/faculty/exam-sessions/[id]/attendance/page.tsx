'use client';

import { useEffect } from 'react';
import { useParams } from 'next/navigation';
import { Card, SkeletonText, ErrorState, EmptyState, StatusBadge } from '@/components/ui';
import { RoomAttendanceCard, type RoomExam } from '@/components/exam-session/RoomAttendanceCard';
import { useExamSession } from '@/lib/queries/useExamSession';
import { useMyFaculty } from '@/lib/queries/useFaculty';
import { useInvigilationDuties } from '@/lib/queries/useInvigilationDuties';
import { useExamSessionRoster } from '@/lib/queries/useExamSessionRoster';
import { DETAIN_REASON_LABELS } from '@/lib/queries/types';
import { mapError } from '@/lib/error-mapping';

/**
 * FACULTY attendance-marking page — the invigilator physically in the
 * room, per FRONTEND_UX_ARCHITECTURE.md §8/§12. Reached from a specific
 * session id — linked directly from each row of "My Invigilation Duties"
 * (`app/faculty/invigilation-duties/page.tsx`).
 *
 * Gate: `useExamSession` reuses M6's scoped GET /exam-sessions/{id} —
 * `ExamSessionsAccessRepository` grants a FACULTY caller access if they
 * own an actively-attached quiz OR are assigned as an invigilator on the
 * session (added specifically so this page is reachable by the
 * invigilator, not just the session's creator); the attendance-mark
 * action itself additionally requires invigilator-of-record for the
 * specific room (403/404 from the backend if not — surfaced inline below).
 *
 * Seating-plan discovery: each room's plan id comes from the read-only `GET .../seating/current?room_id=`, which an
 * invigilator may call. (It used to probe the owner-only `POST .../seating/generate`, which 404'd for an invigilator
 * of a shared room who does not own this session.)
 */
export default function FacultyAttendanceMarkingPage() {
  const params = useParams<{ id: string }>();
  const sessionQuery = useExamSession(params.id);
  const myFacultyQuery = useMyFaculty();
  const dutiesQuery = useInvigilationDuties(myFacultyQuery.data?.id, { all: true });
  const roomsReady = !!sessionQuery.data && !dutiesQuery.isLoading;

  // "Open room" on the exam-day monitor links here with #room-<id>: jump to that room once it has rendered.
  useEffect(() => {
    if (!roomsReady || typeof window === 'undefined') return;
    const hash = decodeURIComponent(window.location.hash.slice(1));
    if (hash.startsWith('room-')) document.getElementById(hash)?.scrollIntoView({ block: 'start' });
  }, [roomsReady]);

  if (sessionQuery.isLoading || myFacultyQuery.isLoading || (!!myFacultyQuery.data?.id && dutiesQuery.isLoading)) {
    return (
      <Card>
        <SkeletonText lines={6} />
      </Card>
    );
  }
  if (sessionQuery.isError) {
    const mapped = mapError(sessionQuery.error);
    return <ErrorState title={mapped.title} description={mapped.description} onRetry={() => sessionQuery.refetch()} />;
  }

  const session = sessionQuery.data;
  if (!session) return null;

  const assignedRoomIds = new Set((dutiesQuery.data?.items ?? []).filter((d) => d.examSessionId === session.id).map((d) => d.roomId));
  // Scope strictly to rooms the faculty is assigned to invigilate once their Faculty profile resolves.
  const visibleRooms = myFacultyQuery.data?.id ? session.rooms.filter((r) => assignedRoomIds.has(r.id)) : session.rooms;

  /**
   * Other running exams this faculty member also invigilates in the same room at an overlapping time (a shared room):
   * their students are marked in the same grid, so one page covers the whole room.
   */
  function sharedExamsInRoom(roomId: string): RoomExam[] {
    const me = session!;
    const seen = new Map<string, RoomExam>();
    for (const d of dutiesQuery.data?.items ?? []) {
      if (d.roomId !== roomId || d.examSessionId === me.id || d.examSession.status !== 'IN_PROGRESS') continue;
      if (d.examSession.sessionDate.slice(0, 10) !== me.sessionDate.slice(0, 10)) continue;
      const overlaps = timeOfDay(d.examSession.startTime) < timeOfDay(me.endTime) && timeOfDay(d.examSession.endTime) > timeOfDay(me.startTime);
      if (overlaps) seen.set(d.examSessionId, { id: d.examSessionId, name: d.examSession.name });
    }
    return [...seen.values()];
  }

  if (session.status !== 'IN_PROGRESS') {
    return (
      <div className="flex flex-col gap-4">
        <h1 className="text-xl font-semibold text-text">{session.name} — Attendance</h1>
        <Card>
          <EmptyState
            title="Attendance marking is not available yet"
            description={
              session.status === 'COMPLETED'
                ? 'This exam session has already completed. Its attendance records are read-only here — view them from the admin overview.'
                : `This exam session is in status "${session.status}". Attendance marking will be available once the session starts (status IN_PROGRESS).`
            }
          />
        </Card>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-semibold text-text">{session.name} — Attendance</h1>
        <StatusBadge status={session.status} />
      </div>
      {session.rooms.length === 0 ? (
        <EmptyState title="No rooms allocated" description="This session has no allocated rooms yet." />
      ) : visibleRooms.length === 0 ? (
        <EmptyState title="No rooms assigned to you" description="You are not assigned as an invigilator for any room in this exam session." />
      ) : (
        visibleRooms.map((room) => (
          <div key={room.id} id={`room-${room.id}`} className="scroll-mt-4">
            <RoomAttendanceCard exams={[{ id: session.id, name: session.name }, ...sharedExamsInRoom(room.id)]} session={session} room={room} />
          </div>
        ))
      )}
      <DetainedStudentsCard examSessionId={session.id} />
    </div>
  );
}

/** Students detained from this exam (not permitted to sit): no seat and no attendance, listed so the invigilator knows. */
function DetainedStudentsCard({ examSessionId }: { examSessionId: string }) {
  const detainedQuery = useExamSessionRoster(examSessionId, { status: 'ASSIGNED', detained: true, limit: 200 });
  const rows = detainedQuery.data?.items ?? [];
  if (rows.length === 0) return null;
  return (
    <Card header={<h3 className="text-sm font-semibold text-text">Detained — not permitted to sit ({rows.length})</h3>} padding="dense">
      <p className="mb-2 text-xs text-text-muted">These students have no seat and are not marked present or absent. Do not let them sit the exam.</p>
      <ul className="flex flex-col divide-y divide-border text-sm" data-testid="detained-list">
        {rows.map((r) => (
          <li key={r.id} className="flex flex-wrap items-baseline justify-between gap-2 py-1.5">
            <span>
              <span className="font-medium text-text">{r.studentName}</span>{' '}
              <span className="font-mono text-xs text-text-subtle">{r.studentRollNumber}</span>
            </span>
            <span className="text-xs text-danger-text">
              {r.detainReason ? DETAIN_REASON_LABELS[r.detainReason] : 'Detained'}
              {r.detainNote ? ` — ${r.detainNote}` : ''}
            </span>
          </li>
        ))}
      </ul>
    </Card>
  );
}

/** "17:10" from either an ISO time ("1970-01-01T17:10:00.000Z") or a bare "17:10:00", for comparing times of day. */
function timeOfDay(raw: string): string {
  return (raw.match(/T(\d{2}:\d{2})/) ?? raw.match(/^(\d{2}:\d{2})/))?.[1] ?? raw;
}
