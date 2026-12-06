'use client';

import { useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { useQueries, useQueryClient } from '@tanstack/react-query';
import { AlertOctagon, AlertTriangle, CheckCircle2, LayoutGrid, List, Lock } from 'lucide-react';
import { Alert, Button, ConfirmationDialog, EmptyState, ErrorState, Select, SkeletonText, Switch, cn } from '@/components/ui';
import { SeatMap } from '@/components/seating/SeatMap';
import { SeatPlanGrid, SubjectLegendItem, buildSubjectStyles } from '@/components/seating/SeatPlanGrid';
import type { SubjectStyle } from '@/components/seating/SeatPlanGrid';
import { PrintSeatingPlans } from '@/components/seating/PrintSeatingPlan';
import { HeaderChip, SectionCard } from './SectionCard';
import { apiFetch } from '@/lib/api-client';
import { hasStoredSession } from '@/lib/token-storage';
import { queryKeys } from '@/lib/queries/queryKeys';
import { useRoomSeats } from '@/lib/queries/useRoomSeats';
import { useCurrentSeatingPlan } from '@/lib/queries/useCurrentSeatingPlan';
import { useSeatingPlan } from '@/lib/queries/useSeatingPlan';
import { useSubjects } from '@/lib/queries/useSubjects';
import { useBatches } from '@/lib/queries/useBatches';
import { useGenerateSeating, useRegenerateSeating, useFinalizeSeatingPlan, isFinalizeHardViolations409 } from '@/lib/mutations/useSeatingMutations';
import { mapError } from '@/lib/error-mapping';
import type {
  ExamSessionDetail,
  RoomSeat,
  ExamSessionRoom,
  SeatingAssignment,
  SeatingGenerationSummary,
  SeatingPlan,
  SeatingStrategyName,
} from '@/lib/queries/types';

const STRATEGY_OPTIONS: { value: SeatingStrategyName; label: string; description: string; short: string }[] = [
  {
    value: 'SEQUENTIAL',
    label: 'Sequential',
    short: 'Seats roll numbers in order, row by row.',
    description: 'Fills seats row by row in roster order — no mixing.',
  },
  {
    value: 'ALTERNATE_SUBJECT',
    label: 'Alternate Subject',
    short: 'Neighbours sit different subjects.',
    description:
      'Takes one student from each subject in turn so neighbouring seats get different subjects (one subject only: spread by roll number and batch).',
  },
  {
    value: 'ALTERNATE_BATCH',
    label: 'Alternate Batch',
    short: 'Separates sections across seats.',
    description: 'Takes one student from each batch in turn so neighbours come from different batches (one batch only: spread by roll number).',
  },
  {
    value: 'SUBJECT_BATCH_MIX',
    label: 'Subject + Batch Mix',
    short: 'Neighbours differ in subject and section.',
    description: 'Takes one student from each subject-and-batch combination in turn, so neighbours differ in both where possible.',
  },
];

/** Label for a stored plan's strategy, including plans made before RANDOMIZED / ANTI_CHEATING were removed. */
function strategyLabel(strategy: string): string {
  const legacy: Record<string, string> = { RANDOMIZED: 'Randomized (retired)', ANTI_CHEATING: 'Anti-Cheating (retired)' };
  return STRATEGY_OPTIONS.find((s) => s.value === strategy)?.label ?? legacy[strategy] ?? strategy;
}

/** One line per strategy, the chosen one highlighted — so nobody has to guess what a name does. */
function StrategyHelp({ selected }: { selected: SeatingStrategyName }) {
  return (
    <ul className="flex flex-col gap-1 rounded border border-border p-2 text-xs">
      {STRATEGY_OPTIONS.map((o) => (
        <li key={o.value} className={o.value === selected ? 'text-text' : 'text-text-muted'}>
          <span className="font-medium">{o.label}:</span> {o.description}
        </li>
      ))}
    </ul>
  );
}

type ColumnChoice = 'unset' | 'keep' | 'skip';

/** Seats in every second column (1st, 3rd, 5th... are kept) — mirrors `keepAlternateColumns` in domain-logic. */
function withoutAlternateColumns<T extends { colIndex: number; isActive: boolean }>(seats: T[]): T[] {
  const columns = [...new Set(seats.filter((s) => s.isActive).map((s) => s.colIndex))].sort((a, b) => a - b);
  const kept = new Set(columns.filter((_, i) => i % 2 === 0));
  return seats.map((s) => (kept.has(s.colIndex) ? s : { ...s, isActive: false }));
}

// A room's plan can still be changed (regenerated with a different
// strategy) right up until it's FINALIZED — VALIDATED and FAILED both
// qualify (FAILED just means the last attempt had hard violations; trying
// a different strategy is exactly the recovery path for that).
const CAN_CHANGE_STRATEGY_STATUSES = new Set(['VALIDATED', 'FAILED']);

export interface SeatingPanelProps {
  session: ExamSessionDetail;
  /** Faculty-lifecycle-ownership change: ADMIN is now read-only for scheduling data — pass `true` to hide Generate/Finalize actions, keeping only the seat map itself. */
  readOnly?: boolean;
  /** A request for more rooms is waiting for the admin: nothing may be generated, changed or finalized until it is decided. */
  paused?: boolean;
  /** Opens the "Request more rooms" dialog — offered where seats run short. Omit when more rooms cannot be requested. */
  onRequestMoreRooms?: () => void;
  /** Detained students on the roster — they are never seated; shown next to the legend. */
  detainedCount?: number;
}

const PLAN_CHIP: Record<SeatingPlan['status'] | 'NONE', { label: string; tone: 'neutral' | 'warning' | 'success' | 'info' | 'danger' }> = {
  NONE: { label: 'Not generated', tone: 'neutral' },
  DRAFT: { label: 'Draft', tone: 'info' },
  VALIDATED: { label: 'Validated', tone: 'success' },
  FAILED: { label: 'Failed', tone: 'danger' },
  FINALIZED: { label: 'Finalized', tone: 'neutral' },
  SUPERSEDED: { label: 'Superseded', tone: 'neutral' },
};

export function SeatingPanel({ session, readOnly = false, paused = false, onRequestMoreRooms, detainedCount = 0 }: SeatingPanelProps) {
  const queryClient = useQueryClient();
  const plannedChoice: ColumnChoice = session.emptyColumnsPlanned === true ? 'skip' : session.emptyColumnsPlanned === false ? 'keep' : 'unset';
  const [bulkStrategy, setBulkStrategy] = useState<SeatingStrategyName>('SEQUENTIAL');
  const [bulkColumnChoice, setBulkColumnChoice] = useState<ColumnChoice>(plannedChoice);
  const [bulkGenerating, setBulkGenerating] = useState(false);
  const [bulkFinalizing, setBulkFinalizing] = useState(false);
  const [finalizeAllOpen, setFinalizeAllOpen] = useState(false);
  const [bulkError, setBulkError] = useState<string | null>(null);
  const [bulkSuccess, setBulkSuccess] = useState<string | null>(null);
  const [activeRoomId, setActiveRoomId] = useState<string | null>(null);
  const subjectStyles = useMemo(() => buildSubjectStyles(session.quizzes), [session.quizzes]);
  const batchesQuery = useBatches({ all: true, enabled: session.rooms.length > 0 });
  const batchLabels = useMemo(
    () => new Map((batchesQuery.data?.items ?? []).map((b) => [b.id, `${b.year} ${b.section}/${b.subsection}`])),
    [batchesQuery.data],
  );

  const currentPlanQueries = useQueries({
    queries: session.rooms.map((room) => ({
      queryKey: queryKeys.currentSeatingPlan(session.id, room.id),
      queryFn: () => apiFetch<{ seating_plan_id: string | null }>(`/exam-sessions/${session.id}/seating/current?room_id=${room.id}`),
      enabled: hasStoredSession() && !!session.id && !!room.id,
      staleTime: 0,
    })),
  });

  const planIds = currentPlanQueries.map((q) => q.data?.seating_plan_id ?? null);
  const planDetailQueries = useQueries({
    queries: planIds.map((id) => ({
      queryKey: queryKeys.seatingPlan(id ?? ''),
      queryFn: () => apiFetch<SeatingPlan>(`/seating-plans/${id}`),
      enabled: hasStoredSession() && !!id,
      staleTime: 10_000,
    })),
  });

  // Seats of every room, for "Print All Rooms" (same cache entries each room card's own `useRoomSeats` uses).
  const roomSeatQueries = useQueries({
    queries: session.rooms.map((room) => ({
      queryKey: queryKeys.roomSeats(room.id),
      queryFn: () => apiFetch<RoomSeat[]>(`/rooms/${room.id}/seats`),
      enabled: hasStoredSession() && !!room.id,
      staleTime: 30_000,
    })),
  });

  if (session.rooms.length === 0) {
    return <EmptyState title="No rooms allocated yet" description="Allocate rooms to this session before seating can be generated." />;
  }

  const showBulkControls = session.status === 'SEATING_GENERATION' && !readOnly && !paused;
  const validatedPlans = planDetailQueries.map((q) => q.data).filter((p): p is SeatingPlan => !!p && p.status === 'VALIDATED');
  const finalizedCount = planDetailQueries.filter((q) => q.data?.status === 'FINALIZED').length;
  const nonFinalizedRoomsCount = session.rooms.length - finalizedCount;
  const readyCount = validatedPlans.length + finalizedCount;
  const activeId = session.rooms.some((r) => r.id === activeRoomId) ? activeRoomId! : session.rooms[0].id;

  const printSheets = session.rooms.flatMap((room, i) => {
    const plan = planDetailQueries[i]?.data;
    if (!plan || plan.assignments.length === 0) return [];
    return [
      {
        room,
        seats: roomSeatQueries[i]?.data ?? [],
        assignments: plan.assignments,
        takenByOthers: plan.takenByOthers,
        statusLabel: plan.status === 'FINALIZED' ? 'Finalized' : 'Draft — not finalized yet',
      },
    ];
  });
  const printSeatsLoading = roomSeatQueries.some((q) => q.isLoading);
  const subjectNames = session.quizzes.map((q) => q.title);

  async function onGenerateAll() {
    setBulkError(null);
    setBulkSuccess(null);
    setBulkGenerating(true);
    try {
      let generated = 0;
      const errors: string[] = [];

      for (let i = 0; i < session.rooms.length; i++) {
        const room = session.rooms[i];
        const existingPlan = planDetailQueries[i]?.data;
        if (existingPlan?.status === 'FINALIZED') continue;

        const endpoint = existingPlan ? `/exam-sessions/${session.id}/seating/regenerate` : `/exam-sessions/${session.id}/seating/generate`;

        try {
          await apiFetch<SeatingGenerationSummary>(endpoint, {
            method: 'POST',
            body: {
              room_id: room.id,
              strategy: bulkStrategy,
              skip_alternate_columns: bulkColumnChoice === 'skip',
            },
          });
          generated++;
        } catch (err) {
          errors.push(`Room ${room.roomNumber}: ${mapError(err).description}`);
        }
      }

      await queryClient.invalidateQueries({ queryKey: queryKeys.examSession(session.id) });
      await queryClient.invalidateQueries({ queryKey: ['seating-plans'] });

      if (errors.length > 0) {
        setBulkError(errors.join(' '));
      } else if (generated > 0) {
        setBulkSuccess(`Generated seating for ${generated} room${generated === 1 ? '' : 's'}.`);
      }
    } finally {
      setBulkGenerating(false);
    }
  }

  async function onFinalizeAll() {
    setBulkError(null);
    setBulkSuccess(null);
    setBulkFinalizing(true);
    try {
      let finalized = 0;
      const errors: string[] = [];

      for (const plan of validatedPlans) {
        try {
          await apiFetch<SeatingPlan>(`/seating-plans/${plan.id}/finalize`, { method: 'POST' });
          finalized++;
        } catch (err) {
          const room = session.rooms.find((r) => r.id === plan.roomId);
          errors.push(`Room ${room?.roomNumber ?? plan.roomId}: ${mapError(err).description}`);
        }
      }

      await queryClient.invalidateQueries({ queryKey: queryKeys.examSession(session.id) });
      await queryClient.invalidateQueries({ queryKey: ['seating-plans'] });
      setFinalizeAllOpen(false);

      if (errors.length > 0) {
        setBulkError(errors.join(' '));
      } else if (finalized > 0) {
        setBulkSuccess(`Finalized seating for ${finalized} room${finalized === 1 ? '' : 's'}.`);
      }
    } finally {
      setBulkFinalizing(false);
    }
  }

  return (
    <div className="flex flex-col gap-4">
      {paused && (
        <Alert color="warning" title="Seating is paused">
          A request for more rooms is waiting for admin approval. Once it is decided, the students of rooms that are not finalized are re-split and
          you generate their seating again the usual way. Withdraw the request in the Rooms step to carry on right now.
        </Alert>
      )}

      {showBulkControls && (
        <SectionCard
          title="Seating strategy"
          aside={
            <span className="rounded bg-info-bg px-2 py-1 text-xs font-medium text-info-text">
              {readyCount} of {session.rooms.length} plan{session.rooms.length === 1 ? '' : 's'} validated
            </span>
          }
        >
          <div className="flex flex-col gap-4">
            <p className="-mt-2 text-xs text-text-muted">
              Choose how students{subjectNames.length > 1 ? ` from ${subjectNames.join(' and ')}` : ''} are arranged across the approved rooms.
              {finalizedCount > 0 && ` ${finalizedCount} of ${session.rooms.length} rooms are finalized and stay as they are.`}
            </p>
            {bulkError && (
              <Alert color="danger" dismissible>
                {bulkError}
              </Alert>
            )}
            {bulkSuccess && (
              <Alert color="success" dismissible>
                {bulkSuccess}
              </Alert>
            )}

            {nonFinalizedRoomsCount > 0 && (
              <>
                <div role="radiogroup" aria-label="Arrangement for all rooms" className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
                  {STRATEGY_OPTIONS.map((o) => {
                    const on = bulkStrategy === o.value;
                    return (
                      <button
                        key={o.value}
                        type="button"
                        role="radio"
                        aria-checked={on}
                        onClick={() => setBulkStrategy(o.value)}
                        className={cn(
                          'flex flex-col gap-1 rounded-lg border px-3 py-2.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500',
                          on ? 'border-primary-600 bg-primary-50 ring-1 ring-primary-600' : 'border-border bg-surface hover:bg-neutral-50',
                        )}
                      >
                        <span className="text-sm font-semibold text-text">{o.label}</span>
                        <span className="text-xs text-text-muted">{o.short}</span>
                      </button>
                    );
                  })}
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-3">
                  {bulkColumnChoice === 'unset' ? (
                    <fieldset className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
                      <legend className="sr-only">Empty columns for all rooms</legend>
                      <span className="font-medium text-text">Empty columns?</span>
                      <label className="flex items-center gap-2">
                        <input type="radio" name="bulk-columns" onChange={() => setBulkColumnChoice('keep')} />
                        Use every column
                      </label>
                      <label className="flex items-center gap-2">
                        <input type="radio" name="bulk-columns" onChange={() => setBulkColumnChoice('skip')} />
                        Leave alternate columns empty
                      </label>
                    </fieldset>
                  ) : (
                    <Switch
                      label="Leave alternate columns empty"
                      checked={bulkColumnChoice === 'skip'}
                      onChange={(e) => setBulkColumnChoice(e.target.checked ? 'skip' : 'keep')}
                    />
                  )}
                  <div className="flex flex-wrap gap-2">
                    {validatedPlans.length > 0 && (
                      <Button variant="secondary" onClick={() => setFinalizeAllOpen(true)} disabled={bulkGenerating || bulkFinalizing}>
                        Finalize all validated ({validatedPlans.length})
                      </Button>
                    )}
                    <Button
                      onClick={onGenerateAll}
                      loading={bulkGenerating}
                      disabled={bulkColumnChoice === 'unset' || bulkFinalizing}
                      leadingIcon={<LayoutGrid size={16} aria-hidden="true" />}
                    >
                      Generate seating for all rooms
                    </Button>
                  </div>
                </div>
              </>
            )}
          </div>
        </SectionCard>
      )}

      <ConfirmationDialog
        open={finalizeAllOpen}
        onOpenChange={setFinalizeAllOpen}
        title="Finalize seating for all validated rooms?"
        description={`Students will see their seat. This locks seating for ${validatedPlans.length} room${validatedPlans.length === 1 ? '' : 's'} — finalized plans cannot be regenerated.`}
        confirmLabel={`Finalize ${validatedPlans.length} room${validatedPlans.length === 1 ? '' : 's'}`}
        loading={bulkFinalizing}
        onConfirm={onFinalizeAll}
      />

      <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-2 border-b border-border">
        <div role="tablist" aria-label="Rooms" className="flex flex-wrap gap-1">
          {session.rooms.map((room, i) => {
            const status = planDetailQueries[i]?.data?.status;
            const chip = PLAN_CHIP[status ?? 'NONE'];
            const on = room.id === activeId;
            return (
              <button
                key={room.id}
                type="button"
                role="tab"
                id={`seating-tab-${room.id}`}
                aria-selected={on}
                aria-controls={`seating-room-${room.id}`}
                onClick={() => setActiveRoomId(room.id)}
                className={cn(
                  '-mb-px flex items-center gap-2 border-b-2 px-3 py-2.5 text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500',
                  on ? 'border-primary-600 font-semibold text-text' : 'border-transparent text-text-muted hover:text-text',
                )}
              >
                <span className="font-mono">{room.roomNumber}</span>
                <HeaderChip tone={chip.tone}>
                  {status === 'FINALIZED' && <Lock size={11} className="mr-1" aria-hidden="true" />}
                  {chip.label}
                </HeaderChip>
              </button>
            );
          })}
        </div>
        <div className="flex flex-wrap items-center gap-3 pb-2 text-xs text-text-muted" aria-label="Legend">
          {[...subjectStyles.values()].map((st) => (
            <SubjectLegendItem key={st.label + st.letter} style={st} />
          ))}
          <span className="flex items-center gap-1.5">
            <span className="inline-block h-4 w-4 rounded-sm border border-dashed border-neutral-300 bg-surface" aria-hidden="true" />
            Empty seat
          </span>
          {detainedCount > 0 && <span>· {detainedCount} detained not seated</span>}
          {session.rooms.length > 1 && printSheets.length > 0 && (
            <PrintSeatingPlans
              session={session}
              sheets={printSheets}
              label={`Print All Rooms (${printSheets.length})`}
              disabled={printSeatsLoading}
            />
          )}
        </div>
      </div>

      {session.rooms.map((room) => (
        <div key={room.id} role="tabpanel" id={`seating-room-${room.id}`} aria-labelledby={`seating-tab-${room.id}`} hidden={room.id !== activeId}>
          <RoomSeatingCard
            session={session}
            room={room}
            readOnly={readOnly}
            paused={paused}
            onRequestMoreRooms={onRequestMoreRooms}
            subjectStyles={subjectStyles}
            batchLabels={batchLabels}
          />
        </div>
      ))}
    </div>
  );
}

function RoomSeatingCard({
  session,
  room,
  readOnly,
  paused,
  onRequestMoreRooms,
  subjectStyles,
  batchLabels,
}: {
  session: ExamSessionDetail;
  room: ExamSessionRoom;
  readOnly: boolean;
  paused: boolean;
  onRequestMoreRooms?: () => void;
  subjectStyles: Map<string, SubjectStyle>;
  batchLabels: Map<string, string>;
}) {
  const [planId, setPlanId] = useState<string | null>(null);
  const [strategy, setStrategy] = useState<SeatingStrategyName>('SEQUENTIAL');
  const [changingStrategy, setChangingStrategy] = useState(false);
  const [newStrategy, setNewStrategy] = useState<SeatingStrategyName>('SEQUENTIAL');
  const [view, setView] = useState<'grid' | 'list'>('grid');
  const [finalizeOpen, setFinalizeOpen] = useState(false);
  // Asked before generating: leave every second column empty? Must be answered — no silent default.
  // The answer given when rooms were requested is pre-selected (still changeable per room); never answered = ask.
  const plannedChoice: ColumnChoice = session.emptyColumnsPlanned === true ? 'skip' : session.emptyColumnsPlanned === false ? 'keep' : 'unset';
  const [columnChoice, setColumnChoice] = useState<ColumnChoice>(plannedChoice);
  const [newColumnChoice, setNewColumnChoice] = useState<ColumnChoice>(plannedChoice);

  const generateMutation = useGenerateSeating(session.id);
  const regenerateMutation = useRegenerateSeating(session.id);
  const finalizeMutation = useFinalizeSeatingPlan(session.id);
  const planQuery = useSeatingPlan(planId ?? undefined);
  const seatsQuery = useRoomSeats(room.id); // always loaded: the layout is shown before AND after generating
  // Best-effort id->label maps to translate the raw UUIDs baked into
  // domain-logic's violation `message` strings (that package is pure and
  // has no DB access, so it can only ever know ids) into names a faculty
  // can actually recognize. Same "fetch up to 200, look up client-side"
  // pattern already used elsewhere in this codebase (e.g. RosterPanel).
  // Only fetched when there is something to translate (violations to describe) — not on every seating card.
  const needsIdLabels = (planQuery.data?.violationReport ?? []).length > 0 || finalizeMutation.isError;
  const subjectsQuery = useSubjects({ all: true, enabled: needsIdLabels });
  const batchesQuery = useBatches({ all: true });

  const canGenerate = session.status === 'SEATING_GENERATION' && !readOnly && !paused;

  // A plan generated earlier (before a page reload, or by someone else) is found again from the server, so
  // this card never offers a fresh "Generate" for a room that already has seating — which would only hand
  // back the old plan and ignore the strategy / empty-column choice just made.
  const currentPlanQuery = useCurrentSeatingPlan(session.id, room.id);
  const currentPlanId = currentPlanQuery.data?.seating_plan_id ?? null;
  useEffect(() => {
    if (!planId && currentPlanId) setPlanId(currentPlanId);
  }, [planId, currentPlanId]);
  // A re-split after "more rooms" supersedes this room's old seating: follow the server to the current plan (none = "not generated yet").
  const shownPlanStatus = planQuery.data?.status;
  useEffect(() => {
    if (shownPlanStatus === 'SUPERSEDED' && currentPlanQuery.isSuccess && currentPlanId !== planId) setPlanId(currentPlanId);
  }, [shownPlanStatus, currentPlanQuery.isSuccess, currentPlanId, planId]);

  async function onGenerate() {
    try {
      const result = await generateMutation.mutateAsync({ room_id: room.id, strategy, skip_alternate_columns: columnChoice === 'skip' });
      setPlanId(result.seating_plan_id);
    } catch {
      // surfaced below via generateMutation.error
    }
  }

  async function onRegenerate() {
    try {
      const result = await regenerateMutation.mutateAsync({
        room_id: room.id,
        strategy: newStrategy,
        skip_alternate_columns: newColumnChoice === 'skip',
      });
      setPlanId(result.seating_plan_id);
      setChangingStrategy(false);
      setNewColumnChoice(plannedChoice);
    } catch {
      // surfaced below via regenerateMutation.error
    }
  }

  async function onFinalize() {
    if (!planId) return;
    try {
      await finalizeMutation.mutateAsync(planId);
      setFinalizeOpen(false);
    } catch {
      // ConfirmationDialog has no slot for inline error content, so close
      // it on failure too — the error (and, for the hard-violations case,
      // its details) surfaces as an Alert on the card underneath instead.
      setFinalizeOpen(false);
    }
  }

  const plan = planQuery.data;
  const canFinalize = plan?.status === 'VALIDATED' && !readOnly && !paused;
  const canChangeStrategy = plan ? CAN_CHANGE_STRATEGY_STATUSES.has(plan.status) && !readOnly && !paused : false;

  // The "one subject — spread by roll number" notice is stored as a violation-report entry; show it as
  // information, not as a violation.
  const spreadNotice = (plan?.violationReport ?? []).some((v) => (v as { type?: string } | null)?.type === 'SINGLE_SUBJECT_FALLBACK');
  const reportedViolations = (plan?.violationReport ?? []).filter((v) => (v as { type?: string } | null)?.type !== 'SINGLE_SUBJECT_FALLBACK');

  const finalizeErr = finalizeMutation.error;
  const finalizeIsHardViolations = finalizeErr ? isFinalizeHardViolations409(finalizeErr) : false;
  const finalizeHardViolationDetails = finalizeIsHardViolations ? ((mapError(finalizeErr).details as unknown[] | undefined) ?? []) : [];

  const idLabels = useMemo(() => {
    const map = new Map<string, string>();
    for (const seat of seatsQuery.data ?? []) map.set(seat.id, `Seat ${seat.seatLabel}`);
    for (const a of plan?.assignments ?? []) {
      map.set(a.studentId, a.student.name);
      map.set(a.quizId, a.quiz.title);
    }
    for (const s of subjectsQuery.data?.items ?? []) map.set(s.id, `${s.code} — ${s.name}`);
    for (const b of batchesQuery.data?.items ?? []) map.set(b.id, `${b.year} · ${b.section}-${b.subsection}`);
    return map;
  }, [seatsQuery.data, plan?.assignments, subjectsQuery.data, batchesQuery.data]);

  function describeViolation(v: unknown): string {
    const raw =
      v && typeof v === 'object' && 'message' in v && typeof (v as { message?: unknown }).message === 'string'
        ? (v as { message: string }).message
        : JSON.stringify(v);
    let text = raw;
    for (const [id, label] of idLabels) {
      if (id && text.includes(id)) text = text.split(id).join(label);
    }
    return text;
  }

  const scorePercent = plan?.softConstraintScore != null ? Math.round(plan.softConstraintScore * 100) : null;
  const hardViolations = plan?.status === 'FAILED' ? reportedViolations : [];
  const softViolations = plan?.status === 'VALIDATED' ? reportedViolations : [];
  const studentsHere = room.allocatedCapacity;
  const activeSeats = (seatsQuery.data ?? []).filter((s) => s.isActive).length;

  const generateForm = (
    <div className="flex flex-col gap-3">
      {!canGenerate && !paused && (
        <Alert color="warning" title="Seating cannot be generated right now">
          {`Exam session is in status "${session.status}" and seating can only be generated while SEATING_GENERATION.`}
        </Alert>
      )}
      <Select
        label="Strategy"
        value={strategy}
        onChange={(e) => setStrategy(e.target.value as SeatingStrategyName)}
        options={STRATEGY_OPTIONS.map((s) => ({ value: s.value, label: s.label }))}
        disabled={!canGenerate}
      />
      <StrategyHelp selected={strategy} />
      <ColumnGapQuestion
        name={`gap-${room.id}`}
        value={columnChoice}
        onChange={setColumnChoice}
        seats={seatsQuery.data ?? []}
        students={room.allocatedCapacity}
        disabled={!canGenerate}
        onRequestMoreRooms={canGenerate ? onRequestMoreRooms : undefined}
      />
      {generateMutation.isError && (
        <Alert color="danger" title="Couldn't generate seating">
          {mapError(generateMutation.error).description}
        </Alert>
      )}
      <Button className="w-full" onClick={onGenerate} loading={generateMutation.isPending} disabled={!canGenerate || columnChoice === 'unset'}>
        Generate Seating
      </Button>
    </div>
  );

  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_340px]">
      {/* Left: the room's seat map (or its empty layout before generating). */}
      <section aria-label={`Room ${room.roomNumber} seat map`} className="min-w-0 rounded-xl border border-border bg-surface p-4 shadow-sm">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="font-mono text-base font-semibold text-text">Room {room.roomNumber}</h3>
            <p className="text-xs text-text-muted">
              {room.building} · Floor {room.floor} · {studentsHere} students allocated
              {activeSeats > 0 ? ` · ${activeSeats} seats` : ''}
            </p>
          </div>
          {plan && (
            <div className="flex gap-1" role="group" aria-label="Seat map view">
              <Button
                variant={view === 'grid' ? 'primary' : 'secondary'}
                size="sm"
                onClick={() => setView('grid')}
                leadingIcon={<LayoutGrid size={14} aria-hidden="true" />}
              >
                Grid
              </Button>
              <Button
                variant={view === 'list' ? 'primary' : 'secondary'}
                size="sm"
                onClick={() => setView('list')}
                leadingIcon={<List size={14} aria-hidden="true" />}
              >
                List
              </Button>
            </div>
          )}
        </div>

        {plan?.status === 'FAILED' && (
          <div
            role="alert"
            className="mb-3 flex flex-col gap-2 rounded-lg border border-danger-border bg-danger-bg px-4 py-3 text-sm text-danger-text"
          >
            <p className="flex items-start gap-2 font-semibold">
              <AlertOctagon size={16} className="mt-0.5 shrink-0" aria-hidden="true" />
              Seating cannot be generated for Room {room.roomNumber}
              {activeSeats > 0 && studentsHere > activeSeats ? ` — it has ${activeSeats} seats for ${studentsHere} students` : ''}
            </p>
            {onRequestMoreRooms && !paused && (
              <div className="flex items-center gap-2 pl-6">
                <Button type="button" variant="secondary" size="sm" onClick={onRequestMoreRooms}>
                  Request more rooms
                </Button>
                <span className="text-xs">if this room cannot seat everyone assigned to it</span>
              </div>
            )}
          </div>
        )}

        {spreadNotice && (
          <Alert color="info" title="One subject in this room" className="mb-3">
            Everyone here sits the same subject, so seats were spread by roll number and batch instead — consecutive roll numbers are kept apart and
            rows are staggered.
          </Alert>
        )}

        {!planId && currentPlanQuery.isLoading && <SkeletonText lines={3} />}
        {!planId && !currentPlanQuery.isLoading && (
          <RoomLayoutPreview
            roomLabel={`Room ${room.roomNumber}`}
            seats={seatsQuery.data ?? []}
            loading={seatsQuery.isLoading}
            skipColumns={columnChoice === 'skip'}
          />
        )}
        {planId && planQuery.isLoading && <SkeletonText lines={4} />}
        {planId && planQuery.isError && (
          <ErrorState
            title="Couldn't load this seating plan"
            description={mapError(planQuery.error).description}
            onRetry={() => planQuery.refetch()}
          />
        )}
        {plan &&
          (seatsQuery.isLoading ? (
            <SkeletonText lines={4} />
          ) : view === 'grid' ? (
            <SeatPlanGrid
              seats={seatsQuery.data ?? []}
              assignments={plan.assignments}
              subjectStyles={subjectStyles}
              takenByOthers={plan.takenByOthers}
              batchLabels={batchLabels}
            />
          ) : (
            <SeatingListView assignments={plan.assignments} />
          ))}
      </section>

      {/* Right: generate controls before a plan exists, validation + actions after. */}
      <aside
        className="flex flex-col gap-4 rounded-xl border border-border bg-surface p-4 shadow-sm"
        aria-label={`Room ${room.roomNumber} validation`}
      >
        {!plan && !planId && !currentPlanQuery.isLoading && readOnly && (
          <EmptyState
            title="Seating not generated yet"
            description="This is a read-only view — seating generation is driven by the owning faculty."
          />
        )}
        {!plan && !planId && !currentPlanQuery.isLoading && !readOnly && (
          <>
            <h3 className="border-b border-border pb-3 text-lg font-semibold text-text">Generate this room</h3>
            {generateForm}
          </>
        )}

        {plan && (
          <>
            <div className="flex items-center justify-between gap-2 border-b border-border pb-3">
              <h3 className="text-lg font-semibold text-text">Validation</h3>
              <span className={cn('font-mono text-xs font-semibold', hardViolations.length ? 'text-danger-text' : 'text-success-text')}>
                {hardViolations.length} blocker{hardViolations.length === 1 ? '' : 's'}
              </span>
            </div>

            <p className="text-xs text-text-muted">
              Strategy: <span className="font-medium text-text">{strategyLabel(plan.strategy)}</span>
            </p>

            <div className="flex items-center gap-3 rounded-lg border border-border bg-neutral-50 p-3">
              <ScoreRing percent={scorePercent} />
              <div className="min-w-0">
                <p className="text-sm font-semibold text-text">Soft constraint score {scorePercent != null ? `${scorePercent}/100` : '—'}</p>
                <ScoreExplanation score={plan.softConstraintScore} />
              </div>
            </div>

            <ConstraintGroup title="Hard constraints (block finalizing)">
              {hardViolations.length === 0 ? (
                <ConstraintLine tone="success" icon={<CheckCircle2 size={14} aria-hidden="true" />}>
                  0 hard-constraint violations
                </ConstraintLine>
              ) : (
                <div className="rounded-md border border-danger-border bg-danger-bg px-3 py-2 text-xs text-danger-text">
                  <p className="mb-1 font-semibold">Hard constraint violations</p>
                  <ul className="list-disc pl-4">
                    {hardViolations.map((v, i) => (
                      <li key={i}>{describeViolation(v)}</li>
                    ))}
                  </ul>
                </div>
              )}
            </ConstraintGroup>

            <ConstraintGroup title="Soft constraints (advisory)">
              {softViolations.length === 0 ? (
                <ConstraintLine tone="success" icon={<CheckCircle2 size={14} aria-hidden="true" />}>
                  No soft-constraint issues
                </ConstraintLine>
              ) : (
                <div className="rounded-md border border-warning-border bg-warning-bg px-3 py-2 text-xs text-warning-text">
                  <p className="mb-1 flex items-center gap-1.5 font-semibold">
                    <AlertTriangle size={14} aria-hidden="true" />
                    Soft constraint violations
                  </p>
                  <ul className="list-disc pl-4">
                    {softViolations.map((v, i) => (
                      <li key={i}>{describeViolation(v)}</li>
                    ))}
                  </ul>
                </div>
              )}
            </ConstraintGroup>

            {changingStrategy ? (
              <div className="flex flex-col gap-2 border-t border-border pt-3">
                <Select
                  label="New strategy"
                  value={newStrategy}
                  onChange={(e) => setNewStrategy(e.target.value as SeatingStrategyName)}
                  options={STRATEGY_OPTIONS.map((s) => ({ value: s.value, label: s.label }))}
                />
                <StrategyHelp selected={newStrategy} />
                <ColumnGapQuestion
                  name={`regap-${room.id}`}
                  value={newColumnChoice}
                  onChange={setNewColumnChoice}
                  seats={seatsQuery.data ?? []}
                  students={room.allocatedCapacity}
                  onRequestMoreRooms={onRequestMoreRooms}
                />
                {regenerateMutation.isError && (
                  <Alert color="danger" title="Couldn't regenerate seating">
                    {mapError(regenerateMutation.error).description}
                  </Alert>
                )}
                <div className="flex justify-end gap-2">
                  <Button variant="secondary" size="sm" onClick={() => setChangingStrategy(false)} disabled={regenerateMutation.isPending}>
                    Cancel
                  </Button>
                  <Button size="sm" onClick={onRegenerate} loading={regenerateMutation.isPending} disabled={newColumnChoice === 'unset'}>
                    Regenerate seating
                  </Button>
                </div>
              </div>
            ) : (
              <div className="flex flex-col gap-2 border-t border-border pt-3">
                {plan.status === 'FINALIZED' && (
                  <p className="flex items-center gap-2 rounded-md bg-neutral-100 px-3 py-2 text-xs text-text-muted">
                    <Lock size={14} aria-hidden="true" />
                    Finalized — the seat map is locked and students can see their seat.
                  </p>
                )}
                {plan.status === 'SUPERSEDED' && <p className="text-xs text-text-muted">This plan is superseded — the seat map is read-only.</p>}
                {canFinalize && (
                  <Button className="w-full" onClick={() => setFinalizeOpen(true)} loading={finalizeMutation.isPending}>
                    Finalize seating
                  </Button>
                )}
                <div className="grid grid-cols-2 gap-2">
                  {canChangeStrategy && (
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => {
                        setNewStrategy(
                          STRATEGY_OPTIONS.some((o) => o.value === plan.strategy) ? (plan.strategy as SeatingStrategyName) : 'SEQUENTIAL',
                        );
                        setNewColumnChoice(plannedChoice);
                        setChangingStrategy(true);
                      }}
                    >
                      Regenerate
                    </Button>
                  )}
                  <PrintSeatingPlans
                    session={session}
                    sheets={[
                      {
                        room,
                        seats: seatsQuery.data ?? [],
                        assignments: plan.assignments,
                        takenByOthers: plan.takenByOthers,
                        statusLabel: plan.status === 'FINALIZED' ? 'Finalized' : 'Draft — not finalized yet',
                      },
                    ]}
                    label="Print seating plan"
                    disabled={seatsQuery.isLoading}
                    className={canChangeStrategy ? undefined : 'col-span-2'}
                  />
                </div>
              </div>
            )}

            {finalizeMutation.isError && (
              <Alert color="danger" title={finalizeIsHardViolations ? 'Plan changed since it was generated' : "Couldn't finalize"}>
                <div className="flex flex-col gap-1">
                  <span>{mapError(finalizeErr).description}</span>
                  {finalizeHardViolationDetails.length > 0 && (
                    <ul className="list-disc pl-4 text-xs">
                      {finalizeHardViolationDetails.map((d, i) => (
                        <li key={i}>{describeViolation(d)}</li>
                      ))}
                    </ul>
                  )}
                </div>
              </Alert>
            )}
          </>
        )}
      </aside>

      <ConfirmationDialog
        open={finalizeOpen}
        onOpenChange={(next) => {
          setFinalizeOpen(next);
          if (!next) finalizeMutation.reset();
        }}
        title={`Finalize seating for Room ${room.roomNumber}?`}
        description="Students will see their seat. This locks the seat assignments for this room and cannot be undone."
        confirmLabel="Finalize seating"
        loading={finalizeMutation.isPending}
        onConfirm={onFinalize}
      />
    </div>
  );
}

/** Round score gauge: the soft-constraint score out of 100 (green ≥ 90, amber ≥ 70, red below). */
function ScoreRing({ percent }: { percent: number | null }) {
  const r = 22;
  const c = 2 * Math.PI * r;
  const value = percent ?? 0;
  const color = percent == null ? '#c9ced5' : percent >= 90 ? '#1e6b3a' : percent >= 70 ? '#8a5a10' : '#9c2626';
  return (
    <svg
      width="56"
      height="56"
      viewBox="0 0 56 56"
      role="img"
      aria-label={percent != null ? `Score ${percent} of 100` : 'No score'}
      className="shrink-0"
    >
      <circle cx="28" cy="28" r={r} fill="none" stroke="#dde1e6" strokeWidth="5" />
      <circle
        cx="28"
        cy="28"
        r={r}
        fill="none"
        stroke={color}
        strokeWidth="5"
        strokeLinecap="round"
        strokeDasharray={`${(value / 100) * c} ${c}`}
        transform="rotate(-90 28 28)"
      />
      <text x="28" y="32" textAnchor="middle" fontSize="13" fontWeight="600" fill="#181b21">
        {percent ?? '—'}
      </text>
    </svg>
  );
}

function ConstraintGroup({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5">
      <p className="text-[11px] font-semibold uppercase tracking-wide text-text-muted">{title}</p>
      {children}
    </div>
  );
}

function ConstraintLine({ tone, icon, children }: { tone: 'success'; icon: ReactNode; children: ReactNode }) {
  return (
    <p
      className={cn(
        'flex items-center gap-2 rounded-md border px-3 py-2 text-xs font-medium',
        tone === 'success' && 'border-success-border bg-success-bg text-success-text',
      )}
    >
      {icon}
      {children}
    </p>
  );
}

/** What the Soft Constraint Score means, in plain words — and what this plan's value says. */
function ScoreExplanation({ score }: { score: number | null }) {
  const percent = score == null ? null : Math.round(score * 100);
  const verdict =
    percent == null
      ? null
      : percent >= 100
        ? 'No two neighbours share a subject, batch or quiz — the best possible result.'
        : percent >= 70
          ? 'Most neighbours differ; a few still share a subject, batch or quiz (listed below).'
          : 'Many neighbours share a subject, batch or quiz. Try another strategy or room mix.';
  return (
    <p className="text-xs text-text-muted" data-testid="score-explanation">
      <span className="font-medium text-text">What this score means:</span> how well students sitting side by side, or one behind the other, differ in
      subject, batch and quiz (for a one-subject room: batch and roll number). 100% = nobody has a matching neighbour; lower = more matching
      neighbours. It is advice only — a low score never blocks finalizing.
      {verdict && <span className="mt-1 block text-text">{verdict}</span>}
    </p>
  );
}

/** The question asked before every generation: leave an empty column between students? */
function ColumnGapQuestion({
  name,
  value,
  onChange,
  seats,
  students,
  disabled,
  onRequestMoreRooms,
}: {
  name: string;
  value: ColumnChoice;
  onChange: (next: ColumnChoice) => void;
  seats: { colIndex: number; isActive: boolean }[];
  students: number;
  disabled?: boolean;
  /** Offered when empty columns would not leave enough seats — the way out is more rooms. */
  onRequestMoreRooms?: () => void;
}) {
  const usable = withoutAlternateColumns(seats).filter((s) => s.isActive).length;
  const total = seats.filter((s) => s.isActive).length;
  const fits = usable >= students;
  return (
    <fieldset className="flex flex-col gap-2 rounded border border-border p-3" disabled={disabled}>
      <legend className="px-1 text-sm font-medium text-text">Leave an empty seat column between students?</legend>
      <p className="text-xs text-text-muted">
        Skipping every second column means nobody has a side neighbour, which is the strongest seating-only way to reduce copying — but it uses fewer
        seats. This room has {total} seats for {students} students; with empty columns {usable} seats stay usable.
      </p>
      <label className="flex items-center gap-2 text-sm">
        <input type="radio" name={name} checked={value === 'keep'} onChange={() => onChange('keep')} />
        No — use every column
      </label>
      <label className="flex items-center gap-2 text-sm">
        <input type="radio" name={name} checked={value === 'skip'} onChange={() => onChange('skip')} disabled={!fits} />
        Yes — leave every second column empty
        {!fits && (
          <span className="text-xs text-text-muted">
            (not enough seats: {usable} usable for {students} students)
          </span>
        )}
      </label>
      {!fits && onRequestMoreRooms && (
        <div className="flex items-center gap-2">
          <Button type="button" variant="secondary" size="sm" onClick={onRequestMoreRooms}>
            Request more rooms
          </Button>
          <span className="text-xs text-text-muted">to make room for the empty-column layout</span>
        </div>
      )}
      {value === 'unset' && <p className="text-xs text-warning">Choose one to continue.</p>}
    </fieldset>
  );
}

/** Empty-room layout shown before seating is generated: the seats that will be used, with the room's name. */
function RoomLayoutPreview({
  roomLabel,
  seats,
  loading,
  skipColumns,
}: {
  roomLabel: string;
  seats: { id: string; rowIndex: number; colIndex: number; seatLabel: string; isActive: boolean; isAccessible: boolean }[];
  loading: boolean;
  skipColumns: boolean;
}) {
  if (loading) return <SkeletonText lines={3} />;
  const shown = skipColumns ? withoutAlternateColumns(seats) : seats;
  return (
    <div className="flex flex-col gap-1">
      <p className="text-xs font-medium text-text">
        {roomLabel} layout{skipColumns ? ' — blank columns stay empty' : ''}
      </p>
      <SeatMap seats={shown} assignments={[]} coloring="subject" />
    </div>
  );
}

/** Plain seat->student->quiz table — a faster overview than clicking through the grid one seat at a time to see who sits where. */
function SeatingListView({ assignments }: { assignments: SeatingAssignment[] }) {
  if (assignments.length === 0) {
    return <p className="text-sm text-text-muted">No seats assigned yet.</p>;
  }
  const sorted = [...assignments].sort((a, b) => a.seat.seatLabel.localeCompare(b.seat.seatLabel, undefined, { numeric: true }));

  return (
    <div className="overflow-x-auto rounded border border-border">
      <table className="w-full text-left text-sm">
        <thead className="bg-neutral-50 text-xs text-text-muted">
          <tr>
            <th className="px-3 py-2 font-medium">Seat</th>
            <th className="px-3 py-2 font-medium">Student</th>
            <th className="px-3 py-2 font-medium">Quiz</th>
          </tr>
        </thead>
        <tbody>
          {sorted.map((a) => (
            <tr key={a.id} className="border-t border-border">
              <td className="px-3 py-2 font-mono text-xs">{a.seat.seatLabel}</td>
              <td className="px-3 py-2 text-text">
                {a.student.rollNumber} — {a.student.name}
              </td>
              <td className="px-3 py-2 text-text-muted">{a.quiz.title}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
