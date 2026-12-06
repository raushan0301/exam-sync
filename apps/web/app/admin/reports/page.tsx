'use client';

import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Armchair, BarChart3, CheckCircle2, ClipboardCheck, Download, Info, Loader2, ShieldAlert, type LucideIcon } from 'lucide-react';
import { ErrorState, Skeleton } from '@/components/ui';
import { cn } from '@/components/ui/utils';
import { AdminPageHeader, Box, Chip, MonoTag, SearchField, StatusChip, shortDate, solidBtn, td, th, timeAgo } from '@/components/admin/AdminBits';
import { useCreateReport, downloadReportJob } from '@/lib/mutations/useReportMutations';
import { useReportJobs } from '@/lib/queries/useReportJobs';
import { useExamSessions } from '@/lib/queries/useExamSessions';
import { useIdentity } from '@/lib/identity/IdentityProvider';
import { useNow } from '@/lib/useNow';
import { mapError } from '@/lib/error-mapping';
import type { ReportFormat, ReportJobRow, ReportType } from '@/lib/queries/types';

const TYPES: { value: ReportType; label: string; hint: string; Icon: LucideIcon }[] = [
  { value: 'ATTENDANCE', label: 'Attendance', hint: 'Present / absent per student, room and quiz', Icon: ClipboardCheck },
  { value: 'SEATING_PLAN', label: 'Seating plan', hint: 'Every student’s room and seat', Icon: Armchair },
  { value: 'INCIDENT_REPORT', label: 'Incidents', hint: 'Reported incidents with severity and outcome', Icon: ShieldAlert },
  { value: 'ROOM_UTILIZATION', label: 'Room utilisation', hint: 'Seats used against capacity, per room', Icon: BarChart3 },
];
const SESSION_STATUS: Record<string, [string, 'neutral' | 'info' | 'warning' | 'success' | 'danger']> = {
  DRAFT: ['Draft', 'neutral'],
  ASSIGNING_STUDENTS: ['Assigning students', 'neutral'],
  ROOM_ALLOCATION: ['Room allocation', 'neutral'],
  SEATING_GENERATION: ['Seating', 'neutral'],
  READY_FOR_FINALIZATION: ['Ready', 'warning'],
  FINALIZED: ['Finalized', 'info'],
  NOTIFIED: ['Notified', 'info'],
  IN_PROGRESS: ['In progress', 'success'],
  COMPLETED: ['Completed', 'success'],
  CANCELLED: ['Cancelled', 'danger'],
};
const TYPE_LABEL = Object.fromEntries(TYPES.map((t) => [t.value, t.label])) as Record<ReportType, string>;

/** Screen 43 · Reports: request a report for an exam session; recent jobs update themselves while they run. */
export default function AdminReportsPage() {
  const qc = useQueryClient();
  const now = useNow(30_000);
  const { user } = useIdentity();
  const sessions = useExamSessions({ all: true });
  const jobs = useReportJobs(20);
  const [search, setSearch] = useState('');
  const [sessionId, setSessionId] = useState('');
  const [type, setType] = useState<ReportType>('ATTENDANCE');
  const [format, setFormat] = useState<ReportFormat>('CSV');
  const [retrying, setRetrying] = useState<string | null>(null);
  const [downloadError, setDownloadError] = useState<string | null>(null);
  const create = useCreateReport(type);
  // A retry re-runs the failed job's own type, which may differ from the one picked above.
  const retryAttendance = useCreateReport('ATTENDANCE');
  const retrySeating = useCreateReport('SEATING_PLAN');
  const retryIncidents = useCreateReport('INCIDENT_REPORT');
  const retryRooms = useCreateReport('ROOM_UTILIZATION');
  const retryBy: Record<ReportType, typeof create> = {
    ATTENDANCE: retryAttendance,
    SEATING_PLAN: retrySeating,
    INCIDENT_REPORT: retryIncidents,
    ROOM_UTILIZATION: retryRooms,
  };

  const all = sessions.data?.items ?? [];
  const q = search.trim().toLowerCase();
  const shown = (q ? all.filter((s) => s.name.toLowerCase().includes(q)) : all).slice(0, 50);
  const picked = all.find((s) => s.id === sessionId);

  async function generate() {
    if (!sessionId) return;
    try {
      await create.mutateAsync({ exam_session_id: sessionId, format });
    } catch {
      return; // shown under the form
    }
    await qc.invalidateQueries({ queryKey: ['report-jobs'] });
  }
  async function retry(job: ReportJobRow) {
    setRetrying(job.id);
    try {
      await retryBy[job.reportType].mutateAsync({ exam_session_id: job.examSessionId, format: job.format });
      await qc.invalidateQueries({ queryKey: ['report-jobs'] });
    } catch {
      setDownloadError('The report could not be requested again. Try again in a moment.');
    } finally {
      setRetrying(null);
    }
  }
  async function download(job: ReportJobRow) {
    setDownloadError(null);
    try {
      await downloadReportJob(job.id);
    } catch {
      setDownloadError('That file could not be downloaded. Try again, or generate the report again.');
    }
  }

  return (
    <div className="mx-auto flex w-full max-w-[1400px] flex-col gap-5">
      <AdminPageHeader title="Reports" subtitle="Attendance, seating, incident and room reports for an exam session." />

      <p className="flex items-start gap-2 rounded-lg border border-info-text/20 bg-info-bg px-4 py-3 text-sm text-info-text">
        <Info size={16} className="mt-0.5 shrink-0" aria-hidden="true" />A report can take a little while to build. It appears under Recent reports,
        with a Download link once it is ready.
      </p>

      <Box>
        <div className="border-b border-border px-5 py-4">
          <h2 className="text-base font-semibold text-text">New report</h2>
        </div>
        <div className="grid gap-6 p-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)]">
          <div className="min-w-0">
            <p className="mb-2 text-sm font-medium text-text">Exam session</p>
            <SearchField value={search} onChange={setSearch} label="Search exam sessions" placeholder="Search sessions" />
            <div role="radiogroup" aria-label="Exam session" className="mt-2 max-h-[264px] overflow-y-auto rounded-md border border-border">
              {sessions.isLoading ? (
                <div className="flex flex-col gap-2 p-3">
                  <Skeleton className="h-9 w-full" />
                  <Skeleton className="h-9 w-full" />
                </div>
              ) : sessions.isError ? (
                <p className="px-3 py-4 text-sm text-danger-text">Couldn&apos;t load exam sessions.</p>
              ) : shown.length === 0 ? (
                <p className="px-3 py-4 text-sm text-text-muted">No exam sessions match.</p>
              ) : (
                shown.map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    role="radio"
                    aria-checked={s.id === sessionId}
                    onClick={() => setSessionId(s.id)}
                    className={cn(
                      'flex w-full items-center gap-3 border-b border-border px-3 py-2.5 text-left last:border-b-0',
                      s.id === sessionId ? 'bg-primary-50' : 'hover:bg-neutral-50',
                    )}
                  >
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium text-text">{s.name}</span>
                      <span className="text-xs text-text-muted">{shortDate(s.sessionDate)}</span>
                    </span>
                    <Chip tone={SESSION_STATUS[s.status]?.[1] ?? 'neutral'}>{SESSION_STATUS[s.status]?.[0] ?? s.status}</Chip>
                  </button>
                ))
              )}
            </div>
          </div>

          <div className="flex min-w-0 flex-col gap-4">
            <div>
              <p className="mb-2 text-sm font-medium text-text">Report</p>
              <div role="radiogroup" aria-label="Report type" className="grid gap-2 sm:grid-cols-2">
                {TYPES.map(({ value, label, hint, Icon }) => {
                  const on = value === type;
                  return (
                    <button
                      key={value}
                      type="button"
                      role="radio"
                      aria-checked={on}
                      onClick={() => setType(value)}
                      className={cn(
                        'flex items-start gap-3 rounded-lg border p-3 text-left transition-colors',
                        on ? 'border-primary-800 bg-primary-50 ring-1 ring-primary-800' : 'border-border hover:bg-neutral-50',
                      )}
                    >
                      <span
                        className={cn(
                          'flex h-9 w-9 shrink-0 items-center justify-center rounded-md',
                          on ? 'bg-primary-900 text-white' : 'bg-neutral-100 text-text-muted',
                        )}
                      >
                        <Icon size={18} aria-hidden="true" />
                      </span>
                      <span className="min-w-0">
                        <span className="block text-sm font-semibold text-text">{label}</span>
                        <span className="block text-xs text-text-muted">{hint}</span>
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
            <div className="flex flex-wrap items-end justify-between gap-3">
              <div>
                <p className="mb-2 text-sm font-medium text-text">Format</p>
                <div className="flex rounded-md border border-border bg-neutral-50 p-0.5" role="group" aria-label="Format">
                  {(['CSV', 'EXCEL'] as const).map((f) => (
                    <button
                      key={f}
                      type="button"
                      aria-pressed={format === f}
                      onClick={() => setFormat(f)}
                      className={cn(
                        'h-8 rounded px-4 text-sm',
                        format === f ? 'bg-surface font-semibold text-text shadow-sm' : 'text-text-muted hover:text-text',
                      )}
                    >
                      {f === 'CSV' ? 'CSV' : 'Excel'}
                    </button>
                  ))}
                </div>
              </div>
              <button type="button" className={solidBtn} disabled={!sessionId || create.isPending} onClick={generate}>
                {create.isPending ? 'Requesting…' : 'Generate report'}
              </button>
            </div>
            <p className="text-sm text-text-muted">
              {picked ? (
                <>
                  {TYPE_LABEL[type]} report for <strong className="text-text">{picked.name}</strong> as {format === 'CSV' ? 'CSV' : 'Excel'}.
                </>
              ) : (
                'Pick an exam session to generate a report.'
              )}
            </p>
            {create.isError && (
              <p role="alert" className="rounded-md bg-danger-bg px-3 py-2.5 text-sm text-danger-text">
                {mapError(create.error).description}
              </p>
            )}
          </div>
        </div>
      </Box>

      <Box testId="recent-reports">
        <div className="flex items-baseline justify-between gap-2 border-b border-border px-5 py-4">
          <h2 className="text-base font-semibold text-text">Recent reports</h2>
          <span className="text-xs text-text-muted">Updates on its own while a report is generating</span>
        </div>
        {downloadError && (
          <p role="alert" className="mx-5 mt-4 rounded-md bg-danger-bg px-3 py-2.5 text-sm text-danger-text">
            {downloadError}
          </p>
        )}
        {jobs.isLoading ? (
          <div className="flex flex-col gap-2 p-5">
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-10 w-full" />
          </div>
        ) : jobs.isError ? (
          <div className="p-5">
            <ErrorState title="Couldn't load recent reports" description={mapError(jobs.error).description} onRetry={() => jobs.refetch()} />
          </div>
        ) : (jobs.data ?? []).length === 0 ? (
          <p className="px-5 py-12 text-center text-sm text-text-muted">No reports yet. Generated reports show up here.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[860px]">
              <thead className="bg-neutral-50">
                <tr className="border-b border-border">
                  <th className={th}>Report</th>
                  <th className={th}>Session</th>
                  <th className={th}>Format</th>
                  <th className={th}>Requested by</th>
                  <th className={th}>Requested</th>
                  <th className={th}>Status</th>
                </tr>
              </thead>
              <tbody>
                {(jobs.data ?? []).map((j) => (
                  <tr key={j.id} className="border-b border-border align-top last:border-b-0">
                    <td className={cn(td, 'font-medium')}>{TYPE_LABEL[j.reportType]}</td>
                    <td className={cn(td, 'max-w-[260px] truncate')}>{j.examSessionName}</td>
                    <td className={td}>
                      <MonoTag>{j.format === 'CSV' ? 'CSV' : 'XLSX'}</MonoTag>
                    </td>
                    <td className={cn(td, 'text-text-muted')}>
                      {user?.id === j.requestedByAdminId ? `${j.requestedByEmail} (You)` : j.requestedByEmail}
                    </td>
                    <td className={cn(td, 'whitespace-nowrap text-text-muted')} title={new Date(j.createdAt).toLocaleString('en-IN')}>
                      {timeAgo(j.createdAt, now)}
                    </td>
                    <td className={td}>
                      <JobStatus job={j} onDownload={() => download(j)} onRetry={() => retry(j)} retrying={retrying === j.id} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Box>
    </div>
  );
}

function JobStatus({ job, onDownload, onRetry, retrying }: { job: ReportJobRow; onDownload: () => void; onRetry: () => void; retrying: boolean }) {
  if (job.status === 'PENDING' || job.status === 'RUNNING')
    return (
      <span className="inline-flex items-center gap-1.5 rounded bg-info-bg px-2 py-0.5 text-xs font-semibold text-info-text">
        <Loader2 size={12} className="animate-spin" aria-hidden="true" />
        {job.status === 'PENDING' ? 'Queued' : 'Generating'}
      </span>
    );
  if (job.status === 'COMPLETED')
    return (
      <span className="flex flex-wrap items-center gap-3">
        <span className="inline-flex items-center gap-1 rounded bg-success-bg px-2 py-0.5 text-xs font-semibold text-success-text">
          <CheckCircle2 size={12} aria-hidden="true" /> Ready
        </span>
        <button type="button" onClick={onDownload} className="inline-flex items-center gap-1 text-sm font-semibold text-primary-800 hover:underline">
          <Download size={14} aria-hidden="true" /> Download
        </button>
      </span>
    );
  return (
    <div className="flex max-w-[320px] flex-col gap-1">
      <span className="flex flex-wrap items-center gap-3">
        <StatusChip status="REJECTED" label="Failed" />
        <button
          type="button"
          onClick={onRetry}
          disabled={retrying}
          className="text-sm font-semibold text-primary-800 hover:underline disabled:opacity-50"
        >
          {retrying ? 'Retrying…' : 'Retry'}
        </button>
      </span>
      {job.errorMessage && <span className="text-xs text-danger-text">{job.errorMessage}</span>}
    </div>
  );
}
