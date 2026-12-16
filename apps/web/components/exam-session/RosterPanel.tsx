'use client';

import { useEffect, useState } from 'react';
import { Ban, Download, Info, MoreHorizontal, RotateCcw, Search as SearchIcon, Trash2, UserPlus, Users } from 'lucide-react';
import { Alert, Button, Dropdown, IconButton, Modal, Pagination, Select, Textarea, Tooltip, useToast } from '@/components/ui';
import { useCursorPager } from '@/components/data-table/useCursorPager';
import { useExamSessionRoster } from '@/lib/queries/useExamSessionRoster';
import {
  useAssignStudents,
  useRemoveRosterEntry,
  useDetainStudents,
  useAllowStudents,
  type DetainResult,
} from '@/lib/mutations/useStudentAssignmentMutations';
import { apiFetch } from '@/lib/api-client';
import { mapError } from '@/lib/error-mapping';
import { DETAIN_REASON_LABELS } from '@/lib/queries/types';
import type { DetainReason, ExamSessionDetail, ExamSessionStatus, RosterEntry, RosterPage, RosterView } from '@/lib/queries/types';
import { AddStudentsDrawer } from './AddStudentsDrawer';
import { seatNameFromLabel } from '@/lib/seat-name';

export interface RosterPanelProps {
  session: ExamSessionDetail;
  /** Admin is read-only on scheduling data: no adding or removing. Detaining stays available to admins (API allows it). */
  readOnly?: boolean;
}

/** Session steps in which the roster can change and students can be detained or allowed back (seating not finalized). */
const CHANGEABLE_STATUSES: ExamSessionStatus[] = ['DRAFT', 'ASSIGNING_STUDENTS', 'ROOM_ALLOCATION', 'SEATING_GENERATION'];

const DETAIN_REASON_OPTIONS = (Object.keys(DETAIN_REASON_LABELS) as DetainReason[]).map((value) => ({
  value,
  label: DETAIN_REASON_LABELS[value],
}));

const VIEWS: { value: RosterView; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'active', label: 'Active' },
  { value: 'detained', label: 'Detained' },
  { value: 'removed', label: 'Removed' },
];

/** Students per page — ten at a time keeps the list short; Previous / Next walk the rest. */
const PAGE_SIZE = 10;

function detainSummary(action: 'detain' | 'allow', result: DetainResult): string {
  const who = `${result.changed} student${result.changed === 1 ? '' : 's'}`;
  const main = action === 'detain' ? `${who} detained — they will not be seated.` : `${who} allowed to sit the exam again.`;
  return result.seatingReset ? `${main} Seating generated earlier was cleared: generate it again in the Seating section.` : main;
}

const isDetained = (e: RosterEntry) => e.status === 'ASSIGNED' && !!e.detainedAt;
const detainText = (e: RosterEntry) =>
  `${e.detainReason ? DETAIN_REASON_LABELS[e.detainReason] : 'Not permitted to sit'}${e.detainNote ? ` — ${e.detainNote}` : ''}`;

function csvCell(value: string): string {
  return /[",\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}

/** Every roster row matching the current filter (all pages), as a CSV download. */
async function exportRosterCsv(session: ExamSessionDetail, view: RosterView, q: string) {
  const rows: RosterEntry[] = [];
  let cursor: string | undefined;
  do {
    const page = await apiFetch<RosterPage>(`/exam-sessions/${session.id}/roster`, {
      query: { view, q: q.trim() || undefined, cursor, limit: '200' },
    });
    rows.push(...page.items);
    cursor = page.next_cursor ?? undefined;
  } while (cursor);

  const header = ['Roll number', 'Student', 'Section', 'Subject', 'Quiz', 'Room', 'Seat', 'Status', 'Detain reason'];
  const lines = rows.map((e) =>
    [
      e.studentRollNumber,
      e.studentName,
      e.batchLabel ?? '',
      e.subjectCode ?? '',
      e.quizTitle,
      e.seat?.room ?? '',
      seatNameFromLabel(e.seat?.seatLabel) ?? '',
      e.status === 'CANCELLED' ? 'Removed' : isDetained(e) ? 'Detained' : e.status === 'WAITLISTED' ? 'Waitlisted' : 'Active',
      isDetained(e) ? detainText(e) : '',
    ]
      .map(csvCell)
      .join(','),
  );
  const blob = new Blob([[header.join(','), ...lines].join('\n') + '\n'], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${session.name.replace(/[^\w-]+/g, '-').replace(/^-|-$/g, '') || 'session'}-students.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
  return rows.length;
}

/**
 * Roster section (design 04): search + filter chips with counts, Export CSV, Add students (side panel), a table with
 * roll number, section, quiz, room + seat and status, a bulk action bar for selected rows (detain, allow back, remove),
 * and per-row actions in a menu. While the session is DRAFT, "Assign students" adds every eligible student in one go.
 */
export function RosterPanel({ session, readOnly = false }: RosterPanelProps) {
  const { toast } = useToast();
  const changeable = CHANGEABLE_STATUSES.includes(session.status);
  const canEdit = !readOnly && changeable;
  const canDetain = changeable;
  const canBulkAssign = !readOnly && session.status === 'DRAFT';
  const canSelect = canDetain || canEdit;

  const pager = useCursorPager();
  const [view, setView] = useState<RosterView>('all');
  const [search, setSearch] = useState('');
  const [q, setQ] = useState('');
  const [selected, setSelected] = useState<Map<string, RosterEntry>>(new Map());
  const [addOpen, setAddOpen] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [detainTargets, setDetainTargets] = useState<RosterEntry[] | null>(null);
  const [detainReason, setDetainReason] = useState<DetainReason | ''>('');
  const [detainNote, setDetainNote] = useState('');
  const [removeTargets, setRemoveTargets] = useState<RosterEntry[] | null>(null);
  const [removeReason, setRemoveReason] = useState('');
  const [removeError, setRemoveError] = useState<string | null>(null);
  const [removing, setRemoving] = useState(false);

  // Search waits for a pause in typing, then starts again from the first page — only when the search really changed,
  // so opening the list (or retyping the same text) never undoes a page the person just moved to.
  useEffect(() => {
    if (search === q) return;
    const t = setTimeout(() => {
      setQ(search);
      pager.reset();
    }, 300);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search]);

  const rosterQuery = useExamSessionRoster(session.id, { view, q, cursor: pager.cursor, limit: PAGE_SIZE });
  const assignMutation = useAssignStudents(session.id);
  const removeMutation = useRemoveRosterEntry(session.id);
  const detainMutation = useDetainStudents(session.id);
  const allowMutation = useAllowStudents(session.id);

  // The same panel instance can survive a client-side move to another session: drop leftovers from the previous one.
  useEffect(() => {
    assignMutation.reset();
    detainMutation.reset();
    allowMutation.reset();
    setSelected(new Map());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session.id]);

  const rows = rosterQuery.data?.items ?? [];
  const counts = rosterQuery.data?.counts;
  const selectableRows = rows.filter((e) => e.status !== 'CANCELLED');
  const allPageSelected = selectableRows.length > 0 && selectableRows.every((e) => selected.has(e.id));
  const selectedRows = [...selected.values()];
  const selectedToDetain = selectedRows.filter((e) => e.status === 'ASSIGNED' && !e.detainedAt);
  const selectedToAllow = selectedRows.filter(isDetained);
  const filtered = view !== 'all' || q.trim() !== '';

  function changeView(next: RosterView) {
    setView(next);
    pager.reset();
  }

  function toggleSelected(entry: RosterEntry) {
    setSelected((prev) => {
      const next = new Map(prev);
      if (next.has(entry.id)) next.delete(entry.id);
      else next.set(entry.id, entry);
      return next;
    });
  }

  function toggleSelectPage() {
    setSelected((prev) => {
      const next = new Map(prev);
      for (const e of selectableRows) {
        if (allPageSelected) next.delete(e.id);
        else next.set(e.id, e);
      }
      return next;
    });
  }

  async function onAssignStudents() {
    try {
      await assignMutation.mutateAsync();
    } catch {
      // shown below via assignMutation.error
    }
  }

  async function onExport() {
    setExporting(true);
    try {
      const n = await exportRosterCsv(session, view, q);
      toast({ title: `Exported ${n} student${n === 1 ? '' : 's'}`, variant: 'success' });
    } catch (err) {
      toast({ title: "Couldn't export the students", description: mapError(err).description, variant: 'danger' });
    } finally {
      setExporting(false);
    }
  }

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
      toast({ title: detainSummary('detain', result), variant: 'success' });
      setDetainTargets(null);
      setSelected(new Map());
    } catch {
      // shown in the dialog via detainMutation.error
    }
  }

  async function onAllow(targets: RosterEntry[]) {
    try {
      const result = await allowMutation.mutateAsync({ entries: targets.map((e) => ({ student_id: e.studentId, quiz_id: e.quizId })) });
      toast({ title: detainSummary('allow', result), variant: 'success' });
      setSelected(new Map());
    } catch (err) {
      toast({ title: "Couldn't allow them back", description: mapError(err).description, variant: 'danger' });
    }
  }

  function openRemove(targets: RosterEntry[]) {
    setRemoveTargets(targets);
    setRemoveReason('');
    setRemoveError(null);
  }

  async function onConfirmRemove() {
    if (!removeTargets || !removeReason.trim()) return;
    setRemoving(true);
    setRemoveError(null);
    const results = await Promise.allSettled(
      removeTargets.map((e) => removeMutation.mutateAsync({ studentId: e.studentId, quiz_id: e.quizId, reason: removeReason.trim() })),
    );
    setRemoving(false);
    const failed = results.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
    const done = results.length - failed.length;
    if (done > 0) toast({ title: `Removed ${done} student${done === 1 ? '' : 's'} from the session`, variant: 'success' });
    if (failed.length > 0) {
      setRemoveError(`${failed.length} couldn't be removed: ${mapError(failed[0].reason).description}`);
      setRemoveTargets(removeTargets.filter((_, i) => results[i].status === 'rejected'));
      return;
    }
    setRemoveTargets(null);
    setSelected(new Map());
  }

  function rowActions(e: RosterEntry) {
    const items = [];
    if (canDetain && e.status === 'ASSIGNED') {
      items.push(
        isDetained(e)
          ? { label: 'Allow to sit', icon: <RotateCcw size={15} aria-hidden="true" />, onSelect: () => onAllow([e]) }
          : { label: 'Detain', icon: <Ban size={15} aria-hidden="true" />, onSelect: () => openDetain([e]) },
      );
    }
    if (canEdit && e.status !== 'CANCELLED') {
      items.push({ label: 'Remove from session', icon: <Trash2 size={15} aria-hidden="true" />, danger: true, onSelect: () => openRemove([e]) });
    }
    return items;
  }

  const anyRowActions = rows.some((e) => rowActions(e).length > 0);
  const colCount = 6 + (canSelect ? 1 : 0) + (anyRowActions ? 1 : 0);

  return (
    <div className="flex flex-col gap-3">
      {canBulkAssign && (
        <div className="flex flex-wrap items-center gap-3 rounded-lg border border-primary-200 bg-primary-50 px-4 py-3">
          <Users size={18} className="text-primary-700" aria-hidden="true" />
          {(counts?.all ?? 0) === 0 ? (
            <p className="flex-1 text-sm text-text">
              <span className="font-semibold">Add the students.</span> Add every student enrolled in the attached quizzes’ sections in one go — you
              can add or remove individual students afterwards.
            </p>
          ) : (
            <p className="flex-1 text-sm text-text">
              <span className="font-semibold">Done picking?</span> Assign students adds every eligible student not added yet and moves the
              session on to rooms. Quizzes can’t be changed after that.
            </p>
          )}
          <Button size="sm" onClick={onAssignStudents} loading={assignMutation.isPending}>
            Assign students
          </Button>
        </div>
      )}

      {assignMutation.isError && (
        <Alert color="danger" title="Couldn't assign students">
          {mapError(assignMutation.error).description}
        </Alert>
      )}
      {assignMutation.data && (
        <Alert color={assignMutation.data.failure_count > 0 ? 'warning' : 'success'} title="Assignment complete" dismissible>
          {assignMutation.data.success_count} of {assignMutation.data.total_rows} student(s) assigned successfully.
          {assignMutation.data.failure_count > 0 && ` ${assignMutation.data.failure_count} failed.`}
        </Alert>
      )}

      <div className="overflow-hidden rounded-xl border border-border bg-surface shadow-card">
        <div className="flex flex-wrap items-center gap-2 border-b border-border px-4 py-3">
          <div className="relative">
            <SearchIcon size={15} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-text-muted" aria-hidden="true" />
            <input
              type="search"
              aria-label="Search name or roll number"
              placeholder="Search name or roll no…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="h-9 w-56 rounded-md border border-border bg-surface pl-8 pr-3 text-sm text-text placeholder:text-text-subtle focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary-500"
            />
          </div>
          <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Filter students">
            {VIEWS.filter((v) => v.value !== 'removed' || (counts?.removed ?? 0) > 0 || view === 'removed').map((v) => {
              const n = counts?.[v.value];
              const active = view === v.value;
              return (
                <button
                  key={v.value}
                  type="button"
                  aria-pressed={active}
                  aria-label={n !== undefined ? `${v.label} ${n}` : v.label}
                  onClick={() => changeView(v.value)}
                  className={`h-8 rounded-full px-3 text-xs font-semibold transition-colors ${
                    active ? 'bg-primary-700 text-white' : 'bg-neutral-100 text-text-muted hover:bg-neutral-200 hover:text-text'
                  }`}
                >
                  {v.label}
                  {n !== undefined && <span className="tabular-nums"> {n}</span>}
                </button>
              );
            })}
          </div>
          <span className="flex-1" />
          <Button
            variant="secondary"
            size="sm"
            onClick={onExport}
            loading={exporting}
            disabled={rows.length === 0}
            leadingIcon={<Download size={15} aria-hidden="true" />}
          >
            Export CSV
          </Button>
          {canEdit && (
            <Button size="sm" onClick={() => setAddOpen(true)} leadingIcon={<UserPlus size={15} aria-hidden="true" />}>
              Add students
            </Button>
          )}
        </div>

        {canSelect && selected.size > 0 && (
          <div
            className="flex flex-wrap items-center gap-2 border-b border-primary-100 bg-primary-50/70 px-4 py-2"
            role="region"
            aria-label="Selected students"
          >
            <span className="text-sm font-semibold text-text">
              {selected.size} student{selected.size === 1 ? '' : 's'} selected
            </span>
            <Button size="sm" variant="tertiary" onClick={() => setSelected(new Map())}>
              Clear
            </Button>
            <span className="flex-1" />
            {canDetain && selectedToDetain.length > 0 && (
              <Button size="sm" variant="secondary" onClick={() => openDetain(selectedToDetain)} leadingIcon={<Ban size={15} aria-hidden="true" />}>
                Detain selected
              </Button>
            )}
            {canDetain && selectedToAllow.length > 0 && (
              <Button
                size="sm"
                variant="secondary"
                onClick={() => onAllow(selectedToAllow)}
                loading={allowMutation.isPending}
                leadingIcon={<RotateCcw size={15} aria-hidden="true" />}
              >
                Allow {selectedToAllow.length} to sit
              </Button>
            )}
            {canEdit && (
              <Button size="sm" variant="destructive" onClick={() => openRemove(selectedRows)} leadingIcon={<Trash2 size={15} aria-hidden="true" />}>
                Remove from session
              </Button>
            )}
          </div>
        )}

        <div className="overflow-x-auto">
          <table className="w-full min-w-[760px] text-sm">
            <thead>
              <tr className="whitespace-nowrap border-b border-border bg-neutral-50 text-left text-xs font-semibold uppercase tracking-wide text-text-muted">
                {canSelect && (
                  <th scope="col" className="w-10 px-3 py-3">
                    <input
                      type="checkbox"
                      className="h-4 w-4 cursor-pointer accent-primary-600"
                      checked={allPageSelected}
                      onChange={toggleSelectPage}
                      disabled={selectableRows.length === 0}
                      aria-label="Select all on this page"
                    />
                  </th>
                )}
                <th scope="col" className="px-3 py-3">
                  Roll no
                </th>
                <th scope="col" className="px-3 py-3">
                  Student
                </th>
                <th scope="col" className="px-3 py-3">
                  Batch / section
                </th>
                <th scope="col" className="px-3 py-3">
                  Quiz
                </th>
                <th scope="col" className="px-3 py-3">
                  Room + seat
                </th>
                <th scope="col" className="px-3 py-3">
                  Status
                </th>
                {anyRowActions && (
                  <th scope="col" className="w-12 px-3 py-3">
                    <span className="sr-only">Actions</span>
                  </th>
                )}
              </tr>
            </thead>
            <tbody>
              {rosterQuery.isLoading ? (
                <tr>
                  <td colSpan={colCount} className="px-4 py-10 text-center text-text-muted">
                    Loading students…
                  </td>
                </tr>
              ) : rosterQuery.isError ? (
                <tr>
                  <td colSpan={colCount} className="px-4 py-8">
                    <Alert color="danger" title="Couldn't load the students">
                      {mapError(rosterQuery.error).description}{' '}
                      <button type="button" className="font-semibold underline" onClick={() => rosterQuery.refetch()}>
                        Try again
                      </button>
                    </Alert>
                  </td>
                </tr>
              ) : rows.length === 0 ? (
                <tr>
                  <td colSpan={colCount} className="px-4 py-12 text-center">
                    <p className="font-semibold text-text">{filtered ? 'No students match' : 'No students added yet'}</p>
                    <p className="mt-1 text-sm text-text-muted">
                      {filtered
                        ? 'Try a different search or filter.'
                        : canBulkAssign
                          ? 'Use Assign students to add everyone eligible, or Add students to pick sections.'
                          : canEdit
                            ? 'Use Add students to pick sections or specific students.'
                            : 'Students appear here once the faculty adds them.'}
                    </p>
                  </td>
                </tr>
              ) : (
                rows.map((e) => {
                  const detained = isDetained(e);
                  const removed = e.status === 'CANCELLED';
                  const actions = rowActions(e);
                  return (
                    <tr
                      key={e.id}
                      className={`border-b border-border last:border-b-0 ${selected.has(e.id) ? 'bg-primary-50/50' : detained || removed ? 'bg-neutral-50' : 'hover:bg-neutral-50'}`}
                    >
                      {canSelect && (
                        <td className="px-3 py-3">
                          {!removed && (
                            <input
                              type="checkbox"
                              className="h-4 w-4 cursor-pointer accent-primary-600"
                              checked={selected.has(e.id)}
                              onChange={() => toggleSelected(e)}
                              aria-label={`Select ${e.studentName}`}
                            />
                          )}
                        </td>
                      )}
                      <td className="whitespace-nowrap px-3 py-3 font-mono text-xs text-text-muted">{e.studentRollNumber}</td>
                      <td className={`whitespace-nowrap px-3 py-3 ${detained || removed ? 'text-text-muted line-through' : 'font-medium text-text'}`}>
                        {e.studentName}
                      </td>
                      <td className="whitespace-nowrap px-3 py-3 text-text-muted">{e.batchLabel ?? '—'}</td>
                      <td className="px-3 py-3">
                        <span
                          className="inline-flex max-w-[190px] items-center gap-1 truncate rounded bg-neutral-100 px-2 py-0.5 text-xs font-medium text-text"
                          title={e.quizTitle}
                        >
                          {e.subjectCode && <span className="font-mono text-text-muted">{e.subjectCode}</span>}
                          <span className="truncate">{e.quizTitle}</span>
                        </span>
                      </td>
                      <td className="whitespace-nowrap px-3 py-3 tabular-nums text-xs text-primary-800">
                        {e.seat ? (
                          <>
                            {e.seat.room} · {seatNameFromLabel(e.seat.seatLabel)}
                            {!e.seat.finalized && <span className="ml-1.5 font-sans text-2xs text-text-subtle">(draft)</span>}
                          </>
                        ) : (
                          <span className="text-text-subtle">—</span>
                        )}
                      </td>
                      <td className="px-3 py-3">
                        <StatusChip entry={e} />
                      </td>
                      {anyRowActions && (
                        <td className="px-3 py-3 text-right">
                          {actions.length > 0 && (
                            <Dropdown
                              trigger={<IconButton icon={<MoreHorizontal size={16} />} aria-label={`Actions for ${e.studentName}`} size="sm" />}
                              items={actions}
                            />
                          )}
                        </td>
                      )}
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {(rosterQuery.data?.next_cursor || pager.hasPrev) && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border px-4 py-2">
            <p className="text-xs text-text-muted" data-testid="roster-page-range">
              {(() => {
                const from = (pager.page - 1) * PAGE_SIZE + 1;
                const to = from + rows.length - 1;
                const total = q.trim() === '' ? counts?.[view] : undefined;
                return total !== undefined ? `Showing ${from}–${to} of ${total}` : `Page ${pager.page} · ${from}–${to}`;
              })()}
            </p>
            <Pagination
              hasNext={!!rosterQuery.data?.next_cursor}
              hasPrev={pager.hasPrev}
              onNext={() => pager.goNext(rosterQuery.data?.next_cursor)}
              onPrev={pager.goPrev}
            />
          </div>
        )}
      </div>

      {canEdit && <AddStudentsDrawer session={session} open={addOpen} onOpenChange={setAddOpen} />}

      <Modal
        open={!!detainTargets}
        onOpenChange={(next) => {
          if (!next) {
            setDetainTargets(null);
            detainMutation.reset();
          }
        }}
        title={
          detainTargets && detainTargets.length === 1 ? `Detain ${detainTargets[0].studentName}?` : `Detain ${detainTargets?.length ?? 0} students?`
        }
        description="Detained students stay on the student list but may not sit this exam. Their seat will be cleared; they stay busy for clash checks. The student is notified with the reason."
        preventDismiss
        footer={
          <>
            <Button variant="secondary" onClick={() => setDetainTargets(null)} disabled={detainMutation.isPending}>
              Back
            </Button>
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
            <Alert color="danger" title="Couldn't detain">
              {mapError(detainMutation.error).description}
            </Alert>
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
        open={!!removeTargets}
        onOpenChange={(next) => {
          if (!next) setRemoveTargets(null);
        }}
        title={
          removeTargets && removeTargets.length === 1
            ? `Remove ${removeTargets[0].studentName} from this session?`
            : `Remove ${removeTargets?.length ?? 0} students from this session?`
        }
        description="They will no longer sit this quiz in this session. The record is kept (marked removed), and you can add them again later. A reason is required."
        preventDismiss
        footer={
          <>
            <Button variant="secondary" onClick={() => setRemoveTargets(null)} disabled={removing}>
              Back
            </Button>
            <Button variant="destructive" onClick={onConfirmRemove} loading={removing} disabled={!removeReason.trim()}>
              Remove
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-3">
          {removeError && (
            <Alert color="danger" title="Couldn't remove everyone">
              {removeError}
            </Alert>
          )}
          <Textarea
            label="Reason"
            required
            value={removeReason}
            onChange={(e) => setRemoveReason(e.target.value)}
            placeholder="e.g. Withdrew from the course."
          />
        </div>
      </Modal>
    </div>
  );
}

function StatusChip({ entry }: { entry: RosterEntry }) {
  if (entry.status === 'CANCELLED') {
    return <span className="rounded bg-neutral-100 px-2 py-0.5 text-xs font-semibold text-text-muted">Removed</span>;
  }
  if (entry.status === 'WAITLISTED') {
    return <span className="rounded bg-warning-bg px-2 py-0.5 text-xs font-semibold text-warning-text">Waitlisted</span>;
  }
  if (isDetained(entry)) {
    return (
      <span className="flex flex-col items-start gap-1">
        <Tooltip content={detainText(entry)}>
          <span className="inline-flex items-center gap-1 rounded bg-neutral-700 px-2 py-0.5 text-xs font-semibold text-white" tabIndex={0}>
            Detained
            <Info size={12} aria-hidden="true" />
          </span>
        </Tooltip>
        <span className="text-xs text-text-muted">{detainText(entry)}</span>
      </span>
    );
  }
  return <span className="rounded bg-success-bg px-2 py-0.5 text-xs font-semibold text-success-text">Active</span>;
}
