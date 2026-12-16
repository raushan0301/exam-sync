'use client';

import { useState } from 'react';
import Link from 'next/link';
import { AlertTriangle, CheckCircle2, ExternalLink, XCircle } from 'lucide-react';
import { Alert, Button, Modal, Skeleton, SkeletonText, Textarea, ErrorState } from '@/components/ui';
import { cn } from '@/components/ui/utils';
import { Avatar, Box, CodeChip, Facts, Label, Panel, StatusChip, hhmm, longDate } from '@/components/admin/AdminBits';
import { QuizRoomConflictPanel } from '@/components/quiz/QuizRoomConflictPanel';
import { EXAM_TYPES } from '@/components/quiz/QuizForm';
import { useQuiz, useQuizApprovalHistory } from '@/lib/queries/useQuizzes';
import { useQuizRoomConflicts } from '@/lib/queries/useQuizRoomSuggestions';
import { useApproveQuiz, useRejectQuiz } from '@/lib/mutations/useQuizMutations';
import { ApiError } from '@/lib/api-client';
import { mapError, specificForbiddenMessage } from '@/lib/error-mapping';
import { roomLabel } from '@/lib/room-labels';
import { HolidayNote } from '@/components/calendar/HolidayNote';
import type { Quiz, QuizApprovalHistoryEntry, RoomAvailabilityPreview } from '@/lib/queries/types';

const HISTORY: Record<string, { label: string; dot: string; text: string }> = {
  SUBMITTED: { label: 'Submitted for approval', dot: 'bg-neutral-400', text: 'text-text-muted' },
  RESUBMITTED: { label: 'Resubmitted', dot: 'bg-primary-900', text: 'font-semibold text-text' },
  APPROVED: { label: 'Approved', dot: 'bg-success-text', text: 'font-semibold text-success-text' },
  REJECTED: { label: 'Rejected', dot: 'bg-danger-text', text: 'font-semibold text-danger-text' },
  SUSPENDED: { label: 'Suspended', dot: 'bg-warning-text', text: 'font-semibold text-warning-text' },
};

function stamp(iso: string): string {
  const d = new Date(iso);
  return `${d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })} · ${d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}`;
}

type Check = { tone: 'success' | 'warning' | 'danger'; text: string };

/** The pass/warn lines above the room details: seats vs students, student clashes, rooms no longer free, a pending share. */
function checksFor(quiz: Quiz, rooms: RoomAvailabilityPreview | undefined, waitingShare: string | null): Check[] {
  if (!rooms) return [];
  const checks: Check[] = [];
  const free = rooms.requestedRooms.filter((r) => r.available);
  const seats = free.reduce((n, r) => n + (r.freeSeats ?? r.capacity), 0);
  const names = free.map((r) => r.roomNumber);
  const students = quiz.studentCount ?? 0;
  if (rooms.requestedRooms.length === 0) checks.push({ tone: 'warning', text: 'No rooms requested yet — rooms are picked when the session is set up' });
  else if (seats >= students)
    checks.push({ tone: 'success', text: `Room capacity OK — ${seats} seats across ${names.join(' and ') || 'the requested rooms'}` });
  else checks.push({ tone: 'danger', text: `Not enough seats — ${seats} free for ${students} students` });
  const slot = quiz.preferredDate ? `${longDate(quiz.preferredDate).slice(0, 6)}, ${hhmm(quiz.preferredTime)}` : 'the preferred slot';
  if (rooms.studentConflicts.length === 0) checks.push({ tone: 'success', text: `No student clash at preferred slot (${slot})` });
  else
    checks.push({
      tone: 'danger',
      text: `${rooms.studentConflicts.length} student${rooms.studentConflicts.length === 1 ? ' has' : 's have'} another exam at ${slot}`,
    });
  for (const r of rooms.requestedRooms.filter((x) => !x.available))
    checks.push({ tone: 'warning', text: `${r.roomNumber} is no longer free${r.reason ? ` — ${r.reason}` : ''}` });
  if (waitingShare) checks.push({ tone: 'warning', text: waitingShare });
  return checks;
}

const CHECK_STYLE = {
  success: { box: 'bg-success-bg text-success-text', Icon: CheckCircle2 },
  warning: { box: 'bg-warning-bg text-warning-text', Icon: AlertTriangle },
  danger: { box: 'bg-danger-bg text-danger-text', Icon: XCircle },
};

function History({ entries }: { entries: QuizApprovalHistoryEntry[] }) {
  const newestFirst = [...entries].reverse();
  return (
    <ol className="flex flex-col gap-3" data-testid="approval-history">
      {newestFirst.map((h) => {
        const meta = HISTORY[h.action] ?? HISTORY.SUBMITTED;
        return (
          <li key={h.id} className="flex items-start justify-between gap-3 text-sm">
            <span className="flex min-w-0 items-start gap-2">
              <span className={cn('mt-1.5 h-2 w-2 shrink-0 rounded-full', meta.dot)} aria-hidden="true" />
              <span className="min-w-0">
                <span className={meta.text}>{meta.label}</span>
                {h.action === 'REJECTED' && h.reason ? <span className="text-danger-text"> — “{h.reason}”</span> : null}
                {h.actorName && h.action !== 'REJECTED' && h.action !== 'SUBMITTED' ? <span className="text-text-muted"> by {h.actorName}</span> : null}
              </span>
            </span>
            <span className="shrink-0 tabular-nums text-xs text-text-muted">{stamp(h.createdAt)}</span>
          </li>
        );
      })}
    </ol>
  );
}

/**
 * Screen 32's right side — one submitted quiz: who asked, the slot and rooms, instructions, the automatic checks, the
 * room availability (with swap), the approval history, and Approve / Reject. `row` is the list row (it carries the
 * faculty name and batches the detail endpoint does not).
 */
export function QuizReviewPanel({ quizId, row, onClose, onDone }: { quizId: string; row?: Quiz; onClose: () => void; onDone: () => void }) {
  const quizQuery = useQuiz(quizId);
  const historyQuery = useQuizApprovalHistory(quizId);
  const quiz = quizQuery.data;
  const reviewing = quiz?.status === 'SUBMITTED';
  const rooms = useQuizRoomConflicts(quizId, !!quiz && (quiz.status === 'SUBMITTED' || quiz.status === 'APPROVED'));
  const approve = useApproveQuiz(quizId);
  const reject = useRejectQuiz(quizId);
  const [roomNote, setRoomNote] = useState('');
  const [rejectOpen, setRejectOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [alert, setAlert] = useState<{ title: string; message: string; color: 'warning' | 'danger' } | null>(null);

  const waiting = (quiz?.roomShares ?? []).find((s) => s.direction === 'OUTGOING' && s.status === 'PENDING');
  const waitingText = waiting ? `Waiting for ${waiting.ownerName} to agree to share ${roomLabel(waiting.room)}` : null;

  async function onApprove() {
    if (!quiz) return;
    setAlert(null);
    try {
      await approve.mutateAsync({ version: quiz.version, roomNote });
      onDone();
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        const stale = /version|modified since/i.test(err.message);
        setAlert(
          stale
            ? { title: 'Changed by someone else', message: 'This quiz changed since you opened it. It has been refreshed — review it and try again.', color: 'warning' }
            : { title: 'Cannot approve quiz', message: err.message, color: 'danger' },
        );
        quizQuery.refetch();
      } else {
        setAlert({ title: 'Cannot approve quiz', message: specificForbiddenMessage(err) ?? mapError(err).description, color: 'danger' });
      }
    }
  }

  async function onReject() {
    try {
      await reject.mutateAsync({ reason: reason.trim(), roomNote });
      setRejectOpen(false);
      setReason('');
      onDone();
    } catch {
      // shown in the dialog; the reason is kept
    }
  }

  const header = quiz ? (
    <div className="flex items-start justify-between gap-3">
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2">
          {row?.subject?.code && <CodeChip code={row.subject.code} />}
          {row?.subject?.name && <span className="text-sm text-text-muted">{row.subject.name}</span>}
          <StatusChip status={quiz.status} />
        </div>
        <h2 className="mt-2 text-xl font-semibold text-text">{quiz.title}</h2>
      </div>
      {row?.facultyName && (
        <span className="hidden shrink-0 items-center gap-2 rounded-md border border-border bg-neutral-50 px-2.5 py-2 sm:flex">
          <Avatar name={row.facultyName} size="sm" />
          <span className="text-xs">
            <span className="block font-semibold text-text">{row.facultyName}</span>
            {row.subject?.departmentCode && <span className="block text-text-muted">{row.subject.departmentCode} Department</span>}
          </span>
        </span>
      )}
    </div>
  ) : (
    <Skeleton className="h-12 w-64" />
  );

  const history = historyQuery.data ?? [];
  const typeLabel = EXAM_TYPES.find((t) => t.value === quiz?.quizType)?.label ?? quiz?.quizType ?? '—';
  const requested = rooms.data?.requestedRooms ?? [];
  const backup = rooms.data?.backupRoom;

  return (
    <Panel
      label="Quiz review"
      onClose={onClose}
      header={header}
      footer={
        reviewing ? (
          <>
            <p className="text-xs text-text-muted">Approving notifies the faculty and unlocks session creation.</p>
            <div className="flex gap-2">
              <Button variant="secondary" onClick={() => setRejectOpen(true)} disabled={approve.isPending}>
                Reject…
              </Button>
              <Button onClick={onApprove} loading={approve.isPending} disabled={!!waiting} title={waitingText ?? undefined}>
                Approve
              </Button>
            </div>
          </>
        ) : undefined
      }
    >
      {quizQuery.isLoading ? (
        <SkeletonText lines={8} />
      ) : quizQuery.isError || !quiz ? (
        <ErrorState title="Couldn't load this quiz" description={mapError(quizQuery.error).description} onRetry={() => quizQuery.refetch()} />
      ) : (
        <div className="flex flex-col gap-4" data-testid="quiz-review">
          {alert && (
            <Alert color={alert.color} title={alert.title} dismissible>
              {alert.message}
            </Alert>
          )}
          {!reviewing && (
            <Alert color="info" title="Already reviewed">
              This quiz is {quiz.status.toLowerCase()} now.{' '}
              <Link href={`/admin/quizzes/${quiz.id}`} className="underline">
                Open the quiz
              </Link>
            </Alert>
          )}

          <Box className="p-4">
            <Facts
              cols={3}
              items={[
                { label: 'Type', value: typeLabel },
                { label: 'Duration', value: quiz.durationMinutes ? `${quiz.durationMinutes} min` : '—' },
                {
                  label: 'Students & batches',
                  value: (
                    <span className="tabular-nums">
                      {quiz.studentCount ?? '—'}
                      {row?.batchLabels?.length ? ` · ${row.batchLabels.join(', ')}` : ''}
                    </span>
                  ),
                },
                {
                  label: 'Preferred slot',
                  value: <span className="tabular-nums">{quiz.preferredDate ? `${longDate(quiz.preferredDate)} · ${hhmm(quiz.preferredTime)}` : '—'}</span>,
                },
                {
                  label: 'Preferred room(s)',
                  value: requested.length ? <span className="tabular-nums">{requested.map((r) => `${r.roomNumber} (${r.capacity})`).join(', ')}</span> : '—',
                },
                { label: 'Backup room', value: backup ? <span className="tabular-nums">{`${backup.roomNumber} (${backup.capacity})`}</span> : '—' },
              ]}
            />
          </Box>

          <Box className="p-4">
            <h3 className="text-sm font-semibold text-text">Instructions</h3>
            <p className="mt-2 whitespace-pre-wrap text-sm text-text">{quiz.instructions || 'No instructions given.'}</p>
          </Box>

          <Box className="p-4" testId="quiz-checks">
            <h3 className="text-sm font-semibold text-text">Checks</h3>
            {/* A holiday added after the faculty submitted. */}
            <div className="mt-3 empty:hidden">
              <HolidayNote date={quiz.preferredDate}>Reject it so the faculty can choose another date.</HolidayNote>
            </div>
            {rooms.isLoading ? (
              <Skeleton className="mt-3 h-16 w-full" />
            ) : (
              <ul className="mt-3 flex flex-col gap-2">
                {checksFor(quiz, rooms.data, waitingText).map((c) => {
                  const { box, Icon } = CHECK_STYLE[c.tone];
                  return (
                    <li key={c.text} className={cn('flex items-start gap-2 rounded-md px-3 py-2 text-sm', box)}>
                      <Icon size={15} className="mt-0.5 shrink-0" aria-hidden="true" />
                      {c.text}
                    </li>
                  );
                })}
              </ul>
            )}
          </Box>

          {(quiz.status === 'SUBMITTED' || quiz.status === 'APPROVED') && requested.length > 0 && (
            <Box className="p-4">
              <h3 className="mb-3 text-sm font-semibold text-text">Room availability</h3>
              <QuizRoomConflictPanel quiz={quiz} canSwap={reviewing} note={roomNote} onNoteChange={setRoomNote} />
            </Box>
          )}

          <Box className="p-4">
            <div className="mb-3 flex items-center justify-between">
              <h3 className="text-sm font-semibold text-text">Approval history</h3>
              <Link href={`/admin/quizzes/${quiz.id}`} className="inline-flex items-center gap-1 text-xs font-semibold text-primary-800 hover:underline">
                Full quiz <ExternalLink size={12} aria-hidden="true" />
              </Link>
            </div>
            {historyQuery.isLoading ? <Skeleton className="h-12 w-full" /> : history.length ? <History entries={history} /> : <Label>No history yet</Label>}
          </Box>
        </div>
      )}

      <Modal
        open={rejectOpen}
        onOpenChange={setRejectOpen}
        title="Reject quiz"
        description={quiz ? `“${quiz.title}” goes back to the faculty. They see your reason and can fix and resubmit it.` : undefined}
        footer={
          <>
            <Button variant="secondary" onClick={() => setRejectOpen(false)} disabled={reject.isPending}>
              Cancel
            </Button>
            <Button variant="destructive" onClick={onReject} loading={reject.isPending} disabled={!reason.trim()}>
              Reject quiz
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-3">
          {reject.isError && (
            <Alert color="danger" title="Couldn't reject">
              {mapError(reject.error).description}
            </Alert>
          )}
          <Textarea
            label="Reason"
            required
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="What needs to change before this quiz can be approved?"
            rows={4}
          />
        </div>
      </Modal>
    </Panel>
  );
}
