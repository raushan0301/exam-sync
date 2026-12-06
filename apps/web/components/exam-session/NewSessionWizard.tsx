'use client';

import { useEffect, useMemo, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useQueries } from '@tanstack/react-query';
import { useForm, FormProvider } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { AlertTriangle, ArrowLeft, ArrowRight, Check, CheckCircle2, Clock, Users } from 'lucide-react';
import { Alert, Button, ConfirmationDialog, DateInput, FormField, Input, LoadingState, TimeInput, cn } from '@/components/ui';
import { minutesBetween, MIN_EXAM_MINUTES } from '@/lib/exam-clock';
import { mapError } from '@/lib/error-mapping';
import { apiFetch } from '@/lib/api-client';
import { useCreateExamSession } from '@/lib/mutations/useExamSessionMutations';
import { useQuizzes } from '@/lib/queries/useQuizzes';
import { queryKeys } from '@/lib/queries/queryKeys';
import { formatTime } from '@/lib/format-time';
import type { ConflictCheckResult, ExamSessionDetail, Quiz, QuizDetail } from '@/lib/queries/types';

const TIME_REGEX = /^\d{2}:\d{2}(:\d{2})?$/;

/** "2026-12-14" in India time — the wall-clock calendar exam dates are typed in. */
function todayIso(): string {
  return new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
}

/** "HH:MM" + minutes -> "HH:MM", to derive an end time from a quiz's approved start + duration. */
function addMinutesHHMM(time: string, minutes: number): string {
  const [h, m] = time.split(':').map(Number);
  const total = (h * 60 + m + minutes + 24 * 60) % (24 * 60);
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
}

function formatDuration(minutes: number | null): string {
  if (minutes == null || minutes <= 0) return '—';
  return `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}

function formatDate(iso: string): string {
  return new Date(`${iso.slice(0, 10)}T00:00:00Z`).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' });
}

/** Matches CreateExamSessionDto, plus the wizard's own "not in the past" rule. */
const detailsSchema = z
  .object({
    name: z.string().trim().min(1, 'Name is required.'),
    session_date: z.string().min(1, 'Date is required.'),
    start_time: z.string().regex(TIME_REGEX, 'Pick a start time.'),
    end_time: z.string().regex(TIME_REGEX, 'Pick an end time.'),
  })
  .refine((v) => !v.session_date || v.session_date >= todayIso(), { path: ['session_date'], message: 'The date can’t be in the past.' })
  .refine((v) => (minutesBetween(v.start_time, v.end_time) ?? MIN_EXAM_MINUTES) >= MIN_EXAM_MINUTES, {
    path: ['end_time'],
    message: `End time must be at least ${MIN_EXAM_MINUTES} minutes after the start time.`,
  });

type DetailsValues = z.infer<typeof detailsSchema>;
type Step = 1 | 2 | 3;

interface ApprovedSlot {
  date: string;
  start: string;
  end: string;
}

function approvedSlot(quiz: Quiz): ApprovedSlot | null {
  if (!quiz.preferredDate || !quiz.preferredTime) return null;
  const start = quiz.preferredTime.slice(11, 16) || quiz.preferredTime.slice(0, 5);
  return { date: quiz.preferredDate.slice(0, 10), start, end: addMinutesHHMM(start, quiz.durationMinutes ?? 120) };
}

const LIFECYCLE: { label: string; detail?: string }[] = [
  { label: 'Draft', detail: 'Create the session, set the time window, attach approved quizzes.' },
  { label: 'Assigning Students' },
  { label: 'Room Allocation' },
  { label: 'Seating Generation' },
  { label: 'Ready for Finalization' },
  { label: 'Finalized' },
  { label: 'Notified' },
  { label: 'In Progress' },
  { label: 'Completed' },
];

function StepIndicator({ step }: { step: Step }) {
  const steps = [
    { n: 1, title: 'Details', sub: 'Name & schedule' },
    { n: 2, title: 'Quizzes', sub: 'Approved papers' },
    { n: 3, title: 'Review', sub: 'Conflicts & create' },
  ] as const;
  return (
    <ol aria-label="Steps" className="grid grid-cols-3 gap-2 rounded-lg border border-border bg-surface p-4 shadow-card">
      {steps.map((s) => {
        const done = s.n < step;
        const current = s.n === step;
        return (
          <li key={s.n} className="flex items-center gap-3" aria-current={current ? 'step' : undefined}>
            <span
              className={cn(
                'flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-sm font-semibold',
                done && 'bg-success-text text-white',
                current && 'bg-primary-800 text-white ring-4 ring-primary-100',
                !done && !current && 'border border-border bg-neutral-50 text-text-muted',
              )}
            >
              {done ? <Check size={15} strokeWidth={2.5} aria-hidden="true" /> : s.n}
            </span>
            <span className="min-w-0">
              <span className={cn('block text-sm font-semibold', current || done ? 'text-text' : 'text-text-muted')}>{s.title}</span>
              <span className="hidden text-xs text-text-muted sm:block">{s.sub}</span>
            </span>
          </li>
        );
      })}
    </ol>
  );
}

function Panel({ title, subtitle, children, footer }: { title: string; subtitle: string; children: ReactNode; footer: ReactNode }) {
  return (
    <section className="rounded-lg border border-border bg-surface shadow-card" aria-labelledby="wizard-step-heading">
      <div className="border-b border-border px-6 pb-4 pt-5">
        <h2 id="wizard-step-heading" className="text-xl font-semibold text-text">
          {title}
        </h2>
        <p className="mt-1 text-sm text-text-muted">{subtitle}</p>
      </div>
      <div className="px-6 py-5">{children}</div>
      <div className="flex items-center justify-between gap-3 border-t border-border px-6 py-4">{footer}</div>
    </section>
  );
}

function WhatHappensNext() {
  return (
    <aside className="hidden rounded-lg border border-border bg-surface p-5 shadow-card xl:block" aria-labelledby="next-heading">
      <h2 id="next-heading" className="text-lg font-semibold text-text">
        What happens next
      </h2>
      <p className="mt-1 border-b border-border pb-4 text-xs text-text-muted">Every session moves through these 9 lifecycle stages.</p>
      <ol className="mt-4 flex flex-col gap-1">
        {LIFECYCLE.map((s, i) => (
          <li key={s.label} className={cn('flex gap-3 rounded-md px-3 py-2.5', i === 0 && 'border border-primary-200 bg-primary-50')}>
            <span
              className={cn(
                'flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-semibold',
                i === 0 ? 'bg-primary-800 text-white' : 'border border-border text-text-muted',
              )}
            >
              {i + 1}
            </span>
            <span>
              <span className={cn('block text-sm', i === 0 ? 'font-semibold text-text' : 'text-text-muted')}>{s.label}</span>
              {s.detail && <span className="block text-xs text-text-muted">{s.detail}</span>}
            </span>
          </li>
        ))}
      </ol>
    </aside>
  );
}

/**
 * FACULTY "New exam session" (design 03): 1 Details → 2 Quizzes → 3 Review. Nothing is created until "Create session"
 * on the review step, which runs a dry-run conflict check first (`POST /exam-sessions/conflict-preview`). Creating is
 * still two calls — `POST /exam-sessions` then `PATCH /exam-sessions/{id}/quizzes` — chained here; if the attach fails
 * the faculty lands on the new session, where the quiz panel lets them retry. A quiz's approved slot can fill the
 * schedule in one click; picking a different slot for a quiz that holds rooms asks first, since those holds are
 * released.
 */
export function NewSessionWizard() {
  const router = useRouter();
  const createMutation = useCreateExamSession();
  const approvedQuizzesQuery = useQuizzes({ status: 'APPROVED', all: true });
  const [step, setStep] = useState<Step>(1);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [confirmRelease, setConfirmRelease] = useState(false);
  const [creating, setCreating] = useState(false);
  const [conflicts, setConflicts] = useState<{ state: 'idle' | 'checking' | 'done' | 'error'; result?: ConflictCheckResult; error?: string }>({
    state: 'idle',
  });

  const form = useForm<DetailsValues>({
    resolver: zodResolver(detailsSchema),
    defaultValues: { name: '', session_date: '', start_time: '', end_time: '' },
    mode: 'onTouched',
  });
  const values = form.watch();
  const windowMinutes = values.start_time && values.end_time ? minutesBetween(values.start_time, values.end_time) : null;

  const allQuizzes = approvedQuizzesQuery.data?.items ?? [];
  const available = allQuizzes.filter((q) => !q.examSession);
  const scheduled = allQuizzes.filter((q) => !!q.examSession);
  const selected = available.filter((q) => selectedIds.includes(q.id));
  const withSlots = available.filter((q) => approvedSlot(q));

  // Seats held for a selected quiz are tied to its approved slot — needed to warn before they are released.
  const detailQueries = useQueries({
    queries: selectedIds.map((id) => ({
      queryKey: queryKeys.quiz(id),
      queryFn: () => apiFetch<QuizDetail>(`/quizzes/${id}`),
      staleTime: 10_000,
    })),
  });
  const releasing = useMemo(
    () =>
      selected.filter((q) => {
        const holds = detailQueries[selectedIds.indexOf(q.id)]?.data?.roomHolds ?? [];
        const slot = approvedSlot(q);
        if (holds.length === 0 || !slot) return false;
        return values.session_date !== slot.date || values.start_time.slice(0, 5) !== slot.start || values.end_time.slice(0, 5) !== slot.end;
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [selected, detailQueries, values.session_date, values.start_time, values.end_time],
  );

  function applySlot(quiz: Quiz) {
    const slot = approvedSlot(quiz);
    if (!slot) return;
    form.setValue('session_date', slot.date, { shouldValidate: true, shouldDirty: true });
    form.setValue('start_time', slot.start, { shouldValidate: true, shouldDirty: true });
    form.setValue('end_time', slot.end, { shouldValidate: true, shouldDirty: true });
    if (!form.getValues('name')) form.setValue('name', `${quiz.title} — Exam`, { shouldValidate: true });
  }

  function toggle(id: string) {
    setSelectedIds((ids) => (ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id]));
  }

  async function goToQuizzes() {
    if (await form.trigger()) setStep(2);
  }

  // Review step: dry-run the conflict check for exactly what will be created.
  const checkKey = JSON.stringify([selectedIds, values.session_date, values.start_time, values.end_time]);
  useEffect(() => {
    if (step !== 3 || selectedIds.length === 0) return;
    let cancelled = false;
    setConflicts({ state: 'checking' });
    apiFetch<ConflictCheckResult>('/exam-sessions/conflict-preview', {
      method: 'POST',
      body: { quiz_ids: selectedIds, session_date: values.session_date, start_time: values.start_time, end_time: values.end_time },
    })
      .then((result) => !cancelled && setConflicts({ state: 'done', result }))
      .catch((err) => !cancelled && setConflicts({ state: 'error', error: mapError(err).description }));
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step, checkKey]);

  async function create() {
    setSubmitError(null);
    setCreating(true);
    try {
      const session = await createMutation.mutateAsync(form.getValues());
      try {
        await apiFetch<ExamSessionDetail>(`/exam-sessions/${session.id}/quizzes`, { method: 'PATCH', body: { add: selectedIds, remove: [] } });
      } catch {
        // The session exists but the attach failed (e.g. a conflict that appeared since the check) — open it, where
        // the quiz panel shows the reason and lets the faculty retry, instead of losing the session.
      }
      router.push(`/faculty/exam-sessions/${session.id}`);
    } catch (err) {
      setSubmitError(mapError(err).description);
      setCreating(false);
    }
  }

  function onCreate() {
    if (releasing.length > 0) setConfirmRelease(true);
    else void create();
  }

  if (approvedQuizzesQuery.isLoading) return <LoadingState label="Loading your approved quizzes…" />;

  const hard = conflicts.result?.hard ?? [];
  const warnings = conflicts.result?.warnings ?? [];
  const totalStudents = selected.reduce((sum, q) => sum + (q.studentCount ?? 0), 0);

  return (
    <div className="flex flex-col gap-6">
      <nav aria-label="Breadcrumb" className="flex items-center gap-3 border-b border-border pb-4 text-sm">
        <Link href="/faculty/exam-sessions" className="flex items-center gap-1.5 font-medium text-text-muted hover:text-text">
          <ArrowLeft size={15} aria-hidden="true" /> Exam Sessions
        </Link>
        <span className="text-text-subtle" aria-hidden="true">
          /
        </span>
        <h1 className="text-xl font-semibold text-text">New exam session</h1>
      </nav>

      <div className="grid gap-6 xl:grid-cols-[minmax(0,720px)_minmax(0,1fr)] xl:gap-10">
        <div className="flex flex-col gap-5">
          <StepIndicator step={step} />

          {step === 1 && (
            <FormProvider {...form}>
              <form
                noValidate
                onSubmit={(e) => {
                  e.preventDefault();
                  void goToQuizzes();
                }}
              >
                <Panel
                  title="Session details"
                  subtitle="Set the session name, date, and exam time window."
                  footer={
                    <>
                      <Button type="button" variant="tertiary" onClick={() => router.push('/faculty/exam-sessions')}>
                        Cancel
                      </Button>
                      <Button type="submit">
                        Next: Quizzes <ArrowRight className="h-4 w-4" aria-hidden="true" />
                      </Button>
                    </>
                  }
                >
                  <div className="flex flex-col gap-4">
                    {withSlots.length > 0 && (
                      <div className="rounded-md border border-border bg-neutral-50 p-3">
                        <p className="text-xs font-semibold uppercase tracking-wide text-text-muted">Use a quiz’s approved slot</p>
                        <div className="mt-2 flex flex-wrap gap-2">
                          {withSlots.map((q) => {
                            const slot = approvedSlot(q)!;
                            return (
                              <button
                                key={q.id}
                                type="button"
                                onClick={() => applySlot(q)}
                                className="rounded-md border border-border bg-surface px-2.5 py-1.5 text-left text-xs hover:border-primary-300 focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary-500"
                              >
                                <span className="block font-medium text-text">{q.title}</span>
                                <span className="font-mono text-text-muted">
                                  {formatDate(slot.date)} · {slot.start}–{slot.end}
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}
                    <FormField<DetailsValues> name="name" label="Session name" required>
                      {(field) => (
                        <Input
                          {...field}
                          placeholder="B.Tech CSE Sem 5 – Mid-Term"
                          value={(field.value as string) ?? ''}
                          onChange={(e) => field.onChange(e.target.value)}
                        />
                      )}
                    </FormField>
                    <div className="grid gap-4 sm:grid-cols-[1.2fr_1fr_1fr_auto]">
                      <FormField<DetailsValues> name="session_date" label="Date" required>
                        {(field) => (
                          <DateInput {...field} min={todayIso()} value={(field.value as string) ?? ''} onChange={(e) => field.onChange(e.target.value)} />
                        )}
                      </FormField>
                      <FormField<DetailsValues> name="start_time" label="Start time" required>
                        {(field) => (
                          <TimeInput id={field.id} ariaLabel="Start time" value={(field.value as string) ?? ''} onChange={(v) => field.onChange(v)} />
                        )}
                      </FormField>
                      <FormField<DetailsValues> name="end_time" label="End time" required>
                        {(field) => <TimeInput id={field.id} ariaLabel="End time" value={(field.value as string) ?? ''} onChange={(v) => field.onChange(v)} />}
                      </FormField>
                      <div>
                        <p className="mb-1.5 text-sm font-medium text-text">Duration</p>
                        <p className="flex h-10 items-center rounded-md border border-border bg-neutral-50 px-3 font-mono text-sm text-text" aria-live="polite">
                          {formatDuration(windowMinutes)}
                        </p>
                      </div>
                    </div>
                  </div>
                </Panel>
              </form>
            </FormProvider>
          )}

          {step === 2 && (
            <Panel
              title="Quizzes"
              subtitle="Pick the approved quizzes students sit in this session. Quizzes that share students need separate sessions."
              footer={
                <>
                  <Button type="button" variant="tertiary" onClick={() => setStep(1)}>
                    <ArrowLeft className="h-4 w-4" aria-hidden="true" /> Back
                  </Button>
                  <Button type="button" disabled={selectedIds.length === 0} onClick={() => setStep(3)}>
                    Next: Review <ArrowRight className="h-4 w-4" aria-hidden="true" />
                  </Button>
                </>
              }
            >
              {allQuizzes.length === 0 ? (
                <div className="py-8 text-center">
                  <p className="text-base font-medium text-text">No approved quizzes yet</p>
                  <p className="mt-1 text-sm text-text-muted">Submit a quiz for admin approval — once it is approved you can schedule it here.</p>
                  <Link href="/faculty/quizzes" className="mt-3 inline-block text-sm font-medium text-primary-700 hover:underline">
                    Go to my quizzes
                  </Link>
                </div>
              ) : (
                <ul className="flex flex-col gap-3" aria-label="Approved quizzes">
                  {available.length === 0 && (
                    <li className="rounded-md border border-border bg-neutral-50 p-4 text-sm text-text-muted">
                      All your approved quizzes are already scheduled. Attach an extra quiz from an existing session instead.
                    </li>
                  )}
                  {available.map((q) => {
                    const checked = selectedIds.includes(q.id);
                    const slot = approvedSlot(q);
                    const tooLong = q.durationMinutes != null && windowMinutes != null && q.durationMinutes > windowMinutes;
                    const offSlot =
                      slot && (slot.date !== values.session_date || slot.start !== values.start_time.slice(0, 5) || slot.end !== values.end_time.slice(0, 5));
                    return (
                      <li key={q.id}>
                        <label
                          className={cn(
                            'flex cursor-pointer gap-3 rounded-lg border p-4 transition-colors',
                            checked ? 'border-primary-500 bg-primary-50' : 'border-border hover:border-primary-300',
                          )}
                        >
                          <input type="checkbox" className="mt-1 h-4 w-4 accent-primary-700" checked={checked} onChange={() => toggle(q.id)} />
                          <span className="min-w-0 flex-1">
                            <span className="flex flex-wrap items-baseline justify-between gap-2">
                              <span className="font-semibold text-text">{q.title}</span>
                              {q.subject && <span className="font-mono text-xs text-text-muted">{q.subject.code}</span>}
                            </span>
                            <span className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1 text-xs text-text-muted">
                              {q.subject && <span>{q.subject.name}</span>}
                              {q.batchLabels && q.batchLabels.length > 0 && <span>Batch {q.batchLabels.join(', ')}</span>}
                              <span className="inline-flex items-center gap-1">
                                <Clock size={12} aria-hidden="true" /> {q.durationMinutes ? `${q.durationMinutes} min` : 'No duration set'}
                              </span>
                              <span className="inline-flex items-center gap-1">
                                <Users size={12} aria-hidden="true" /> {q.studentCount ?? 0} students
                              </span>
                              {slot && (
                                <span className="font-mono">
                                  Approved for {formatDate(slot.date)} · {formatTime(q.preferredTime)}
                                </span>
                              )}
                            </span>
                            {tooLong && (
                              <span className="mt-2 flex items-center gap-1.5 text-xs font-medium text-warning-text">
                                <AlertTriangle size={13} aria-hidden="true" /> This quiz runs {q.durationMinutes} min — longer than the {windowMinutes}-min session
                                window.
                              </span>
                            )}
                            {offSlot && checked && (
                              <span className="mt-2 flex flex-wrap items-center gap-2 text-xs text-text-muted">
                                Your session is at a different time than this quiz was approved for.
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.preventDefault();
                                    applySlot(q);
                                  }}
                                  className="font-medium text-primary-700 hover:underline"
                                >
                                  Use {slot.start}–{slot.end} on {formatDate(slot.date)}
                                </button>
                              </span>
                            )}
                          </span>
                        </label>
                      </li>
                    );
                  })}
                  {scheduled.map((q) => (
                    <li key={q.id} className="flex items-center justify-between gap-3 rounded-lg border border-border bg-neutral-50 p-4 opacity-80">
                      <span>
                        <span className="block font-semibold text-text-muted">{q.title}</span>
                        <span className="text-xs text-text-muted">Already scheduled{q.examSession?.name ? ` in “${q.examSession.name}”` : ''}</span>
                      </span>
                      <Link href={`/faculty/exam-sessions/${q.examSession!.id}`} className="shrink-0 text-sm font-medium text-primary-700 hover:underline">
                        Open session
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </Panel>
          )}

          {step === 3 && (
            <Panel
              title="Review"
              subtitle="Check the summary and conflicts, then create the session."
              footer={
                <>
                  <Button type="button" variant="tertiary" onClick={() => setStep(2)}>
                    <ArrowLeft className="h-4 w-4" aria-hidden="true" /> Back
                  </Button>
                  <Button type="button" onClick={onCreate} loading={creating} disabled={conflicts.state === 'checking' || hard.length > 0}>
                    Create session
                  </Button>
                </>
              }
            >
              <div className="flex flex-col gap-5">
                {submitError && <Alert color="danger">{submitError}</Alert>}
                <dl className="grid gap-x-6 gap-y-3 rounded-lg border border-border bg-neutral-50 p-4 text-sm sm:grid-cols-2">
                  <div>
                    <dt className="text-xs font-semibold uppercase tracking-wide text-text-muted">Session</dt>
                    <dd className="mt-0.5 font-semibold text-text">{values.name}</dd>
                  </div>
                  <div>
                    <dt className="text-xs font-semibold uppercase tracking-wide text-text-muted">When</dt>
                    <dd className="mt-0.5 font-mono text-text">
                      {values.session_date && formatDate(values.session_date)} · {formatTime(values.start_time)} – {formatTime(values.end_time)} (
                      {formatDuration(windowMinutes)})
                    </dd>
                  </div>
                  <div className="sm:col-span-2">
                    <dt className="text-xs font-semibold uppercase tracking-wide text-text-muted">
                      Quizzes ({selected.length}) · {totalStudents} students
                    </dt>
                    <dd className="mt-1 flex flex-wrap gap-1.5">
                      {selected.map((q) => (
                        <span key={q.id} className="rounded-sm bg-surface px-2 py-0.5 text-xs font-medium text-text ring-1 ring-border">
                          {q.title}
                        </span>
                      ))}
                    </dd>
                  </div>
                </dl>

                <div aria-live="polite">
                  {conflicts.state === 'checking' && <p className="text-sm text-text-muted">Checking for conflicts…</p>}
                  {conflicts.state === 'error' && (
                    <Alert color="warning" title="Couldn’t run the conflict check">
                      {conflicts.error} You can still create the session — conflicts are checked again when the quizzes are attached.
                    </Alert>
                  )}
                  {conflicts.state === 'done' && hard.length === 0 && (
                    <p className="flex items-center gap-2 rounded-md border border-success-border bg-success-bg px-3 py-2.5 text-sm font-medium text-success-text">
                      <CheckCircle2 size={16} aria-hidden="true" /> No conflicts — no student is double-booked at this time.
                    </p>
                  )}
                  {hard.length > 0 && (
                    <Alert color="danger" title={`${hard.length} conflict${hard.length === 1 ? '' : 's'} to fix first`}>
                      <ul className="mt-1 list-disc pl-5">
                        {hard.map((c, i) => (
                          <li key={i}>{c.message}</li>
                        ))}
                      </ul>
                      <p className="mt-2">Go back to change the time or the quizzes.</p>
                    </Alert>
                  )}
                  {warnings.length > 0 && (
                    <Alert color="warning" title="Worth a look" className="mt-3">
                      <ul className="list-disc pl-5">
                        {warnings.map((c, i) => (
                          <li key={i}>{c.message}</li>
                        ))}
                      </ul>
                    </Alert>
                  )}
                </div>
              </div>
            </Panel>
          )}
        </div>

        <WhatHappensNext />
      </div>

      <ConfirmationDialog
        open={confirmRelease}
        onOpenChange={(next) => {
          if (!next) setConfirmRelease(false);
        }}
        title="Different date or time — held rooms will be released"
        description={`The rooms approved for ${releasing.map((q) => `“${q.title}”`).join(', ')} are held for ${releasing
          .map((q) => {
            const s = approvedSlot(q)!;
            return `${s.date}, ${s.start}–${s.end}`;
          })
          .join('; ')}. You are creating the session for a different date or time, so: the held rooms will be released (you will be notified); their availability is checked again for the new time when you request or allocate rooms; and if a room is not free then, you will need to request rooms again and an admin must approve them.`}
        confirmLabel="Release rooms and continue"
        cancelLabel="Keep the approved time"
        loading={creating}
        onConfirm={async () => {
          setConfirmRelease(false);
          await create();
        }}
      />
    </div>
  );
}
