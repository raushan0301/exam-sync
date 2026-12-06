'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import {
  AlertTriangle,
  Armchair,
  ArrowLeft,
  Ban,
  Bell,
  BellOff,
  CalendarClock,
  CalendarX2,
  CheckCheck,
  ClipboardList,
  DoorOpen,
  FileText,
  ShieldCheck,
} from 'lucide-react';
import { Button, ErrorState, Skeleton } from '@/components/ui';
import { cn } from '@/components/ui/utils';
import { useNotificationsFeed, useUnreadNotificationCount } from '@/lib/queries/useNotifications';
import { useMarkAllNotificationsRead, useMarkNotificationRead } from '@/lib/mutations/useNotificationMutations';
import { mapError } from '@/lib/error-mapping';
import { notificationTime } from '@/lib/notification-time';
import { describeNotification } from '@/lib/notification-text';
import { StudentPageHeader, studentContent } from '@/components/shell/StudentShell';
import {
  CATEGORY_EVENTS,
  STUDENT_FILTER_EVENTS,
  notificationCategory,
  notificationLink,
  notificationTone,
  type InboxRole,
  type NotificationCategory,
  type NotificationTone,
} from '@/lib/notification-meta';
import type { Notification } from '@/lib/queries/types';

type StudentFilter = keyof typeof STUDENT_FILTER_EVENTS;
type Tab = 'ALL' | 'UNREAD' | Exclude<NotificationCategory, 'OTHER'> | StudentFilter;

const STUDENT_TABS: { value: Tab; label: string }[] = [
  { value: 'ALL', label: 'All' },
  { value: 'UNREAD', label: 'Unread' },
  { value: 'SEATS', label: 'Seats' },
  { value: 'SCHEDULE', label: 'Schedule changes' },
  { value: 'PERMISSION', label: 'Permission' },
];

/** Per-event icons where the category icon is too generic (the student notices). */
const EVENT_ICON: Record<string, typeof Bell> = {
  SEAT_ASSIGNED: Armchair,
  EXAM_SESSION_RESCHEDULED: CalendarClock,
  EXAM_SESSION_CANCELLED: CalendarX2,
  STUDENT_DETAINED: Ban,
  STUDENT_DETAIN_LIFTED: ShieldCheck,
};

function tabEvents(tab: Tab): string[] | undefined {
  if (tab === 'ALL' || tab === 'UNREAD') return undefined;
  if (tab in STUDENT_FILTER_EVENTS) return [...STUDENT_FILTER_EVENTS[tab as StudentFilter]];
  return CATEGORY_EVENTS[tab as Exclude<NotificationCategory, 'OTHER'>];
}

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

export { notificationTime } from '@/lib/notification-time';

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
  const Icon = EVENT_ICON[notification.eventType] ?? CATEGORY_ICON[category];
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
      <div className="flex min-w-0 flex-1 flex-col gap-1.5 sm:flex-row sm:items-start sm:gap-3">
        <div className="min-w-0 flex-1">
          <p className="flex flex-wrap items-center gap-x-1.5 text-sm text-text">
            {unread && <span className="h-2 w-2 shrink-0 rounded-full bg-primary-700" aria-label="Unread" role="img" />}
            <span className={cn(unread ? 'font-semibold' : 'font-medium')}>{title}</span>
            <span className="text-xs text-text-subtle">· {notificationTime(notification.createdAt)}</span>
          </p>
          {body && <p className="mt-0.5 text-sm text-text-muted">{body}</p>}
        </div>
        {(link || unread) && (
          <div className="flex shrink-0 flex-row-reverse items-center justify-end gap-4 sm:flex-row sm:gap-3">
            {unread && (
              <button
                type="button"
                onClick={() => markRead.mutate(notification.id)}
                disabled={markRead.isPending}
                className="min-h-[32px] text-xs font-medium text-text-muted hover:text-text sm:min-h-0 sm:opacity-0 sm:focus:opacity-100 sm:group-hover:opacity-100"
              >
                Mark as read
              </button>
            )}
            {link && (
              <Link
                href={link.href}
                onClick={() => unread && markRead.mutate(notification.id)}
                className="min-h-[32px] content-center text-sm font-medium text-primary-700 hover:underline sm:min-h-0"
              >
                {link.label}
              </Link>
            )}
          </div>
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
  const isStudent = role === 'STUDENT';
  const tabs = isStudent ? STUDENT_TABS : TABS.filter((t) => !t.roles || t.roles.includes(role));
  const unreadQuery = useUnreadNotificationCount();
  const markAll = useMarkAllNotificationsRead();
  const unread = unreadQuery.data?.unread ?? 0;

  const feed = useNotificationsFeed({
    unread: tab === 'UNREAD',
    events: tabEvents(tab),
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

  function renderBody() {
    return feed.isLoading ? (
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
          {tab === 'ALL'
            ? isStudent
              ? 'Seat, schedule and permission updates will appear here.'
              : 'New approvals, requests and exam alerts will appear here.'
            : 'Nothing here — try another tab.'}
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
    );
  }

  const markAllButton = (
    <Button
      variant="secondary"
      leadingIcon={<CheckCheck size={16} aria-hidden="true" />}
      onClick={() => markAll.mutate()}
      loading={markAll.isPending}
      disabled={unread === 0}
    >
      Mark all as read
    </Button>
  );

  const tabBar = isStudent ? (
    <div role="tablist" aria-label="Notification filters" className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 md:mx-0 md:px-0">
      {tabs.map((t) => (
        <button
          key={t.value}
          type="button"
          role="tab"
          aria-selected={tab === t.value}
          onClick={() => setTab(t.value)}
          className={cn(
            'min-h-[36px] shrink-0 whitespace-nowrap rounded-full border px-4 text-sm font-medium',
            tab === t.value ? 'border-primary-900 bg-primary-900 text-white' : 'border-border-strong bg-surface text-text hover:bg-neutral-50',
          )}
        >
          {t.label}
          {t.value === 'UNREAD' && unread > 0 && ` (${unread})`}
        </button>
      ))}
    </div>
  ) : null;

  if (isStudent) {
    return (
      <>
        <StudentPageHeader title="Notifications" subtitle="Seat assignments, schedule changes and exam permissions" actions={markAllButton} />
        <div className={cn(studentContent, 'flex max-w-3xl flex-col gap-5 md:mx-0')}>
          {tabBar}
          {renderBody()}
        </div>
      </>
    );
  }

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
        {markAllButton}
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

      {renderBody()}
    </div>
  );
}
