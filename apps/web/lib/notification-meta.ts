/**
 * Inbox categories, icons and "open it" links for notification event types. Kept apart from notification-text.ts
 * (wording) so the inbox, the bell and the dashboard share one mapping.
 */
export type NotificationCategory = 'QUIZZES' | 'SESSIONS' | 'ROOMS' | 'INVIGILATION' | 'INCIDENTS' | 'OTHER';
export type NotificationTone = 'danger' | 'warning' | 'success' | 'info' | 'neutral';
export type InboxRole = 'ADMIN' | 'FACULTY' | 'STUDENT';

export const CATEGORY_EVENTS: Record<Exclude<NotificationCategory, 'OTHER'>, string[]> = {
  QUIZZES: ['QUIZ_APPROVED', 'QUIZ_REJECTED', 'QUIZ_SUBMITTED'],
  SESSIONS: [
    'EXAM_SESSION_RESCHEDULED',
    'EXAM_SESSION_CANCELLED',
    'SUSPENSION_REQUESTED',
    'SUSPENSION_APPROVED',
    'SUSPENSION_REJECTED',
    'SUSPENSION_WITHDRAWN',
    'SEAT_ASSIGNED',
    'SEATING_ARRANGED_TOGETHER',
    'STUDENT_DETAINED',
    'STUDENT_DETAIN_LIFTED',
  ],
  ROOMS: [
    'ROOM_SHARE_REQUESTED',
    'ROOM_SHARE_ACCEPTED',
    'ROOM_SHARE_DECLINED',
    'ROOM_SHARE_CLOSED',
    'ROOM_HOLD_RELEASED',
    'BACKUP_ROOM_USED',
    'ROOM_REQUEST_SUBMITTED',
    'ROOM_REQUEST_APPROVED',
    'ROOM_REQUEST_REJECTED',
  ],
  INVIGILATION: ['INVIGILATOR_ASSIGNED', 'INVIGILATOR_REMOVED'],
  INCIDENTS: ['INCIDENT_STATUS_UPDATED'],
};

/** The student inbox's own filter chips — students only get exam, seat and permission notices. */
export const STUDENT_FILTER_EVENTS = {
  SEATS: ['SEAT_ASSIGNED'],
  SCHEDULE: ['EXAM_SESSION_RESCHEDULED', 'EXAM_SESSION_CANCELLED'],
  PERMISSION: ['STUDENT_DETAINED', 'STUDENT_DETAIN_LIFTED'],
} as const;

export function notificationCategory(eventType: string): NotificationCategory {
  for (const [cat, events] of Object.entries(CATEGORY_EVENTS)) {
    if (events.includes(eventType)) return cat as NotificationCategory;
  }
  return 'OTHER';
}

const DANGER = [
  'QUIZ_REJECTED',
  'EXAM_SESSION_CANCELLED',
  'ROOM_SHARE_DECLINED',
  'ROOM_REQUEST_REJECTED',
  'SUSPENSION_REJECTED',
  'STUDENT_DETAINED',
  'INVIGILATOR_REMOVED',
];
const SUCCESS = [
  'QUIZ_APPROVED',
  'ROOM_SHARE_ACCEPTED',
  'ROOM_REQUEST_APPROVED',
  'SUSPENSION_APPROVED',
  'SEAT_ASSIGNED',
  'STUDENT_DETAIN_LIFTED',
  'REPORT_READY',
];
const WARNING = [
  'ROOM_SHARE_REQUESTED',
  'EXAM_SESSION_RESCHEDULED',
  'SUSPENSION_REQUESTED',
  'ROOM_REQUEST_SUBMITTED',
  'BACKUP_ROOM_USED',
  'ROOM_HOLD_RELEASED',
];

export function notificationTone(eventType: string): NotificationTone {
  if (DANGER.includes(eventType)) return 'danger';
  if (SUCCESS.includes(eventType)) return 'success';
  if (WARNING.includes(eventType)) return 'warning';
  if (notificationCategory(eventType) === 'OTHER') return 'neutral';
  return 'info';
}

const str = (v: unknown) => (typeof v === 'string' && v ? v : null);

/** Where "Open …" goes for this notification and this reader's role; null when there is no page to open. */
export function notificationLink(
  eventType: string,
  payload: Record<string, unknown> | null | undefined,
  role: InboxRole,
): { href: string; label: string } | null {
  const p = payload ?? {};
  const base = role === 'ADMIN' ? '/admin' : role === 'FACULTY' ? '/faculty' : null;
  const sessionId = str(p.exam_session_id) ?? str(p.session_id);
  const quizId = str(p.quiz_id);

  if (role === 'STUDENT') {
    const exam = sessionId ? `/student/exams/${sessionId}` : '/student/dashboard';
    switch (eventType) {
      case 'SEAT_ASSIGNED':
        return { href: exam, label: 'View seat' };
      case 'EXAM_SESSION_RESCHEDULED':
      case 'STUDENT_DETAIN_LIFTED':
        return { href: exam, label: 'View exam' };
      case 'STUDENT_DETAINED':
        return { href: exam, label: 'View details' };
      default:
        return null;
    }
  }
  if (!base) return null;

  switch (notificationCategory(eventType)) {
    case 'QUIZZES':
      return quizId ? { href: `${base}/quizzes/${quizId}`, label: 'Open quiz' } : null;
    case 'ROOMS':
      if (eventType.startsWith('ROOM_SHARE_') && role === 'FACULTY') {
        return { href: '/faculty/room-shares', label: eventType === 'ROOM_SHARE_REQUESTED' ? 'Review request' : 'View request' };
      }
      if (eventType === 'ROOM_REQUEST_SUBMITTED' && role === 'ADMIN') return { href: '/admin/room-requests', label: 'Review request' };
      return sessionId ? { href: `${base}/exam-sessions/${sessionId}#section-rooms`, label: 'View rooms' } : null;
    case 'INVIGILATION':
      return role === 'FACULTY'
        ? { href: '/faculty/invigilation-duties', label: 'View duty' }
        : sessionId
          ? { href: `${base}/exam-sessions/${sessionId}`, label: 'Open session' }
          : null;
    case 'INCIDENTS':
      return { href: `${base}/incidents`, label: 'Open incident' };
    case 'SESSIONS':
      if (eventType === 'SUSPENSION_REQUESTED' && role === 'ADMIN') return { href: '/admin/suspension-requests', label: 'Review request' };
      return sessionId ? { href: `${base}/exam-sessions/${sessionId}`, label: 'Open session' } : null;
    default:
      return eventType === 'REPORT_READY' && role === 'ADMIN' ? { href: '/admin/reports', label: 'Open reports' } : null;
  }
}
