'use client';

import { useQuery } from '@tanstack/react-query';
import { apiFetch } from '../api-client';
import { hasStoredSession } from '../token-storage';
import type { ReportJobRow } from './types';

/** GET /report-jobs — ADMIN: newest report jobs. Re-checks every 4 s while any is still queued or generating. */
export function useReportJobs(limit = 20) {
  return useQuery({
    queryKey: ['report-jobs', 'recent', limit] as const,
    queryFn: () => apiFetch<ReportJobRow[]>('/report-jobs', { query: { limit: String(limit) } }),
    enabled: hasStoredSession(),
    refetchInterval: (q) => ((q.state.data ?? []).some((j) => j.status === 'PENDING' || j.status === 'RUNNING') ? 4_000 : false),
  });
}
