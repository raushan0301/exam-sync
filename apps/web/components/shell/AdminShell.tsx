'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import {
  AlertTriangle,
  Network,
  CalendarDays,
  ChevronDown,
  ChevronRight,
  DoorOpen,
  Download,
  KeyRound,
  LayoutDashboard,
  LogOut,
  Menu,
  ScrollText,
  Search as SearchIcon,
  Activity,
  type LucideIcon,
} from 'lucide-react';
import { cn } from '@/components/ui/utils';
import { Drawer } from '@/components/ui/Drawer';
import { NotificationsBell } from '@/components/shell/NotificationsBell';
import { useIdentity } from '@/lib/identity/IdentityProvider';
import { useLogout } from '@/lib/mutations/useLogout';
import { useNavCounts } from '@/lib/queries/useNavCounts';
import { useStudents } from '@/lib/queries/useStudents';
import { useFaculty } from '@/lib/queries/useFaculty';
import { useRooms } from '@/lib/queries/useRooms';
import { useQuizzes } from '@/lib/queries/useQuizzes';
import { ADMIN_NAV, isNavGroup, isNavItemActive, type NavGroup, type NavLeaf } from '@/lib/navigation';

const ICONS: Record<string, LucideIcon> = {
  '/admin/dashboard': LayoutDashboard,
  '/admin/academic-structure': Network,
  '/admin/exam-sessions': CalendarDays,
  '/admin/rooms': DoorOpen,
  '/admin/incidents': AlertTriangle,
  '/admin/reports': Download,
  '/admin/audit-log': ScrollText,
  '/admin/system-health': Activity,
};

/** A rule above these items separates the day-to-day work from the records/tools at the bottom. */
const DIVIDER_BEFORE = new Set(['Reports']);

/**
 * Pages that lay out their own full-height list + side panel, so the shell gives them the whole content area with no
 * padding. Every other admin page gets the standard padded content area.
 */
const FULL_BLEED = [
  '/admin/quizzes/approval-queue',
  '/admin/room-requests',
  '/admin/suspension-requests',
  '/admin/incidents',
  '/admin/people/students',
  '/admin/people/faculty',
  '/admin/academic-structure',
  '/admin/audit-log',
];

function Badge({ count, label }: { count: number; label: string }) {
  if (count <= 0) return null;
  return (
    <span
      role="status"
      aria-label={`${count} ${label}`}
      className="ml-auto flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-danger-text px-1 text-[10px] font-semibold leading-none text-white"
    >
      {count > 99 ? '99+' : count}
    </span>
  );
}

function useCount(item: NavLeaf): number {
  const { data: counts } = useNavCounts();
  return item.badgeKey ? (counts?.[item.badgeKey] ?? 0) : 0;
}

function SideLink({ item, siblings, nested, onNavigate }: { item: NavLeaf; siblings?: (string | undefined)[]; nested?: boolean; onNavigate?: () => void }) {
  const pathname = usePathname();
  const active = isNavItemActive(pathname, item.href, siblings);
  const count = useCount(item);
  const Icon = ICONS[item.href ?? ''];
  return (
    <Link
      href={item.href ?? '#'}
      onClick={onNavigate}
      aria-current={active ? 'page' : undefined}
      className={cn(
        'flex min-h-[36px] items-center gap-3 rounded-md px-3 text-sm transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary-500',
        nested && 'pl-4',
        active ? 'bg-primary-50 font-semibold text-primary-800' : 'text-text-muted hover:bg-neutral-100 hover:text-text',
      )}
    >
      {Icon && <Icon size={17} aria-hidden="true" />}
      {item.label}
      <Badge count={count} label={`waiting in ${item.label}`} />
    </Link>
  );
}

function SideGroup({ group, onNavigate }: { group: NavGroup; onNavigate?: () => void }) {
  const pathname = usePathname();
  const { data: counts } = useNavCounts();
  const [open, setOpen] = useState(true);
  const containsActive = group.items.some((i) => isNavItemActive(pathname, i.href));
  useEffect(() => {
    if (containsActive) setOpen(true);
  }, [containsActive]);
  const total = group.items.reduce((n, i) => n + (i.badgeKey ? (counts?.[i.badgeKey] ?? 0) : 0), 0);
  const siblings = group.items.map((i) => i.href);
  return (
    <div className="mt-3">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className="flex min-h-[32px] w-full items-center gap-2 rounded-md px-3 text-left text-[11px] font-semibold uppercase tracking-[0.08em] text-text-muted hover:text-text focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary-500"
      >
        {group.label}
        {!open && <Badge count={total} label={`waiting in ${group.label}`} />}
        <span className={cn(open || total <= 0 ? 'ml-auto' : 'ml-1')}>
          {open ? <ChevronDown size={14} aria-hidden="true" /> : <ChevronRight size={14} aria-hidden="true" />}
        </span>
      </button>
      {open && (
        <div className="mt-0.5 flex flex-col gap-0.5">
          {group.items.map((item) => (
            <SideLink key={item.label} item={item} siblings={siblings} nested onNavigate={onNavigate} />
          ))}
        </div>
      )}
    </div>
  );
}

function SideNav({ onNavigate }: { onNavigate?: () => void }) {
  return (
    <nav aria-label="Primary" className="flex flex-col gap-0.5 px-3 py-4">
      {ADMIN_NAV.map((entry) =>
        isNavGroup(entry) ? (
          <SideGroup key={entry.label} group={entry} onNavigate={onNavigate} />
        ) : (
          <div key={entry.label} className={cn(DIVIDER_BEFORE.has(entry.label) ? 'mt-3 border-t border-border pt-3' : entry.label !== 'Dashboard' && 'mt-1')}>
            <SideLink item={entry} onNavigate={onNavigate} />
          </div>
        ),
      )}
    </nav>
  );
}

function useDebounced<T>(value: T, ms: number): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

interface SearchHit {
  key: string;
  group: string;
  label: string;
  hint: string;
  href: string;
}

/** Top-bar search across students, faculty, quizzes and rooms — the first few matches of each, picked to open. */
function GlobalSearch() {
  const router = useRouter();
  const [text, setText] = useState('');
  const [open, setOpen] = useState(false);
  const [cursor, setCursor] = useState(0);
  const ref = useRef<HTMLDivElement>(null);
  const q = useDebounced(text.trim(), 250);
  const enabled = q.length >= 2;
  const students = useStudents({ search: enabled ? q : undefined, limit: 4 });
  const faculty = useFaculty({ search: q, limit: 4, enabled });
  const quizzes = useQuizzes({ search: q, limit: 4, enabled });
  const rooms = useRooms({ search: enabled ? q : undefined, limit: 4 });

  useEffect(() => {
    function onClick(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    }
    document.addEventListener('mousedown', onClick);
    return () => document.removeEventListener('mousedown', onClick);
  }, []);

  const hits: SearchHit[] = enabled
    ? [
        ...(students.data?.items ?? []).map((s) => ({
          key: `s${s.id}`,
          group: 'Students',
          label: s.name,
          hint: s.rollNumber,
          href: `/admin/people/students?open=${s.id}`,
        })),
        ...(faculty.data?.items ?? []).map((f) => ({
          key: `f${f.id}`,
          group: 'Faculty',
          label: f.name,
          hint: f.employeeCode,
          href: `/admin/people/faculty?open=${f.id}`,
        })),
        ...(quizzes.data?.items ?? []).map((z) => ({
          key: `q${z.id}`,
          group: 'Quizzes',
          label: z.title,
          hint: z.subject?.code ?? '',
          href: `/admin/quizzes/${z.id}`,
        })),
        ...(rooms.data?.items ?? []).map((r) => ({
          key: `r${r.id}`,
          group: 'Rooms',
          label: r.roomNumber,
          hint: r.building,
          href: `/admin/rooms/${r.id}`,
        })),
      ]
    : [];
  const loading = enabled && (students.isFetching || faculty.isFetching || quizzes.isFetching || rooms.isFetching);

  function go(hit: SearchHit | undefined) {
    if (!hit) return;
    setOpen(false);
    setText('');
    router.push(hit.href);
  }

  return (
    <div className="relative w-full max-w-[480px]" ref={ref}>
      <SearchIcon size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-text-subtle" aria-hidden="true" />
      <input
        type="search"
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          setOpen(true);
          setCursor(0);
        }}
        onFocus={() => setOpen(true)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') setOpen(false);
          if (e.key === 'ArrowDown') {
            e.preventDefault();
            setCursor((c) => Math.min(c + 1, hits.length - 1));
          }
          if (e.key === 'ArrowUp') {
            e.preventDefault();
            setCursor((c) => Math.max(c - 1, 0));
          }
          if (e.key === 'Enter') go(hits[cursor]);
        }}
        placeholder="Search students, quizzes, rooms…"
        aria-label="Search students, faculty, quizzes and rooms"
        role="combobox"
        aria-expanded={open && enabled}
        aria-controls="admin-search-results"
        className="h-9 w-full rounded-md border border-border bg-neutral-50 pl-9 pr-3 text-sm text-text placeholder:text-text-subtle focus:border-primary-500 focus:bg-surface focus:outline-none focus:ring-2 focus:ring-primary-100"
      />
      {open && enabled && (
        <div
          id="admin-search-results"
          role="listbox"
          className="absolute left-0 right-0 top-full z-dropdown mt-1 max-h-[420px] overflow-y-auto rounded-md border border-border bg-surface py-1 shadow-elevated"
        >
          {hits.length === 0 ? (
            <p className="px-3 py-3 text-sm text-text-muted">{loading ? 'Searching…' : `No matches for “${q}”.`}</p>
          ) : (
            hits.map((hit, i) => (
              <div key={hit.key}>
                {(i === 0 || hits[i - 1].group !== hit.group) && (
                  <p className="px-3 pb-1 pt-2 text-[11px] font-semibold uppercase tracking-wide text-text-subtle">{hit.group}</p>
                )}
                <button
                  type="button"
                  role="option"
                  aria-selected={i === cursor}
                  onMouseEnter={() => setCursor(i)}
                  onClick={() => go(hit)}
                  className={cn('flex w-full items-center justify-between gap-3 px-3 py-2 text-left text-sm', i === cursor ? 'bg-primary-50' : 'hover:bg-neutral-50')}
                >
                  <span className="truncate text-text">{hit.label}</span>
                  <span className="shrink-0 font-mono text-xs text-text-muted">{hit.hint}</span>
                </button>
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
}

function AccountMenu() {
  const { user } = useIdentity();
  const logout = useLogout();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    function onClick(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    }
    document.addEventListener('mousedown', onClick);
    return () => document.removeEventListener('mousedown', onClick);
  }, []);
  return (
    <div className="relative" ref={ref}>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label="Account menu"
        className="flex h-10 items-center gap-2 rounded-md border border-border bg-surface pl-1.5 pr-2 text-sm font-medium text-text hover:bg-neutral-50"
      >
        <span className="flex h-7 w-7 items-center justify-center rounded-full bg-primary-900 text-[11px] font-semibold text-white" aria-hidden="true">
          EC
        </span>
        <span className="hidden sm:inline">Exam Cell</span>
        <ChevronDown size={14} aria-hidden="true" />
      </button>
      {open && (
        <div role="menu" className="absolute right-0 top-full z-dropdown mt-1 w-60 rounded-md border border-border bg-surface py-1 shadow-elevated">
          <div className="border-b border-border px-3 py-2">
            <p className="text-sm font-medium text-text">Exam Cell</p>
            <p className="truncate text-xs text-text-muted">{user?.email}</p>
          </div>
          <Link
            role="menuitem"
            href="/change-password"
            onClick={() => setOpen(false)}
            className="flex min-h-[44px] items-center gap-2 px-3 text-sm text-text hover:bg-neutral-100"
          >
            <KeyRound size={15} aria-hidden="true" /> Change password
          </Link>
          <button
            type="button"
            role="menuitem"
            onClick={() => logout.mutate()}
            className="flex min-h-[44px] w-full items-center gap-2 px-3 text-left text-sm text-danger-text hover:bg-neutral-100"
          >
            <LogOut size={15} aria-hidden="true" /> Sign out
          </button>
        </div>
      )}
    </div>
  );
}

/**
 * Admin (exam cell) shell, screens 31–45: a top bar with the logo, the institute chip, global search, the bell and
 * the account menu; a sectioned left sidebar with the work queues' counts. Phones get the sidebar in a drawer.
 */
export function AdminShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const [mobileOpen, setMobileOpen] = useState(false);
  const fullBleed = FULL_BLEED.some((p) => pathname === p || pathname?.startsWith(`${p}/`));

  return (
    <div className="fixed inset-0 flex flex-col bg-background print:static print:h-auto">
      <header className="relative z-drawer flex h-14 shrink-0 items-center gap-3 border-b border-border bg-surface px-3 md:px-0 print:hidden">
        <button
          type="button"
          onClick={() => setMobileOpen(true)}
          aria-label="Open navigation menu"
          className="flex h-10 w-10 items-center justify-center rounded-md text-text hover:bg-neutral-100 md:hidden"
        >
          <Menu size={20} aria-hidden="true" />
        </button>
        <Link href="/admin/dashboard" className="flex shrink-0 items-center gap-2.5 whitespace-nowrap md:min-w-[248px] md:px-5">
          <span className="flex h-8 w-8 items-center justify-center rounded-md bg-primary-900 text-xs font-bold text-white" aria-hidden="true">
            ES
          </span>
          <span className="text-[15px] font-semibold text-text">Exam-Sync</span>
          <span className="hidden rounded bg-neutral-100 px-1.5 py-0.5 text-[11px] font-medium text-text-muted lg:inline">Exam Cell · Thapar Institute</span>
        </Link>
        <div className="hidden flex-1 justify-center px-4 md:flex">
          <GlobalSearch />
        </div>
        <div className="ml-auto flex items-center gap-2 md:pr-5">
          <span className="flex h-10 w-10 items-center justify-center rounded-md border border-border">
            <NotificationsBell primaryRole="ADMIN" />
          </span>
          <AccountMenu />
        </div>
      </header>

      <div className="flex min-h-0 flex-1 overflow-hidden print:overflow-visible">
        <aside className="hidden w-[248px] shrink-0 overflow-y-auto border-r border-border bg-surface md:block print:hidden" aria-label="Admin navigation">
          <SideNav />
        </aside>

        <Drawer open={mobileOpen} onOpenChange={setMobileOpen} title="Navigation" width={300}>
          <div className="-mx-5 -my-4">
            <div className="px-3 pt-3">
              <GlobalSearch />
            </div>
            <SideNav onNavigate={() => setMobileOpen(false)} />
          </div>
        </Drawer>

        <main className={cn('min-w-0 flex-1 print:overflow-visible', fullBleed ? 'flex flex-col overflow-hidden' : 'overflow-y-auto px-4 py-5 md:px-8 md:py-7')}>
          {children}
        </main>
      </div>
    </div>
  );
}
