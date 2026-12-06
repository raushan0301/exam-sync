'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { AlertTriangle, ArrowLeft, Bell, BellOff, CalendarClock, CheckCheck, ClipboardList, DoorOpen, FileText, ShieldCheck } from 'lucide-react';
import { Button, ErrorState, Skeleton } from '@/components/ui';
import { cn } from '@/components/ui/utils';
import { useNotificationsFeed, useUnreadNotificationCount } from '@/lib/queries/useNotifications';
import { useMarkAllNotificationsRead, useMarkNotificationRead } from '@/lib/mutations/useNotificationMutations';
import { mapError } from '@/lib/error-mapping';
import { describeNotification } from '@/lib/notification-text';
import {
  CATEGORY_EVENTS,
  notificationCategory,
  notificationLink,
  notificationTone,
  type InboxRole,
  type NotificationCategory,
  type NotificationTone,
} from '@/lib/notification-meta';
import type { Notification } from '@/lib/queries/types';

type Tab = 'ALL' | 'UNREAD' | Exclude<NotificationCategory, 'OTHER'>;

const TABS: { value: Tab; label: string; roles?: InboxRole[] }[] = [
  { value: 'ALL', label: 'All' },
  { value: 'UNREAD', label: 'Unread' },
  { value: 'QUIZZES', label: 'Quizzes', roles: ['ADMIN', 'FACULTY'] },
  { value: 'SESSIONS', label: 'Exam sessions' },
  { value: 'ROOMS', label: 'Rooms', roles: ['ADMIN', 'FACULTY'] },
  { value: 'INVIGILATION', label: 'Invigilation', roles: ['ADMIN', 'FACULTY'] },
  { value: 'INCIDENTS', label: 'Incidents', roles: ['ADMIN', 'FACULTY'] },
];

const TONE_CIRCLE: Record<NotificationTone, string> = {
  danger: 'bg-danger-bg text-danger-text',
  warning: 'bg-warning-bg text-warning-text',
  success: 'bg-success-bg text-success-text',
  info: 'bg-info-bg text-info-text',
  neutral: 'bg-neutral-100 text-text-muted',
};

const CATEGORY_ICON: Record<NotificationCategory, typeof Bell> = {
  QUIZZES: FileText,
  SESSIONS: CalendarClock,
  ROOMS: DoorOpen,
  INVIGILATION: ShieldCheck,
  INCIDENTS: AlertTriangle,
  OTHER: ClipboardList,
};

const DASHBOARD_HREF: Record<InboxRole, string> = { ADMIN: '/admin/dashboard', FACULTY: '/faculty/dashboard', STUDENT: '/student/dashboard' };

/** "12m ago", "2h ago", "Yesterday, 16:40", "04 Dec". */
export function notificationTime(iso: string, now = new Date()): string {
  const d = new Date(iso);
  const mins = Math.round((now.getTime() - d.getTime()) / 60_000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  const time = d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  if (dayKey(d) === dayKey(now)) return `${Math.round(mins / 60)}h ago`;
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (dayKey(d) === dayKey(yesterday)) return `Yesterday, ${time}`;
  return d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short' });
}

function dayKey(d: Date): string {
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
}

function groupLabel(iso: string, now = new Date()): string {
  const d = new Date(iso);
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const days = Math.floor((startOfToday.getTime() - new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()) / 86_400_000);
  if (days <= 0) return 'Today';
  if (days === 1) return 'Yesterday';
  if (days < 7) return 'Earlier this week';
  return 'Older';
}

function NotificationRow({ notification, role }: { notification: Notification; role: InboxRole }) {
  const markRead = useMarkNotificationRead();
  const unread = !notification.readAt;
  const { title, body } = describeNotification(notification.eventType, notification.payload);
  const category = notificationCategory(notification.eventType);
  const Icon = CATEGORY_ICON[category];
  const link = notificationLink(notification.eventType, notification.payload, role);

  return (
    <li
      data-testid="notification-row"
      data-unread={unread || undefined}
      className={cn('group flex items-start gap-3 px-4 py-3', unread && 'bg-primary-50/60')}
    >
      <span className={cn('flex h-9 w-9 shrink-0 items-center justify-center rounded-full', TONE_CIRCLE[notificationTone(notification.eventType)])}>
        <Icon size={16} aria-hidden="true" />
      </span>
      <div className="min-w-0 flex-1">
        <p className="flex flex-wrap items-center gap-x-1.5 text-sm text-text">
          {unread && <span className="h-2 w-2 shrink-0 rounded-full bg-primary-700" aria-label="Unread" role="img" />}
          <span className={cn(unread ? 'font-semibold' : 'font-medium')}>{title}</span>
          <span className="text-xs text-text-subtle">· {notificationTime(notification.createdAt)}</span>
        </p>
        {body && <p className="mt-0.5 text-sm text-text-muted">{body}</p>}
      </div>
      <div className="flex shrink-0 flex-col items-end gap-1 sm:flex-row sm:items-center sm:gap-3">
        {unread && (
          <button
            type="button"
            onClick={() => markRead.mutate(notification.id)}
            disabled={markRead.isPending}
            className="text-xs font-medium text-text-muted hover:text-text sm:opacity-0 sm:focus:opacity-100 sm:group-hover:opacity-100"
          >
            Mark as read
          </button>
        )}
        {link && (
          <Link
            href={link.href}
            onClick={() => unread && markRead.mutate(notification.id)}
            className="text-sm font-medium text-primary-700 hover:underline"
          >
            {link.label}
          </Link>
        )}
      </div>
    </li>
  );
}

/**
 * Notifications inbox (screen 23), shared by admin, faculty and student — `GET /me/notifications` is self-scoped.
 * Category tabs filter server-side by event type; "Unread" by `readAt`. `readAt === null` is the only unread signal
 * (the model's `status` is outbox delivery state, a different axis).
 */
export function NotificationsInbox({ role = 'FACULTY' }: { role?: InboxRole }) {
  const [tab, setTab] = useState<Tab>('ALL');
  const tabs = TABS.filter((t) => !t.roles || t.roles.includes(role));
  const unreadQuery = useUnreadNotificationCount();
  const markAll = useMarkAllNotificationsRead();
  const unread = unreadQuery.data?.unread ?? 0;

  const feed = useNotificationsFeed({
    unread: tab === 'UNREAD',
    events: tab !== 'ALL' && tab !== 'UNREAD' ? CATEGORY_EVENTS[tab] : undefined,
  });

  const items = useMemo(() => feed.data?.pages.flatMap((p) => p.items) ?? [], [feed.data]);
  const groups = useMemo(() => {
    const out: { label: string; items: Notification[] }[] = [];
    for (const n of items) {
      const label = groupLabel(n.createdAt);
      const last = out[out.length - 1];
      if (last && last.label === label) last.items.push(n);
      else out.push({ label, items: [n] });
    }
    return out;
  }, [items]);

  return (
    <div className="flex flex-col gap-5">
      <header className="flex flex-wrap items-end justify-between gap-3 border-b border-border pb-4">
        <div>
          <Link href={DASHBOARD_HREF[role]} className="inline-flex items-center gap-1 text-xs font-medium text-text-muted hover:text-text">
            <ArrowLeft size={14} aria-hidden="true" />
            Dashboard
          </Link>
          <h1 className="mt-1 text-xl font-semibold text-text">Notifications</h1>
        </div>
        <Button
          variant="secondary"
          leadingIcon={<CheckCheck size={16} aria-hidden="true" />}
          onClick={() => markAll.mutate()}
          loading={markAll.isPending}
          disabled={unread === 0}
        >
          Mark all as read
        </Button>
      </header>

      <div role="tablist" aria-label="Notification categories" className="flex gap-1 overflow-x-auto border-b border-border">
        {tabs.map((t) => (
          <button
            key={t.value}
            type="button"
            role="tab"
            aria-selected={tab === t.value}
            onClick={() => setTab(t.value)}
            className={cn(
              '-mb-px whitespace-nowrap border-b-2 px-3 py-2 text-sm font-medium',
              tab === t.value ? 'border-primary-700 text-text' : 'border-transparent text-text-muted hover:text-text',
            )}
          >
            {t.label}
            {t.value === 'UNREAD' && unread > 0 && ` (${unread})`}
          </button>
        ))}
      </div>

      {feed.isLoading ? (
        <div className="flex flex-col gap-3">
          {Array.from({ length: 5 }).map((_, i) => (
            <Skeleton key={i} className="h-14 w-full" />
          ))}
        </div>
      ) : feed.isError ? (
        <ErrorState
          title={mapError(feed.error).title}
          description={mapError(feed.error).description}
          onRetry={() => feed.refetch()}
          retrying={feed.isFetching}
        />
      ) : items.length === 0 ? (
        <div
          className="flex flex-col items-center gap-2 rounded-lg border border-border bg-surface px-6 py-12 text-center"
          data-testid="notifications-empty"
        >
          <span className="flex h-10 w-10 items-center justify-center rounded-full bg-neutral-100 text-text-muted">
            <BellOff size={18} aria-hidden="true" />
          </span>
          <p className="font-semibold text-text">You&apos;re all caught up.</p>
          <p className="text-sm text-text-muted">
            {tab === 'ALL' ? 'New approvals, requests and exam alerts will appear here.' : 'Nothing here — try another tab.'}
          </p>
        </div>
      ) : (
        <div className="flex flex-col gap-5">
          {groups.map((g) => (
            <section key={g.label} aria-label={g.label}>
              <h2 className="mb-2 text-xs font-semibold uppercase tracking-wide text-text-muted">{g.label}</h2>
              <ul className="divide-y divide-border overflow-hidden rounded-lg border border-border bg-surface">
                {g.items.map((n) => (
                  <NotificationRow key={n.id} notification={n} role={role} />
                ))}
              </ul>
            </section>
          ))}
          {feed.hasNextPage && (
            <div className="flex justify-center">
              <Button variant="secondary" onClick={() => feed.fetchNextPage()} loading={feed.isFetchingNextPage}>
                Load more
              </Button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
