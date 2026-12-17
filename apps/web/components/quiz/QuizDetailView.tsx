'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { AlertCircle, AlertTriangle, ExternalLink, Plus } from 'lucide-react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { Card, StatusBadge, Button, Alert, ConfirmationDialog, Modal, Textarea, Skeleton, SkeletonText, ErrorState, cn } from '@/components/ui';
import type { ExamSessionStatus } from '@/lib/queries/types';
import { useQuiz, useQuizApprovalHistory } from '@/lib/queries/useQuizzes';
import { useSubjects } from '@/lib/queries/useSubjects';
import {
  useUpdateQuiz,
  useSubmitQuiz,
  useApproveQuiz,
  useRejectQuiz,
  useMoveQuizHistory,
} from '@/lib/mutations/useQuizMutations';
import { ApiError, apiFetch } from '@/lib/api-client';
import { useQueryClient } from '@tanstack/react-query';
import { formatTime } from '@/lib/format-time';
import { mapError, specificForbiddenMessage } from '@/lib/error-mapping';
import { QuizForm, EXAM_TYPES, editQuizFormSchema, defaultQuizFormValues, toQuizApiPayload, type EditQuizFormValues } from './QuizForm';
import { QuizRoomRequestPanel } from './QuizRoomRequestPanel';
import { QuizRoomConflictPanel } from './QuizRoomConflictPanel';
import { QuizAllocatedRoomsPanel } from './QuizAllocatedRoomsPanel';
import { WaitingForReview } from './WaitingForReview';
import { QuizRoomSharesPanel } from './QuizRoomSharesPanel';
import { roomLabel } from '@/lib/room-labels';

const LIFECYCLE: ExamSessionStatus[] = [
  'DRAFT',
  'ASSIGNING_STUDENTS',
  'ROOM_ALLOCATION',
  'SEATING_GENERATION',
  'READY_FOR_FINALIZATION',
  'FINALIZED',
  'NOTIFIED',
  'IN_PROGRESS',
  'COMPLETED',
];

const HISTORY_LABEL: Record<string, { label: string; dot: string; text: string }> = {
  SUBMITTED: { label: 'Submitted', dot: 'bg-info-text', text: 'text-info-text' },
  RESUBMITTED: { label: 'Resubmitted', dot: 'bg-info-text', text: 'text-info-text' },
  APPROVED: { label: 'Approved', dot: 'bg-success-text', text: 'text-success-text' },
  REJECTED: { label: 'Rejected', dot: 'bg-danger-text', text: 'text-danger-text' },
  SUSPENDED: { label: 'Suspended', dot: 'bg-warning-text', text: 'text-warning-text' },
};

function day(iso: string, withYear = true): string {
  return new Date(iso).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', ...(withYear ? { year: 'numeric' } : {}), timeZone: 'UTC' });
}

function stamp(iso: string): string {
  const d = new Date(iso);
  return `${d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short' })} · ${d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}`;
}

function Panel({ title, aside, children, className }: { title: string; aside?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section aria-label={title} className={cn('rounded-xl border border-border bg-surface p-5 shadow-sm', className)}>
      <header className="mb-4 flex items-center justify-between gap-3 border-b border-border pb-3">
        <h2 className="text-lg font-semibold text-text">{title}</h2>
        {aside}
      </header>
      {children}
    </section>
  );
}

function Field({ label, children, wide }: { label: string; children: ReactNode; wide?: boolean }) {
  return (
    <div className={wide ? 'sm:col-span-3' : undefined}>
      <dt className="text-2xs font-semibold uppercase tracking-wide text-text-muted">{label}</dt>
      <dd className="mt-1 text-sm text-text">{children}</dd>
    </div>
  );
}

export interface QuizDetailViewProps {
  quizId: string;
  role: 'ADMIN' | 'FACULTY';
}

/**
 * Shared quiz detail: read-only fields + approval-history timeline +
 * contextual actions per status/role (per the milestone spec — no
 * stepper component, just conditional buttons). FACULTY editing is
 * offered for DRAFT/REJECTED quizzes (matches quizzes.service.ts's
 * `update` status guard); ADMIN gets Approve/Reject only while SUBMITTED.
 */
export function QuizDetailView({ quizId, role }: QuizDetailViewProps) {
  const quizQuery = useQuiz(quizId);
  const historyQuery = useQuizApprovalHistory(quizId);
  const { data: subjectsData } = useSubjects({ all: true });
  const subjectById = new Map((subjectsData?.items ?? []).map((s) => [s.id, s]));

  const [editing, setEditing] = useState(false);
  const [editIntent, setEditIntent] = useState<'primary' | 'secondary'>('primary');
  const queryClient = useQueryClient();
  const editFromUrl = useRef(false);
  const [submitOpen, setSubmitOpen] = useState(false);
  const [approveOpen, setApproveOpen] = useState(false);
  const [rejectOpen, setRejectOpen] = useState(false);
  const [rejectReason, setRejectReason] = useState('');
  // The admin's note about the room request — sent with Approve/Reject so it is saved however the admin ordered their clicks.
  const [roomNote, setRoomNote] = useState('');
  const [conflictAlert, setConflictAlert] = useState<{ title: string; message: string; color: 'warning' | 'danger' } | null>(null);

  const updateMutation = useUpdateQuiz(quizId);
  const submitMutation = useSubmitQuiz(quizId);
  const approveMutation = useApproveQuiz(quizId);
  const rejectMutation = useRejectQuiz(quizId);
  const historyMove = useMoveQuizHistory();

  const editForm = useForm<EditQuizFormValues>({
    resolver: zodResolver(editQuizFormSchema),
    defaultValues: defaultQuizFormValues(quizQuery.data),
  });

  // `?edit=1` (from My Quizzes' "Fix and resubmit") opens the editor straight away.
  useEffect(() => {
    const q = quizQuery.data;
    if (!q || editFromUrl.current || role !== 'FACULTY') return;
    if (typeof window === 'undefined' || new URLSearchParams(window.location.search).get('edit') !== '1') return;
    if (q.status !== 'DRAFT' && q.status !== 'REJECTED' && q.status !== 'SUSPENDED') return;
    editFromUrl.current = true;
    editForm.reset(defaultQuizFormValues(q, []));
    setEditing(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [quizQuery.data]);

  if (quizQuery.isLoading) {
    return (
      <Card>
        <SkeletonText lines={6} />
      </Card>
    );
  }

  if (quizQuery.isError) {
    return <ErrorState title="Couldn't load this quiz" description={mapError(quizQuery.error).description} onRetry={() => quizQuery.refetch()} />;
  }

  const quiz = quizQuery.data;
  if (!quiz) return null;

  function startEdit() {
    editForm.reset(defaultQuizFormValues(quiz, []));
    setEditing(true);
  }

  async function onEditSubmit(values: EditQuizFormValues, thenSubmit = false) {
    try {
      await updateMutation.mutateAsync({ input: toQuizApiPayload(values, true), version: quiz!.version });
      if (thenSubmit) {
        await submitMutation.mutateAsync().catch(() => undefined);
        await queryClient.invalidateQueries({ queryKey: ['quizzes'] });
      }
      setEditing(false);
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        setConflictAlert({
          title: 'Changed by someone else',
          message: 'This quiz was changed by someone else since you loaded it. Refresh to see the latest version before editing again.',
          color: 'warning',
        });
        quizQuery.refetch();
      } else {
        editForm.setError('root', { message: specificForbiddenMessage(err) ?? mapError(err).description });
      }
    }
  }

  async function onSubmitForApproval() {
    try {
      await submitMutation.mutateAsync();
      setSubmitOpen(false);
    } catch {
      // surfaced via submitMutation.error below
      setSubmitOpen(false);
    }
  }

  async function onApprove() {
    setConflictAlert(null);
    try {
      await approveMutation.mutateAsync({ version: quiz!.version, roomNote });
      setApproveOpen(false);
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        const isVersionMismatch =
          err.message.toLowerCase().includes('version') ||
          err.message.toLowerCase().includes('modified since');
        if (isVersionMismatch) {
          setConflictAlert({
            title: 'Changed by someone else',
            message: 'This quiz was changed by someone else since you loaded it. It has been refreshed — please review and try again.',
            color: 'warning',
          });
        } else {
          setConflictAlert({
            title: 'Cannot approve quiz',
            message: err.message,
            color: 'danger',
          });
        }
        quizQuery.refetch();
      } else {
        setConflictAlert({
          title: 'Cannot approve quiz',
          message: specificForbiddenMessage(err) ?? mapError(err).description,
          color: 'danger',
        });
      }
      setApproveOpen(false);
    }
  }

  async function onReject() {
    try {
      await rejectMutation.mutateAsync({ reason: rejectReason, roomNote });
      setRejectOpen(false);
      setRejectReason('');
    } catch {
      // surfaced via rejectMutation.error below; keep dialog open so the reason isn't lost
    }
  }

  const canFacultyEdit = role === 'FACULTY' && (quiz.status === 'DRAFT' || quiz.status === 'REJECTED' || quiz.status === 'SUSPENDED');
  const canAdminReview = role === 'ADMIN' && quiz.status === 'SUBMITTED';
  // This quiz asked another faculty to share a room and they haven't answered — the admin can't approve yet.
  const waitingShare = (quiz.roomShares ?? []).find((s) => s.direction === 'OUTGOING' && s.status === 'PENDING');
  const subject = subjectById.get(quiz.subjectId);
  const history = historyQuery.data ?? [];
  const lastRejection = [...history].reverse().find((h) => h.newStatus === 'REJECTED');
  const lastSubmission = [...history].reverse().find((h) => h.newStatus === 'SUBMITTED');
  const typeLabel = EXAM_TYPES.find((t) => t.value === quiz.quizType)?.label ?? quiz.quizType;
  const session = quiz.examSession;
  const sessionStep = session ? LIFECYCLE.indexOf(session.status) : -1;
  const listHref = role === 'ADMIN' ? '/admin/quizzes' : '/faculty/quizzes';
  const sessionBase = role === 'ADMIN' ? '/admin/exam-sessions' : '/faculty/exam-sessions';
  const resubmitting = quiz.status === 'REJECTED' || quiz.status === 'SUSPENDED';

  return (
    <div className="flex flex-col gap-5">
      <header className="flex flex-wrap items-start justify-between gap-4 pb-1">
        <div className="min-w-0">
          <nav aria-label="Breadcrumb" className="text-xs text-text-muted">
            <Link href={listHref} className="font-semibold text-primary-800 hover:underline">
              {role === 'ADMIN' ? 'Quizzes' : 'My Quizzes'}
            </Link>
            <span aria-hidden="true"> › </span>
            <span>{quiz.title}</span>
          </nav>
          <h1 className="mt-1.5 text-2xl font-semibold md:text-3xl text-text">{quiz.title}</h1>
          <div className="mt-2 flex flex-wrap items-center gap-2" data-testid="quiz-chips">
            {subject && <span className="rounded bg-neutral-100 px-2 py-0.5 font-mono text-xs text-text">{subject.code}</span>}
            {typeLabel && <span className="rounded bg-info-bg px-2 py-0.5 text-xs font-medium text-info-text">{typeLabel}</span>}
            {quiz.durationMinutes && <span className="rounded bg-neutral-100 px-2 py-0.5 tabular-nums text-xs text-text">{quiz.durationMinutes} min</span>}
            <StatusBadge status={quiz.status} />
          </div>
        </div>
        {!editing && (
          <div className="flex flex-wrap items-center gap-2">
            {canFacultyEdit && (
              <>
                {quiz.status === 'REJECTED' && (
                  <Button variant="secondary" disabled={historyMove.isPending} onClick={() => historyMove.mutate({ id: quiz.id, toHistory: !quiz.archivedAt })}>
                    {quiz.archivedAt ? 'Move back from History' : 'Move to History'}
                  </Button>
                )}
                <Button variant="secondary" onClick={startEdit}>
                  {resubmitting ? 'Edit and resubmit' : 'Edit'}
                </Button>
                <Button onClick={() => setSubmitOpen(true)}>Submit for approval</Button>
              </>
            )}
            {role === 'FACULTY' && quiz.status === 'APPROVED' && session && (
              <Link
                href={`${sessionBase}/${session.id}`}
                className="inline-flex h-9 items-center gap-1.5 rounded-md border border-border bg-surface px-4 text-sm font-medium text-text hover:bg-neutral-50"
              >
                <ExternalLink size={15} aria-hidden="true" />
                View session
              </Link>
            )}
            {role === 'FACULTY' && quiz.status === 'APPROVED' && !session && (
              <Link
                href="/faculty/exam-sessions/new"
                className="inline-flex h-9 items-center gap-1.5 rounded-md bg-primary-700 px-4 text-sm font-medium text-white hover:bg-primary-800"
              >
                <Plus size={15} aria-hidden="true" />
                Create exam session with this quiz
              </Link>
            )}
            {canAdminReview && (
              <>
                <Button variant="destructive" onClick={() => setRejectOpen(true)}>
                  Reject
                </Button>
                {waitingShare && (
                  <span className="self-center text-sm text-warning-text" data-testid="approve-waiting-share">
                    Waiting for {waitingShare.ownerName}
                  </span>
                )}
                <Button
                  onClick={() => setApproveOpen(true)}
                  disabled={!!waitingShare}
                  title={waitingShare ? `${waitingShare.ownerName} must agree to share ${roomLabel(waitingShare.room)} first` : undefined}
                >
                  Approve
                </Button>
              </>
            )}
          </div>
        )}
      </header>

      {role === 'FACULTY' && quiz.status === 'SUBMITTED' && (
        <WaitingForReview
          title={waitingShare ? `Waiting for ${waitingShare.ownerName} to share a room` : 'Waiting for admin approval'}
          detail={
            waitingShare
              ? `The admin can approve this quiz once ${waitingShare.ownerName} agrees to share ${roomLabel(waitingShare.room)}.`
              : `${lastSubmission ? `Sent ${stamp(lastSubmission.createdAt)}. ` : ''}You will get a notification when the admin approves or rejects it.`
          }
        />
      )}

      {quiz.status === 'REJECTED' && (
        <div role="alert" className="flex gap-3 rounded-lg border border-danger-border bg-danger-bg px-4 py-3 text-sm text-danger-text" data-testid="rejected-banner">
          <AlertCircle size={18} className="mt-0.5 shrink-0" aria-hidden="true" />
          <div>
            <p className="font-semibold">Rejected{lastRejection?.actorName ? ` by ${lastRejection.actorName}` : ''} · {quiz.archivedAt ? 'In History' : 'Needs changes'}</p>
            {lastRejection?.reason && <p className="mt-0.5">“{lastRejection.reason}”</p>}
            {lastRejection && <p className="mt-0.5 text-xs opacity-80">{stamp(lastRejection.createdAt)}</p>}
          </div>
        </div>
      )}

      {quiz.status === 'SUSPENDED' && (
        <div role="alert" className="flex gap-3 rounded-lg border border-warning-border bg-warning-bg px-4 py-3 text-sm text-warning-text">
          <AlertTriangle size={18} className="mt-0.5 shrink-0" aria-hidden="true" />
          <div>
            <p className="font-semibold">This quiz&apos;s exam session was suspended</p>
            <p className="mt-0.5">
              It can&apos;t be scheduled in a new exam session yet.
              {role === 'FACULTY' ? ' Check the details (and the date) and submit it for approval again.' : ' The faculty must resubmit it for approval first.'}
            </p>
          </div>
        </div>
      )}

      {conflictAlert && (
        <Alert color={conflictAlert.color} title={conflictAlert.title} dismissible>
          {conflictAlert.message}
        </Alert>
      )}
      {historyMove.isError && (
        <Alert color="danger" title="Couldn't move the quiz">
          {mapError(historyMove.error).description}
        </Alert>
      )}
      {submitMutation.isError && (
        <Alert color="danger" title="Couldn't submit">
          {mapError(submitMutation.error).description}
        </Alert>
      )}

      {editing ? (
        <div className="flex flex-col gap-3">
          <div className="flex items-center justify-between">
            <p className="text-sm text-text-muted">Editing {quiz.title}</p>
            <Button variant="secondary" size="sm" onClick={() => setEditing(false)}>
              Cancel
            </Button>
          </div>
          <QuizForm
            form={editForm}
            quizId={quiz.id}
            submitLabel={resubmitting ? 'Resubmit for approval' : 'Save changes'}
            secondaryLabel={resubmitting ? 'Save changes' : undefined}
            pendingIntent={editIntent}
            summaryNote={resubmitting ? 'Your changes are sent back to the admin for review.' : 'Saved as a draft until you submit it.'}
            submitting={updateMutation.isPending || submitMutation.isPending}
            rootError={editForm.formState.errors.root?.message}
            onSubmit={(values, intent) => {
              setEditIntent(intent);
              return onEditSubmit(values, resubmitting && intent === 'primary');
            }}
          />
        </div>
      ) : (
        <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_360px]">
          <div className="flex min-w-0 flex-col gap-5">
            <Panel title="Details" aside={<span className="text-xs text-text-muted">Updated {stamp(quiz.updatedAt)}</span>}>
              <dl className="grid gap-x-6 gap-y-4 sm:grid-cols-3">
                <Field label="Subject">{subject ? `${subject.code} · ${subject.name}` : quiz.subjectId}</Field>
                <Field label="Academic year">{quiz.academicYear}</Field>
                <Field label="Semester">Sem {quiz.semester}</Field>
                <Field label="Students">
                  <span className="tabular-nums">{quiz.studentCount ?? '—'}</span>
                </Field>
                <Field label="Exam type">{typeLabel ?? '—'}</Field>
                <Field label="Preferred date & time">
                  <span className="tabular-nums">
                    {quiz.preferredDate ? day(quiz.preferredDate) : '—'} · {formatTime(quiz.preferredTime)}
                    {quiz.durationMinutes ? ` (${quiz.durationMinutes} min)` : ''}
                  </span>
                </Field>
                <Field label="Instructions" wide>
                  {quiz.instructions || '—'}
                </Field>
              </dl>
            </Panel>

            <Panel
              title="Exam session"
              aside={
                session ? (
                  <Link href={`${sessionBase}/${session.id}`} className="inline-flex items-center gap-1 text-sm font-semibold text-primary-800 hover:underline">
                    Open session <ExternalLink size={14} aria-hidden="true" />
                  </Link>
                ) : undefined
              }
            >
              {session ? (
                <div data-testid="quiz-session">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <p className="text-sm font-semibold text-text">{session.name ?? 'Exam session'}</p>
                      {session.sessionDate && (
                        <p className="tabular-nums text-xs text-text-muted">
                          {day(session.sessionDate)}
                          {session.startTime && session.endTime ? ` · ${formatTime(session.startTime)} – ${formatTime(session.endTime)}` : ''}
                        </p>
                      )}
                    </div>
                    <StatusBadge status={session.status} />
                  </div>
                  {sessionStep >= 0 && (
                    <>
                      <div className="mt-4 grid grid-cols-9 gap-1" aria-hidden="true">
                        {LIFECYCLE.map((s, i) => (
                          <span key={s} className={cn('h-1.5 rounded-full', i < sessionStep ? 'bg-success-text' : i === sessionStep ? 'bg-primary-800' : 'bg-neutral-200')} />
                        ))}
                      </div>
                      <p className="mt-2 text-xs text-text-muted">
                        Step {sessionStep + 1} of {LIFECYCLE.length}
                      </p>
                    </>
                  )}
                </div>
              ) : (
                <p className="rounded-md bg-neutral-100 px-3 py-2 text-sm text-text-muted">
                  {quiz.status === 'APPROVED'
                    ? 'Not in an exam session yet — add it to one to book rooms and seat students.'
                    : quiz.status === 'SUBMITTED'
                      ? 'Not in an exam session yet. It can be added to one once the admin approves it.'
                      : 'Not assigned to an exam session yet. Submit it and get approval first.'}
                </p>
              )}
            </Panel>

            {quiz.roomAdjustmentNote && (
              <Alert color="info" title="Admin note on this room request">
                {quiz.roomAdjustmentNote}
              </Alert>
            )}

            {((session?.rooms.length ?? 0) > 0 ||
              (quiz.roomShares ?? []).length > 0 ||
              canFacultyEdit ||
              quiz.status === 'SUBMITTED' ||
              quiz.status === 'APPROVED') && (
              <Panel title="Rooms">
                <div className="flex flex-col gap-6">
                  {(session?.rooms.length ?? 0) > 0 && (
                    <div>
                      <h3 className="mb-2 text-sm font-semibold text-text">Final Allocated Rooms</h3>
                      <QuizAllocatedRoomsPanel quiz={quiz} />
                    </div>
                  )}
                  {canFacultyEdit && (
                    <div>
                      <h3 className="mb-2 text-sm font-semibold text-text">Room Suggestion</h3>
                      <QuizRoomRequestPanel quiz={quiz} />
                    </div>
                  )}
                  {(quiz.status === 'SUBMITTED' || quiz.status === 'APPROVED') && (
                    <div>
                      <h3 className="mb-2 text-sm font-semibold text-text">
                        {quiz.status === 'APPROVED' ? 'Requested Rooms (at approval time)' : role === 'ADMIN' ? 'Room Availability' : 'Requested Rooms'}
                      </h3>
                      <QuizRoomConflictPanel quiz={quiz} canSwap={role === 'ADMIN' && quiz.status === 'SUBMITTED'} note={roomNote} onNoteChange={setRoomNote} />
                    </div>
                  )}
                  {(quiz.roomShares ?? []).length > 0 && (
                    <div>
                      <h3 className="mb-2 text-sm font-semibold text-text">Shared Rooms</h3>
                      <QuizRoomSharesPanel shares={quiz.roomShares ?? []} role={role} />
                    </div>
                  )}
                </div>
              </Panel>
            )}
          </div>

          <Panel title="Approval history" aside={<span className="text-xs text-text-muted">Newest first</span>} className="lg:self-start">
            {historyQuery.isLoading ? (
              <Skeleton className="h-16 w-full" />
            ) : historyQuery.isError ? (
              <ErrorState description={mapError(historyQuery.error).description} onRetry={() => historyQuery.refetch()} />
            ) : (
              <ol className="flex flex-col gap-4" data-testid="approval-history">
                {[...history].reverse().map((entry) => {
                  const look = HISTORY_LABEL[entry.action] ?? { label: entry.action, dot: 'bg-neutral-400', text: 'text-text' };
                  return (
                    <li key={entry.id} className="flex gap-3">
                      <span aria-hidden="true" className={cn('mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full', look.dot)} />
                      <div className="min-w-0">
                        <p className="text-sm">
                          <span className={cn('font-semibold', look.text)}>{look.label}</span>{' '}
                          <span className="tabular-nums text-xs text-text-muted">{stamp(entry.createdAt)}</span>
                        </p>
                        {entry.actorName && <p className="text-xs text-text-muted">{entry.actorName}</p>}
                        {entry.reason && (
                          <p
                            className={cn(
                              'mt-1 rounded-md px-2.5 py-1.5 text-xs',
                              entry.newStatus === 'REJECTED' ? 'bg-danger-bg text-danger-text' : 'bg-neutral-100 text-text',
                            )}
                          >
                            {entry.reason}
                          </p>
                        )}
                      </div>
                    </li>
                  );
                })}
                <li className="flex gap-3">
                  <span aria-hidden="true" className="mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full bg-neutral-400" />
                  <div>
                    <p className="text-sm">
                      <span className="font-semibold text-text">Created</span>{' '}
                      <span className="tabular-nums text-xs text-text-muted">{stamp(quiz.createdAt)}</span>
                    </p>
                    {history.length === 0 && <p className="text-xs text-text-muted">No approval activity yet.</p>}
                  </div>
                </li>
              </ol>
            )}
          </Panel>
        </div>
      )}

      <ConfirmationDialog
        open={submitOpen}
        onOpenChange={setSubmitOpen}
        title="Submit for approval?"
        description="Once submitted, an administrator will review this quiz. You won't be able to edit it while it's under review."
        confirmLabel="Submit"
        loading={submitMutation.isPending}
        onConfirm={onSubmitForApproval}
      />

      <ConfirmationDialog
        open={approveOpen}
        onOpenChange={setApproveOpen}
        title="Approve this quiz?"
        description={`"${quiz.title}" will be marked approved and the faculty will be notified.`}
        confirmLabel="Approve"
        loading={approveMutation.isPending}
        onConfirm={onApprove}
      />

      <Modal
        open={rejectOpen}
        onOpenChange={(open) => {
          setRejectOpen(open);
          if (!open) setRejectReason('');
        }}
        title="Reject this quiz?"
        description={`"${quiz.title}" will be sent back to the faculty as rejected. A reason is required.`}
        preventDismiss
        footer={
          <>
            <Button variant="secondary" onClick={() => setRejectOpen(false)} disabled={rejectMutation.isPending}>
              Cancel
            </Button>
            <Button variant="destructive" onClick={onReject} loading={rejectMutation.isPending} disabled={!rejectReason.trim()}>
              Reject
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-3">
          {rejectMutation.isError && (
            <Alert color="danger" title="Couldn't reject">
              {mapError(rejectMutation.error).description}
            </Alert>
          )}
          <Textarea
            label="Reason"
            required
            value={rejectReason}
            onChange={(e) => setRejectReason(e.target.value)}
            placeholder="Explain what needs to change before this quiz can be approved."
          />
        </div>
      </Modal>
    </div>
  );
}
