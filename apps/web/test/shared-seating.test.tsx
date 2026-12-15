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

function open(partner: SharedRoomPartner, shown: ExamSessionDetail = session) {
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
  renderWithProviders(<SeatingPanel session={shown} />);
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

  it('says when the other class is too big to alternate, instead of only showing a perfect own score', async () => {
    const seat = (i: number) => ({ id: `s${i}`, roomId: 'room-1', seatLabel: `A${i + 1}`, rowIndex: 0, colIndex: i, isActive: true, isAccessible: false });
    server.use(
      http.get(`${API_BASE_URL}/exam-sessions/:id/seating/current`, () => HttpResponse.json({ seating_plan_id: 'plan-1' })),
      http.get(`${API_BASE_URL}/rooms/:id/seats`, () => HttpResponse.json([0, 1, 2, 3].map(seat))),
      http.get(`${API_BASE_URL}/seating-plans/:id`, () =>
        HttpResponse.json({
          id: 'plan-1', examSessionId: 'session-1', roomId: 'room-1', strategy: 'ALTERNATE_SUBJECT', status: 'VALIDATED', softConstraintScore: 1,
          violationReport: [], version: 1, generatedAt: '2026-01-01T00:00:00.000Z', finalizedAt: null, sharedSeating: 'TOGETHER',
          assignments: [{ id: 'x', seatingPlanId: 'plan-1', studentId: 'st', quizId: 'quiz-1', seatId: 's1', seat: seat(1), student: { id: 'st', name: 'Asha', rollNumber: '1', batchId: 'b' }, quiz: { id: 'quiz-1', title: 'DBMS Quiz' } }],
          takenByOthers: [0, 2, 3].map((i) => ({ seatId: `s${i}`, quizTitle: 'OS Quiz', examSessionId: 'session-b' })),
        }),
      ),
    );
    open(drB);
    expect(await screen.findByTestId('shared-balance-note')).toHaveTextContent(
      'It has 3 students in this room and your class has 1. With 4 seats, A, B, A, B only works up to 2 students per class, which is 1 fewer than they have, so some of them sit beside or behind each other (1 pair).',
    );
    expect(screen.getByTestId('score-explanation')).toHaveTextContent('The other exam is not part of this score');
  });

  it('several shared rooms: says students may change rooms, and a room seated along with another is not asked for again', async () => {
    const twoRooms = { ...session, rooms: [session.rooms[0], { ...session.rooms[0], id: 'room-2', roomNumber: '202' }] } as ExamSessionDetail;
    open(drB, twoRooms);
    const asked: string[] = [];
    server.use(
      http.post(`${API_BASE_URL}/exam-sessions/:id/seating/together`, async ({ request }) => {
        asked.push(((await request.json()) as { room_id: string }).room_id);
        return HttpResponse.json({ seating_plan_id: 'p', status: 'VALIDATED', also_arranged_room_ids: ['room-2'] }, { status: 202 });
      }),
    );
    await waitFor(() => expect(screen.getByTestId('bulk-shared-rooms')).toHaveTextContent('students of both classes may change between the shared rooms'));
    await userEvent.click(screen.getByRole('button', { name: 'Generate seating for all rooms' }));
    expect(await screen.findByText('Generated seating for 2 rooms.')).toBeInTheDocument();
    expect(asked).toEqual(['room-1']);
  });

  it('the notice says how many of your students changed rooms', () => {
    const { body } = describeNotification('SEATING_ARRANGED_TOGETHER', { arranged_by: 'Dr A', room_label: 'LT-101', moved_in: 0, moved_out: 13 });
    expect(body).toContain('To let the classes alternate, 13 of your students moved to another room you share.');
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
