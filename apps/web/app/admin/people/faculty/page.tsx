'use client';

import { useEffect, useState } from 'react';
import { useForm, FormProvider } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Hourglass, Pencil, Plus, Search, Upload, X } from 'lucide-react';
import { Alert, Button, ConfirmationDialog, ErrorState, FormField, Input, Modal, SearchableSelect, Select, Skeleton } from '@/components/ui';
import { cn } from '@/components/ui/utils';
import { ResetPasswordAction } from '@/components/admin/ResetPasswordAction';
import {
  AdminPageHeader,
  Avatar,
  Box,
  CodeChip,
  Facts,
  FilterSelect,
  Label,
  MonoTag,
  Pager,
  Panel,
  SearchField,
  SplitView,
  StatusChip,
  TotalBadge,
  UnderlineTabs,
  hhmm,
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
import { useFaculty, useFacultyCount, useFacultyMember } from '@/lib/queries/useFaculty';
import { useDepartments } from '@/lib/queries/useDepartments';
import { useSubjects } from '@/lib/queries/useSubjects';
import { useBatches } from '@/lib/queries/useBatches';
import { useFacultyAssignments } from '@/lib/queries/useFacultyAssignments';
import { useInvigilationDuties } from '@/lib/queries/useInvigilationDuties';
import { useCreateFaculty, useUpdateFaculty, useBulkImportFaculty, downloadFacultyTemplate } from '@/lib/mutations/useFacultyMutations';
import { useCreateFacultyAssignment, useEndFacultyAssignment } from '@/lib/mutations/useFacultyAssignmentMutations';
import { fetchImportJob } from '@/lib/mutations/useStudentMutations';
import { mapError } from '@/lib/error-mapping';
import { examToday } from '@/lib/student-exams';
import { useNow } from '@/lib/useNow';
import type { Department, Faculty, FacultyAssignment, FacultyAssignmentRole } from '@/lib/queries/types';

const facultySchema = z.object({
  name: z.string().min(1, 'Name is required.'),
  email: z.string().email('Enter a valid email address.'),
  department_id: z.string().uuid('Select a department.'),
  employee_code: z.string().min(1, 'Employee code is required.'),
});
type FacultyFormValues = z.infer<typeof facultySchema>;
const editFacultySchema = facultySchema.omit({ email: true });
type EditFacultyFormValues = z.infer<typeof editFacultySchema>;

const ROLE_LABEL: Record<FacultyAssignmentRole, string> = { PRIMARY_INSTRUCTOR: 'Primary', CO_INSTRUCTOR: 'Co-instructor' };
const peopleStatus = (f: Faculty) => (f.status === 'INACTIVE' ? 'INACTIVE' : f.invited ? 'INVITED' : 'ACTIVE');

function FacultyFormModal({
  open,
  editing,
  onClose,
  departmentOptions,
}: {
  open: boolean;
  editing: Faculty | null;
  onClose: () => void;
  departmentOptions: { value: string; label: string }[];
}) {
  const createMutation = useCreateFaculty();
  const updateMutation = useUpdateFaculty(editing?.id ?? '');
  const createForm = useForm<FacultyFormValues>({
    resolver: zodResolver(facultySchema),
    defaultValues: { name: '', email: '', department_id: '', employee_code: '' },
  });
  const editForm = useForm<EditFacultyFormValues>({
    resolver: zodResolver(editFacultySchema),
    defaultValues: { name: '', department_id: '', employee_code: '' },
  });
  const form = editing ? editForm : createForm;

  useEffect(() => {
    if (open && editing) editForm.reset({ name: editing.name, department_id: editing.departmentId, employee_code: editing.employeeCode });
    else if (open) createForm.reset({ name: '', email: '', department_id: '', employee_code: '' });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, editing]);

  async function onSubmit(values: FacultyFormValues | EditFacultyFormValues) {
    try {
      if (editing) await updateMutation.mutateAsync(values as EditFacultyFormValues);
      else await createMutation.mutateAsync(values as FacultyFormValues);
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
      title={editing ? 'Edit faculty' : 'Add faculty'}
      description={
        editing
          ? undefined
          : 'They sign in with their email. The first password is employee code, underscore, full name in lowercase without spaces (FAC001_johnsmith). They must change it on first sign-in.'
      }
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={form.handleSubmit(onSubmit as never)} loading={createMutation.isPending || updateMutation.isPending}>
            {editing ? 'Save changes' : 'Add faculty'}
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
            <FormField<FacultyFormValues> name="email" label="Email" required>
              {(field) => <Input type="email" {...field} value={(field.value as string) ?? ''} onChange={(e) => field.onChange(e.target.value)} />}
            </FormField>
          )}
          <FormField name="department_id" label="Department" required>
            {(field) => (
              <Select
                {...field}
                value={(field.value as string) ?? ''}
                onChange={(e) => field.onChange(e.target.value)}
                options={departmentOptions}
                placeholder="Select a department"
              />
            )}
          </FormField>
          <FormField name="employee_code" label="Employee code" required>
            {(field) => <Input {...field} value={(field.value as string) ?? ''} onChange={(e) => field.onChange(e.target.value)} />}
          </FormField>
        </form>
      </FormProvider>
    </Modal>
  );
}

function AddAssignmentForm({ faculty, current, onDone }: { faculty: Faculty; current: FacultyAssignment[]; onDone: () => void }) {
  const subjects = useSubjects({ all: true, isActive: true });
  const batches = useBatches({ all: true, status: 'ACTIVE' });
  const create = useCreateFacultyAssignment();
  const latest = [...current].sort((a, b) => b.academicYear.localeCompare(a.academicYear) || b.semester - a.semester)[0];
  const [subjectId, setSubjectId] = useState('');
  const [batchId, setBatchId] = useState('');
  const [year, setYear] = useState(latest?.academicYear ?? String(new Date().getFullYear()));
  const [semester, setSemester] = useState(String(latest?.semester ?? 1));
  const [role, setRole] = useState<FacultyAssignmentRole>('PRIMARY_INSTRUCTOR');
  const [error, setError] = useState<string | null>(null);

  const subjectOptions = (subjects.data?.items ?? [])
    .slice()
    .sort((a, b) => Number(b.departmentId === faculty.departmentId) - Number(a.departmentId === faculty.departmentId) || a.code.localeCompare(b.code))
    .map((s) => ({ value: s.id, label: `${s.code} — ${s.name}` }));
  const batchOptions = (batches.data?.items ?? []).map((b) => ({ value: b.id, label: `${b.section}/${b.subsection} (${b.year})` }));

  async function submit() {
    setError(null);
    const sem = Number(semester);
    if (!subjectId || !batchId) return setError('Pick a subject and a batch.');
    if (!year.trim() || !Number.isInteger(sem) || sem < 1) return setError('Enter the academic year and a semester of 1 or more.');
    try {
      await create.mutateAsync({ faculty_id: faculty.id, subject_id: subjectId, batch_id: batchId, academic_year: year.trim(), semester: sem, role });
      onDone();
    } catch (err) {
      setError(mapError(err).description);
    }
  }

  return (
    <div className="flex flex-col gap-3 rounded-lg border border-primary-200 bg-primary-50/40 p-4" data-testid="add-assignment-form">
      <div className="flex items-center justify-between">
        <p className="text-sm font-semibold text-text">Add assignment</p>
        <button type="button" aria-label="Close the form" onClick={onDone} className="rounded p-1 text-text-muted hover:bg-neutral-100">
          <X size={15} aria-hidden="true" />
        </button>
      </div>
      <SearchableSelect
        label="Subject"
        value={subjectId}
        onChange={setSubjectId}
        options={subjectOptions}
        placeholder="Select a subject"
        searchPlaceholder="Search code or name…"
      />
      <SearchableSelect
        label="Batch"
        value={batchId}
        onChange={setBatchId}
        options={batchOptions}
        placeholder="Select a batch"
        searchPlaceholder="Search batch…"
      />
      <div className="grid grid-cols-3 gap-2">
        <Input label="Academic year" value={year} onChange={(e) => setYear(e.target.value)} />
        <Input label="Semester" type="number" min={1} value={semester} onChange={(e) => setSemester(e.target.value)} />
        <Select
          label="Role"
          value={role}
          onChange={(e) => setRole(e.target.value as FacultyAssignmentRole)}
          options={[
            { value: 'PRIMARY_INSTRUCTOR', label: 'Primary' },
            { value: 'CO_INSTRUCTOR', label: 'Co-instructor' },
          ]}
        />
      </div>
      {error && (
        <p className="text-sm text-danger-text" role="alert">
          {error}
        </p>
      )}
      <div className="flex justify-end gap-2">
        <Button variant="secondary" size="sm" onClick={onDone}>
          Cancel
        </Button>
        <Button size="sm" onClick={submit} loading={create.isPending}>
          Add assignment
        </Button>
      </div>
    </div>
  );
}

function TeachingTab({ faculty }: { faculty: Faculty }) {
  const assignments = useFacultyAssignments(faculty.id, { all: true });
  const end = useEndFacultyAssignment(faculty.id);
  const [adding, setAdding] = useState(false);
  const [ending, setEnding] = useState<FacultyAssignment | null>(null);
  const rows = assignments.data?.items ?? [];
  const active = rows.filter((a) => !a.endedAt);
  const ended = rows.filter((a) => a.endedAt);

  return (
    <div className="flex flex-col gap-4" data-testid="faculty-teaching">
      <div className="flex items-center justify-between">
        <Label>Current assignments · {active.length}</Label>
        {!adding && (
          <Button size="sm" variant="secondary" leadingIcon={<Plus size={14} aria-hidden="true" />} onClick={() => setAdding(true)}>
            Add assignment
          </Button>
        )}
      </div>
      {adding && <AddAssignmentForm faculty={faculty} current={rows} onDone={() => setAdding(false)} />}
      {assignments.isLoading ? (
        <Skeleton className="h-20 w-full" />
      ) : assignments.isError ? (
        <ErrorState title="Couldn't load assignments" onRetry={() => assignments.refetch()} />
      ) : active.length === 0 ? (
        <p className="rounded-lg border border-dashed border-border px-4 py-6 text-center text-sm text-text-muted">
          Not teaching anything this term.
        </p>
      ) : (
        <ul className="divide-y divide-border rounded-lg border border-border">
          {active.map((a) => (
            <li key={a.id} className="flex items-center gap-3 px-3 py-3">
              {a.subject?.code && <CodeChip code={a.subject.code} />}
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-semibold text-text">{a.subject?.name ?? 'Subject'}</span>
                <span className="block tabular-nums text-xs text-text-muted">
                  {a.batchLabel ?? '—'} · {a.academicYear} · Sem {a.semester} · {ROLE_LABEL[a.role]}
                  {a.studentCount != null ? ` · ${a.studentCount} students` : ''}
                </span>
              </span>
              <button type="button" onClick={() => setEnding(a)} className="shrink-0 text-sm font-semibold text-danger-text hover:underline">
                End
              </button>
            </li>
          ))}
        </ul>
      )}
      {ended.length > 0 && (
        <details className="text-sm">
          <summary className="cursor-pointer text-text-muted">Ended assignments · {ended.length}</summary>
          <ul className="mt-2 flex flex-col gap-1.5">
            {ended.map((a) => (
              <li key={a.id} className="font-mono text-xs text-text-muted">
                {a.subject?.code} · {a.batchLabel} · {a.academicYear} Sem {a.semester} — ended {shortDate(a.endedAt)}
              </li>
            ))}
          </ul>
        </details>
      )}
      <ConfirmationDialog
        open={!!ending}
        onOpenChange={(o) => !o && setEnding(null)}
        title={`End ${ending?.subject?.code ?? 'this'} for ${ending?.batchLabel ?? 'this batch'}?`}
        description="They stop teaching it from now on. Their past quizzes and records stay."
        confirmLabel="End assignment"
        destructive
        loading={end.isPending}
        onConfirm={async () => {
          if (!ending) return;
          await end.mutateAsync(ending.id);
          setEnding(null);
        }}
      />
    </div>
  );
}

function DutiesTab({ faculty }: { faculty: Faculty }) {
  const now = useNow(5 * 60_000);
  const duties = useInvigilationDuties(faculty.id, { all: true });
  const today = examToday(now);
  const rows = (duties.data?.items ?? [])
    .slice()
    .sort(
      (a, b) => a.examSession.sessionDate.localeCompare(b.examSession.sessionDate) || a.examSession.startTime.localeCompare(b.examSession.startTime),
    );
  const upcoming = rows.filter((d) => d.examSession.sessionDate.slice(0, 10) >= today && d.examSession.status !== 'CANCELLED');
  const past = rows.filter((d) => !upcoming.includes(d)).reverse();

  if (duties.isLoading) return <Skeleton className="h-20 w-full" />;
  if (duties.isError) return <ErrorState title="Couldn't load duties" onRetry={() => duties.refetch()} />;
  const Item = ({ d }: { d: (typeof rows)[number] }) => (
    <li className="flex items-center gap-3 px-3 py-3">
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-semibold text-text">{d.examSession.name}</span>
        <span className="block tabular-nums text-xs text-text-muted">
          {shortDate(d.examSession.sessionDate)} · {hhmm(d.examSession.startTime)} – {hhmm(d.examSession.endTime)}
        </span>
      </span>
      <MonoTag>{d.room.roomNumber}</MonoTag>
      <StatusChip status={d.role} label={d.role === 'LEAD_INVIGILATOR' ? 'Lead' : 'Assistant'} />
    </li>
  );
  return (
    <div className="flex flex-col gap-5" data-testid="faculty-duties">
      <section>
        <Label>Upcoming · {upcoming.length}</Label>
        {upcoming.length === 0 ? (
          <p className="mt-2 text-sm text-text-muted">No invigilation duties coming up.</p>
        ) : (
          <ul className="mt-2 divide-y divide-border rounded-lg border border-border">
            {upcoming.map((d) => (
              <Item key={d.id} d={d} />
            ))}
          </ul>
        )}
      </section>
      {past.length > 0 && (
        <section>
          <Label>Past · {past.length}</Label>
          <ul className="mt-2 divide-y divide-border rounded-lg border border-border opacity-80">
            {past.slice(0, 10).map((d) => (
              <Item key={d.id} d={d} />
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

type PanelTab = 'profile' | 'teaching' | 'duties';

function FacultyPanel({
  id,
  fallback,
  departments,
  onClose,
  onEdit,
  onToggleStatus,
}: {
  id: string;
  fallback: Faculty | null;
  departments: Map<string, Department>;
  onClose: () => void;
  onEdit: (f: Faculty) => void;
  onToggleStatus: (f: Faculty) => void;
}) {
  const one = useFacultyMember(id);
  const faculty = one.data ? { ...fallback, ...one.data } : fallback;
  const [tab, setTab] = useState<PanelTab>('profile');

  if (!faculty) {
    return (
      <Panel label="Faculty" onClose={onClose} header={<p className="text-sm text-text-muted">Faculty</p>}>
        {one.isError ? (
          <ErrorState title="Couldn't load this faculty member" description={mapError(one.error).description} onRetry={() => one.refetch()} />
        ) : (
          <Skeleton className="h-40 w-full" />
        )}
      </Panel>
    );
  }
  const dept = departments.get(faculty.departmentId);
  const invited = faculty.invited;

  return (
    <Panel
      label={`Faculty ${faculty.name}`}
      onClose={onClose}
      header={
        <div className="flex flex-col gap-4">
          <div className="flex items-start gap-3">
            <Avatar name={faculty.name} size="lg" />
            <div className="min-w-0">
              <h2 className="truncate text-xl font-semibold text-text">{faculty.name}</h2>
              <p className="font-mono text-sm text-text-muted">{faculty.employeeCode}</p>
              <div className="mt-2 flex flex-wrap gap-2">
                <StatusChip status={peopleStatus(faculty)} />
                {(dept?.code ?? faculty.departmentCode) && <MonoTag className="font-mono">{dept?.code ?? faculty.departmentCode}</MonoTag>}
              </div>
            </div>
          </div>
          <UnderlineTabs
            label="Faculty details"
            value={tab}
            onChange={setTab}
            tabs={[
              { value: 'profile', label: 'Profile' },
              { value: 'teaching', label: 'Teaching', count: fallback?.subjectCodes?.length },
              { value: 'duties', label: 'Duties' },
            ]}
          />
        </div>
      }
      footer={
        <div className="flex justify-end gap-2">
          {faculty.status === 'ACTIVE' && (
            <ResetPasswordAction path={`/faculty/${faculty.id}/reset-password`} name={faculty.name} firstPasswordRule="employee code, underscore, full name in lowercase without spaces" />
          )}
          <Button variant={faculty.status === 'ACTIVE' ? 'tertiary' : 'secondary'} onClick={() => onToggleStatus(faculty)}>
            {faculty.status === 'ACTIVE' ? 'Deactivate' : 'Reactivate'}
          </Button>
          <Button leadingIcon={<Pencil size={14} aria-hidden="true" />} onClick={() => onEdit(faculty)}>
            Edit
          </Button>
        </div>
      }
    >
      {tab === 'profile' && (
        <div className="flex flex-col gap-5" data-testid="faculty-profile">
          {invited && faculty.status !== 'INACTIVE' && (
            <div className="flex gap-3 rounded-lg border border-warning-border bg-warning-bg p-3 text-sm text-warning-text">
              <Hourglass size={16} className="mt-0.5 shrink-0" aria-hidden="true" />
              <p>Hasn&apos;t signed in yet — still on the first password (employee code, underscore, full name in lowercase).</p>
            </div>
          )}
          <Facts
            items={[
              { label: 'Email', value: faculty.email ?? '—' },
              { label: 'Employee code', value: <span className="font-mono">{faculty.employeeCode}</span> },
              { label: 'Department', value: dept ? `${dept.code} — ${dept.name}` : (faculty.departmentCode ?? '—') },
              { label: 'Added', value: shortDate(faculty.createdAt) },
            ]}
          />
          <section>
            <Label>Teaching now</Label>
            {(fallback?.subjectCodes ?? []).length === 0 ? (
              <p className="mt-2 text-sm text-text-muted">No current teaching assignment.</p>
            ) : (
              <div className="mt-2 flex flex-wrap gap-1.5">
                {fallback!.subjectCodes!.map((c) => (
                  <CodeChip key={c} code={c} />
                ))}
              </div>
            )}
          </section>
        </div>
      )}
      {tab === 'teaching' && <TeachingTab faculty={faculty} />}
      {tab === 'duties' && <DutiesTab faculty={faculty} />}
    </Panel>
  );
}

/**
 * Screen 40 — faculty: search / department / status filters plus "no teaching assignment", subject chips per row,
 * and a side panel with Profile, Teaching (end or add assignments) and Duties tabs. Add, edit, deactivate and CSV
 * import keep the old page's behaviour.
 */
export default function FacultyPage() {
  const pager = useCursorPager();
  const [selectedId, setSelectedId] = useOpenParam();
  const [search, setSearch] = useState('');
  const [departmentId, setDepartmentId] = useState('');
  const [status, setStatus] = useState<'' | 'ACTIVE' | 'INACTIVE'>('');
  const [unassigned, setUnassigned] = useState(false);
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<Faculty | null>(null);
  const [toggling, setToggling] = useState<Faculty | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const q = useDebouncedValue(search, 300);

  const filters = {
    search: q || undefined,
    departmentId: departmentId || undefined,
    status: status || undefined,
    unassigned: unassigned || undefined,
  };
  const { data, isLoading, isError, refetch, isFetching } = useFaculty({ ...filters, cursor: pager.cursor, limit: 25 });
  const total = useFacultyCount(filters).data?.total;
  const departmentsQ = useDepartments({ all: true, status: 'ACTIVE' });
  const departments = new Map((departmentsQ.data?.items ?? []).map((d) => [d.id, d]));
  const departmentOptions = (departmentsQ.data?.items ?? []).map((d) => ({ value: d.id, label: `${d.code} — ${d.name}` }));
  const toggleMutation = useUpdateFaculty(toggling?.id ?? '');
  const bulkImport = useBulkImportFaculty();
  const items = data?.items ?? [];
  const filtered = !!(q || departmentId || status || unassigned);

  const reset =
    <T,>(set: (v: T) => void) =>
    (v: T) => {
      set(v);
      pager.reset();
    };
  function clearFilters() {
    setSearch('');
    setDepartmentId('');
    setStatus('');
    setUnassigned(false);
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
        title="Faculty"
        aside={<TotalBadge total={total} noun="faculty" filtered={filtered} />}
        subtitle="Teaching staff, what they teach and their invigilation duties"
        actions={
          <>
            <button type="button" className={outlineBtn} onClick={() => setImportOpen(true)}>
              <Upload size={15} aria-hidden="true" /> Import CSV
            </button>
            <button type="button" className={solidBtn} onClick={openCreate}>
              <Plus size={15} aria-hidden="true" /> Add faculty
            </button>
          </>
        }
      />

      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-[minmax(0,1.6fr)_repeat(2,minmax(0,1fr))_auto]">
        <SearchField value={search} onChange={reset(setSearch)} label="Search faculty" placeholder="Search name, code or email…" />
        <FilterSelect
          label="Department"
          value={departmentId}
          onChange={reset(setDepartmentId)}
          options={[{ value: '', label: 'All departments' }, ...departmentOptions]}
        />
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
        <label className="flex h-10 cursor-pointer items-center gap-2 whitespace-nowrap rounded-md border border-border bg-surface px-3 text-sm text-text">
          <input
            type="checkbox"
            className="h-4 w-4 accent-primary-800"
            checked={unassigned}
            onChange={(e) => reset(setUnassigned)(e.target.checked)}
          />
          Has no teaching assignment
        </label>
      </div>

      <Box className="overflow-hidden">
        {isError ? (
          <div className="p-5">
            <ErrorState title="Couldn't load faculty" onRetry={() => refetch()} retrying={isFetching} />
          </div>
        ) : isLoading ? (
          <div className="flex flex-col gap-3 p-5">
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-10 w-2/3" />
          </div>
        ) : items.length === 0 ? (
          <div className="flex flex-col items-center gap-2 px-5 py-14 text-center" data-testid="faculty-empty">
            <Search size={22} className="text-text-muted" aria-hidden="true" />
            <p className="text-sm text-text">{filtered ? 'No faculty match these filters' : 'No faculty yet'}</p>
            {filtered ? (
              <button type="button" onClick={clearFilters} className="text-sm font-semibold text-primary-800 hover:underline">
                Clear filters
              </button>
            ) : (
              <Button size="sm" onClick={openCreate}>
                Add faculty
              </Button>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[820px]">
              <thead className="border-b border-border bg-neutral-50">
                <tr>
                  <th className={th}>Code</th>
                  <th className={th}>Faculty</th>
                  <th className={th}>Department</th>
                  <th className={th}>Teaching</th>
                  <th className={th}>Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {items.map((f) => {
                  const codes = f.subjectCodes ?? [];
                  return (
                    <tr
                      key={f.id}
                      onClick={() => setSelectedId(f.id)}
                      className={cn('cursor-pointer', f.id === selectedId ? 'bg-primary-50/60' : 'hover:bg-neutral-50')}
                      data-testid="faculty-row"
                    >
                      <td className={cn(td, 'whitespace-nowrap font-mono text-xs')}>{f.employeeCode}</td>
                      <td className={td}>
                        <span className="flex items-center gap-3">
                          <Avatar name={f.name} size="sm" tone="light" />
                          <span className="min-w-0">
                            <button
                              type="button"
                              className="block truncate text-left font-semibold text-text hover:underline"
                              onClick={() => setSelectedId(f.id)}
                            >
                              {f.name}
                            </button>
                            <span className="block truncate text-xs text-text-muted">{f.email ?? '—'}</span>
                          </span>
                        </span>
                      </td>
                      <td className={cn(td, 'font-mono text-xs')}>{f.departmentCode ?? departments.get(f.departmentId)?.code ?? '—'}</td>
                      <td className={td}>
                        {codes.length === 0 ? (
                          <span className="text-xs text-text-muted">None</span>
                        ) : (
                          <span className="flex flex-wrap items-center gap-1">
                            {codes.slice(0, 3).map((c) => (
                              <CodeChip key={c} code={c} />
                            ))}
                            {codes.length > 3 && <span className="text-xs font-semibold text-text-muted">+{codes.length - 3}</span>}
                          </span>
                        )}
                      </td>
                      <td className={td}>
                        <StatusChip status={peopleStatus(f)} />
                      </td>
                    </tr>
                  );
                })}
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
            <FacultyPanel
              key={selectedId}
              id={selectedId}
              fallback={items.find((f) => f.id === selectedId) ?? null}
              departments={departments}
              onClose={() => setSelectedId(null)}
              onEdit={(f) => {
                setEditing(f);
                setModalOpen(true);
              }}
              onToggleStatus={setToggling}
            />
          ) : null
        }
      />

      <FacultyFormModal open={modalOpen} editing={editing} onClose={() => setModalOpen(false)} departmentOptions={departmentOptions} />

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
        entityLabel="Faculty"
        onDownloadTemplate={downloadFacultyTemplate}
        onUpload={(file) => bulkImport.mutateAsync(file)}
        onPollJob={fetchImportJob}
      />
    </>
  );
}
