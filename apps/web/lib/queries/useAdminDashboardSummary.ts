'use client';

import { useQuery } from '@tanstack/react-query';
import { apiFetch } from '../api-client';
import { hasStoredSession } from '../token-storage';

export interface AdminAttentionItem {
  kind: 'incident' | 'roomRequest' | 'suspension' | 'quiz';
  id: string;
  at: string;
  severity?: string;
  roomNumber?: string | null;
  examSessionName?: string;
  facultyName?: string;
  subjectCode?: string;
  title?: string;
}

export interface AdminDashboardSummary {
  approvals: { waiting: number; oldestAt: string | null };
  suspensions: { pending: number; newestAt: string | null };
  roomRequests: { pending: number };
  incidents: { open: number; bySeverity: Record<string, number> };
  /** Exams per day ("YYYY-MM-DD"), cancelled ones left out. */
  week: Record<string, number>;
  attention: AdminAttentionItem[];
}

/** GET /dashboard/admin-summary — ADMIN: the dashboard's counts, computed by the database. Refreshed every minute. */
export function useAdminDashboardSummary(weekFrom: string, weekTo: string) {
  return useQuery({
    queryKey: ['dashboard', 'admin-summary', weekFrom, weekTo] as const,
    queryFn: () => apiFetch<AdminDashboardSummary>('/dashboard/admin-summary', { query: { week_from: weekFrom, week_to: weekTo } }),
    enabled: hasStoredSession(),
    refetchInterval: 60_000,
  });
}
