'use client';

import { useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertOctagon, AlertTriangle, CheckCircle2, Info, LayoutGrid, List, Lock, Users } from 'lucide-react';
import { Alert, Button, Checkbox, ConfirmationDialog, EmptyState, ErrorState, Select, SkeletonText, cn } from '@/components/ui';
import { SeatMap } from '@/components/seating/SeatMap';
import { SeatPlanGrid, SubjectLegendItem, buildSubjectStyles } from '@/components/seating/SeatPlanGrid';
import type { SubjectStyle } from '@/components/seating/SeatPlanGrid';
import { PrintSeatingPlans } from '@/components/seating/PrintSeatingPlan';
import { sharedRoomBalance } from '@/lib/shared-room-balance';
import { outOfUseSummary } from '@/lib/seat-out-of-use';
import { HeaderChip, SectionCard } from './SectionCard';
import { SoftViolationSummary } from './SoftViolationSummary';
import { OWN_CLASS, SharedSeatingChoice, defaultSharedChoice, partnerName, strategyFor } from './SharedSeatingChoice';
import { apiFetch } from '@/lib/api-client';
import { hasStoredSession } from '@/lib/token-storage';
import { queryKeys } from '@/lib/queries/queryKeys';
import { useRoomSeats } from '@/lib/queries/useRoomSeats';
import { sharedSeatingQuery } from '@/lib/queries/useSharedSeating';
import { useCurrentSeatingPlan } from '@/lib/queries/useCurrentSeatingPlan';
import { useSeatingPlan } from '@/lib/queries/useSeatingPlan';
import { useSubjects } from '@/lib/queries/useSubjects';
import { useBatches } from '@/lib/queries/useBatches';
import { useArrangeTogether, useGenerateSeating, useRegenerateSeating, useFinalizeSeatingPlan, isFinalizeHardViolations409 } from '@/lib/mutations/useSeatingMutations';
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
import { compareSeatLabels, seatNameFromLabel } from '@/lib/seat-name';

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
    short: 'Papers apart first, batches second.',
    description:
      'Neighbours sit different papers first; where that still leaves a choice, different batches too (one subject and one batch only: spread by roll number).',
  },
  {
    value: 'ALTERNATE_BATCH',
    label: 'Alternate Batch',
    short: 'Batches apart first, papers second.',
    description:
      'Neighbours come from different batches first; where that still leaves a choice, different papers too (one batch and one subject only: spread by roll number).',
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
  const [bulkStrategy, setBulkStrategy] = useState<SeatingStrategyName>('SEQUENTIAL');
  const [bulkTogether, setBulkTogether] = useState(true);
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

  const sharedQueries = useQueries({
    queries: session.rooms.map((room) => sharedSeatingQuery(session.id, room.id, !readOnly && !paused)),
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
  const finalizeAllText = describeFinalizeAll(
    session.rooms.map((room, i) => ({ roomNumber: room.roomNumber, status: planDetailQueries[i]?.data?.status })),
  );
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
  // Rooms another exam uses too: both classes can be seated in one pattern.
  const sharedRooms = session.rooms.flatMap((room, i) => {
    if (planDetailQueries[i]?.data?.status === 'FINALIZED') return [];
    const partner = sharedQueries[i]?.data?.partners.find((p) => !p.blockedReason);
    return partner ? [{ room, partner }] : [];
  });
  // The two exams share more than one open room, so classes can be evened out between them.
  const severalShared = sharedRooms.some((s, i) => sharedRooms.findIndex((o) => o.partner.examSessionId === s.partner.examSessionId) !== i);
  const bulkChoice = bulkTogether && sharedRooms.length > 0 ? 'TOGETHER' : OWN_CLASS;
  const bulkEffective = strategyFor(bulkChoice, bulkStrategy);
  const printSeatsLoading = roomSeatQueries.some((q) => q.isLoading);
  const subjectNames = session.quizzes.map((q) => q.title);

  async function onGenerateAll() {
    setBulkError(null);
    setBulkSuccess(null);
    setBulkGenerating(true);
    try {
      let generated = 0;
      const errors: string[] = [];
      const alreadySeated = new Set<string>(); // seated together with an earlier room of this run

      for (let i = 0; i < session.rooms.length; i++) {
        const room = session.rooms[i];
        if (alreadySeated.has(room.id)) continue;
        const existingPlan = planDetailQueries[i]?.data;
        if (existingPlan?.status === 'FINALIZED') continue;

        const partner = bulkChoice === OWN_CLASS ? undefined : sharedRooms.find((s) => s.room.id === room.id)?.partner;
        const endpoint = `/exam-sessions/${session.id}/seating/${partner ? 'together' : existingPlan ? 'regenerate' : 'generate'}`;

        try {
          const result = await apiFetch<SeatingGenerationSummary>(endpoint, {
            method: 'POST',
            body: {
              room_id: room.id,
              strategy: bulkEffective,
              ...(partner ? { partner_session_id: partner.examSessionId } : {}),
            },
          });
          generated += 1 + (result.also_arranged_room_ids?.length ?? 0);
          result.also_arranged_room_ids?.forEach((id) => alreadySeated.add(id));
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
                {sharedRooms.length > 0 && (
                  <div className="flex flex-col gap-2 rounded-lg border border-border bg-neutral-50 p-3" data-testid="bulk-shared-rooms">
                    <p className="flex items-start gap-2 text-sm text-text">
                      <Users size={16} className="mt-0.5 shrink-0 text-primary-800" aria-hidden="true" />
                      <span>
                        <span className="font-semibold">
                          {sharedRooms.length === 1 ? `Room ${sharedRooms[0].room.roomNumber} is shared` : `${sharedRooms.length} rooms are shared`}
                        </span>{' '}
                        with {[...new Set(sharedRooms.map((s) => `${partnerName(s.partner)}'s ${s.partner.quizTitles.join(', ')}`))].join(' and ')}.
                      </span>
                    </p>
                    <Checkbox
                      label="Seat both classes together, so students of the two exams alternate"
                      checked={bulkTogether}
                      onChange={() => setBulkTogether((v) => !v)}
                    />
                    <p className="pl-7 text-xs text-text-muted">
                      {bulkTogether
                        ? `The other teacher is told, and their seating is arranged again unless it is finalized.${severalShared && bulkEffective === 'ALTERNATE_SUBJECT' ? ' If one class is too big for a room, students of both classes may change between the shared rooms.' : ''}`
                        : 'Only your students are seated, in the seats that are still free.'}
                    </p>
                  </div>
                )}
                <div role="radiogroup" aria-label="Arrangement for all rooms" className="grid gap-2 sm:grid-cols-3">
                  {STRATEGY_OPTIONS.map((o) => {
                    const on = bulkEffective === o.value;
                    const cannotMix = bulkChoice !== OWN_CLASS && o.value === 'SEQUENTIAL';
                    return (
                      <button
                        key={o.value}
                        type="button"
                        role="radio"
                        aria-checked={on}
                        disabled={cannotMix}
                        onClick={() => setBulkStrategy(o.value)}
                        className={cn(
                          'flex flex-col gap-1 rounded-lg border px-3 py-2.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500',
                          on ? 'border-primary-600 bg-primary-50 ring-1 ring-primary-600' : 'border-border bg-surface hover:bg-neutral-50',
                          cannotMix && 'cursor-not-allowed opacity-60',
                        )}
                      >
                        <span className="text-sm font-semibold text-text">{o.label}</span>
                        <span className="text-xs text-text-muted">{cannotMix ? 'Does not mix two classes.' : o.short}</span>
                      </button>
                    );
                  })}
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-3">
                  <p className="text-xs text-text-muted">
                    Rooms with spare seats are spread out automatically — students get evenly spaced gaps.
                  </p>
                  <div className="flex flex-wrap gap-2">
                    {validatedPlans.length > 0 && (
                      <Button variant="secondary" onClick={() => setFinalizeAllOpen(true)} disabled={bulkGenerating || bulkFinalizing}>
                        Finalize all validated ({validatedPlans.length})
                      </Button>
                    )}
                    <Button
                      onClick={onGenerateAll}
                      loading={bulkGenerating}
                      disabled={bulkFinalizing}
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
        title={finalizeAllText.title}
        description={finalizeAllText.description}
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
            severalShared={severalShared}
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
  severalShared,
}: {
  session: ExamSessionDetail;
  room: ExamSessionRoom;
  readOnly: boolean;
  paused: boolean;
  onRequestMoreRooms?: () => void;
  subjectStyles: Map<string, SubjectStyle>;
  batchLabels: Map<string, string>;
  severalShared: boolean;
}) {
  const [planId, setPlanId] = useState<string | null>(null);
  const [strategy, setStrategy] = useState<SeatingStrategyName>('SEQUENTIAL');
  const [changingStrategy, setChangingStrategy] = useState(false);
  const [newStrategy, setNewStrategy] = useState<SeatingStrategyName>('SEQUENTIAL');
  const [view, setView] = useState<'grid' | 'list'>('grid');
  const [finalizeOpen, setFinalizeOpen] = useState(false);

  const [sharedChoice, setSharedChoice] = useState<string | null>(null);
  const togetherMutation = useArrangeTogether(session.id);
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

  // Asked only while this room's seating can still change.
  const planOpen = !planId || (planQuery.data ? CAN_CHANGE_STRATEGY_STATUSES.has(planQuery.data.status) : false);
  const sharedQuery = useQuery(sharedSeatingQuery(session.id, room.id, planOpen && !readOnly && !paused));
  const partners = sharedQuery.data?.partners ?? [];
  const choice = partners.some((p) => p.examSessionId === sharedChoice && !p.blockedReason) || sharedChoice === OWN_CLASS ? sharedChoice! : defaultSharedChoice(partners);
  const together = choice !== OWN_CLASS;
  const strategyOptions = STRATEGY_OPTIONS.filter((o) => !together || o.value !== 'SEQUENTIAL').map((o) => ({ value: o.value, label: o.label }));

  async function arrangeTogether(chosen: SeatingStrategyName) {
    try {
      const result = await togetherMutation.mutateAsync({ room_id: room.id, strategy: strategyFor(choice, chosen), partner_session_id: choice });
      setPlanId(result.seating_plan_id);
      setChangingStrategy(false);
    } catch {
      // surfaced below via togetherMutation.error
    }
  }

  async function onGenerate() {
    if (together) return arrangeTogether(strategy);
    try {
      const result = await generateMutation.mutateAsync({ room_id: room.id, strategy });
      setPlanId(result.seating_plan_id);
    } catch {
      // surfaced below via generateMutation.error
    }
  }

  async function onRegenerate() {
    if (together) return arrangeTogether(newStrategy);
    try {
      const result = await regenerateMutation.mutateAsync({
        room_id: room.id,
        strategy: newStrategy,
      });
      setPlanId(result.seating_plan_id);
      setChangingStrategy(false);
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
  const reportedViolations = (plan?.violationReport ?? []).filter((v) => {
    const type = (v as { type?: string } | null)?.type;
    return type !== 'SINGLE_SUBJECT_FALLBACK' && type !== 'DIAGONAL_SAME_PAPER' && type !== 'SHARED_ROOM_SEATING';
  });
  // Same-paper students corner to corner: shown as a note, never as a violation (not part of the score).
  const diagonalNotes = (plan?.violationReport ?? []).filter((v) => (v as { type?: string } | null)?.type === 'DIAGONAL_SAME_PAPER');

  const finalizeErr = finalizeMutation.error;
  const finalizeIsHardViolations = finalizeErr ? isFinalizeHardViolations409(finalizeErr) : false;
  const finalizeHardViolationDetails = finalizeIsHardViolations ? ((mapError(finalizeErr).details as unknown[] | undefined) ?? []) : [];

  const idLabels = useMemo(() => {
    const map = new Map<string, string>();
    for (const seat of seatsQuery.data ?? []) map.set(seat.id, seatNameFromLabel(seat.seatLabel));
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
  const balance = plan ? sharedRoomBalance(seatsQuery.data ?? [], plan) : null;
  const activeSeats = (seatsQuery.data ?? []).filter((s) => s.isActive).length;

  const generateForm = (
    <div className="flex flex-col gap-3">
      {!canGenerate && !paused && (
        <Alert color="warning" title="Seating cannot be generated right now">
          {`Exam session is in status "${session.status}" and seating can only be generated while SEATING_GENERATION.`}
        </Alert>
      )}
      <SharedSeatingChoice partners={partners} value={choice} onChange={setSharedChoice} name={`shared-${room.id}`} disabled={!canGenerate} severalShared={severalShared && strategyFor(choice, strategy) === 'ALTERNATE_SUBJECT'} />
      <Select
        label="Strategy"
        value={strategyFor(choice, strategy)}
        onChange={(e) => setStrategy(e.target.value as SeatingStrategyName)}
        options={strategyOptions}
        disabled={!canGenerate}
      />
      <StrategyHelp selected={strategyFor(choice, strategy)} />
      {(together ? togetherMutation : generateMutation).isError && (
        <Alert color="danger" title="Couldn't generate seating">
          {mapError((together ? togetherMutation : generateMutation).error).description}
        </Alert>
      )}
      <Button
        className="w-full"
        onClick={onGenerate}
        loading={generateMutation.isPending || togetherMutation.isPending}
        disabled={!canGenerate || sharedQuery.isLoading}
      >
        {together && partners.find((p) => p.examSessionId === choice)?.mode === 'TOGETHER' ? 'Seat both classes' : 'Generate Seating'}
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
            {plan.sharedSeating && (
              <p className="flex items-start gap-2 rounded-md border border-info-border bg-info-bg px-3 py-2 text-xs text-info-text" data-testid="shared-seating-note">
                <Users size={14} className="mt-px shrink-0" aria-hidden="true" />
                <span>
                  {plan.sharedSeating === 'TOGETHER'
                    ? 'Both classes were seated together in this room. Grey seats belong to the other exam.'
                    : "Your class was seated around the other exam's finalized seats, shown in grey."}
                  {plan.sharedMoves && ` ${describeSharedMoves(plan.sharedMoves)}`}
                </span>
              </p>
            )}
            {balance && balance.otherPairs > 0 && (
              <Alert color="warning" title="Some students of the other class sit together">
                <span data-testid="shared-balance-note">
                  {balance.other > balance.mostPerClass
                    ? `It has ${balance.other} students in this room and your class has ${balance.own}. With ${balance.seats} seats, A, B, A, B only works up to ${balance.mostPerClass} students per class, which is ${balance.other - balance.mostPerClass} fewer than they have, so some of them sit beside or behind each other (${balance.otherPairs} pair${balance.otherPairs === 1 ? '' : 's'}).`
                    : `${balance.otherPairs} pair${balance.otherPairs === 1 ? '' : 's'} of the other exam's students sit beside or behind each other.${plan.sharedSeating ? '' : ' Seating both classes together can separate them.'}`}
                </span>
              </Alert>
            )}

            <div className="flex items-center gap-3 rounded-lg border border-border bg-neutral-50 p-3">
              <ScoreRing percent={scorePercent} />
              <div className="min-w-0">
                <p className="text-sm font-semibold text-text">Soft constraint score {scorePercent != null ? `${scorePercent}/100` : '—'}</p>
                <ScoreExplanation score={plan.softConstraintScore} ownOnly={!!balance} />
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
                <>
                  {softViolations.some(isNeighbourViolation) && (
                    <SoftViolationSummary
                      violations={softViolations.filter(isNeighbourViolation)}
                      seats={seatsQuery.data ?? []}
                      strategy={plan.strategy}
                    />
                  )}
                  {softViolations.some((v) => !isNeighbourViolation(v)) && (
                    <div className="rounded-md border border-warning-border bg-warning-bg px-3 py-2 text-xs text-warning-text">
                      <p className="mb-1 flex items-center gap-1.5 font-semibold">
                        <AlertTriangle size={14} aria-hidden="true" />
                        Other notes
                      </p>
                      <ul className="list-disc pl-4">
                        {softViolations.filter((v) => !isNeighbourViolation(v)).map((v, i) => (
                          <li key={i}>{describeViolation(v)}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                </>
              )}
            </ConstraintGroup>

            {plan.status === 'VALIDATED' && diagonalNotes.length > 0 && (
              <p className="flex items-start gap-2 rounded-md border border-border bg-neutral-50 px-3 py-2 text-xs text-text-muted" data-testid="diagonal-note">
                <Info size={14} className="mt-px shrink-0" aria-hidden="true" />
                <span>
                  <span className="font-medium text-text">
                    {diagonalNotes.length} diagonal pair{diagonalNotes.length === 1 ? '' : 's'} share a paper
                  </span>{' '}
                  — corner to corner, not counted in the score. Hard to avoid with only two or three papers in a fairly full room.
                </span>
              </p>
            )}

            {changingStrategy ? (
              <div className="flex flex-col gap-2 border-t border-border pt-3">
                <SharedSeatingChoice partners={partners} value={choice} onChange={setSharedChoice} name={`shared-change-${room.id}`} severalShared={severalShared && strategyFor(choice, newStrategy) === 'ALTERNATE_SUBJECT'} />
                <Select
                  label="New strategy"
                  value={strategyFor(choice, newStrategy)}
                  onChange={(e) => setNewStrategy(e.target.value as SeatingStrategyName)}
                  options={strategyOptions}
                />
                <StrategyHelp selected={strategyFor(choice, newStrategy)} />
                {(together ? togetherMutation : regenerateMutation).isError && (
                  <Alert color="danger" title="Couldn't regenerate seating">
                    {mapError((together ? togetherMutation : regenerateMutation).error).description}
                  </Alert>
                )}
                <div className="flex justify-end gap-2">
                  <Button variant="secondary" size="sm" onClick={() => setChangingStrategy(false)} disabled={regenerateMutation.isPending || togetherMutation.isPending}>
                    Cancel
                  </Button>
                  <Button size="sm" onClick={onRegenerate} loading={regenerateMutation.isPending || togetherMutation.isPending}>
                    {together && partners.find((p) => p.examSessionId === choice)?.mode === 'TOGETHER' ? 'Seat both classes' : 'Regenerate seating'}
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

/** Neighbour-pair findings (same subject / quiz / batch / close roll numbers) — summarised by SoftViolationSummary. */
function isNeighbourViolation(v: unknown): boolean {
  const type = (v as { type?: string } | null)?.type;
  return type === 'SUBJECT_ADJACENCY' || type === 'QUIZ_ADJACENCY' || type === 'BATCH_ADJACENCY' || type === 'ROLL_ADJACENCY';
}

function ConstraintGroup({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5">
      <p className="text-[12px] font-semibold uppercase tracking-wide text-text-muted">{title}</p>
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

/** Why this room's student list changed when both classes were seated together. */
function describeSharedMoves({ in: came, out: left }: { in: number; out: number }): string {
  const students = (n: number) => `${n} of your students`;
  const parts = [came > 0 ? `${students(came)} moved into this room` : '', left > 0 ? `${students(left)} moved to another room you share` : ''].filter(Boolean);
  return `To let the classes alternate, ${parts.join(' and ')}.`;
}

/** What the Soft Constraint Score means, in plain words — and what this plan's value says. */
function ScoreExplanation({ score, ownOnly }: { score: number | null; ownOnly: boolean }) {
  const percent = score == null ? null : Math.round(score * 100);
  const verdict =
    percent == null
      ? null
      : percent >= 100
        ? ownOnly
          ? 'None of your students sits beside or behind someone with the same subject, batch or quiz. The other exam is not part of this score.'
          : 'No two neighbours share a subject, batch or quiz — the best possible result.'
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

/** Empty-room layout shown before seating is generated: the seats that will be used, with the room's name. */
function RoomLayoutPreview({
  roomLabel,
  seats,
  loading,
}: {
  roomLabel: string;
  seats: { id: string; rowIndex: number; colIndex: number; seatLabel: string; isActive: boolean; isAccessible: boolean; inactiveReason?: string | null }[];
  loading: boolean;
}) {
  if (loading) return <SkeletonText lines={3} />;
  return (
    <div className="flex flex-col gap-1">
      <p className="text-xs font-medium text-text">
        {roomLabel} layout
      </p>
      <SeatMap seats={seats} assignments={[]} coloring="subject" />
      {outOfUseSummary(seats) && (
        <p className="text-xs text-text-muted" data-testid="preview-out-of-use">
          {outOfUseSummary(seats)} — these seats are skipped when seating is generated.
        </p>
      )}
    </div>
  );
}

/** Plain seat->student->quiz table — a faster overview than clicking through the grid one seat at a time to see who sits where. */
function SeatingListView({ assignments }: { assignments: SeatingAssignment[] }) {
  if (assignments.length === 0) {
    return <p className="text-sm text-text-muted">No seats assigned yet.</p>;
  }
  const sorted = [...assignments].sort((a, b) => compareSeatLabels(a.seat.seatLabel, b.seat.seatLabel));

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
              <td className="whitespace-nowrap px-3 py-2 text-xs">{seatNameFromLabel(a.seat.seatLabel)}</td>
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

/**
 * Wording for "Finalize all validated": which rooms get locked, and — so nobody thinks every room is done — which
 * rooms are left out and why (not generated yet, generation failed on a hard rule, still generating). Finalized rooms are
 * already locked and not mentioned.
 */
export function describeFinalizeAll(rooms: { roomNumber: string; status?: string }[]): { title: string; description: string } {
  const name = (r: { roomNumber: string }) => `Room ${r.roomNumber}`;
  const ready = rooms.filter((r) => r.status === 'VALIDATED');
  const open = rooms.filter((r) => r.status !== 'FINALIZED');
  const skipped = open.filter((r) => r.status !== 'VALIDATED');
  const roomsWord = (n: number) => `${n} room${n === 1 ? '' : 's'}`;

  const title = skipped.length === 0 ? 'Finalize seating for all validated rooms?' : `Finalize seating for ${ready.length} of ${roomsWord(open.length)}?`;
  let description = `This locks seating for ${ready.map(name).join(', ')} and students will see their seat — finalized plans cannot be regenerated.`;
  if (skipped.length > 0) {
    const why = (r: { status?: string }) =>
      !r.status || r.status === 'SUPERSEDED'
        ? 'seating not generated yet'
        : r.status === 'FAILED'
          ? 'has problems to fix — generate it again'
          : r.status === 'DRAFT'
            ? 'still being generated'
            : 'not validated yet';
    description += ` Not included: ${skipped.map((r) => `${name(r)} (${why(r)})`).join(', ')} — finalize ${skipped.length === 1 ? 'it' : 'them'} separately once ready.`;
  }
  return { title, description };
}
