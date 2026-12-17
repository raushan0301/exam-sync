'use client';

import { useEffect, useState } from 'react';
import { useForm, FormProvider } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { CalendarClock, Hourglass, Pencil, Plus, Search, Upload } from 'lucide-react';
import { Alert, Button, ConfirmationDialog, ErrorState, FormField, Input, Modal, Select, Skeleton } from '@/components/ui';
import { cn } from '@/components/ui/utils';
import { ResetPasswordAction } from '@/components/admin/ResetPasswordAction';
import {
  AdminPageHeader,
  Avatar,
  Box,
  CodeChip,
  FilterSelect,
  Label,
  MonoTag,
  Pager,
  Panel,
  SearchField,
  SplitView,
  StatusChip,
  TotalBadge,
  outlineBtn,
  shortDate,
  solidBtn,
  td,
  th,
  useDebouncedValue,
  useOpenParam,
} from '@/components/admin/AdminBits';
import { useCursorPager } from '@/components/data-table/useCursorPager';
import { BulkImportModal } from '@/components/bulk-import/BulkImportModal';
import { useStudent, useStudentCount, useStudents } from '@/lib/queries/useStudents';
import { usePrograms } from '@/lib/queries/usePrograms';
import { useBatches } from '@/lib/queries/useBatches';
import { useStudentRecordProfile, useStudentRecordSchedule } from '@/lib/queries/useStudentRecord';
import {
  useCreateStudent,
  useUpdateStudent,
  useBulkImportStudents,
  downloadStudentTemplate,
  fetchImportJob,
} from '@/lib/mutations/useStudentMutations';
import { mapError } from '@/lib/error-mapping';
import { attendanceResult, splitSchedule, timeRange } from '@/lib/student-exams';
import { useNow } from '@/lib/useNow';
import type { Batch, Program, Student } from '@/lib/queries/types';
import { seatNameFromLabel } from '@/lib/seat-name';

const studentSchema = z.object({
  name: z.string().min(1, 'Name is required.'),
  email: z.string().email('Enter a valid email address.'),
  program_id: z.string().uuid('Select a program.'),
  batch_id: z.string().uuid('Select a batch.'),
  roll_number: z.string().min(1, 'Roll number is required.'),
});
type StudentFormValues = z.infer<typeof studentSchema>;
const editStudentSchema = studentSchema.omit({ email: true });
type EditStudentFormValues = z.infer<typeof editStudentSchema>;

const batchLabel = (b: Pick<Batch, 'section' | 'subsection' | 'year'> | undefined) => (b ? `${b.section}/${b.subsection} (${b.year})` : '—');
const peopleStatus = (s: Student) => (s.status === 'INACTIVE' ? 'INACTIVE' : s.invited ? 'INVITED' : 'ACTIVE');

function StudentFormModal({
  open,
  editing,
  onClose,
  programOptions,
  batchOptions,
}: {
  open: boolean;
  editing: Student | null;
  onClose: () => void;
  programOptions: { value: string; label: string }[];
  batchOptions: { value: string; label: string }[];
}) {
  const createMutation = useCreateStudent();
  const updateMutation = useUpdateStudent(editing?.id ?? '');
  const createForm = useForm<StudentFormValues>({
    resolver: zodResolver(studentSchema),
    defaultValues: { name: '', email: '', program_id: '', batch_id: '', roll_number: '' },
  });
  const editForm = useForm<EditStudentFormValues>({
    resolver: zodResolver(editStudentSchema),
    defaultValues: { name: '', program_id: '', batch_id: '', roll_number: '' },
  });
  const form = editing ? editForm : createForm;

  useEffect(() => {
    if (open && editing) {
      editForm.reset({ name: editing.name, program_id: editing.programId, batch_id: editing.batchId, roll_number: editing.rollNumber });
    } else if (open) {
      createForm.reset({ name: '', email: '', program_id: '', batch_id: '', roll_number: '' });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, editing]);

  async function onSubmit(values: StudentFormValues | EditStudentFormValues) {
    try {
      if (editing) await updateMutation.mutateAsync(values as EditStudentFormValues);
      else await createMutation.mutateAsync(values as StudentFormValues);
      onClose();
    } catch (err) {
      form.setError('root', { message: mapError(err).description });
    }
  }
  const rootError = form.formState.errors.root?.message;

  return (
    <Modal
      open={open}
      onOpenChange={(o) => !o && onClose()}
      title={editing ? 'Edit student' : 'Add student'}
      description={
        editing
          ? undefined
          : 'They sign in with their email. The first password is roll number, underscore, full name in lowercase without spaces (CSE2026001_janedoe). They must change it on first sign-in.'
      }
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={form.handleSubmit(onSubmit as never)} loading={createMutation.isPending || updateMutation.isPending}>
            {editing ? 'Save changes' : 'Add student'}
          </Button>
        </>
      }
    >
      {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
      <FormProvider {...(form as any)}>
        <form className="flex flex-col gap-4" onSubmit={form.handleSubmit(onSubmit as never)}>
          {rootError && <Alert color="danger">{rootError}</Alert>}
          <FormField name="name" label="Name" required>
            {(field) => <Input {...field} value={(field.value as string) ?? ''} onChange={(e) => field.onChange(e.target.value)} />}
          </FormField>
          {!editing && (
            <FormField<StudentFormValues> name="email" label="Email" required>
              {(field) => <Input type="email" {...field} value={(field.value as string) ?? ''} onChange={(e) => field.onChange(e.target.value)} />}
            </FormField>
          )}
          <FormField name="program_id" label="Program" required>
            {(field) => (
              <Select
                {...field}
                value={(field.value as string) ?? ''}
                onChange={(e) => field.onChange(e.target.value)}
                options={programOptions}
                placeholder="Select a program"
              />
            )}
          </FormField>
          <FormField name="batch_id" label="Batch" required>
            {(field) => (
              <Select
                {...field}
                value={(field.value as string) ?? ''}
                onChange={(e) => field.onChange(e.target.value)}
                options={batchOptions}
                placeholder="Select a batch"
              />
            )}
          </FormField>
          <FormField name="roll_number" label="Roll number" required>
            {(field) => <Input {...field} value={(field.value as string) ?? ''} onChange={(e) => field.onChange(e.target.value)} />}
          </FormField>
        </form>
      </FormProvider>
    </Modal>
  );
}

function StudentPanel({
  id,
  fallback,
  programs,
  batches,
  onClose,
  onEdit,
  onToggleStatus,
}: {
  id: string;
  fallback: Student | null;
  programs: Map<string, Program>;
  batches: Map<string, Batch>;
  onClose: () => void;
  onEdit: (s: Student) => void;
  onToggleStatus: (s: Student) => void;
}) {
  const now = useNow(60_000);
  const one = useStudent(id);
  const student = one.data ?? fallback;
  const profile = useStudentRecordProfile(id);
  const schedule = useStudentRecordSchedule(id);

  if (!student) {
    return (
      <Panel label="Student" onClose={onClose} header={<p className="text-sm text-text-muted">Student</p>}>
        {one.isError ? (
          <ErrorState title="Couldn't load this student" description={mapError(one.error).description} onRetry={() => one.refetch()} />
        ) : (
          <Skeleton className="h-40 w-full" />
        )}
      </Panel>
    );
  }

  const program = programs.get(student.programId);
  const { upcoming, past } = splitSchedule(schedule.data ?? [], now);
  const marked = past.map((e) => attendanceResult(e.attendanceStatus)).filter(Boolean);
  const present = marked.filter((r) => r === 'PRESENT').length;
  const absent = marked.length - present;
  const invited = student.invited ?? fallback?.invited;

  return (
    <Panel
      label={`Student ${student.name}`}
      onClose={onClose}
      header={
        <div className="flex items-start gap-3">
          <Avatar name={student.name} size="lg" />
          <div className="min-w-0">
            <h2 className="truncate text-xl font-semibold text-text">{student.name}</h2>
            <p className="font-mono text-sm text-text-muted">{student.rollNumber}</p>
            {student.email && <p className="truncate text-sm text-text-muted">{student.email}</p>}
            <div className="mt-2 flex flex-wrap gap-2">
              <StatusChip status={student.status === 'INACTIVE' ? 'INACTIVE' : invited ? 'INVITED' : 'ACTIVE'} />
              {program && <MonoTag className="font-mono">{program.code}</MonoTag>}
              <MonoTag>{batchLabel(batches.get(student.batchId))}</MonoTag>
            </div>
          </div>
        </div>
      }
      footer={
        <div className="flex justify-end gap-2">
          {student.status === 'ACTIVE' && (
            <ResetPasswordAction path={`/students/${student.id}/reset-password`} name={student.name} firstPasswordRule="roll number, underscore, full name in lowercase without spaces" />
          )}
          <Button variant={student.status === 'ACTIVE' ? 'tertiary' : 'secondary'} onClick={() => onToggleStatus(student)}>
            {student.status === 'ACTIVE' ? 'Deactivate' : 'Reactivate'}
          </Button>
          <Button leadingIcon={<Pencil size={14} aria-hidden="true" />} onClick={() => onEdit(student)}>
            Edit
          </Button>
        </div>
      }
    >
      <div className="flex flex-col gap-6">
        {invited && student.status !== 'INACTIVE' && (
          <div
            className="flex gap-3 rounded-lg border border-warning-border bg-warning-bg p-3 text-sm text-warning-text"
            data-testid="student-invited"
          >
            <Hourglass size={16} className="mt-0.5 shrink-0" aria-hidden="true" />
            <p>Hasn&apos;t signed in yet — still on the first password (roll number, underscore, full name in lowercase).</p>
          </div>
        )}

        <section data-testid="student-subjects">
          <div className="flex items-baseline justify-between">
            <Label>Enrolled subjects</Label>
            {profile.data?.term && (
              <span className="text-xs text-text-muted">
                {profile.data.term.academicYear} · Sem {profile.data.term.semester}
              </span>
            )}
          </div>
          {profile.isLoading ? (
            <Skeleton className="mt-2 h-16 w-full" />
          ) : (profile.data?.subjects ?? []).length === 0 ? (
            <p className="mt-2 text-sm text-text-muted">Not enrolled in any subject this term.</p>
          ) : (
            <ul className="mt-2 divide-y divide-border rounded-lg border border-border">
              {profile.data!.subjects.map((s) => (
                <li key={s.subjectId} className="flex items-center gap-3 px-3 py-2.5">
                  <CodeChip code={s.code} />
                  <span className="min-w-0 flex-1 truncate text-sm text-text">{s.name}</span>
                  {s.teachers[0] && <span className="hidden truncate text-xs text-text-muted sm:block">{s.teachers.join(', ')}</span>}
                </li>
              ))}
            </ul>
          )}
        </section>

        <section data-testid="student-upcoming">
          <Label>Upcoming exams</Label>
          {schedule.isLoading ? (
            <Skeleton className="mt-2 h-16 w-full" />
          ) : upcoming.length === 0 ? (
            <p className="mt-2 text-sm text-text-muted">No upcoming exams.</p>
          ) : (
            <ul className="mt-2 flex flex-col gap-2">
              {upcoming.slice(0, 6).map((e) => (
                <li key={`${e.examSessionId}:${e.quiz.id}`} className="flex items-center gap-3 rounded-lg border border-border px-3 py-2.5">
                  <CalendarClock size={16} className="shrink-0 text-text-muted" aria-hidden="true" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-semibold text-text">
                      {e.quiz.subjectCode} · {e.quiz.title}
                    </span>
                    <span className="tabular-nums text-xs text-text-muted">
                      {shortDate(e.sessionDate)} · {timeRange(e)}
                    </span>
                  </span>
                  {e.detained ? (
                    <StatusChip status="DETAINED" label="Detained" />
                  ) : e.room && e.seatLabel ? (
                    <MonoTag>
                      {e.room.roomNumber} · {seatNameFromLabel(e.seatLabel)}
                    </MonoTag>
                  ) : (
                    <span className="text-xs text-text-muted">Seat pending</span>
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>

        <section data-testid="student-attendance">
          <Label>Past attendance</Label>
          {schedule.isLoading ? (
            <Skeleton className="mt-2 h-12 w-full" />
          ) : marked.length === 0 ? (
            <p className="mt-2 text-sm text-text-muted">No attendance recorded yet.</p>
          ) : (
            <div className="mt-2 rounded-lg border border-border p-3">
              <div className="flex items-baseline justify-between">
                <span className="text-sm text-text">
                  <span className="tabular-nums text-lg font-semibold">{present}</span> present ·{' '}
                  <span className="tabular-nums text-lg font-semibold">{absent}</span> absent
                </span>
                <span className="tabular-nums text-sm text-text-muted">{Math.round((present / marked.length) * 100)}%</span>
              </div>
              <div className="mt-2 h-2 overflow-hidden rounded-full bg-danger-bg" aria-hidden="true">
                <div className="h-full rounded-full bg-success-text" style={{ width: `${(present / marked.length) * 100}%` }} />
              </div>
            </div>
          )}
        </section>
      </div>
    </Panel>
  );
}

/**
 * Screen 39 — students: search / program / batch / status filters (server-side, cursor pages) and a side panel with
 * the student's subjects, upcoming exams with room · seat, and past attendance. Add, edit, deactivate and CSV import
 * keep the old page's behaviour.
 */
export default function StudentsPage() {
  const pager = useCursorPager();
  const [selectedId, setSelectedId] = useOpenParam();
  const [search, setSearch] = useState('');
  const [programId, setProgramId] = useState('');
  const [batchId, setBatchId] = useState('');
  const [status, setStatus] = useState<'' | 'ACTIVE' | 'INACTIVE'>('');
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<Student | null>(null);
  const [toggling, setToggling] = useState<Student | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const q = useDebouncedValue(search, 300);

  const filters = {
    search: q || undefined,
    programId: programId || undefined,
    batchId: batchId || undefined,
    status: status || undefined,
  };
  const { data, isLoading, isError, refetch, isFetching } = useStudents({ ...filters, cursor: pager.cursor, limit: 25 });
  const total = useStudentCount(filters).data?.total;
  const programsQ = usePrograms({ all: true, status: 'ACTIVE' });
  const batchesQ = useBatches({ all: true, status: 'ACTIVE' });
  const programs = new Map((programsQ.data?.items ?? []).map((p) => [p.id, p]));
  const batches = new Map((batchesQ.data?.items ?? []).map((b) => [b.id, b]));
  const programOptions = (programsQ.data?.items ?? []).map((p) => ({ value: p.id, label: `${p.code} — ${p.name}` }));
  const batchOptions = (batchesQ.data?.items ?? [])
    .filter((b) => !programId || b.programId === programId)
    .map((b) => ({ value: b.id, label: batchLabel(b) }));
  const toggleMutation = useUpdateStudent(toggling?.id ?? '');
  const bulkImport = useBulkImportStudents();
  const items = data?.items ?? [];
  const filtered = !!(q || programId || batchId || status);

  const reset =
    <T,>(set: (v: T) => void) =>
    (v: T) => {
      set(v);
      pager.reset();
    };
  function clearFilters() {
    setSearch('');
    setProgramId('');
    setBatchId('');
    setStatus('');
    pager.reset();
  }
  function openCreate() {
    setEditing(null);
    setModalOpen(true);
  }

  const list = (
    <div className="flex flex-col gap-5 px-4 py-5 md:px-8 md:py-7">
      <AdminPageHeader
        eyebrow="People"
        title="Students"
        aside={<TotalBadge total={total} noun={total === 1 ? 'student' : 'students'} filtered={filtered} />}
        subtitle="Student records, their subjects and exams"
        actions={
          <>
            <button type="button" className={outlineBtn} onClick={() => setImportOpen(true)}>
              <Upload size={15} aria-hidden="true" /> Import CSV
            </button>
            <button type="button" className={solidBtn} onClick={openCreate}>
              <Plus size={15} aria-hidden="true" /> Add student
            </button>
          </>
        }
      />

      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-[minmax(0,1.6fr)_repeat(3,minmax(0,1fr))]">
        <SearchField value={search} onChange={reset(setSearch)} label="Search students" placeholder="Search name, roll no or email…" />
        <FilterSelect
          label="Program"
          value={programId}
          onChange={(v) => {
            setProgramId(v);
            setBatchId('');
            pager.reset();
          }}
          options={[{ value: '', label: 'All programs' }, ...programOptions]}
        />
        <FilterSelect label="Batch" value={batchId} onChange={reset(setBatchId)} options={[{ value: '', label: 'All batches' }, ...batchOptions]} />
        <FilterSelect
          label="Status"
          value={status}
          onChange={reset((v: string) => setStatus(v as typeof status))}
          options={[
            { value: '', label: 'All statuses' },
            { value: 'ACTIVE', label: 'Active' },
            { value: 'INACTIVE', label: 'Inactive' },
          ]}
        />
      </div>

      <Box className="overflow-hidden">
        {isError ? (
          <div className="p-5">
            <ErrorState title="Couldn't load students" onRetry={() => refetch()} retrying={isFetching} />
          </div>
        ) : isLoading ? (
          <div className="flex flex-col gap-3 p-5">
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-10 w-2/3" />
          </div>
        ) : items.length === 0 ? (
          <div className="flex flex-col items-center gap-2 px-5 py-14 text-center" data-testid="students-empty">
            <Search size={22} className="text-text-muted" aria-hidden="true" />
            <p className="text-sm text-text">{filtered ? 'No students match these filters' : 'No students yet'}</p>
            {filtered ? (
              <button type="button" onClick={clearFilters} className="text-sm font-semibold text-primary-800 hover:underline">
                Clear filters
              </button>
            ) : (
              <Button size="sm" onClick={openCreate}>
                Add student
              </Button>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[820px]">
              <thead className="border-b border-border bg-neutral-50">
                <tr>
                  <th className={th}>Roll no</th>
                  <th className={th}>Student</th>
                  <th className={th}>Program</th>
                  <th className={th}>Batch</th>
                  <th className={th}>Subjects</th>
                  <th className={th}>Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {items.map((s) => (
                  <tr
                    key={s.id}
                    onClick={() => setSelectedId(s.id)}
                    className={cn('cursor-pointer', s.id === selectedId ? 'bg-primary-50/60' : 'hover:bg-neutral-50')}
                    data-testid="student-row"
                  >
                    <td className={cn(td, 'whitespace-nowrap font-mono text-xs')}>{s.rollNumber}</td>
                    <td className={td}>
                      <span className="flex items-center gap-3">
                        <Avatar name={s.name} size="sm" tone="light" />
                        <span className="min-w-0">
                          <button
                            type="button"
                            className="block truncate text-left font-semibold text-text hover:underline"
                            onClick={() => setSelectedId(s.id)}
                          >
                            {s.name}
                          </button>
                          <span className="block truncate text-xs text-text-muted">{s.email ?? '—'}</span>
                        </span>
                      </span>
                    </td>
                    <td className={td}>{programs.get(s.programId)?.code ?? '—'}</td>
                    <td className={cn(td, 'whitespace-nowrap tabular-nums text-xs')}>{batchLabel(batches.get(s.batchId))}</td>
                    <td className={cn(td, 'tabular-nums')}>{s.subjectCount ?? '—'}</td>
                    <td className={td}>
                      <StatusChip status={peopleStatus(s)} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <Pager
          page={pager.page}
          hasPrev={pager.hasPrev}
          hasNext={!!data?.next_cursor}
          onPrev={pager.goPrev}
          onNext={() => pager.goNext(data?.next_cursor)}
        />
      </Box>
    </div>
  );

  return (
    <>
      <SplitView
        list={list}
        onClosePanel={() => setSelectedId(null)}
        panel={
          selectedId ? (
            <StudentPanel
              key={selectedId}
              id={selectedId}
              fallback={items.find((s) => s.id === selectedId) ?? null}
              programs={programs}
              batches={batches}
              onClose={() => setSelectedId(null)}
              onEdit={(s) => {
                setEditing(s);
                setModalOpen(true);
              }}
              onToggleStatus={setToggling}
            />
          ) : null
        }
      />

      <StudentFormModal
        open={modalOpen}
        editing={editing}
        onClose={() => setModalOpen(false)}
        programOptions={programOptions}
        batchOptions={batchOptions}
      />

      <ConfirmationDialog
        open={!!toggling}
        onOpenChange={(o) => !o && setToggling(null)}
        title={toggling?.status === 'ACTIVE' ? `Deactivate ${toggling?.name}?` : `Reactivate ${toggling?.name}?`}
        description={
          toggling?.status === 'ACTIVE' ? 'They are marked inactive and can no longer sign in.' : 'They are marked active again and can sign in.'
        }
        confirmLabel={toggling?.status === 'ACTIVE' ? 'Deactivate' : 'Reactivate'}
        destructive={toggling?.status === 'ACTIVE'}
        loading={toggleMutation.isPending}
        onConfirm={async () => {
          if (!toggling) return;
          await toggleMutation.mutateAsync({ status: toggling.status === 'ACTIVE' ? 'INACTIVE' : 'ACTIVE' });
          setToggling(null);
        }}
      />

      <BulkImportModal
        open={importOpen}
        onClose={() => setImportOpen(false)}
        entityLabel="Student"
        onDownloadTemplate={downloadStudentTemplate}
        onUpload={(file) => bulkImport.mutateAsync(file)}
        onPollJob={fetchImportJob}
      />
    </>
  );
}
