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

export function dayKey(d: Date): string {
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
}
