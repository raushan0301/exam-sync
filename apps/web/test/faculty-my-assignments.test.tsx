import { describe, expect, it, vi } from 'vitest';
import { screen, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { setTokens } from '@/lib/token-storage';
import { renderWithProviders } from './utils/renderWithProviders';
import { server } from './msw/server';
import { API_BASE_URL, FACULTY_USER, STUDENT_REFRESH_TOKEN, SESSION_TOKENS, setMockFaculty } from './msw/handlers';
import FacultyMyAssignmentsPage from '@/app/faculty/assignments/page';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
  usePathname: () => '/faculty/assignments',
}));

const TOKEN = 'faculty-my-assignments-token';
SESSION_TOKENS[TOKEN] = FACULTY_USER;
const NOW = '2026-01-01T00:00:00.000Z';

const row = (id: string, over: Record<string, unknown>) => ({
  id,
  facultyId: 'fac-1',
  subjectId: 's1',
  batchId: `b-${id}`,
  academicYear: '2026-27',
  semester: 5,
  role: 'PRIMARY_INSTRUCTOR',
  createdAt: NOW,
  updatedAt: NOW,
  endedAt: null,
  subject: { code: 'CS301', name: 'Database Management Systems' },
  batchLabel: '2023 A',
  studentCount: 68,
  ...over,
});

function setup(items: unknown[], newCount = 0) {
  setTokens(TOKEN, STUDENT_REFRESH_TOKEN);
  setMockFaculty([{ id: 'fac-1', userId: FACULTY_USER.id, name: 'Dr. Sharma', departmentId: 'd', employeeCode: 'E1', status: 'ACTIVE', createdAt: NOW, updatedAt: NOW }]);
  server.use(
    http.get(`${API_BASE_URL}/faculty/:id/assignments`, () => HttpResponse.json({ items, next_cursor: null })),
    http.get(`${API_BASE_URL}/me/nav-counts`, () => HttpResponse.json({ counts: { assignments: newCount } })),
  );
}

describe('Faculty — My Assignments', () => {
  it('groups the current term by subject with student counts, marks new rows and links to a prefilled new quiz', async () => {
    setup(
      [
        row('a1', {}),
        row('a2', { batchLabel: '2023 B', studentCount: 64, role: 'CO_INSTRUCTOR', createdAt: '2026-02-01T00:00:00.000Z' }),
        row('a3', { subjectId: 's2', subject: { code: 'CS302', name: 'Operating Systems' } }),
        row('a4', { academicYear: '2025-26', endedAt: NOW, subject: { code: 'CS204', name: 'Data Structures' } }),
      ],
      1,
    );

    renderWithProviders(<FacultyMyAssignmentsPage />);

    const subjects = await screen.findAllByTestId('assignment-subject');
    expect(subjects).toHaveLength(2);
    expect(subjects[0]).toHaveTextContent('CS301');
    expect(subjects[0]).toHaveTextContent('2 batches');
    const rows = within(subjects[0]).getAllByTestId('assignment-row');
    expect(rows[0]).toHaveTextContent('Batch 2023 A68 studentsPrimaryActive');
    expect(rows[1]).toHaveTextContent('Co-faculty');
    expect(rows[1]).toHaveTextContent('New since your last visit');
    expect(await screen.findByTestId('new-assignments')).toHaveTextContent('1 new assignment since your last visit');
    expect(within(rows[0]).getByRole('link', { name: /New quiz for this batch/ })).toHaveAttribute('href', '/faculty/quizzes/new?subject=s1&batch=b-a1');
    expect(screen.getByTestId('assignment-history-row')).toHaveTextContent('Data Structures');
  });

  it('shows the empty state when nothing is assigned', async () => {
    setup([]);
    renderWithProviders(<FacultyMyAssignmentsPage />);
    expect(await screen.findByTestId('assignments-empty')).toHaveTextContent('No subjects assigned yet');
  });
});
