'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { AlertTriangle, ArrowLeft, FilterX, Lock, Paperclip, Search as SearchIcon, X } from 'lucide-react';
import { ErrorState, IconButton, Pagination, SkeletonText, StatusBadge, cn } from '@/components/ui';
import { useIncidentHistory, useIncidents } from '@/lib/queries/useIncidents';
import type { Incident, IncidentHistoryEntry, IncidentStatus } from '@/lib/queries/types';
import { INCIDENT_TYPE_OPTIONS, SEVERITY_OPTIONS } from '@/components/incident/IncidentForm';
import { IncidentSeatHighlight } from '@/components/incident/IncidentSeatHighlight';
import { seatNameFromLabel } from '@/lib/seat-name';

const STATUS_OPTIONS: { value: IncidentStatus; label: string }[] = [
  { value: 'OPEN', label: 'Open' },
  { value: 'UNDER_REVIEW', label: 'Under review' },
  { value: 'ESCALATED', label: 'Escalated' },
  { value: 'RESOLVED', label: 'Resolved' },
  { value: 'DISMISSED', label: 'Dismissed' },
];

const STATUS_DOT: Record<string, string> = {
  OPEN: 'bg-danger-text',
  UNDER_REVIEW: 'bg-info-text',
  ESCALATED: 'bg-warning-text',
  RESOLVED: 'bg-success-text',
  DISMISSED: 'bg-text-subtle',
};

const PAGE_SIZE = 25;

const typeLabel = (type: string) => INCIDENT_TYPE_OPTIONS.find((o) => o.value === type)?.label ?? type;
const statusLabel = (status: string) => STATUS_OPTIONS.find((o) => o.value === status)?.label ?? status;

function stamp(iso: string): string {
  const d = new Date(iso);
  return `${d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short' })} · ${d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}`;
}

/** "Aarav Mehta (CS24-018)" → name + roll, as the list API labels students. */
function splitStudent(label: string | null): { name: string; roll: string | null } | null {
  if (!label) return null;
  const m = /^(.*) \(([^)]+)\)$/.exec(label);
  return m ? { name: m[1], roll: m[2] } : { name: label, roll: null };
}

function placeLine(i: Incident): string | null {
  const parts = [i.roomNumber, seatNameFromLabel(i.seatLabel)].filter(Boolean);
  return parts.length ? parts.join(' · ') : null;
}

function isThisMonth(iso: string | null | undefined): boolean {
  if (!iso) return false;
  const d = new Date(iso);
  const now = new Date();
  return d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth();
}

function FilterSelect({
  label,
  value,
  onChange,
  options,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  options: { value: string; label: string }[];
}) {
  return (
    <select
      aria-label={label}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className="h-9 rounded-md border border-border bg-surface pl-3 pr-8 text-sm text-text focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-500"
    >
      <option value="">{label}: All</option>
      {options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  );
}

function SeverityChip({ severity }: { severity: string }) {
  const opt = SEVERITY_OPTIONS.find((o) => o.value === severity);
  return (
    <span className={cn('inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-xs font-medium', opt?.classes)}>
      <AlertTriangle size={12} aria-hidden="true" />
      {opt?.label ?? severity}
    </span>
  );
}

const HISTORY_LABEL: Record<string, string> = {
  CREATE: 'Open',
  INVESTIGATE: 'Under review',
  ESCALATE: 'Escalated',
  RESOLVE: 'Resolved',
  DISMISS: 'Dismissed',
};

function Timeline({ incident }: { incident: Incident }) {
  const history = useIncidentHistory(incident.id);
  if (history.isLoading) return <SkeletonText lines={3} />;
  if (history.isError) {
    return <ErrorState title="Couldn't load the status timeline" onRetry={() => history.refetch()} />;
  }
  const rows: IncidentHistoryEntry[] = [...(history.data ?? [])].reverse();
  if (rows.length === 0) return <p className="text-sm text-text-muted">No status changes yet.</p>;
  return (
    <ol className="flex flex-col gap-3" data-testid="incident-timeline">
      {rows.map((h) => (
        <li key={h.id} className="flex gap-3">
          <span className={cn('mt-1.5 h-2 w-2 shrink-0 rounded-full', STATUS_DOT[h.newStatus] ?? 'bg-text-subtle')} aria-hidden="true" />
          <div className="min-w-0 text-sm">
            <p className="text-text">
              <span className="font-semibold">{HISTORY_LABEL[h.action] ?? statusLabel(h.newStatus)}</span>
              <span className="font-mono text-xs text-text-muted"> · {stamp(h.createdAt)}</span>
            </p>
            <p className="text-xs text-text-muted">
              {h.action === 'CREATE' ? `Reported by you during ${incident.examSessionName}.` : 'Updated by an administrator.'}
            </p>
            {(h.notes || h.resolution) && <p className="mt-1 text-xs text-text">&ldquo;{h.resolution ?? h.notes}&rdquo;</p>}
          </div>
        </li>
      ))}
    </ol>
  );
}

function attachmentNames(meta: Record<string, unknown> | null | undefined): string[] {
  if (!meta) return [];
  const list = (meta.files ?? meta.attachments) as unknown;
  if (!Array.isArray(list)) return [];
  return list
    .map((f) =>
      typeof f === 'string'
        ? f
        : typeof f === 'object' && f
          ? String((f as Record<string, unknown>).name ?? (f as Record<string, unknown>).filename ?? '')
          : '',
    )
    .filter(Boolean);
}

function DetailPanel({ incident, onClose }: { incident: Incident; onClose: () => void }) {
  const student = splitStudent(incident.studentLabel);
  const files = attachmentNames(incident.evidenceMetadata);
  return (
    <aside
      aria-label="Incident detail"
      data-testid="incident-detail"
      className="flex flex-col gap-5 rounded-lg border border-border bg-surface p-5 xl:sticky xl:top-4 xl:max-h-[calc(100vh-2rem)] xl:overflow-y-auto"
    >
      <div className="flex items-start gap-2">
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
          <SeverityChip severity={incident.severity} />
          <h2 className="text-lg font-semibold text-text">{typeLabel(incident.incidentType)}</h2>
          <StatusBadge status={incident.status} />
        </div>
        <IconButton icon={<X size={16} />} aria-label="Close incident detail" size="sm" onClick={onClose} />
      </div>

      <p className="flex items-center gap-2 rounded-md border border-border bg-neutral-50 px-3 py-2 text-xs text-text-muted">
        <Lock size={14} aria-hidden="true" />
        Status is managed by an administrator. You&apos;ll see updates here once they review it.
      </p>

      <section>
        <h3 className="text-xs font-semibold uppercase tracking-wide text-text-muted">Description</h3>
        <p className="mt-1 whitespace-pre-line text-sm text-text">{incident.description}</p>
        <p className="mt-1 text-xs text-text-muted">
          Reported{incident.reportedByName ? ` by ${incident.reportedByName}` : ''} · {stamp(incident.createdAt)}
        </p>
      </section>

      {(student || incident.roomId) && (
        <section className="rounded-lg border border-border bg-neutral-50 p-3">
          <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
            <div className="min-w-0">
              <p className="text-sm font-semibold text-text">{student?.name ?? 'No student named'}</p>
              <p className="font-mono text-xs text-text-muted">{[student?.roll, incident.examSessionName].filter(Boolean).join(' · ')}</p>
            </div>
            {placeLine(incident) && (
              <span className="rounded bg-danger-text px-2 py-0.5 font-mono text-xs font-semibold text-white">{placeLine(incident)}</span>
            )}
          </div>
          {incident.roomId && incident.seatId ? (
            <IncidentSeatHighlight roomId={incident.roomId} seatId={incident.seatId} studentLabel={incident.studentLabel} />
          ) : (
            <p className="text-xs text-text-muted">No seat was recorded with this report.</p>
          )}
        </section>
      )}

      {incident.quizTitle && (
        <section>
          <h3 className="text-xs font-semibold uppercase tracking-wide text-text-muted">Quiz</h3>
          <p className="mt-1 text-sm text-text">{incident.quizTitle}</p>
        </section>
      )}

      <section>
        <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-text-muted">Status timeline</h3>
        <Timeline incident={incident} />
      </section>

      {files.length > 0 && (
        <section>
          <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-text-muted">Attachments</h3>
          <ul className="flex flex-wrap gap-2">
            {files.map((f) => (
              <li key={f} className="inline-flex items-center gap-1.5 rounded-md border border-border px-2 py-1 font-mono text-xs text-text">
                <Paperclip size={12} aria-hidden="true" />
                {f}
              </li>
            ))}
          </ul>
        </section>
      )}
    </aside>
  );
}

/**
 * FACULTY "My Reported Incidents" (screen 22) — GET /incidents self-scopes server-side to incidents this faculty
 * reported. Status filters, KPIs and search are client-side over the full list. The detail panel is read-only: status
 * changes belong to admins; the reporter may read the status timeline (GET /incidents/:id/history).
 */
export default function FacultyIncidentsPage() {
  const [status, setStatus] = useState('');
  const [severity, setSeverity] = useState('');
  const [session, setSession] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const { data, isLoading, isError, refetch } = useIncidents({ all: true });
  const all = useMemo(() => data?.items ?? [], [data]);

  const sessions = useMemo(() => {
    const seen = new Map<string, string>();
    for (const i of all) seen.set(i.examSessionId, i.examSessionName);
    return [...seen].map(([value, label]) => ({ value, label }));
  }, [all]);

  const kpis = [
    { key: 'OPEN', label: 'Open', count: all.filter((i) => i.status === 'OPEN').length },
    { key: 'UNDER_REVIEW', label: 'Under review', count: all.filter((i) => i.status === 'UNDER_REVIEW').length },
    { key: 'ESCALATED', label: 'Escalated', count: all.filter((i) => i.status === 'ESCALATED').length },
    {
      key: 'RESOLVED',
      label: 'Resolved this month',
      count: all.filter((i) => i.status === 'RESOLVED' && isThisMonth(i.resolvedAt ?? i.createdAt)).length,
    },
  ];

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return all.filter(
      (i) =>
        (!status || i.status === status) &&
        (!severity || i.severity === severity) &&
        (!session || i.examSessionId === session) &&
        (!q || [i.studentLabel, i.description, typeLabel(i.incidentType)].some((s) => s?.toLowerCase().includes(q))),
    );
  }, [all, status, severity, session, search]);

  const pageCount = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const current = Math.min(page, pageCount);
  const rows = filtered.slice((current - 1) * PAGE_SIZE, current * PAGE_SIZE);
  const selected = all.find((i) => i.id === selectedId) ?? null;
  const filtersOn = !!(status || severity || session || search);

  function clearFilters() {
    setStatus('');
    setSeverity('');
    setSession('');
    setSearch('');
    setPage(1);
  }

  return (
    <div className="flex flex-col gap-5">
      <header className="flex flex-wrap items-end justify-between gap-3 border-b border-border pb-4">
        <div>
          <Link href="/faculty/dashboard" className="inline-flex items-center gap-1 text-xs font-medium text-text-muted hover:text-text">
            <ArrowLeft size={14} aria-hidden="true" />
            Dashboard
          </Link>
          <h1 className="mt-1 text-xl font-semibold text-text">My Reported Incidents</h1>
          <p className="text-sm text-text-muted">Incidents you&apos;ve reported across your invigilation duties.</p>
        </div>
        <Link
          href="/faculty/incidents/new"
          className="inline-flex h-9 items-center gap-1.5 rounded-md bg-primary-600 px-3 text-sm font-medium text-white hover:bg-primary-700"
        >
          <AlertTriangle size={16} aria-hidden="true" />
          Report incident
        </Link>
      </header>

      <div className="flex flex-wrap gap-2" aria-label="Incident counts">
        {kpis.map((k) => (
          <button
            key={k.key}
            type="button"
            data-testid="incident-kpi"
            aria-pressed={status === k.key}
            onClick={() => {
              setStatus(status === k.key ? '' : k.key);
              setPage(1);
            }}
            className={cn(
              'inline-flex h-9 items-center gap-2 rounded-md border bg-surface px-3 text-sm',
              status === k.key ? 'border-primary-500 ring-1 ring-primary-500' : 'border-border hover:bg-neutral-50',
            )}
          >
            <span className={cn('h-2 w-2 rounded-full', STATUS_DOT[k.key])} aria-hidden="true" />
            <span className="font-semibold text-text">{k.count}</span>
            <span className="text-text-muted">{k.label}</span>
          </button>
        ))}
      </div>

      <div className={cn('grid items-start gap-5', selected && 'xl:grid-cols-[minmax(0,1fr)_480px]')}>
        <div className="flex min-w-0 flex-col gap-4">
          <div className="rounded-lg border border-border bg-surface">
            <div className="flex flex-col gap-3 border-b border-border p-4">
              <label className="relative max-w-sm">
                <span className="sr-only">Search incidents</span>
                <SearchIcon size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-text-subtle" aria-hidden="true" />
                <input
                  type="search"
                  value={search}
                  onChange={(e) => {
                    setSearch(e.target.value);
                    setPage(1);
                  }}
                  placeholder="Search student, roll no, or description"
                  className="h-9 w-full rounded-md border border-border bg-surface pl-9 pr-3 text-sm text-text placeholder:text-text-subtle focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-500"
                />
              </label>
              <div className="flex flex-wrap items-center gap-2">
                <FilterSelect label="Status" value={status} onChange={(v) => (setStatus(v), setPage(1))} options={STATUS_OPTIONS} />
                <FilterSelect
                  label="Severity"
                  value={severity}
                  onChange={(v) => (setSeverity(v), setPage(1))}
                  options={SEVERITY_OPTIONS.map((o) => ({ value: o.value, label: o.label }))}
                />
                <FilterSelect label="Session" value={session} onChange={(v) => (setSession(v), setPage(1))} options={sessions} />
                {filtersOn && (
                  <button
                    type="button"
                    onClick={clearFilters}
                    className="inline-flex h-9 items-center gap-1 px-2 text-sm font-medium text-primary-700 hover:underline"
                  >
                    <FilterX size={14} aria-hidden="true" />
                    Clear filters
                  </button>
                )}
              </div>
            </div>

            {isLoading ? (
              <div className="p-4">
                <SkeletonText lines={5} />
              </div>
            ) : isError ? (
              <div className="p-4">
                <ErrorState title="Couldn't load your incidents" onRetry={() => refetch()} />
              </div>
            ) : all.length === 0 ? (
              <div className="flex flex-col items-center gap-2 px-6 py-12 text-center" data-testid="incidents-empty">
                <span className="flex h-10 w-10 items-center justify-center rounded-full bg-neutral-100 text-text-muted">
                  <AlertTriangle size={18} aria-hidden="true" />
                </span>
                <p className="font-semibold text-text">No incidents reported — incidents you report during an exam appear here.</p>
                <p className="text-sm text-text-muted">Report seating, medical or conduct issues from the live room monitor or this page.</p>
                <Link href="/faculty/incidents/new" className="mt-2 text-sm font-medium text-primary-700 hover:underline">
                  Report incident
                </Link>
              </div>
            ) : filtered.length === 0 ? (
              <div className="flex flex-col items-center gap-2 px-6 py-10 text-center" data-testid="incidents-filtered-empty">
                <p className="font-semibold text-text">No incidents match these filters.</p>
                <button type="button" onClick={clearFilters} className="text-sm font-medium text-primary-700 hover:underline">
                  Clear filters
                </button>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[820px] text-sm">
                  <thead>
                    <tr className="border-b border-border bg-neutral-50 text-left text-xs font-semibold uppercase tracking-wide text-text-muted">
                      <th className="px-4 py-3">Severity</th>
                      <th className="px-4 py-3">Type</th>
                      <th className="px-4 py-3">Student</th>
                      <th className="px-4 py-3">Session · Room · Seat</th>
                      <th className="px-4 py-3">Reported</th>
                      <th className="px-4 py-3">Status</th>
                      <th className="px-4 py-3">Description</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((i) => {
                      const s = splitStudent(i.studentLabel);
                      const active = i.id === selectedId;
                      return (
                        <tr
                          key={i.id}
                          data-testid="incident-row"
                          aria-selected={active}
                          tabIndex={0}
                          onClick={() => setSelectedId(i.id)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault();
                              setSelectedId(i.id);
                            }
                          }}
                          className={cn(
                            'cursor-pointer border-b border-border last:border-0 focus:outline-none focus-visible:bg-primary-50',
                            active ? 'bg-primary-50' : 'hover:bg-neutral-50',
                          )}
                        >
                          <td className="px-4 py-3 align-top">
                            <SeverityChip severity={i.severity} />
                          </td>
                          <td className="px-4 py-3 align-top font-semibold text-text">{typeLabel(i.incidentType)}</td>
                          <td className="px-4 py-3 align-top">
                            {s ? (
                              <>
                                <p className="text-text">{s.name}</p>
                                {s.roll && <p className="font-mono text-xs text-text-muted">{s.roll}</p>}
                              </>
                            ) : (
                              <span className="text-text-subtle">—</span>
                            )}
                          </td>
                          <td className="px-4 py-3 align-top">
                            <p className="text-text">{i.examSessionName}</p>
                            {placeLine(i) && <p className="font-mono text-xs text-text-muted">{placeLine(i)}</p>}
                          </td>
                          <td className="px-4 py-3 align-top font-mono text-text-muted">{stamp(i.createdAt)}</td>
                          <td className="px-4 py-3 align-top">
                            <StatusBadge status={i.status} />
                          </td>
                          <td className="max-w-[260px] px-4 py-3 align-top text-text-muted">
                            <span className="line-clamp-2">{i.description}</span>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
          {filtered.length > PAGE_SIZE && (
            <Pagination hasPrev={current > 1} hasNext={current < pageCount} onPrev={() => setPage(current - 1)} onNext={() => setPage(current + 1)} />
          )}
        </div>

        {selected && <DetailPanel incident={selected} onClose={() => setSelectedId(null)} />}
      </div>
    </div>
  );
}
