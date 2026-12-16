import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { ExamCalendarPage } from '@/components/calendar/ExamCalendarPage';
import { HolidayNote } from '@/components/calendar/HolidayNote';
import { examToday } from '@/lib/attachable-quizzes';
import type { CalendarEntry, CalendarExam } from '@/lib/queries/types';
import { setTokens } from '@/lib/token-storage';
import { renderWithProviders } from './utils/renderWithProviders';
import { server } from './msw/server';
import { API_BASE_URL, VALID_ACCESS_TOKEN, VALID_REFRESH_TOKEN } from './msw/handlers';

const today = examToday();
const exam = (over: Partial<CalendarExam> = {}): CalendarExam => ({
  quizId: 'q1',
  state: 'PLANNED',
  date: today,
  startTime: '10:00',
  endTime: '11:00',
  subjectCode: 'CS303',
  subjectName: 'Computer Networks',
  departmentId: 'd1',
  quizType: 'QUIZ',
  batches: [{ id: 'b1', label: '2023 A/A1' }],
  facultyName: 'Dr. Other',
  mine: false,
  ...over,
});
const holiday: CalendarEntry = { id: 'h1', title: 'Diwali break', kind: 'HOLIDAY', startDate: today, endDate: today };

function answer(items: CalendarExam[], entries: CalendarEntry[] = []) {
  server.use(
    http.get(`${API_BASE_URL}/exam-sessions/calendar`, () => HttpResponse.json({ items, entries })),
    http.get(`${API_BASE_URL}/calendar-entries`, () => HttpResponse.json(entries)),
  );
}

beforeEach(() => setTokens(VALID_ACCESS_TOKEN, VALID_REFRESH_TOKEN));

describe('Exam calendar page', () => {
  it('opens on today, and filters by type and by my own exams', async () => {
    answer([exam(), exam({ quizId: 'q2', subjectCode: 'MA201', quizType: 'MIDTERM', mine: true })]);
    renderWithProviders(<ExamCalendarPage role="FACULTY" />);
    const panel = screen.getByTestId('day-panel');
    await waitFor(() => expect(within(panel).getAllByTestId('calendar-exam')).toHaveLength(2));
    expect(screen.getByTestId('calendar-summary')).toHaveTextContent('2 exams planned or waiting');

    await userEvent.selectOptions(screen.getByLabelText('Exam type'), 'QUIZ');
    expect(within(panel).getByText('CS303')).toBeInTheDocument();
    expect(within(panel).queryByText('MA201')).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'My exams' }));
    expect(within(panel).getByText('No exams with these filters')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Clear' }));
    expect(within(panel).getAllByTestId('calendar-exam')).toHaveLength(2);
  });

  it('faculty cannot change holidays', async () => {
    answer([], [holiday]);
    renderWithProviders(<ExamCalendarPage role="FACULTY" />);
    expect(await within(screen.getByTestId('day-panel')).findByText('Diwali break')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Add holiday/ })).not.toBeInTheDocument();
    expect(screen.queryByTestId('calendar-entries')).not.toBeInTheDocument();
  });

  it('marks exams left on a holiday in red', async () => {
    answer([exam()], [holiday]);
    renderWithProviders(<ExamCalendarPage role="ADMIN" />);
    expect(await screen.findByText('Exams planned on a holiday')).toBeInTheDocument();
    expect(document.querySelectorAll('[data-state="CLASH"]')).toHaveLength(1);
  });

  it('prints every exam of the month', async () => {
    answer(Array.from({ length: 6 }, (_, i) => exam({ quizId: `q${i}` })));
    const print = vi.spyOn(window, 'print').mockImplementation(() => undefined);
    renderWithProviders(<ExamCalendarPage role="ADMIN" />);
    expect((await screen.findByTestId('print-list')).querySelectorAll('tbody tr')).toHaveLength(6);
    await userEvent.click(screen.getByRole('button', { name: 'Print month' }));
    expect(print).toHaveBeenCalled();
    print.mockRestore();
  });

  it('admin adds a one-day holiday, warned about the exams already there', async () => {
    answer([exam()]);
    let sent: unknown;
    server.use(
      http.post(`${API_BASE_URL}/calendar-entries`, async ({ request }) => {
        sent = await request.json();
        return HttpResponse.json(holiday, { status: 201 });
      }),
    );
    renderWithProviders(<ExamCalendarPage role="ADMIN" />);
    await userEvent.click(screen.getByRole('button', { name: /Add holiday/ }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Add to calendar' }));
    expect(within(dialog).getByText('Enter a name.')).toBeInTheDocument();
    expect(sent).toBeUndefined();

    await userEvent.type(within(dialog).getByLabelText(/Name/), 'Diwali break');
    fireEvent.change(within(dialog).getByLabelText(/First day/), { target: { value: today } });
    expect(await within(dialog).findByText('1 exam already on these dates')).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Add to calendar' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(sent).toEqual({ title: 'Diwali break', kind: 'HOLIDAY', start_date: today, end_date: today });
  });

  it('asks before removing a holiday', async () => {
    answer([], [holiday]);
    let removed = '';
    server.use(
      http.delete(`${API_BASE_URL}/calendar-entries/:id`, ({ params }) => {
        removed = String(params.id);
        return new HttpResponse(null, { status: 204 });
      }),
    );
    renderWithProviders(<ExamCalendarPage role="ADMIN" />);
    await userEvent.click(await screen.findByRole('button', { name: 'Remove Diwali break' }));
    expect(removed).toBe('');
    await userEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Remove' }));
    await waitFor(() => expect(removed).toBe('h1'));
  });
});

describe('HolidayNote', () => {
  it('speaks only when the date is a holiday', async () => {
    answer([], [holiday]);
    const { rerender } = renderWithProviders(<HolidayNote date="" />);
    expect(document.body.textContent).not.toContain('holiday');
    rerender(<HolidayNote date={today} />);
    expect(await screen.findByText('This date is a holiday: Diwali break')).toBeInTheDocument();
  });
});
