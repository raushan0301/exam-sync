import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { ExamCalendar } from '@/components/quiz/ExamCalendar';
import { examToday } from '@/lib/attachable-quizzes';
import { dayState, holidayOn, leadingBlanks, monthDays, overlapsSlot, shiftMonth } from '@/lib/exam-calendar';
import type { CalendarEntry, CalendarExam } from '@/lib/queries/types';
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
        <ExamCalendar value={value} onSelect={setValue} batchIds={batchIds} time={time} durationMinutes={60} ignoreQuizId={ignoreQuizId} />
      </>
    );
  }
  const answer = (items: CalendarExam[], entries: CalendarEntry[] = []) => {
    setTokens(VALID_ACCESS_TOKEN, VALID_REFRESH_TOKEN);
    server.use(http.get(`${API_BASE_URL}/exam-sessions/calendar`, () => HttpResponse.json({ items, entries })));
  };
  const day = (name: RegExp) => screen.findByRole('button', { name });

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
});
