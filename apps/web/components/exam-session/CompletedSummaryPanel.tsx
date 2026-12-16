'use client';

import { useEffect, useRef, useState } from 'react';
import { CheckCircle2, FileDown, Lock } from 'lucide-react';
import { Button, ErrorState, SkeletonText, cn } from '@/components/ui';
import { INCIDENT_TYPE_OPTIONS } from '@/components/incident/IncidentForm';
import { PrintSeatingPlans } from '@/components/seating/PrintSeatingPlan';
import { mapError } from '@/lib/error-mapping';
import { useExamSessionLive } from '@/lib/queries/useExamSessionLive';
import { useSessionPrintSheets } from '@/lib/queries/useSessionPrintSheets';
import { useReportJob } from '@/lib/queries/useReportJob';
import { useCreateReport, useDownloadReportJob } from '@/lib/mutations/useReportMutations';
import type { ExamSessionDetail, ExamSessionLive, ExamSessionStatus, IncidentSeverity } from '@/lib/queries/types';
import { HeaderChip, SectionCard } from './SectionCard';
import { SEVERITY_CHIP, STATUS_CHIP } from './SessionIncidentsPanel';
import { roomLabel } from './SessionOverview';
import { seatNameFromLabel } from '@/lib/seat-name';

const STATUS_LABEL: Record<ExamSessionStatus, string> = {
  DRAFT: 'Draft',
  ASSIGNING_STUDENTS: 'Assigning students',
  ROOM_ALLOCATION: 'Room allocation',
  SEATING_GENERATION: 'Seating generation',
  READY_FOR_FINALIZATION: 'Ready to start',
  FINALIZED: 'Finalized',
  NOTIFIED: 'Notified',
  IN_PROGRESS: 'In progress',
  COMPLETED: 'Completed',
  CANCELLED: 'Cancelled',
};

const SEVERITY_ORDER: IncidentSeverity[] = ['CRITICAL', 'HIGH', 'MEDIUM', 'LOW'];
const RECENT_INCIDENTS = 5;

const typeLabel = (type: string) => INCIDENT_TYPE_OPTIONS.find((o) => o.value === type)?.label ?? type;

/** "14 Dec 2026, 12:04 pm" in India time. */
function dateTime(iso: string, withYear = true): string {
  return new Date(iso).toLocaleString('en-IN', {
    day: 'numeric',
    month: 'short',
    ...(withYear ? { year: 'numeric' } : {}),
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
    timeZone: 'Asia/Kolkata',
  });
}

function Kpi({
  label,
  value,
  note,
  tone = 'text',
}: {
  label: string;
  value: string | number;
  note: string;
  tone?: 'text' | 'success' | 'danger' | 'warning';
}) {
  const toneClass = { text: 'text-text', success: 'text-success-text', danger: 'text-danger-text', warning: 'text-warning-text' }[tone];
  return (
    <div className="rounded-xl border border-border bg-surface p-4 shadow-sm">
      <p className="text-2xs font-semibold uppercase tracking-wide text-text-muted">{label}</p>
      <p className={cn('mt-2 text-3xl font-semibold tabular-nums', toneClass)}>{value}</p>
      <p className="mt-1 truncate text-xs text-text-muted" title={note}>
        {note}
      </p>
    </div>
  );
}

/**
 * ADMIN: "Download attendance report" queues the CSV report job, waits for it (the job is polled) and downloads the
 * file as soon as it is ready — one click instead of a trip to the Reports page.
 */
function AttendanceReportButton({ sessionId }: { sessionId: string }) {
  const create = useCreateReport('ATTENDANCE');
  const download = useDownloadReportJob();
  const [jobId, setJobId] = useState<string | null>(null);
  const job = useReportJob(jobId);
  const downloaded = useRef<string | null>(null);

  useEffect(() => {
    if (jobId && job.data?.status === 'COMPLETED' && downloaded.current !== jobId) {
      downloaded.current = jobId;
      download.mutate({ jobId });
    }
  }, [jobId, job.data?.status, download]);

  const failed = job.data?.status === 'FAILED';
  const working = create.isPending || download.isPending || (!!jobId && !failed && job.data?.status !== 'COMPLETED');

  async function start() {
    create.reset();
    download.reset();
    try {
      const result = await create.mutateAsync({ exam_session_id: sessionId, format: 'CSV' });
      setJobId(result.job_id);
    } catch {
      // shown below
    }
  }

  const error = create.isError
    ? mapError(create.error).description
    : failed
      ? (job.data?.error_message ?? 'The report could not be generated.')
      : download.isError
        ? mapError(download.error).description
        : null;

  return (
    <div className="flex flex-col items-end gap-2">
      <Button onClick={start} loading={working} disabled={working} leadingIcon={<FileDown size={16} aria-hidden="true" />}>
        {working ? 'Preparing report…' : 'Download attendance report (CSV)'}
      </Button>
      {error && (
        <p role="alert" className="text-xs text-danger-text">
          Couldn&apos;t download the report: {error}
        </p>
      )}
    </div>
  );
}

function incidentNote(live: ExamSessionLive, isAdmin: boolean): string {
  const parts = SEVERITY_ORDER.filter((s) => live.incidentTotals.bySeverity[s] > 0).map(
    (s) => `${live.incidentTotals.bySeverity[s]} ${SEVERITY_CHIP[s].label}`,
  );
  if (parts.length === 0) return isAdmin ? 'None reported' : 'None reported by you';
  return parts.join(' · ');
}

export interface CompletedSummaryPanelProps {
  session: ExamSessionDetail;
  isAdmin: boolean;
  /** Scrolls to the full incidents section. */
  onShowIncidents: () => void;
}

/**
 * Summary of a completed exam: when it ended, attendance KPIs, per-room attendance, the incidents recorded and the
 * session's status timeline, plus "Print seating plans" and (admin) the attendance report. Everything is read-only —
 * attendance is locked, and changing a record from the attendance section needs a written reason.
 */
export function CompletedSummaryPanel({ session, isAdmin, onShowIncidents }: CompletedSummaryPanelProps) {
  const liveQuery = useExamSessionLive(session.id);
  const print = useSessionPrintSheets(session);
  const live = liveQuery.data;

  if (liveQuery.isError) {
    return (
      <ErrorState title="Couldn't load the exam summary" description={mapError(liveQuery.error).description} onRetry={() => liveQuery.refetch()} />
    );
  }

  const completed = live?.lifecycle.filter((e) => e.status === 'COMPLETED').at(-1);
  const t = live?.totals;
  const presentPct = t && t.seated > 0 ? `${((t.present / t.seated) * 100).toFixed(1).replace(/\.0$/, '')}%` : '—';
  const marked = t ? t.present + t.absent + t.late + t.other : 0;
  const lateOther = t ? [t.late && `${t.late} late`, t.other && `${t.other} other`].filter(Boolean).join(' · ') : '';

  return (
    <section aria-label="Exam summary" className="flex flex-col gap-4" data-testid="completed-summary">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <span
            className="inline-flex items-center gap-1.5 rounded border border-success-border bg-success-bg px-2.5 py-1 text-xs font-medium text-success-text"
            data-testid="completed-at"
          >
            <CheckCircle2 size={14} aria-hidden="true" />
            {completed ? `Completed · ${dateTime(completed.at)}` : 'Completed'}
          </span>
          <span className="inline-flex items-center gap-1.5 rounded border border-border bg-neutral-100 px-2.5 py-1 text-xs font-medium text-text-muted">
            <Lock size={13} aria-hidden="true" />
            Read-only · attendance changes need a reason
          </span>
        </div>
        <div className="flex flex-wrap items-start gap-2">
          <PrintSeatingPlans
            session={session}
            sheets={print.sheets}
            label={`Print seating plans${print.sheets.length > 1 ? ` (${print.sheets.length})` : ''}`}
            size="md"
            disabled={print.loading}
          />
          {isAdmin && <AttendanceReportButton sessionId={session.id} />}
        </div>
      </div>

      {!live || !t ? (
        <SkeletonText lines={4} />
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5" data-testid="summary-kpis">
            <Kpi label="Present" value={presentPct} note={`${t.present} of ${t.seated} students`} tone={t.seated ? 'success' : 'text'} />
            <Kpi
              label="Absent"
              value={t.absent}
              note={`Across ${live.rooms.length} room${live.rooms.length === 1 ? '' : 's'}`}
              tone={t.absent ? 'danger' : 'text'}
            />
            <Kpi
              label="Not marked"
              value={t.unmarked}
              note={lateOther || (t.unmarked ? 'No record when the exam ended' : `All ${marked} students marked`)}
              tone={t.unmarked ? 'warning' : 'text'}
            />
            <Kpi label="Incidents" value={live.incidentTotals.total} note={incidentNote(live, isAdmin)} />
            <Kpi label="Rooms used" value={live.rooms.length} note={live.rooms.map(roomLabel).join(', ') || 'None'} />
          </div>

          <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_360px]">
            <div className="flex min-w-0 flex-col gap-4">
              <SectionCard
                title="Per-room attendance"
                aside={
                  <HeaderChip>
                    <Lock size={12} className="mr-1" aria-hidden="true" />
                    Locked
                  </HeaderChip>
                }
              >
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[520px] text-sm">
                    <thead>
                      <tr className="border-b border-border text-left text-2xs uppercase tracking-wide text-text-muted">
                        <th scope="col" className="py-2 pr-3 font-semibold">
                          Room
                        </th>
                        <th scope="col" className="py-2 pr-3 font-semibold">
                          Invigilator
                        </th>
                        <th scope="col" className="py-2 pr-3 font-semibold">
                          Present
                        </th>
                        <th scope="col" className="py-2 pr-3 font-semibold">
                          Absent
                        </th>
                        <th scope="col" className="py-2 font-semibold">
                          Not marked
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {live.rooms.map((room) => (
                        <tr key={room.roomId} className="border-b border-border last:border-0" data-testid="summary-room-row">
                          <th scope="row" className="py-2.5 pr-3 text-left tabular-nums font-semibold text-text">
                            {roomLabel(room)}
                          </th>
                          <td className="py-2.5 pr-3 text-text">{room.invigilators[0]?.name ?? <span className="text-text-muted">—</span>}</td>
                          <td className="py-2.5 pr-3 tabular-nums text-success-text">
                            {room.present} / {room.seated}
                          </td>
                          <td className={cn('py-2.5 pr-3 tabular-nums', room.absent ? 'text-danger-text' : 'text-text-muted')}>{room.absent}</td>
                          <td className={cn('py-2.5 tabular-nums', room.unmarked ? 'text-warning-text' : 'text-text-muted')}>{room.unmarked}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </SectionCard>

              <SectionCard
                title="Recorded incidents"
                aside={
                  live.incidentTotals.total > 0 ? (
                    <button type="button" onClick={onShowIncidents} className="text-sm font-medium text-primary-700 hover:underline">
                      View all ({live.incidentTotals.total})
                    </button>
                  ) : undefined
                }
              >
                {live.incidents.length === 0 ? (
                  <p className="py-2 text-sm text-text-muted">{isAdmin ? 'No incidents were reported.' : 'You reported no incidents.'}</p>
                ) : (
                  <ul className="flex flex-col gap-2">
                    {live.incidents.slice(0, RECENT_INCIDENTS).map((i) => (
                      <li
                        key={i.id}
                        className="flex flex-wrap items-center gap-2 rounded-lg border border-border bg-neutral-50 px-3 py-2"
                        data-testid="summary-incident"
                      >
                        <span className={cn('rounded px-1.5 py-0.5 text-2xs font-semibold', SEVERITY_CHIP[i.severity].className)}>
                          {SEVERITY_CHIP[i.severity].label}
                        </span>
                        <span className="text-sm font-medium text-text">{typeLabel(i.type)}</span>
                        <span className="tabular-nums text-xs text-text-muted">
                          {[i.studentLabel, [i.roomNumber, seatNameFromLabel(i.seatLabel)].filter(Boolean).join(' · ')].filter(Boolean).join(' · ')}
                        </span>
                        <span className={cn('ml-auto rounded px-1.5 py-0.5 text-2xs font-medium', STATUS_CHIP[i.status].className)}>
                          {STATUS_CHIP[i.status].label}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </SectionCard>
            </div>

            <SectionCard title="Session lifecycle" aside={<Lock size={16} className="text-text-muted" aria-label="Read-only" />}>
              {live.lifecycle.length === 0 ? (
                <p className="py-2 text-sm text-text-muted">No status changes recorded.</p>
              ) : (
                <ol className="flex flex-col" data-testid="summary-lifecycle">
                  {[...live.lifecycle].reverse().map((e, idx) => (
                    <li key={`${e.status}-${e.at}`} className="flex items-baseline justify-between gap-3 border-b border-border py-2 last:border-0">
                      <span className="min-w-0 text-sm text-text">
                        <span className={cn('font-semibold', idx === 0 && e.status === 'COMPLETED' && 'text-success-text')}>
                          {STATUS_LABEL[e.status] ?? e.status}
                        </span>
                        <span className="text-text-muted"> · {e.actorName}</span>
                      </span>
                      <span className="shrink-0 tabular-nums text-xs text-text-muted">{dateTime(e.at, false)}</span>
                    </li>
                  ))}
                </ol>
              )}
            </SectionCard>
          </div>
        </>
      )}
    </section>
  );
}
