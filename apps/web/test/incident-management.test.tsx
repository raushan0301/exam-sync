import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { server } from './msw/server';
import { setTokens } from '@/lib/token-storage';
import { renderWithProviders } from './utils/renderWithProviders';
import {
  setMockIncidents,
  setMockIncidentHistory,
  setIncidentNotInvigilator,
  setMockFaculty,
  setMockExamSessions,
  setMockRooms,
  setMockInvigilators,
  INCIDENTS,
  API_BASE_URL,
  SESSION_TOKENS,
  ADMIN_USER,
  FACULTY_USER,
  STUDENT_REFRESH_TOKEN,
  type MockIncident,
} from './msw/handlers';
import { getAvailableActionsForStatus } from '@/lib/incident-workflow';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  useParams: () => ({}),
}));

import NewIncidentPage from '@/app/faculty/incidents/new/page';
import FacultyIncidentsPage from '@/app/faculty/incidents/page';
import AdminIncidentsPage from '@/app/admin/incidents/page';
import { SessionIncidentsPanel } from '@/components/exam-session/SessionIncidentsPanel';
import type { ExamSessionDetail } from '@/lib/queries/types';

const NOW = '2026-01-01T00:00:00.000Z';
const FACULTY_TOKEN = 'incident-faculty-token';
const ADMIN_TOKEN = 'incident-admin-token';
SESSION_TOKENS[FACULTY_TOKEN] = FACULTY_USER;
SESSION_TOKENS[ADMIN_TOKEN] = ADMIN_USER;

function signInAsFaculty() {
  setTokens(FACULTY_TOKEN, STUDENT_REFRESH_TOKEN);
}
function signInAsAdmin() {
  setTokens(ADMIN_TOKEN, STUDENT_REFRESH_TOKEN);
}

function makeIncident(overrides: Partial<MockIncident> = {}): MockIncident {
  return {
    id: 'inc-1',
    incidentType: 'CHEATING_SUSPICION',
    severity: 'HIGH',
    status: 'OPEN',
    examSessionId: 'session-1',
    description: 'Student found with notes.',
    reporterId: FACULTY_USER.id,
    createdAt: NOW,
    ...overrides,
  };
}

const SESSION_ID = '11111111-1111-4111-8111-111111111111';
const CANCELLED_SESSION_ID = '22222222-2222-4222-8222-222222222222';
const ROOM_ID = '33333333-3333-4333-8333-333333333333';

/** Seeds the faculty's own invigilation duties — the form's exam-session dropdown is built from these. */
function seedDuties(
  sessions: { id: string; name: string; status: string }[] = [{ id: SESSION_ID, name: 'Cyber quiz 1 — Exam', status: 'IN_PROGRESS' }],
) {
  setMockFaculty([
    {
      id: 'fac-1',
      userId: FACULTY_USER.id,
      name: 'Dr. Smith',
      departmentId: 'd1',
      employeeCode: 'E001',
      status: 'ACTIVE',
      createdAt: NOW,
      updatedAt: NOW,
    },
  ]);
  setMockRooms([
    {
      id: ROOM_ID,
      building: 'E',
      floor: 3,
      roomNumber: 'E-306',
      capacity: 28,
      rows: 4,
      columns: 7,
      status: 'ACTIVE',
      accessibilityInfo: null,
      createdAt: NOW,
      updatedAt: NOW,
    },
  ]);
  setMockExamSessions(
    sessions.map((x) => ({
      id: x.id,
      name: x.name,
      sessionDate: '2026-09-22',
      startTime: '17:10',
      endTime: '17:30',
      status: x.status as never,
      createdByAdminId: 'admin-1',
      version: 1,
      quizIds: [],
      createdAt: NOW,
      updatedAt: NOW,
    })),
  );
  setMockInvigilators(
    sessions.map((x, i) => ({
      id: `inv-${i}`,
      examSessionId: x.id,
      roomId: ROOM_ID,
      facultyId: 'fac-1',
      role: 'LEAD_INVIGILATOR' as const,
      assignedAt: NOW,
      createdAt: NOW,
    })),
  );
}

/** The exam session is picked from the faculty's own duties, not typed as a UUID. */
async function pickDuty(label = 'Cyber quiz 1 — Exam · E E-306 · 2026-09-22') {
  const select = await screen.findByLabelText(/^exam session/i);
  await screen.findByRole('option', { name: label });
  await userEvent.selectOptions(select, screen.getByRole('option', { name: label }));
}

describe('incident-workflow: getAvailableActionsForStatus', () => {
  it('offers only INVESTIGATE from OPEN', () => {
    expect(getAvailableActionsForStatus('OPEN')).toEqual(['INVESTIGATE']);
  });

  it('offers ESCALATE, RESOLVE, DISMISS from UNDER_REVIEW — RESOLVE not available from OPEN', () => {
    expect(getAvailableActionsForStatus('UNDER_REVIEW')).toEqual(['ESCALATE', 'RESOLVE', 'DISMISS']);
    expect(getAvailableActionsForStatus('OPEN')).not.toContain('RESOLVE');
  });

  it('offers only INVESTIGATE from ESCALATED', () => {
    expect(getAvailableActionsForStatus('ESCALATED')).toEqual(['INVESTIGATE']);
  });

  it('offers nothing from terminal states RESOLVED/DISMISSED', () => {
    expect(getAvailableActionsForStatus('RESOLVED')).toEqual([]);
    expect(getAvailableActionsForStatus('DISMISSED')).toEqual([]);
  });
});

describe('Faculty: report incident', () => {
  // Only Date is faked: "now" is exam day, 22 Sep 2026 (17:00 India time), so the fixture sessions are today's.
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-09-22T11:30:00.000Z'));
  });
  afterEach(() => vi.useRealTimers());

  it('leaves out exams from another day, even ones never closed', async () => {
    signInAsFaculty();
    seedDuties([{ id: SESSION_ID, name: 'Cyber quiz 1 — Exam', status: 'IN_PROGRESS' }]);
    vi.setSystemTime(new Date('2026-09-25T06:00:00.000Z'));
    renderWithProviders(<NewIncidentPage />);

    expect(await screen.findByText(/no exam to report on today/i)).toBeInTheDocument();
    expect(screen.queryByRole('option', { name: /cyber quiz 1/i })).not.toBeInTheDocument();
  });

  it("lists only the faculty's own active duties — completed and cancelled sessions are excluded", async () => {
    signInAsFaculty();
    seedDuties([
      { id: SESSION_ID, name: 'Cyber quiz 1 — Exam', status: 'IN_PROGRESS' },
      { id: CANCELLED_SESSION_ID, name: 'Old cancelled exam', status: 'CANCELLED' },
    ]);
    renderWithProviders(<NewIncidentPage />);

    expect(await screen.findByRole('option', { name: /cyber quiz 1/i })).toBeInTheDocument();
    expect(screen.queryByRole('option', { name: /old cancelled exam/i })).not.toBeInTheDocument();
  });

  it("lists ALL of the faculty's duties even when the server paginates them (cap is 200 per page)", async () => {
    signInAsFaculty();
    seedDuties();
    const duties = Array.from({ length: 230 }, (_, i) => ({
      id: `duty-${i}`,
      examSessionId: `10000000-0000-4000-8000-${String(i).padStart(12, '0')}`,
      roomId: ROOM_ID,
      facultyId: 'fac-1',
      role: 'LEAD_INVIGILATOR',
      assignedAt: NOW,
      createdAt: NOW,
      examSession: { name: `Exam ${i}`, sessionDate: '2026-09-22', startTime: '10:00', endTime: '11:00', status: 'IN_PROGRESS' },
      room: { building: 'E', roomNumber: 'E-306' },
    }));
    server.use(
      http.get(`${API_BASE_URL}/faculty/:id/invigilation-duties`, ({ request }) => {
        const url = new URL(request.url);
        const cursor = url.searchParams.get('cursor');
        const start = cursor ? duties.findIndex((d) => d.id === cursor) + 1 : 0;
        const page = duties.slice(start, start + 200);
        return HttpResponse.json({ items: page, next_cursor: start + 200 < duties.length ? page[page.length - 1].id : null });
      }),
    );
    renderWithProviders(<NewIncidentPage />);

    // Duty #229 only exists on page 2 — it used to be unreachable.
    expect(await screen.findByRole('option', { name: 'Exam 229 · E E-306 · 2026-09-22' })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: 'Exam 0 · E E-306 · 2026-09-22' })).toBeInTheDocument();
  });

  it('says so when the faculty has no invigilation duties', async () => {
    signInAsFaculty();
    seedDuties([]);
    renderWithProviders(<NewIncidentPage />);

    expect(await screen.findByText(/no exam to report on today/i)).toBeInTheDocument();
  });

  it("creates an incident for the picked session, carrying that duty's room", async () => {
    signInAsFaculty();
    setMockIncidents([]);
    setIncidentNotInvigilator(false);
    seedDuties();
    renderWithProviders(<NewIncidentPage />);

    await pickDuty();
    await userEvent.click(screen.getByRole('radio', { name: /suspected cheating/i }));
    await userEvent.click(screen.getByRole('radio', { name: /^high$/i }));
    await userEvent.type(screen.getByLabelText(/^description/i), 'Found with unauthorized notes.');

    await userEvent.click(screen.getByRole('button', { name: /report incident/i }));

    await waitFor(() => expect(INCIDENTS).toHaveLength(1));
    expect(INCIDENTS[0]).toEqual(
      expect.objectContaining({ examSessionId: SESSION_ID, roomId: ROOM_ID, incidentType: 'CHEATING_SUSPICION', severity: 'HIGH' }),
    );
  });

  it('shows validation errors for missing session/description/severity', async () => {
    signInAsFaculty();
    seedDuties();
    renderWithProviders(<NewIncidentPage />);

    await screen.findByRole('option', { name: /cyber quiz 1/i });
    await userEvent.click(screen.getByRole('radio', { name: /misconduct/i }));
    await userEvent.click(screen.getByRole('button', { name: /report incident/i }));

    expect(await screen.findByText(/select the exam session you are invigilating/i)).toBeInTheDocument();
    expect(await screen.findByText(/description is required/i)).toBeInTheDocument();
    expect(await screen.findByText(/select a severity/i)).toBeInTheDocument();
  });

  it('shows a clear 403 when the faculty is not an invigilator on the session (BR-037)', async () => {
    signInAsFaculty();
    setIncidentNotInvigilator(true);
    seedDuties();
    renderWithProviders(<NewIncidentPage />);

    await pickDuty();
    await userEvent.click(screen.getByRole('radio', { name: /misconduct/i }));
    await userEvent.click(screen.getByRole('radio', { name: /^low$/i }));
    await userEvent.type(screen.getByLabelText(/^description/i), 'Talking during exam.');
    await userEvent.click(screen.getByRole('button', { name: /report incident/i }));

    expect(await screen.findByText(/don't have permission/i)).toBeInTheDocument();
    setIncidentNotInvigilator(false);
  });
});

describe('Faculty: own incident list', () => {
  it('shows KPIs and rows, and a read-only detail panel with the status timeline (no actions, no disclose)', async () => {
    signInAsFaculty();
    setMockIncidents([
      makeIncident({ studentLabel: 'Aarav Mehta (CS24-018)', roomNumber: 'LT-101', seatLabel: 'R3-C1', examSessionName: 'Mid-Term CSE' }),
      makeIncident({ id: 'inc-2', status: 'UNDER_REVIEW', severity: 'LOW', description: 'Projector failed.' }),
    ]);
    setMockIncidentHistory([
      {
        id: 'h1',
        incidentId: 'inc-1',
        action: 'CREATE',
        actorId: FACULTY_USER.id,
        previousStatus: null,
        newStatus: 'OPEN',
        resolution: null,
        notes: null,
        createdAt: NOW,
      },
    ]);
    renderWithProviders(<FacultyIncidentsPage />);

    await screen.findByText(/my reported incidents/i);
    const rows = await screen.findAllByTestId('incident-row');
    expect(rows).toHaveLength(2);
    const kpis = screen.getAllByTestId('incident-kpi');
    expect(kpis[0]).toHaveTextContent('1Open');
    expect(kpis[1]).toHaveTextContent('1Under review');
    expect(within(rows[0]).getByText('CS24-018')).toBeInTheDocument();
    expect(within(rows[0]).getByText('LT-101 · R3-C1')).toBeInTheDocument();

    await userEvent.click(rows[0]);
    const detail = await screen.findByTestId('incident-detail');
    expect(within(detail).getByText(/managed by an administrator/i)).toBeInTheDocument();
    expect(await within(detail).findByTestId('incident-timeline')).toHaveTextContent(/reported by you/i);
    expect(within(detail).queryByRole('button', { name: /investigate|resolve|escalate/i })).not.toBeInTheDocument();
    expect(screen.queryByText(/disclose/i)).not.toBeInTheDocument();
  });

  it('filters by KPI chip and search, and shows the empty state when nothing is reported', async () => {
    signInAsFaculty();
    setMockIncidents([makeIncident(), makeIncident({ id: 'inc-2', status: 'UNDER_REVIEW', description: 'Projector failed.' })]);
    renderWithProviders(<FacultyIncidentsPage />);

    await screen.findAllByTestId('incident-row');
    await userEvent.click(screen.getAllByTestId('incident-kpi')[1]);
    expect(screen.getAllByTestId('incident-row')).toHaveLength(1);
    expect(screen.getByText('Projector failed.')).toBeInTheDocument();

    await userEvent.type(screen.getByRole('searchbox', { name: /search incidents/i }), 'nothing like this');
    expect(screen.getByTestId('incidents-filtered-empty')).toBeInTheDocument();
  });

  it('shows the empty state for a faculty with no reports', async () => {
    signInAsFaculty();
    setMockIncidents([]);
    renderWithProviders(<FacultyIncidentsPage />);
    expect(await screen.findByTestId('incidents-empty')).toBeInTheDocument();
  });
});

/** Admin triage is a filtered table now: every row has a "Review" button that opens the detail drawer. */
/** A triage row, found by the student it concerns (the table shows the student, not the description). */
const who = (name: string, roll: string) => ({ studentLabel: `${name} (${roll})` }) as Partial<MockIncident>;
async function rowFor(name: string) {
  const rows = await screen.findAllByTestId('incident-row');
  const row = rows.find((r) => r.textContent?.includes(name));
  if (!row) throw new Error(`No incident row for ${name}`);
  return row;
}
async function openPanelFor(name: string) {
  await userEvent.click(await rowFor(name));
  return screen.findByRole('region', { name: /^Incident INC-/ });
}

describe('Admin: triage table', () => {
  it('loads incidents into a table with severity and status', async () => {
    signInAsAdmin();
    setMockIncidents([
      makeIncident({ id: 'inc-open', status: 'OPEN', ...who('Asha Rao', 'R1') }),
      makeIncident({ id: 'inc-review', status: 'UNDER_REVIEW', ...who('Vikram Sen', 'R2') }),
    ]);
    renderWithProviders(<AdminIncidentsPage />);

    expect(await screen.findByRole('heading', { level: 1, name: 'Incidents' })).toBeInTheDocument();
    expect(await rowFor('Asha Rao')).toHaveTextContent(/High.*Suspected Cheating.*R1.*Open/);
    expect(await rowFor('Vikram Sen')).toHaveTextContent(/Under review/);
    expect(screen.queryByText(/disclose/i)).not.toBeInTheDocument();
    // Live counts double as quick filters.
    await waitFor(() => expect(within(screen.getByTestId('incident-counts')).getByRole('button', { name: /Open/ })).toHaveTextContent('1'));
  });

  it('filters by status on the server (quick filter or select), and by severity', async () => {
    signInAsAdmin();
    setMockIncidents([
      makeIncident({ id: 'inc-open', status: 'OPEN', severity: 'LOW', ...who('Asha Rao', 'R1') }),
      makeIncident({ id: 'inc-review', status: 'UNDER_REVIEW', severity: 'HIGH', ...who('Vikram Sen', 'R2') }),
    ]);
    renderWithProviders(<AdminIncidentsPage />);

    await rowFor('Asha Rao');
    await userEvent.click(within(screen.getByTestId('incident-counts')).getByRole('button', { name: /under review/i }));
    await waitFor(() => expect(screen.getAllByTestId('incident-row')).toHaveLength(1));
    expect(screen.getByTestId('incident-row')).toHaveTextContent('Vikram Sen');

    await userEvent.selectOptions(screen.getByLabelText('Status'), '');
    await waitFor(() => expect(screen.getAllByTestId('incident-row')).toHaveLength(2));
    await userEvent.selectOptions(screen.getByLabelText('Severity'), 'LOW');
    await waitFor(() => expect(screen.getAllByTestId('incident-row')).toHaveLength(1));
    expect(screen.getByTestId('incident-row')).toHaveTextContent('Asha Rao');
  });

  it('"All severities" is a real option you can go back to (not a disabled placeholder)', async () => {
    signInAsAdmin();
    setMockIncidents([makeIncident({ id: 'a', severity: 'LOW', ...who('Asha Rao', 'R1') }), makeIncident({ id: 'b', severity: 'HIGH', ...who('Vikram Sen', 'R2') })]);
    renderWithProviders(<AdminIncidentsPage />);

    await rowFor('Asha Rao');
    const severity = screen.getByLabelText('Severity');
    await userEvent.selectOptions(severity, 'HIGH');
    await waitFor(() => expect(screen.getAllByTestId('incident-row')).toHaveLength(1));

    await userEvent.selectOptions(severity, '');
    await waitFor(() => expect(screen.getAllByTestId('incident-row')).toHaveLength(2));
  });

  it('flags a CRITICAL incident row', async () => {
    signInAsAdmin();
    setMockIncidents([makeIncident({ id: 'crit', severity: 'CRITICAL', ...who('Asha Rao', 'R1') })]);
    renderWithProviders(<AdminIncidentsPage />);

    const row = await rowFor('Asha Rao');
    expect(row.className).toMatch(/bg-danger-bg/);
    expect(within(row).getByLabelText('Critical and still open')).toBeInTheDocument();
  });

  it('opens the side panel with the full description, and executes an available action (INVESTIGATE)', async () => {
    signInAsAdmin();
    setMockIncidents([makeIncident({ id: 'inc-open', status: 'OPEN', ...who('Asha Rao', 'R1') })]);
    setMockIncidentHistory([]);
    renderWithProviders(<AdminIncidentsPage />);

    const panel = await openPanelFor('Asha Rao');
    expect(panel).toHaveTextContent('Student found with notes.');
    await userEvent.click(within(panel).getByRole('button', { name: /^investigate$/i }));

    const modal = await screen.findByRole('dialog', { name: /^investigate INC-/i });
    await userEvent.click(within(modal).getByRole('button', { name: /^investigate$/i }));

    await waitFor(() => expect(screen.queryByRole('dialog', { name: /^investigate INC-/i })).not.toBeInTheDocument());
    await waitFor(() => expect(within(panel).getByRole('button', { name: /^resolve$/i })).toBeInTheDocument());
  });

  it('requires a resolution to RESOLVE before sending anything', async () => {
    signInAsAdmin();
    setMockIncidents([makeIncident({ id: 'inc-review', status: 'UNDER_REVIEW', ...who('Asha Rao', 'R1') })]);
    setMockIncidentHistory([]);
    renderWithProviders(<AdminIncidentsPage />);

    const panel = await openPanelFor('Asha Rao');
    await userEvent.click(within(panel).getByRole('button', { name: /^resolve$/i }));

    const modal = await screen.findByRole('dialog', { name: /^resolve INC-/i });
    await userEvent.click(within(modal).getByRole('button', { name: /^resolve$/i }));

    expect(await within(modal).findByText(/write how this was settled/i)).toBeInTheDocument();
  });
});

describe('Report incident — prefilled from the exam-day screens', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-09-22T11:30:00.000Z'));
  });
  afterEach(() => vi.useRealTimers());

  it("picks the duty for ?session= and loads that room's seat map without an extra tap", async () => {
    signInAsFaculty();
    seedDuties();
    window.history.pushState({}, '', `/faculty/incidents/new?session=${SESSION_ID}&room=${ROOM_ID}`);
    try {
      renderWithProviders(<NewIncidentPage />);
      const select = (await screen.findByLabelText(/^exam session/i)) as HTMLSelectElement;
      await waitFor(() => expect(select.value).not.toBe(''));
      expect(select.selectedOptions[0]).toHaveTextContent('Cyber quiz 1 — Exam · E E-306 · 2026-09-22');
      expect(screen.getByText(/tap a seat below to attach/i)).toBeInTheDocument();
      expect(screen.getByRole('radiogroup', { name: /incident type/i })).toBeInTheDocument();
      expect(screen.getByTestId('incident-time')).toHaveTextContent(/recorded when you submit/i);
    } finally {
      window.history.pushState({}, '', '/');
    }
  });
});

describe('Session incidents section', () => {
  const session = { id: 'session-1', status: 'IN_PROGRESS' } as ExamSessionDetail;
  const labelled = (o: Partial<MockIncident> & Record<string, unknown>) => makeIncident(o) as MockIncident;

  it("ADMIN: lists only this session's incidents, shows details and history, and reviews then resolves with a note", async () => {
    signInAsAdmin();
    setMockIncidents([
      labelled({
        id: 'inc-1',
        severity: 'CRITICAL',
        incidentType: 'UNAUTHORIZED_MATERIAL',
        studentLabel: 'Aarav Mehta (CS24-001)',
        roomNumber: 'LT-101',
        seatLabel: 'A1',
        reportedByName: 'Dr. Priya Menon',
        description: 'Smartwatch on desk.',
      }),
      labelled({ id: 'inc-2', examSessionId: 'other-session', description: 'Elsewhere.' }),
    ]);
    renderWithProviders(<SessionIncidentsPanel session={session} isAdmin />);

    const section = await screen.findByRole('region', { name: 'Session incidents' });
    expect(await within(section).findAllByTestId('incident-row')).toHaveLength(1);
    expect(within(section).getByText('1 open')).toBeInTheDocument();
    const row = within(section).getByTestId('incident-row');
    expect(row).toHaveTextContent('Critical');
    expect(row).toHaveTextContent('Aarav Mehta');
    expect(row).toHaveTextContent('CS24-001 · Row 1 · Column 1');
    expect(row).toHaveTextContent('LT-101');

    await userEvent.click(within(row).getByRole('button', { name: /unauthorized material, aarav mehta — show details/i }));
    const details = await screen.findByRole('complementary', { name: 'Incident details' });
    expect(details).toHaveTextContent('Reported by Dr. Priya Menon');
    expect(details).toHaveTextContent('Smartwatch on desk.');
    expect(within(details).getByRole('button', { name: 'Resolve' })).toBeDisabled();

    await userEvent.click(within(details).getByRole('button', { name: 'Review' }));
    await waitFor(() => expect(within(details).getByRole('button', { name: 'Resolve' })).toBeEnabled());
    expect(within(details).getAllByText('Under review').length).toBeGreaterThan(0);

    // Resolving needs a note.
    await userEvent.click(within(details).getByRole('button', { name: 'Resolve' }));
    await userEvent.click(within(await screen.findByRole('dialog', { name: /resolve this incident/i })).getByRole('button', { name: /^resolve$/i }));
    expect(await within(details).findByText(/add a note saying why/i)).toBeInTheDocument();

    await userEvent.type(within(details).getByLabelText(/review or resolution note/i), 'Watch confiscated; reported to controller.');
    await userEvent.click(within(details).getByRole('button', { name: 'Resolve' }));
    await userEvent.click(within(await screen.findByRole('dialog', { name: /resolve this incident/i })).getByRole('button', { name: /^resolve$/i }));
    await waitFor(() => expect(within(details).getAllByText('Resolved').length).toBeGreaterThan(0));
  });

  it('FACULTY: read-only details (no actions, no history), and Report incident opens the form for this session', async () => {
    signInAsFaculty();
    setMockIncidents([labelled({ id: 'inc-1', description: 'Passing notes.' })]);
    renderWithProviders(<SessionIncidentsPanel session={session} isAdmin={false} />);

    const section = await screen.findByRole('region', { name: 'Session incidents' });
    expect(within(section).getByRole('link', { name: /report incident/i })).toHaveAttribute('href', '/faculty/incidents/new?session=session-1');
    expect(within(section).getByText(/only incidents you reported/i)).toBeInTheDocument();
    await userEvent.click(await within(section).findByRole('button', { name: /show details/i }));
    const details = await screen.findByRole('complementary', { name: 'Incident details' });
    expect(within(details).queryByRole('button', { name: 'Review' })).not.toBeInTheDocument();
    expect(within(details).queryByTestId('incident-history')).not.toBeInTheDocument();
    expect(details).toHaveTextContent('An admin reviews and closes incidents.');
  });
});
