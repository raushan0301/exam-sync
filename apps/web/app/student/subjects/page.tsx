'use client';

import Link from 'next/link';
import { BookOpen, CalendarDays, KeyRound, LogOut } from 'lucide-react';
import { EmptyState } from '@/components/ui/EmptyState';
import { ErrorState } from '@/components/ui/ErrorState';
import { Skeleton } from '@/components/ui/Skeleton';
import { cn } from '@/components/ui/utils';
import { StudentPageHeader, initialsOf, studentContent } from '@/components/shell/StudentShell';
import { Chip, CodeChip } from '@/components/student/StudentBits';
import { useStudentProfile } from '@/lib/queries/useStudentProfile';
import { useMyExamSchedule } from '@/lib/queries/useMyExamSchedule';
import { useLogout } from '@/lib/mutations/useLogout';
import { mapError } from '@/lib/error-mapping';
import { useNow } from '@/lib/useNow';
import { examHref, formatExamDate, splitSchedule } from '@/lib/student-exams';
import type { StudentProfile, StudentScheduleEntry } from '@/lib/queries/types';

function batchLabel(p: StudentProfile): string {
  return `${p.program.name} · Batch ${p.batch.year}-${p.batch.subsection}`;
}

function ProfileCard({ profile }: { profile: StudentProfile }) {
  const field = 'text-[11px] font-semibold uppercase tracking-wide text-text-muted';
  return (
    <section className="rounded-lg border border-border bg-surface p-4 sm:p-5" aria-label="Profile" data-testid="student-profile">
      <div className="flex items-center gap-4">
        <span
          className="flex h-14 w-14 shrink-0 items-center justify-center rounded-full bg-primary-900 text-lg font-semibold text-white"
          aria-hidden="true"
        >
          {initialsOf(profile.name)}
        </span>
        <div className="min-w-0">
          <p className="truncate text-lg font-semibold text-text">{profile.name}</p>
          <span className="mt-1 inline-block rounded border border-border bg-neutral-50 px-1.5 py-0.5 font-mono text-xs text-text">
            {profile.rollNumber}
          </span>
        </div>
      </div>
      <dl className="mt-4 flex flex-col gap-3 border-t border-border pt-4 text-sm">
        <div>
          <dt className={field}>Email</dt>
          <dd className="mt-0.5 break-all text-text">{profile.email}</dd>
        </div>
        <div>
          <dt className={field}>Program & batch</dt>
          <dd className="mt-0.5 text-text">{batchLabel(profile)}</dd>
        </div>
        {profile.term && (
          <div>
            <dt className={field}>Current semester</dt>
            <dd className="mt-0.5 text-text">
              Semester {profile.term.semester} · {profile.term.academicYear}
            </dd>
          </div>
        )}
      </dl>
      <Link
        href="/change-password"
        className="mt-5 flex min-h-[44px] items-center justify-center gap-2 rounded-md border border-border-strong bg-surface text-sm font-medium text-text hover:bg-neutral-50 sm:min-h-[36px]"
      >
        <KeyRound size={16} aria-hidden="true" /> Change password
      </Link>
    </section>
  );
}

function nextExamFor(code: string, upcoming: StudentScheduleEntry[]): StudentScheduleEntry | undefined {
  return upcoming.find((e) => e.quiz.subjectCode === code);
}

/**
 * Screen 30 — the student's profile and this term's subjects, each with its teachers and the next exam for it.
 * Read-only: enrollment is managed by the department. Data: GET /me/student-profile + GET /me/exam-schedule.
 */
export default function StudentSubjectsPage() {
  const now = useNow(60_000);
  const profile = useStudentProfile();
  const schedule = useMyExamSchedule();
  const logout = useLogout();
  const { upcoming } = splitSchedule(schedule.data ?? [], now);

  return (
    <>
      <StudentPageHeader
        title="My subjects"
        subtitle={profile.data?.term ? `Your profile and subjects for semester ${profile.data.term.semester}` : 'Your profile and subjects'}
      />
      <div className={studentContent}>
        {profile.isLoading ? (
          <div className="grid gap-5 lg:grid-cols-[320px_minmax(0,1fr)]">
            <Skeleton className="h-72 w-full" />
            <Skeleton className="h-72 w-full" />
          </div>
        ) : profile.isError || !profile.data ? (
          <ErrorState
            title={mapError(profile.error).title}
            description={mapError(profile.error).description}
            onRetry={() => profile.refetch()}
            retrying={profile.isFetching}
          />
        ) : (
          <div className="grid items-start gap-6 lg:grid-cols-[320px_minmax(0,1fr)]">
            <div className="flex flex-col gap-3">
              <ProfileCard profile={profile.data} />
              <button
                type="button"
                onClick={() => logout.mutate()}
                className="inline-flex min-h-[44px] items-center justify-center gap-2 text-sm font-medium text-danger-text hover:underline lg:justify-start lg:px-1"
              >
                <LogOut size={16} aria-hidden="true" /> Sign out
              </button>
            </div>

            <section aria-label="Subjects this semester">
              <div className="mb-3 flex flex-col gap-1 sm:flex-row sm:items-end sm:justify-between">
                <h2 className="text-lg font-semibold text-text">Subjects this semester</h2>
                <p className="text-xs text-text-muted">Enrollment is managed by your department</p>
              </div>
              {profile.data.subjects.length === 0 ? (
                <div className="rounded-lg border border-border bg-surface" data-testid="subjects-empty">
                  <EmptyState
                    icon={<BookOpen size={28} />}
                    title="You're not enrolled in any subjects yet."
                    description="Your department adds your subjects each semester."
                  />
                </div>
              ) : (
                <ul className="grid gap-3 sm:grid-cols-2">
                  {profile.data.subjects.map((s) => {
                    const next = nextExamFor(s.code, upcoming);
                    return (
                      <li key={s.subjectId} className="flex flex-col rounded-lg border border-border bg-surface p-4" data-testid="subject-card">
                        <div className="flex items-start justify-between gap-2">
                          <CodeChip code={s.code} />
                          {s.credits != null && <span className="text-xs text-text-muted">{s.credits} credits</span>}
                        </div>
                        <p className="mt-2 font-semibold text-text">{s.name}</p>
                        <p className={cn('mt-0.5 text-sm', s.teachers.length ? 'text-text-muted' : 'text-text-subtle')}>
                          {s.teachers.length ? s.teachers.join(' · ') : 'Teacher not assigned yet'}
                        </p>
                        <div className="mt-3 border-t border-border pt-3">
                          {next ? (
                            <Link href={examHref(next)} className="inline-flex">
                              <Chip tone="info" icon={<CalendarDays size={12} aria-hidden="true" />}>
                                Next: {next.quiz.title} · {formatExamDate(next.sessionDate, 'short')}
                              </Chip>
                            </Link>
                          ) : (
                            <Chip tone="neutral">No exam scheduled</Chip>
                          )}
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>
          </div>
        )}
      </div>
    </>
  );
}
