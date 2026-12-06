'use client';

import { useEffect, useMemo, useState } from 'react';
import { Search as SearchIcon } from 'lucide-react';
import { Alert, Button, Drawer, LoadingState, Select, useToast } from '@/components/ui';
import { useRosterCandidates } from '@/lib/queries/useExamSessionRoster';
import { useAddRosterEntries } from '@/lib/mutations/useStudentAssignmentMutations';
import { mapError } from '@/lib/error-mapping';
import type { AddRosterEntriesResult, ExamSessionDetail, RosterCandidates } from '@/lib/queries/types';

type Candidate = RosterCandidates['students'][number];

const SKIP_WORDS: Record<AddRosterEntriesResult['skipped'][number]['reason'], string> = {
  CLASH: 'already scheduled at this time',
  OTHER_QUIZ: 'already sit another quiz of this session',
  NOT_ELIGIBLE: 'not enrolled for this quiz',
  NOT_FOUND: 'not found',
};

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** "Added 64 students · 2 skipped (already scheduled at this time)" plus the reasons, for the result toast. */
export function addResultMessage(result: AddRosterEntriesResult): { title: string; description?: string } {
  const parts = [`Added ${plural(result.added, 'student')}`];
  const byReason = new Map<string, number>();
  for (const s of result.skipped) byReason.set(SKIP_WORDS[s.reason], (byReason.get(SKIP_WORDS[s.reason]) ?? 0) + 1);
  if (result.skipped.length > 0) {
    const reasons = [...byReason.keys()];
    parts.push(`${result.skipped.length} skipped${reasons.length === 1 ? ` (${reasons[0]})` : ''}`);
  }
  if (result.already_on_roster > 0) parts.push(`${result.already_on_roster} already on the roster`);
  const description =
    byReason.size > 1
      ? [...byReason.entries()].map(([why, n]) => `${n} ${why}`).join(' · ')
      : result.skipped.length > 0 && result.skipped.length <= 3
        ? result.skipped.map((s) => s.roll_number ?? s.name ?? s.student_id).join(', ')
        : undefined;
  return { title: parts.join(' · '), description };
}

function blockedReason(c: Candidate): string | null {
  if (c.onRoster) return 'On roster';
  if (c.otherQuizTitle) return `Sits ${c.otherQuizTitle}`;
  return null;
}

export interface AddStudentsDrawerProps {
  session: ExamSessionDetail;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

/**
 * "Add students" side panel: pick an attached quiz, then whole sections (with student counts) and/or specific students
 * by name or roll number. Students already on the roster, or sitting another quiz of this session, are shown but can't
 * be picked. Students who clash with another exam are skipped by the server and reported in the result toast.
 */
export function AddStudentsDrawer({ session, open, onOpenChange }: AddStudentsDrawerProps) {
  const { toast } = useToast();
  const quizzes = session.quizzes;
  const [quizId, setQuizId] = useState('');
  const [sectionIds, setSectionIds] = useState<Set<string>>(new Set());
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [search, setSearch] = useState('');
  const candidatesQuery = useRosterCandidates(session.id, open ? quizId || undefined : undefined);
  const addMutation = useAddRosterEntries(session.id);

  useEffect(() => {
    if (!open) return;
    setQuizId(quizzes.length === 1 ? quizzes[0].id : '');
    setSectionIds(new Set());
    setSelected(new Set());
    setSearch('');
    addMutation.reset();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const students = useMemo(() => candidatesQuery.data?.students ?? [], [candidatesQuery.data]);
  const batches = candidatesQuery.data?.batches ?? [];
  const term = search.trim().toLowerCase();
  const searchHits = term
    ? students.filter((s) => s.name.toLowerCase().includes(term) || s.rollNumber.toLowerCase().includes(term)).slice(0, 20)
    : [];
  // The preview: every student of the chosen sections, plus anyone picked one by one from search.
  const preview = students.filter((s) => sectionIds.has(s.batchId) || selected.has(s.id));
  const addablePreview = preview.filter((s) => !blockedReason(s));
  const allPreviewSelected = addablePreview.length > 0 && addablePreview.every((s) => selected.has(s.id));

  function pickQuiz(id: string) {
    setQuizId(id);
    setSectionIds(new Set());
    setSelected(new Set());
    setSearch('');
  }

  function toggleSection(batchId: string) {
    const inSection = students.filter((s) => s.batchId === batchId && !blockedReason(s)).map((s) => s.id);
    const turningOn = !sectionIds.has(batchId);
    setSectionIds((prev) => {
      const next = new Set(prev);
      if (turningOn) next.add(batchId);
      else next.delete(batchId);
      return next;
    });
    setSelected((prev) => {
      const next = new Set(prev);
      for (const id of inSection) {
        if (turningOn) next.add(id);
        else next.delete(id);
      }
      return next;
    });
  }

  function toggleStudent(id: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function togglePreview() {
    setSelected((prev) => {
      const next = new Set(prev);
      for (const s of addablePreview) {
        if (allPreviewSelected) next.delete(s.id);
        else next.add(s.id);
      }
      return next;
    });
  }

  async function onAdd() {
    if (!quizId || selected.size === 0) return;
    try {
      const result = await addMutation.mutateAsync({ quiz_id: quizId, student_ids: [...selected] });
      const message = addResultMessage(result);
      toast({ ...message, variant: result.added > 0 ? 'success' : 'info' });
      onOpenChange(false);
    } catch {
      // shown in the panel via addMutation.error
    }
  }

  return (
    <Drawer
      open={open}
      onOpenChange={onOpenChange}
      title="Add students"
      description="Pick whole sections or find specific students. Only students enrolled for the quiz can be added."
      width={560}
      footer={
        <>
          <Button variant="secondary" onClick={() => onOpenChange(false)} disabled={addMutation.isPending}>
            Cancel
          </Button>
          <Button onClick={onAdd} disabled={!quizId || selected.size === 0} loading={addMutation.isPending}>
            {selected.size > 0 ? `Add ${plural(selected.size, 'student')}` : 'Add students'}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-5">
        {addMutation.isError && (
          <Alert color="danger" title="Couldn't add students">
            {mapError(addMutation.error).description}
          </Alert>
        )}

        {quizzes.length > 1 ? (
          <Select
            label="Quiz"
            required
            value={quizId}
            onChange={(e) => pickQuiz(e.target.value)}
            options={quizzes.map((q) => ({ value: q.id, label: q.title }))}
            placeholder="Select a quiz"
          />
        ) : (
          <p className="text-sm text-text-muted">
            Quiz: <span className="font-medium text-text">{quizzes[0]?.title ?? '—'}</span>
          </p>
        )}

        {!quizId ? (
          <p className="text-sm text-text-muted">Pick the quiz first — its sections appear here.</p>
        ) : candidatesQuery.isLoading ? (
          <LoadingState label="Loading eligible students…" />
        ) : candidatesQuery.isError ? (
          <Alert color="danger" title="Couldn't load students">
            {mapError(candidatesQuery.error).description}
          </Alert>
        ) : students.length === 0 ? (
          <p className="text-sm text-text-muted">No students are enrolled for this quiz yet.</p>
        ) : (
          <>
            <fieldset className="flex flex-col gap-2">
              <legend className="mb-2 text-sm font-semibold text-text">Sections</legend>
              <div className="grid gap-2 sm:grid-cols-2">
                {batches.map((b) => {
                  const addable = b.total - b.onRoster;
                  return (
                    <label
                      key={b.id}
                      className="flex cursor-pointer items-center gap-3 rounded-md border border-border px-3 py-2.5 text-sm hover:bg-neutral-50 has-[:checked]:border-primary-400 has-[:checked]:bg-primary-50"
                    >
                      <input
                        type="checkbox"
                        className="h-4 w-4 accent-primary-600"
                        checked={sectionIds.has(b.id)}
                        onChange={() => toggleSection(b.id)}
                        aria-label={`Section ${b.label}`}
                      />
                      <span className="flex-1 font-medium text-text">{b.label}</span>
                      <span className="font-mono text-xs text-text-muted">
                        {b.total}
                        {b.onRoster > 0 && <span className="text-text-subtle"> · {addable} new</span>}
                      </span>
                    </label>
                  );
                })}
              </div>
            </fieldset>

            <div className="flex flex-col gap-2">
              <label htmlFor="roster-add-search" className="text-sm font-semibold text-text">
                Involve specific students <span className="font-normal text-text-muted">(optional)</span>
              </label>
              <div className="relative">
                <SearchIcon size={15} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-text-muted" aria-hidden="true" />
                <input
                  id="roster-add-search"
                  type="search"
                  placeholder="Name or roll number…"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  className="h-9 w-full rounded-md border border-border bg-surface pl-8 pr-3 text-sm text-text placeholder:text-text-subtle focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary-500"
                />
              </div>
              {term && (
                <ul className="max-h-48 overflow-y-auto rounded-md border border-border" aria-label="Matching students">
                  {searchHits.length === 0 ? (
                    <li className="px-3 py-2 text-sm text-text-muted">No eligible student matches “{search.trim()}”.</li>
                  ) : (
                    searchHits.map((s) => <CandidateRow key={s.id} student={s} checked={selected.has(s.id)} onToggle={() => toggleStudent(s.id)} />)
                  )}
                </ul>
              )}
            </div>

            {preview.length > 0 && (
              <div className="flex flex-col gap-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-semibold text-text">
                    Preview <span className="font-normal text-text-muted">· {selected.size} selected</span>
                  </span>
                  <label className="flex cursor-pointer items-center gap-2 text-sm text-text">
                    <input
                      type="checkbox"
                      className="h-4 w-4 accent-primary-600"
                      checked={allPreviewSelected}
                      onChange={togglePreview}
                      disabled={addablePreview.length === 0}
                    />
                    Select all ({addablePreview.length})
                  </label>
                </div>
                <ul className="max-h-80 overflow-y-auto rounded-md border border-border" aria-label="Students to add">
                  {preview.map((s) => (
                    <CandidateRow key={s.id} student={s} checked={selected.has(s.id)} onToggle={() => toggleStudent(s.id)} />
                  ))}
                </ul>
              </div>
            )}
          </>
        )}
      </div>
    </Drawer>
  );
}

function CandidateRow({ student, checked, onToggle }: { student: Candidate; checked: boolean; onToggle: () => void }) {
  const blocked = blockedReason(student);
  return (
    <li className="border-b border-border last:border-b-0">
      <label
        className={`flex items-center gap-3 px-3 py-2 text-sm ${blocked ? 'cursor-not-allowed opacity-60' : 'cursor-pointer hover:bg-neutral-50'}`}
      >
        <input
          type="checkbox"
          className="h-4 w-4 accent-primary-600"
          checked={!blocked && checked}
          disabled={!!blocked}
          onChange={onToggle}
          aria-label={`${student.rollNumber} ${student.name}`}
        />
        <span className="w-28 shrink-0 font-mono text-xs text-text-muted">{student.rollNumber}</span>
        <span className="flex-1 truncate text-text">{student.name}</span>
        <span className="text-xs text-text-subtle">{blocked ?? student.batchLabel}</span>
      </label>
    </li>
  );
}
