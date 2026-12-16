'use client';

import { useEffect, useState, useRef } from 'react';
import type { ReactNode } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  AlertTriangle,
  Bell,
  BookOpen,
  CalendarDays,
  CalendarRange,
  ChevronDown,
  ChevronRight,
  FileText,
  KeyRound,
  LayoutDashboard,
  LogOut,
  Menu,
  PanelLeftClose,
  PanelLeftOpen,
  Share2,
  ShieldCheck,
  type LucideIcon,
} from 'lucide-react';
import { cn } from '@/components/ui/utils';
import { Drawer } from '@/components/ui/Drawer';
import { IconButton } from '@/components/ui/IconButton';
import { NotificationsBell } from '@/components/shell/NotificationsBell';
import { BrandLink, CountBadge, initialsOf, navItemClass } from '@/components/shell/shell-parts';
import { useIdentity } from '@/lib/identity/IdentityProvider';
import { useLogout } from '@/lib/mutations/useLogout';
import { useMarkNavSeen } from '@/lib/mutations/useMarkNavSeen';
import { useMyFaculty } from '@/lib/queries/useFaculty';
import { useNavCounts } from '@/lib/queries/useNavCounts';
import { dashboardPathForRole, isNavGroup, isNavItemActive, type NavEntry, type NavLeaf } from '@/lib/navigation';

const ICONS: Record<string, LucideIcon> = {
  '/faculty/dashboard': LayoutDashboard,
  '/faculty/quizzes': FileText,
  '/faculty/assignments': BookOpen,
  '/faculty/room-shares': Share2,
  '/faculty/exam-sessions': CalendarDays,
  '/faculty/exam-calendar': CalendarRange,
  '/faculty/invigilation-duties': ShieldCheck,
  '/faculty/notifications': Bell,
};
const GROUP_ICONS: Record<string, LucideIcon> = { Incidents: AlertTriangle };

export interface AppShellProps {
  nav: NavEntry[];
  /** Admin: full persistent sidebar. Faculty: lighter/narrower sidebar. Student: no sidebar (top-bar only). */
  hasSidebar: boolean;
  sidebarStorageKey?: string;
  children: ReactNode;
}

function badgeLabel(item: NavLeaf): string {
  return item.seenKey ? `new in ${item.label}` : `waiting in ${item.label}`;
}

/**
 * Opening a "new since you looked" page clears its badge. Also fires when new
 * rows arrive while the page is already open, so the badge never lingers on
 * the page you are looking at.
 */
function useClearBadgeWhenOpen(item: NavLeaf, active: boolean, count: number) {
  const markSeen = useMarkNavSeen();
  const mutate = markSeen.mutate;
  useEffect(() => {
    if (active && item.seenKey && count > 0) mutate(item.seenKey);
  }, [active, item.seenKey, count, mutate]);
}

function NavLink({ item, onNavigate, siblingHrefs }: { item: NavLeaf; onNavigate?: () => void; siblingHrefs?: (string | undefined)[] }) {
  const pathname = usePathname();
  const active = isNavItemActive(pathname, item.href, siblingHrefs);
  const { data: counts } = useNavCounts();
  const count = item.badgeKey ? (counts?.[item.badgeKey] ?? 0) : 0;
  useClearBadgeWhenOpen(item, active, count);
  const Icon = ICONS[item.href ?? ''];

  if (!item.href) {
    return (
      <span
        className="flex min-h-[44px] items-center rounded-md px-3 py-2 text-sm text-text-subtle opacity-60"
        aria-disabled="true"
        title="Not yet available"
      >
        {item.label}
      </span>
    );
  }

  return (
    <Link
      href={item.href}
      onClick={onNavigate}
      aria-current={active ? 'page' : undefined}
      className={navItemClass(active, 'min-h-[44px] py-2')}
    >
      {Icon && <Icon size={18} aria-hidden="true" className="shrink-0" />}
      {item.label}
      <CountBadge count={count} label={badgeLabel(item)} />
    </Link>
  );
}

/** Collapsed sidebar: icons only, each still named for screen readers and on hover. */
function RailLink({ item, icon: Icon, label, activeHrefs, badgeCount }: { item: NavLeaf; icon: LucideIcon; label: string; activeHrefs: (string | undefined)[]; badgeCount: number }) {
  const pathname = usePathname();
  const active = activeHrefs.some((h) => isNavItemActive(pathname, h));
  useClearBadgeWhenOpen(item, isNavItemActive(pathname, item.href, activeHrefs), badgeCount);
  return (
    <Link href={item.href ?? '#'} aria-label={label} title={label} aria-current={active ? 'page' : undefined} className={navItemClass(active, 'relative h-11 w-11 justify-center')}>
      <Icon size={19} aria-hidden="true" className="shrink-0" />
      <CountBadge count={badgeCount} label={`waiting in ${label}`} className="absolute -right-1 -top-1" />
    </Link>
  );
}

function NavRail({ nav }: { nav: NavEntry[] }) {
  const { data: counts } = useNavCounts();
  const countOf = (i: NavLeaf) => (i.badgeKey ? (counts?.[i.badgeKey] ?? 0) : 0);
  return (
    <nav aria-label="Primary" className="flex flex-col items-center gap-1">
      {nav.map((entry) => {
        const items = isNavGroup(entry) ? entry.items : [entry];
        const Icon = isNavGroup(entry) ? GROUP_ICONS[entry.label] : ICONS[entry.href ?? ''];
        if (!Icon || !items[0]) return null;
        return (
          <RailLink
            key={entry.label}
            item={items[0]}
            icon={Icon}
            label={entry.label}
            activeHrefs={items.map((i) => i.href)}
            badgeCount={items.reduce((n, i) => n + countOf(i), 0)}
          />
        );
      })}
    </nav>
  );
}

function NavTree({ nav, onNavigate }: { nav: NavEntry[]; onNavigate?: () => void }) {
  return (
    <nav aria-label="Primary" className="flex flex-col gap-1 px-3">
      {nav.map((entry) =>
        isNavGroup(entry) ? (
          <NavGroupItem key={entry.label} entry={entry} onNavigate={onNavigate} />
        ) : (
          <NavLink key={entry.label} item={entry} onNavigate={onNavigate} />
        ),
      )}
    </nav>
  );
}

function NavGroupItem({ entry, onNavigate }: { entry: { label: string; items: NavLeaf[] }; onNavigate?: () => void }) {
  const pathname = usePathname();
  const { data: counts } = useNavCounts();
  const Icon = GROUP_ICONS[entry.label];
  const groupTotal = entry.items.reduce((sum, i) => sum + (i.badgeKey ? (counts?.[i.badgeKey] ?? 0) : 0), 0);
  const containsActive = entry.items.some((i) => isNavItemActive(pathname, i.href));
  const [open, setOpen] = useState(containsActive);
  // `containsActive` is recomputed every render from `pathname`, but the
  // `useState` initializer above only seeds `open` once, at mount — a
  // client-side navigation straight to a page inside this group (not via
  // clicking this toggle) would otherwise leave the group visually
  // collapsed while its own page is the active one. Re-sync whenever the
  // active-state crosses into this group; never force it closed once the
  // user has expanded/collapsed it by hand while already inside the group
  // (this only fires on the true/false transition, not every render).
  const wasActiveRef = useRef(containsActive);
  useEffect(() => {
    if (containsActive && !wasActiveRef.current) {
      setOpen(true);
    }
    wasActiveRef.current = containsActive;
  }, [containsActive]);

  return (
    <div>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className={navItemClass(false, 'min-h-[44px] w-full py-2 text-left')}
        aria-expanded={open}
      >
        {Icon && <Icon size={18} aria-hidden="true" className="shrink-0" />}
        <span className="flex flex-1 items-center gap-2">
          {entry.label}
          {/* Children already show their own numbers when open; the total is for the closed group. */}
          {!open && <CountBadge count={groupTotal} label={`waiting in ${entry.label}`} />}
        </span>
        {open ? <ChevronDown size={14} aria-hidden="true" /> : <ChevronRight size={14} aria-hidden="true" />}
      </button>
      {open && (
        <div className="ml-5 flex flex-col gap-0.5 border-l border-border pl-2">
          {entry.items.map((item) => (
            <NavLink key={item.label} item={item} onNavigate={onNavigate} siblingHrefs={entry.items.map((i) => i.href)} />
          ))}
        </div>
      )}
    </div>
  );
}

function TopBar({
  onMenuClick,
  showMenuButton,
  onToggleCollapse,
  collapsed,
  showCollapseButton,
}: {
  onMenuClick: () => void;
  showMenuButton: boolean;
  onToggleCollapse?: () => void;
  collapsed?: boolean;
  showCollapseButton?: boolean;
}) {
  const { user, primaryRole } = useIdentity();
  const isFaculty = primaryRole === 'FACULTY';
  const me = useMyFaculty(isFaculty);
  const name = me.data?.name ?? user?.email ?? '—';
  const logout = useLogout();
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    function onClick(e: MouseEvent) {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) setMenuOpen(false);
    }
    document.addEventListener('mousedown', onClick);
    return () => document.removeEventListener('mousedown', onClick);
  }, []);

  return (
    <header className="relative z-drawer flex h-16 shrink-0 items-center justify-between border-b border-border bg-surface px-3 sm:px-4 print:hidden">
      <div className="flex items-center gap-2">
        {showMenuButton && <IconButton icon={<Menu size={20} />} aria-label="Open navigation menu" onClick={onMenuClick} className="md:hidden" />}
        {showCollapseButton && (
          <IconButton
            icon={collapsed ? <PanelLeftOpen size={18} /> : <PanelLeftClose size={18} />}
            aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            onClick={onToggleCollapse}
            className="hidden md:inline-flex"
          />
        )}
        <BrandLink href={dashboardPathForRole(primaryRole)} chip={isFaculty ? 'Faculty · Thapar Institute' : undefined} className="px-1" />
      </div>

      <div className="flex items-center gap-2">
        <span className="flex h-11 w-11 items-center justify-center rounded-md border border-border">
          <NotificationsBell primaryRole={primaryRole} />
        </span>
        <div className="relative" ref={menuRef}>
          <button
            type="button"
            onClick={() => setMenuOpen((o) => !o)}
            className="flex min-h-[44px] items-center gap-2 rounded-md border border-border bg-surface px-1.5 text-sm font-medium text-text hover:bg-neutral-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary-500"
            aria-haspopup="menu"
            aria-expanded={menuOpen}
          >
            <span aria-hidden="true" className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-primary-900 text-xs font-semibold text-white">
              {initialsOf(me.data?.name, user?.email)}
            </span>
            {/* Phones: initials only — a full name crowded the bell and title off the header. */}
            <span className="sr-only sm:not-sr-only sm:max-w-[200px] sm:truncate">{name}</span>
            <ChevronDown size={14} aria-hidden="true" className="hidden sm:block" />
          </button>
          {menuOpen && (
            <div role="menu" className="absolute right-0 z-dropdown mt-1 w-60 rounded-md border border-border bg-surface py-1 shadow-elevated">
              <div className="border-b border-border px-3 py-2">
                <p className="truncate text-sm font-medium text-text">{name}</p>
                {me.data?.name && <p className="truncate text-xs text-text-muted">{user?.email}</p>}
              </div>
              <Link
                role="menuitem"
                href="/change-password"
                onClick={() => setMenuOpen(false)}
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
      </div>
    </header>
  );
}

function BottomBarLink({ entry }: { entry: NavLeaf }) {
  const pathname = usePathname();
  const active = isNavItemActive(pathname, entry.href);
  const { data: counts } = useNavCounts();
  const count = entry.badgeKey ? (counts?.[entry.badgeKey] ?? 0) : 0;
  useClearBadgeWhenOpen(entry, active, count);
  return (
    <Link
      href={entry.href ?? '#'}
      aria-disabled={!entry.href}
      className={cn(
        'flex min-h-[44px] flex-1 items-center justify-center gap-1 px-1 text-center text-xs',
        entry.href ? 'text-text' : 'pointer-events-none text-text-subtle opacity-60',
      )}
    >
      {entry.label}
      {count > 0 && (
        <span
          role="status"
          aria-label={`${count} ${badgeLabel(entry)}`}
          className="flex h-4 min-w-[16px] items-center justify-center rounded-full bg-danger-text px-1 text-2xs font-semibold leading-none text-white"
        >
          {count > 99 ? '99+' : count}
        </span>
      )}
    </Link>
  );
}

const SIDEBAR_EXPANDED_WIDTH = 248;
const SIDEBAR_COLLAPSED_WIDTH = 72;

export function AppShell({ nav, hasSidebar, sidebarStorageKey = 'exam_sync_sidebar_collapsed', children }: AppShellProps) {
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);

  useEffect(() => {
    if (!hasSidebar) return;
    try {
      const stored = window.localStorage.getItem(sidebarStorageKey);
      if (stored === 'true') setCollapsed(true);
    } catch {
      // localStorage unavailable — collapse state just won't persist.
    }
  }, [hasSidebar, sidebarStorageKey]);

  function toggleCollapsed() {
    setCollapsed((c) => {
      const next = !c;
      try {
        window.localStorage.setItem(sidebarStorageKey, String(next));
      } catch {
        // non-fatal
      }
      return next;
    });
  }

  return (
    <div className="fixed inset-0 flex flex-col bg-background print:static print:h-auto">
      <TopBar
        onMenuClick={() => setMobileOpen(true)}
        showMenuButton={hasSidebar}
        onToggleCollapse={toggleCollapsed}
        collapsed={collapsed}
        showCollapseButton={hasSidebar}
      />
      <div className="flex min-h-0 flex-1 overflow-hidden print:overflow-visible">
        {hasSidebar && (
          <aside
            className="hidden shrink-0 overflow-y-auto border-r border-border bg-surface py-4 transition-[width] duration-150 ease md:block print:hidden"
            style={{ width: collapsed ? SIDEBAR_COLLAPSED_WIDTH : SIDEBAR_EXPANDED_WIDTH }}
          >
            {collapsed ? <NavRail nav={nav} /> : <NavTree nav={nav} />}
          </aside>
        )}

        {hasSidebar && (
          <Drawer open={mobileOpen} onOpenChange={setMobileOpen} title="Navigation" width={280}>
            <NavTree nav={nav} onNavigate={() => setMobileOpen(false)} />
          </Drawer>
        )}

        <main className="min-w-0 flex-1 overflow-y-auto px-4 py-4 sm:px-6 sm:py-6 print:overflow-visible">{children}</main>
      </div>

      {!hasSidebar && (
        <nav aria-label="Primary" className="flex shrink-0 items-center justify-around border-t border-border bg-surface py-1 md:hidden">
          {nav.map((entry) => (isNavGroup(entry) ? null : <BottomBarLink key={entry.label} entry={entry} />))}
        </nav>
      )}
    </div>
  );
}
