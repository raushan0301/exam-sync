'use client';

import { useEffect, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { ArrowRight, CheckCircle2, Circle, Info, XCircle } from 'lucide-react';
import { Alert, Button, ErrorState, Modal, SearchableSelect, Skeleton, SkeletonText, Textarea } from '@/components/ui';
import { cn } from '@/components/ui/utils';
import { useCursorPager } from '@/components/data-table/useCursorPager';
import {
  AdminPageHeader,
  Box,
  Label,
  MonoTag,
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
import { useAnsweredFirstRoomRequests, useRoomRequest, useRoomRequests } from '@/lib/queries/useRoomRequests';
import { useExamSessionBoard } from '@/lib/queries/useExamSessionBoard';
import { useApproveRoomRequest, useRejectExtraRoomRequest } from '@/lib/mutations/useExtraRoomMutations';
import { mapError } from '@/lib/error-mapping';
import { useNow } from '@/lib/useNow';
import type { FirstRoomRequest, RoomRequest, RoomRequestDetail, RoomRequestStatus } from '@/lib/queries/types';

type Tab = RoomRequestStatus | '';
const TABS: { value: Tab; label: string }[] = [
  { value: 'PENDING', label: 'Pending' },
  { value: 'APPROVED', label: 'Approved' },
  { value: 'REJECTED', label: 'Declined' },
  { value: 'CANCELLED', label: 'Withdrawn' },
  { value: '', label: 'All' },
];

const STATUS_LABEL: Partial<Record<RoomRequestStatus, string>> = { REJECTED: 'Declined', CANCELLED: 'Withdrawn' };

/** Seats the session has now, the students it must seat, and the shortfall. */
function seatMath(r: RoomRequest) {
  const seats = r.currentRooms.reduce((n, x) => n + x.allocated, 0);
  const students = r.totalStudents ?? r.studentsToPlace;
  return { seats, students, needs: Math.max(0, students - seats) };
}

const roomName = (label: string) => label.split('-').slice(1).join('-') || label;

function CapacityBar({ current, added, students }: { current: number; added: number; students: number }) {
  const total = current + added;
  const scale = Math.max(total, students, 1);
  const enough = total >= students;
  return (
    <Box className="bg-neutral-50 p-4" testId="capacity-bar">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <span className="text-sm font-semibold text-text">Capacity with selected rooms</span>
        <span className="tabular-nums text-sm text-text">
          {current} + {added} = <strong>{total}</strong> / {students} students
        </span>
      </div>
      <div className="mt-3 flex h-2 overflow-hidden rounded-full bg-neutral-200" aria-hidden="true">
        <span className="h-full bg-primary-900" style={{ width: `${(current / scale) * 100}%` }} />
        <span className={cn('h-full', enough ? 'bg-success-text' : 'bg-warning-text')} style={{ width: `${(added / scale) * 100}%` }} />
      </div>
      <div className="mt-2 flex flex-wrap gap-4 text-xs text-text-muted">
        <span className="flex items-center gap-1.5">
          <span className="h-2 w-2 rounded-full bg-primary-900" /> Current ({current})
        </span>
        <span className="flex items-center gap-1.5">
          <span className={cn('h-2 w-2 rounded-full', enough ? 'bg-success-text' : 'bg-warning-text')} /> Selected (+{added})
        </span>
        {!enough && <span className="font-medium text-warning-text">Still {students - total} short</span>}
      </div>
    </Box>
  );
}

function RoomChoice({
  label,
  seats,
  checked,
  onToggle,
  note,
  ok,
}: {
  label: string;
  seats: number;
  checked: boolean;
  onToggle: () => void;
  note: string;
  ok: boolean;
}) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={checked}
      aria-label={`${label} (${seats} free seats) — ${note}`}
      onClick={onToggle}
      className={cn(
        'flex w-full items-start gap-3 rounded-lg border p-4 text-left transition-colors',
        checked ? 'border-2 border-primary-900 bg-surface' : 'border-border bg-surface hover:bg-neutral-50',
      )}
    >
      {checked ? (
        <CheckCircle2 size={20} className="mt-0.5 shrink-0 fill-primary-900 text-white" aria-hidden="true" />
      ) : (
        <Circle size={20} className="mt-0.5 shrink-0 text-text-subtle" aria-hidden="true" />
      )}
      <span className="min-w-0 flex-1">
        <span className="flex items-baseline justify-between gap-2">
          <span className="tabular-nums text-base font-semibold text-text">{label}</span>
          <span className="tabular-nums text-sm text-text-muted">{seats} seats</span>
        </span>
        <span className={cn('mt-1 flex items-center gap-1 text-xs font-medium', ok ? 'text-success-text' : 'text-danger-text')}>
          {ok ? <CheckCircle2 size={13} aria-hidden="true" /> : <XCircle size={13} aria-hidden="true" />}
          {note}
        </span>
      </span>
    </button>
  );
}

function ReviewPanel({ requestId, onClose }: { requestId: string; onClose: () => void }) {
  const detail = useRoomRequest(requestId);
  const approve = useApproveRoomRequest();
  const reject = useRejectExtraRoomRequest();
  const [chosen, setChosen] = useState<string[]>([]);
  const [note, setNote] = useState('');
  const [declineOpen, setDeclineOpen] = useState(false);
  const [declineNote, setDeclineNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const request: RoomRequestDetail | undefined = detail.data;
  const pending = request?.status === 'PENDING';

  // Start from the asked-for rooms that are still free; the admin may untick them or swap in others.
  useEffect(() => {
    if (request?.status === 'PENDING') setChosen(request.requestedRooms.filter((r) => r.available).map((r) => r.roomId));
  }, [request?.id, request?.status]); // eslint-disable-line react-hooks/exhaustive-deps

  const toggle = (id: string) => setChosen((c) => (c.includes(id) ? c.filter((x) => x !== id) : [...c, id]));

  async function onApprove() {
    setError(null);
    try {
      await approve.mutateAsync({ id: requestId, room_ids: chosen, note: note.trim() || undefined });
      onClose();
    } catch (err) {
      setError(mapError(err).description);
    }
  }

  async function onDecline() {
    try {
      await reject.mutateAsync({ id: requestId, note: declineNote.trim() });
      setDeclineOpen(false);
      onClose();
    } catch {
      // shown in the dialog
    }
  }

  const header = request ? (
    <div>
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="text-xl font-semibold text-text">{request.examSessionName}</h2>
        <StatusChip status={request.status} label={STATUS_LABEL[request.status]} />
      </div>
      <p className="mt-1 tabular-nums text-xs text-text-muted">
        {longDate(request.examSessionDate)} · {hhmm(request.examSessionStartTime)} – {hhmm(request.examSessionEndTime)} · {request.facultyName}
      </p>
    </div>
  ) : (
    <Skeleton className="h-10 w-56" />
  );

  const freeSeats = (id: string) =>
    request?.requestedRooms.find((r) => r.roomId === id)?.freeSeats ?? request?.options.find((o) => o.roomId === id)?.capacity ?? 0;
  const added = chosen.reduce((n, id) => n + freeSeats(id), 0);
  const math = request ? seatMath(request) : null;
  const swaps = request ? chosen.filter((id) => !request.requestedRooms.some((r) => r.roomId === id)) : [];
  const swapOptions = request
    ? request.options.filter((o) => !chosen.includes(o.roomId) && !request.requestedRooms.some((r) => r.roomId === o.roomId))
    : [];
  const notFinalized = request?.currentRooms.filter((r) => !r.finalized) ?? [];

  return (
    <Panel
      label="Room request"
      onClose={onClose}
      header={header}
      footer={
        pending ? (
          <>
            <Button variant="secondary" onClick={() => setDeclineOpen(true)} disabled={approve.isPending}>
              Decline…
            </Button>
            <Button onClick={onApprove} loading={approve.isPending} disabled={chosen.length === 0}>
              Approve and add rooms
            </Button>
          </>
        ) : undefined
      }
    >
      {detail.isLoading ? (
        <SkeletonText lines={8} />
      ) : detail.isError || !request || !math ? (
        <ErrorState title="Couldn't load this request" description={mapError(detail.error).description} onRetry={() => detail.refetch()} />
      ) : (
        <div className="flex flex-col gap-5" data-testid="room-request-review">
          <CapacityBar current={math.seats} added={pending ? added : 0} students={math.students} />

          {pending ? (
            <div>
              <h3 className="mb-2 text-sm font-semibold text-text">Requested rooms (tick rooms to approve)</h3>
              <div className="flex flex-col gap-2">
                {request.requestedRooms.map((r) => (
                  <RoomChoice
                    key={r.roomId}
                    label={roomName(r.label)}
                    seats={r.freeSeats}
                    checked={chosen.includes(r.roomId)}
                    onToggle={() => toggle(r.roomId)}
                    ok={r.available}
                    note={r.available ? 'Free at this time' : (r.reason ?? 'Not available')}
                  />
                ))}
                {swaps.map((id) => {
                  const o = request.options.find((x) => x.roomId === id);
                  return (
                    <RoomChoice
                      key={id}
                      label={o ? o.roomNumber : 'Room'}
                      seats={o?.capacity ?? 0}
                      checked
                      onToggle={() => toggle(id)}
                      ok
                      note={`Swapped in by you · ${o?.building ?? ''}`}
                    />
                  );
                })}
              </div>
              {swapOptions.length > 0 && (
                <div className="mt-3">
                  <SearchableSelect
                    label="Swap in another free room"
                    value=""
                    onChange={(id) => id && setChosen((c) => [...c, id])}
                    placeholder="Choose from the free rooms…"
                    searchPlaceholder="Search by building or room number…"
                    options={swapOptions.map((o) => ({
                      value: o.roomId,
                      label: `Room ${o.roomNumber}`,
                      group: o.building,
                      hint: `floor ${o.floor} · ${o.capacity} seats`,
                    }))}
                  />
                </div>
              )}
            </div>
          ) : (
            <div>
              <Label>
                {request.status === 'APPROVED' ? 'Approved' : request.status === 'REJECTED' ? 'Declined' : 'Withdrawn'}
                {request.reviewedAt ? ` · ${longDate(request.reviewedAt)}` : ''}
              </Label>
              {request.status === 'APPROVED' && (
                <p className="mt-2 flex flex-wrap gap-1">
                  {request.approvedRoomLabels.map((l) => (
                    <MonoTag key={l}>{roomName(l)}</MonoTag>
                  ))}
                </p>
              )}
              <p className="mt-2 text-sm text-text">
                {request.reviewNote || (request.status === 'CANCELLED' ? 'The faculty member withdrew this request.' : 'No note was added.')}
              </p>
            </div>
          )}

          <div>
            <Label>Faculty&apos;s note</Label>
            <p className="mt-2 whitespace-pre-wrap rounded-md bg-neutral-100 px-4 py-3 text-sm text-text">{request.reason}</p>
          </div>

          <div>
            <Label>Rooms in the session now</Label>
            <ul className="mt-2 flex flex-col divide-y divide-border rounded-md border border-border" data-testid="current-rooms">
              {request.currentRooms.map((room) => (
                <li key={room.roomId} className="flex items-center justify-between gap-2 px-3 py-2 text-sm">
                  <span className="tabular-nums text-text">
                    {roomName(room.label)} <span className="text-text-muted">· {room.allocated} seats</span>
                  </span>
                  <span className={cn('text-xs', room.finalized ? 'text-success-text' : 'text-text-muted')}>
                    {room.finalized ? 'Finalized — untouched' : 'Will be re-split'}
                  </span>
                </li>
              ))}
            </ul>
          </div>

          {pending && (
            <>
              <div className="flex gap-3 rounded-md bg-neutral-100 px-4 py-3 text-sm text-text">
                <Info size={16} className="mt-0.5 shrink-0" aria-hidden="true" />
                <p>
                  Approving adds these rooms and re-splits the {request.studentsToPlace} students of rooms that are not finalized yet
                  {notFinalized.length ? ` (${notFinalized.map((r) => roomName(r.label)).join(', ')})` : ''}. Their seating is cleared and the faculty
                  generates it again.
                </p>
              </div>
              {error && <Alert color="danger">{error}</Alert>}
              <Textarea label="Note to the faculty (optional)" value={note} onChange={(e) => setNote(e.target.value)} rows={2} />
            </>
          )}

          <Link href={`/admin/exam-sessions/${request.examSessionId}`} className="text-sm font-semibold text-primary-800 hover:underline">
            Open the exam session
          </Link>
        </div>
      )}

      <Modal
        open={declineOpen}
        onOpenChange={setDeclineOpen}
        title="Decline room request"
        description="The session goes back to seating as it was. The faculty sees your note."
        footer={
          <>
            <Button variant="secondary" onClick={() => setDeclineOpen(false)} disabled={reject.isPending}>
              Cancel
            </Button>
            <Button variant="destructive" onClick={onDecline} loading={reject.isPending} disabled={!declineNote.trim()}>
              Decline request
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-3">
          {reject.isError && <Alert color="danger">{mapError(reject.error).description}</Alert>}
          <Textarea label="Note to the faculty" required value={declineNote} onChange={(e) => setDeclineNote(e.target.value)} rows={4} />
        </div>
      </Modal>
    </Panel>
  );
}

/**
 * Sessions whose FIRST room request is waiting on an admin (the session is in ROOM_ALLOCATION). Those are approved on
 * the session page, so each row links there; they are listed here so every room request is in one place.
 */
function useFirstRoomRequests() {
  const board = useExamSessionBoard({ tab: 'needs_action', status: 'ROOM_ALLOCATION', limit: 100 });
  return { ...board, rows: (board.data?.items ?? []).filter((r) => r.roomsRequested) };
}

function FirstRoomRequests({ rows }: { rows: ReturnType<typeof useFirstRoomRequests>['rows'] }) {
  if (rows.length === 0) return null;
  return (
    <Box className="overflow-hidden" testId="first-room-requests">
      <div className="border-b border-border px-5 py-3">
        <h2 className="text-sm font-semibold text-text">New sessions waiting for rooms</h2>
        <p className="text-xs text-text-muted">First room request for the session — open it to check availability and approve or send back.</p>
      </div>
      <div className="relative overflow-x-auto">
        <table className="w-full min-w-[760px]">
          <thead className="border-b border-border bg-neutral-50">
            <tr>
              <th className={th}>Exam session</th>
              <th className={th}>Faculty</th>
              <th className={th}>Subjects</th>
              <th className={th}>Students</th>
              <th className={th}>Status</th>
              <th className={th}>
                <span className="sr-only">Open</span>
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {rows.map((r) => (
              <tr key={r.id} className="hover:bg-neutral-50" data-testid="first-room-request-row">
                <td className={td}>
                  <Link href={`/admin/exam-sessions/${r.id}#rooms`} className="font-semibold text-text hover:underline">
                    {r.name}
                  </Link>
                  <span className="block tabular-nums text-xs text-text-muted">
                    {shortDate(r.sessionDate)} · {hhmm(r.startTime)} – {hhmm(r.endTime)}
                  </span>
                </td>
                <td className={cn(td, 'whitespace-nowrap')}>{r.ownerName ?? '—'}</td>
                <td className={td}>
                  <span className="flex flex-wrap gap-1">
                    {r.subjects.map((sub) => (
                      <MonoTag key={sub.id} className="font-mono">{sub.code}</MonoTag>
                    ))}
                  </span>
                </td>
                <td className={cn(td, 'tabular-nums')}>{r.studentCount}</td>
                <td className={td}>
                  <StatusChip status="PENDING" label="Awaiting rooms" />
                </td>
                <td className={cn(td, 'text-right')}>
                  <Link
                    href={`/admin/exam-sessions/${r.id}#rooms`}
                    className="inline-flex items-center gap-1 whitespace-nowrap text-sm font-medium text-primary-700 hover:underline"
                  >
                    Review <ArrowRight size={14} aria-hidden="true" />
                  </Link>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Box>
  );
}

/** First room requests an admin already answered, with what was asked and what was given. */
function AnsweredFirstRequests({ rows, now, pager }: { rows: FirstRoomRequest[]; now: number; pager: ReactNode }) {
  return (
    <Box className="overflow-hidden" testId="answered-first-requests">
      <div className="border-b border-border px-5 py-3">
        <h2 className="text-sm font-semibold text-text">Rooms for new sessions</h2>
        <p className="text-xs text-text-muted">First room requests that were already answered.</p>
      </div>
      <div className="relative overflow-x-auto">
        <table className="w-full min-w-[760px]">
          <thead className="border-b border-border bg-neutral-50">
            <tr>
              <th className={th}>Exam session</th>
              <th className={th}>Faculty</th>
              <th className={th}>Rooms asked</th>
              <th className={th}>Rooms given</th>
              <th className={th}>Answered</th>
              <th className={th}>Status</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {rows.map((r) => (
              <tr key={r.id} className="hover:bg-neutral-50" data-testid="answered-first-request-row">
                <td className={cn(td, 'min-w-[220px]')}>
                  <Link href={`/admin/exam-sessions/${r.examSessionId}`} className="font-semibold text-text hover:underline">
                    {r.examSessionName}
                  </Link>
                  <span className="block tabular-nums text-xs text-text-muted">
                    {shortDate(r.examSessionDate)} · {hhmm(r.examSessionStartTime)} – {hhmm(r.examSessionEndTime)}
                  </span>
                  {r.note && <span className="mt-1 block text-xs text-danger-text">“{r.note}”</span>}
                </td>
                <td className={cn(td, 'whitespace-nowrap')}>{r.facultyName ?? '—'}</td>
                <td className={td}>
                  <RoomTags rooms={r.requestedRooms} />
                </td>
                <td className={td}>
                  <RoomTags rooms={r.approvedRooms} />
                </td>
                <td className={cn(td, 'whitespace-nowrap tabular-nums text-xs text-text-muted')}>{timeAgo(r.decidedAt, now)}</td>
                <td className={td}>
                  <StatusChip status={r.status} label={STATUS_LABEL[r.status]} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {pager}
    </Box>
  );
}

function RoomTags({ rooms }: { rooms: string[] }) {
  if (rooms.length === 0) return <>—</>;
  return (
    <span className="flex flex-wrap gap-1">
      {rooms.map((n, i) => (
        <MonoTag key={i}>{n}</MonoTag>
      ))}
    </span>
  );
}

/**
 * Screen 34 — every room request, waiting or answered: a new session's first request (approved on the session page) and requests for more
 * rooms during seating. Status tabs (server-side), a table of requests, and the
 * selected one in a side panel where the admin ticks the rooms to add (or swaps in others) and approves or declines.
 */
export default function AdminRoomRequestsPage() {
  const now = useNow(60_000);
  const [tab, setTab] = useState<Tab>('PENDING');
  const [selectedId, setSelectedId] = useOpenParam();
  const pager = useCursorPager();
  const pendingCount = useRoomRequests({ status: 'PENDING', all: true });
  const firstRequests = useFirstRoomRequests();
  const showFirst = tab === 'PENDING' || tab === '';
  const pendingTotal = pendingCount.data && firstRequests.data ? pendingCount.data.items.length + firstRequests.rows.length : undefined;
  const { data, isLoading, isError, refetch, isFetching } = useRoomRequests({ status: tab || undefined, cursor: pager.cursor, limit: 25 });
  const items = data?.items ?? [];
  const showAnswered = tab !== 'PENDING';
  const answeredPager = useCursorPager();
  const answered = useAnsweredFirstRoomRequests({ status: tab || undefined, cursor: answeredPager.cursor, limit: 25, enabled: showAnswered });
  const answeredRows = showAnswered ? (answered.data?.items ?? []) : [];
  const hasFirst = (showFirst && firstRequests.rows.length > 0) || answeredRows.length > 0;

  const list = (
    <div className="flex flex-col gap-5 px-4 py-5 md:px-8 md:py-7">
      <AdminPageHeader eyebrow="Requests" title="Room requests" subtitle="Faculty requests for a new session's rooms, and for extra rooms when students don't fit during seating" />
      <UnderlineTabs
        label="Request status"
        tabs={TABS.map((t) => ({ ...t, count: t.value === 'PENDING' ? pendingTotal : undefined, tone: 'warning' as const }))}
        value={tab}
        onChange={(v) => {
          setTab(v);
          pager.reset();
          answeredPager.reset();
        }}
      />
      {showFirst && <FirstRoomRequests rows={firstRequests.rows} />}
      {answeredRows.length > 0 && (
        <AnsweredFirstRequests
          rows={answeredRows}
          now={now}
          pager={
            <Pager
              page={answeredPager.page}
              hasPrev={answeredPager.hasPrev}
              hasNext={!!answered.data?.next_cursor}
              onPrev={answeredPager.goPrev}
              onNext={() => answeredPager.goNext(answered.data?.next_cursor)}
            />
          }
        />
      )}
      {hasFirst && (
        <h2 className="-mb-2 text-sm font-semibold text-text">Extra rooms during seating</h2>
      )}
      <Box className="overflow-hidden">
        {isError || (showFirst && firstRequests.isError) || (showAnswered && answered.isError) ? (
          <div className="p-5">
            <ErrorState
              title="Couldn't load room requests"
              onRetry={() => {
                if (isError) void refetch();
                if (firstRequests.isError) void firstRequests.refetch();
                if (answered.isError) void answered.refetch();
              }}
              retrying={isFetching || firstRequests.isFetching || answered.isFetching}
            />
          </div>
        ) : isLoading || (showFirst && firstRequests.isLoading) || (showAnswered && answered.isLoading) ? (
          // Every list must be in before saying there is nothing.
          <div className="flex flex-col gap-3 p-5" data-testid="room-requests-loading">
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-10 w-full" />
          </div>
        ) : items.length === 0 ? (
          <p className="px-5 py-12 text-center text-sm text-text-muted">
            {tab === 'PENDING'
              ? firstRequests.rows.length > 0
                ? 'No extra-room requests waiting.'
                : 'No requests waiting for review. New requests from faculty appear here.'
              : hasFirst
                ? 'No extra-room requests here.'
                : 'No room requests here.'}
          </p>
        ) : (
          <div className="relative overflow-x-auto">
            <table className="w-full min-w-[760px]">
              <thead className="border-b border-border bg-neutral-50">
                <tr>
                  <th className={th}>Exam session</th>
                  <th className={th}>Faculty</th>
                  <th className={th}>Students vs seats</th>
                  <th className={th}>Rooms asked</th>
                  <th className={th}>Requested</th>
                  <th className={th}>Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {items.map((r) => {
                  const m = seatMath(r);
                  return (
                    <tr
                      key={r.id}
                      onClick={() => setSelectedId(r.id)}
                      className={cn('cursor-pointer', r.id === selectedId ? 'bg-primary-50/60' : 'hover:bg-neutral-50')}
                      data-testid="room-request-row"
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
                        {m.students} students · {m.seats} seats
                        {m.needs > 0 && <span className="font-semibold text-danger-text"> · needs {m.needs}</span>}
                      </td>
                      <td className={td}>
                        <span className="flex flex-col items-start gap-1">
                          {r.requestedRooms.map((x) => (
                            <MonoTag key={x.roomId}>
                              {roomName(x.label)} ({x.freeSeats})
                            </MonoTag>
                          ))}
                        </span>
                      </td>
                      <td className={cn(td, 'whitespace-nowrap tabular-nums text-xs text-text-muted')}>{timeAgo(r.createdAt, now)}</td>
                      <td className={td}>
                        <StatusChip status={r.status} label={STATUS_LABEL[r.status]} />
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
    <SplitView
      list={list}
      onClosePanel={() => setSelectedId(null)}
      panel={selectedId ? <ReviewPanel key={selectedId} requestId={selectedId} onClose={() => setSelectedId(null)} /> : null}
    />
  );
}
