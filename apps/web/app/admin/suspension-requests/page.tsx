'use client';

import { useState } from 'react';
import Link from 'next/link';
import { AlertTriangle, ChevronDown } from 'lucide-react';
import { Alert, Button, ErrorState, Modal, Skeleton, Textarea } from '@/components/ui';
import { cn } from '@/components/ui/utils';
import { useCursorPager } from '@/components/data-table/useCursorPager';
import {
  AdminPageHeader,
  Box,
  Facts,
  Label,
  Pager,
  Panel,
  SplitView,
  StatusChip,
  UnderlineTabs,
  hhmm,
  longDate,
  shortDate,
  td,
  th,
  timeAgo,
  useOpenParam,
} from '@/components/admin/AdminBits';
import { useSuspensionRequests } from '@/lib/queries/useSuspensionRequests';
import { useExamSession } from '@/lib/queries/useExamSession';
import { useExamSessionOverview } from '@/lib/queries/useExamSessionOverview';
import { useSessionInvigilators } from '@/lib/queries/useInvigilationDuties';
import { useSubjects } from '@/lib/queries/useSubjects';
import { useApproveSuspension, useRejectSuspension } from '@/lib/mutations/useSuspensionMutations';
import { mapError } from '@/lib/error-mapping';
import { useNow } from '@/lib/useNow';
import type { SuspensionRequest, SuspensionRequestStatus } from '@/lib/queries/types';

type Tab = SuspensionRequestStatus | '';
const TABS: { value: Tab; label: string }[] = [
  { value: 'PENDING', label: 'Pending' },
  { value: 'APPROVED', label: 'Approved' },
  { value: 'REJECTED', label: 'Rejected' },
  { value: 'WITHDRAWN', label: 'Withdrawn' },
  { value: '', label: 'All' },
];

/** What cancelling the session would touch: its subjects, rooms, students and invigilators. */
function useImpact(sessionId: string) {
  const session = useExamSession(sessionId);
  const overview = useExamSessionOverview(sessionId);
  const invigilators = useSessionInvigilators(sessionId, { all: true });
  const subjects = useSubjects({ all: true });
  const subjectById = new Map((subjects.data?.items ?? []).map((s) => [s.id, s]));
  const codes = [...new Set((session.data?.quizzes ?? []).map((q) => subjectById.get(q.subjectId)?.code).filter((c): c is string => !!c))];
  const rooms = (session.data?.rooms ?? []).map((r) => r.roomNumber);
  const people = invigilators.data?.items ?? [];
  const names = [...new Set(people.map((i) => i.facultyName).filter((n): n is string => !!n))];
  return {
    loading: session.isLoading || overview.isLoading,
    codes,
    rooms,
    students: overview.data?.roster.total ?? 0,
    invigilators: names,
  };
}

function ReviewPanel({ request, onClose, now }: { request: SuspensionRequest; onClose: () => void; now: number }) {
  const approve = useApproveSuspension();
  const reject = useRejectSuspension();
  const impact = useImpact(request.examSessionId);
  const [note, setNote] = useState('');
  const [rejectOpen, setRejectOpen] = useState(false);
  const [rejectNote, setRejectNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [showWho, setShowWho] = useState(false);
  const pending = request.status === 'PENDING';
  const notified = impact.students + impact.invigilators.length;

  async function onApprove() {
    setError(null);
    try {
      await approve.mutateAsync({ id: request.id, note: note.trim() || undefined });
      onClose();
    } catch (err) {
      setError(mapError(err).description);
    }
  }

  async function onReject() {
    try {
      await reject.mutateAsync({ id: request.id, note: rejectNote.trim() });
      setRejectOpen(false);
      onClose();
    } catch {
      // shown in the dialog
    }
  }

  return (
    <Panel
      label="Suspension request"
      onClose={onClose}
      header={
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-xl font-semibold text-text">{request.examSessionName}</h2>
            <StatusChip status={request.status} />
          </div>
          <p className="mt-1 tabular-nums text-xs text-text-muted">
            Requested by {request.facultyName} · {timeAgo(request.createdAt, now)}
          </p>
        </div>
      }
      footer={
        pending ? (
          <>
            <Button variant="secondary" onClick={() => setRejectOpen(true)} disabled={approve.isPending}>
              Reject…
            </Button>
            <Button variant="destructive" onClick={onApprove} loading={approve.isPending}>
              Approve and cancel session
            </Button>
          </>
        ) : undefined
      }
    >
      <div className="flex flex-col gap-5" data-testid="suspension-review">
        <div>
          <Label>Full reason</Label>
          <p className="mt-2 whitespace-pre-wrap rounded-md bg-neutral-100 px-4 py-3 text-md leading-relaxed text-text">{request.reason}</p>
        </div>

        <Box className="p-4">
          {impact.loading ? (
            <Skeleton className="h-20 w-full" />
          ) : (
            <Facts
              items={[
                {
                  label: 'Date & time',
                  value: (
                    <span className="tabular-nums">
                      {longDate(request.examSessionDate)} · {hhmm(request.examSessionStartTime)} – {hhmm(request.examSessionEndTime)}
                    </span>
                  ),
                },
                { label: 'Subjects', value: <span className="font-mono">{impact.codes.join(', ') || '—'}</span> },
                { label: 'Rooms', value: <span className="tabular-nums">{impact.rooms.join(', ') || 'None allocated yet'}</span> },
                {
                  label: 'Affected',
                  value: `${impact.students} student${impact.students === 1 ? '' : 's'} · ${impact.invigilators.length} invigilator${impact.invigilators.length === 1 ? '' : 's'}`,
                },
              ]}
            />
          )}
        </Box>

        {pending ? (
          <div className="flex gap-3 rounded-lg border border-danger-text/30 bg-danger-bg px-4 py-3 text-sm text-danger-text" role="note">
            <AlertTriangle size={18} className="mt-0.5 shrink-0" aria-hidden="true" />
            <div>
              <p className="font-semibold">What approving does</p>
              <p className="mt-0.5">
                Cancels the session, frees all rooms, releases invigilators and notifies {impact.students} students and {impact.invigilators.length} invigilators. This
                cannot be undone.
              </p>
            </div>
          </div>
        ) : (
          <div>
            <Label>
              {request.status === 'APPROVED' ? 'Approved' : request.status === 'WITHDRAWN' ? 'Withdrawn by the faculty' : 'Rejected'}
              {request.reviewedAt ? ` · ${longDate(request.reviewedAt)}` : ''}
            </Label>
            {request.status !== 'WITHDRAWN' && <p className="mt-2 text-sm text-text">{request.reviewNote || 'No note was added.'}</p>}
          </div>
        )}

        {pending && (
          <Box>
            <button
              type="button"
              onClick={() => setShowWho((s) => !s)}
              aria-expanded={showWho}
              className="flex w-full items-center justify-between px-4 py-3 text-left text-sm font-semibold text-text"
            >
              Who will be notified ({notified} {notified === 1 ? 'person' : 'people'})
              <ChevronDown size={16} className={cn('transition-transform', showWho && 'rotate-180')} aria-hidden="true" />
            </button>
            {showWho && (
              <div className="border-t border-border px-4 py-3 text-sm text-text">
                <p>
                  {impact.students} student{impact.students === 1 ? '' : 's'} on the roster
                </p>
                {impact.invigilators.length > 0 && <p className="mt-1">Invigilators: {impact.invigilators.join(', ')}</p>}
                <p className="mt-1 text-text-muted">{request.facultyName} (who asked) is told the decision either way.</p>
              </div>
            )}
          </Box>
        )}

        {pending && (
          <>
            {error && <Alert color="danger">{error}</Alert>}
            <Textarea label="Note to the faculty (optional)" value={note} onChange={(e) => setNote(e.target.value)} rows={2} />
          </>
        )}

        <Link href={`/admin/exam-sessions/${request.examSessionId}`} className="text-sm font-semibold text-primary-800 hover:underline">
          Open the exam session
        </Link>
      </div>

      <Modal
        open={rejectOpen}
        onOpenChange={setRejectOpen}
        title="Reject suspension request"
        description="The session stays scheduled. The faculty sees your note."
        footer={
          <>
            <Button variant="secondary" onClick={() => setRejectOpen(false)} disabled={reject.isPending}>
              Cancel
            </Button>
            <Button onClick={onReject} loading={reject.isPending} disabled={!rejectNote.trim()}>
              Reject request
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-3">
          {reject.isError && <Alert color="danger">{mapError(reject.error).description}</Alert>}
          <Textarea label="Note to the faculty" required value={rejectNote} onChange={(e) => setRejectNote(e.target.value)} rows={4} />
        </div>
      </Modal>
    </Panel>
  );
}

/**
 * Screen 35 — faculty requests to cancel an exam session for an emergency. Status tabs (server-side), a table, and the
 * selected request in a side panel showing what approving would cancel and who it would notify.
 */
export default function AdminSuspensionRequestsPage() {
  const now = useNow(60_000);
  const [tab, setTab] = useState<Tab>('PENDING');
  const [selectedId, setSelectedId] = useOpenParam();
  const pager = useCursorPager();
  const pendingCount = useSuspensionRequests({ status: 'PENDING', all: true });
  const { data, isLoading, isError, refetch, isFetching } = useSuspensionRequests({ status: tab || undefined, cursor: pager.cursor, limit: 25 });
  const items = data?.items ?? [];
  // A request opened from a link may be on another tab or page — fall back to the pending list.
  const selected = items.find((r) => r.id === selectedId) ?? pendingCount.data?.items.find((r) => r.id === selectedId) ?? null;

  const list = (
    <div className="flex flex-col gap-5 px-4 py-5 md:px-8 md:py-7">
      <AdminPageHeader eyebrow="Requests" title="Suspension requests" subtitle="Faculty requests to cancel an exam session due to emergencies" />
      <UnderlineTabs
        label="Request status"
        tabs={TABS.map((t) => ({ ...t, count: t.value === 'PENDING' ? pendingCount.data?.items.length : undefined, tone: 'warning' as const }))}
        value={tab}
        onChange={(v) => {
          setTab(v);
          pager.reset();
        }}
      />
      <Box className="overflow-hidden">
        {isError ? (
          <div className="p-5">
            <ErrorState title="Couldn't load suspension requests" onRetry={() => refetch()} retrying={isFetching} />
          </div>
        ) : isLoading ? (
          <div className="flex flex-col gap-3 p-5">
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-10 w-full" />
          </div>
        ) : items.length === 0 ? (
          <p className="px-5 py-12 text-center text-sm text-text-muted">
            {tab === 'PENDING' ? 'No requests waiting for review. New requests from faculty appear here.' : 'No suspension requests here.'}
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px]">
              <thead className="border-b border-border bg-neutral-50">
                <tr>
                  <th className={th}>Session</th>
                  <th className={th}>Faculty</th>
                  <th className={th}>Reason</th>
                  <th className={th}>Requested</th>
                  <th className={th}>Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {items.map((r) => (
                  <tr
                    key={r.id}
                    onClick={() => setSelectedId(r.id)}
                    className={cn('cursor-pointer', r.id === selectedId ? 'bg-primary-50/60' : 'hover:bg-neutral-50')}
                    data-testid="suspension-row"
                  >
                    <td className={td}>
                      <button type="button" className="text-left font-semibold text-text hover:underline" onClick={() => setSelectedId(r.id)}>
                        {r.examSessionName}
                      </button>
                      <span className="block tabular-nums text-xs text-text-muted">
                        {shortDate(r.examSessionDate)} · {hhmm(r.examSessionStartTime)} – {hhmm(r.examSessionEndTime)}
                      </span>
                    </td>
                    <td className={cn(td, 'whitespace-nowrap')}>{r.facultyName}</td>
                    <td className={td}>
                      <span className="line-clamp-1 max-w-[280px] text-text-muted">{r.reason}</span>
                    </td>
                    <td className={cn(td, 'whitespace-nowrap tabular-nums text-xs text-text-muted')}>{timeAgo(r.createdAt, now)}</td>
                    <td className={td}>
                      <StatusChip status={r.status} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <Pager page={pager.page} hasPrev={pager.hasPrev} hasNext={!!data?.next_cursor} onPrev={pager.goPrev} onNext={() => pager.goNext(data?.next_cursor)} />
      </Box>
    </div>
  );

  return (
    <SplitView
      list={list}
      onClosePanel={() => setSelectedId(null)}
      panel={selected ? <ReviewPanel key={selected.id} request={selected} onClose={() => setSelectedId(null)} now={now} /> : null}
    />
  );
}
