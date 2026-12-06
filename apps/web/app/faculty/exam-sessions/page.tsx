'use client';

import { Suspense } from 'react';
import { SessionsBoard } from '@/components/exam-session/SessionsBoard';

/**
 * FACULTY "Exam Sessions" — `GET /exam-sessions/board` self-scopes to sessions the calling faculty owns/co-instructs
 * (an actively-attached quiz) or created, same rule as `GET /exam-sessions`.
 */
export default function FacultyExamSessionsPage() {
  return (
    <Suspense fallback={null}>
      <SessionsBoard role="FACULTY" basePath="/faculty/exam-sessions" />
    </Suspense>
  );
}
