'use client';

import { useEffect, useMemo, type ReactNode } from 'react';
import { CheckCircle2, Circle, Info, Save, Send } from 'lucide-react';
import { useForm, FormProvider, Controller } from 'react-hook-form';
import { z } from 'zod';
import { Input, Select, Textarea, DateInput, TimeInput, Checkbox, FormField, Button, Alert, cn } from '@/components/ui';
import { useSubjects } from '@/lib/queries/useSubjects';
import { useBatches } from '@/lib/queries/useBatches';
import { useMyFaculty } from '@/lib/queries/useFaculty';
import { useFacultyAssignments } from '@/lib/queries/useFacultyAssignments';
import { useEligibleStudentCount } from '@/lib/queries/useEligibleStudentCount';
import type { Quiz } from '@/lib/queries/types';
import { EXAM_TYPES } from './exam-types';
import { ExamCalendar } from './ExamCalendar';

/**
 * Matches CreateQuizDto/UpdateQuizDto (apps/api/src/modules/quiz/dto)
 * exactly. `student_count` (the expected headcount for this quiz's
 * cohort) replaces the old `total_marks`/`question_count` fields — it's
 * what RoomSuggestionService sizes rooms/classes against once the exam
 * session is built, so it's required, not optional. `preferred_date` and
 * `preferred_time` are also required — a faculty must commit to a slot up
 * front rather than leaving scheduling to fill in later.
 */
export const quizFormSchema = z.object({
  title: z.string().min(1, 'Title is required.'),
  subject_id: z.string().uuid('Select a subject.'),
  batch_ids: z.array(z.string().uuid()).min(1, 'Select at least one batch.'),
  academic_year: z.string().min(1, 'Academic year is required.'),
  semester: z.coerce.number().int('Semester must be a whole number.').min(1, 'Semester must be at least 1.'),
  duration_minutes: z.union([z.coerce.number().int().min(10, 'An exam must be at least 10 minutes long.'), z.literal('')]).optional(),
  student_count: z.coerce.number().int('Number of students must be a whole number.').min(1, 'Number of students is required.'),
  instructions: z.string().optional(),
  quiz_type: z.string().trim().min(1, 'Exam type is required.'),
  preferred_date: z.string().min(1, 'Preferred date is required.'),
  preferred_time: z
    .string()
    .min(1, 'Preferred time is required.')
    .regex(/^\d{2}:\d{2}(:\d{2})?$/, 'Preferred time must be in HH:MM format.'),
});

export type QuizFormValues = z.infer<typeof quizFormSchema>;

/**
 * Edit-mode variant: `batch_ids` has no minimum. `GET /quizzes/{id}` does
 * not return the quiz's current batch assignments anywhere (verified —
 * quiz-access.repository.ts returns the raw `Quiz` row only, and there is
 * no `GET /quizzes/{id}/batches` endpoint on the real backend) so the
 * edit form cannot pre-check the quiz's existing batches. `batch_ids` is
 * therefore optional here and omitted from the PATCH payload entirely
 * when the faculty leaves every checkbox unchecked — `UpdateQuizDto`
 * treats an absent `batch_ids` as "leave existing assignments unchanged,"
 * which is the only way to edit a quiz without forcing a re-selection of
 * every batch on every save. See the milestone report for this gap.
 */
export const editQuizFormSchema = quizFormSchema.extend({
  batch_ids: z.array(z.string().uuid()),
});
export type EditQuizFormValues = z.infer<typeof editQuizFormSchema>;

export function defaultQuizFormValues(quiz?: Quiz | null, batchIds?: string[]): QuizFormValues {
  return {
    title: quiz?.title ?? '',
    subject_id: quiz?.subjectId ?? '',
    batch_ids: batchIds ?? [],
    academic_year: quiz?.academicYear ?? '',
    semester: quiz?.semester ?? 1,
    duration_minutes: quiz?.durationMinutes ?? '',
    student_count: quiz?.studentCount ?? ('' as unknown as number),
    instructions: quiz?.instructions ?? '',
    quiz_type: quiz?.quizType ?? '',
    preferred_date: quiz?.preferredDate ? quiz.preferredDate.slice(0, 10) : '',
    // The API sends "1970-01-01T10:00:00.000Z" (a time on a dummy date); a bare "10:00:00" works too.
    preferred_time: quiz?.preferredTime?.match(/(?:^|T)(\d{2}:\d{2})/)?.[1] ?? '',
  };
}

/**
 * Strips empty-string optional numeric fields down to `undefined` before
 * sending to the API. `omitEmptyBatchIds` (edit mode) drops `batch_ids`
 * from the payload entirely when none are checked, so PATCH leaves the
 * quiz's existing batch assignments untouched instead of clearing them.
 */
export function toQuizApiPayload(values: QuizFormValues, omitEmptyBatchIds = false) {
  return {
    title: values.title,
    subject_id: values.subject_id,
    batch_ids: omitEmptyBatchIds && values.batch_ids.length === 0 ? undefined : values.batch_ids,
    academic_year: values.academic_year,
    semester: Number(values.semester),
    duration_minutes: values.duration_minutes === '' || values.duration_minutes === undefined ? undefined : Number(values.duration_minutes),
    student_count: Number(values.student_count),
    instructions: values.instructions || undefined,
    quiz_type: values.quiz_type || undefined,
    preferred_date: values.preferred_date,
    preferred_time: values.preferred_time,
  };
}


/** Exam types offered as a segmented control; a quiz saved earlier with another free-text value keeps it as a fifth option. */
export { EXAM_TYPES };

function FormSection({ step, title, aside, children }: { step: number; title: string; aside?: ReactNode; children: ReactNode }) {
  return (
    <section className="rounded-xl border border-border bg-surface p-5 shadow-sm sm:p-6">
      <header className="mb-5 flex items-baseline justify-between gap-3">
        <h2 className="text-lg font-semibold text-text">
          {step}. {title}
        </h2>
        {aside && <span className="text-xs text-text-muted">{aside}</span>}
      </header>
      <div className="flex flex-col gap-4">{children}</div>
    </section>
  );
}

function SummaryRow({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-3 text-xs">
      <dt className="text-text-muted">{label}</dt>
      <dd className="text-right tabular-nums text-text">{value || '—'}</dd>
    </div>
  );
}

export interface QuizFormProps {
  form: ReturnType<typeof useForm<QuizFormValues>>;
  /** `intent` says which button was pressed: the primary one, or the secondary one (`secondaryLabel`). */
  onSubmit: (values: QuizFormValues, intent: 'primary' | 'secondary') => void | Promise<void>;
  submitLabel: string;
  /** Optional second action beside the primary one (e.g. "Save draft"); it validates the same way. */
  secondaryLabel?: string;
  /** Which button is busy while `submitting`. */
  pendingIntent?: 'primary' | 'secondary';
  /** Shown at the top of the summary card ("Review what will be sent for admin approval"). */
  summaryNote?: string;
  submitting?: boolean;
  rootError?: string;
  /** Auto-fill "Number of Students" from real enrollment as subject/batches/year/semester are picked — only sensible for a brand-new quiz (a pre-filled edit-mode value would otherwise get silently overwritten on load). */
  autoFillStudentCount?: boolean;
  /** The quiz being edited, so the exam calendar doesn't count it as clashing with itself. */
  quizId?: string;
}

/**
 * Shared create/edit quiz form — used at faculty/quizzes/new and from the
 * quiz detail page's edit mode. Subject is a single Select (useSubjects);
 * batches are a checkbox list (useBatches) since there is no existing
 * multi-select primitive and the batch count per program is small.
 */
export function QuizForm({
  form,
  onSubmit,
  submitLabel,
  secondaryLabel,
  pendingIntent = 'primary',
  summaryNote = 'Review what will be sent for admin approval.',
  submitting,
  rootError,
  autoFillStudentCount = false,
  quizId,
}: QuizFormProps) {
  const { data: subjectsData } = useSubjects({ all: true, isActive: true });
  const { data: batchesData } = useBatches({ all: true, status: 'ACTIVE' });
  const { data: myFaculty, isLoading: facultyLoading } = useMyFaculty();
  const { data: assignmentsData, isLoading: assignmentsLoading } = useFacultyAssignments(myFaculty?.id, { all: true });
  const loadingAssignments = facultyLoading || (!!myFaculty?.id && assignmentsLoading);

  const watchedSubjectId = form.watch('subject_id');
  const watchedBatchIds = form.watch('batch_ids');
  const watchedAcademicYear = form.watch('academic_year');
  const watchedSemester = form.watch('semester');

  const activeAssignments = useMemo(
    () => (assignmentsData?.items ?? []).filter((a) => !a.endedAt),
    [assignmentsData],
  );
  // Scope strictly to the faculty's assignments whenever a Faculty profile resolves.
  // Falls back to all subjects/batches only for non-faculty actors (e.g. Admin edit mode).
  const scopeToFaculty = !!myFaculty?.id;
  const hasAssignments = activeAssignments.length > 0;

  // Scope subjects to the faculty's active assignments when available.
  const subjectOptions = useMemo(() => {
    if (loadingAssignments) return [];
    const allSubjects = subjectsData?.items ?? [];
    if (!scopeToFaculty) {
      return allSubjects.map((s) => ({ value: s.id, label: `${s.code} — ${s.name}` }));
    }
    const assignedIds = new Set(activeAssignments.map((a) => a.subjectId));
    return allSubjects
      .filter((s) => assignedIds.has(s.id) || s.id === watchedSubjectId)
      .map((s) => ({ value: s.id, label: `${s.code} — ${s.name}` }));
  }, [subjectsData, loadingAssignments, scopeToFaculty, activeAssignments, watchedSubjectId]);

  // Scope batches to the selected subject's active assignments when available.
  const subjectAssignments = useMemo(
    () => activeAssignments.filter((a) => a.subjectId === watchedSubjectId),
    [activeAssignments, watchedSubjectId],
  );

  const batches = useMemo(() => {
    const allBatches = batchesData?.items ?? [];
    if (!scopeToFaculty) return allBatches;
    if (!watchedSubjectId) return [];
    const assignedBatchIds = new Set(subjectAssignments.map((a) => a.batchId));
    return allBatches.filter((b) => assignedBatchIds.has(b.id));
  }, [batchesData, scopeToFaculty, watchedSubjectId, subjectAssignments]);

  // Derive valid academic years & semesters from matching active assignments.
  const matchingAssignments = useMemo(() => {
    if (subjectAssignments.length === 0) return [];
    if (watchedBatchIds.length === 0) return subjectAssignments;
    const selectedSet = new Set(watchedBatchIds);
    const filtered = subjectAssignments.filter((a) => selectedSet.has(a.batchId));
    return filtered.length > 0 ? filtered : subjectAssignments;
  }, [subjectAssignments, watchedBatchIds]);

  const yearOptions = useMemo(() => {
    const years = Array.from(new Set(matchingAssignments.map((a) => a.academicYear))).sort().reverse();
    return years.map((y) => ({ value: y, label: y }));
  }, [matchingAssignments]);

  const semesterOptions = useMemo(() => {
    const forYear = watchedAcademicYear
      ? matchingAssignments.filter((a) => a.academicYear === watchedAcademicYear)
      : matchingAssignments;
    const source = forYear.length > 0 ? forYear : matchingAssignments;
    const semesters = Array.from(new Set(source.map((a) => a.semester))).sort((a, b) => a - b);
    return semesters.map((s) => ({ value: String(s), label: `Semester ${s}` }));
  }, [matchingAssignments, watchedAcademicYear]);

  // When subject changes in create mode, prune batches not assigned to it (and auto-check if only 1 batch).
  useEffect(() => {
    if (!autoFillStudentCount || !hasAssignments || !watchedSubjectId) return;
    if (subjectAssignments.length === 0) return;
    const validIds = new Set(batches.map((b) => b.id));
    const pruned = watchedBatchIds.filter((id) => validIds.has(id));
    if (pruned.length !== watchedBatchIds.length) {
      form.setValue('batch_ids', pruned, { shouldValidate: true });
    } else if (batches.length === 1 && watchedBatchIds.length === 0) {
      form.setValue('batch_ids', [batches[0].id], { shouldValidate: true });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoFillStudentCount, hasAssignments, watchedSubjectId, batches]);

  // Auto-select academic year & semester from matching assignments when creating a quiz.
  useEffect(() => {
    if (!autoFillStudentCount || yearOptions.length === 0) return;
    const validYears = yearOptions.map((o) => o.value);
    if (!watchedAcademicYear || !validYears.includes(watchedAcademicYear)) {
      form.setValue('academic_year', validYears[0], { shouldValidate: true });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoFillStudentCount, yearOptions]);

  useEffect(() => {
    if (!autoFillStudentCount || semesterOptions.length === 0) return;
    const validSemesters = semesterOptions.map((o) => Number(o.value));
    if (!watchedSemester || !validSemesters.includes(Number(watchedSemester))) {
      form.setValue('semester', validSemesters[0], { shouldValidate: true });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoFillStudentCount, semesterOptions]);

  // Auto-fills "Number of Students" from real enrollment as soon as
  // subject + batches + academic year + semester are all picked — the
  // faculty can still freely overwrite it; once they've typed their own
  // value (`isDirty`), a later batch/subject change no longer clobbers it.
  const eligibleCountQuery = useEligibleStudentCount({
    subjectId: autoFillStudentCount ? watchedSubjectId : '',
    batchIds: autoFillStudentCount ? watchedBatchIds : [],
    academicYear: autoFillStudentCount ? watchedAcademicYear : '',
    semester: autoFillStudentCount ? watchedSemester : '',
  });
  useEffect(() => {
    if (!autoFillStudentCount) return;
    if (eligibleCountQuery.data === undefined) return;
    if (form.formState.dirtyFields.student_count) return;
    form.setValue('student_count', eligibleCountQuery.data.count, { shouldValidate: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoFillStudentCount, eligibleCountQuery.data]);

  const values = form.watch();
  const subjectLabel = subjectOptions.find((o) => o.value === values.subject_id)?.label ?? '';
  const subjectCode = subjectLabel.split(' — ')[0];
  const typeLabel = EXAM_TYPES.find((t) => t.value === values.quiz_type)?.label ?? values.quiz_type;
  const examTypes = values.quiz_type && !EXAM_TYPES.some((t) => t.value === values.quiz_type) ? [...EXAM_TYPES, { value: values.quiz_type, label: values.quiz_type }] : EXAM_TYPES;
  const checks = [
    { label: 'Subject and batch selected', done: !!values.subject_id && values.batch_ids.length > 0 },
    { label: 'Quiz title and exam type', done: !!values.title?.trim() && !!values.quiz_type?.trim() },
    { label: 'Duration and student count', done: values.duration_minutes !== '' && values.duration_minutes !== undefined && Number(values.student_count) > 0 },
    { label: 'Preferred schedule set', done: !!values.preferred_date && !!values.preferred_time },
  ];
  const errorCount = Object.keys(form.formState.errors).filter((k) => k !== 'root').length;
  const submitWith = (intent: 'primary' | 'secondary') => form.handleSubmit((v) => onSubmit(v, intent));

  return (
    <FormProvider {...form}>
      <form className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_320px]" onSubmit={submitWith('primary')} noValidate>
        <div className="flex min-w-0 flex-col gap-5">
          {rootError && <Alert color="danger">{rootError}</Alert>}
          {form.formState.submitCount > 0 && errorCount > 0 && (
            <div data-testid="quiz-form-errors">
              <Alert color="danger">
                {errorCount} {errorCount === 1 ? 'error prevents' : 'errors prevent'} saving — fix the highlighted fields.
              </Alert>
            </div>
          )}
          {scopeToFaculty && !loadingAssignments && !hasAssignments && (
            <Alert color="warning">
              You have no active teaching assignments yet. Ask an administrator to assign you to a subject and batch before creating a quiz.
            </Alert>
          )}

          <FormSection step={1} title="Subject" aside={hasAssignments ? 'Assigned subjects only' : undefined}>
            <FormField<QuizFormValues> name="subject_id" label="Subject" required>
              {(field) => (
                <Select
                  {...field}
                  value={(field.value as string) ?? ''}
                  onChange={(e) => field.onChange(e.target.value)}
                  options={subjectOptions}
                  placeholder={loadingAssignments ? 'Loading assigned subjects…' : 'Select a subject'}
                />
              )}
            </FormField>

            <Controller
              name="batch_ids"
              control={form.control}
              render={({ field, fieldState }) => {
                const currentSelected = field.value as string[];
                const allSelected = batches.length > 0 && batches.every((b) => currentSelected.includes(b.id));
                return (
                  <fieldset className="flex flex-col gap-2">
                    <div className="flex items-baseline justify-between gap-2">
                      <legend className="text-sm font-medium text-text">
                        Batches <span className="text-danger-text">*</span>
                      </legend>
                      {batches.length > 1 && (
                        <button
                          type="button"
                          onClick={() => field.onChange(allSelected ? [] : batches.map((b) => b.id))}
                          className="text-xs font-medium text-primary-700 hover:text-primary-900"
                        >
                          {allSelected ? 'Clear all' : 'Select all'}
                        </button>
                      )}
                    </div>
                    {scopeToFaculty && !watchedSubjectId ? (
                      <p className="text-sm text-text-muted">Select a subject first to see its assigned batches.</p>
                    ) : batches.length === 0 ? (
                      <p className="text-sm text-text-muted">No active batches available.</p>
                    ) : (
                      <div className="flex flex-wrap gap-2">
                        {batches.map((b) => {
                          const checked = currentSelected.includes(b.id);
                          return (
                            <div
                              key={b.id}
                              className={cn(
                                'rounded-md border px-3 text-sm',
                                checked ? 'border-primary-600 bg-primary-50 text-primary-900' : 'border-border bg-surface text-text hover:bg-neutral-50',
                              )}
                            >
                              <Checkbox
                                label={`${b.section}/${b.subsection} (${b.year})`}
                                checked={checked}
                                onChange={(e) => field.onChange(e.target.checked ? [...currentSelected, b.id] : currentSelected.filter((id) => id !== b.id))}
                              />
                            </div>
                          );
                        })}
                      </div>
                    )}
                    {fieldState.error && (
                      <p role="alert" className="text-xs text-danger-text">
                        {fieldState.error.message}
                      </p>
                    )}
                  </fieldset>
                );
              }}
            />

            <div className="grid gap-4 sm:grid-cols-2">
              <FormField<QuizFormValues> name="academic_year" label="Academic Year" required>
                {(field) =>
                  yearOptions.length > 0 ? (
                    <Select {...field} value={(field.value as string) ?? ''} onChange={(e) => field.onChange(e.target.value)} options={yearOptions} placeholder="Select academic year" />
                  ) : (
                    <Input {...field} value={(field.value as string) ?? ''} onChange={(e) => field.onChange(e.target.value)} placeholder="2025-2026" />
                  )
                }
              </FormField>
              <FormField<QuizFormValues> name="semester" label="Semester" required>
                {(field) =>
                  semesterOptions.length > 0 ? (
                    <Select
                      {...field}
                      value={field.value !== undefined && field.value !== null ? String(field.value) : ''}
                      onChange={(e) => field.onChange(e.target.value === '' ? '' : Number(e.target.value))}
                      options={semesterOptions}
                      placeholder="Select semester"
                    />
                  ) : (
                    <Input
                      type="number"
                      min={1}
                      {...field}
                      value={(field.value as number | string) ?? ''}
                      onChange={(e) => field.onChange(e.target.value === '' ? '' : Number(e.target.value))}
                    />
                  )
                }
              </FormField>
            </div>
          </FormSection>

          <FormSection step={2} title="Details">
            <FormField<QuizFormValues> name="title" label="Quiz title" required>
              {(field) => <Input {...field} value={(field.value as string) ?? ''} onChange={(e) => field.onChange(e.target.value)} placeholder="e.g. DBMS Mid-Term Assessment" />}
            </FormField>

            <FormField<QuizFormValues> name="quiz_type" label="Exam Type" required>
              {(field) => (
                <div role="radiogroup" aria-label="Exam Type" id={field.id} className="grid grid-cols-2 gap-1 rounded-lg bg-neutral-100 p-1 sm:grid-cols-4">
                  {examTypes.map((t) => {
                    const on = field.value === t.value;
                    return (
                      <button
                        key={t.value}
                        type="button"
                        role="radio"
                        aria-checked={on}
                        onClick={() => field.onChange(t.value)}
                        className={cn(
                          'h-9 rounded-md text-sm font-medium transition-colors',
                          on ? 'bg-surface text-primary-900 shadow-sm' : 'text-text-muted hover:text-text',
                        )}
                      >
                        {t.label}
                      </button>
                    );
                  })}
                </div>
              )}
            </FormField>

            <div className="grid gap-4 sm:grid-cols-2">
              <FormField<QuizFormValues> name="duration_minutes" label="Duration (minutes)">
                {(field) => (
                  <Input
                    type="number"
                    min={10}
                    {...field}
                    value={(field.value as number | string) ?? ''}
                    onChange={(e) => field.onChange(e.target.value === '' ? '' : Number(e.target.value))}
                  />
                )}
              </FormField>
              <FormField<QuizFormValues>
                name="student_count"
                label="Number of Students"
                required
                description={
                  autoFillStudentCount && eligibleCountQuery.data
                    ? `Enrolled in this subject: ${eligibleCountQuery.data.count} — edit to override.`
                    : undefined
                }
              >
                {(field) => (
                  <Input
                    type="number"
                    min={1}
                    {...field}
                    value={(field.value as number | string) ?? ''}
                    onChange={(e) => field.onChange(e.target.value === '' ? '' : Number(e.target.value))}
                  />
                )}
              </FormField>
            </div>
          </FormSection>

          <FormSection step={3} title="Preferred schedule">
            <div className="grid gap-4 sm:grid-cols-2">
              <FormField<QuizFormValues> name="preferred_date" label="Preferred Date" required>
                {(field) => <DateInput {...field} value={(field.value as string) ?? ''} onChange={(e) => field.onChange(e.target.value)} />}
              </FormField>
              <FormField<QuizFormValues> name="preferred_time" label="Preferred Time" required>
                {(field) => <TimeInput id={field.id} ariaLabel="Preferred Time" value={(field.value as string) ?? ''} onChange={(v) => field.onChange(v)} />}
              </FormField>
            </div>
            <ExamCalendar
              value={values.preferred_date ?? ''}
              onSelect={(date) => form.setValue('preferred_date', date, { shouldValidate: true, shouldDirty: true })}
              batchIds={values.batch_ids}
              time={values.preferred_time ?? ''}
              durationMinutes={Number(values.duration_minutes) || 0}
              studentCount={Number(values.student_count) || 0}
              ignoreQuizId={quizId}
            />
            <p className="flex items-center gap-2 rounded-md bg-neutral-100 px-3 py-2 text-xs text-text-muted">
              <Info size={14} aria-hidden="true" />
              Admin may change this when building the exam session.
            </p>
          </FormSection>

          <FormSection step={4} title="Instructions">
            <FormField<QuizFormValues> name="instructions" label="Instructions for students & invigilators">
              {(field) => <Textarea {...field} rows={4} value={(field.value as string) ?? ''} onChange={(e) => field.onChange(e.target.value)} />}
            </FormField>
            <p className="-mt-2 flex justify-between text-xs text-text-muted">
              <span>Shown with the exam to students and invigilators.</span>
              <span className="tabular-nums">{(values.instructions ?? '').length} characters</span>
            </p>
          </FormSection>
        </div>

        <aside aria-label="Submission summary" className="lg:sticky lg:top-4 lg:self-start">
          <div className="rounded-xl border border-border bg-surface p-5 shadow-sm">
            <h2 className="text-base font-semibold text-text">Submission summary</h2>
            <p className="mt-0.5 text-xs text-text-muted">{summaryNote}</p>
            <dl className="mt-4 flex flex-col gap-2 border-t border-border pt-4">
              <SummaryRow label="Subject" value={subjectCode ? `${subjectCode} · Sem ${values.semester}` : ''} />
              <SummaryRow label="Title" value={values.title} />
              <SummaryRow label="Type & duration" value={[typeLabel, values.duration_minutes ? `${values.duration_minutes} min` : ''].filter(Boolean).join(' · ')} />
              <SummaryRow label="Students" value={values.student_count ? `${values.student_count}` : ''} />
              <SummaryRow label="Preferred slot" value={[values.preferred_date, values.preferred_time].filter(Boolean).join(' · ')} />
            </dl>
            <p className="mt-4 border-t border-border pt-4 text-xs font-semibold text-text">Required fields</p>
            <ul className="mt-2 flex flex-col gap-1.5" data-testid="quiz-form-checklist">
              {checks.map((c) => (
                <li key={c.label} className={cn('flex items-center gap-2 text-xs', c.done ? 'text-text' : 'text-text-muted')}>
                  {c.done ? (
                    <CheckCircle2 size={14} className="text-success-text" aria-label="Done" />
                  ) : (
                    <Circle size={14} className="text-text-subtle" aria-label="Not done" />
                  )}
                  {c.label}
                </li>
              ))}
            </ul>
            <div className="mt-5 flex flex-col gap-2">
              <Button type="submit" loading={submitting && pendingIntent === 'primary'} disabled={submitting} leadingIcon={<Send size={16} aria-hidden="true" />}>
                {submitLabel}
              </Button>
              {secondaryLabel && (
                <Button
                  type="button"
                  variant="secondary"
                  loading={submitting && pendingIntent === 'secondary'}
                  disabled={submitting}
                  leadingIcon={<Save size={16} aria-hidden="true" />}
                  onClick={submitWith('secondary')}
                >
                  {secondaryLabel}
                </Button>
              )}
            </div>
          </div>
        </aside>
      </form>
    </FormProvider>
  );
}
