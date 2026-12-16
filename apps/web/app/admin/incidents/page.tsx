'use client';

import { useState } from 'react';
import { AlertTriangle, Check, CircleDot, Search } from 'lucide-react';
import { Alert, Button, ErrorState, Modal, Skeleton, Textarea } from '@/components/ui';
import { cn } from '@/components/ui/utils';
import {
  AdminPageHeader,
  Avatar,
  Box,
  Facts,
  FilterPill,
  FilterSelect,
  Label,
  MonoTag,
  Pager,
  Panel,
  SearchField,
  SeverityChip,
  SplitView,
  StatusChip,
  longDate,
  td,
  th,
  timeAgo,
  useDebouncedValue,
  useOpenParam,
} from '@/components/admin/AdminBits';
import { useCursorPager } from '@/components/data-table/useCursorPager';
import { IncidentSeatHighlight } from '@/components/incident/IncidentSeatHighlight';
import { INCIDENT_TYPE_OPTIONS, SEVERITY_OPTIONS } from '@/components/incident/IncidentForm';
import { useIncident, useIncidentCounts, useIncidentHistory, useIncidents } from '@/lib/queries/useIncidents';
import { useExamSessions } from '@/lib/queries/useExamSessions';
import { useUpdateIncidentStatus } from '@/lib/mutations/useIncidentMutations';
import { mapError } from '@/lib/error-mapping';
import { actionRequiresResolution, getAvailableActionsForStatus, INCIDENT_ACTION_LABELS } from '@/lib/incident-workflow';
import { useNow } from '@/lib/useNow';
import type { Incident, IncidentAction, IncidentSeverity, IncidentStatus } from '@/lib/queries/types';
import { seatNameFromLabel } from '@/lib/seat-name';

const STATUS_LABEL: Record<IncidentStatus, string> = {
  OPEN: 'Open',
  UNDER_REVIEW: 'Under review',
  ESCALATED: 'Escalated',
  RESOLVED: 'Resolved',
  DISMISSED: 'Dismissed',
};

const typeLabel = (t: string) => INCIDENT_TYPE_OPTIONS.find((o) => o.value === t)?.label ?? t.replace(/_/g, ' ').toLowerCase();
/** Short, stable reference for an incident ("INC-3F9A"), taken from its id. */
const incRef = (id: string) => `INC-${id.replace(/-/g, '').slice(0, 4).toUpperCase()}`;
const studentName = (i: Incident) => i.studentLabel?.replace(/\s*\([^)]*\)$/, '') ?? null;
const rollNo = (i: Incident) => i.studentLabel?.match(/\(([^)]*)\)$/)?.[1] ?? null;
const roomSeat = (i: Incident) => [i.roomNumber, seatNameFromLabel(i.seatLabel)].filter(Boolean).join(' · ') || null;

function stamp(iso: string) {
  return new Date(iso).toLocaleString('en-IN', {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    timeZone: 'Asia/Kolkata',
  });
}

function Timeline({ incident }: { incident: Incident }) {
  const { data, isLoading } = useIncidentHistory(incident.id);
  if (isLoading) return <Skeleton className="h-16 w-full" />;
  const rows = data ?? [];
  if (rows.length === 0) return <p className="text-sm text-text-muted">No history yet.</p>;
  return (
    <ol className="relative flex flex-col gap-4 border-l border-border pl-5" data-testid="incident-timeline">
      {rows.map((h, idx) => {
        const last = idx === rows.length - 1;
        return (
          <li key={h.id} className="relative">
            <span
              aria-hidden="true"
              className={cn(
                'absolute -left-[27px] top-0.5 flex h-3.5 w-3.5 items-center justify-center rounded-full border-2 bg-surface',
                last ? 'border-primary-800 bg-primary-800' : 'border-border',
              )}
            />
            <p className="text-sm font-semibold text-text">{h.action === 'CREATE' ? 'Reported' : STATUS_LABEL[h.newStatus]}</p>
            <p className="tabular-nums text-xs text-text-muted">{stamp(h.createdAt)}</p>
            {h.action === 'CREATE' && incident.reportedByName && <p className="mt-0.5 text-xs text-text-muted">by {incident.reportedByName}</p>}
            {h.resolution && <p className="mt-1 text-sm text-text">{h.resolution}</p>}
            {h.notes && <p className="mt-1 text-sm text-text-muted">{h.notes}</p>}
          </li>
        );
      })}
    </ol>
  );
}

function IncidentPanel({ id, fallback, onClose }: { id: string; fallback: Incident | null; onClose: () => void }) {
  const query = useIncident(id);
  const incident = query.data ?? fallback;
  const update = useUpdateIncidentStatus(id);
  const [pending, setPending] = useState<IncidentAction | null>(null);
  const [resolution, setResolution] = useState('');
  const [notes, setNotes] = useState('');
  const [formError, setFormError] = useState<string | null>(null);

  if (!incident) {
    return (
      <Panel label="Incident" onClose={onClose} header={<p className="text-sm text-text-muted">Incident</p>}>
        {query.isError ? (
          <ErrorState title="Couldn't load this incident" description={mapError(query.error).description} onRetry={() => query.refetch()} />
        ) : (
          <Skeleton className="h-40 w-full" />
        )}
      </Panel>
    );
  }

  const actions = getAvailableActionsForStatus(incident.status);
  const open = (a: IncidentAction) => {
    setPending(a);
    setResolution('');
    setNotes('');
    setFormError(null);
  };
  async function confirm() {
    if (!pending) return;
    const needs = actionRequiresResolution(pending);
    if (needs && !resolution.trim()) return setFormError('Write how this was settled.');
    try {
      await update.mutateAsync({ action: pending, resolution: needs ? resolution.trim() : undefined, notes: notes.trim() || undefined });
      setPending(null);
    } catch (err) {
      setFormError(mapError(err).description);
    }
  }
  const destructive = pending === 'DISMISS' || pending === 'ESCALATE';

  return (
    <Panel
      label={`Incident ${incRef(incident.id)}`}
      onClose={onClose}
      header={
        <div className="flex flex-col gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className="tabular-nums text-sm font-semibold text-text">{incRef(incident.id)}</span>
            <SeverityChip severity={incident.severity} />
            <StatusChip status={incident.status} label={STATUS_LABEL[incident.status]} />
          </div>
          <h2 className="text-xl font-semibold text-text">{typeLabel(incident.incidentType)}</h2>
          <p className="text-sm text-text-muted">
            {incident.examSessionName}
            {incident.roomNumber ? ` · Room ${incident.roomNumber}` : ''}
          </p>
        </div>
      }
      footer={
        actions.length > 0 ? (
          <div className="flex flex-wrap justify-end gap-2" data-testid="incident-actions">
            {actions.map((a) => (
              <Button
                key={a}
                variant={a === 'RESOLVE' || a === 'INVESTIGATE' ? 'primary' : a === 'ESCALATE' ? 'destructive' : 'secondary'}
                onClick={() => open(a)}
              >
                {INCIDENT_ACTION_LABELS[a]}
              </Button>
            ))}
          </div>
        ) : undefined
      }
    >
      <div className="flex flex-col gap-6">
        <section>
          <Label>What happened</Label>
          <p className="mt-2 whitespace-pre-line text-sm leading-relaxed text-text">{incident.description}</p>
        </section>

        {incident.studentLabel && (
          <section className="rounded-lg border border-border p-4" data-testid="incident-student">
            <div className="flex items-center gap-3">
              <Avatar name={studentName(incident)} />
              <div className="min-w-0">
                <p className="truncate text-sm font-semibold text-text">{studentName(incident)}</p>
                <p className="font-mono text-xs text-text-muted">{rollNo(incident)}</p>
              </div>
              {roomSeat(incident) && <MonoTag className="ml-auto">{roomSeat(incident)}</MonoTag>}
            </div>
            {incident.roomId && incident.seatId && (
              <div className="mt-4 overflow-x-auto">
                <IncidentSeatHighlight roomId={incident.roomId} seatId={incident.seatId} studentLabel={incident.studentLabel} />
              </div>
            )}
          </section>
        )}

        <Facts
          items={[
            { label: 'Reported by', value: incident.reportedByName ?? '—' },
            { label: 'Reported', value: <span className="tabular-nums">{stamp(incident.createdAt)}</span> },
            { label: 'Quiz', value: incident.quizTitle ?? '—' },
            { label: 'Room', value: incident.roomLabel ?? '—' },
          ]}
        />

        {incident.resolution && (
          <section className="rounded-lg border border-success-border bg-success-bg p-4">
            <p className="flex items-center gap-1.5 text-sm font-semibold text-success-text">
              <Check size={15} aria-hidden="true" /> {incident.status === 'DISMISSED' ? 'Dismissed' : 'Resolved'}
              {incident.resolvedAt ? ` · ${longDate(incident.resolvedAt)}` : ''}
            </p>
            <p className="mt-1 text-sm text-text">{incident.resolution}</p>
          </section>
        )}

        <section>
          <Label>Status timeline</Label>
          <div className="mt-3 pl-2">
            <Timeline incident={incident} />
          </div>
        </section>
      </div>

      {pending && (
        <Modal
          open
          onOpenChange={(o) => !o && setPending(null)}
          title={`${INCIDENT_ACTION_LABELS[pending]} ${incRef(incident.id)}?`}
          description={
            pending === 'INVESTIGATE'
              ? 'Marks it under review so other admins know someone is on it.'
              : pending === 'ESCALATE'
                ? 'Flags it for the disciplinary committee. You can take it back under review later.'
                : pending === 'RESOLVE'
                  ? 'Closes the incident. This cannot be reopened.'
                  : 'Closes the incident as not needing action. This cannot be reopened.'
          }
          preventDismiss={destructive}
          footer={
            <>
              <Button variant="secondary" onClick={() => setPending(null)} disabled={update.isPending}>
                Cancel
              </Button>
              <Button variant={destructive ? 'destructive' : 'primary'} onClick={confirm} loading={update.isPending}>
                {INCIDENT_ACTION_LABELS[pending]}
              </Button>
            </>
          }
        >
          <div className="flex flex-col gap-3">
            {formError && <Alert color="danger">{formError}</Alert>}
            {actionRequiresResolution(pending) && (
              <Textarea
                label="Resolution"
                required
                value={resolution}
                onChange={(e) => setResolution(e.target.value)}
                placeholder="How was this settled?"
              />
            )}
            <Textarea
              label="Notes (optional)"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Anything other admins should know."
            />
          </div>
        </Modal>
      )}
    </Panel>
  );
}

type Quick = '' | 'OPEN' | 'UNDER_REVIEW' | 'ESCALATED' | 'CRITICAL' | 'RESOLVED';

/**
 * Screen 38 — incident triage: live counts as quick filters, search + status / severity / session filters (server-side,
 * cursor pages), and a side panel with the student's seat, the status timeline and the valid next actions.
 */
export default function AdminIncidentsPage() {
  const now = useNow(60_000);
  const pager = useCursorPager();
  const [selectedId, setSelectedId] = useOpenParam();
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState<IncidentStatus | ''>('');
  const [severity, setSeverity] = useState<IncidentSeverity | ''>('');
  const [sessionId, setSessionId] = useState('');
  const q = useDebouncedValue(search, 300);

  const counts = useIncidentCounts();
  const sessions = useExamSessions({ all: true });
  const { data, isLoading, isError, refetch, isFetching } = useIncidents({
    status: status || undefined,
    severity: severity || undefined,
    examSessionId: sessionId || undefined,
    search: q || undefined,
    cursor: pager.cursor,
    limit: 25,
  });
  const items = data?.items ?? [];
  const c = counts.data;
  const filtered = !!(q || status || severity || sessionId);

  const quick: Quick = severity === 'CRITICAL' && !status ? 'CRITICAL' : !severity ? (status as Quick) : ('' as Quick);
  function pick(v: Quick) {
    const same = quick === v;
    setStatus(same || v === 'CRITICAL' ? '' : (v as IncidentStatus));
    setSeverity(!same && v === 'CRITICAL' ? 'CRITICAL' : '');
    pager.reset();
  }
  const reset =
    <T,>(set: (v: T) => void) =>
    (v: T) => {
      set(v);
      pager.reset();
    };
  function clearFilters() {
    setSearch('');
    setStatus('');
    setSeverity('');
    setSessionId('');
    pager.reset();
  }

  const list = (
    <div className="flex flex-col gap-5 px-4 py-5 md:px-8 md:py-7">
      <AdminPageHeader title="Incidents" subtitle="Reports from invigilators during exams. Review, escalate or resolve." />

      <div className="flex flex-wrap gap-2" role="group" aria-label="Quick filters" data-testid="incident-counts">
        <FilterPill active={quick === 'OPEN'} onClick={() => pick('OPEN')} count={c?.byStatus.OPEN} tone="warning">
          Open
        </FilterPill>
        <FilterPill active={quick === 'UNDER_REVIEW'} onClick={() => pick('UNDER_REVIEW')} count={c?.byStatus.UNDER_REVIEW} tone="info">
          Under review
        </FilterPill>
        <FilterPill active={quick === 'ESCALATED'} onClick={() => pick('ESCALATED')} count={c?.byStatus.ESCALATED} tone="danger">
          Escalated
        </FilterPill>
        <FilterPill active={quick === 'CRITICAL'} onClick={() => pick('CRITICAL')} count={c?.openCritical} tone="danger">
          Critical
        </FilterPill>
        <FilterPill active={quick === 'RESOLVED'} onClick={() => pick('RESOLVED')} count={c?.resolvedThisWeek} tone="success">
          Resolved this week
        </FilterPill>
      </div>

      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-[minmax(0,1.6fr)_repeat(3,minmax(0,1fr))]">
        <SearchField value={search} onChange={reset(setSearch)} label="Search incidents" placeholder="Search roll no, student, room or session…" />
        <FilterSelect
          label="Status"
          value={status}
          onChange={reset((v: string) => setStatus(v as IncidentStatus | ''))}
          options={[
            { value: '', label: 'All statuses' },
            ...(Object.keys(STATUS_LABEL) as IncidentStatus[]).map((s) => ({ value: s, label: STATUS_LABEL[s] })),
          ]}
        />
        <FilterSelect
          label="Severity"
          value={severity}
          onChange={reset((v: string) => setSeverity(v as IncidentSeverity | ''))}
          options={[{ value: '', label: 'All severities' }, ...SEVERITY_OPTIONS.map((o) => ({ value: o.value, label: o.label }))]}
        />
        <FilterSelect
          label="Exam session"
          value={sessionId}
          onChange={reset(setSessionId)}
          options={[{ value: '', label: 'All sessions' }, ...(sessions.data?.items ?? []).map((s) => ({ value: s.id, label: s.name }))]}
        />
      </div>

      <Box className="overflow-hidden">
        {isError ? (
          <div className="p-5">
            <ErrorState title="Couldn't load incidents" onRetry={() => refetch()} retrying={isFetching} />
          </div>
        ) : isLoading ? (
          <div className="flex flex-col gap-3 p-5">
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-10 w-2/3" />
          </div>
        ) : items.length === 0 ? (
          <div className="flex flex-col items-center gap-2 px-5 py-14 text-center" data-testid="incidents-empty">
            {filtered ? (
              <Search size={22} className="text-text-muted" aria-hidden="true" />
            ) : (
              <CircleDot size={22} className="text-text-muted" aria-hidden="true" />
            )}
            <p className="text-sm text-text">{filtered ? 'No incidents match these filters' : 'No incidents have been reported'}</p>
            {filtered && (
              <button type="button" onClick={clearFilters} className="text-sm font-semibold text-primary-800 hover:underline">
                Clear filters
              </button>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[900px]">
              <thead className="border-b border-border bg-neutral-50">
                <tr>
                  <th className={th}>Severity</th>
                  <th className={th}>Type</th>
                  <th className={th}>Student</th>
                  <th className={th}>Exam session</th>
                  <th className={th}>Room · seat</th>
                  <th className={th}>Reported</th>
                  <th className={th}>Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {items.map((i) => (
                  <tr
                    key={i.id}
                    onClick={() => setSelectedId(i.id)}
                    data-testid="incident-row"
                    className={cn(
                      'cursor-pointer',
                      i.id === selectedId ? 'bg-primary-50/60' : 'hover:bg-neutral-50',
                      i.severity === 'CRITICAL' && i.id !== selectedId && 'bg-danger-bg/30',
                    )}
                  >
                    <td className={cn(td, i.severity === 'CRITICAL' && 'border-l-2 border-l-danger-text')}>
                      <SeverityChip severity={i.severity} />
                    </td>
                    <td className={td}>
                      <button type="button" className="text-left font-semibold text-text hover:underline" onClick={() => setSelectedId(i.id)}>
                        {typeLabel(i.incidentType)}
                      </button>
                      <span className="block tabular-nums text-xs text-text-muted">{incRef(i.id)}</span>
                    </td>
                    <td className={td}>
                      {i.studentLabel ? (
                        <>
                          <span className="block font-mono text-xs text-text-muted">{rollNo(i)}</span>
                          <span className="block">{studentName(i)}</span>
                        </>
                      ) : (
                        <span className="text-text-muted">—</span>
                      )}
                    </td>
                    <td className={cn(td, 'max-w-[220px] truncate')}>{i.examSessionName}</td>
                    <td className={td}>{roomSeat(i) ? <MonoTag>{roomSeat(i)}</MonoTag> : <span className="text-text-muted">—</span>}</td>
                    <td className={cn(td, 'whitespace-nowrap')}>
                      <span className="block">{i.reportedByName ?? '—'}</span>
                      <span className="block tabular-nums text-xs text-text-muted">{timeAgo(i.createdAt, now)}</span>
                    </td>
                    <td className={td}>
                      <span className="flex items-center gap-1.5">
                        {i.severity === 'CRITICAL' && (i.status === 'OPEN' || i.status === 'ESCALATED') && (
                          <AlertTriangle size={14} className="text-danger-text" aria-label="Critical and still open" />
                        )}
                        <StatusChip status={i.status} label={STATUS_LABEL[i.status]} />
                      </span>
                    </td>
                  </tr>
                ))}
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
      panel={
        selectedId ? (
          <IncidentPanel
            key={selectedId}
            id={selectedId}
            fallback={items.find((i) => i.id === selectedId) ?? null}
            onClose={() => setSelectedId(null)}
          />
        ) : null
      }
    />
  );
}
