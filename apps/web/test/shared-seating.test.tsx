import { describe, expect, it } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { setTokens } from '@/lib/token-storage';
import { SeatingPanel } from '@/components/exam-session/SeatingPanel';
import { describeNotification } from '@/lib/notification-text';
import type { ExamSessionDetail, SharedRoomPartner } from '@/lib/queries/types';
import { server } from './msw/server';
import { API_BASE_URL, VALID_ACCESS_TOKEN, VALID_REFRESH_TOKEN } from './msw/handlers';
import { renderWithProviders } from './utils/renderWithProviders';

const drB: SharedRoomPartner = {
  examSessionId: 'session-b',
  sessionName: 'OS Quiz',
  quizTitles: ['OS Quiz'],
  facultyNames: ['Dr B'],
  startTime: '10:30',
  endTime: '11:30',
  students: 30,
  planStatus: null,
  mode: 'TOGETHER',
  blockedReason: null,
};
const session = {
  id: 'session-1',
  name: 'DBMS Quiz',
  sessionDate: '2026-03-01',
  startTime: '10:00:00',
  endTime: '11:00:00',
  status: 'SEATING_GENERATION',
  quizzes: [{ id: 'quiz-1', title: 'DBMS Quiz', subjectId: 'subject-1', batchIds: [] }],
  rooms: [{ id: 'room-1', building: 'Main', roomNumber: '201', floor: 2, capacity: 60, rows: 6, columns: 10, allocatedCapacity: 25 }],
} as unknown as ExamSessionDetail;

function open(partner: SharedRoomPartner) {
  setTokens(VALID_ACCESS_TOKEN, VALID_REFRESH_TOKEN);
  const sent: { url: string; body: unknown }[] = [];
  const answer = async ({ request }: { request: Request }) => {
    sent.push({ url: new URL(request.url).pathname.split('/').pop()!, body: await request.json() });
    return HttpResponse.json({ message: 'stop here' }, { status: 409 });
  };
  server.use(
    http.get(`${API_BASE_URL}/exam-sessions/:id/seating/shared`, () => HttpResponse.json({ partners: [partner] })),
    http.post(`${API_BASE_URL}/exam-sessions/:id/seating/together`, answer),
    http.post(`${API_BASE_URL}/exam-sessions/:id/seating/generate`, answer),
  );
  renderWithProviders(<SeatingPanel session={session} />);
  return sent;
}

describe('seating two exams of one room', () => {
  it('seats both classes together by default, alternating, without offering Sequential', async () => {
    const sent = open(drB);
    const choice = await screen.findByTestId('shared-seating-choice');
    expect(choice).toHaveTextContent(/shared with OS Quiz \(Dr B, 10:30.*11:30.*30 students\)/);
    expect(within(choice).getByRole('radio', { name: /Seat both classes together/ })).toBeChecked();
    expect(screen.queryByRole('option', { name: 'Sequential' })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Seat both classes' }));
    await waitFor(() => expect(sent).toEqual([{ url: 'together', body: { room_id: 'room-1', strategy: 'ALTERNATE_SUBJECT', partner_session_id: 'session-b' } }]));
  });

  it('seating only my class keeps working as before', async () => {
    const sent = open(drB);
    await userEvent.click(await screen.findByRole('radio', { name: /Seat only my class/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Generate Seating' }));
    await waitFor(() => expect(sent).toEqual([{ url: 'generate', body: { room_id: 'room-1', strategy: 'SEQUENTIAL' } }]));
  });

  it('says what happens to the other seating: replaced, or never moved once finalized', async () => {
    open({ ...drB, planStatus: 'FINALIZED', mode: 'AROUND' });
    expect(await screen.findByRole('radio', { name: /Alternate around Dr B's class.*stay where they are/ })).toBeChecked();
  });

  it('a partner that cannot be arranged now is shown with the reason, and only my class can be seated', async () => {
    open({ ...drB, blockedReason: '"OS Quiz" is waiting for more rooms.' });
    expect(await screen.findByRole('radio', { name: /waiting for more rooms/ })).toBeDisabled();
    expect(screen.getByRole('radio', { name: /Seat only my class/ })).toBeChecked();
    expect(screen.queryByTestId('bulk-shared-rooms')).toBeNull();
  });

  it('the notice tells the other teacher who did it and in which room', () => {
    const { title, body } = describeNotification('SEATING_ARRANGED_TOGETHER', {
      arranged_by: 'Dr A', room_label: 'Main-201', your_quiz_titles: 'OS Quiz', other_quiz_titles: 'DBMS Quiz', replaced: true,
    });
    expect(title).toBe('Both classes seated together');
    expect(body).toContain('Dr A arranged the seats of both classes in room Main-201');
    expect(body).toContain('earlier seating was replaced');
  });
});
