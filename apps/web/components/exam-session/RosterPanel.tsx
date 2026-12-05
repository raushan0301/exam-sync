'use client';

import { useEffect, useState } from 'react';
import {
  Button,
  Alert,
  Modal,
  Select,
  Checkbox,
  Textarea,
  StatusBadge,
  Pagination,
  LoadingState,
  EmptyState,
} from '@/components/ui';
import { DataTable, type DataTableColumn } from '@/components/data-table/DataTable';
import { useCursorPager } from '@/components/data-table/useCursorPager';
import { useExamSessionRoster } from '@/lib/queries/useExamSessionRoster';
import { useStudentsForBatches } from '@/lib/queries/useStudents';
import { useBatches } from '@/lib/queries/useBatches';
import {
  useAssignStudents,
  useAddRosterEntry,
  useRemoveRosterEntry,
  useDetainStudents,
  useAllowStudents,
  type DetainResult,
} from '@/lib/mutations/useStudentAssignmentMutations';
import { mapError } from '@/lib/error-mapping';
import { DETAIN_REASON_LABELS } from '@/lib/queries/types';
import type { DetainReason, ExamSessionDetail, ExamSessionStatus, QuizStudentAssignmentStatus, RosterEntry } from '@/lib/queries/types';

export interface RosterPanelProps {
  session: ExamSessionDetail;
  /** Faculty-lifecycle-ownership change: ADMIN is now read-only for scheduling data — pass `true` to hide Assign/Add/Remove actions, keeping only the roster table itself. */
  readOnly?: boolean;
}

type RosterFilter = '' | QuizStudentAssignmentStatus | 'DETAINED';

const STATUS_OPTIONS: { value: RosterFilter; label: string }[] = [
  { value: '', label: 'All statuses' },
  { value: 'ASSIGNED', label: 'Assigned' },
  { value: 'DETAINED', label: 'Detained' },
  { value: 'WAITLISTED', label: 'Waitlisted' },
  { value: 'CANCELLED', label: 'Cancelled' },
];

/** Session steps in which students can still be detained or allowed back (seating not finalized yet). */
const DETAINABLE_STATUSES: ExamSessionStatus[] = ['DRAFT', 'ASSIGNING_STUDENTS', 'ROOM_ALLOCATION', 'SEATING_GENERATION'];

const DETAIN_REASON_OPTIONS = (Object.keys(DETAIN_REASON_LABELS) as DetainReason[]).map((value) => ({
  value,
  label: DETAIN_REASON_LABELS[value],
}));

function detainSummary(action: 'detain' | 'allow', result: DetainResult): string {
  const who = `${result.changed} student${result.changed === 1 ? '' : 's'}`;
  const main = action === 'detain' ? `${who} detained — they will not be seated.` : `${who} allowed to sit the exam again.`;
  return result.seatingReset ? `${main} Seating generated earlier was cleared: generate it again in the Seating section.` : main;
}

/**
 * Roster/Student Assignment section: "Assign Students" (bulk, immediate
 * result — the `202` is synchronous-but-chunked, no polling needed), a
 * paginated roster table, manual "Add Student" (quiz picker from this
 * session's attached quizzes + student picker via M4's `useStudents`),
 * and per-row "Remove" requiring a reason (EC-016).
 */
export function RosterPanel({ session, readOnly = false }: RosterPanelProps) {
  // `assignStudents` is a one-shot, DRAFT-only bulk action — the backend
  // always advances DRAFT -> ASSIGNING_STUDENTS once it runs (even with 0
  // eligible students), and 409s every time afterward
  // (student-assignment.service.ts's own idempotency guard at the session
  // level). Manual "Add Student" has no such restriction (only CANCELLED
  // blocks it) and stays available past this point.
  const canBulkAssign = session.status === 'DRAFT';
  const pager = useCursorPager();
  const [statusFilter, setStatusFilter] = useState<RosterFilter>('');
  // Detain (not permitted to sit): the session's faculty and admins, until seating is finalized.
  const canDetain = DETAINABLE_STATUSES.includes(session.status);
  const [selected, setSelected] = useState<Map<string, RosterEntry>>(new Map());
  const [detainTargets, setDetainTargets] = useState<RosterEntry[] | null>(null);
  const [detainReason, setDetainReason] = useState<DetainReason | ''>('');
  const [detainNote, setDetainNote] = useState('');
  const [detainFlash, setDetainFlash] = useState<{ color: 'success' | 'danger'; text: string } | null>(null);
  const [addOpen, setAddOpen] = useState(false);
  const [addQuizId, setAddQuizId] = useState('');
  const [addBatchIds, setAddBatchIds] = useState<Set<string>>(new Set());
  const [selectedStudentIds, setSelectedStudentIds] = useState<Set<string>>(new Set());
  const [addSubmitting, setAddSubmitting] = useState(false);
  const [addSummary, setAddSummary] = useState<{ success: number; failure: number; error?: string } | null>(null);
  const [removing, setRemoving] = useState<RosterEntry | null>(null);
  const [removeReason, setRemoveReason] = useState('');

  const rosterQuery = useExamSessionRoster(session.id, {
    status: statusFilter === 'DETAINED' ? 'ASSIGNED' : statusFilter || undefined,
    detained: statusFilter === 'DETAINED' ? true : undefined,
    cursor: pager.cursor,
    limit: 25,
  });
  const batchesQuery = useBatches({ status: 'ACTIVE', all: true, enabled: addOpen });
  // Section/subsection roster picker: students are only fetched (and only
  // selectable) once at least one batch/section is chosen, scoped
  // server-side per batch — picking one student at a time out of every
  // active student in the university doesn't scale, so faculty pick one or
  // more of their sections first, then multi-select from the combined
  // roster of just those sections (`useStudentsForBatches` runs one
  // GET /students?batch_id=... per selected section, in parallel).
  const sectionStudentsQuery = useStudentsForBatches(Array.from(addBatchIds));
  // Only the chosen quiz's own sections can hold students eligible for it; offering every active batch buried them.
  const addQuizBatchIds = session.quizzes.find((q) => q.id === addQuizId)?.batchIds;
  const addableBatches = (batchesQuery.data?.items ?? []).filter((b) => !addQuizBatchIds || addQuizBatchIds.includes(b.id));

  const assignMutation = useAssignStudents(session.id);
  const addMutation = useAddRosterEntry(session.id);
  const removeMutation = useRemoveRosterEntry(session.id);
  const detainMutation = useDetainStudents(session.id);
  const allowMutation = useAllowStudents(session.id);

  // `useMutation`'s local result/error state lives on this component's own
  // fiber, not keyed by `session.id` — if the same `RosterPanel` instance
  // survives a client-side navigation from one exam session's page to
  // another (Next.js reuses the fiber at the same tree position rather
  // than remounting), a stale "N of N assigned successfully" from the
  // PREVIOUS session would otherwise still render here, contradicting an
  // actually-empty roster on the new one. Reset every mutation's leftover
  // result/error whenever the session being viewed changes.
  useEffect(() => {
    assignMutation.reset();
    addMutation.reset();
    removeMutation.reset();
    detainMutation.reset();
    allowMutation.reset();
    setSelected(new Map());
    setDetainFlash(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session.id]);

  async function onAssignStudents() {
    try {
      await assignMutation.mutateAsync();
    } catch {
      // surfaced below via assignMutation.error
    }
  }

  function toggleBatch(batchId: string) {
    setAddBatchIds((prev) => {
      const next = new Set(prev);
      if (next.has(batchId)) next.delete(batchId);
      else next.add(batchId);
      return next;
    });
    // A student removed from the picker by narrowing the section selection
    // shouldn't stay silently checked — drop selections outside the new set.
    setSelectedStudentIds(new Set());
  }

  function toggleStudent(studentId: string) {
    setSelectedStudentIds((prev) => {
      const next = new Set(prev);
      if (next.has(studentId)) next.delete(studentId);
      else next.add(studentId);
      return next;
    });
  }

  function toggleSelectAll(studentIds: string[]) {
    setSelectedStudentIds((prev) => {
      const allSelected = studentIds.length > 0 && studentIds.every((id) => prev.has(id));
      return allSelected ? new Set() : new Set(studentIds);
    });
  }

  function resetAddModal() {
    setAddQuizId('');
    setAddBatchIds(new Set());
    setSelectedStudentIds(new Set());
    setAddSummary(null);
    addMutation.reset();
  }

  async function onAddStudents() {
    if (!addQuizId || selectedStudentIds.size === 0) return;
    setAddSubmitting(true);
    setAddSummary(null);
    const ids = Array.from(selectedStudentIds);
    const results = await Promise.allSettled(
      ids.map((studentId) => addMutation.mutateAsync({ studentId, quiz_id: addQuizId })),
    );
    setAddSubmitting(false);
    const success = results.filter((r) => r.status === 'fulfilled').length;
    const failure = results.length - success;
    if (failure > 0) {
      const firstFailure = results.find((r): r is PromiseRejectedResult => r.status === 'rejected');
      setAddSummary({ success, failure, error: firstFailure ? mapError(firstFailure.reason).description : undefined });
    } else {
      setAddSummary({ success, failure });
      setSelectedStudentIds(new Set());
    }
  }

  async function onConfirmRemove() {
    if (!removing || !removeReason.trim()) return;
    try {
      await removeMutation.mutateAsync({ studentId: removing.studentId, quiz_id: removing.quizId, reason: removeReason });
      setRemoving(null);
      setRemoveReason('');
    } catch {
      // surfaced below via removeMutation.error, keep dialog open
    }
  }

  function toggleSelected(entry: RosterEntry) {
    setSelected((prev) => {
      const next = new Map(prev);
      if (next.has(entry.id)) next.delete(entry.id);
      else next.set(entry.id, entry);
      return next;
    });
  }

  const pageRows = (rosterQuery.data?.items ?? []).filter((e) => e.status === 'ASSIGNED');
  const allPageSelected = pageRows.length > 0 && pageRows.every((e) => selected.has(e.id));
  function toggleSelectPage() {
    setSelected((prev) => {
      const next = new Map(prev);
      if (allPageSelected) for (const e of pageRows) next.delete(e.id);
      else for (const e of pageRows) next.set(e.id, e);
      return next;
    });
  }

  const selectedRows = [...selected.values()];
  const selectedToDetain = selectedRows.filter((e) => !e.detainedAt);
  const selectedToAllow = selectedRows.filter((e) => !!e.detainedAt);

  function openDetain(targets: RosterEntry[]) {
    setDetainTargets(targets);
    setDetainReason('');
    setDetainNote('');
    detainMutation.reset();
  }

  async function onConfirmDetain() {
    if (!detainTargets || !detainReason) return;
    if (detainReason === 'OTHER' && !detainNote.trim()) return;
    try {
      const result = await detainMutation.mutateAsync({
        entries: detainTargets.map((e) => ({ student_id: e.studentId, quiz_id: e.quizId })),
        reason: detainReason,
        note: detainNote.trim() || undefined,
      });
      setDetainFlash({ color: 'success', text: detainSummary('detain', result) });
      setDetainTargets(null);
      setSelected(new Map());
    } catch {
      // surfaced in the dialog via detainMutation.error
    }
  }

  async function onAllow(targets: RosterEntry[]) {
    setDetainFlash(null);
    try {
      const result = await allowMutation.mutateAsync({
        entries: targets.map((e) => ({ student_id: e.studentId, quiz_id: e.quizId })),
      });
      setDetainFlash({ color: 'success', text: detainSummary('allow', result) });
      setSelected(new Map());
    } catch (err) {
      setDetainFlash({ color: 'danger', text: mapError(err).description });
    }
  }

  const columns: DataTableColumn<RosterEntry>[] = [
    ...(canDetain
      ? [
          {
            key: 'select',
            header: '',
            render: (e: RosterEntry) =>
              e.status === 'ASSIGNED' ? (
                <input
                  type="checkbox"
                  className="h-4 w-4 cursor-pointer accent-primary-600"
                  checked={selected.has(e.id)}
                  onChange={() => toggleSelected(e)}
                  aria-label={`Select ${e.studentName}`}
                />
              ) : null,
          },
        ]
      : []),
    {
      key: 'student',
      header: 'Student',
      render: (e) => (
        <span className="flex flex-col">
          <span>{e.studentName}</span>
          <span className="font-mono text-xs text-text-subtle">{e.studentRollNumber}</span>
        </span>
      ),
    },
    {
      key: 'quiz',
      header: 'Quiz',
      render: (e) => e.quizTitle,
    },
    {
      key: 'status',
      header: 'Status',
      render: (e) =>
        e.detainedAt && e.status === 'ASSIGNED' ? (
          <span className="flex flex-col items-start gap-1">
            <span className="rounded-sm border border-danger-border bg-danger-bg px-1.5 py-0.5 text-xs font-semibold uppercase tracking-wide text-danger-text">
              Detained
            </span>
            <span className="text-xs text-text-muted">
              {e.detainReason ? DETAIN_REASON_LABELS[e.detainReason] : 'Not permitted to sit'}
              {e.detainNote ? ` — ${e.detainNote}` : ''}
            </span>
          </span>
        ) : (
          <StatusBadge status={e.status} />
        ),
    },
  ];

  const result = assignMutation.data;

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center justify-between gap-2">
        <Select
          value={statusFilter}
          onChange={(e) => { setStatusFilter(e.target.value as typeof statusFilter); pager.reset(); }}
          options={STATUS_OPTIONS}
          aria-label="Filter roster by status"
        />
        {!readOnly && (
          <div className="flex gap-2">
            <Button variant="secondary" size="sm" onClick={() => setAddOpen(true)}>Add Student</Button>
            {canBulkAssign && (
              <Button size="sm" onClick={onAssignStudents} loading={assignMutation.isPending}>Assign Students</Button>
            )}
          </div>
        )}
      </div>

      {!readOnly && !canBulkAssign && (
        <p className="text-sm text-text-muted">
          Bulk student assignment has already run for this session — use Add Student for any further changes.
        </p>
      )}

      {assignMutation.isError && (
        <Alert color="danger" title="Couldn't assign students">
          {mapError(assignMutation.error).description}
        </Alert>
      )}
      {result && (
        <Alert color={result.failure_count > 0 ? 'warning' : 'success'} title="Assignment complete" dismissible>
          {result.success_count} of {result.total_rows} student(s) assigned successfully.
          {result.failure_count > 0 && ` ${result.failure_count} failed.`}
        </Alert>
      )}

      {detainFlash && (
        <Alert key={detainFlash.text} color={detainFlash.color} dismissible>
          {detainFlash.text}
        </Alert>
      )}

      {canDetain && (rosterQuery.data?.items?.length ?? 0) > 0 && (
        <div className="flex flex-wrap items-center gap-2 rounded border border-border bg-neutral-50 px-3 py-2 text-sm">
          <label className="flex cursor-pointer items-center gap-2">
            <input type="checkbox" className="h-4 w-4 accent-primary-600" checked={allPageSelected} onChange={toggleSelectPage} aria-label="Select all on this page" />
            Select all on this page
          </label>
          <span className="text-text-muted">· {selected.size} selected</span>
          <span className="flex-1" />
          {selectedToDetain.length > 0 && (
            <Button size="sm" variant="destructive" onClick={() => openDetain(selectedToDetain)}>
              Detain {selectedToDetain.length}
            </Button>
          )}
          {selectedToAllow.length > 0 && (
            <Button size="sm" variant="secondary" onClick={() => onAllow(selectedToAllow)} loading={allowMutation.isPending}>
              Allow {selectedToAllow.length} to sit
            </Button>
          )}
          {selected.size > 0 && (
            <Button size="sm" variant="tertiary" onClick={() => setSelected(new Map())}>
              Clear
            </Button>
          )}
        </div>
      )}

      <DataTable
        columns={columns}
        data={rosterQuery.data?.items ?? []}
        getRowKey={(e) => e.id}
        isLoading={rosterQuery.isLoading}
        isError={rosterQuery.isError}
        onRetry={() => rosterQuery.refetch()}
        retrying={rosterQuery.isFetching}
        errorTitle="Couldn't load the roster"
        emptyTitle="No students on the roster yet"
        emptyDescription={
          canBulkAssign
            ? 'Use Assign Students to run the bulk eligibility-based assignment, or add a student manually.'
            : 'No students were eligible when bulk assignment ran. Add a student manually if needed.'
        }
        rowClassName={(e) => (e.detainedAt && e.status === 'ASSIGNED' ? 'bg-danger-bg/40' : undefined)}
        renderActions={
          readOnly && !canDetain
            ? undefined
            : (e) =>
                e.status !== 'CANCELLED' ? (
                  <div className="flex justify-end gap-1">
                    {canDetain && e.status === 'ASSIGNED' &&
                      (e.detainedAt ? (
                        <Button size="sm" variant="tertiary" onClick={() => onAllow([e])} disabled={allowMutation.isPending}>
                          Allow to sit
                        </Button>
                      ) : (
                        <Button size="sm" variant="tertiary" onClick={() => openDetain([e])}>
                          Detain
                        </Button>
                      ))}
                    {!readOnly && <Button size="sm" variant="tertiary" onClick={() => setRemoving(e)}>Remove</Button>}
                  </div>
                ) : null
        }
      />

      {(rosterQuery.data?.items?.length ?? 0) > 0 && (
        <Pagination
          hasNext={!!rosterQuery.data?.next_cursor}
          hasPrev={pager.hasPrev}
          onNext={() => pager.goNext(rosterQuery.data?.next_cursor)}
          onPrev={pager.goPrev}
        />
      )}

      <Modal
        open={addOpen}
        onOpenChange={(next) => { setAddOpen(next); if (!next) resetAddModal(); }}
        title="Add Students to Roster"
        footer={
          <>
            <Button variant="secondary" onClick={() => setAddOpen(false)}>Close</Button>
            <Button
              onClick={onAddStudents}
              disabled={!addQuizId || selectedStudentIds.size === 0}
              loading={addSubmitting}
            >
              Add {selectedStudentIds.size > 0 ? `${selectedStudentIds.size} ` : ''}Selected
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-4">
          {addSummary && (
            <Alert color={addSummary.failure > 0 ? 'warning' : 'success'} title="Add complete" dismissible>
              {addSummary.success} student(s) added successfully.
              {addSummary.failure > 0 && ` ${addSummary.failure} failed${addSummary.error ? ` (${addSummary.error})` : ''}.`}
            </Alert>
          )}

          <Select
            label="Quiz"
            required
            value={addQuizId}
            onChange={(e) => { setAddQuizId(e.target.value); setAddBatchIds(new Set()); setSelectedStudentIds(new Set()); }}
            options={session.quizzes.map((q) => ({ value: q.id, label: q.title }))}
            placeholder="Select a quiz"
          />

          <div className="flex flex-col gap-2">
            <span className="text-sm font-medium text-text">
              Section(s) / Batch(es) <span className="text-danger-text">*</span>
            </span>
            {batchesQuery.isLoading ? (
              <LoadingState label="Loading sections…" />
            ) : !addQuizId ? (
              <p className="text-sm text-text-muted">Pick the quiz first — its sections appear here.</p>
            ) : addableBatches.length === 0 ? (
              <EmptyState title="No sections found" />
            ) : (
              <div className="flex max-h-40 flex-col gap-1 overflow-y-auto rounded border border-border p-2">
                {addableBatches.map((b) => (
                  <Checkbox
                    key={b.id}
                    label={`${b.year} · ${b.section}-${b.subsection}`}
                    checked={addBatchIds.has(b.id)}
                    onChange={() => toggleBatch(b.id)}
                  />
                ))}
              </div>
            )}
          </div>

          {addBatchIds.size > 0 && (
            <div className="flex flex-col gap-2">
              {sectionStudentsQuery.isLoading ? (
                <LoadingState label="Loading students in the selected section(s)…" />
              ) : sectionStudentsQuery.items.length === 0 ? (
                <EmptyState title="No students in the selected section(s)" description="Pick different sections, or check the enrollment data." />
              ) : (
                <>
                  <Checkbox
                    label={`Select all (${sectionStudentsQuery.items.length})`}
                    checked={sectionStudentsQuery.items.every((s) => selectedStudentIds.has(s.id))}
                    onChange={() => toggleSelectAll(sectionStudentsQuery.items.map((s) => s.id))}
                  />
                  <div className="flex max-h-64 flex-col gap-1 overflow-y-auto rounded border border-border p-2">
                    {sectionStudentsQuery.items.map((s) => (
                      <Checkbox
                        key={s.id}
                        label={`${s.rollNumber} — ${s.name}`}
                        checked={selectedStudentIds.has(s.id)}
                        onChange={() => toggleStudent(s.id)}
                      />
                    ))}
                  </div>
                </>
              )}
            </div>
          )}
        </div>
      </Modal>

      <Modal
        open={!!detainTargets}
        onOpenChange={(next) => { if (!next) { setDetainTargets(null); detainMutation.reset(); } }}
        title={detainTargets && detainTargets.length === 1 ? `Detain ${detainTargets[0].studentName}?` : `Detain ${detainTargets?.length ?? 0} students?`}
        description="Detained students stay on the roster but are not permitted to sit this exam: they get no seat and no attendance. The student is notified with the reason."
        preventDismiss
        footer={
          <>
            <Button variant="secondary" onClick={() => setDetainTargets(null)} disabled={detainMutation.isPending}>Back</Button>
            <Button
              variant="destructive"
              onClick={onConfirmDetain}
              loading={detainMutation.isPending}
              disabled={!detainReason || (detainReason === 'OTHER' && !detainNote.trim())}
            >
              Detain
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-3">
          {detainMutation.isError && (
            <Alert color="danger" title="Couldn't detain">{mapError(detainMutation.error).description}</Alert>
          )}
          {detainTargets && detainTargets.length > 1 && (
            <p className="max-h-24 overflow-y-auto text-xs text-text-muted">
              {detainTargets.map((e) => `${e.studentName} (${e.studentRollNumber})`).join(', ')}
            </p>
          )}
          {session.status === 'SEATING_GENERATION' && (
            <Alert color="warning">Seating already generated for this session (not finalized) will be cleared, and you generate it again.</Alert>
          )}
          <Select
            label="Reason"
            required
            value={detainReason}
            onChange={(e) => setDetainReason(e.target.value as DetainReason)}
            options={DETAIN_REASON_OPTIONS}
            placeholder="Select a reason"
          />
          <Textarea
            label={detainReason === 'OTHER' ? 'Details' : 'Details (optional)'}
            required={detainReason === 'OTHER'}
            value={detainNote}
            onChange={(e) => setDetainNote(e.target.value)}
            maxLength={500}
            placeholder="e.g. Attendance 62% (minimum 75%)"
          />
        </div>
      </Modal>

      <Modal
        open={!!removing}
        onOpenChange={(next) => { if (!next) { setRemoving(null); setRemoveReason(''); removeMutation.reset(); } }}
        title="Remove student from roster?"
        description={
          removing
            ? `"${removing.studentName}" will be cancelled from this quiz assignment. This requires a reason.`
            : undefined
        }
        preventDismiss
        footer={
          <>
            <Button variant="secondary" onClick={() => setRemoving(null)} disabled={removeMutation.isPending}>Back</Button>
            <Button
              variant="destructive"
              onClick={onConfirmRemove}
              loading={removeMutation.isPending}
              disabled={!removeReason.trim()}
            >
              Remove
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-3">
          {removeMutation.isError && (
            <Alert color="danger" title="Couldn't remove">{mapError(removeMutation.error).description}</Alert>
          )}
          <Textarea
            label="Reason"
            required
            value={removeReason}
            onChange={(e) => setRemoveReason(e.target.value)}
            placeholder="Explain why this student is being removed from the roster."
          />
        </div>
      </Modal>
    </div>
  );
}
