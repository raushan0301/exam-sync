'use client';

import { useMemo, useState } from 'react';
import { Copy, Download } from 'lucide-react';
import { ErrorState, Skeleton } from '@/components/ui';
import { cn } from '@/components/ui/utils';
import {
  AdminPageHeader,
  Avatar,
  Box,
  Chip,
  Facts,
  FilterSelect,
  MonoTag,
  Panel,
  SearchField,
  SplitView,
  downloadCsv,
  outlineBtn,
  td,
  th,
  useDebouncedValue,
  type ChipTone,
} from '@/components/admin/AdminBits';
import { useAuditLogFeed } from '@/lib/queries/useAuditLogs';
import { fetchAllPages } from '@/lib/queries/fetch-list';
import { useDepartments } from '@/lib/queries/useDepartments';
import { usePrograms } from '@/lib/queries/usePrograms';
import { useBatches } from '@/lib/queries/useBatches';
import { mapError } from '@/lib/error-mapping';
import type { AuditLogEntry } from '@/lib/queries/types';

const ENTITY_TYPES = [
  'Quiz',
  'ExamSession',
  'ExamSessionRoomRequest',
  'ExamSessionSuspensionRequest',
  'SeatingPlan',
  'QuizStudentAssignment',
  'ExamInvigilator',
  'Attendance',
  'Incident',
  'Room',
  'RoomSeat',
  'RoomAvailability',
  'RoomShareRequest',
  'CalendarEntry',
  'Student',
  'Faculty',
  'FacultySubjectBatchAssignment',
  'StudentSubjectEnrollment',
  'Department',
  'Program',
  'Batch',
  'Subject',
  'User',
];
/** "ExamSessionRoomRequest" → "Exam session room request". */
const humanType = (t: string) =>
  t
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/^./, (c) => c.toUpperCase())
    .replace(/ (\w)/g, (_m, c: string) => ` ${c.toLowerCase()}`);

const RANGES: Record<string, number | null> = { '': null, '24h': 1, '7d': 7, '30d': 30, '90d': 90 };
const RANGE_LABEL: Record<string, string> = {
  '': 'Any time',
  '24h': 'Last 24 hours',
  '7d': 'Last 7 days',
  '30d': 'Last 30 days',
  '90d': 'Last 90 days',
};
const sinceIso = (range: string) => {
  const days = RANGES[range];
  return days == null ? '' : new Date(Date.now() - days * 86_400_000).toISOString();
};

type Verb = { label: string; tone: ChipTone };
/** The verb shown in the Action column — an UPDATE that moved a status to APPROVED/REJECTED reads as Approve/Reject. */
function verb(e: AuditLogEntry): Verb {
  const next = e.newValue?.status;
  if (e.action === 'UPDATE' && next === 'APPROVED') return { label: 'Approve', tone: 'success' };
  if (e.action === 'UPDATE' && next === 'REJECTED') return { label: 'Reject', tone: 'danger' };
  switch (e.action) {
    case 'CREATE':
      return { label: 'Create', tone: 'info' };
    case 'DEACTIVATE':
      return { label: 'Deactivate', tone: 'warning' };
    case 'REACTIVATE':
      return { label: 'Reactivate', tone: 'success' };
    default:
      return { label: 'Update', tone: 'neutral' };
  }
}

const isEnumish = (v: unknown): v is string => typeof v === 'string' && /^[A-Z][A-Z0-9_]+$/.test(v);
function short(v: unknown): string {
  if (v === undefined || v === null || v === '') return '—';
  if (isEnumish(v)) return v.charAt(0) + v.slice(1).toLowerCase().replace(/_/g, ' ');
  if (typeof v === 'boolean') return v ? 'Yes' : 'No';
  if (typeof v === 'object') return JSON.stringify(v);
  const s = String(v);
  return s.length > 40 ? `${s.slice(0, 40)}…` : s;
}

function changedKeys(e: AuditLogEntry): string[] {
  const keys = new Set([...Object.keys(e.oldValue ?? {}), ...Object.keys(e.newValue ?? {})]);
  return [...keys].filter((k) => JSON.stringify(e.oldValue?.[k]) !== JSON.stringify(e.newValue?.[k]));
}

/** One-line summary: the most telling changed field as "key: old → new". */
function summary(e: AuditLogEntry): string {
  const keys = changedKeys(e).filter((k) => !/At$|^id$/.test(k));
  if (e.action === 'CREATE') {
    const st = e.newValue?.status;
    return st ? `Created · status ${short(st)}` : 'Created';
  }
  if (!e.oldValue) {
    // Only the new values were recorded: show what was set.
    const set = Object.keys(e.newValue ?? {}).filter((k) => !/At$|^id$/.test(k));
    if (!set.length) return 'No field changes';
    const k = set.includes('status') ? 'status' : set[0];
    return `${k} → ${short(e.newValue?.[k])}${set.length > 1 ? ` (+${set.length - 1} more)` : ''}`;
  }
  if (!keys.length) return 'No field changes';
  const k = keys.includes('status') ? 'status' : keys[0];
  const more = keys.length > 1 ? ` (+${keys.length - 1} more)` : '';
  return `${k}: ${short(e.oldValue?.[k])} → ${short(e.newValue?.[k])}${more}`;
}

const ROLE_ORDER = ['ADMIN', 'FACULTY', 'STUDENT'];
function roleOf(e: AuditLogEntry): string | null {
  const roles = e.actorRoles ?? [];
  return ROLE_ORDER.find((r) => roles.includes(r)) ?? roles[0] ?? null;
}
const ROLE_LABEL: Record<string, string> = { ADMIN: 'Admin', FACULTY: 'Faculty', STUDENT: 'Student' };

function when(iso: string) {
  const d = new Date(iso);
  return {
    date: d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short' }),
    time: d.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }),
  };
}

/** Screen 44 · Audit log: who changed what, filterable, with the field diff in a side panel. */
export default function AuditLogPage() {
  const [actorEmail, setActorEmail] = useState('');
  const [action, setAction] = useState('');
  const [entityType, setEntityType] = useState('');
  const [range, setRange] = useState('7d');
  const [dateFrom, setDateFrom] = useState(() => sinceIso('7d'));
  const [requestId, setRequestId] = useState('');
  const [openId, setOpenId] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  const email = useDebouncedValue(actorEmail);
  const req = useDebouncedValue(requestId);

  const params = { actor_email: email, action, entity_type: entityType, date_from: dateFrom, request_id: req };
  const feed = useAuditLogFeed({ ...params, limit: 50 });
  const items = useMemo(() => feed.data?.pages.flatMap((p) => p.items) ?? [], [feed.data]);
  const open = items.find((e) => e.id === openId) ?? null;

  async function exportCsv() {
    setExporting(true);
    try {
      const all = await fetchAllPages<AuditLogEntry>('/audit-logs', {
        actor_email: email.trim() || undefined,
        action: action || undefined,
        entity_type: entityType || undefined,
        date_from: dateFrom || undefined,
        request_id: req.trim() || undefined,
      });
      downloadCsv(
        `audit-log-${new Date().toISOString().slice(0, 10)}.csv`,
        ['Time', 'Actor', 'Role', 'Action', 'Entity type', 'Entity', 'Entity ID', 'Summary', 'Reason', 'Request ID'],
        all.items.map((e) => [
          e.createdAt,
          e.actorEmail,
          roleOf(e) ?? '',
          verb(e).label,
          e.entityType,
          e.entityLabel ?? '',
          e.entityId,
          summary(e),
          e.reason ?? '',
          e.requestId ?? '',
        ]),
      );
    } finally {
      setExporting(false);
    }
  }

  const list = (
    <div className="flex flex-col gap-4 px-4 py-5 md:px-8 md:py-7">
      <AdminPageHeader
        title="Audit log"
        subtitle="Every create, update, approval and deactivation, with who did it and why."
        actions={
          <button type="button" className={outlineBtn} onClick={exportCsv} disabled={exporting || feed.isLoading}>
            <Download size={15} aria-hidden="true" /> {exporting ? 'Exporting…' : 'Export CSV'}
          </button>
        }
      />

      <Box className="flex flex-wrap items-center gap-2 p-3">
        <SearchField value={actorEmail} onChange={setActorEmail} label="Actor email" placeholder="Actor email" className="w-full sm:w-56" />
        <FilterSelect
          label="Action"
          value={action}
          onChange={setAction}
          options={[
            { value: '', label: 'All actions' },
            { value: 'CREATE', label: 'Create' },
            { value: 'UPDATE', label: 'Update (incl. approve / reject)' },
            { value: 'DEACTIVATE', label: 'Deactivate' },
            { value: 'REACTIVATE', label: 'Reactivate' },
          ]}
        />
        <FilterSelect
          label="Entity type"
          value={entityType}
          onChange={setEntityType}
          className="max-w-[240px]"
          options={[{ value: '', label: 'All entity types' }, ...ENTITY_TYPES.map((t) => ({ value: t, label: humanType(t) }))]}
        />
        <FilterSelect
          label="Date range"
          value={range}
          onChange={(v) => {
            setRange(v);
            setDateFrom(sinceIso(v));
          }}
          options={Object.keys(RANGES).map((k) => ({ value: k, label: RANGE_LABEL[k] }))}
        />
        <input
          aria-label="Request ID"
          placeholder="Request ID"
          value={requestId}
          onChange={(e) => setRequestId(e.target.value)}
          className="h-9 w-full rounded-md border border-border bg-surface px-3 tabular-nums text-xs text-text placeholder:font-sans placeholder:text-sm placeholder:text-text-subtle focus:border-primary-500 focus:outline-none focus:ring-2 focus:ring-primary-100 sm:w-52"
        />
      </Box>

      <Box testId="audit-table">
        {feed.isLoading ? (
          <div className="flex flex-col gap-2 p-5">
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-10 w-full" />
          </div>
        ) : feed.isError ? (
          <div className="p-5">
            <ErrorState title="Couldn't load the audit log" description={mapError(feed.error).description} onRetry={() => feed.refetch()} />
          </div>
        ) : items.length === 0 ? (
          <p className="px-5 py-14 text-center text-sm text-text-muted">No audit events match these filters.</p>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[1040px]">
                <thead className="bg-neutral-50">
                  <tr className="border-b border-border">
                    <th className={th}>Time</th>
                    <th className={th}>Actor</th>
                    <th className={th}>Action</th>
                    <th className={th}>Entity</th>
                    <th className={th}>Summary</th>
                    <th className={th}>Reason</th>
                  </tr>
                </thead>
                <tbody>
                  {items.map((e) => {
                    const v = verb(e);
                    const t = when(e.createdAt);
                    const role = roleOf(e);
                    return (
                      <tr
                        key={e.id}
                        onClick={() => setOpenId(e.id)}
                        className={cn(
                          'cursor-pointer border-b border-border last:border-b-0 hover:bg-neutral-50',
                          openId === e.id && 'bg-primary-50 hover:bg-primary-50',
                        )}
                      >
                        <td className={cn(td, 'whitespace-nowrap tabular-nums text-xs')}>
                          <span className="text-text-muted">{t.date}</span> {t.time}
                        </td>
                        <td className={td}>
                          <button
                            type="button"
                            className="flex max-w-[260px] items-center gap-2 text-left"
                            onClick={(ev) => {
                              ev.stopPropagation();
                              setOpenId(e.id);
                            }}
                          >
                            <Avatar name={e.actorEmail} size="sm" tone="light" />
                            <span className="min-w-0 truncate">{e.actorEmail}</span>
                            {role && (
                              <span className="shrink-0 rounded bg-neutral-100 px-1.5 py-px text-2xs font-semibold text-text-muted">
                                {ROLE_LABEL[role] ?? role}
                              </span>
                            )}
                          </button>
                        </td>
                        <td className={td}>
                          <Chip tone={v.tone}>{v.label}</Chip>
                        </td>
                        <td className={cn(td, 'max-w-[240px]')}>
                          <span className="block text-xs text-text-muted">{humanType(e.entityType)}</span>
                          <span className="block truncate">
                            {e.entityLabel ?? <span className="font-mono text-xs text-text-muted">{e.entityId.slice(0, 8)}</span>}
                          </span>
                        </td>
                        <td className={cn(td, 'max-w-[300px] truncate')}>{summary(e)}</td>
                        <td className={cn(td, 'max-w-[220px] truncate text-text-muted')}>{e.reason ?? '—'}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border px-4 py-3">
              <span className="text-sm text-text-muted">
                Showing {items.length.toLocaleString('en-IN')} most recent event{items.length === 1 ? '' : 's'}
              </span>
              {feed.hasNextPage && (
                <button type="button" className={outlineBtn} onClick={() => feed.fetchNextPage()} disabled={feed.isFetchingNextPage}>
                  {feed.isFetchingNextPage ? 'Loading…' : 'Load more'}
                </button>
              )}
            </div>
          </>
        )}
      </Box>
    </div>
  );

  return (
    <SplitView list={list} onClosePanel={() => setOpenId(null)} panel={open ? <EventPanel entry={open} onClose={() => setOpenId(null)} /> : null} />
  );
}

function EventPanel({ entry, onClose }: { entry: AuditLogEntry; onClose: () => void }) {
  const v = verb(entry);
  const role = roleOf(entry);
  return (
    <Panel
      label="Audit event"
      onClose={onClose}
      header={
        <div className="flex flex-col gap-1">
          <div className="flex items-center gap-2">
            <Chip tone={v.tone}>{v.label}</Chip>
            <span className="text-sm text-text-muted">{humanType(entry.entityType)}</span>
          </div>
          <h2 className="text-lg font-semibold text-text">{entry.entityLabel ?? entry.entityId}</h2>
        </div>
      }
    >
      <div className="flex flex-col gap-6">
        <Facts
          items={[
            { label: 'When', value: new Date(entry.createdAt).toLocaleString('en-IN') },
            { label: 'Actor', value: `${entry.actorEmail}${role ? ` · ${ROLE_LABEL[role] ?? role}` : ''}` },
            { label: 'Entity ID', value: <CopyValue value={entry.entityId} /> },
            { label: 'Request ID', value: entry.requestId ? <CopyValue value={entry.requestId} /> : '—' },
            { label: 'Reason', value: entry.reason ?? '—' },
          ]}
        />
        <div>
          <h3 className="mb-2 text-2xs font-semibold uppercase tracking-[0.06em] text-text-muted">Changes</h3>
          <AuditDiff entry={entry} />
        </div>
      </div>
    </Panel>
  );
}

function CopyValue({ value }: { value: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <span className="flex items-center gap-2">
      <MonoTag className="min-w-0 truncate">{value}</MonoTag>
      <button
        type="button"
        aria-label={copied ? 'Copied' : 'Copy'}
        title={copied ? 'Copied' : 'Copy'}
        className="shrink-0 rounded p-1 text-text-muted hover:bg-neutral-100 hover:text-text"
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(value);
            setCopied(true);
            setTimeout(() => setCopied(false), 1500);
          } catch {
            // clipboard unavailable — nothing to surface
          }
        }}
      >
        <Copy size={13} aria-hidden="true" />
      </button>
    </span>
  );
}

/** Department / program / batch ids in a diff read as their codes — small lists already cached elsewhere in the app. */
function useFkLabelMaps(): Record<string, Map<string, string>> {
  const { data: departments } = useDepartments({ all: true });
  const { data: programs } = usePrograms({ all: true });
  const { data: batches } = useBatches({ all: true });
  return {
    departmentId: new Map((departments?.items ?? []).map((d) => [d.id, `${d.code} — ${d.name}`])),
    programId: new Map((programs?.items ?? []).map((p) => [p.id, `${p.code} — ${p.name}`])),
    batchId: new Map((batches?.items ?? []).map((b) => [b.id, `${b.year} · ${b.subsection || b.section}`])),
  };
}

function formatValue(v: unknown, key: string, labels: Record<string, Map<string, string>>): string {
  if (v === undefined) return '—';
  if (v === null) return 'null';
  const label = typeof v === 'string' ? labels[key]?.get(v) : undefined;
  if (label) return label;
  if (typeof v === 'object') return JSON.stringify(v);
  return String(v);
}

function AuditDiff({ entry }: { entry: AuditLogEntry }) {
  const labels = useFkLabelMaps();
  const keys = [...new Set([...Object.keys(entry.oldValue ?? {}), ...Object.keys(entry.newValue ?? {})])];
  if (!keys.length) return <p className="text-sm text-text-muted">No field-level changes recorded.</p>;
  const changed = new Set(changedKeys(entry));
  const ordered = [...keys.filter((k) => changed.has(k)), ...keys.filter((k) => !changed.has(k))];
  return (
    <div className="divide-y divide-border overflow-hidden rounded-md border border-border" data-testid="audit-diff">
      {ordered.map((key) => (
        <div
          key={key}
          className={cn(
            'grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] gap-x-2 gap-y-1 px-3 py-2 text-xs',
            changed.has(key) ? 'bg-warning-bg/40' : 'opacity-70',
          )}
        >
          <div className="col-span-3 tabular-nums font-medium text-text">{key}</div>
          <div className={cn('break-all', changed.has(key) ? 'text-danger-text line-through decoration-danger-text/40' : 'text-text-muted')}>
            {formatValue(entry.oldValue?.[key], key, labels)}
          </div>
          <div className="text-text-subtle" aria-hidden="true">
            →
          </div>
          <div className={cn('break-all', changed.has(key) ? 'font-medium text-success-text' : 'text-text-muted')}>
            {formatValue(entry.newValue?.[key], key, labels)}
          </div>
        </div>
      ))}
    </div>
  );
}
