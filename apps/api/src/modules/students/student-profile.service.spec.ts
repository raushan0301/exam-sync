import { NotFoundException } from '@nestjs/common';
import { StudentProfileService } from './student-profile.service';
import { AuthenticatedUser } from '../../common/auth/auth.types';

const actor: AuthenticatedUser = { id: 'user-s1', email: 's@x.com', roles: ['STUDENT'], mustChangePassword: false };

const studentRow = {
  id: 'stu-1',
  name: 'Aarav Mehta',
  rollNumber: 'CS24-018',
  user: { email: 'aarav@x.edu' },
  program: { code: 'BE-CSE', name: 'B.E. CSE' },
  batch: { year: '2024', section: '3C1', subsection: '3C12' },
};

const enrol = (code: string, academicYear: string, semester: number, batchId = 'b1') => ({
  batchId,
  academicYear,
  semester,
  subject: { id: `sub-${code}`, code, name: `${code} name`, credits: 4 },
});

describe('StudentProfileService (GET /me/student-profile)', () => {
  let prisma: any;
  let service: StudentProfileService;

  beforeEach(() => {
    prisma = {
      student: { findUnique: jest.fn().mockResolvedValue(studentRow) },
      studentSubjectEnrollment: { findMany: jest.fn().mockResolvedValue([]) },
      facultySubjectBatchAssignment: { findMany: jest.fn().mockResolvedValue([]) },
    };
    service = new StudentProfileService(prisma);
  });

  it("404s for a caller without a student record and is scoped to the caller's own user id", async () => {
    prisma.student.findUnique.mockResolvedValue(null);
    await expect(service.getMine(actor)).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.student.findUnique).toHaveBeenCalledWith(expect.objectContaining({ where: { userId: 'user-s1' } }));
  });

  it('with no enrollment: profile, null term, no subjects, no teacher lookup', async () => {
    const p = await service.getMine(actor);
    expect(p).toMatchObject({ name: 'Aarav Mehta', rollNumber: 'CS24-018', email: 'aarav@x.edu', term: null, subjects: [] });
    expect(prisma.facultySubjectBatchAssignment.findMany).not.toHaveBeenCalled();
  });

  it('lists only the newest term, with teachers for the same subject + batch, primary instructor first', async () => {
    prisma.studentSubjectEnrollment.findMany.mockResolvedValue([
      enrol('CS301', '2026-27', 5),
      enrol('CS302', '2026-27', 5),
      enrol('CS201', '2025-26', 3),
    ]);
    prisma.facultySubjectBatchAssignment.findMany.mockResolvedValue([
      { subjectId: 'sub-CS302', batchId: 'b1', role: 'CO_INSTRUCTOR', faculty: { name: 'Dr. Verma' } },
      { subjectId: 'sub-CS302', batchId: 'b1', role: 'PRIMARY_INSTRUCTOR', faculty: { name: 'Prof. Kulkarni' } },
      { subjectId: 'sub-CS301', batchId: 'other-batch', role: 'PRIMARY_INSTRUCTOR', faculty: { name: 'Not mine' } },
    ]);

    const p = await service.getMine(actor);

    expect(p.term).toEqual({ academicYear: '2026-27', semester: 5 });
    expect(p.subjects.map((s) => s.code)).toEqual(['CS301', 'CS302']);
    expect(p.subjects[0].teachers).toEqual([]);
    expect(p.subjects[1].teachers).toEqual(['Prof. Kulkarni', 'Dr. Verma']);
    expect(prisma.facultySubjectBatchAssignment.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: expect.objectContaining({ endedAt: null, academicYear: '2026-27', semester: 5 }) }),
    );
  });
});
