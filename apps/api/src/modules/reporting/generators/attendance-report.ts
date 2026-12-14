import { seatNameFromLabel } from '../../../common/seat-name';
import { ReportTable } from './report-table';

export interface AttendanceReportInputRow {
  quizStudentAssignment: {
    student: { name: string; rollNumber: string };
    quiz: { title: string };
  };
  seat: { seatLabel: string } | null;
  status: string;
  method: string;
  markedAt: Date;
  locked: boolean;
}

export interface DetainedReportInputRow {
  student: { name: string; rollNumber: string };
  quiz: { title: string };
  detainedAt: Date | null;
  /** Readable reason, e.g. "Attendance shortage — below 75%". */
  reasonText: string;
}

/**
 * `POST /reports/attendance` — one row per `attendance` record in the session, then one row per detained student
 * (status DETAINED, not ABSENT: they were not permitted to sit). The Note column carries the detain reason.
 */
export function buildAttendanceReportTable(rows: AttendanceReportInputRow[], detained: DetainedReportInputRow[] = []): ReportTable {
  return {
    headers: ['Roll Number', 'Student Name', 'Quiz', 'Seat', 'Status', 'Marked At', 'Locked', 'Note'],
    rows: [
      ...rows.map((r) => [
        r.quizStudentAssignment.student.rollNumber,
        r.quizStudentAssignment.student.name,
        r.quizStudentAssignment.quiz.title,
        seatNameFromLabel(r.seat?.seatLabel),
        r.status,
        r.markedAt.toISOString(),
        r.locked ? 'Yes' : 'No',
        '',
      ]),
      ...detained.map((d) => [
        d.student.rollNumber,
        d.student.name,
        d.quiz.title,
        '',
        'DETAINED',
        d.detainedAt ? d.detainedAt.toISOString() : '',
        '',
        `Not permitted to sit: ${d.reasonText}`,
      ]),
    ],
  };
}
