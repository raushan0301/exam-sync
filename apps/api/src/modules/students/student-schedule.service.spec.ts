import { StudentScheduleService } from './student-schedule.service';
import { AuthenticatedUser } from '../../common/auth/auth.types';

const student: AuthenticatedUser = { id: 'user-s1', email: 's@x.com', roles: ['STUDENT'], mustChangePassword: false };

function row(overrides: Record<string, unknown> = {}) {
  return {
    examSessionId: 'sess-1',
    quizId: 'quiz-1',
    status: 'ASSIGNED',
    detainedAt: null,
    detainReason: null,
    detainNote: null,
    attendance: null,
    examSession: {
      id: 'sess-1',
      name: 'Midterm',
      sessionDate: new Date('2026-12-20T00:00:00Z'),
      startTime: new Date('1970-01-01T10:00:00Z'),
      endTime: new Date('1970-01-01T11:30:00Z'),
      status: 'NOTIFIED',
    },
    quiz: {
      id: 'quiz-1',
      title: 'DBMS Quiz',
      durationMinutes: 60,
      instructions: 'Answer all questions.',
      academicYear: '2026-27',
      semester: 5,
      subject: { code: 'CS301', name: 'DBMS' },
      sessionAttachments: [{ examSessionId: 'sess-1' }],
    },
    ...overrides,
  };
}

describe('StudentScheduleService (GET /me/exam-schedule)', () => {
  let prisma: any;
  let service: StudentScheduleService;

  beforeEach(() => {
    prisma = {
      student: { findUnique: jest.fn().mockResolvedValue({ id: 'stu-1' }) },
      quizStudentAssignment: { findMany: jest.fn().mockResolvedValue([]) },
      seatingAssignment: { findMany: jest.fn().mockResolvedValue([]) },
    };
    service = new StudentScheduleService(prisma);
  });

  it('returns nothing for a caller without a student record', async () => {
    prisma.student.findUnique.mockResolvedValue(null);
    await expect(service.listMine(student)).resolves.toEqual([]);
    expect(prisma.quizStudentAssignment.findMany).not.toHaveBeenCalled();
  });

  it("is scoped to the caller's own student row and skips cancelled assignments and cancelled sessions", async () => {
    await service.listMine(student);
    expect(prisma.student.findUnique).toHaveBeenCalledWith({ where: { userId: 'user-s1' }, select: { id: true } });
    expect(prisma.quizStudentAssignment.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { studentId: 'stu-1', status: { not: 'CANCELLED' }, examSession: { status: { not: 'CANCELLED' } } },
      }),
    );
  });

  it('gives date/time as plain strings, and the room + seat only from a FINALIZED plan', async () => {
    prisma.quizStudentAssignment.findMany.mockResolvedValue([row()]);
    prisma.seatingAssignment.findMany.mockResolvedValue([
      {
        quizId: 'quiz-1',
        seat: { seatLabel: 'C4', rowIndex: 2, colIndex: 3 },
        seatingPlan: { examSessionId: 'sess-1', room: { building: 'A', roomNumber: '101', floor: 1, rows: 5, columns: 6 } },
      },
    ]);

    const [entry] = await service.listMine(student);

    expect(prisma.seatingAssignment.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { studentId: 'stu-1', seatingPlan: { status: 'FINALIZED', examSessionId: { in: ['sess-1'] } } } }),
    );
    expect(entry).toEqual({
      examSessionId: 'sess-1',
      sessionName: 'Midterm',
      sessionDate: '2026-12-20',
      startTime: '10:00',
      endTime: '11:30',
      sessionStatus: 'NOTIFIED',
      quiz: {
        id: 'quiz-1',
        title: 'DBMS Quiz',
        durationMinutes: 60,
        subjectCode: 'CS301',
        subjectName: 'DBMS',
        instructions: 'Answer all questions.',
        academicYear: '2026-27',
        semester: 5,
      },
      assignmentStatus: 'ASSIGNED',
      room: { building: 'A', roomNumber: '101', floor: 1, rows: 5, columns: 6 },
      seatLabel: 'C4',
      seatPosition: { row: 2, col: 3 },
      attendanceStatus: null,
      detained: null,
    });
  });

  it('shows no room/seat before seating is finalized, and the attendance once marked', async () => {
    prisma.quizStudentAssignment.findMany.mockResolvedValue([row({ attendance: { status: 'PRESENT' } })]);
    const [entry] = await service.listMine(student);
    expect(entry.room).toBeNull();
    expect(entry.seatLabel).toBeNull();
    expect(entry.seatPosition).toBeNull();
    expect(entry.attendanceStatus).toBe('PRESENT');
  });

  it('a detained student sees the reason and no seat', async () => {
    prisma.quizStudentAssignment.findMany.mockResolvedValue([row({ detainedAt: new Date(), detainReason: 'ATTENDANCE_SHORTAGE', detainNote: null })]);
    prisma.seatingAssignment.findMany.mockResolvedValue([
      { quizId: 'quiz-1', seat: { seatLabel: 'C4' }, seatingPlan: { examSessionId: 'sess-1', room: { building: 'A', roomNumber: '101', floor: 1 } } },
    ]);
    const [entry] = await service.listMine(student);
    expect(entry.detained).toEqual({ reason: 'ATTENDANCE_SHORTAGE', note: null });
    expect(entry.seatLabel).toBeNull();
  });

  it('leaves out a quiz no longer attached to that session', async () => {
    prisma.quizStudentAssignment.findMany.mockResolvedValue([
      row({ quiz: { ...row().quiz, sessionAttachments: [{ examSessionId: 'another-session' }] } }),
    ]);
    await expect(service.listMine(student)).resolves.toEqual([]);
  });
});
