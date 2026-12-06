import { Injectable, NotFoundException } from '@nestjs/common';
import { EnrollmentStatus, FacultyAssignmentRole } from '@exam-sync/db';
import { PrismaService } from '../../common/prisma/prisma.service';
import { AuthenticatedUser } from '../../common/auth/auth.types';

export interface StudentProfileSubject {
  subjectId: string;
  code: string;
  name: string;
  credits: number | null;
  /** Primary instructors first. */
  teachers: string[];
}

export interface StudentProfile {
  name: string;
  rollNumber: string;
  email: string;
  program: { code: string; name: string };
  batch: { year: string; section: string; subsection: string };
  /** The newest term the student is enrolled in, or null with no enrollment. */
  term: { academicYear: string; semester: number } | null;
  subjects: StudentProfileSubject[];
}

/**
 * `GET /me/student-profile` — the logged-in student's own profile and the subjects of their current term (the newest
 * academic year/semester they hold an ENROLLED row in), each with the teachers mapped to that subject for their batch.
 * Self-scoped from the caller's own Student row; only teacher names are exposed, nothing about other students.
 */
@Injectable()
export class StudentProfileService {
  constructor(private readonly prisma: PrismaService) {}

  async getMine(actor: AuthenticatedUser): Promise<StudentProfile> {
    return this.load({ userId: actor.id });
  }

  /** `GET /students/{id}/profile` (ADMIN) — the same profile + subjects the student sees. */
  async getForStudentId(studentId: string): Promise<StudentProfile> {
    return this.load({ id: studentId });
  }

  private async load(where: { userId: string } | { id: string }): Promise<StudentProfile> {
    const student = await this.prisma.student.findUnique({
      where,
      select: {
        id: true,
        name: true,
        rollNumber: true,
        user: { select: { email: true } },
        program: { select: { code: true, name: true } },
        batch: { select: { year: true, section: true, subsection: true } },
      },
    });
    if (!student) throw new NotFoundException('No student record for this account.');

    const enrollments = await this.prisma.studentSubjectEnrollment.findMany({
      where: { studentId: student.id, status: EnrollmentStatus.ENROLLED },
      select: {
        batchId: true,
        academicYear: true,
        semester: true,
        subject: { select: { id: true, code: true, name: true, credits: true } },
      },
      orderBy: [{ academicYear: 'desc' }, { semester: 'desc' }, { subject: { code: 'asc' } }],
    });
    const latest = enrollments[0];
    const term = latest ? { academicYear: latest.academicYear, semester: latest.semester } : null;
    const current = term ? enrollments.filter((e) => e.academicYear === term.academicYear && e.semester === term.semester) : [];

    const teaching = current.length
      ? await this.prisma.facultySubjectBatchAssignment.findMany({
          where: {
            endedAt: null,
            academicYear: term!.academicYear,
            semester: term!.semester,
            OR: current.map((e) => ({ subjectId: e.subject.id, batchId: e.batchId })),
          },
          select: { subjectId: true, batchId: true, role: true, faculty: { select: { name: true } } },
        })
      : [];

    const subjects = current.map((e) => {
      const teachers = teaching
        .filter((t) => t.subjectId === e.subject.id && t.batchId === e.batchId)
        .sort((a, b) => Number(b.role === FacultyAssignmentRole.PRIMARY_INSTRUCTOR) - Number(a.role === FacultyAssignmentRole.PRIMARY_INSTRUCTOR))
        .map((t) => t.faculty.name);
      return {
        subjectId: e.subject.id,
        code: e.subject.code,
        name: e.subject.name,
        credits: e.subject.credits,
        teachers: [...new Set(teachers)],
      };
    });

    return {
      name: student.name,
      rollNumber: student.rollNumber,
      email: student.user.email,
      program: student.program,
      batch: student.batch,
      term,
      subjects,
    };
  }
}
