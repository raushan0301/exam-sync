import { ExamPlanningService, rankDates, weekLoad, weekStart } from './exam-planning.service';
import { CalendarExam } from '../exam-session';
import { AuthenticatedUser, ROLE } from '../../common/auth/auth.types';

const actor: AuthenticatedUser = { id: 'u1', email: 'f@example.com', roles: [ROLE.FACULTY], mustChangePassword: false };
const exam = (date: string, batch = 'b1', quizId = `${date}-${batch}`): CalendarExam => ({
  quizId, date, state: 'PLANNED', startTime: '10:00', endTime: '11:00', subjectCode: 'CS1', subjectName: 'X', departmentId: 'd', quizType: null,
  batches: [{ id: batch, label: batch.toUpperCase() }], facultyName: 'F', mine: false,
});
const holiday = (startDate: string, endDate = startDate, kind: 'HOLIDAY' | 'EXAM_PERIOD' = 'HOLIDAY') => ({ id: startDate, title: kind === 'HOLIDAY' ? 'Break' : 'MST', kind, startDate, endDate });

describe('exam planning rules', () => {
  // 2030-01-09 is a Wednesday.
  it('a week runs Monday to Sunday', () => {
    expect(['2030-01-07', '2030-01-09', '2030-01-13', '2030-01-14'].map(weekStart)).toEqual(['2030-01-07', '2030-01-07', '2030-01-07', '2030-01-14']);
    const exams = [exam('2030-01-06'), exam('2030-01-07'), exam('2030-01-13'), exam('2030-01-14'), exam('2030-01-08', 'b2')];
    expect(weekLoad(exams, ['b1', 'b2', 'b3'], '2030-01-09').map((w) => w.exams.length)).toEqual([2, 1, 0]);
  });

  it('leaves out Sundays, holidays, the chosen date and days the batch has an exam; nearest first, later on a tie', () => {
    const dates = rankDates({
      anchor: '2030-01-09', skip: '2030-01-09', from: '2030-01-07', to: '2030-01-14', batchIds: ['b1'],
      exams: [exam('2030-01-10'), exam('2030-01-08', 'b2')],
      entries: [holiday('2030-01-12'), holiday('2030-01-14', '2030-01-15', 'EXAM_PERIOD')],
    });
    expect(dates.map((d) => d.date)).toEqual(['2030-01-08', '2030-01-11', '2030-01-07', '2030-01-14']);
    expect(dates[0].otherExams).toBe(1);
    expect(dates[3].period).toBe('MST');
  });

  it('a date in a quiet week comes before a nearer one in a busy week', () => {
    const dates = rankDates({ anchor: '2030-01-09', from: '2030-01-09', to: '2030-01-15', batchIds: ['b1'], exams: [exam('2030-01-07'), exam('2030-01-08')], entries: [] });
    expect(dates.map((d) => d.date).slice(0, 3)).toEqual(['2030-01-14', '2030-01-15', '2030-01-09']);
  });
});

describe('ExamPlanningService', () => {
  const now = Date.parse('2030-01-08T20:00:00Z'); // already 9 Jan in India
  const query = { time: '10:00', duration_minutes: 60, student_count: 60, batch_ids: ['b1'] };
  let calendar: { getCalendar: jest.Mock };
  let rooms: { slotCapacity: jest.Mock };
  let service: ExamPlanningService;
  const cap = (freeSeats: number, sharedSeats = 0) => ({ freeRooms: 2, freeSeats, sharedRooms: 1, sharedSeats });
  beforeEach(() => {
    calendar = { getCalendar: jest.fn().mockResolvedValue({ items: [], entries: [] }) };
    rooms = { slotCapacity: jest.fn().mockResolvedValue(cap(100)) };
    service = new ExamPlanningService(calendar as any, rooms as any);
  });

  it('without a date: no slot, best dates from tomorrow on', async () => {
    const plan = await service.plan(query, actor, now);
    expect(plan.slot).toBeNull();
    expect(plan.bestDates.map((d) => d.date)).toEqual(['2030-01-10', '2030-01-11', '2030-01-12']);
  });

  it.each([[cap(60), 'YES'], [cap(59, 1), 'SHARED_ONLY'], [cap(40, 10), 'NO']])('seats %j → %s', async (capacity, enough) => {
    rooms.slotCapacity.mockResolvedValue(capacity);
    expect((await service.plan({ ...query, date: '2030-01-16' }, actor, now)).slot?.enough).toBe(enough);
  });

  it('skips dates without enough free seats, and gives up after a fixed number of checks', async () => {
    rooms.slotCapacity.mockImplementation(({ date }: { date: Date }) => Promise.resolve(cap(date.getUTCDate() === 10 ? 10 : 100)));
    expect((await service.plan(query, actor, now)).bestDates.map((d) => d.date)).toEqual(['2030-01-11', '2030-01-12', '2030-01-14']);
    rooms.slotCapacity.mockClear().mockResolvedValue(cap(0, 500));
    expect((await service.plan(query, actor, now)).bestDates).toEqual([]);
    expect(rooms.slotCapacity).toHaveBeenCalledTimes(12);
  });

  it('warns from two exams in the week, and never counts the quiz being edited', async () => {
    calendar.getCalendar.mockResolvedValue({ items: [exam('2030-01-14'), exam('2030-01-18', 'b1', 'mine')], entries: [] });
    const busy = await service.plan({ ...query, date: '2030-01-16' }, actor, now);
    expect(busy.busyWeeks).toEqual([{ batchId: 'b1', label: 'B1', exams: [{ date: '2030-01-14', subjectCode: 'CS1' }, { date: '2030-01-18', subjectCode: 'CS1' }] }]);
    expect((await service.plan({ ...query, date: '2030-01-16', ignore_quiz_id: 'mine' }, actor, now)).busyWeeks).toEqual([]);
  });

  it('a past date gets no room count; a date that does not exist is refused', async () => {
    expect((await service.plan({ ...query, date: '2030-01-08' }, actor, now)).slot).toBeNull();
    await expect(service.plan({ ...query, date: '2030-02-31' }, actor, now)).rejects.toThrow('real date');
  });
});
