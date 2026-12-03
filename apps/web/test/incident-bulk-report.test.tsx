import { describe, expect, it, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { server } from './msw/server';
import { setTokens } from '@/lib/token-storage';
import { renderWithProviders } from './utils/renderWithProviders';
import { API_BASE_URL, VALID_ACCESS_TOKEN, VALID_REFRESH_TOKEN } from './msw/handlers';
import type { SeatingAssignment } from '@/lib/queries/types';

const push = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ push, replace: push }) }));

// Stand-in for the real form: one button submits the report with two picked students (the seat picker itself is
// covered elsewhere). Everything else in the module (schema, defaults, payload builder) is the real one.
vi.mock('@/components/incident/IncidentForm', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/components/incident/IncidentForm')>();
  const picked = [
    { seatId: 'seat-1', studentId: 'stu-1', quizId: 'quiz-1' },
    { seatId: 'seat-2', studentId: 'stu-2', quizId: 'quiz-1' },
  ] as SeatingAssignment[];
  return {
    ...actual,
    IncidentForm: ({ onSubmit, rootError }: { onSubmit: (v: unknown, a: SeatingAssignment[]) => void; rootError?: string }) => (
      <div>
        <button
          type="button"
          onClick={() =>
            onSubmit(
              { ...actual.defaultIncidentFormValues(), exam_session_id: 'session-1', room_id: 'room-1', incident_type: 'CHEATING_SUSPICION', severity: 'HIGH', description: 'Passing notes' },
              picked,
            )
          }
        >
          Submit report
        </button>
        {rootError && <p role="alert">{rootError}</p>}
      </div>
    ),
  };
});

import NewIncidentPage from '@/app/faculty/incidents/new/page';

describe('reporting one incident for several students', () => {
  it('sends ONE all-or-nothing request with every student', async () => {
    setTokens(VALID_ACCESS_TOKEN, VALID_REFRESH_TOKEN);
    const bodies: unknown[] = [];
    let singleCalls = 0;
    server.use(
      http.post(`${API_BASE_URL}/incidents/bulk`, async ({ request }) => {
        bodies.push(await request.json());
        return HttpResponse.json([], { status: 201 });
      }),
      http.post(`${API_BASE_URL}/incidents`, () => {
        singleCalls += 1;
        return HttpResponse.json({}, { status: 201 });
      }),
    );

    renderWithProviders(<NewIncidentPage />);
    await userEvent.click(screen.getByRole('button', { name: 'Submit report' }));

    await waitFor(() => expect(push).toHaveBeenCalledWith('/faculty/incidents'));
    expect(singleCalls).toBe(0);
    expect(bodies).toEqual([
      {
        exam_session_id: 'session-1',
        incident_type: 'CHEATING_SUSPICION',
        severity: 'HIGH',
        description: 'Passing notes',
        students: [
          { student_id: 'stu-1', seat_id: 'seat-1', quiz_id: 'quiz-1', room_id: 'room-1' },
          { student_id: 'stu-2', seat_id: 'seat-2', quiz_id: 'quiz-1', room_id: 'room-1' },
        ],
      },
    ]);
  });

  it('shows which student failed when nothing was saved', async () => {
    setTokens(VALID_ACCESS_TOKEN, VALID_REFRESH_TOKEN);
    push.mockClear();
    server.use(
      http.post(`${API_BASE_URL}/incidents/bulk`, () =>
        HttpResponse.json({ message: 'Student R-102: Student not found. Nothing was reported.' }, { status: 404 }),
      ),
    );

    renderWithProviders(<NewIncidentPage />);
    await userEvent.click(screen.getByRole('button', { name: 'Submit report' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Student R-102: Student not found. Nothing was reported.');
    expect(push).not.toHaveBeenCalled();
  });
});
