'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { Bell, Check } from 'lucide-react';
import { IconButton } from '@/components/ui/IconButton';
import { Button } from '@/components/ui/Button';
import { cn } from '@/components/ui/utils';
import { useNotifications, useUnreadNotificationCount } from '@/lib/queries/useNotifications';
import { useMarkNotificationRead } from '@/lib/mutations/useNotificationMutations';
import { describeNotification } from '@/lib/notification-text';
import { notificationLink, type InboxRole } from '@/lib/notification-meta';
import { notificationTime } from '@/components/notifications/NotificationsInbox';

const NOTIFICATIONS_HREF_BY_ROLE: Record<string, string> = {
  ADMIN: '/admin/notifications',
  FACULTY: '/faculty/notifications',
  STUDENT: '/student/notifications',
};

/**
 * Header bell — a live quick-preview of `GET /me/notifications` (same self-scoped endpoint the full inbox uses): the
 * true unread total from `GET /me/notifications/unread-count`, the latest 5 (each opens its page and is markable read
 * inline), and "View all" to the role's inbox.
 */
export function NotificationsBell({ primaryRole }: { primaryRole: string | null }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const notificationsQuery = useNotifications({ limit: 5 });
  const unreadQuery = useUnreadNotificationCount();
  const markRead = useMarkNotificationRead();

  useEffect(() => {
    function onClick(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    }
    document.addEventListener('mousedown', onClick);
    return () => document.removeEventListener('mousedown', onClick);
  }, []);

  const items = notificationsQuery.data?.items ?? [];
  const unreadCount = unreadQuery.data?.unread ?? items.filter((n) => !n.readAt).length;
  const inboxHref = primaryRole ? NOTIFICATIONS_HREF_BY_ROLE[primaryRole] : undefined;

  return (
    <div className="relative" ref={ref}>
      <IconButton
        icon={<Bell size={18} />}
        aria-label={unreadCount > 0 ? `Notifications, ${unreadCount} unread` : 'Notifications'}
        onClick={() => setOpen((o) => !o)}
        className="relative"
      />
      {unreadCount > 0 && (
        <span
          aria-hidden="true"
          className="absolute right-1 top-1 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-danger-text px-1 text-[10px] font-semibold leading-none text-white"
        >
          {unreadCount > 9 ? '9+' : unreadCount}
        </span>
      )}

      {open && (
        <div
          role="menu"
          aria-label="Notifications"
          className="absolute right-0 z-dropdown mt-1 w-80 rounded-md border border-border bg-surface py-1 shadow-elevated"
        >
          <div className="flex items-center gap-2 border-b border-border px-3 py-2 text-sm font-semibold text-text">
            <Bell size={14} aria-hidden="true" />
            Notifications
            {unreadCount > 0 && (
              <span className="rounded-full bg-danger-text px-1.5 text-[10px] font-semibold leading-4 text-white">{unreadCount}</span>
            )}
          </div>

          {notificationsQuery.isLoading ? (
            <p className="px-3 py-4 text-sm text-text-muted">Loading…</p>
          ) : notificationsQuery.isError ? (
            <p className="px-3 py-4 text-sm text-danger-text">Couldn&apos;t load notifications.</p>
          ) : items.length === 0 ? (
            <p className="px-3 py-4 text-sm text-text-muted">You&apos;re all caught up — no notifications yet.</p>
          ) : (
            <ul className="max-h-80 overflow-y-auto">
              {items.map((n) => {
                const unread = !n.readAt;
                const { title } = describeNotification(n.eventType, n.payload);
                const link = primaryRole ? notificationLink(n.eventType, n.payload, primaryRole as InboxRole) : null;
                return (
                  <li key={n.id} className={cn('flex items-start justify-between gap-2 px-3 py-2 text-sm', unread && 'bg-primary-50')}>
                    <div className="flex min-w-0 flex-1 items-start gap-2">
                      {unread && <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-primary-600" aria-hidden="true" />}
                      <div className={cn('flex min-w-0 flex-col', !unread && 'pl-4')}>
                        {link ? (
                          <Link
                            href={link.href}
                            onClick={() => {
                              if (unread) markRead.mutate(n.id);
                              setOpen(false);
                            }}
                            className={cn('text-text hover:underline', unread && 'font-semibold')}
                          >
                            {title}
                          </Link>
                        ) : (
                          <span className={cn('text-text', unread && 'font-semibold')}>{title}</span>
                        )}
                        <span className="text-xs text-text-muted">{notificationTime(n.createdAt)}</span>
                      </div>
                    </div>
                    {unread && (
                      <IconButton
                        icon={<Check size={14} />}
                        aria-label="Mark read"
                        size="sm"
                        disabled={markRead.isPending}
                        onClick={() => markRead.mutate(n.id)}
                      />
                    )}
                  </li>
                );
              })}
            </ul>
          )}

          {inboxHref && (
            <div className="border-t border-border px-3 py-2">
              <Link href={inboxHref} onClick={() => setOpen(false)}>
                <Button variant="tertiary" size="sm" className="w-full">
                  View all
                </Button>
              </Link>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
