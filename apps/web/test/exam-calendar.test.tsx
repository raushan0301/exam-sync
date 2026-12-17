import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { ExamCalendar } from '@/components/quiz/ExamCalendar';
import { examToday } from '@/lib/attachable-quizzes';
import { dayState, dayTone, holidayOn, leadingBlanks, monthDays, overlapsSlot, shiftMonth } from '@/lib/exam-calendar';
import type { CalendarEntry, CalendarExam, ExamPlan } from '@/lib/queries/types';
import { setTokens } from '@/lib/token-storage';
import { renderWithProviders } from './utils/renderWithProviders';
import { server } from './msw/server';
import { API_BASE_URL, VALID_ACCESS_TOKEN, VALID_REFRESH_TOKEN } from './msw/handlers';

const exam = (over: Partial<CalendarExam> = {}): CalendarExam => ({
  quizId: 'q1',
  state: 'PLANNED',
  date: '2030-01-10',
  startTime: '10:00',
  endTime: '11:30',
  subjectCode: 'CS303',
  subjectName: 'Computer Networks',
  departmentId: 'd1',
  quizType: 'MIDTERM',
  batches: [{ id: 'b1', label: '2023 A/A1' }],
  facultyName: 'Dr. Other',
  mine: false,
  ...over,
});

const entry = (over: Partial<CalendarEntry> = {}): CalendarEntry => ({
  id: 'h1',
  title: 'Diwali break',
  kind: 'HOLIDAY',
  startDate: '2030-01-14',
  endDate: '2030-01-16',
  ...over,
});

describe('exam calendar rules', () => {
  it('lays a month out from Monday, across leap years and year ends', () => {
    expect(monthDays('2028-02')).toHaveLength(29);
    expect(leadingBlanks('2026-12')).toBe(1); // 1 Dec 2026 is a Tuesday
    expect(leadingBlanks('2026-11')).toBe(6); // 1 Nov 2026 is a Sunday
    expect(shiftMonth('2026-12', 1)).toBe('2027-01');
    expect(shiftMonth('2027-01', -1)).toBe('2026-12');
  });

  it('marks a day by whose batch is busy', () => {
    const today = '2030-01-05';
    expect(dayState('2030-01-04', [], [], today)).toBe('PAST');
    expect(dayState('2030-01-05', [], ['b1'], today)).toBe('FREE');
    expect(dayState('2030-01-10', [exam()], ['b2'], today)).toBe('BUSY');
    expect(dayState('2030-01-10', [exam()], ['b2', 'b1'], today)).toBe('CLASH');
  });

  it('a holiday covers its first and last day; an exam period never counts as one', () => {
    const list = [entry()];
    expect(['2030-01-13', '2030-01-14', '2030-01-16', '2030-01-17'].map((d) => !!holidayOn(list, d))).toEqual([false, true, true, false]);
    expect(dayState('2030-01-15', [exam()], ['b1'], '2030-01-05', list)).toBe('HOLIDAY');
    expect(dayState('2030-01-15', [], [], '2030-01-05', [entry({ kind: 'EXAM_PERIOD' })])).toBe('FREE');
  });

  it('colours an exam period in its own red, but a holiday, a clash or a past day keeps its colour', () => {
    const list = [entry({ kind: 'EXAM_PERIOD', title: 'END SEM' })];
    expect(dayTone('FREE', '2030-01-15', list)).toBe('PERIOD');
    expect(dayTone('BUSY', '2030-01-16', list)).toBe('PERIOD');
    expect(dayTone('FREE', '2030-01-17', list)).toBe('FREE');
    expect((['CLASH', 'HOLIDAY', 'PAST'] as const).map((s) => dayTone(s, '2030-01-15', list))).toEqual(['CLASH', 'HOLIDAY', 'PAST']);
  });

  it('overlaps only when the times really cross; back to back is fine', () => {
    expect(overlapsSlot(exam(), '11:00', 60)).toBe(true);
    expect(overlapsSlot(exam(), '11:30', 60)).toBe(false);
    expect(overlapsSlot(exam(), '09:00', 60)).toBe(false);
    expect(overlapsSlot(exam(), '', 60)).toBe(false);
    expect(overlapsSlot(exam({ startTime: null, endTime: null }), '10:00', 60)).toBe(false);
  });
});

describe('ExamCalendar', () => {
  function Harness({ initial = '2030-01-01', batchIds = ['b1'], time = '', ignoreQuizId }: { initial?: string; batchIds?: string[]; time?: string; ignoreQuizId?: string }) {
    const [value, setValue] = useState(initial);
    return (
      <>
        <output data-testid="value">{value}</output>
        <ExamCalendar value={value} onSelect={setValue} batchIds={batchIds} time={time} durationMinutes={60} studentCount={60} ignoreQuizId={ignoreQuizId} />
      </>
    );
  }
  const answer = (items: CalendarExam[], entries: CalendarEntry[] = []) => {
    setTokens(VALID_ACCESS_TOKEN, VALID_REFRESH_TOKEN);
    server.use(http.get(`${API_BASE_URL}/exam-sessions/calendar`, () => HttpResponse.json({ items, entries })));
  };
  const day = (name: RegExp) => screen.findByRole('button', { name });

  it('shows an exam period in red, named in the legend, and it can still be chosen', async () => {
    answer([exam()], [entry({ kind: 'EXAM_PERIOD', title: 'END SEM', startDate: '2030-01-09', endDate: '2030-01-11' })]);
    renderWithProviders(<Harness />);
    const period = await day(/9 January 2030: no exams, END SEM/);
    expect(period).toHaveAttribute('data-tone', 'PERIOD');
    expect(await day(/10 January 2030/)).toHaveAttribute('data-tone', 'CLASH');
    expect(within(screen.getByRole('list', { name: 'What the colours mean' })).getByText('Exam period')).toBeInTheDocument();
    await userEvent.click(period);
    expect(screen.getByTestId('value')).toHaveTextContent('2030-01-09');
  });

  it('shows counts per day, and clicking a date chooses it and lists that day', async () => {
    answer([exam(), exam({ quizId: 'q2', state: 'WAITING', subjectCode: 'MA201', batches: [{ id: 'b9', label: '2024 B/B1' }] }), exam({ quizId: 'q3', date: '2030-01-12', batches: [{ id: 'b9', label: '2024 B/B1' }] })]);
    renderWithProviders(<Harness />);

    const busy = await day(/10 January 2030: 2 exams, your batch has an exam/);
    expect(busy).toHaveAttribute('data-state', 'CLASH');
    expect(await day(/12 January 2030: 1 exam$/)).toHaveAttribute('data-state', 'BUSY');
    expect(await day(/13 January 2030: no exams/)).toHaveAttribute('data-state', 'FREE');
    expect(screen.getByTestId('calendar-summary')).toHaveTextContent('3 exams planned or waiting · 29 days left with no exams');

    await userEvent.click(busy);
    expect(screen.getByTestId('value')).toHaveTextContent('2030-01-10');
    const panel = screen.getByTestId('chosen-day');
    expect(within(panel).getAllByTestId('calendar-exam')).toHaveLength(2);
    expect(within(panel).getByText(/already has an exam on this date/)).toBeInTheDocument();
    expect(within(panel).getByText(/Waiting for approval/)).toBeInTheDocument();
  });

  it('warns harder when the time overlaps too', async () => {
    answer([exam()]);
    renderWithProviders(<Harness initial="2030-01-10" time="11:00" />);
    expect(await screen.findByText(/another exam at this time/)).toBeInTheDocument();
  });

  it('does not count the quiz being edited as its own clash', async () => {
    answer([exam()]);
    renderWithProviders(<Harness initial="2030-01-10" ignoreQuizId="q1" />);
    expect(await day(/10 January 2030: no exams/)).toHaveAttribute('data-state', 'FREE');
  });

  it('a holiday cannot be clicked, is not counted as free, and a typed one is refused in words', async () => {
    answer([], [entry()]);
    renderWithProviders(<Harness initial="2030-01-15" />);
    const cell = await day(/15 January 2030: no exams, holiday, Diwali break/);
    expect(cell).toBeDisabled();
    expect(screen.getByTestId('calendar-summary')).toHaveTextContent('28 days left with no exams');
    expect(screen.getByText(/This date is a holiday: Diwali break/)).toBeInTheDocument();
  });

  it('past days cannot be chosen', async () => {
    answer([]);
    const today = examToday();
    renderWithProviders(<Harness initial="" />);
    await userEvent.click(screen.getByRole('button', { name: 'Previous month' }));
    const cells = screen.getAllByRole('button').filter((b) => b.hasAttribute('data-state'));
    expect(cells.length).toBe(monthDays(shiftMonth(today.slice(0, 7), -1)).length);
    cells.forEach((c) => expect(c).toBeDisabled());
  });

  it('never shows days as free when the exams could not be loaded', async () => {
    setTokens(VALID_ACCESS_TOKEN, VALID_REFRESH_TOKEN);
    server.use(http.get(`${API_BASE_URL}/exam-sessions/calendar`, () => HttpResponse.json({ message: 'x' }, { status: 500 })));
    renderWithProviders(<Harness />);
    expect((await day(/13 January 2030/)).getAttribute('data-state')).toBe('LOADING');
    await waitFor(() => expect(screen.getByText(/Couldn't load the exam calendar/)).toBeInTheDocument(), { timeout: 5000 });
    expect(screen.queryByRole('button', { name: /13 January 2030/ })).not.toBeInTheDocument();
  });

  describe('rooms, busy week and best dates', () => {
    const rooms = { freeRooms: 4, freeSeats: 120, sharedRooms: 1, sharedSeats: 30 };
    const best = { ...rooms, date: '2030-01-12', otherExams: 0, weekExams: 1, period: null };
    const plan = (over: Partial<ExamPlan> = {}) => {
      const asked: string[] = [];
      server.use(
        http.get(`${API_BASE_URL}/exam-planning`, ({ request }) => {
          asked.push(new URL(request.url).search);
          return HttpResponse.json({ slot: { ...rooms, date: '2030-01-10', enough: 'YES' }, busyWeeks: [], bestDates: [best], ...over });
        }),
      );
      return asked;
    };

    it('says what is missing and asks nothing until the form has it', async () => {
      answer([]);
      const asked = plan();
      renderWithProviders(<Harness batchIds={[]} />);
      expect(screen.getByTestId('best-dates')).toHaveTextContent('Fill in the subject and batch and the time to see them.');
      await day(/13 January 2030: no exams/);
      expect(asked).toEqual([]);
    });

    it('shows free rooms and the busy week, and a best date is chosen with one click', async () => {
      answer([]);
      const asked = plan({ busyWeeks: [{ batchId: 'b1', label: '2023 A/A1', exams: [{ date: '2030-01-07', subjectCode: 'CS301' }, { date: '2030-01-09', subjectCode: 'CS302' }] }] });
      renderWithProviders(<Harness initial="2030-01-10" time="10:00" ignoreQuizId="q9" />);
      expect(await screen.findByTestId('free-rooms')).toHaveTextContent('4 rooms free at this time with 120 seats, enough for your 60 students.');
      expect(screen.getByText('Batch 2023 A/A1 already has 2 exams in this week')).toBeInTheDocument();
      expect(screen.getByText(/CS301 on Mon,? 7 Jan; CS302 on Wed,? 9 Jan/)).toBeInTheDocument();
      expect(asked[0]).toBe('?date=2030-01-10&time=10%3A00&duration_minutes=60&student_count=60&batch_ids=b1&ignore_quiz_id=q9');
      await userEvent.click(screen.getByRole('button', { name: /Sat,? 12 Jan.*4 rooms free, 120 seats.*Batch has 1 exam that week/ }));
      expect(screen.getByTestId('value')).toHaveTextContent('2030-01-12');
    });

    it('puts every busy batch in one notice, batches with the same exams on one line', async () => {
      answer([]);
      const same = [{ date: '2030-01-07', subjectCode: 'CS301' }, { date: '2030-01-08', subjectCode: 'CS301' }, { date: '2030-01-08', subjectCode: 'CS301' }];
      plan({
        busyWeeks: [
          { batchId: 'b1', label: '2023 A/A1', exams: same },
          { batchId: 'b2', label: '2023 A/A2', exams: same },
          { batchId: 'b3', label: '2023 B/B1', exams: [...same, { date: '2030-01-09', subjectCode: 'CS302' }] },
        ],
      });
      renderWithProviders(<Harness initial="2030-01-10" time="10:00" />);
      const notice = (await screen.findByText('3 of your 2023 batches already have 3 to 4 exams in this week')).closest('[role="alert"]') as HTMLElement;
      const lines = within(notice).getAllByRole('listitem');
      expect(lines).toHaveLength(2);
      expect(lines[0]).toHaveTextContent(/^B\/B1 · 4 exams/);
      expect(lines[1]).toHaveTextContent(/^A\/A1, A\/A2 · 3 exams.*CS301 on Mon,? 7 Jan, Tue,? 8 Jan \(2\)$/);
    });

    it('says when seats are only left in shared rooms, and when there are not enough at all', async () => {
      answer([]);
      plan({ slot: { ...rooms, freeSeats: 40, date: '2030-01-10', enough: 'SHARED_ONLY' }, bestDates: [] });
      const first = renderWithProviders(<Harness initial="2030-01-10" time="10:00" />);
      expect(await screen.findByText('You may have to share a room at this time')).toBeInTheDocument();
      expect(screen.getByText(/No date near this one has enough free rooms/)).toBeInTheDocument();
      first.unmount();
      plan({ slot: { ...rooms, freeSeats: 10, date: '2030-01-10', enough: 'NO' } });
      renderWithProviders(<Harness initial="2030-01-10" time="10:00" />);
      expect(await screen.findByText(/Only 40 seats left for your 60 students/)).toBeInTheDocument();
    });

    it('a failed room check says so and never claims rooms are free', async () => {
      answer([]);
      server.use(http.get(`${API_BASE_URL}/exam-planning`, () => HttpResponse.json({ message: 'x' }, { status: 500 })));
      renderWithProviders(<Harness initial="2030-01-10" time="10:00" />);
      expect(await screen.findByText(/Couldn't check the rooms/, {}, { timeout: 5000 })).toBeInTheDocument();
      expect(screen.queryByTestId('free-rooms')).not.toBeInTheDocument();
    });
  });
});
