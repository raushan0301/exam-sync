'use client';

import { useEffect, useRef, useState } from 'react';
import type { LucideIcon } from 'lucide-react';
import {
  BadgeAlert,
  Clock,
  DoorOpen,
  Eye,
  FileQuestion,
  FileWarning,
  Fingerprint,
  HeartPulse,
  LayoutGrid,
  MonitorX,
  MoreHorizontal,
  UserX,
} from 'lucide-react';
import { useForm, FormProvider } from 'react-hook-form';
import { z } from 'zod';
import { Textarea, FormField, Button, Alert, Select, SkeletonText } from '@/components/ui';
import { cn } from '@/components/ui/utils';
import { SeatMap } from '@/components/seating/SeatMap';
import { useMyFaculty } from '@/lib/queries/useFaculty';
import { useInvigilationDuties } from '@/lib/queries/useInvigilationDuties';
import { useRoomSeats } from '@/lib/queries/useRoomSeats';
import { useSeatingPlan } from '@/lib/queries/useSeatingPlan';
import { apiFetch } from '@/lib/api-client';
import { mapError } from '@/lib/error-mapping';
import { examToday } from '@/lib/attachable-quizzes';
import type { IncidentSeverity, IncidentType, InvigilatorDuty, SeatingAssignment } from '@/lib/queries/types';
import { seatNameFromLabel } from '@/lib/seat-name';

const INCIDENT_TYPE_OPTIONS: { value: IncidentType; label: string }[] = [
  { value: 'CHEATING_SUSPICION', label: 'Suspected Cheating' },
  { value: 'UNAUTHORIZED_MATERIAL', label: 'Unauthorized Material' },
  { value: 'MISCONDUCT', label: 'Misconduct' },
  { value: 'MISSING', label: 'Student Missing' },
  { value: 'LATE', label: 'Late Arrival' },
  { value: 'MEDICAL', label: 'Medical Issue' },
  { value: 'SEATING', label: 'Seating Issue' },
  { value: 'TECHNICAL', label: 'Technical Issue' },
  { value: 'ROOM', label: 'Room Issue' },
  { value: 'IDENTITY', label: 'Identity Verification' },
  { value: 'PAPER', label: 'Question Paper Issue' },
  { value: 'OTHER', label: 'Other' },
];

const INCIDENT_TYPE_ICONS: Record<IncidentType, LucideIcon> = {
  CHEATING_SUSPICION: Eye,
  UNAUTHORIZED_MATERIAL: FileWarning,
  MISCONDUCT: BadgeAlert,
  MISSING: UserX,
  LATE: Clock,
  MEDICAL: HeartPulse,
  SEATING: LayoutGrid,
  TECHNICAL: MonitorX,
  ROOM: DoorOpen,
  IDENTITY: Fingerprint,
  PAPER: FileQuestion,
  OTHER: MoreHorizontal,
};

const SEVERITY_OPTIONS: { value: IncidentSeverity; label: string; classes: string }[] = [
  { value: 'LOW', label: 'Low', classes: 'border-statusneutral-border bg-statusneutral-bg text-statusneutral-text' },
  { value: 'MEDIUM', label: 'Medium', classes: 'border-warning-border bg-warning-bg text-warning-text' },
  { value: 'HIGH', label: 'High', classes: 'border-danger-border bg-danger-bg text-danger-text' },
  { value: 'CRITICAL', label: 'Critical', classes: 'border-danger-border bg-danger-text text-white' },
];

const optionalUuid = z
  .string()
  .optional()
  .refine((v) => !v || z.string().uuid().safeParse(v).success, 'Must be a valid UUID.');

export const incidentFormSchema = z.object({
  exam_session_id: z.string().uuid('Select the exam session you are invigilating.'),
  incident_type: z.enum(INCIDENT_TYPE_OPTIONS.map((o) => o.value) as [IncidentType, ...IncidentType[]], {
    required_error: 'Select an incident type.',
  }),
  severity: z.enum(['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'], { required_error: 'Select a severity.' }),
  description: z.string().min(1, 'Description is required.'),
  quiz_id: optionalUuid,
  student_id: optionalUuid,
  room_id: optionalUuid,
  seat_id: optionalUuid,
});

export type IncidentFormValues = z.infer<typeof incidentFormSchema>;

export function defaultIncidentFormValues(): IncidentFormValues {
  return {
    exam_session_id: '',
    incident_type: undefined as unknown as IncidentType,
    severity: undefined as unknown as IncidentSeverity,
    description: '',
    quiz_id: '',
    student_id: '',
    room_id: '',
    seat_id: '',
  };
}

export function toIncidentApiPayload(values: IncidentFormValues) {
  return {
    exam_session_id: values.exam_session_id,
    incident_type: values.incident_type,
    severity: values.severity,
    description: values.description,
    quiz_id: values.quiz_id || undefined,
    student_id: values.student_id || undefined,
    room_id: values.room_id || undefined,
    seat_id: values.seat_id || undefined,
  };
}

export interface IncidentFormProps {
  form: ReturnType<typeof useForm<IncidentFormValues>>;
  onSubmit: (values: IncidentFormValues, selectedAssignments: SeatingAssignment[]) => void | Promise<void>;
  submitLabel: string;
  submitting?: boolean;
  rootError?: string;
  /** Prefill from where the form was opened (exam-day monitor, attendance room, a seat). */
  initial?: { sessionId?: string; roomId?: string; seatId?: string };
}

/**
 * Duties an incident can be reported for: today's exams (India exam clock) that are still open — not finished or
 * cancelled. Past exams that were never closed and future ones are left out.
 */
export function reportableDuties<D extends Pick<InvigilatorDuty, 'examSession'>>(duties: D[], today = examToday()): D[] {
  return duties.filter(
    (d) =>
      d.examSession.sessionDate.slice(0, 10) === today &&
      d.examSession.status !== 'COMPLETED' &&
      d.examSession.status !== 'CANCELLED',
  );
}

function dutyLabel(duty: InvigilatorDuty): string {
  const date = duty.examSession.sessionDate.slice(0, 10);
  return `${duty.examSession.name} · ${duty.room.building} ${duty.room.roomNumber} · ${date}`;
}

/**
 * Seat/student picker for a chosen invigilation duty. Recovers the room's
 * seating-plan id the same way `SeatingPanel.tsx`'s `RoomSeatingCard` does
 * (idempotent generate call, EC-032) — by this point in an exam's lifecycle
 * (the faculty is actively invigilating it) seating generation is long past,
 * so this can only ever recover an existing plan, never create one.
 */
function IncidentSeatPicker({
  duty,
  selectedSeatIds,
  onPick,
  onClear,
  initialSeatId,
}: {
  duty: InvigilatorDuty;
  selectedSeatIds: string[];
  onPick: (assignment: SeatingAssignment) => void;
  onClear: () => void;
  /** Seat to select once the plan has loaded (opened from a seat). */
  initialSeatId?: string;
}) {
  const [planId, setPlanId] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const planQuery = useSeatingPlan(planId ?? undefined);
  const seatsQuery = useRoomSeats(planId ? duty.roomId : undefined);

  // Load the room's seat map as soon as a room is chosen — no extra tap on exam day.
  const autoLoaded = useRef(false);
  useEffect(() => {
    if (autoLoaded.current) return;
    autoLoaded.current = true;
    void loadSeatMap();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const preselected = useRef(false);
  useEffect(() => {
    if (preselected.current || !initialSeatId || !planQuery.data) return;
    preselected.current = true;
    const a = planQuery.data.assignments.find((x) => x.seatId === initialSeatId);
    if (a && !selectedSeatIds.includes(a.seatId)) onPick(a);
  }, [initialSeatId, planQuery.data, selectedSeatIds, onPick]);

  async function loadSeatMap() {
    setLoading(true);
    setLoadError(null);
    try {
      // Read-only lookup: invigilators may read the session's seating, but only its owners may generate it.
      const result = await apiFetch<{ seating_plan_id: string | null }>(
        `/exam-sessions/${duty.examSessionId}/seating/current?room_id=${duty.roomId}`,
      );
      if (result.seating_plan_id) setPlanId(result.seating_plan_id);
      else setLoadError('This room has no seating plan yet.');
    } catch (err) {
      setLoadError(mapError(err).description);
    } finally {
      setLoading(false);
    }
  }

  if (!planId) {
    return (
      <div className="flex flex-col gap-2">
        {loadError && (
          <Alert color="danger" title="Couldn't load the seat map">
            {loadError}
          </Alert>
        )}
        <Button type="button" variant="secondary" size="sm" loading={loading} onClick={loadSeatMap}>
          Load Seat Map
        </Button>
      </div>
    );
  }

  if (planQuery.isLoading || seatsQuery.isLoading) {
    return <SkeletonText lines={4} />;
  }

  if (planQuery.isError) {
    return (
      <Alert color="danger" title="Couldn't load the seating plan">
        {mapError(planQuery.error).description}
      </Alert>
    );
  }

  if (!planQuery.data) return null;

  return (
    <div className="flex flex-col gap-2">
      <SeatMap
        seats={seatsQuery.data ?? []}
        assignments={planQuery.data.assignments}
        coloring="incident"
        takenByOthers={planQuery.data.takenByOthers}
        quizOrder={planQuery.data.quizOrder}
        selectedSeatIds={selectedSeatIds}
        onIncidentSeatClick={onPick}
      />
      {selectedSeatIds.length > 0 && (
        <div className="flex justify-end">
          <Button type="button" variant="secondary" size="sm" onClick={onClear}>
            {selectedSeatIds.length > 1 ? 'Clear all selections' : 'Clear seat selection'}
          </Button>
        </div>
      )}
    </div>
  );
}

/**
 * FACULTY incident-report form matching CreateIncidentDto. `exam_session_id`
 * (and, alongside it, `room_id`) is picked from the faculty's own
 * invigilation duties (`GET /faculty/{id}/invigilation-duties`) rather than
 * typed as a raw UUID — resolved via `useMyFaculty` (`GET /faculty/me`) the
 * same way `app/faculty/invigilation-duties/page.tsx` does, since `GET
 * /users/me` never exposes a faculty id directly. The backend still
 * independently 403s (BR-037) if the caller isn't actually on that session's
 * invigilator roster, so this is a convenience picker, not the authorization
 * check itself.
 *
 * `student_id`/`seat_id`/`quiz_id` are filled by picking a seat on that
 * room's live seat map (`IncidentSeatPicker`) instead of typing ids by hand —
 * "report an unfair thing about a specific student" now means clicking their
 * seat, not knowing their UUID.
 */
export function IncidentForm({ form, onSubmit, submitLabel, submitting, rootError, initial }: IncidentFormProps) {
  const myFacultyQuery = useMyFaculty();
  const dutiesQuery = useInvigilationDuties(myFacultyQuery.data?.id, { all: true });
  const [selectedDutyId, setSelectedDutyId] = useState<string>('');
  const [selectedAssignments, setSelectedAssignments] = useState<SeatingAssignment[]>([]);
  const [openedAt] = useState(() => new Date());

  // Only today's open exams are reportable — a COMPLETED session has attendance locked (BR-035), a CANCELLED one
  // never happened, and an old or upcoming exam is not one you are invigilating now.
  const duties = reportableDuties(dutiesQuery.data?.items ?? []);
  const selectedDuty = duties.find((d) => d.id === selectedDutyId);

  function syncFormSelection(next: SeatingAssignment[]) {
    const first = next[0];
    form.setValue('seat_id', first?.seatId ?? '');
    form.setValue('student_id', first?.studentId ?? '');
    form.setValue('quiz_id', first?.quizId ?? '');
  }

  function onDutyChange(dutyId: string) {
    setSelectedDutyId(dutyId);
    const duty = duties.find((d) => d.id === dutyId);
    form.setValue('exam_session_id', duty?.examSessionId ?? '', { shouldValidate: !!duty });
    form.setValue('room_id', duty?.roomId ?? '');
    setSelectedAssignments([]);
    syncFormSelection([]);
  }

  // Opened from a session / room: pick that duty once the duties have loaded.
  const prefilled = useRef(false);
  useEffect(() => {
    if (prefilled.current || !initial?.sessionId || duties.length === 0) return;
    prefilled.current = true;
    const match =
      duties.find((d) => d.examSessionId === initial.sessionId && (!initial.roomId || d.roomId === initial.roomId)) ??
      duties.find((d) => d.examSessionId === initial.sessionId);
    if (match) onDutyChange(match.id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initial?.sessionId, initial?.roomId, duties.length]);

  function onSeatPick(assignment: SeatingAssignment) {
    setSelectedAssignments((prev) => {
      const exists = prev.some((a) => a.seatId === assignment.seatId);
      const next = exists ? prev.filter((a) => a.seatId !== assignment.seatId) : [...prev, assignment];
      syncFormSelection(next);
      return next;
    });
  }

  function onClearSeat() {
    setSelectedAssignments([]);
    syncFormSelection([]);
  }

  const first = selectedAssignments[0];

  return (
    <FormProvider {...form}>
      <form className="flex flex-col gap-5" onSubmit={form.handleSubmit((values) => onSubmit(values, selectedAssignments))}>
        {rootError && <Alert color="danger">{rootError}</Alert>}

        {myFacultyQuery.isError && (
          <Alert color="danger" title="Couldn't resolve your faculty record">
            An administrator can tell you the exam session and room to report against.
          </Alert>
        )}

        {/* "Where" (session, student & seat map) spans the card; on desktop "what" sits in two columns below it. */}
        <div className="flex flex-col gap-5">
          <div className="flex min-w-0 flex-col gap-5">
            <FormField<IncidentFormValues>
              name="exam_session_id"
              label="Exam Session"
              description="Only today's exams that you are invigilating are listed."
              required
            >
              {(field) => (
                <Select
                  id={field.id}
                  value={selectedDutyId}
                  onChange={(e) => onDutyChange(e.target.value)}
                  disabled={myFacultyQuery.isLoading || dutiesQuery.isLoading}
                  aria-invalid={field['aria-invalid']}
                  placeholder={dutiesQuery.isLoading ? 'Loading your duties…' : 'Select an exam session'}
                  options={duties.map((d) => ({ value: d.id, label: dutyLabel(d) }))}
                />
              )}
            </FormField>

            {!dutiesQuery.isLoading && duties.length === 0 && !myFacultyQuery.isError && (
              <Alert color="warning" title="No exam to report on today">
                You aren&apos;t invigilating an open exam today. Incidents can be reported for an exam on its day, while it is not yet closed.
              </Alert>
            )}

            {/* ── Student & seat ── */}
            {selectedDuty && (
              <div className="flex flex-col gap-3 rounded-lg border border-border bg-neutral-50 p-3">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-2xs font-semibold uppercase tracking-wide text-text-muted">Student &amp; seat</p>
                    {first ? (
                      <>
                        <p className="truncate text-base font-semibold text-text" data-testid="incident-student">
                          {first.student.name}
                          {selectedAssignments.length > 1 && (
                            <span className="font-normal text-text-muted"> +{selectedAssignments.length - 1} more</span>
                          )}
                        </p>
                        <p className="font-mono text-xs text-text-muted">
                          {first.student.rollNumber} · {selectedDuty.room.roomNumber} · {seatNameFromLabel(first.seat.seatLabel)}
                        </p>
                      </>
                    ) : (
                      <p className="text-sm text-text-muted">Optional — tap a seat below to attach one or more students.</p>
                    )}
                  </div>
                  {first && (
                    <span className="shrink-0 rounded bg-danger-text px-1.5 py-0.5 tabular-nums text-xs font-semibold text-white">
                      {seatNameFromLabel(first.seat.seatLabel)}
                    </span>
                  )}
                </div>
                <IncidentSeatPicker
                  key={selectedDuty.id}
                  duty={selectedDuty}
                  selectedSeatIds={selectedAssignments.map((a) => a.seatId)}
                  onPick={onSeatPick}
                  onClear={onClearSeat}
                  initialSeatId={initial?.seatId}
                />
                {selectedAssignments.length > 1 && (
                  <ul className="flex flex-wrap gap-2" aria-label="Selected students">
                    {selectedAssignments.map((a) => (
                      <li key={a.seatId} className="inline-flex items-center gap-2 rounded border border-border bg-surface px-2.5 py-1 text-xs">
                        <span className="whitespace-nowrap text-text-muted">{seatNameFromLabel(a.seat.seatLabel)}</span>
                        <span className="font-medium text-text">{a.student.name}</span>
                        <span className="font-mono text-text-muted">({a.student.rollNumber})</span>
                        <button
                          type="button"
                          onClick={() => onSeatPick(a)}
                          aria-label={`Remove ${a.student.name}`}
                          className="ml-0.5 text-text-muted hover:text-danger-text"
                        >
                          ×
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </div>
          <div className="grid items-start gap-5 lg:grid-cols-2 lg:gap-8">
            <FormField<IncidentFormValues> name="incident_type" label="Incident Type" required>
              {(field) => (
                <div className="grid grid-cols-3 gap-2" role="radiogroup" aria-label="Incident type" aria-invalid={field['aria-invalid']}>
                  {INCIDENT_TYPE_OPTIONS.map((opt) => {
                    const Icon = INCIDENT_TYPE_ICONS[opt.value];
                    const selected = field.value === opt.value;
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        role="radio"
                        aria-checked={selected}
                        onClick={() => field.onChange(opt.value)}
                        className={cn(
                          'flex min-h-[64px] flex-col items-center justify-center gap-1 rounded-md border px-1.5 py-2 text-center text-2xs font-medium leading-tight focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500',
                          selected
                            ? 'border-primary-800 bg-primary-50 text-primary-900 ring-1 ring-primary-800'
                            : 'border-border bg-surface text-text hover:bg-neutral-50',
                        )}
                      >
                        <Icon size={18} aria-hidden="true" />
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
              )}
            </FormField>

            <div className="flex min-w-0 flex-col gap-5">
              <FormField<IncidentFormValues> name="severity" label="Severity" required>
                {(field) => (
                  <div className="grid grid-cols-4 rounded-md border border-border bg-neutral-100 p-0.5" role="radiogroup" aria-label="Severity">
                    {SEVERITY_OPTIONS.map((opt) => {
                      const selected = field.value === opt.value;
                      return (
                        <button
                          key={opt.value}
                          type="button"
                          role="radio"
                          aria-checked={selected}
                          onClick={() => field.onChange(opt.value)}
                          className={cn(
                            'h-10 rounded text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500',
                            selected
                              ? opt.value === 'CRITICAL'
                                ? 'bg-danger-text text-white shadow-sm'
                                : cn('shadow-sm', opt.classes)
                              : opt.value === 'CRITICAL'
                                ? 'text-danger-text hover:bg-surface'
                                : 'text-text-muted hover:bg-surface',
                          )}
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>
                )}
              </FormField>

              <FormField<IncidentFormValues> name="description" label="Description" required>
                {(field) => (
                  <Textarea
                    {...field}
                    value={(field.value as string) ?? ''}
                    onChange={(e) => field.onChange(e.target.value)}
                    placeholder="What happened — what you saw, what you did (e.g. confiscated and sealed in the envelope)."
                    rows={4}
                  />
                )}
              </FormField>

              <div className="flex items-center justify-between rounded-md border border-border bg-neutral-50 px-3 py-2 text-sm">
                <span className="text-text-muted">Time</span>
                <span className="tabular-nums text-text" data-testid="incident-time">
                  {openedAt.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', hour12: true, timeZone: 'Asia/Kolkata' })} · recorded
                  when you submit
                </span>
              </div>

              <Button type="submit" variant="destructive" loading={submitting} className="h-12 w-full text-base">
                {selectedAssignments.length > 1 ? `${submitLabel} (${selectedAssignments.length} Students)` : submitLabel}
              </Button>
            </div>
          </div>
        </div>
      </form>
    </FormProvider>
  );
}

export { INCIDENT_TYPE_OPTIONS, SEVERITY_OPTIONS };
