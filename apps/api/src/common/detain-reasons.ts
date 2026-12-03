import { DetainReason } from '@exam-sync/db';

/** Readable labels for why a student was detained (not permitted to sit an exam). */
export const DETAIN_REASON_LABELS: Record<DetainReason, string> = {
  ATTENDANCE_SHORTAGE: 'Attendance shortage',
  FEE_DUES: 'Fee dues',
  DISCIPLINARY: 'Disciplinary action',
  OTHER: 'Other',
};
