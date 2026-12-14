'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { ArrowLeft, Ban, Calculator, CalendarPlus, Clock3, Hourglass, IdCard, SmartphoneNfc, FileQuestion } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { EmptyState } from '@/components/ui/EmptyState';
import { ErrorState } from '@/components/ui/ErrorState';
import { Skeleton } from '@/components/ui/Skeleton';
import { StudentPageHeader, studentContent } from '@/components/shell/StudentShell';
import { AttendanceChip, Chip, CodeChip, ExamStateChip, SeatMap, SectionCard } from '@/components/student/StudentBits';
import { useMyExamSchedule } from '@/lib/queries/useMyExamSchedule';
import { mapError } from '@/lib/error-mapping';
import { useNow } from '@/lib/useNow';
import {
  countdownLabel,
  detainReasonText,
  durationMinutes,
  examIcs,
  examState,
  formatExamDate,
  seatDirections,
  timeRange,
} from '@/lib/student-exams';
import type { StudentScheduleEntry } from '@/lib/queries/types';
import { seatNameFromLabel } from '@/lib/seat-name';

function downloadIcs(entry: StudentScheduleEntry) {
  const ics = examIcs(entry);
  if (!ics) return;
  const url = URL.createObjectURL(new Blob([ics], { type: 'text/calendar' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = `${entry.quiz.subjectCode}-${entry.sessionDate}.ics`;
  a.click();
  URL.revokeObjectURL(url);
}

const CHECKLIST = [
  { Icon: IdCard, text: 'Carry your ID card' },
  { Icon: Clock3, text: 'Arrive 15 minutes early' },
  { Icon: SmartphoneNfc, text: 'No phones or smart watches inside', danger: true },
  { Icon: Calculator, text: 'Calculators only if your teacher allows them — see the instructions' },
];

function NotPermittedCard({ entry }: { entry: StudentScheduleEntry }) {
  return (
    <section className="rounded-lg border border-danger-border bg-danger-bg p-4 text-danger-text sm:p-5" data-testid="not-permitted">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-base font-semibold">Not permitted for this exam</h2>
        <Chip tone="danger" icon={<Ban size={12} aria-hidden="true" />} className="bg-danger-text text-white">
          Not permitted
        </Chip>
      </div>
      <p className="mt-2 text-sm">
        Reason: {detainReasonText(entry) ?? 'Not given'}
        {entry.detained?.note ? ` — ${entry.detained.note}` : ''}
      </p>
      <p className="mt-3 text-sm font-semibold">Contact the exam cell if you think this is a mistake. You have no seat for this exam.</p>
    </section>
  );
}

function ExamDetail({ entry, now }: { entry: StudentScheduleEntry; now: number }) {
  const state = examState(entry, now);
  const denied = state === 'NOT_PERMITTED';
  const countdown = countdownLabel(entry, now);
  const minutes = durationMinutes(entry);
  const directions = seatDirections(entry.seatPosition);
  const canMap = !!entry.room && !!entry.seatLabel && !!entry.seatPosition && !!entry.room.rows && !!entry.room.columns;
  const instructions = entry.quiz.instructions?.trim();

  return (
    <>
      <StudentPageHeader
        back={
          <Link href="/student/dashboard" className="mb-2 inline-flex items-center gap-1 text-xs font-medium text-text-muted hover:text-text">
            <ArrowLeft size={14} aria-hidden="true" /> My exams
          </Link>
        }
        title={
          <span className="flex flex-wrap items-center gap-2">
            <CodeChip code={entry.quiz.subjectCode} />
            {entry.quiz.title}
          </span>
        }
        aside={<ExamStateChip state={state} />}
        subtitle={entry.quiz.subjectName}
        actions={
          state !== 'COMPLETED' &&
          !denied && (
            <Button
              variant="secondary"
              className="hidden sm:inline-flex"
              leadingIcon={<CalendarPlus size={16} aria-hidden="true" />}
              onClick={() => downloadIcs(entry)}
            >
              Add to calendar
            </Button>
          )
        }
      />
      <div className={studentContent}>
        <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_380px]">
          <div className="contents lg:flex lg:min-w-0 lg:flex-col lg:gap-5">
            <SectionCard
              title="When"
              testId="exam-when"
              aside={
                countdown && (
                  <Chip tone="info" icon={<Clock3 size={12} aria-hidden="true" />}>
                    {countdown}
                  </Chip>
                )
              }
            >
              <p className="text-2xl font-semibold text-text">{formatExamDate(entry.sessionDate)}</p>
              <p className="mt-1 flex flex-wrap items-center gap-2 font-mono text-sm text-text">
                {timeRange(entry)} IST
                {minutes && <span className="rounded bg-neutral-100 px-1.5 py-0.5 text-xs text-text-muted">{minutes} min</span>}
              </p>
              {state !== 'COMPLETED' && !denied && (
                <Button
                  variant="secondary"
                  className="mt-4 w-full sm:hidden"
                  leadingIcon={<CalendarPlus size={16} aria-hidden="true" />}
                  onClick={() => downloadIcs(entry)}
                >
                  Add to calendar
                </Button>
              )}
            </SectionCard>

            {denied ? (
              <NotPermittedCard entry={entry} />
            ) : entry.room && entry.seatLabel ? (
              <SectionCard
                title="Where"
                subtitle={`${entry.room.building} · Floor ${entry.room.floor}`}
                testId="exam-where"
                aside={
                  <span className="rounded-md bg-neutral-100 px-3 py-1.5 font-mono text-xl font-semibold text-text">{entry.room.roomNumber}</span>
                }
              >
                {canMap && <SeatMap rows={entry.room.rows!} columns={entry.room.columns!} seat={entry.seatPosition!} />}
                <p className="mt-3 text-sm text-text">
                  Your seat is <strong>{seatNameFromLabel(entry.seatLabel)}</strong>
                  {directions ? ` — ${directions}.` : '.'}
                </p>
              </SectionCard>
            ) : (
              <SectionCard title="Where" testId="exam-where" aside={<ExamStateChip state={state === 'WAITLISTED' ? 'WAITLISTED' : 'SEAT_PENDING'} />}>
                <p className="flex items-center justify-center gap-2 rounded-lg bg-neutral-100 px-4 py-6 text-center text-sm text-text-muted">
                  <Hourglass size={16} aria-hidden="true" />
                  {state === 'WAITLISTED'
                    ? "You're on the waitlist — a seat is confirmed if one frees up."
                    : 'Your seat appears here once seating is finalized.'}
                </p>
              </SectionCard>
            )}

            <SectionCard
              className="order-last lg:order-none"
              title="After the exam"
              subtitle="Attendance is recorded by your invigilator during the exam."
              aside={<AttendanceChip status={entry.attendanceStatus} detained={denied} />}
            />
          </div>

          <div className="contents lg:flex lg:flex-col lg:gap-5">
            {!denied && (
              <SectionCard title="Before you go">
                <ul className="flex flex-col gap-3">
                  {CHECKLIST.map(({ Icon, text, danger }) => (
                    <li key={text} className="flex items-center gap-3 text-sm text-text">
                      <span
                        className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-md ${danger ? 'bg-danger-bg text-danger-text' : 'bg-neutral-100 text-text-muted'}`}
                        aria-hidden="true"
                      >
                        <Icon size={16} />
                      </span>
                      {text}
                    </li>
                  ))}
                </ul>
              </SectionCard>
            )}
            <SectionCard title="Instructions from your teacher" testId="exam-instructions">
              {instructions ? (
                <p className="whitespace-pre-line text-sm leading-relaxed text-text">{instructions}</p>
              ) : (
                <p className="text-sm text-text-muted">No special instructions.</p>
              )}
            </SectionCard>
          </div>
        </div>
      </div>
    </>
  );
}

/**
 * Screen 27 — one exam: when, where (a small room map showing only the student's own seat), what to bring, the
 * teacher's instructions and the attendance result. A student sits one quiz per session, so the session id is enough.
 */
export default function StudentExamDetailPage() {
  const params = useParams<{ sessionId: string }>();
  const now = useNow();
  const schedule = useMyExamSchedule();
  const entry = schedule.data?.find((e) => e.examSessionId === params?.sessionId);

  if (schedule.isLoading) {
    return (
      <div className={studentContent}>
        <Skeleton className="mb-4 h-10 w-64" />
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }
  if (schedule.isError) {
    return (
      <div className={studentContent}>
        <ErrorState
          title={mapError(schedule.error).title}
          description={mapError(schedule.error).description}
          onRetry={() => schedule.refetch()}
          retrying={schedule.isFetching}
        />
      </div>
    );
  }
  if (!entry) {
    return (
      <div className={studentContent}>
        <div className="rounded-lg border border-border bg-surface">
          <EmptyState
            icon={<FileQuestion size={28} />}
            title="Exam not found"
            description="This exam isn't on your schedule — it may have been cancelled."
            action={
              <Link href="/student/dashboard" className="text-sm font-medium text-primary-700 hover:underline">
                Back to My exams
              </Link>
            }
          />
        </div>
      </div>
    );
  }
  return <ExamDetail entry={entry} now={now} />;
}
