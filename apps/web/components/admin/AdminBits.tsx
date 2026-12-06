'use client';

import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { Ban, CheckCircle2, CircleDot, Hourglass, PauseCircle, PenLine, Undo2, X, XCircle, type LucideIcon } from 'lucide-react';
import { cn } from '@/components/ui/utils';
import { Chip, type ChipTone } from '@/components/student/StudentBits';

export { Chip, CodeChip } from '@/components/student/StudentBits';
export type { ChipTone } from '@/components/student/StudentBits';

/** "21 Dec 2026". */
export function longDate(iso: string | null | undefined): string {
  if (!iso) return '—';
  // A calendar date (date-only, or stored at UTC midnight) is shown as that day; a real instant in local time.
  const calendar = iso.length === 10 || iso.endsWith('T00:00:00.000Z');
  const d = new Date(iso.length === 10 ? `${iso}T00:00:00Z` : iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', ...(calendar ? { timeZone: 'UTC' } : {}) });
}

/** "21 Dec" — for a calendar date (exam day) stored at UTC midnight. */
export function shortDate(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(`${iso.slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', timeZone: 'UTC' });
}

/** "10:00" from either "10:00:00" or a time-only ISO string ("1970-01-01T10:00:00.000Z"). */
export function hhmm(raw: string | null | undefined): string {
  if (!raw) return '—';
  const m = raw.match(/T(\d{2}):(\d{2})/) ?? raw.match(/^(\d{2}):(\d{2})/);
  return m ? `${m[1]}:${m[2]}` : raw;
}

/** "22m ago", "3h ago", "2 days ago", then the date. */
export function timeAgo(iso: string | null | undefined, now = Date.now()): string {
  if (!iso) return '—';
  const minutes = Math.max(0, Math.round((now - new Date(iso).getTime()) / 60_000));
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.round(hours / 24);
  if (days < 14) return `${days} day${days === 1 ? '' : 's'} ago`;
  return longDate(iso);
}

export function initials(name: string | null | undefined): string {
  const parts = (name ?? '')
    .replace(/^(dr|prof|mr|ms|mrs)\.?\s+/i, '')
    .split(/\s+/)
    .filter(Boolean);
  return ((parts[0]?.[0] ?? '') + (parts.length > 1 ? parts[parts.length - 1][0] : '')).toUpperCase() || '?';
}

export function Avatar({ name, size = 'md', tone = 'dark' }: { name: string | null | undefined; size?: 'sm' | 'md' | 'lg'; tone?: 'dark' | 'light' }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        'flex shrink-0 items-center justify-center rounded-full font-semibold',
        size === 'sm' && 'h-8 w-8 text-[11px]',
        size === 'md' && 'h-9 w-9 text-xs',
        size === 'lg' && 'h-12 w-12 text-base',
        tone === 'dark' ? 'bg-primary-900 text-white' : 'bg-primary-50 text-primary-800',
      )}
    >
      {initials(name)}
    </span>
  );
}

/** Uppercase field / section label. */
export function Label({ children, className }: { children: ReactNode; className?: string }) {
  return <p className={cn('text-[11px] font-semibold uppercase tracking-[0.06em] text-text-muted', className)}>{children}</p>;
}

export function AdminPageHeader({
  title,
  count,
  subtitle,
  actions,
  aside,
  className,
}: {
  title: ReactNode;
  count?: ReactNode;
  subtitle?: ReactNode;
  actions?: ReactNode;
  aside?: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn('flex flex-wrap items-start justify-between gap-3', className)}>
      <div className="min-w-0">
        <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
          <h1 className="text-2xl font-semibold leading-tight text-text md:text-[28px]">{title}</h1>
          {count != null && <span className="text-lg font-medium text-text-muted">· {count}</span>}
          {aside}
        </div>
        {subtitle && <div className="mt-1 text-sm text-text-muted">{subtitle}</div>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

export interface UnderlineTab<T extends string> {
  value: T;
  label: string;
  count?: number;
  tone?: ChipTone;
}

/** Underlined status tabs with optional count pills (All quizzes, request queues). */
export function UnderlineTabs<T extends string>({
  tabs,
  value,
  onChange,
  label,
  className,
}: {
  tabs: UnderlineTab<T>[];
  value: T;
  onChange: (v: T) => void;
  label: string;
  className?: string;
}) {
  return (
    <div role="tablist" aria-label={label} className={cn('flex gap-1 overflow-x-auto border-b border-border', className)}>
      {tabs.map((t) => {
        const active = t.value === value;
        return (
          <button
            key={t.value || 'all'}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onChange(t.value)}
            className={cn(
              '-mb-px flex shrink-0 items-center gap-2 border-b-2 px-3 pb-2.5 pt-1 text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500',
              active ? 'border-primary-800 font-semibold text-text' : 'border-transparent text-text-muted hover:text-text',
            )}
          >
            {t.label}
            {t.count != null && (
              <span className={cn('rounded px-1.5 py-px text-[11px] font-semibold', CHIP_TONES[t.tone ?? 'neutral'])}>{t.count}</span>
            )}
          </button>
        );
      })}
    </div>
  );
}

const CHIP_TONES: Record<ChipTone, string> = {
  success: 'bg-success-bg text-success-text',
  warning: 'bg-warning-bg text-warning-text',
  danger: 'bg-danger-bg text-danger-text',
  info: 'bg-info-bg text-info-text',
  neutral: 'bg-neutral-100 text-text-muted',
};

/** Rounded filter pill (department chips, incident status chips). */
export function FilterPill({
  active,
  onClick,
  children,
  count,
  tone = 'neutral',
}: {
  active: boolean;
  onClick: () => void;
  children: ReactNode;
  count?: number;
  tone?: ChipTone;
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={cn(
        'inline-flex min-h-[32px] items-center gap-2 rounded-full border px-3 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500',
        active ? 'border-primary-800 bg-primary-50 text-primary-900' : 'border-border bg-surface text-text hover:bg-neutral-50',
        !active && tone === 'danger' && 'border-danger-text/30 bg-danger-bg/50 text-danger-text',
      )}
    >
      {children}
      {count != null && (
        <span
          className={cn(
            'flex h-5 min-w-[20px] items-center justify-center rounded-full px-1 text-[11px] font-semibold',
            tone === 'danger' ? 'bg-danger-text text-white' : active ? 'bg-primary-900 text-white' : CHIP_TONES[tone],
          )}
        >
          {count}
        </span>
      )}
    </button>
  );
}

/** A native select styled as a compact filter ("Status: All ⌄"). */
export function FilterSelect({
  label,
  value,
  onChange,
  options,
  className,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  options: { value: string; label: string }[];
  className?: string;
}) {
  return (
    <select
      aria-label={label}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className={cn(
        'h-9 min-w-0 rounded-md border border-border bg-surface pl-3 pr-8 text-sm text-text focus:border-primary-500 focus:outline-none focus:ring-2 focus:ring-primary-100',
        className,
      )}
    >
      {options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  );
}

export function SearchField({
  value,
  onChange,
  placeholder,
  label,
  className,
}: {
  value: string;
  onChange: (v: string) => void;
  placeholder: string;
  label: string;
  className?: string;
}) {
  return (
    <div className={cn('relative min-w-0', className)}>
      <svg aria-hidden="true" viewBox="0 0 24 24" className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-text-subtle" fill="none" stroke="currentColor" strokeWidth="2">
        <circle cx="11" cy="11" r="7" />
        <path d="m20 20-3.5-3.5" />
      </svg>
      <input
        type="search"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        aria-label={label}
        className="h-9 w-full rounded-md border border-border bg-surface pl-9 pr-3 text-sm text-text placeholder:text-text-subtle focus:border-primary-500 focus:outline-none focus:ring-2 focus:ring-primary-100"
      />
    </div>
  );
}

/** True on screens wide enough to show list and panel side by side (xl), so a page can pre-select its first row there. */
export function useWide(): boolean {
  const [wide, setWide] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia('(min-width: 1280px)');
    const update = () => setWide(mq.matches);
    update();
    mq.addEventListener('change', update);
    return () => mq.removeEventListener('change', update);
  }, []);
  return wide;
}

/** Debounces a fast-changing value (search boxes) so the server is asked once the typing pauses. */
export function useDebouncedValue<T>(value: T, ms = 300): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms, setV]);
  return v;
}

/**
 * List on the left, detail panel on the right (screens 32, 34, 35, 38, 39, 40). Wide screens show both side by side;
 * narrower ones slide the panel over the list with a backdrop. The panel element is rendered once either way.
 */
export function SplitView({
  list,
  panel,
  onClosePanel,
  panelWidth = 'xl:w-[460px] 2xl:w-[520px]',
  listWidth,
}: {
  list: ReactNode;
  panel: ReactNode | null;
  onClosePanel: () => void;
  panelWidth?: string;
  /** Master–detail (approval queue): a fixed-width list and a detail panel that takes the rest of the row. */
  listWidth?: string;
}) {
  useEffect(() => {
    if (!panel) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClosePanel();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [panel, onClosePanel]);
  return (
    <div className="relative flex min-h-0 flex-1">
      <div className={cn('min-w-0 flex-1 overflow-y-auto', listWidth && `xl:flex-none ${listWidth} xl:border-r xl:border-border`)}>{list}</div>
      {panel && (
        <>
          <div className="fixed inset-0 z-modal-backdrop bg-neutral-950/30 xl:hidden" onClick={onClosePanel} aria-hidden="true" />
          <aside
            className={cn(
              'fixed inset-y-0 right-0 z-modal flex w-full flex-col border-l border-border bg-surface shadow-elevated sm:w-[480px]',
              'xl:static xl:z-auto xl:shadow-none',
              listWidth ? 'xl:w-auto xl:min-w-0 xl:flex-1 xl:border-l-0 xl:bg-background' : panelWidth,
            )}
          >
            {panel}
          </aside>
        </>
      )}
    </div>
  );
}

/** Panel chrome: header (with close), scrolling body, and an optional action footer pinned to the bottom. */
export function Panel({
  header,
  children,
  footer,
  onClose,
  label,
}: {
  header: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  onClose: () => void;
  label: string;
}) {
  return (
    <section className="flex h-full min-h-0 flex-col" aria-label={label}>
      <div className="flex items-start justify-between gap-3 border-b border-border px-5 py-4">
        <div className="min-w-0 flex-1">{header}</div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close panel"
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md text-text-muted hover:bg-neutral-100 hover:text-text"
        >
          <X size={18} aria-hidden="true" />
        </button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-5 py-5">{children}</div>
      {footer && <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border bg-surface px-5 py-3">{footer}</div>}
    </section>
  );
}

/** Bordered white card used for list tables and panel sections. */
export function Box({ children, className, testId }: { children: ReactNode; className?: string; testId?: string }) {
  return (
    <div className={cn('rounded-lg border border-border bg-surface', className)} data-testid={testId}>
      {children}
    </div>
  );
}

/** Table header cell classes, shared so every admin table reads the same. */
export const th = 'px-4 py-2.5 text-left text-[11px] font-semibold uppercase tracking-[0.06em] text-text-muted';
export const td = 'px-4 py-3 align-middle text-sm text-text';

type StatusMeta = { tone: ChipTone; label: string; Icon: LucideIcon };

const STATUS: Record<string, StatusMeta> = {
  // quizzes
  DRAFT: { tone: 'neutral', label: 'Draft', Icon: PenLine },
  SUBMITTED: { tone: 'warning', label: 'Submitted', Icon: Hourglass },
  APPROVED: { tone: 'success', label: 'Approved', Icon: CheckCircle2 },
  REJECTED: { tone: 'danger', label: 'Rejected', Icon: XCircle },
  SUSPENDED: { tone: 'warning', label: 'Suspended', Icon: PauseCircle },
  // requests
  PENDING: { tone: 'warning', label: 'Pending', Icon: Hourglass },
  WITHDRAWN: { tone: 'neutral', label: 'Withdrawn', Icon: Undo2 },
  CANCELLED: { tone: 'neutral', label: 'Withdrawn', Icon: Undo2 },
  // incidents
  OPEN: { tone: 'danger', label: 'Open', Icon: CircleDot },
  UNDER_REVIEW: { tone: 'info', label: 'Under review', Icon: Hourglass },
  ESCALATED: { tone: 'warning', label: 'Escalated', Icon: CircleDot },
  RESOLVED: { tone: 'success', label: 'Resolved', Icon: CheckCircle2 },
  DISMISSED: { tone: 'neutral', label: 'Dismissed', Icon: Ban },
  // people / rooms
  ACTIVE: { tone: 'success', label: 'Active', Icon: CheckCircle2 },
  INACTIVE: { tone: 'neutral', label: 'Inactive', Icon: Ban },
  INVITED: { tone: 'warning', label: 'Invited', Icon: Hourglass },
  MAINTENANCE: { tone: 'warning', label: 'Maintenance', Icon: PauseCircle },
  // sessions
  IN_PROGRESS: { tone: 'info', label: 'In progress', Icon: CircleDot },
  COMPLETED: { tone: 'neutral', label: 'Completed', Icon: CheckCircle2 },
};

/** Status chip with an icon. `labels` overrides wording per page (e.g. REJECTED reads "Declined" for room requests). */
export function StatusChip({ status, label }: { status: string; label?: string }) {
  const meta = STATUS[status] ?? { tone: 'neutral' as ChipTone, label: status.replace(/_/g, ' ').toLowerCase(), Icon: CircleDot };
  return (
    <Chip tone={meta.tone} icon={<meta.Icon size={12} aria-hidden="true" />}>
      {label ?? meta.label}
    </Chip>
  );
}

const SEVERITY: Record<string, string> = {
  CRITICAL: 'bg-danger-text text-white',
  HIGH: 'bg-warning-bg text-warning-text',
  MEDIUM: 'bg-info-bg text-info-text',
  LOW: 'bg-neutral-100 text-text-muted',
};

export function SeverityChip({ severity }: { severity: string }) {
  return (
    <span className={cn('inline-flex items-center gap-1 whitespace-nowrap rounded px-2 py-0.5 text-xs font-semibold', SEVERITY[severity] ?? SEVERITY.LOW)}>
      {severity === 'CRITICAL' && <span aria-hidden="true">!</span>}
      {severity.charAt(0) + severity.slice(1).toLowerCase()}
    </span>
  );
}

/** Mono "A-101 · B4" style tag. */
export function MonoTag({ children, className }: { children: ReactNode; className?: string }) {
  return <span className={cn('inline-flex items-center rounded bg-neutral-100 px-1.5 py-0.5 font-mono text-xs text-text', className)}>{children}</span>;
}

/** Key/value grid used in panels. */
export function Facts({ items, cols = 2 }: { items: { label: string; value: ReactNode }[]; cols?: 2 | 3 }) {
  return (
    <dl className={cn('grid gap-x-6 gap-y-4', cols === 3 ? 'grid-cols-2 sm:grid-cols-3' : 'grid-cols-2')}>
      {items.map((it) => (
        <div key={it.label} className="min-w-0">
          <dt className="text-[11px] font-semibold uppercase tracking-[0.06em] text-text-muted">{it.label}</dt>
          <dd className="mt-1 break-words text-sm text-text">{it.value}</dd>
        </div>
      ))}
    </dl>
  );
}

/**
 * The selected row's id, kept in `?open=` so links from the dashboard, search and notifications land on it and a
 * reload keeps the panel open. Read from `window.location` (not useSearchParams) so pages need no Suspense boundary.
 */
export function useOpenParam(): [string | null, (id: string | null) => void] {
  const [id, setId] = useState<string | null>(null);
  useEffect(() => {
    setId(new URLSearchParams(window.location.search).get('open'));
  }, []);
  const set = useCallback((next: string | null) => {
    setId(next);
    const url = new URL(window.location.href);
    if (next) url.searchParams.set('open', next);
    else url.searchParams.delete('open');
    window.history.replaceState(window.history.state, '', url.toString());
  }, []);
  return [id, set];
}

/** Previous / Page n / Next under a cursor-paginated table. */
export function Pager({
  page,
  hasPrev,
  hasNext,
  onPrev,
  onNext,
  summary,
}: {
  page: number;
  hasPrev: boolean;
  hasNext: boolean;
  onPrev: () => void;
  onNext: () => void;
  summary?: ReactNode;
}) {
  if (!hasPrev && !hasNext && !summary) return null;
  const btn = 'h-9 rounded-md border border-border bg-surface px-3 text-sm text-text hover:bg-neutral-50 disabled:cursor-not-allowed disabled:opacity-50';
  return (
    <div className="flex items-center justify-between gap-3 border-t border-border px-4 py-3">
      <span className="text-sm text-text-muted">{summary}</span>
      {(hasPrev || hasNext) && (
        <nav aria-label="Pagination" className="flex items-center gap-2">
          <button type="button" className={btn} onClick={onPrev} disabled={!hasPrev}>
            Previous
          </button>
          <span className="text-sm font-semibold text-text">Page {page}</span>
          <button type="button" className={btn} onClick={onNext} disabled={!hasNext}>
            Next
          </button>
        </nav>
      )}
    </div>
  );
}

/** Downloads rows as a CSV file (values quoted, first row = headers). */
export function downloadCsv(filename: string, header: string[], rows: (string | number | null | undefined)[][]) {
  const cell = (v: string | number | null | undefined) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const csv = [header, ...rows].map((r) => r.map(cell).join(',')).join('\r\n');
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

/** White outline button used in page headers (Export CSV, Import CSV). */
export const outlineBtn =
  'inline-flex h-9 items-center gap-2 rounded-md border border-border-strong bg-surface px-3 text-sm font-medium text-text hover:bg-neutral-50 disabled:opacity-50';
/** Solid navy button used for the main page action (Add room, Add student). */
export const solidBtn = 'inline-flex h-9 items-center gap-2 rounded-md bg-primary-900 px-3 text-sm font-semibold text-white hover:bg-primary-800 disabled:opacity-50';
