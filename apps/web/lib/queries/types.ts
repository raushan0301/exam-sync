/**
 * Minimal local interfaces for M3 dashboard data — deliberately only the
 * fields these dashboards actually consume, not a full domain model.
 * apps/web has no clean import path into @exam-sync/db's Prisma types, so
 * these are hand-typed against the real API_CONTRACT.md / controller
 * response shapes (verified against apps/api/src source directly).
 */

export interface PaginatedResult<T> {
  items: T[];
  next_cursor: string | null;
}

export type QuizStatus = 'DRAFT' | 'SUBMITTED' | 'APPROVED' | 'REJECTED' | 'SUSPENDED';

/**
 * Matches ARCHITECTURE.md §AC's literal `quizzes` column list, verified
 * directly against packages/db/prisma/schema.prisma's `Quiz` model and
 * quizzes.service.ts's actual Prisma return shape (camelCase, no @map
 * translation applied to the JSON response). Every field from
 * `durationMinutes` down is nullable on a DRAFT — a quiz only becomes
 * "complete" once `POST /quizzes/{id}/submit` succeeds.
 */
export interface Quiz {
  id: string;
  title: string;
  subjectId: string;
  createdByFacultyId: string;
  durationMinutes: number | null;
  studentCount: number | null;
  instructions: string | null;
  quizType: string | null;
  preferredDate: string | null;
  preferredTime: string | null;
  academicYear: string;
  semester: number;
  status: QuizStatus;
  /** Faculty's preliminary room request (RoomSuggestionService.suggestForQuiz), shown to admin as a conflict preview during approval. */
  requestedRoomIds: string[];
  backupRoomId: string | null;
  /** Lock the backup room's seats too once the quiz is approved (the faculty picks; the admin may change it at approval). */
  backupRoomLocked?: boolean;
  roomAllocationStrategy: string | null;
  /** Set when an ADMIN adjusts this room request (swap, backup removed) while reviewing — shown back to the faculty. Cleared on the faculty's own next request. */
  roomAdjustmentNote: string | null;
  /** When the faculty moved this REJECTED quiz to History instead of fixing it (absent from older API builds). */
  archivedAt?: string | null;
  /** Optimistic-lock version (BR-051) — required as `If-Match` on PATCH/approve. */
  version: number;
  createdAt: string;
  updatedAt: string;
  /**
   * Only present on `GET /quizzes` (list) rows, not `GET /quizzes/{id}` —
   * the exam session this quiz is CURRENTLY actively attached to, if any.
   * `null`/absent means not yet scheduled (or its attachment was detached).
   */
  examSession?: { id: string; status: ExamSessionStatus; name?: string; sessionDate?: string } | null;
  /** List rows only, REJECTED quizzes: the admin's reason from the latest rejection. */
  rejectionReason?: string | null;
  /** List rows only: the quiz's subject (department fields absent from older API builds). */
  subject?: { code: string; name: string; departmentId?: string; departmentCode?: string };
  /** List rows only: the faculty who created it (absent from older API builds). */
  facultyName?: string;
  /** List rows only: batches as "year section/subsection" labels. */
  batchLabels?: string[];
  /** List rows only: rooms this SUBMITTED quiz asked to share where the other faculty hasn't answered yet. */
  waitingForShare?: { ownerName: string; room: string }[];
}

/** A room actually booked for the exam session a quiz was attached to (exam_session_rooms) — the FINAL allocation, distinct from `Quiz.requestedRoomIds`'s preliminary recommendation. */
export interface QuizAllocatedRoom {
  id: string;
  building: string;
  floor: number;
  roomNumber: string;
  capacity: number;
  allocatedCapacity: number;
}

/** Seats held for an approved quiz until its rooms are allocated to a session. */
export interface QuizRoomHold {
  roomId: string;
  kind: 'MAIN' | 'BACKUP';
  seatsHeld: number;
  holdDate: string;
  startTime: string;
  endTime: string;
}

/** GET /quizzes/{id} response shape — same fields as Quiz, plus the active exam session (with its finally-allocated rooms, once any exist) and the seats held for it. */
export interface QuizDetail extends Quiz {
  /** Active holds only — empty once the rooms are allocated, released, or the window has passed. */
  roomHolds?: QuizRoomHold[];
  /** Requests to share a room with another faculty's quiz — asked by this quiz (OUTGOING) or of it (INCOMING). */
  roomShares?: RoomShare[];
  examSession: {
    id: string;
    status: ExamSessionStatus;
    /** Absent from older API builds. */
    name?: string;
    sessionDate?: string;
    startTime?: string;
    endTime?: string;
    rooms: QuizAllocatedRoom[];
  } | null;
}

export type QuizApprovalAction = 'SUBMITTED' | 'APPROVED' | 'REJECTED' | 'RESUBMITTED' | 'SUSPENDED';

/**
 * Matches ARCHITECTURE.md §L's literal `quiz_approval_history` column
 * list, verified against the `QuizApprovalHistory` Prisma model. Append-
 * only ledger — no update/delete path anywhere in the app.
 */
export interface QuizApprovalHistoryEntry {
  id: string;
  quizId: string;
  action: QuizApprovalAction;
  actorId: string;
  reason: string | null;
  previousStatus: QuizStatus;
  newStatus: QuizStatus;
  createdAt: string;
  /** The faculty's name, or "Admin" (absent from older API builds). */
  actorName?: string;
}

export type IncidentStatus = 'OPEN' | 'UNDER_REVIEW' | 'ESCALATED' | 'RESOLVED' | 'DISMISSED';
export type IncidentSeverity = 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';

export type IncidentType =
  | 'CHEATING_SUSPICION'
  | 'UNAUTHORIZED_MATERIAL'
  | 'MISCONDUCT'
  | 'MISSING'
  | 'LATE'
  | 'MEDICAL'
  | 'SEATING'
  | 'TECHNICAL'
  | 'ROOM'
  | 'IDENTITY'
  | 'PAPER'
  | 'OTHER';

/** CREATE is server-internal only — never sent/offered from any client action. */
export type IncidentAction = 'INVESTIGATE' | 'ESCALATE' | 'RESOLVE' | 'DISMISS';

export interface Incident {
  id: string;
  incidentType: IncidentType | string;
  severity: IncidentSeverity;
  status: IncidentStatus;
  examSessionId: string;
  quizId?: string | null;
  studentId?: string | null;
  roomId?: string | null;
  seatId?: string | null;
  description: string;
  resolution?: string | null;
  notes?: string | null;
  evidenceMetadata?: Record<string, unknown> | null;
  createdAt: string;
  /** Resolved display labels for the FK ids above — see IncidentsService.list's own comment for why; render these, never the raw *Id fields. */
  examSessionName: string;
  roomLabel: string | null;
  studentLabel: string | null;
  quizTitle: string | null;
  /** Room number alone ("A-101"). */
  roomNumber?: string | null;
  seatLabel?: string | null;
  reportedByName?: string | null;
  resolvedAt?: string | null;
}

/**
 * `GET /incidents/{id}/history` row (ADMIN, or the FACULTY who reported it) — verified against the
 * Prisma `IncidentHistory` model: one row per transition, INCLUDING the
 * initial CREATE→OPEN row (BR-039), ordered by createdAt asc.
 */
export interface IncidentHistoryEntry {
  id: string;
  incidentId: string;
  action: 'CREATE' | IncidentAction;
  actorId: string;
  previousStatus: IncidentStatus | null;
  newStatus: IncidentStatus;
  resolution: string | null;
  notes: string | null;
  createdAt: string;
}

/**
 * `readAt` is the real "is this read?" field on the Prisma `Notification`
 * model (nullable DateTime, set by `PATCH /me/notifications/{id}/read`) —
 * verified in packages/db/prisma/schema.prisma. `status` on that model is
 * unrelated: it's the outbox DELIVERY status (PENDING/RETRYING/SENT/
 * DEAD_LETTER), not a read/unread flag, so it is intentionally not used
 * here for "unread" logic.
 */
// -- Academic Structure + People (Milestone 4) -------------------------
// Field names are camelCase to match Prisma's default @map-free response
// shape, verified directly against apps/api/src's services (e.g.
// departments.service.ts returns the raw Prisma `Department` row).

export type AcademicStatus = 'ACTIVE' | 'INACTIVE';

export interface Department {
  id: string;
  name: string;
  code: string;
  status: AcademicStatus;
  metadata: Record<string, unknown> | null;
  createdAt: string;
  updatedAt: string;
  /** List rows (absent from older API builds). */
  programCount?: number;
  subjectCount?: number;
  studentCount?: number;
}

export interface Program {
  id: string;
  departmentId: string;
  name: string;
  code: string;
  status: AcademicStatus;
  createdAt: string;
  updatedAt: string;
  /** List rows (absent from older API builds). */
  batchCount?: number;
  subjectCount?: number;
  studentCount?: number;
}

export interface Batch {
  id: string;
  programId: string;
  year: string;
  section: string;
  subsection: string;
  status: AcademicStatus;
  createdAt: string;
  updatedAt: string;
  /** List rows (absent from older API builds). */
  studentCount?: number;
}

export interface Subject {
  id: string;
  departmentId: string;
  programId: string | null;
  code: string;
  name: string;
  credits: number | null;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
  /** List rows: students currently enrolled (absent from older API builds). */
  enrolledCount?: number;
}

export interface Student {
  id: string;
  userId: string;
  name: string;
  programId: string;
  batchId: string;
  rollNumber: string;
  status: AcademicStatus;
  /** Email from the linked User row — included by ADMIN list endpoint. */
  email: string | null;
  /** List rows: still on the temporary password (has not signed in yet). Absent from older API builds. */
  invited?: boolean;
  /** List rows: subjects currently enrolled. */
  subjectCount?: number;
  createdAt: string;
  updatedAt: string;
}

export interface Faculty {
  id: string;
  userId: string;
  name: string;
  departmentId: string;
  employeeCode: string;
  status: AcademicStatus;
  /** Email from the linked User row — included by ADMIN list endpoint. */
  email: string | null;
  /** List rows (absent from older API builds): still on the temporary password, department code, subjects taught now. */
  invited?: boolean;
  departmentCode?: string;
  subjectCodes?: string[];
  createdAt: string;
  updatedAt: string;
}

export interface ImportRowResult {
  row: number;
  status: 'SUCCESS' | 'FAILURE';
  id?: string;
  error?: string;
}

export interface ImportJob {
  id: string;
  resourceType: string;
  status: 'COMPLETED' | 'FAILED';
  totalRows: number;
  successCount: number;
  failureCount: number;
  results: ImportRowResult[];
  createdByUserId: string;
  createdAt: string;
}

// -- Exam Sessions (Milestone 6) ----------------------------------------
// Verified directly against apps/api/src/modules/exam-session/*.ts and
// packages/db/prisma/schema.prisma's `ExamSession` model. Field names are
// camelCase (no @map translation applied to the JSON response), same
// convention as Quiz above. `GET /exam-sessions` (list, paginated) was
// ADDED by the faculty-lifecycle-ownership change — ADMIN sees every
// session unscoped, FACULTY sees only sessions they own/co-instruct.

export type ExamSessionStatus =
  | 'DRAFT'
  | 'ASSIGNING_STUDENTS'
  | 'ROOM_ALLOCATION'
  | 'SEATING_GENERATION'
  | 'READY_FOR_FINALIZATION'
  | 'FINALIZED'
  | 'NOTIFIED'
  | 'IN_PROGRESS'
  | 'COMPLETED'
  | 'CANCELLED';

/**
 * Matches `packages/db/prisma/schema.prisma`'s `ExamSession` model
 * (camelCase, no @map translation on the JSON response — verified against
 * exam-sessions.service.ts's raw Prisma return shape). `version` exists
 * for optimistic-locking parity with Quiz, but — verified against
 * exam-sessions.controller.ts / exam-sessions.service.ts — none of the
 * PATCH/POST endpoints here (quizzes, reschedule, cancel) read an
 * `If-Match` header; the server increments `version` itself on every
 * write. So `If-Match` is NOT sent by any exam-session mutation below.
 */
export interface ExamSession {
  id: string;
  name: string;
  sessionDate: string;
  startTime: string;
  endTime: string;
  status: ExamSessionStatus;
  createdByAdminId: string;
  /** Faculty's requested candidate rooms while status is ROOM_ALLOCATION (pending admin review). */
  requestedRoomIds: string[];
  backupRoomId: string | null;
  roomAllocationStrategy: string | null;
  /** Set when an admin sends a room request back for changes; cleared on the next request/allocate. */
  roomRejectionReason: string | null;
  version: number;
  createdAt: string;
  updatedAt: string;
}

export type ExamSessionBoardTab = 'upcoming' | 'today' | 'needs_action' | 'completed' | 'cancelled';

export interface ExamSessionBoardRow {
  id: string;
  name: string;
  sessionDate: string;
  startTime: string;
  endTime: string;
  status: ExamSessionStatus;
  subjects: { id: string; code: string; name: string }[];
  quizCount: number;
  roomCount: number;
  /** Numbers of the allocated rooms, natural order (absent from older API builds). */
  roomNumbers?: string[];
  studentCount: number;
  /** Allocated rooms with a VALIDATED/FINALIZED seating plan. */
  seatedRooms: number;
  /** Allocated rooms with at least one invigilator. */
  invigilatedRooms: number;
  /** First room allocation requested and waiting on admin. */
  roomsRequested: boolean;
  pendingRoomRequest: boolean;
  pendingSuspension: boolean;
  ownerName: string | null;
}

/** `GET /exam-sessions/board` — the Exam Sessions list page (summary cards + one tab of rows + subject filter options). */
export interface ExamSessionBoard {
  summary: {
    today: number;
    todayInProgress: number;
    /** "HH:MM" 24h wall clock of the next session today that has not started. */
    todayNextStart: string | null;
    needsAction: number;
    waitingOnAdmin: number;
    active: number;
    completedThisMonth: number;
  };
  subjects: { id: string; code: string; name: string }[];
  items: ExamSessionBoardRow[];
  next_cursor: string | null;
}

/**
 * `GET /exam-sessions/{id}` response shape — verified against
 * `ExamSessionsService.getDetail`: the plain session row plus `quizzes`
 * (full `Quiz` rows via the active `exam_session_quizzes` join) and
 * `rooms` (full `Room` rows plus `allocatedCapacity` from the
 * `exam_session_rooms` join).
 */
export interface ExamSessionRoom {
  id: string;
  building: string;
  floor: number;
  roomNumber: string;
  capacity: number;
  rows: number;
  columns: number;
  status: string;
  allocatedCapacity: number;
}

export interface ExamSessionDetail extends ExamSession {
  /** `batchIds`: the quiz's sections (absent from older API builds). */
  quizzes: (Quiz & { batchIds?: string[] })[];
  rooms: ExamSessionRoom[];
  backupRoom: ExamSessionRoom | null;
  /** True once every allocated room has a VALIDATED/FINALIZED seating plan — the real `status` enum can't express "seating done, just waiting on invigilators" (SEATING_GENERATION covers both), so the progress stepper uses this to show "Seating Generation" as complete and "Assign Invigilator" as the actual next step. */
  seatingReady: boolean;
}

/** Attendance counts for one room or the whole session (exam-session-live.service.ts). */
export interface LiveAttendanceCounts {
  /** Students with a seat in a finalized plan. */
  seated: number;
  present: number;
  absent: number;
  late: number;
  /** Excused, medical and other. */
  other: number;
  unmarked: number;
}

export interface LiveRoom extends LiveAttendanceCounts {
  roomId: string;
  roomNumber: string;
  building: string;
  floor: number;
  invigilators: { name: string; role: InvigilatorRole }[];
  /** FACULTY: they invigilate this room, so they can open it to mark attendance. */
  mine: boolean;
  incidents: { total: number; open: number; highestOpenSeverity: IncidentSeverity | null };
}

export interface LiveIncident {
  id: string;
  type: IncidentType;
  severity: IncidentSeverity;
  status: IncidentStatus;
  /** Roll number. */
  studentLabel: string | null;
  roomNumber: string | null;
  seatLabel: string | null;
  reportedBy: string;
  createdAt: string;
}

/** GET /exam-sessions/{id}/live — the exam-day monitor. FACULTY see only the incidents they reported. */
export interface ExamSessionLive {
  totals: LiveAttendanceCounts;
  /** Every status change, oldest first (from the audit log). */
  lifecycle: { status: ExamSessionStatus; at: string; actorName: string }[];
  /** All incidents the caller may see (the `incidents` feed is only the newest 20). */
  incidentTotals: { total: number; open: number; bySeverity: Record<IncidentSeverity, number> };
  rooms: LiveRoom[];
  incidents: LiveIncident[];
}

/** GET /exam-sessions/{id}/overview (exam-session-overview.service.ts). */
export interface ExamSessionOverview {
  roster: { total: number; detained: number };
  roomSeating: { roomId: string; status: SeatingPlanStatus | null; softConstraintScore: number | null }[];
  invigilatedRoomIds: string[];
  incidents: { total: number; open: number };
  activity: { id: string; actorName: string; summary: string; tone: 'primary' | 'success' | 'danger' | 'neutral'; at: string }[];
}

/**
 * Verbatim from apps/api/src/modules/conflict-engine/conflict-engine.types.ts
 * — reproduced field-for-field, including which fields are set for which
 * conflict `type` per that file's own doc comments.
 */
export interface ConflictDetail {
  type:
    | 'UNAPPROVED_QUIZ'
    | 'QUIZ_ALREADY_ATTACHED_ELSEWHERE'
    | 'STUDENT_OVERLAP'
    | 'ROOM_OVERLAP'
    | 'ROOM_UNAVAILABLE'
    | 'FACULTY_OVERLAP'
    | 'QUIZ_TOO_LONG';
  quizId?: string;
  /** Set for STUDENT_OVERLAP (BR-019) — the student with the conflicting assignment. */
  studentId?: string;
  /** Set for ROOM_OVERLAP/ROOM_UNAVAILABLE (BR-018/BR-022) — the candidate room this conflict is about. */
  roomId?: string;
  /** Set for FACULTY_OVERLAP (BR-020/BR-031) — the faculty member with the conflicting invigilation assignment. */
  facultyId?: string;
  /** Set for STUDENT_OVERLAP/ROOM_OVERLAP/FACULTY_OVERLAP — the other exam session already holding the conflicting claim. */
  conflictingExamSessionId?: string;
  message: string;
}

export interface ConflictCheckResult {
  hard: ConflictDetail[];
  warnings: ConflictDetail[];
}

/** Another approved quiz's seats held in a room at an overlapping time — the room is shared, not full. */
export interface SharedHold {
  quizId: string;
  quizTitle: string;
  seats: number;
  /** The other quiz's faculty member. */
  ownerName?: string;
  subjectCode?: string;
  /** When that exam runs, "HH:MM" (it only has to overlap). */
  startTime?: string;
  endTime?: string;
  /** That faculty asked US to share and waits for our answer. */
  waitingForYou?: boolean;
  /** REQUESTED: still waiting for approval; APPROVED: seats held; ALLOCATED: rooms given to its exam session. */
  stage?: 'REQUESTED' | 'APPROVED' | 'ALLOCATED';
  /** That faculty still has to agree before this quiz can share the room (asked when the quiz is submitted). */
  needsAgreement?: boolean;
  agreement?: RoomShareStatus | null;
}

export type RoomShareStatus = 'PENDING' | 'ACCEPTED' | 'DECLINED' | 'CANCELLED';

/** `GET /room-shares` row (and `QuizDetail.roomShares`): a request to share a room with another faculty's exam. */
export interface RoomShare {
  id: string;
  status: RoomShareStatus;
  /** INCOMING: another faculty asks to join a room your quiz uses. OUTGOING: your quiz asked to join theirs. */
  direction: 'INCOMING' | 'OUTGOING';
  room: { id: string; building: string; roomNumber: string; capacity: number };
  requesterQuiz: { id: string; title: string; subject?: { code: string; name: string } };
  requesterName: string;
  ownerQuiz: { id: string; title: string; subject?: { code: string; name: string } };
  ownerName: string;
  seatsRequested: number;
  shareDate: string;
  startTime: string;
  endTime: string;
  declineReason: string | null;
  decidedAt: string | null;
  createdAt: string;
}

/** GET /exam-sessions/{id}/rooms/suggest — RoomSuggestionService's per-strategy room preview. */
export interface SuggestedRoom {
  roomId: string;
  building: string;
  floor: number;
  roomNumber: string;
  /** Seats free for this request — seats other quizzes hold are already left out. */
  capacity: number;
  allocated: number;
  sharedWith?: SharedHold[];
}

/** SEQUENTIAL was retired; a request saved earlier may still carry it, so labels handle it, but it is never offered. */
export type RoomSuggestionStrategy = 'FEWEST_ROOMS' | 'BALANCED_SPREAD';

export interface RoomSuggestionAlternative {
  label: string;
  description: string;
  roomCount: number;
  totalCapacity: number;
  utilizationPercent: number;
  rooms: SuggestedRoom[];
  /** "Building B · floors 0–1" */
  location: string;
  spansBuildings: boolean;
}

export interface RoomSuggestionResult {
  strategy: RoomSuggestionStrategy;
  label: string;
  description: string;
  roomCount: number;
  totalCapacity: number;
  utilizationPercent: number;
  rooms: SuggestedRoom[];
  /** Where these rooms are — "Building B · floors 0–1". Default plan: one building if it fits, floor by floor from the ground up. */
  location: string;
  spansBuildings: boolean;
  /** Present only when fewer rooms are possible by giving up "stay together" — the person is asked which they prefer. */
  alternative?: RoomSuggestionAlternative;
}

export interface AvailableRoomOption {
  roomId: string;
  building: string;
  floor: number;
  roomNumber: string;
  capacity: number;
  sharedWith?: SharedHold[];
}

export interface RoomSuggestionResponse {
  totalStudents: number;
  shortfall: boolean;
  availableRoomCount: number;
  strategies: RoomSuggestionResult[];
  /** Every available room for this date/time, not just the ones a strategy picked — for a manual "pick any room" dropdown. */
  allRooms: AvailableRoomOption[];
  /** What happened to each room saved in the current request (still free, partly used by other exams, full, blocked…). */
  savedRooms?: SavedRoomStatus[];
  /** Rooms other exams use at this time that can't be shared any more, with the reason. */
  closedRooms?: ClosedRoom[];
  /** Session stage: why rooms already approved with the quizzes can't simply be allocated now (empty: they can). */
  approvedRoomIssues?: { roomId: string; message: string }[];
}

/** FULL: other exams use every seat; TWO_EXAMS: the room already holds two exams. */
export interface ClosedRoom {
  roomId: string;
  building: string;
  floor: number;
  roomNumber: string;
  reason: 'FULL' | 'TWO_EXAMS';
  sharedWith: SharedHold[];
}

export type SavedRoomState = 'OK' | 'SHARED' | 'FULL' | 'BLOCKED' | 'INACTIVE' | 'NOT_SHARABLE';

export interface SavedRoomStatus {
  roomId: string;
  building: string;
  floor: number;
  roomNumber: string;
  state: SavedRoomState;
  /** Usable seats with nobody else in the room. */
  fullSeats: number;
  /** Seats still free for this request. */
  freeSeats: number;
  heldBy: { quizTitle: string; seats: number }[];
  reason?: string;
}

/** GET /exam-sessions/{id}/rooms/preview — live availability for the admin review screen. */
export interface RoomAvailabilityRow {
  roomId: string;
  building: string;
  floor: number;
  roomNumber: string;
  capacity: number;
  available: boolean;
  reason?: string;
  /** Not available yet: only another faculty's agreement to share is missing. */
  needsAgreement?: boolean;
  /** Other approved quizzes already holding seats in this room at this time. */
  sharedWith?: SharedHold[];
  /** Usable seats with nobody else in the room. */
  fullSeats?: number;
  /** Seats still free for this request (other exams may have taken some since it was requested). */
  freeSeats?: number;
  alternatives?: { roomId: string; building: string; floor: number; roomNumber: string; capacity: number }[];
}

export interface StudentScheduleConflict {
  studentId: string;
  conflictingExamSessionId: string;
  message: string;
}

export interface RoomAvailabilityPreview {
  requestedRooms: RoomAvailabilityRow[];
  backupRoom: RoomAvailabilityRow | null;
  strategy: string | null;
  /** Quiz-stage only — eligible students already booked elsewhere at an overlapping time (BR-019), checked against the quiz's own preferred slot so this shows up before approval. Always [] at the exam-session stage. */
  studentConflicts: StudentScheduleConflict[];
  /** Exam-session stage only: the session's faculty owner, who asked for the rooms. */
  requesterName?: string | null;
  /** Exam-session stage only: students who need a seat (assigned, not detained). */
  totalStudents?: number;
}

// -- Rooms / Room Allocation / Student Assignment / Faculty Assignments
// (Milestone 7) --------------------------------------------------------
// Verified directly against packages/db/prisma/schema.prisma's Room,
// RoomSeat, RoomAvailability, QuizStudentAssignment, and
// FacultySubjectBatchAssignment models, and the corresponding
// controllers/services under apps/api/src/modules/{rooms,room-allocation,
// student-assignment,faculty-assignment}. camelCase, no @map translation
// applied to the JSON response — same convention as every model above.

export type RoomStatus = 'ACTIVE' | 'MAINTENANCE' | 'INACTIVE';

/**
 * `GET /rooms/availability?date=...` response entry — added for the
 * faculty-lifecycle-ownership change's room-availability calendar.
 * Verified against `RoomsService.getAvailabilityCalendar`'s return shape.
 */
export interface RoomBookedRange {
  start_time: string;
  end_time: string;
  source: 'EXAM_SESSION' | 'AVAILABILITY_BLOCK' | 'SEAT_HOLD';
  exam_session_id?: string;
  exam_session_name?: string;
  reason?: string | null;
  /** SEAT_HOLD only: seats approved quizzes keep free in this slot, and which quizzes. */
  seats_held?: number;
  quiz_titles?: string[];
}

export interface RoomAvailabilityCalendarEntry {
  room: Room;
  bookedRanges: RoomBookedRange[];
}

/** `rooms` — verified against rooms.service.ts's raw Prisma return shape. */
export interface Room {
  id: string;
  building: string;
  floor: number;
  roomNumber: string;
  capacity: number;
  rows: number;
  columns: number;
  status: RoomStatus;
  accessibilityInfo: Record<string, unknown> | null;
  createdAt: string;
  updatedAt: string;
  /** `GET /rooms` rows only (absent from older API builds): usable seats, and how many of those are accessible. */
  activeSeats?: number;
  accessibleSeats?: number;
}

/**
 * `room_seats` — field names verified against rooms.service.ts's
 * `listSeats`/`updateSeat` (`rowIndex`, `colIndex`, `isAccessible`,
 * `isActive`, `seatLabel`).
 */
export interface RoomSeat {
  id: string;
  roomId: string;
  seatLabel: string;
  rowIndex: number;
  colIndex: number;
  isAccessible: boolean;
  isActive: boolean;
  /** Why an inactive seat is out of use (null while active, or for seats switched off before reasons existed). */
  inactiveReason?: import('../seat-out-of-use').SeatInactiveReason | null;
  createdAt: string;
  updatedAt: string;
}

/** `room_availability` — a blackout window, no update/delete endpoint exists. */
export interface AvailabilityBlock {
  id: string;
  roomId: string;
  date: string;
  startTime: string;
  endTime: string;
  reason: string;
  createdAt: string;
}

export type QuizStudentAssignmentStatus = 'ASSIGNED' | 'WAITLISTED' | 'CANCELLED';

/**
 * `quiz_student_assignments` — the roster row returned raw by
 * `GET /exam-sessions/{id}/roster` (student-assignment.service.ts's
 * `getRoster`), no joined student name/roll-number — callers join against
 * `useStudents`' cache/list themselves.
 */
export type DetainReason = 'ATTENDANCE_SHORTAGE' | 'FEE_DUES' | 'DISCIPLINARY' | 'OTHER';

export const DETAIN_REASON_LABELS: Record<DetainReason, string> = {
  ATTENDANCE_SHORTAGE: 'Attendance shortage',
  FEE_DUES: 'Fee dues',
  DISCIPLINARY: 'Disciplinary action',
  OTHER: 'Other',
};

export interface RosterEntry {
  id: string;
  quizId: string;
  examSessionId: string;
  studentId: string;
  status: QuizStudentAssignmentStatus;
  assignedAt: string;
  cancelledAt: string | null;
  /** Set while the student is detained (not permitted to sit); rooms, seating and attendance leave them out. */
  detainedAt?: string | null;
  detainReason?: DetainReason | null;
  detainNote?: string | null;
  createdAt: string;
  updatedAt: string;
  /** Resolved off this row's own quiz/student relations — stays correct even after the quiz is detached (e.g. session cancellation), unlike cross-referencing the exam session's current `quizzes` list. */
  quizTitle: string;
  studentName: string;
  studentRollNumber: string;
  /** Subject code of the row's quiz (newer API builds). */
  subjectCode?: string;
  /** Student's section, "2024 A/A1" (newer API builds). */
  batchLabel?: string;
  /** Seat from seating generated so far; null until seated or while detained. */
  seat?: { room: string; seatLabel: string; finalized: boolean } | null;
}

export type RosterView = 'all' | 'active' | 'detained' | 'removed';

/** GET /exam-sessions/{id}/roster — a page plus the counts for the filter chips. */
export interface RosterPage extends PaginatedResult<RosterEntry> {
  counts?: { all: number; active: number; detained: number; removed: number };
}

/** GET /exam-sessions/{id}/roster/candidates?quiz_id= — eligible students for one attached quiz, by section. */
export interface RosterCandidates {
  batches: { id: string; label: string; total: number; onRoster: number }[];
  students: {
    id: string;
    name: string;
    rollNumber: string;
    batchId: string;
    batchLabel: string;
    onRoster: boolean;
    /** Already sits another quiz of this session (can't sit two at once). */
    otherQuizTitle: string | null;
  }[];
}

/** POST /exam-sessions/{id}/roster — bulk add result. */
export interface AddRosterEntriesResult {
  added: number;
  already_on_roster: number;
  skipped: {
    student_id: string;
    name: string | null;
    roll_number: string | null;
    reason: 'NOT_FOUND' | 'NOT_ELIGIBLE' | 'CLASH' | 'OTHER_QUIZ';
    message: string;
  }[];
}

/** Immediate (synchronous, despite the `202`) result of `POST /exam-sessions/{id}/assign-students`. */
export interface AssignStudentsResult {
  job_id: string;
  status: string;
  total_rows: number;
  success_count: number;
  failure_count: number;
  exam_session: ExamSession;
}

export type FacultyAssignmentRole = 'PRIMARY_INSTRUCTOR' | 'CO_INSTRUCTOR';

/**
 * `faculty_subject_batch_assignment` — `endedAt` is the soft-end marker
 * (DELETE sets it, never hard-deletes); active iff `endedAt === null`.
 */
export interface FacultyAssignment {
  id: string;
  facultyId: string;
  subjectId: string;
  batchId: string;
  academicYear: string;
  semester: number;
  role: FacultyAssignmentRole;
  createdAt: string;
  updatedAt: string;
  endedAt: string | null;
  /** Only on `GET /faculty/{id}/assignments` (absent from older API builds). */
  subject?: { code: string; name: string } | null;
  batchLabel?: string | null;
  /** Students enrolled in this subject + batch + term. */
  studentCount?: number;
}

/** `student_subject_enrollment` — `status` defaults to ENROLLED; `droppedAt` is set, never hard-deleted, on a drop. */
export interface StudentSubjectEnrollment {
  id: string;
  studentId: string;
  subjectId: string;
  batchId: string;
  academicYear: string;
  semester: number;
  status: 'ENROLLED' | 'DROPPED';
  enrolledAt: string;
  droppedAt: string | null;
}

// -- Seating (Milestone 8) -----------------------------------------------
// Verified directly against packages/db/prisma/schema.prisma's
// `SeatingPlanStatus`/`SeatingStrategy` enums and `SeatingPlan`/
// `SeatingAssignment` models, and
// apps/api/src/modules/seating-engine/seating-engine.{controller,service}.ts
// — camelCase, no @map translation applied to the JSON response, same
// convention as every model above. There is deliberately NO swap/manual
// reassignment endpoint (the controller's own header comment discloses
// this as a deferral, not an oversight) — nothing here models one.

/** Strategies a new plan can use. */
export type SeatingStrategyName = 'SEQUENTIAL' | 'ALTERNATE_SUBJECT' | 'ALTERNATE_BATCH';

/** A stored plan may be from before RANDOMIZED / ANTI_CHEATING were removed. */
export type StoredSeatingStrategyName = SeatingStrategyName | 'RANDOMIZED' | 'ANTI_CHEATING';

export type SeatingPlanStatus = 'DRAFT' | 'VALIDATED' | 'FAILED' | 'FINALIZED' | 'SUPERSEDED';

/**
 * Immediate (synchronous, despite the `202`) result of
 * `POST /exam-sessions/{id}/seating/generate`, and also the exact shape of
 * `GET /seating-jobs/{id}` — verified against
 * `SeatingEngineService.toSummary`/`toSummaryWithViolations`.
 * `hard_violations` is only populated when `status === 'FAILED'`;
 * `soft_violations` only when `status === 'VALIDATED'`. `fallback_reason` is
 * present only when the one-subject roll-number spread replaced the strategy.
 */
export interface SeatingGenerationSummary {
  job_id: string;
  seating_plan_id: string;
  status: SeatingPlanStatus;
  soft_constraint_score: number | null;
  hard_violations: unknown[];
  soft_violations: unknown[];
  fallback_reason?: string;
  /** Seating two classes together moved students between shared rooms: the other rooms seated again with it. */
  also_arranged_room_ids?: string[];
}

/** `seating_assignments` row plus the `seat`/`student`/`quiz` joins `findByIdScoped` includes. */
export interface SeatingAssignment {
  id: string;
  seatingPlanId: string;
  studentId: string;
  quizId: string;
  seatId: string;
  createdAt: string;
  seat: RoomSeat;
  student: Student;
  quiz: Pick<Quiz, 'id' | 'title'>;
}

/** `GET /seating-plans/{id}` response — the `seating_plans` row plus its `assignments`. */
export interface SeatingPlan {
  id: string;
  examSessionId: string;
  roomId: string;
  strategy: StoredSeatingStrategyName;
  status: SeatingPlanStatus;
  softConstraintScore: number | null;
  violationReport: unknown[] | null;
  version: number;
  generatedAt: string;
  finalizedAt: string | null;
  assignments: SeatingAssignment[];
  /** In a room shared with another exam: the seats that exam already uses (shown greyed out with its name). */
  takenByOthers?: { seatId: string; quizTitle: string; examSessionId: string }[];
  /** The session's quiz ids in the same order as `ExamSessionDetail.quizzes`: the order papers get their colours in. */
  quizOrder?: string[];
  /** Shared room: both classes were seated in one pattern, or this one around the other's finalized seats. */
  sharedSeating?: 'TOGETHER' | 'AROUND' | null;
  /** This exam's students who came into / left this room when both classes were evened out between shared rooms. */
  sharedMoves?: { in: number; out: number } | null;
}

/** Another exam using the same room at an overlapping time (`GET /exam-sessions/{id}/seating/shared`). */
export interface SharedRoomPartner {
  examSessionId: string;
  sessionName: string;
  quizTitles: string[];
  facultyNames: string[];
  startTime: string;
  endTime: string;
  students: number;
  planStatus: SeatingPlanStatus | null;
  /** AROUND: its seating is finalized, so only this class can be arranged, around it. */
  mode: 'TOGETHER' | 'AROUND';
  blockedReason: string | null;
}

// -- Invigilation + Attendance (Milestone 9) -----------------------------
// Verified directly against apps/api/src/modules/invigilation/*.ts and
// apps/api/src/modules/attendance/*.ts, and packages/db/prisma/schema.prisma's
// `ExamInvigilator`/`Attendance`/`AttendanceHistory` models + `InvigilatorRole`/
// `AttendanceStatus`/`AttendanceMethod` enums. camelCase, no @map translation
// applied to the JSON response — same convention as every model above.

export type InvigilatorRole = 'LEAD_INVIGILATOR' | 'ASSISTANT_INVIGILATOR';

/** `exam_invigilators` row — verified against invigilation.service.ts's raw Prisma return shape. */
export interface Invigilator {
  id: string;
  examSessionId: string;
  roomId: string;
  facultyId: string;
  role: InvigilatorRole;
  assignedAt: string;
  createdAt: string;
  /** Other exams sharing this room at an overlapping time that this same duty covers (assigned from either exam). */
  sharedWith?: string[];
  /** Only on `GET /exam-sessions/{id}/invigilators` (absent from older API builds). */
  facultyName?: string;
  /** Only on `GET /exam-sessions/{id}/invigilators`: the invigilator's department. */
  facultyDepartment?: { code: string; name: string } | null;
  /** Only on `GET /exam-sessions/{id}/invigilators`: the in-app assignment notice — SEEN once read; NONE for a shared room's mirrored duty. */
  notification?: 'SEEN' | 'NOTIFIED' | 'NONE';
}

/** `GET /exam-sessions/{id}/invigilators/candidates` row — an active faculty member and whether they are free at this time. */
export interface InvigilatorCandidate {
  id: string;
  name: string;
  employeeCode: string;
  department: { code: string; name: string } | null;
  /** The room they already invigilate in this session, if any. */
  assignedRoomId: string | null;
  /** Invigilation duties in other exams at an overlapping time (same room = a shared exam, not a clash). */
  busy: { examSessionName: string; roomId: string; roomLabel: string }[];
}

/**
 * `GET /faculty/{id}/invigilation-duties` response shape only — carries
 * the session name/schedule and room label alongside the base
 * `Invigilator` fields, since an invigilator on someone ELSE's session
 * can't call `GET /exam-sessions/{id}` themselves to look these up.
 */
export interface InvigilatorDuty extends Invigilator {
  examSession: { name: string; sessionDate: string; startTime: string; endTime: string; status: ExamSessionStatus };
  room: { building: string; roomNumber: string; floor?: number };
  /** Quizzes sat in this room for this session, with student counts — a shared room's two exams share one card. */
  quizzes?: { quizId: string; title: string; students: number; subjectCode?: string | null; subjectName?: string | null }[];
  /** The other invigilators of this room in this session (absent from older API builds). */
  coInvigilators?: { name: string; role: InvigilatorRole }[];
  /** Attendance marked in this room — only once the exam has started. */
  attendance?: { present: number; absent: number; marked: number } | null;
}

export type AttendanceStatus = 'PRESENT' | 'ABSENT' | 'LATE' | 'EXCUSED' | 'MEDICAL' | 'OTHER';

/**
 * DTO restricts to MANUAL/SEAT_BASED only (QR/BIOMETRIC are pre-sized on
 * the schema but confirmed to have no capture flow — never offered as a
 * method option in any UI here).
 */
export type AttendanceMethod = 'MANUAL' | 'SEAT_BASED';

/** `attendance` row — verified against attendance.service.ts's raw Prisma return shape. */
export interface Attendance {
  id: string;
  quizStudentAssignmentId: string;
  seatId: string;
  status: AttendanceStatus;
  method: AttendanceMethod;
  markedByFacultyId: string;
  markedAt: string;
  /** Flips to `true` when the owning exam session transitions to COMPLETED (BR-034); once true, PATCH requires a `reason` (BR-035, 423). */
  locked: boolean;
  createdAt: string;
  updatedAt: string;
}

/**
 * `GET /exam-sessions/{id}/attendance` response shape only — carries the
 * student name/roll number, quiz title, and seat label alongside the base
 * `Attendance` fields, since the raw row only has ids.
 */
export interface AttendanceOverviewRow extends Attendance {
  quizStudentAssignment: { student: { name: string; rollNumber: string }; quiz: { title: string } };
  seat: { seatLabel: string };
}

/** `attendance_history` row — appended by every PATCH /attendance/{id} that actually changes `status`. */
export interface AttendanceHistoryEntry {
  id: string;
  attendanceId: string;
  changedByFacultyId: string;
  oldStatus: AttendanceStatus;
  newStatus: AttendanceStatus;
  reason: string | null;
  changedAt: string;
}

/** `GET /students/{id}/attendance-history` response row shape — the plain Attendance row plus its ordered `history`. */
export type AttendanceWithHistory = Attendance & { history: AttendanceHistoryEntry[] };

export interface Notification {
  id: string;
  eventType: string;
  channel: string;
  payload: Record<string, unknown>;
  createdAt: string;
  sentAt: string | null;
  readAt: string | null;
}

// -- Exam session suspension requests --------------------------------------
// Verified against apps/api/src/modules/exam-session/exam-session-suspension.service.ts
// (`SuspensionRequestView`). Approving a request cancels the session (History,
// status CANCELLED); rejecting leaves it untouched.
export type SuspensionRequestStatus = 'PENDING' | 'APPROVED' | 'REJECTED' | 'WITHDRAWN';

export interface SuspensionRequest {
  id: string;
  examSessionId: string;
  requestedByFacultyId: string;
  /** The faculty's written justification. */
  reason: string;
  status: SuspensionRequestStatus;
  reviewedByAdminId: string | null;
  /** Admin's note — required when rejecting, optional when approving. */
  reviewNote: string | null;
  reviewedAt: string | null;
  createdAt: string;
  updatedAt: string;
  examSessionName: string;
  examSessionDate: string;
  examSessionStartTime: string;
  examSessionEndTime: string;
  examSessionStatus: string;
  facultyName: string;
  facultyEmployeeCode: string;
}

// -- Reports (Milestone 11) ----------------------------------------------
// Verified directly against packages/db/prisma/schema.prisma's `ReportJob`
// model + `ReportType`/`ReportFormat`/`ReportJobStatus` enums, and
// apps/api/src/modules/reporting/reports.controller.ts. `GET /report-jobs/{id}`
// returns a SHAPED subset (job_id/status/download_url/error_message), not
// the raw Prisma row — reproduced verbatim here, not invented.

export type ReportType = 'ATTENDANCE' | 'SEATING_PLAN' | 'INCIDENT_REPORT' | 'ROOM_UTILIZATION';
export type ReportFormat = 'CSV' | 'EXCEL';
export type ReportJobStatus = 'PENDING' | 'RUNNING' | 'COMPLETED' | 'FAILED';

/** `POST /reports/{type}` response (202) — verified against `asJobResponse` in reports.controller.ts. */
export interface CreateReportJobResult {
  job_id: string;
}

/** `GET /report-jobs/{id}` response — verified against `ReportsController.getJob`. */
export interface ReportJob {
  job_id: string;
  status: ReportJobStatus;
  download_url: string | null;
  error_message: string | null;
}

// -- Audit Log (Milestone 11) ---------------------------------------------
// Verified directly against packages/db/prisma/schema.prisma's `AuditLog`
// model + `AuditAction` enum (CREATE/UPDATE/DEACTIVATE/REACTIVATE — no
// DELETE, confirmed by reading the real enum), and
// apps/api/src/modules/audit/audit-logs.{controller,service}.ts. camelCase,
// no @map translation applied to the JSON response — same convention as
// every other model in this file. `academicYear` is a nullable Int on the
// schema (not a string like Quiz/FacultyAssignment's academicYear).

export type AuditAction = 'CREATE' | 'UPDATE' | 'DEACTIVATE' | 'REACTIVATE';

export interface AuditLogEntry {
  id: string;
  actorId: string;
  actorEmail: string;
  action: AuditAction;
  entityType: string;
  entityId: string;
  oldValue: Record<string, unknown> | null;
  newValue: Record<string, unknown> | null;
  reason: string | null;
  requestId: string | null;
  academicYear: number | null;
  createdAt: string;
  /** Absent from older API builds. */
  actorRoles?: string[];
  entityLabel?: string | null;
}

// -- "Request more rooms" during seating ----------------------------------

export type RoomRequestStatus = 'PENDING' | 'APPROVED' | 'REJECTED' | 'CANCELLED';
export type RoomRequestTrigger = 'TOO_MANY_STUDENTS' | 'OTHER';

export interface RequestedRoomView {
  roomId: string;
  label: string;
  capacity: number;
  /** Seats still free for this session in the exam window. */
  freeSeats: number;
  available: boolean;
  reason?: string;
}

export interface SessionRoomView {
  roomId: string;
  label: string;
  allocated: number;
  /** Seating finalized — students were told their seats, so this room is never touched by a re-split. */
  finalized: boolean;
}

export interface RoomRequest {
  id: string;
  examSessionId: string;
  requestedByFacultyId: string;
  reason: string;
  trigger: RoomRequestTrigger;
  status: RoomRequestStatus;
  previousStatus: ExamSessionStatus;
  requestedRoomIds: string[];
  approvedRoomIds: string[];
  reviewedByAdminId: string | null;
  reviewNote: string | null;
  reviewedAt: string | null;
  createdAt: string;
  updatedAt: string;
  examSessionName: string;
  examSessionDate: string;
  examSessionStartTime: string;
  examSessionEndTime: string;
  examSessionStatus: string;
  facultyName: string;
  facultyEmployeeCode: string;
  requestedRooms: RequestedRoomView[];
  approvedRoomLabels: string[];
  currentRooms: SessionRoomView[];
  studentsToPlace: number;
  /** Every student assigned to the session, finalized rooms included (absent from older API builds). */
  totalStudents?: number;
}

/** One row of `GET /room-requests/first` — a session's first room request that an admin has answered. */
export interface FirstRoomRequest {
  id: string;
  examSessionId: string;
  examSessionName: string;
  examSessionDate: string;
  examSessionStartTime: string;
  examSessionEndTime: string;
  facultyName: string | null;
  status: Exclude<RoomRequestStatus, 'PENDING'>;
  /** Room numbers. */
  requestedRooms: string[];
  approvedRooms: string[];
  note: string | null;
  requestedAt: string;
  decidedAt: string;
}

/** `GET /room-requests/{id}` — the request plus the free rooms an admin could swap in. */
export interface RoomRequestDetail extends RoomRequest {
  options: AvailableRoomOption[];
}

/** `GET /exam-sessions/{id}/rooms/extra` — everything the "Request more rooms" dialog needs. */
export interface ExtraRoomsState {
  canRequest: boolean;
  blockedReason: string | null;
  pending: RoomRequest | null;
  latestRejected: RoomRequest | null;
  studentsToPlace: number;
  fullSeats: number;
  seatsNeeded: number;
  trigger: RoomRequestTrigger;
  rooms: SessionRoomView[];
  suggestion: { rooms: SuggestedRoom[]; location: string; spansBuildings: boolean };
  allRooms: AvailableRoomOption[];
}

/** One row of `GET /me/exam-schedule` — the logged-in student's own exam. */
export interface StudentScheduleEntry {
  examSessionId: string;
  sessionName: string;
  /** "YYYY-MM-DD" */
  sessionDate: string;
  /** "HH:MM" */
  startTime: string;
  /** "HH:MM" */
  endTime: string;
  sessionStatus: ExamSessionStatus;
  quiz: {
    id: string;
    title: string;
    durationMinutes: number | null;
    subjectCode: string;
    subjectName: string;
    /** The teacher's instructions; older API responses may omit it. */
    instructions?: string | null;
    academicYear?: string;
    semester?: number;
  };
  assignmentStatus: QuizStudentAssignmentStatus;
  /** Only once the seating plan is finalized. rows/columns size the room map. */
  room: { building: string; roomNumber: string; floor: number; rows?: number; columns?: number } | null;
  seatLabel: string | null;
  /** 0-based row/column of the student's own seat (never anyone else's). */
  seatPosition?: { row: number; col: number } | null;
  attendanceStatus: AttendanceStatus | null;
  detained: { reason: DetainReason | null; note: string | null } | null;
}

/** `GET /me/student-profile` — the logged-in student's own profile and current-term subjects. */
export interface StudentProfile {
  name: string;
  rollNumber: string;
  email: string;
  program: { code: string; name: string };
  batch: { year: string; section: string; subsection: string };
  term: { academicYear: string; semester: number } | null;
  subjects: { subjectId: string; code: string; name: string; credits: number | null; teachers: string[] }[];
}

/** `GET /quizzes/status-counts` (ADMIN). */
export type QuizStatusCounts = Record<QuizStatus, number> & { ALL: number };

/** `GET /incidents/counts` (ADMIN). */
export interface IncidentCounts {
  byStatus: Record<IncidentStatus, number>;
  openCritical: number;
  resolvedThisWeek: number;
}

/** `GET /enrollments` (ADMIN) row. */
export interface EnrollmentRow {
  id: string;
  studentId: string;
  subjectId: string;
  batchId: string;
  academicYear: string;
  semester: number;
  status: 'ENROLLED' | 'DROPPED' | 'COMPLETED' | 'INACTIVE' | 'WITHDRAWN';
  enrolledAt: string;
  droppedAt: string | null;
  studentName: string;
  rollNumber: string;
  batchLabel: string;
  subjectCode: string;
  subjectName: string;
}

/** `GET /report-jobs` (ADMIN) row — never carries the file. */
export interface ReportJobRow {
  id: string;
  reportType: ReportType;
  format: ReportFormat;
  examSessionId: string;
  examSessionName: string;
  status: ReportJobStatus;
  errorMessage: string | null;
  requestedByAdminId: string;
  requestedByEmail: string;
  createdAt: string;
  completedAt: string | null;
}

/** `GET /health/details` (ADMIN). */
export interface HealthDetails {
  checkedAt: string;
  api: { status: 'ok'; uptimeSeconds: number; node: string };
  database: { status: 'ok' | 'error'; latencyMs: number; error?: string };
  redis: { status: 'ok' | 'error'; latencyMs: number; error?: string; usedMemory: string | null };
  notifications: { pending: number; retrying: number; deadLetter: number; oldestPendingAt: string | null; lastSentAt: string | null };
  reports24h: { completed: number; failed: number; pending: number; running: number; avgDurationMs: number | null };
  recentErrors: { source: string; message: string; lastAt: string; count: number; critical: boolean }[];
}

/** One exam on the system-wide calendar (`GET /exam-sessions/calendar`). Never carries titles, rooms or students. */
export interface CalendarExam {
  quizId: string;
  /** PLANNED: scheduled or approved. WAITING: sent to the admin, not approved yet. */
  state: 'PLANNED' | 'WAITING';
  /** "YYYY-MM-DD" */
  date: string;
  /** "HH:MM" */
  startTime: string | null;
  endTime: string | null;
  subjectCode: string;
  subjectName: string;
  departmentId: string;
  quizType: string | null;
  batches: { id: string; label: string }[];
  facultyName: string;
  mine: boolean;
}

/** A holiday (no exam may be planned) or an exam period such as MST (shown only). Dates are "YYYY-MM-DD", both included. */
export interface CalendarEntry {
  id: string;
  title: string;
  kind: 'HOLIDAY' | 'EXAM_PERIOD';
  startDate: string;
  endDate: string;
}

/** Rooms and seats open in one slot; `shared*` are seats left in rooms another exam uses, on top of `free*`. */
export interface SlotCapacity {
  freeRooms: number;
  freeSeats: number;
  sharedRooms: number;
  sharedSeats: number;
}

/** `GET /exam-planning` — help with choosing an exam date. Dates are "YYYY-MM-DD". */
export interface ExamPlan {
  slot: (SlotCapacity & { date: string; enough: 'YES' | 'SHARED_ONLY' | 'NO' }) | null;
  /** Chosen batches with two or more exams in the chosen date's week (Monday to Sunday). */
  busyWeeks: { batchId: string; label: string; exams: { date: string; subjectCode: string }[] }[];
  bestDates: (SlotCapacity & { date: string; otherExams: number; weekExams: number; period: string | null })[];
}
