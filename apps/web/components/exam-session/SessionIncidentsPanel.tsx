'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Siren } from 'lucide-react';
import { Alert, ConfirmationDialog, EmptyState, ErrorState, SkeletonText, Textarea, cn } from '@/components/ui';
import { INCIDENT_TYPE_OPTIONS } from '@/components/incident/IncidentForm';
import { IncidentSeatHighlight } from '@/components/incident/IncidentSeatHighlight';
import { useIncidentHistory, useIncidents } from '@/lib/queries/useIncidents';
import { useUpdateIncidentStatus } from '@/lib/mutations/useIncidentMutations';
import { actionRequiresResolution, getAvailableActionsForStatus } from '@/lib/incident-workflow';
import { mapError } from '@/lib/error-mapping';
import type { ExamSessionDetail, Incident, IncidentAction, IncidentSeverity, IncidentStatus } from '@/lib/queries/types';
import { HeaderChip, SectionCard } from './SectionCard';
import { seatNameFromLabel } from '@/lib/seat-name';

export const SEVERITY_CHIP: Record<IncidentSeverity, { label: string; className: string }> = {
  LOW: { label: 'Low', className: 'bg-neutral-100 text-text-muted' },
  MEDIUM: { label: 'Medium', className: 'bg-warning-bg text-warning-text' },
  HIGH: { label: 'High', className: 'bg-danger-bg text-danger-text' },
  CRITICAL: { label: 'Critical', className: 'bg-danger-text text-white' },
};

export const STATUS_CHIP: Record<IncidentStatus, { label: string; className: string }> = {
  OPEN: { label: 'Open', className: 'bg-info-bg text-info-text' },
  UNDER_REVIEW: { label: 'Under review', className: 'bg-warning-bg text-warning-text' },
  ESCALATED: { label: 'Escalated', className: 'bg-danger-bg text-danger-text' },
  RESOLVED: { label: 'Resolved', className: 'bg-success-bg text-success-text' },
  DISMISSED: { label: 'Dismissed', className: 'bg-neutral-100 text-text-muted' },
};

const OPEN_STATUSES: IncidentStatus[] = ['OPEN', 'UNDER_REVIEW', 'ESCALATED'];
const typeLabel = (type: string) => INCIDENT_TYPE_OPTIONS.find((o) => o.value === type)?.label ?? type;

function Chip({ className, children }: { className: string; children: React.ReactNode }) {
  return <span className={cn('inline-flex items-center rounded px-1.5 py-0.5 text-[12px] font-semibold', className)}>{children}</span>;
}

function clock(iso: string): string {
  return new Date(iso).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', hour12: true, timeZone: 'Asia/Kolkata' });
}

/** "Aarav Mehta (CS24-001)" → name and roll apart. */
function splitStudent(label: string | null): { name: string; roll: string | null } | null {
  if (!label) return null;
  const m = label.match(/^(.*) \(([^)]+)\)$/);
  return m ? { name: m[1], roll: m[2] } : { name: label, roll: null };
}

export interface SessionIncidentsPanelProps {
  session: ExamSessionDetail;
  /** ADMIN: every incident, with history and review actions. FACULTY: only the ones they reported, read-only. */
  isAdmin: boolean;
}

/**
 * The session's incidents: a table (severity, type, student + seat, room, time, status) and, beside it, the picked
 * incident — student and highlighted seat, description, status history and (admin) Review / Resolve / Dismiss /
 * Escalate with a note.
 */
export function SessionIncidentsPanel({ session, isAdmin }: SessionIncidentsPanelProps) {
  const query = useIncidents({ examSessionId: session.id, all: true });
  const items = query.data?.items ?? [];
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const selected = items.find((i) => i.id === selectedId);
  const open = items.filter((i) => OPEN_STATUSES.includes(i.status)).length;
  const canReport = !isAdmin && session.status === 'IN_PROGRESS';

  return (
    <SectionCard
      title="Session incidents"
      aria-label="Session incidents"
      aside={
        <div className="flex items-center gap-2">
          {items.length > 0 && <HeaderChip tone={open ? 'danger' : 'success'}>{open ? `${open} open` : 'All closed'}</HeaderChip>}
          {canReport && (
            <Link
              href={`/faculty/incidents/new?session=${session.id}`}
              className="inline-flex h-8 items-center gap-1.5 rounded-md bg-danger-text px-3 text-xs font-semibold text-white hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500"
            >
              <Siren size={14} aria-hidden="true" />
              Report incident
            </Link>
          )}
        </div>
      }
    >
      {!isAdmin && <p className="-mt-2 mb-3 text-xs text-text-muted">Only incidents you reported are listed here.</p>}
      {query.isLoading && <SkeletonText lines={4} />}
      {query.isError && (
        <ErrorState title="Couldn't load incidents" description={mapError(query.error).description} onRetry={() => query.refetch()} />
      )}
      {query.isSuccess && items.length === 0 && (
        <EmptyState
          title="No incidents reported"
          description={isAdmin ? 'Nothing has been reported for this session.' : 'You have not reported anything for this session.'}
        />
      )}

      {items.length > 0 && (
        <div className={cn('grid gap-4', selected && '2xl:grid-cols-[minmax(0,1fr)_380px]')}>
          <div className="overflow-x-auto rounded-lg border border-border">
            <table className="w-full min-w-[600px] text-left text-sm">
              <thead className="bg-neutral-50 text-[12px] font-semibold uppercase tracking-wide text-text-muted">
                <tr>
                  <th className="px-3 py-2">Severity</th>
                  <th className="px-3 py-2">Type</th>
                  <th className="px-3 py-2">Student + seat</th>
                  <th className="px-3 py-2">Room</th>
                  <th className="px-3 py-2">Time</th>
                  <th className="px-3 py-2">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {items.map((inc) => {
                  const student = splitStudent(inc.studentLabel);
                  const active = inc.id === selectedId;
                  return (
                    <tr
                      key={inc.id}
                      onClick={() => setSelectedId(active ? null : inc.id)}
                      className={cn('cursor-pointer hover:bg-neutral-50', active && 'bg-primary-50 hover:bg-primary-50')}
                      data-testid="incident-row"
                    >
                      <td className="px-3 py-2.5">
                        <Chip className={SEVERITY_CHIP[inc.severity].className}>{SEVERITY_CHIP[inc.severity].label}</Chip>
                      </td>
                      <td className="px-3 py-2.5">
                        <button
                          type="button"
                          className="text-left font-medium text-text hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500"
                          aria-pressed={active}
                          aria-label={`${typeLabel(inc.incidentType)}${student ? `, ${student.name}` : ''} — show details`}
                          onClick={(e) => {
                            e.stopPropagation();
                            setSelectedId(active ? null : inc.id);
                          }}
                        >
                          {typeLabel(inc.incidentType)}
                        </button>
                      </td>
                      <td className="px-3 py-2.5">
                        {student ? (
                          <>
                            <span className="block text-text">{student.name}</span>
                            <span className="block font-mono text-xs text-text-muted">
                              {student.roll}
                              {inc.seatLabel && ` · ${seatNameFromLabel(inc.seatLabel)}`}
                            </span>
                          </>
                        ) : (
                          <span className="text-text-subtle">—</span>
                        )}
                      </td>
                      <td className="px-3 py-2.5 font-mono text-xs text-text">{inc.roomNumber ?? '—'}</td>
                      <td className="px-3 py-2.5 font-mono text-xs text-text">{clock(inc.createdAt)}</td>
                      <td className="px-3 py-2.5">
                        <Chip className={STATUS_CHIP[inc.status].className}>{STATUS_CHIP[inc.status].label}</Chip>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {selected && <IncidentDetail key={selected.id} incident={selected} isAdmin={isAdmin} onClose={() => setSelectedId(null)} />}
        </div>
      )}
    </SectionCard>
  );
}

const ACTIONS: { action: IncidentAction; label: string; className: string }[] = [
  { action: 'INVESTIGATE', label: 'Review', className: 'border border-border bg-surface text-text hover:bg-neutral-50' },
  { action: 'RESOLVE', label: 'Resolve', className: 'bg-success-text text-white hover:opacity-90' },
  { action: 'DISMISS', label: 'Dismiss', className: 'border border-border bg-surface text-text hover:bg-neutral-50' },
  { action: 'ESCALATE', label: 'Escalate', className: 'bg-danger-text text-white hover:opacity-90' },
];

const HISTORY_LABEL: Record<string, string> = {
  CREATE: 'Opened',
  INVESTIGATE: 'Under review',
  ESCALATE: 'Escalated',
  RESOLVE: 'Resolved',
  DISMISS: 'Dismissed',
};

function IncidentDetail({ incident, isAdmin, onClose }: { incident: Incident; isAdmin: boolean; onClose: () => void }) {
  // History is ADMIN-only on the API — faculty never request it.
  const history = useIncidentHistory(isAdmin ? incident.id : undefined);
  const update = useUpdateIncidentStatus(incident.id);
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<IncidentAction | null>(null);
  const available = getAvailableActionsForStatus(incident.status);
  const student = splitStudent(incident.studentLabel);

  useEffect(() => {
    setNote('');
    setError(null);
  }, [incident.status]);

  async function run(action: IncidentAction) {
    setConfirm(null);
    setError(null);
    const needsNote = actionRequiresResolution(action);
    if (needsNote && !note.trim()) {
      setError(`Add a note saying why before you ${action === 'RESOLVE' ? 'resolve' : 'dismiss'} this incident.`);
      return;
    }
    try {
      await update.mutateAsync({
        action,
        resolution: needsNote ? note.trim() : undefined,
        notes: !needsNote && note.trim() ? note.trim() : undefined,
      });
    } catch (err) {
      setError(mapError(err).description);
    }
  }

  return (
    <aside aria-label="Incident details" className="flex flex-col gap-4 self-start rounded-lg border border-border bg-surface p-4">
      <div className="flex items-start justify-between gap-2">
        <div>
          <div className="flex flex-wrap gap-1.5">
            <Chip className={SEVERITY_CHIP[incident.severity].className}>{SEVERITY_CHIP[incident.severity].label}</Chip>
            <Chip className={STATUS_CHIP[incident.status].className}>{STATUS_CHIP[incident.status].label}</Chip>
          </div>
          <h4 className="mt-2 text-lg font-semibold text-text">{typeLabel(incident.incidentType)}</h4>
          <p className="text-xs text-text-muted">
            {incident.reportedByName ? `Reported by ${incident.reportedByName} · ` : ''}
            {clock(incident.createdAt)}
          </p>
        </div>
        <button type="button" onClick={onClose} className="text-xs text-text-muted hover:text-text" aria-label="Close details">
          Close
        </button>
      </div>

      {(student || incident.roomNumber) && (
        <div className="rounded-lg border border-border bg-neutral-50 p-3">
          {student && <p className="text-sm font-semibold text-text">{student.name}</p>}
          <p className="font-mono text-xs text-text-muted">
            {[student?.roll, incident.roomNumber, incident.seatLabel && seatNameFromLabel(incident.seatLabel)].filter(Boolean).join(' · ')}
          </p>
          {incident.roomId && incident.seatId && (
            <div className="mt-2">
              <IncidentSeatHighlight roomId={incident.roomId} seatId={incident.seatId} studentLabel={incident.studentLabel} />
            </div>
          )}
        </div>
      )}

      <p className="text-sm text-text">{incident.description}</p>
      {incident.resolution && (
        <p className="rounded-md bg-neutral-50 p-2 text-sm text-text">
          <span className="font-semibold">Resolution: </span>
          {incident.resolution}
        </p>
      )}

      {isAdmin && (
        <div>
          <p className="mb-2 text-[12px] font-semibold uppercase tracking-wide text-text-muted">Status history</p>
          {history.isLoading ? (
            <SkeletonText lines={2} />
          ) : (
            <ol className="flex flex-col gap-1.5 text-xs" data-testid="incident-history">
              {[...(history.data ?? [])].reverse().map((h) => (
                <li key={h.id} className="flex justify-between gap-3">
                  <span className="text-text">
                    <span className="font-semibold">{HISTORY_LABEL[h.action] ?? h.action}</span>
                    {(h.resolution || h.notes) && <span className="text-text-muted"> · {h.resolution ?? h.notes}</span>}
                  </span>
                  <span className="shrink-0 font-mono text-text-muted">{clock(h.createdAt)}</span>
                </li>
              ))}
            </ol>
          )}
        </div>
      )}

      {isAdmin && available.length > 0 && (
        <div className="flex flex-col gap-2 border-t border-border pt-3">
          <Textarea
            label="Review or resolution note"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            rows={2}
            placeholder="Add review or resolution note…"
          />
          {error && <Alert color="danger">{error}</Alert>}
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {ACTIONS.map(({ action, label, className }) => {
              const enabled = available.includes(action);
              return (
                <button
                  key={action}
                  type="button"
                  disabled={!enabled || update.isPending}
                  aria-label={label}
                  title={enabled ? undefined : `Not available while ${STATUS_CHIP[incident.status].label.toLowerCase()}`}
                  onClick={() => (actionRequiresResolution(action) ? setConfirm(action) : run(action))}
                  className={cn(
                    'h-9 rounded-md text-xs font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 disabled:cursor-not-allowed disabled:opacity-40',
                    className,
                  )}
                >
                  {label}
                </button>
              );
            })}
          </div>
          <p className="text-[12px] text-text-subtle">
            Review first; then resolve, dismiss or escalate. Resolve and dismiss need a note and close the incident.
          </p>
        </div>
      )}

      <ConfirmationDialog
        open={!!confirm}
        onOpenChange={(o) => !o && setConfirm(null)}
        title={confirm === 'RESOLVE' ? 'Resolve this incident?' : 'Dismiss this incident?'}
        description="This closes the incident. It can't be reopened."
        confirmLabel={confirm === 'RESOLVE' ? 'Resolve' : 'Dismiss'}
        destructive={confirm === 'DISMISS'}
        loading={update.isPending}
        onConfirm={() => confirm && run(confirm)}
      />
      {!isAdmin && <p className="text-[12px] text-text-subtle">An admin reviews and closes incidents.</p>}
    </aside>
  );
}
