'use client';

import { Suspense } from 'react';
import { SessionsBoard } from '@/components/exam-session/SessionsBoard';

/**
 * ADMIN "Exam Sessions" — every session, read-only (faculty drive the lifecycle; see
 * `apps/web/app/admin/exam-sessions/[id]/page.tsx`). Rows with a room request or suspension waiting on the admin are
 * flagged and gathered under "Needs action".
 */
export default function AdminExamSessionsPage() {
  return (
    <Suspense fallback={null}>
      <SessionsBoard role="ADMIN" basePath="/admin/exam-sessions" />
    </Suspense>
  );
}
