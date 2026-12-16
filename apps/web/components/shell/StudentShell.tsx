'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Bell, BookOpen, CalendarDays, History, KeyRound, LogOut, UserRound, type LucideIcon } from 'lucide-react';
import { cn } from '@/components/ui/utils';
import { NotificationsBell } from '@/components/shell/NotificationsBell';
import { BrandLink, CountBadge, initialsOf, navItemClass } from '@/components/shell/shell-parts';
import { useIdentity } from '@/lib/identity/IdentityProvider';
import { useLogout } from '@/lib/mutations/useLogout';
import { useNavCounts } from '@/lib/queries/useNavCounts';
import { useStudentProfile } from '@/lib/queries/useStudentProfile';
import { STUDENT_NAV, isNavGroup, isNavItemActive, type NavLeaf } from '@/lib/navigation';
import { PageHeader, type PageHeaderProps } from '@/components/ui/PageHeader';

const ICONS: Record<string, LucideIcon> = {
  '/student/dashboard': CalendarDays,
  '/student/past': History,
  '/student/subjects': BookOpen,
  '/student/notifications': Bell,
};

/** Pages that live under a tab without sharing its path: one exam's detail belongs to "My exams". */
const EXTRA_ACTIVE: Record<string, string[]> = { '/student/dashboard': ['/student/exams'] };

const LEAVES = STUDENT_NAV.filter((e): e is NavLeaf => !isNavGroup(e));

function useActive(href: string | undefined): boolean {
  const pathname = usePathname();
  if (!href) return false;
  return isNavItemActive(pathname, href) || (EXTRA_ACTIVE[href] ?? []).some((p) => isNavItemActive(pathname, p));
}

export { initialsOf };

function useBadge(item: NavLeaf): number {
  const { data: counts } = useNavCounts();
  return item.badgeKey ? (counts?.[item.badgeKey] ?? 0) : 0;
}

function SideLink({ item }: { item: NavLeaf }) {
  const active = useActive(item.href);
  const count = useBadge(item);
  const Icon = ICONS[item.href ?? ''] ?? CalendarDays;
  return (
    <Link
      href={item.href ?? '#'}
      aria-current={active ? 'page' : undefined}
      className={navItemClass(active, 'min-h-[44px]')}
    >
      <Icon size={18} aria-hidden="true" />
      {item.label}
      <CountBadge count={count} label={`unread in ${item.label}`} className="ml-auto" />
    </Link>
  );
}

function TabLink({ item }: { item: NavLeaf }) {
  const active = useActive(item.href);
  const count = useBadge(item);
  const Icon = ICONS[item.href ?? ''] ?? CalendarDays;
  return (
    <Link
      href={item.href ?? '#'}
      aria-current={active ? 'page' : undefined}
      className={cn(
        'relative flex min-h-[56px] flex-1 flex-col items-center justify-center gap-0.5 text-2xs font-medium',
        active ? 'text-primary-800' : 'text-text-muted',
      )}
    >
      {active && <span aria-hidden="true" className="absolute inset-x-3 top-0 h-0.5 rounded-full bg-primary-700" />}
      <span className="relative">
        <Icon size={20} aria-hidden="true" strokeWidth={active ? 2.4 : 2} />
        <CountBadge count={count} label={`unread in ${item.label}`} className="absolute -right-3 -top-2" />
      </span>
      {item.label}
    </Link>
  );
}

/** Avatar button + small menu: profile, change password, sign out. */
function AccountMenu({ variant }: { variant: 'card' | 'avatar' }) {
  const { user } = useIdentity();
  const profile = useStudentProfile();
  const logout = useLogout();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const name = profile.data?.name ?? null;
  const initials = initialsOf(name, user?.email);

  useEffect(() => {
    function onClick(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    }
    document.addEventListener('mousedown', onClick);
    return () => document.removeEventListener('mousedown', onClick);
  }, []);

  const avatar = (size: string) => (
    <span className={cn('flex shrink-0 items-center justify-center rounded-full font-semibold', size)} aria-hidden="true">
      {initials}
    </span>
  );

  return (
    <div className="relative" ref={ref}>
      {variant === 'card' ? (
        <button
          type="button"
          onClick={() => setOpen((o) => !o)}
          aria-haspopup="menu"
          aria-expanded={open}
          aria-label="Account menu"
          className="flex w-full items-center gap-3 rounded-lg border border-border bg-neutral-50 p-3 text-left hover:bg-neutral-100"
        >
          {avatar('h-9 w-9 bg-primary-900 text-xs text-white')}
          <span className="min-w-0">
            <span className="block truncate text-sm font-semibold text-text">{name ?? user?.email ?? 'Student'}</span>
            {profile.data?.rollNumber && <span className="block font-mono text-xs text-text-muted">{profile.data.rollNumber}</span>}
          </span>
        </button>
      ) : (
        <button
          type="button"
          onClick={() => setOpen((o) => !o)}
          aria-haspopup="menu"
          aria-expanded={open}
          aria-label="Account menu"
          className="flex h-11 w-11 items-center justify-center rounded-full"
        >
          {avatar('h-9 w-9 bg-primary-100 text-xs text-primary-900')}
        </button>
      )}
      {open && (
        <div
          role="menu"
          className={cn(
            'absolute z-dropdown w-56 rounded-md border border-border bg-surface py-1 shadow-elevated',
            variant === 'card' ? 'bottom-full left-0 mb-2' : 'right-0 top-full mt-1',
          )}
        >
          <div className="border-b border-border px-3 py-2">
            <p className="truncate text-sm font-medium text-text">{name ?? 'Student'}</p>
            <p className="truncate text-xs text-text-muted">{profile.data?.email ?? user?.email}</p>
          </div>
          <Link
            role="menuitem"
            href="/student/subjects"
            onClick={() => setOpen(false)}
            className="flex min-h-[44px] items-center gap-2 px-3 text-sm text-text hover:bg-neutral-100"
          >
            <UserRound size={15} aria-hidden="true" /> Profile & subjects
          </Link>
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
 * Student shell (screens 26–30): desktop has a slim left sidebar (icons + labels, profile card at the bottom); phones
 * get a top bar (logo, bell, avatar) and a bottom tab bar — My exams, Past, Subjects, Notifications.
 */
export function StudentShell({ children }: { children: ReactNode }) {
  return (
    <div className="fixed inset-0 flex bg-background print:static">
      <aside className="hidden w-[232px] shrink-0 flex-col border-r border-border bg-surface md:flex" aria-label="Student navigation">
        <div className="px-5 py-5">
          <BrandLink href="/student/dashboard" />
        </div>
        <nav aria-label="Primary" className="flex flex-col gap-1 px-3">
          {LEAVES.map((item) => (
            <SideLink key={item.label} item={item} />
          ))}
        </nav>
        <div className="mt-auto p-3">
          <AccountMenu variant="card" />
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-16 shrink-0 items-center justify-between border-b border-border bg-surface px-4 md:hidden">
          <BrandLink href="/student/dashboard" />
          <div className="flex items-center gap-1">
            <NotificationsBell primaryRole="STUDENT" />
            <AccountMenu variant="avatar" />
          </div>
        </header>
        <main className="min-h-0 flex-1 overflow-y-auto">{children}</main>
        <nav aria-label="Primary" className="flex shrink-0 border-t border-border bg-surface pb-[env(safe-area-inset-bottom)] md:hidden">
          {LEAVES.map((item) => (
            <TabLink key={item.label} item={item} />
          ))}
        </nav>
      </div>
    </div>
  );
}

/** Page header used by every student page; on desktop it also carries the bell (phones have it in the top bar). */
export function StudentPageHeader({ eyebrow = 'Student', actions, ...props }: PageHeaderProps) {
  return (
    <div className="mx-auto w-full max-w-[1200px] px-4 pt-6 md:px-8 md:pt-9">
      <PageHeader
        eyebrow={eyebrow}
        {...props}
        actions={
          <>
            {actions}
            <span className="hidden h-11 w-11 items-center justify-center rounded-md border border-border bg-surface md:flex">
              <NotificationsBell primaryRole="STUDENT" />
            </span>
          </>
        }
      />
    </div>
  );
}

/** Content area padding shared by student pages. */
export const studentContent = 'mx-auto w-full max-w-[1200px] px-4 py-5 md:px-8 md:pb-10 md:pt-6';
