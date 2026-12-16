'use client';

import { useState } from 'react';
import { Button, Select, Alert } from '@/components/ui';
import { useQuizzes } from '@/lib/queries/useQuizzes';
import { attachableQuizzes } from '@/lib/attachable-quizzes';
import { mapError } from '@/lib/error-mapping';
import type { ConflictDetail, ExamSessionDetail } from '@/lib/queries/types';
import { ApiError } from '@/lib/api-client';
import { ConflictResultDisplay } from './ConflictResultDisplay';
import { useUpdateSessionQuizzes } from '@/lib/mutations/useExamSessionMutations';

export interface QuizAttachPanelProps {
  session: ExamSessionDetail;
  /** Faculty-lifecycle-ownership change: ADMIN is now read-only for scheduling data — pass `true` to hide Attach/Detach controls entirely. */
  readOnly?: boolean;
}

/**
 * Attached-quiz list with per-row Detach, plus an Attach picker sourced
 * from `GET /quizzes?status=APPROVED` (BR-011/BR-017 — only APPROVED
 * quizzes are attachable). Only permitted while the session is DRAFT
 * (exam-sessions.service.ts's `attachAndDetachQuizzes` guard) — the panel
 * still shows the current list read-only past that point.
 */
export function QuizAttachPanel({ session, readOnly = false }: QuizAttachPanelProps) {
  const editable = session.status === 'DRAFT' && !readOnly;
  const approvedQuizzesQuery = useQuizzes({ status: 'APPROVED', all: true, enabled: editable }); // only to attach, i.e. in DRAFT
  const updateQuizzesMutation = useUpdateSessionQuizzes(session.id);
  const [selectedQuizId, setSelectedQuizId] = useState('');

  const attachError = updateQuizzesMutation.error;
  const attachConflicts =
    attachError instanceof ApiError && attachError.status === 409 ? ((attachError.details as ConflictDetail[] | undefined) ?? []) : [];

  const attachedIds = new Set(session.quizzes.map((q) => q.id));
  // Only quizzes that can still be scheduled: approved, not in another session (scheduled or done), date not passed.
  const attachableOptions = attachableQuizzes(approvedQuizzesQuery.data?.items ?? [], attachedIds).map((q) => ({
    value: q.id,
    label: [
      q.title,
      q.subject?.code,
      q.preferredDate
        ? new Date(`${q.preferredDate.slice(0, 10)}T00:00:00Z`).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' })
        : null,
    ]
      .filter(Boolean)
      .join(' · '),
  }));
  const noneLeft = !approvedQuizzesQuery.isLoading && attachableOptions.length === 0;

  async function onAttach() {
    if (!selectedQuizId) return;
    try {
      await updateQuizzesMutation.mutateAsync({ add: [selectedQuizId], remove: [] });
      setSelectedQuizId('');
    } catch {
      // surfaced below via updateQuizzesMutation.error
    }
  }

  async function onDetach(quizId: string) {
    try {
      await updateQuizzesMutation.mutateAsync({ add: [], remove: [quizId] });
    } catch {
      // surfaced below via updateQuizzesMutation.error
    }
  }

  return (
    <div className="flex flex-col gap-3">
      {updateQuizzesMutation.isError && (
        <Alert color="danger" title="Couldn't update quizzes">
          {mapError(updateQuizzesMutation.error).description}
        </Alert>
      )}
      {/* A refused attach says why: each blocking conflict (quiz too long, students in two quizzes, attached elsewhere…). */}
      {attachConflicts.length > 0 && <ConflictResultDisplay hard={attachConflicts} warnings={[]} />}

      {session.quizzes.length === 0 ? (
        <p className="text-sm text-text-muted">No quizzes attached yet.</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {session.quizzes.map((quiz) => (
            <li key={quiz.id} className="flex items-center justify-between rounded-lg border border-border bg-surface px-4 py-3 text-sm shadow-card">
              <span className="text-text">{quiz.title}</span>
              {editable && (
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => onDetach(quiz.id)}
                  loading={updateQuizzesMutation.isPending}
                >
                  Detach
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}

      {editable && (
        <div className="flex items-end gap-2">
          <div className="flex-1">
            <Select
              label="Attach a quiz"
              value={selectedQuizId}
              onChange={(e) => setSelectedQuizId(e.target.value)}
              options={attachableOptions}
              placeholder={
                approvedQuizzesQuery.isLoading ? 'Loading approved quizzes…' : noneLeft ? 'No approved quizzes waiting to be scheduled' : 'Select an approved quiz'
              }
            />
          </div>
          <Button onClick={onAttach} disabled={!selectedQuizId || noneLeft} loading={updateQuizzesMutation.isPending}>
            Attach
          </Button>
        </div>
      )}
      {editable && (
        <p className="-mt-1 text-xs text-text-muted">Only approved quizzes not already in another session, with a date that has not passed.</p>
      )}
    </div>
  );
}
