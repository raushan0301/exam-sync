'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { AlertTriangle, Bell, CheckCircle2, Database, FileBarChart, RefreshCw, Server, XCircle, Zap, type LucideIcon } from 'lucide-react';
import { Skeleton } from '@/components/ui';
import { cn } from '@/components/ui/utils';
import { AdminPageHeader, Box, Chip, outlineBtn, td, th, timeAgo } from '@/components/admin/AdminBits';
import { useHealthDetails } from '@/lib/queries/useHealth';
import { useNow } from '@/lib/useNow';
import { mapError } from '@/lib/error-mapping';
import type { HealthDetails } from '@/lib/queries/types';

type Level = 'ok' | 'warn' | 'down';
type Card = {
  key: string;
  title: string;
  subtitle: string;
  Icon: LucideIcon;
  level: Level;
  headline: string;
  facts: { label: string; value: ReactNode }[];
  note?: string;
};

const LEVEL: Record<Level, { label: string; dot: string; chip: 'success' | 'warning' | 'danger' }> = {
  ok: { label: 'Healthy', dot: 'bg-success-text', chip: 'success' },
  warn: { label: 'Needs attention', dot: 'bg-warning-text', chip: 'warning' },
  down: { label: 'Down', dot: 'bg-danger-text', chip: 'danger' },
};

function uptime(s: number): string {
  const d = Math.floor(s / 86_400);
  const h = Math.floor((s % 86_400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  return d ? `${d}d ${h}h` : h ? `${h}h ${m}m` : `${m}m`;
}
const secs = (ms: number | null) => (ms == null ? '—' : ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1)} s`);
/** Older than this, a waiting notification means nothing is sending them. */
const STUCK_MS = 15 * 60_000;

function cardsFor(h: HealthDetails, apiLatency: number | null, now: number): Card[] {
  const n = h.notifications;
  const r = h.reports24h;
  const waiting = n.pending + n.retrying;
  const stuck = !!n.oldestPendingAt && now - new Date(n.oldestPendingAt).getTime() > STUCK_MS;
  const notifLevel: Level = stuck || n.deadLetter > 0 ? 'warn' : 'ok';
  const reportLevel: Level = r.failed > 0 ? 'warn' : 'ok';
  return [
    {
      key: 'api',
      title: 'API',
      subtitle: 'Application server',
      Icon: Server,
      level: 'ok',
      headline: apiLatency == null ? 'Responding' : `${apiLatency} ms round trip`,
      facts: [
        { label: 'Uptime', value: uptime(h.api.uptimeSeconds) },
        { label: 'Runtime', value: `Node ${h.api.node.replace(/^v/, '')}` },
      ],
    },
    {
      key: 'db',
      title: 'Database',
      subtitle: 'PostgreSQL',
      Icon: Database,
      level: h.database.status === 'ok' ? 'ok' : 'down',
      headline: h.database.status === 'ok' ? `${h.database.latencyMs} ms query` : 'Not responding',
      facts: [{ label: 'Check', value: 'SELECT 1' }],
      note: h.database.error,
    },
    {
      key: 'redis',
      title: 'Redis',
      subtitle: 'Queues for reports and notifications',
      Icon: Zap,
      level: h.redis.status === 'ok' ? 'ok' : 'down',
      headline: h.redis.status === 'ok' ? `${h.redis.latencyMs} ms ping` : 'Not responding',
      facts: [{ label: 'Memory used', value: h.redis.usedMemory ?? '—' }],
      note: h.redis.error,
    },
    {
      key: 'notifications',
      title: 'Notification worker',
      subtitle: 'Email and in-app delivery',
      Icon: Bell,
      level: notifLevel,
      headline: waiting ? `${waiting.toLocaleString('en-IN')} waiting to send` : 'Nothing waiting',
      facts: [
        { label: 'Last sent', value: n.lastSentAt ? timeAgo(n.lastSentAt, now) : 'Never' },
        { label: 'Retrying', value: n.retrying },
        { label: 'Gave up', value: n.deadLetter },
      ],
      note: stuck ? `Oldest has waited ${timeAgo(n.oldestPendingAt, now).replace(/ ago$/, '')} — the worker may not be running.` : undefined,
    },
    {
      key: 'reports',
      title: 'Report generation',
      subtitle: 'Last 24 hours',
      Icon: FileBarChart,
      level: reportLevel,
      headline: `${r.completed} done${r.failed ? ` · ${r.failed} failed` : ''}`,
      facts: [
        { label: 'In progress', value: r.pending + r.running },
        { label: 'Avg time', value: secs(r.avgDurationMs) },
      ],
    },
  ];
}

/** Screen 45 · System health: dependency checks, background work and recent failures, re-checked every 15 s. */
export default function AdminSystemHealthPage() {
  const health = useHealthDetails();
  const now = useNow(5_000);
  const [apiLatency, setApiLatency] = useState<number | null>(null);
  const started = useRef<number>(0);

  // Round-trip time as this browser sees it: from the request starting to the data landing.
  useEffect(() => {
    if (health.isFetching) started.current = performance.now();
    else if (started.current && health.isSuccess) {
      setApiLatency(Math.round(performance.now() - started.current));
      started.current = 0;
    }
  }, [health.isFetching, health.isSuccess]);

  const h = health.data;
  const cards = h ? cardsFor(h, apiLatency, now) : [];
  const healthy = cards.filter((c) => c.level === 'ok').length;
  const down = cards.some((c) => c.level === 'down');
  const checkedAgo = health.dataUpdatedAt ? Math.max(0, Math.round((now - health.dataUpdatedAt) / 1000)) : null;

  return (
    <div className="mx-auto flex w-full max-w-[1400px] flex-col gap-5">
      <AdminPageHeader
        title="System health"
        subtitle="Live checks of the services Exam-Sync depends on. Re-checked every 15 seconds."
        actions={
          <button type="button" className={outlineBtn} onClick={() => health.refetch()} disabled={health.isFetching}>
            <RefreshCw size={15} className={cn(health.isFetching && 'animate-spin')} aria-hidden="true" /> Refresh
          </button>
        }
      />

      {health.isLoading ? (
        <Skeleton className="h-16 w-full" />
      ) : !h ? (
        <Banner
          tone="danger"
          Icon={XCircle}
          title="API unreachable"
          detail={health.error ? mapError(health.error).description : 'The API did not respond.'}
        />
      ) : (
        <Banner
          tone={down ? 'danger' : healthy === cards.length ? 'success' : 'warning'}
          Icon={down ? XCircle : healthy === cards.length ? CheckCircle2 : AlertTriangle}
          title={down ? 'Service disruption' : healthy === cards.length ? 'All systems operational' : 'Running, with warnings'}
          detail={`${healthy} of ${cards.length} healthy${checkedAgo != null ? ` · Checked ${checkedAgo < 5 ? 'just now' : `${checkedAgo}s ago`}` : ''}`}
        />
      )}

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-5">
        {health.isLoading
          ? Array.from({ length: 5 }, (_, i) => <Skeleton key={i} className="h-40 w-full" />)
          : cards.map((c) => (
              <Box key={c.key} className="flex flex-col gap-3 p-4" testId={`health-${c.key}`}>
                <div className="flex items-start justify-between gap-2">
                  <span className="flex h-9 w-9 items-center justify-center rounded-md bg-neutral-100 text-text-muted">
                    <c.Icon size={18} aria-hidden="true" />
                  </span>
                  <Chip tone={LEVEL[c.level].chip} icon={<span className={cn('h-1.5 w-1.5 rounded-full', LEVEL[c.level].dot)} aria-hidden="true" />}>
                    {LEVEL[c.level].label}
                  </Chip>
                </div>
                <div>
                  <h2 className="text-sm font-semibold text-text">{c.title}</h2>
                  <p className="text-xs text-text-muted">{c.subtitle}</p>
                </div>
                <p className="text-lg font-semibold text-text">{c.headline}</p>
                <dl className="mt-auto grid grid-cols-2 gap-x-3 gap-y-1 border-t border-border pt-3 text-xs">
                  {c.facts.map((f) => (
                    <div key={f.label} className="contents">
                      <dt className="text-text-muted">{f.label}</dt>
                      <dd className="text-right font-medium text-text">{f.value}</dd>
                    </div>
                  ))}
                </dl>
                {c.note && <p className="text-xs text-warning-text">{c.note}</p>}
              </Box>
            ))}
      </div>

      {h && (
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
          <Box testId="background-jobs">
            <div className="border-b border-border px-5 py-4">
              <h2 className="text-base font-semibold text-text">Background jobs</h2>
              <p className="text-xs text-text-muted">Work that runs outside a request</p>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[560px]">
                <thead className="bg-neutral-50">
                  <tr className="border-b border-border">
                    <th className={th}>Job</th>
                    <th className={cn(th, 'text-right')}>Done</th>
                    <th className={cn(th, 'text-right')}>Failed</th>
                    <th className={cn(th, 'text-right')}>Waiting</th>
                    <th className={th}>Last activity</th>
                  </tr>
                </thead>
                <tbody>
                  <tr className="border-b border-border">
                    <td className={td}>
                      <span className="font-medium">Report generation</span>
                      <span className="block text-xs text-text-muted">Last 24 hours · avg {secs(h.reports24h.avgDurationMs)}</span>
                    </td>
                    <td className={cn(td, 'text-right tabular-nums')}>{h.reports24h.completed}</td>
                    <td className={cn(td, 'text-right tabular-nums', h.reports24h.failed > 0 && 'font-semibold text-danger-text')}>
                      {h.reports24h.failed}
                    </td>
                    <td className={cn(td, 'text-right tabular-nums')}>{h.reports24h.pending + h.reports24h.running}</td>
                    <td className={cn(td, 'text-text-muted')}>—</td>
                  </tr>
                  <tr>
                    <td className={td}>
                      <span className="font-medium">Notification delivery</span>
                      <span className="block text-xs text-text-muted">Outbox right now</span>
                    </td>
                    <td className={cn(td, 'text-right text-text-muted')}>—</td>
                    <td className={cn(td, 'text-right tabular-nums', h.notifications.deadLetter > 0 && 'font-semibold text-danger-text')}>
                      {h.notifications.deadLetter}
                    </td>
                    <td className={cn(td, 'text-right tabular-nums')}>{h.notifications.pending + h.notifications.retrying}</td>
                    <td className={cn(td, 'text-text-muted')}>
                      {h.notifications.lastSentAt ? `Sent ${timeAgo(h.notifications.lastSentAt, now)}` : 'Nothing sent yet'}
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </Box>

          <Box testId="recent-errors">
            <div className="border-b border-border px-5 py-4">
              <h2 className="text-base font-semibold text-text">Recent errors</h2>
              <p className="text-xs text-text-muted">Failed reports and notifications, last 7 days</p>
            </div>
            {h.recentErrors.length === 0 ? (
              <p className="flex items-center gap-2 px-5 py-8 text-sm text-text-muted">
                <CheckCircle2 size={16} className="text-success-text" aria-hidden="true" /> No failures in the last 7 days.
              </p>
            ) : (
              <ul className="divide-y divide-border">
                {h.recentErrors.map((e) => (
                  <li key={`${e.source}|${e.message}`} className="flex items-start gap-3 px-5 py-3">
                    <Chip tone={e.critical ? 'danger' : 'neutral'}>{e.source}</Chip>
                    <div className="min-w-0 flex-1">
                      <p className="break-words tabular-nums text-xs text-text">{e.message}</p>
                      <p className="mt-0.5 text-xs text-text-muted">Last {timeAgo(e.lastAt, now)}</p>
                    </div>
                    {e.count > 1 && (
                      <span className="shrink-0 rounded bg-neutral-100 px-1.5 py-0.5 text-xs font-semibold text-text-muted">×{e.count}</span>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </Box>
        </div>
      )}
    </div>
  );
}

function Banner({ tone, Icon, title, detail }: { tone: 'success' | 'warning' | 'danger'; Icon: LucideIcon; title: string; detail: string }) {
  const cls = {
    success: 'border-success-text/30 bg-success-bg text-success-text',
    warning: 'border-warning-text/30 bg-warning-bg text-warning-text',
    danger: 'border-danger-text/30 bg-danger-bg text-danger-text',
  }[tone];
  return (
    <div role="status" className={cn('flex items-center gap-3 rounded-lg border px-4 py-3', cls)}>
      <Icon size={20} className="shrink-0" aria-hidden="true" />
      <p className="text-sm">
        <strong className="font-semibold">{title}</strong> · {detail}
      </p>
    </div>
  );
}
