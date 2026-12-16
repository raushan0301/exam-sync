'use client';

import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { ChevronRight, FileUp, Info, Plus } from 'lucide-react';
import { ConfirmationDialog, ErrorState, Skeleton } from '@/components/ui';
import { cn } from '@/components/ui/utils';
import { BulkImportModal } from '@/components/bulk-import/BulkImportModal';
import {
  AdminPageHeader,
  Box,
  FilterSelect,
  MonoTag,
  Panel,
  SearchField,
  SplitView,
  StatusChip,
  UnderlineTabs,
  outlineBtn,
  solidBtn,
  td,
  th,
} from '@/components/admin/AdminBits';
import { useDepartments } from '@/lib/queries/useDepartments';
import { usePrograms } from '@/lib/queries/usePrograms';
import { useBatches } from '@/lib/queries/useBatches';
import { useSubjects } from '@/lib/queries/useSubjects';
import {
  useCreateDepartment,
  useUpdateDepartment,
  useBulkImportDepartments,
  downloadDepartmentTemplate,
} from '@/lib/mutations/useDepartmentMutations';
import { useCreateProgram, useUpdateProgram, useBulkImportPrograms, downloadProgramTemplate } from '@/lib/mutations/useProgramMutations';
import { useCreateBatch, useUpdateBatch, useBulkImportBatches, downloadBatchTemplate } from '@/lib/mutations/useBatchMutations';
import { useCreateSubject, useUpdateSubject, useBulkImportSubjects, downloadSubjectTemplate } from '@/lib/mutations/useSubjectMutations';
import { fetchImportJob } from '@/lib/mutations/useStudentMutations';
import { mapError } from '@/lib/error-mapping';
import type { AcademicStatus, Batch, Department, Program, Subject } from '@/lib/queries/types';

export type AcademicTab = 'departments' | 'programs' | 'batches' | 'subjects';
const TABS: AcademicTab[] = ['departments', 'programs', 'batches', 'subjects'];
const SINGULAR: Record<AcademicTab, string> = { departments: 'department', programs: 'program', batches: 'batch', subjects: 'subject' };
const TITLE: Record<AcademicTab, string> = { departments: 'Department', programs: 'Program', batches: 'Batch', subjects: 'Subject' };

type Editing = { tab: AcademicTab; id: string | null } | null;
const statusOf = (row: Department | Program | Batch | Subject): AcademicStatus =>
  'isActive' in row ? (row.isActive ? 'ACTIVE' : 'INACTIVE') : row.status;
const batchLabel = (b: Batch) => [b.year, b.section, b.subsection].filter(Boolean).join(' · ');
const n = (v: number | undefined) => (v == null ? '—' : v.toLocaleString('en-IN'));

/** `?tab=` kept in the URL (read from window.location so the page needs no Suspense boundary). */
function useTabParam(initial: AcademicTab): [AcademicTab, (t: AcademicTab) => void] {
  const [tab, setTab] = useState<AcademicTab>(initial);
  useEffect(() => {
    const t = new URLSearchParams(window.location.search).get('tab') as AcademicTab | null;
    if (t && TABS.includes(t)) setTab(t);
  }, []);
  const set = useCallback((t: AcademicTab) => {
    setTab(t);
    const url = new URL(window.location.href);
    url.searchParams.set('tab', t);
    window.history.replaceState(window.history.state, '', url.toString());
  }, []);
  return [tab, set];
}

/** Screen 42 · Academic structure: departments, programs, batches and subjects on one page, edited in a side panel. */
export function AcademicStructure() {
  const [tab, setTab] = useTabParam('departments');
  const departments = useDepartments({ all: true });
  const programs = usePrograms({ all: true });
  const batches = useBatches({ all: true });
  const subjects = useSubjects({ all: true });
  const [deptId, setDeptId] = useState('');
  const [programId, setProgramId] = useState('');
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [editing, setEditing] = useState<Editing>(null);
  const [importOpen, setImportOpen] = useState(false);

  const depts = useMemo(() => departments.data?.items ?? [], [departments.data]);
  const progs = useMemo(() => programs.data?.items ?? [], [programs.data]);
  const bats = useMemo(() => batches.data?.items ?? [], [batches.data]);
  const subs = useMemo(() => subjects.data?.items ?? [], [subjects.data]);
  const deptById = useMemo(() => new Map(depts.map((d) => [d.id, d])), [depts]);
  const progById = useMemo(() => new Map(progs.map((p) => [p.id, p])), [progs]);

  // Scope: department → program narrows every tab below it.
  const scoped = useMemo(() => {
    const inDept = (id: string | null | undefined) => !deptId || id === deptId;
    const programsInScope = progs.filter((p) => inDept(p.departmentId) && (!programId || p.id === programId));
    const progIds = new Set(programsInScope.map((p) => p.id));
    return {
      departments: depts.filter((d) => inDept(d.id)),
      programs: programsInScope,
      batches: bats.filter((b) => progIds.has(b.programId)),
      subjects: subs.filter((s) => inDept(s.departmentId) && (!programId || s.programId === programId || s.programId == null)),
    };
  }, [depts, progs, bats, subs, deptId, programId]);

  const q = search.trim().toLowerCase();
  const matches = (row: Department | Program | Batch | Subject) => {
    if (status && statusOf(row) !== status) return false;
    if (!q) return true;
    const text = 'code' in row ? `${row.code} ${row.name}` : `${batchLabel(row)} ${progById.get(row.programId)?.code ?? ''}`;
    return text.toLowerCase().includes(q);
  };
  const rows = (scoped[tab] as (Department | Program | Batch | Subject)[]).filter(matches);

  const lists = { departments, programs, batches, subjects };
  const current = lists[tab];
  const imports = {
    departments: { hook: useBulkImportDepartments(), template: downloadDepartmentTemplate },
    programs: { hook: useBulkImportPrograms(), template: downloadProgramTemplate },
    batches: { hook: useBulkImportBatches(), template: downloadBatchTemplate },
    subjects: { hook: useBulkImportSubjects(), template: downloadSubjectTemplate },
  };

  function changeTab(t: AcademicTab) {
    setTab(t);
    setSearch('');
    setEditing(null);
  }

  const editingRow = editing?.id ? ((scoped[editing.tab] as { id: string }[]).find((r) => r.id === editing.id) ?? null) : null;
  const panelOpen = !!editing && (!editing.id || !!editingRow);

  const list = (
    <div className="flex flex-col gap-4 px-4 py-5 md:px-8 md:py-7">
      <AdminPageHeader
        title="Academic structure"
        subtitle="Departments, programs, batches and subjects that students and exams are built on."
        actions={
          <>
            <button type="button" className={outlineBtn} onClick={() => setImportOpen(true)}>
              <FileUp size={15} aria-hidden="true" /> Import CSV
            </button>
            <button type="button" className={solidBtn} onClick={() => setEditing({ tab, id: null })}>
              <Plus size={15} aria-hidden="true" /> Add {SINGULAR[tab]}
            </button>
          </>
        }
      />

      <Box className="flex flex-wrap items-center gap-2 px-3 py-2.5">
        <span className="text-xs font-semibold uppercase tracking-[0.06em] text-text-muted">Scope</span>
        <FilterSelect
          label="Department scope"
          value={deptId}
          onChange={(v) => {
            setDeptId(v);
            setProgramId('');
          }}
          className="max-w-[240px]"
          options={[{ value: '', label: 'All departments' }, ...depts.map((d) => ({ value: d.id, label: `${d.code} · ${d.name}` }))]}
        />
        <ChevronRight size={14} className="hidden text-text-subtle sm:block" aria-hidden="true" />
        <FilterSelect
          label="Program scope"
          value={programId}
          onChange={setProgramId}
          className="max-w-[240px]"
          options={[
            { value: '', label: 'All programs' },
            ...progs.filter((p) => !deptId || p.departmentId === deptId).map((p) => ({ value: p.id, label: `${p.code} · ${p.name}` })),
          ]}
        />
      </Box>

      <UnderlineTabs
        label="Academic structure"
        value={tab}
        onChange={changeTab}
        tabs={TABS.map((t) => ({
          value: t,
          label: TITLE[t] === 'Batch' ? 'Batches' : `${TITLE[t]}s`,
          count: lists[t].isLoading ? undefined : scoped[t].length,
        }))}
      />

      <div className="flex flex-wrap items-center gap-2">
        <SearchField
          value={search}
          onChange={setSearch}
          label={`Search ${tab}`}
          placeholder={tab === 'batches' ? 'Search year, section or program' : 'Search code or name'}
          className="w-full sm:w-72"
        />
        <FilterSelect
          label="Status"
          value={status}
          onChange={setStatus}
          options={[
            { value: '', label: 'Status: All' },
            { value: 'ACTIVE', label: 'Active' },
            { value: 'INACTIVE', label: 'Inactive' },
          ]}
        />
      </div>

      <Box testId={`academic-${tab}`}>
        {current.isLoading ? (
          <div className="flex flex-col gap-2 p-5">
            <Skeleton className="h-9 w-full" />
            <Skeleton className="h-9 w-full" />
            <Skeleton className="h-9 w-full" />
          </div>
        ) : current.isError ? (
          <div className="p-5">
            <ErrorState title={`Couldn't load ${tab}`} description={mapError(current.error).description} onRetry={() => current.refetch()} />
          </div>
        ) : rows.length === 0 ? (
          <p className="px-5 py-14 text-center text-sm text-text-muted">{q || status ? `No ${tab} match these filters.` : `No ${tab} yet.`}</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px]">
              <thead className="bg-neutral-50">
                <tr className="border-b border-border">
                  {headers(tab).map((h) => (
                    <th key={h} className={cn(th, /^(Programs|Batches|Subjects|Students|Enrolled|Credits)$/.test(h) && 'text-right')}>
                      {h}
                    </th>
                  ))}
                  <th className={th} aria-label="Edit" />
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => {
                  const active = editing?.id === row.id;
                  return (
                    <tr
                      key={row.id}
                      onClick={() => setEditing({ tab, id: row.id })}
                      className={cn(
                        'cursor-pointer border-b border-border last:border-b-0 hover:bg-neutral-50',
                        active && 'bg-primary-50 hover:bg-primary-50',
                      )}
                    >
                      {cells(tab, row, deptById, progById)}
                      <td className={cn(td, 'w-16 text-right')}>
                        <button
                          type="button"
                          className="text-sm font-medium text-primary-800 hover:underline"
                          aria-label={`Edit ${'code' in row ? row.code : batchLabel(row)}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            setEditing({ tab, id: row.id });
                          }}
                        >
                          Edit
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Box>
    </div>
  );

  return (
    <>
      <SplitView
        list={list}
        onClosePanel={() => setEditing(null)}
        panel={
          panelOpen && editing ? (
            <EditPanel
              key={`${editing.tab}:${editing.id ?? 'new'}`}
              tab={editing.tab}
              row={editingRow as Department | Program | Batch | Subject | null}
              departments={depts}
              programs={progs}
              defaults={{ deptId, programId }}
              onClose={() => setEditing(null)}
              onSaved={(id) => setEditing({ tab: editing.tab, id })}
            />
          ) : null
        }
      />
      <BulkImportModal
        open={importOpen}
        onClose={() => setImportOpen(false)}
        entityLabel={TITLE[tab]}
        onDownloadTemplate={imports[tab].template}
        onUpload={(file) => imports[tab].hook.mutateAsync(file)}
        onPollJob={fetchImportJob}
      />
    </>
  );
}

function headers(tab: AcademicTab): string[] {
  switch (tab) {
    case 'departments':
      return ['Code', 'Name', 'Programs', 'Subjects', 'Students', 'Status'];
    case 'programs':
      return ['Code', 'Name', 'Department', 'Batches', 'Subjects', 'Students', 'Status'];
    case 'batches':
      return ['Batch', 'Program', 'Students', 'Status'];
    case 'subjects':
      return ['Code', 'Name', 'Department', 'Program', 'Credits', 'Enrolled', 'Status'];
  }
}

function cells(
  tab: AcademicTab,
  row: Department | Program | Batch | Subject,
  deptById: Map<string, Department>,
  progById: Map<string, Program>,
): ReactNode {
  const num = cn(td, 'text-right tabular-nums');
  const st = (
    <td className={td}>
      <StatusChip status={statusOf(row)} />
    </td>
  );
  switch (tab) {
    case 'departments': {
      const d = row as Department;
      return (
        <>
          <td className={td}>
            <MonoTag className="font-mono">{d.code}</MonoTag>
          </td>
          <td className={cn(td, 'font-medium')}>{d.name}</td>
          <td className={num}>{n(d.programCount)}</td>
          <td className={num}>{n(d.subjectCount)}</td>
          <td className={num}>{n(d.studentCount)}</td>
          {st}
        </>
      );
    }
    case 'programs': {
      const p = row as Program;
      return (
        <>
          <td className={td}>
            <MonoTag className="font-mono">{p.code}</MonoTag>
          </td>
          <td className={cn(td, 'font-medium')}>{p.name}</td>
          <td className={cn(td, 'text-text-muted')}>{deptById.get(p.departmentId)?.code ?? '—'}</td>
          <td className={num}>{n(p.batchCount)}</td>
          <td className={num}>{n(p.subjectCount)}</td>
          <td className={num}>{n(p.studentCount)}</td>
          {st}
        </>
      );
    }
    case 'batches': {
      const b = row as Batch;
      return (
        <>
          <td className={cn(td, 'font-medium')}>{batchLabel(b)}</td>
          <td className={cn(td, 'text-text-muted')}>{progById.get(b.programId)?.code ?? '—'}</td>
          <td className={num}>{n(b.studentCount)}</td>
          {st}
        </>
      );
    }
    case 'subjects': {
      const s = row as Subject;
      return (
        <>
          <td className={td}>
            <MonoTag className="font-mono">{s.code}</MonoTag>
          </td>
          <td className={cn(td, 'font-medium')}>{s.name}</td>
          <td className={cn(td, 'text-text-muted')}>{deptById.get(s.departmentId)?.code ?? '—'}</td>
          <td className={cn(td, 'text-text-muted')}>{s.programId ? (progById.get(s.programId)?.code ?? '—') : 'Any'}</td>
          <td className={num}>{s.credits ?? '—'}</td>
          <td className={num}>{n(s.enrolledCount)}</td>
          {st}
        </>
      );
    }
  }
}

const inputCls =
  'mt-1 h-10 w-full rounded-md border border-border bg-surface px-3 text-sm text-text focus:border-primary-500 focus:outline-none focus:ring-2 focus:ring-primary-100 disabled:bg-neutral-50';

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="block text-sm font-medium text-text">
      {label}
      {children}
    </label>
  );
}

type Form = Record<'code' | 'name' | 'department_id' | 'program_id' | 'year' | 'section' | 'subsection' | 'credits' | 'status', string>;

function initialForm(tab: AcademicTab, row: Department | Program | Batch | Subject | null, defaults: { deptId: string; programId: string }): Form {
  const f: Form = {
    code: '',
    name: '',
    department_id: defaults.deptId,
    program_id: defaults.programId,
    year: '',
    section: '',
    subsection: '',
    credits: '',
    status: 'ACTIVE',
  };
  if (!row) return f;
  f.status = statusOf(row);
  if ('code' in row) {
    f.code = row.code;
    f.name = row.name;
  }
  if (tab === 'programs') f.department_id = (row as Program).departmentId;
  if (tab === 'subjects') {
    const s = row as Subject;
    f.department_id = s.departmentId;
    f.program_id = s.programId ?? '';
    f.credits = s.credits == null ? '' : String(s.credits);
  }
  if (tab === 'batches') {
    const b = row as Batch;
    f.program_id = b.programId;
    f.year = b.year;
    f.section = b.section;
    f.subsection = b.subsection;
  }
  return f;
}

const NOTE: Record<AcademicTab, string> = {
  departments: 'An inactive department takes no new programs, subjects or faculty. Nothing is deleted: its programs, students and exam history stay as they are.',
  programs: 'An inactive program takes no new batches, subjects or students. Nothing is deleted: its batches, students and exam history stay as they are.',
  batches: 'An inactive batch takes no new students, enrollments or teaching assignments. Nothing is deleted: its students and exam history stay as they are.',
  subjects: 'An inactive subject takes no new enrollments or teaching assignments. Nothing is deleted: current enrollments, quizzes and results are kept.',
};

function EditPanel({
  tab,
  row,
  departments,
  programs,
  defaults,
  onClose,
  onSaved,
}: {
  tab: AcademicTab;
  row: Department | Program | Batch | Subject | null;
  departments: Department[];
  programs: Program[];
  defaults: { deptId: string; programId: string };
  onClose: () => void;
  onSaved: (id: string) => void;
}) {
  const [form, setForm] = useState<Form>(() => initialForm(tab, row, defaults));
  const [confirming, setConfirming] = useState(false);
  const id = row?.id ?? '';
  const m = {
    departments: { create: useCreateDepartment(), update: useUpdateDepartment(id) },
    programs: { create: useCreateProgram(), update: useUpdateProgram(id) },
    batches: { create: useCreateBatch(), update: useUpdateBatch(id) },
    subjects: { create: useCreateSubject(), update: useUpdateSubject(id) },
  }[tab];
  const set = (k: keyof Form) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const status = row ? statusOf(row) : 'ACTIVE';
  const heading = row ? `Edit ${SINGULAR[tab]} · ${'code' in row ? row.code : batchLabel(row)}` : `Add ${SINGULAR[tab]}`;

  const missing =
    tab === 'batches'
      ? !form.program_id || !form.year.trim() || !form.section.trim()
      : !form.code.trim() || !form.name.trim() || ((tab === 'programs' || tab === 'subjects') && !form.department_id);

  function body(withStatus: boolean): Record<string, unknown> {
    const st = withStatus ? form.status : undefined;
    switch (tab) {
      case 'departments':
        return { code: form.code.trim(), name: form.name.trim(), ...(st && { status: st }) };
      case 'programs':
        return { department_id: form.department_id, code: form.code.trim(), name: form.name.trim(), ...(st && { status: st }) };
      case 'batches':
        return {
          program_id: form.program_id,
          year: form.year.trim(),
          section: form.section.trim(),
          subsection: form.subsection.trim(),
          ...(st && { status: st }),
        };
      case 'subjects':
        return {
          department_id: form.department_id,
          ...(form.program_id && { program_id: form.program_id }),
          code: form.code.trim(),
          name: form.name.trim(),
          ...(form.credits.trim() && { credits: Number(form.credits) }),
          ...(st && { is_active: st === 'ACTIVE' }),
        };
    }
  }

  async function save() {
    if (missing) return;
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const saved = row ? await (m.update.mutateAsync as any)(body(true)) : await (m.create.mutateAsync as any)(body(false));
      if (saved?.id) onSaved(saved.id);
    } catch {
      // shown in the panel from the mutation's error
    }
  }
  async function toggleActive() {
    const next = status === 'ACTIVE' ? 'INACTIVE' : 'ACTIVE';
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      await (m.update.mutateAsync as any)(tab === 'subjects' ? { is_active: next === 'ACTIVE' } : { status: next });
      setForm((f) => ({ ...f, status: next }));
      setConfirming(false);
    } catch {
      // shown inside the confirmation dialog
    }
  }

  const err = m.create.error ?? (confirming ? null : m.update.error);
  const pending = m.create.isPending || m.update.isPending;
  const programChoices = programs.filter((p) => !form.department_id || p.departmentId === form.department_id);

  return (
    <Panel
      label={heading}
      onClose={onClose}
      header={
        <div>
          <h2 className="text-lg font-semibold text-text">{heading}</h2>
          {row && (
            <div className="mt-1">
              <StatusChip status={status} />
            </div>
          )}
        </div>
      }
      footer={
        <>
          {row ? (
            <button
              type="button"
              onClick={() => setConfirming(true)}
              className={cn('text-sm font-semibold hover:underline', status === 'ACTIVE' ? 'text-danger-text' : 'text-primary-800')}
            >
              {status === 'ACTIVE' ? 'Deactivate…' : 'Reactivate…'}
            </button>
          ) : (
            <span />
          )}
          <div className="flex gap-2">
            <button type="button" className={outlineBtn} onClick={onClose}>
              Cancel
            </button>
            <button type="button" className={solidBtn} onClick={save} disabled={missing || pending}>
              {pending ? 'Saving…' : row ? 'Save changes' : `Add ${SINGULAR[tab]}`}
            </button>
          </div>
        </>
      }
    >
      <form
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
      >
        {(tab === 'programs' || tab === 'subjects') && (
          <Field label="Department">
            <select
              value={form.department_id}
              onChange={(e) => setForm((f) => ({ ...f, department_id: e.target.value, program_id: '' }))}
              className={inputCls}
            >
              <option value="">Choose a department</option>
              {departments.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.code} · {d.name}
                </option>
              ))}
            </select>
          </Field>
        )}
        {(tab === 'batches' || tab === 'subjects') && (
          <Field label={tab === 'subjects' ? 'Program (optional)' : 'Program'}>
            <select value={form.program_id} onChange={set('program_id')} className={inputCls}>
              <option value="">{tab === 'subjects' ? 'Any program in the department' : 'Choose a program'}</option>
              {(tab === 'subjects' ? programChoices : programs).map((p) => (
                <option key={p.id} value={p.id}>
                  {p.code} · {p.name}
                </option>
              ))}
            </select>
          </Field>
        )}
        {tab === 'batches' ? (
          <div className="grid grid-cols-3 gap-3">
            <Field label="Year">
              <input value={form.year} onChange={set('year')} className={inputCls} placeholder="2024" />
            </Field>
            <Field label="Section">
              <input value={form.section} onChange={set('section')} className={inputCls} placeholder="3C" />
            </Field>
            <Field label="Subsection">
              <input value={form.subsection} onChange={set('subsection')} className={inputCls} placeholder="3C11" />
            </Field>
          </div>
        ) : (
          <>
            <Field label="Code">
              <input value={form.code} onChange={set('code')} className={cn(inputCls, 'font-mono')} />
            </Field>
            <Field label="Name">
              <input value={form.name} onChange={set('name')} className={inputCls} />
            </Field>
          </>
        )}
        {tab === 'subjects' && (
          <Field label="Credits (optional)">
            <input type="number" min={0} value={form.credits} onChange={set('credits')} className={inputCls} />
          </Field>
        )}
        {row && (
          <Field label="Status">
            <select value={form.status} onChange={set('status')} className={inputCls}>
              <option value="ACTIVE">Active</option>
              <option value="INACTIVE">Inactive</option>
            </select>
          </Field>
        )}
        <p className="flex gap-2 text-sm text-text-muted">
          <Info size={16} className="mt-0.5 shrink-0" aria-hidden="true" />
          {NOTE[tab]}
        </p>
        {err && (
          <p role="alert" className="rounded-md bg-danger-bg px-3 py-2.5 text-sm text-danger-text">
            {mapError(err).description}
          </p>
        )}
        <button type="submit" className="hidden" aria-hidden="true" tabIndex={-1} />
      </form>
      {row && (
        <ConfirmationDialog
          open={confirming}
          onOpenChange={(o) => {
            if (!o) {
              setConfirming(false);
              m.update.reset();
            }
          }}
          title={`${status === 'ACTIVE' ? 'Deactivate' : 'Reactivate'} ${'code' in row ? row.code : batchLabel(row)}?`}
          description={status === 'ACTIVE' ? NOTE[tab] : `It is marked active again.`}
          confirmLabel={status === 'ACTIVE' ? 'Deactivate' : 'Reactivate'}
          destructive={status === 'ACTIVE'}
          loading={m.update.isPending}
          onConfirm={toggleActive}
          error={confirming && m.update.isError ? mapError(m.update.error).description : null}
        />
      )}
    </Panel>
  );
}
