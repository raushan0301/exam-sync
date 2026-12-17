# Exam-Sync — API Contract (API_CONTRACT.md)

REST, JSON, `/api/v1` prefix, bearer JWT auth. This is a **contract**, not an implementation — no handlers exist yet. All list endpoints use cursor pagination (`?cursor=&limit=`, default limit 25, max 200) and support `?search=` and relevant `?filter[...]=` params unless noted. Every mutating endpoint honors `Idempotency-Key` (BR-050) where side effects could plausibly be retried.

**Standard error envelope:**
```json
{ "error": { "code": "CONFLICT", "message": "...", "details": [ { "field": "...", "reason": "..." } ] } }
```

---

## Authentication

| Method | Endpoint | Auth | Notes |
|---|---|---|---|
| POST | `/auth/login` | none | body `{email, password}`; rate-limited per IP+email; returns `{access_token, refresh_token, expires_in}` |
| POST | `/auth/refresh` | refresh token | rotates refresh token; old one invalidated |
| POST | `/auth/logout` | access token | revokes refresh token |

## Users / RBAC

| Method | Endpoint | Auth | Notes |
|---|---|---|---|
| GET | `/users/me` | any | returns identity + roles |
| GET | `/users` | ADMIN | paginated, filterable by role/status |
| POST | `/users/{id}/roles` | ADMIN | assign role; validation: role must exist |

## Departments / Programs / Batches

| Method | Endpoint | Auth | Request | Response | Errors |
|---|---|---|---|---|---|
| POST | `/departments` | ADMIN | `{name, code}` | `201 {id,...}` | `409` duplicate code |
| GET | `/departments` | any authenticated | query `status` | paginated list | — |
| PATCH | `/departments/{id}` | ADMIN | partial fields incl. `status` | `200` | `404` |
| POST | `/programs` | ADMIN | `{department_id, name, code}` | `201` | `404` bad dept, `409` dup code |
| POST | `/batches` | ADMIN | `{program_id, year, section}` | `201` | `409` dup (program,year,section) |

## Students

| Method | Endpoint | Auth | Notes |
|---|---|---|---|
| POST | `/students` | ADMIN | body incl. `program_id, batch_id, roll_number`; `409` on dup roll_number |
| POST | `/students/bulk-import` | ADMIN | multipart CSV; **async**, returns `202 {job_id}`; poll `/import-jobs/{job_id}` for per-row results (EC-044) |
| GET | `/students/{id}` | ADMIN, FACULTY (if teaches them), or the student themself | resource-level check |
| GET | `/students/{id}/schedule` | self or ADMIN | upcoming exams w/ room/seat |
| PATCH | `/students/{id}` | ADMIN | status change etc. |

## Faculty

| Method | Endpoint | Auth | Notes |
|---|---|---|---|
| GET | `/faculty/count` | ADMIN | `{total}` for the list's filters; `/students/count` is the same for students |
| POST | `/faculty` | ADMIN | — |
| GET | `/faculty/{id}/assignments` | self or ADMIN | list of `faculty_subject_batch_assignment` rows |
| POST | `/faculty-assignments` | ADMIN | `{faculty_id, subject_id, batch_id, academic_year, semester, role}`; `409` dup |
| DELETE | `/faculty-assignments/{id}` | ADMIN | soft — sets an end date, does not hard-delete if historical quizzes reference it |

## Subjects

| Method | Endpoint | Auth |
|---|---|---|
| POST/GET/PATCH | `/subjects` | ADMIN write, any authenticated read |

## Enrollment

| Method | Endpoint | Auth | Request | Errors |
|---|---|---|---|---|
| POST | `/enrollments` | ADMIN, FACULTY | `{student_id, subject_id, batch_id, academic_year, semester}` | `409` dup (BR-004) |
| POST | `/enrollments/bulk` | ADMIN | array or CSV | async, per-row result |
| PATCH | `/enrollments/{id}` | ADMIN | `{status}` (e.g. DROPPED) | `404` |
| GET | `/students/{id}/enrollments` | self/ADMIN/teaching FACULTY | — |

## Quiz

| Method | Endpoint | Auth | Request | Response | Errors |
|---|---|---|---|---|---|
| POST | `/quizzes` | FACULTY | `{title, subject_id, batch_ids[], duration_minutes, total_marks, question_count, instructions, quiz_type, preferred_date, preferred_time, academic_year, semester}` | `201`, status=DRAFT | `403` not assigned (BR-010) |
| PATCH | `/quizzes/{id}` | FACULTY (owner/co-instructor) | partial; requires `If-Match: version` | `200` | `409` version mismatch |
| POST | `/quizzes/{id}/submit` | FACULTY (owner) | — | status→SUBMITTED | `422` incomplete, `403` reauthorization fails |
| POST | `/quizzes/{id}/approve` | ADMIN | optional `{room_note}` — saved with the decision as the room note the faculty sees | status→APPROVED | `403` if actor is the creator (BR-014), `409` version mismatch (EC-047) |
| POST | `/quizzes/{id}/reject` | ADMIN | `{reason, room_note?}` | status→REJECTED | `422` missing reason (BR-003/BR-012) |
| POST | `/quizzes/{id}/move-to-history`, `/quizzes/{id}/restore-from-history` | FACULTY (owner) | — | `archivedAt` set / cleared; status stays REJECTED | `409` not REJECTED |
| GET | `/quizzes` | scoped by role | filters: `status, subject_id, faculty_id` | paginated | — |
| GET | `/quizzes/{id}/approval-history` | ADMIN, owning FACULTY | — | full append-only list | — |

## Exam Sessions

| Method | Endpoint | Auth | Request | Errors |
|---|---|---|---|---|
| POST | `/exam-sessions` | ADMIN | `{name, session_date, start_time, end_time}` | — |
| PATCH | `/exam-sessions/{id}/quizzes` | ADMIN | `{add: [quiz_id...], remove: [quiz_id...]}` | `409` with structured `details[]` on HARD conflict (student/room/faculty overlap, unapproved quiz — BR-011, BR-017–020) |
| POST | `/exam-sessions/{id}/reschedule` | ADMIN | `{session_date, start_time, end_time}` | `409` on new conflicts (EC-021). Notifies assigned students and, once per faculty member, every invigilator (`EXAM_SESSION_RESCHEDULED`, `as_invigilator: true`, rooms listed) |
| ~~POST~~ | ~~`/exam-sessions/{id}/cancel`~~ | — | **Removed.** Sessions are no longer cancelled directly; faculty request a suspension and an admin approves it (see *Suspension Requests* below). | — |
| GET | `/exam-sessions/{id}` | scoped | full detail incl. quizzes, rooms, status | — |
| GET | `/exam-sessions/calendar?from=YYYY-MM-DD&to=YYYY-MM-DD` | ADMIN, FACULTY (**not** scoped to own exams) | at most 184 days. Returns `{entries, items}`: `entries` are the holidays and exam periods touching the range (same shape as `GET /calendar-entries`); `items: [{quizId, state: PLANNED\|WAITING, date, startTime, endTime, subjectCode, subjectName, departmentId, quizType, batches: [{id, label}], facultyName, mine}]` are exams in a non-cancelled session on the session's date, plus submitted (WAITING) and approved quizzes not in a session on their preferred date. No titles, rooms or students; drafts, rejected and suspended quizzes are left out. | `400` on a bad or too long range |
| GET | `/exam-planning?date=&time=HH:MM&duration_minutes=&student_count=&batch_ids=a,b&ignore_quiz_id=` | FACULTY | help with choosing a date; holds nothing. `date` and `ignore_quiz_id` optional. Returns `{slot, busyWeeks, bestDates}`. `slot` (null without a date, or for a past one): `{date, freeRooms, freeSeats, sharedRooms, sharedSeats, enough: YES\|SHARED_ONLY\|NO}`, counted by the same rules as the quiz's room suggestions. `busyWeeks`: chosen batches with 2 or more exams in that Monday–Sunday week. `bestDates`: up to 3 other dates from tomorrow, 14 days before to 30 days after the chosen one, with no exam for the batches and enough seats in rooms nobody else uses; Sundays and holidays left out, quiet weeks first, then nearest. | `400` on missing or bad values |
| GET | `/calendar-entries` | ADMIN, FACULTY | every entry, earliest first: `[{id, title, kind: HOLIDAY\|EXAM_PERIOD, startDate, endDate}]` (dates `YYYY-MM-DD`, both included) | — |
| POST / PUT | `/calendar-entries`, `/calendar-entries/{id}` | ADMIN | `{title, kind, start_date, end_date}` (PUT replaces the entry). A `HOLIDAY` blocks: creating or moving a quiz to that date, submitting a quiz on it, and creating, previewing or rescheduling an exam session on it all answer `400` naming the holiday. Exams already there are not changed. `EXAM_PERIOD` never blocks. Audited as `CalendarEntry`. | `400` blank name, bad dates, over 184 days; `404` |
| DELETE | `/calendar-entries/{id}` | ADMIN | `204` | `404` |
| GET | `/exam-sessions/{id}/conflicts` | ADMIN | dry-run check without committing | returns HARD/WARNING list |

### Suspension Requests

A faculty owner/co-instructor asks to suspend (cancel) a session they no longer need to conduct; an admin decides. **Approval** runs the cancellation that `/cancel` used to do — in the same transaction it marks the request APPROVED — so the session becomes `CANCELLED` (shown under History), its quizzes/rooms/invigilators are released, seating plans are superseded, and assigned students and invigilators are notified. **Rejection** leaves the session untouched. At most one `PENDING` request per session (partial unique index).

| Method | Endpoint | Auth | Request | Errors |
|---|---|---|---|---|
| POST | `/exam-sessions/{id}/suspension-request` | FACULTY (owner/co-instructor) | `{reason}` — 10–2000 chars | `404` not your session, `403` no faculty record, `409` session already IN_PROGRESS/COMPLETED/CANCELLED or a request is already pending |
| GET | `/suspension-requests` | scoped | query: `status`, `exam_session_id`, `cursor`, `limit` — ADMIN sees all, FACULTY only their own; newest first | — |
| POST | `/suspension-requests/{id}/approve` | ADMIN | `{note?}` | `409` already reviewed, or the session has since started/finished (nothing changes) |
| POST | `/suspension-requests/{id}/reject` | ADMIN | `{note}` — required, shown to the faculty | `400` missing note, `409` already reviewed |

Notifications: `SUSPENSION_REQUESTED` → every ADMIN; `SUSPENSION_APPROVED` / `SUSPENSION_REJECTED` → the requesting faculty (with the admin's note).

## Student Assignment

| Method | Endpoint | Auth | Notes |
|---|---|---|---|
| POST | `/exam-sessions/{id}/assign-students` | ADMIN (system-triggered on session progression) | derives eligible students from enrollment; **async** for large cohorts, `202 {job_id}` |
| GET | `/exam-sessions/{id}/roster` | ADMIN, FACULTY (own quiz) | paginated |
| POST | `/exam-sessions/{id}/roster/{student_id}` | ADMIN | manual add (late/waitlist) — triggers re-plan if seating finalized (EC-015) |
| DELETE | `/exam-sessions/{id}/roster/{student_id}` | ADMIN | `{reason}` — cancels assignment (EC-016) |

## Rooms

| Method | Endpoint | Auth | Notes |
|---|---|---|---|
| POST/GET/PATCH | `/rooms` | ADMIN write, any read | incl. seat map management sub-resource `/rooms/{id}/seats` |
| POST | `/rooms/{id}/availability-blocks` | ADMIN | `{date, start_time, end_time, reason}` |
| GET | `/rooms/available` | ADMIN | query `{date, start_time, end_time, min_capacity}` |

## Room Suggestion

| Method | Endpoint | Auth | Notes |
|---|---|---|---|
| GET | `/quizzes/{id}/rooms/suggest` | FACULTY (owner) | quiz-stage plan, sized by the declared student count and preferred slot |
| GET | `/exam-sessions/{id}/rooms/suggest` | FACULTY (owner) | session-stage plan, sized by the real assigned students |

Two strategies are returned (`FEWEST_ROOMS`, `BALANCED_SPREAD`; `SEQUENTIAL` is retired). Both use the default location rule: **one building if it fits** (the one needing the fewest rooms, then the fewest floors, then by name), **floors filled from the ground up one at a time**, and several buildings only when no single building is big enough (biggest first). Each result carries `location` and `spansBuildings`. When fewer rooms are possible by leaving the building/floor order, the result also carries an `alternative` ("fewest rooms overall") and the client must ask the person which they prefer — nothing is chosen for them. Only building and floor numbers are used; there is no notion of distance.

## Room Holds (seat-based, from quiz approval)

Approving a quiz (`POST /quizzes/{id}/approve`) **holds the seats** of its requested rooms for its date and time (`room_holds`): the quiz's student count is split across the requested rooms in proportion to their free seats, and — when `backup_locked` — the backup room is held for the biggest main share. Holds count **seats, not whole rooms**, so several quizzes meant for one combined exam can hold the same room as long as the seats fit. Approval is refused with `409` (and rolled back) when a room is unusable or the seats are already held by other quizzes. Holds are checked under a row lock on the rooms.

**Shared rooms are shown, not hidden.** Because holds count seats, a room another approved quiz already holds seats in is still offered, with the other quiz named: `sharedWith: [{ quizId, quizTitle, seats }]` on each room of `GET /quizzes/{id}/rooms/suggest` and `/exam-sessions/{id}/rooms/suggest` (`capacity` there is already the seats left), and on each row of `GET /quizzes/{id}/rooms/conflicts` and `/exam-sessions/{id}/rooms/preview` (the quiz being reviewed is left out). `GET /rooms/availability?date=` adds ranges with `source: 'SEAT_HOLD'`, `seats_held` and `quiz_titles` (holds with the same room and time are merged); they lapse by themselves once their window has passed.

- `POST /quizzes/{id}/rooms/request` and `POST /exam-sessions/{id}/rooms/request` accept `backup_locked` (quiz only).
- Suggestions and allocation treat seats held by *other* quizzes as unavailable.
- **Released** (`RELEASED`, with a reason) when the session is created for a different date or time (`TIME_CHANGED`, faculty notified `ROOM_HOLD_RELEASED`) or the session is cancelled (`SESSION_CANCELLED`). **Consumed** when rooms are allocated to the session. A hold lapses by itself once its exam window has passed.
- `POST /exam-sessions/{id}/rooms/allocate-preapproved`: a held main room that is unavailable at allocation is replaced by the quiz's backup room automatically; the faculty and every admin are notified (`BACKUP_ROOM_USED`).
- `GET /quizzes/{id}` includes `roomHolds` (active holds only).
- **Saved rooms that changed.** `GET /quizzes/{id}/rooms/suggest` and `/exam-sessions/{id}/rooms/suggest` return `savedRooms`: one entry per room in the saved request with `state` (`OK`, `SHARED` = other exams now use some seats, `FULL`, `BLOCKED` with the block `reason`, `INACTIVE`, `NOT_SHARABLE` with why), `fullSeats`, `freeSeats` and `heldBy: [{quizTitle, seats}]`. The screen names a room that vanished and why, warns when a room shrank (with an "add nearest free room" button), and won't save while a fully unusable room is still in the request. `GET /quizzes/{id}/rooms/conflicts` and `/exam-sessions/{id}/rooms/preview` rows add `fullSeats` and `freeSeats` ("3 of 42 seats free").

## Shared Rooms (two exams, one room)

Two **separate** exam sessions of different faculty may use one room at overlapping times when its seats are enough — at most **two exams per room**. The quiz that was in the room first *owns* it; the second quiz must get its faculty's agreement (`room_share_requests`).

- **Asking.** When a quiz is submitted (or its rooms are re-requested while SUBMITTED) and a requested room is already used by another faculty's quiz at an overlapping time (submitted, approved or allocated), a `PENDING` share request is created and the owner gets `ROOM_SHARE_REQUESTED`. Same-faculty quizzes need no agreement. Rooms already shared before this feature count as agreed.
- **Asking at the exam-session stage.** `POST /exam-sessions/{id}/rooms/request` works the same way: a room used by another faculty's exam is accepted when it has enough free seats, and a `PENDING` request is created in the name of one of the session's quizzes. Full rooms and rooms that already hold two exams are refused (`409`). Sessions still waiting for their own room approval count as users of the room, so whoever asked first is asked. `POST /exam-sessions/{id}/rooms/allocate` re-checks this and returns `409` ("Waiting for X to agree to share …", `details[].type = ROOM_SHARE_PENDING`) until everyone agreed; it asks by itself if a room was taken after the request. `GET …/rooms/preview` rows carry `needsAgreement: true` while that is the only thing missing. A decline sends the session back to `ASSIGNING_STUDENTS` with the reason in `roomRejectionReason`; send-back and cancellation withdraw waiting requests.
- **What suggestions show.** Both `rooms/suggest` endpoints list shareable rooms in `allRooms` with `sharedWith: [{quizTitle, subjectCode, ownerName, startTime, endTime, seats, stage, needsAgreement, agreement, waitingForYou}]`, and rooms that cannot be shared in `closedRooms: [{roomId, building, floor, roomNumber, reason: FULL | TWO_EXAMS, sharedWith}]`. Suggested plans prefer rooms that need nobody's agreement. The session endpoint adds `approvedRoomIssues: [{roomId, message}]` when a room approved with the quiz can no longer simply be allocated.
- **Approval.** `POST /quizzes/{id}/approve` returns `409` ("Waiting for X to agree to share B-107.", `details[].type = ROOM_SHARE_PENDING`) while any request of this quiz is still `PENDING`. After agreement the admin approves as usual. Reject and room swap still work while waiting. `GET /quizzes` rows carry `waitingForShare: [{ownerName, room}]`; `GET /quizzes/{id}` carries `roomShares` (latest per room/quiz pair, `direction` INCOMING/OUTGOING relative to that quiz).
- **Decline.** The asking quiz returns to `DRAFT` with `roomAdjustmentNote` naming who declined and why, its other pending requests are cancelled, and its faculty gets `ROOM_SHARE_DECLINED`.
- **Changes.** If the asking quiz changes time, rooms or needs more seats while still overlapping, it is asked again; if it no longer overlaps the agreement closes (`ROOM_SHARE_CLOSED`, info only). Fewer students never re-asks. If the owner's quiz is rejected, its session cancelled or rescheduled, the asking quiz keeps the room alone.
- **Allocation.** `exam_session_rooms_no_overlap` was dropped; room overlap between sessions is now a seat-capacity check plus the agreement rule (conflict `ROOM_OVERLAP` otherwise).
- **Seating.** First come, first served: seats used by the other session's plan are skipped. If too few free seats remain, generate returns `409` asking for another room. `GET /seating-plans/{id}` adds `takenByOthers: [{seatId, quizTitle, examSessionId}]`.
- **Seating both classes together.** `GET /exam-sessions/{id}/seating/shared?room_id=` lists the other exams in the room: `{partners: [{examSessionId, sessionName, quizTitles, facultyNames, startTime, endTime, students, planStatus, mode, blockedReason}]}`. `POST /exam-sessions/{id}/seating/together` `{room_id, partner_session_id, strategy: ALTERNATE_SUBJECT | ALTERNATE_BATCH}` (FACULTY of either exam, `202`) seats both classes in one pattern (A, B, A, B) and saves one plan per exam; each faculty still finalizes their own. Not-yet-finalized plans of both are replaced and the other faculty gets `SEATING_ARRANGED_TOGETHER`. If the other exam is already finalized (`mode: AROUND`) its seats never move and only the caller's class is fitted around them. `409` and nothing saved when the caller's plan is finalized, the other exam is not at the seating step, the seats are too few, or the seating changed meanwhile. `GET /seating-plans/{id}` adds `sharedSeating: TOGETHER | AROUND | null`. **Evening out:** with `ALTERNATE_SUBJECT`, when one class is bigger than the room can alternate (more than one of its two chessboard colours), students of both classes first move between the rooms the two exams share, as few as possible, in roll-number order. Only rooms that neither exam has finalized, that no third exam uses and where each exam has one paper take part; every room that changed is seated again in the same transaction and listed in `also_arranged_room_ids`. `GET /seating-plans/{id}` adds `sharedMoves: {in, out} | null` (the exam's own students), and the notification carries `moved_in` / `moved_out`.
- **Invigilator.** One shared invigilator: assigning (or removing) one in a shared room mirrors it to the partner session, so they can mark attendance and report incidents for both. Watching the same room for both exams is not a double booking. Duties carry `quizzes: [{quizId, title, students}]`; cancelling one session sends `INVIGILATOR_REMOVED` with `remaining_sessions`.

| Method | Endpoint | Auth | Notes |
|---|---|---|---|
| GET | `/room-shares` | FACULTY | the caller's requests, INCOMING and OUTGOING, waiting first (max 200) |
| POST | `/room-shares/{id}/accept` | FACULTY (owner of the room's first quiz) | `409` unless `PENDING`; notifies `ROOM_SHARE_ACCEPTED` |
| POST | `/room-shares/{id}/decline` | FACULTY (owner) | `{reason}` required (`422` if blank); see Decline above |

`GET /me/nav-counts` adds `room-shares` (requests waiting for the caller's answer).

## Request More Rooms (during seating)

A faculty owner asks for more rooms after seating has started (session `SEATING_GENERATION` or `READY_FOR_FINALIZATION`) while at least one room's seating is not yet finalized. Only rooms that are free or already agreed can be asked for here; a new sharing request is not started during seating. The session goes **back to the Rooms step** (`ROOM_ALLOCATION`) so seating pauses (`seating/regenerate` and `finalize` return `409`); the asked-for rooms are **locked** (seat holds tagged with the request) if free. An ADMIN approves — possibly **changing the rooms** — or declines; on decline or withdrawal the session returns to its previous status exactly as it was. At most one `PENDING` request per session.

| Method | Endpoint | Auth | Notes |
|---|---|---|---|
| GET | `/exam-sessions/{id}/rooms/extra` | FACULTY (owner) | shortfall for students outside finalized rooms (`studentsToPlace`, `fullSeats`, `seatsNeeded`, `trigger`), the nearest free rooms (same building and floor first, then the nearest floor, then other buildings), `pending`, `latestRejected` |
| POST | `/exam-sessions/{id}/room-requests` | FACULTY (owner) | `{room_ids[], reason (>=10 chars)}`. `409` when not in seating, one is pending, everything is finalized, or a room is already in the session |
| GET | `/room-requests` | ADMIN (all), FACULTY (own) | `status`, `exam_session_id`, cursor; each row carries labels, live availability of the asked rooms, current rooms with `finalized`, `studentsToPlace` |
| GET | `/room-requests/first` | ADMIN | `status`, cursor. First room requests of sessions that were already answered (asked rooms, rooms given, reason when declined), newest first; waiting ones are on `GET /exam-sessions/board` |
| GET | `/room-requests/{id}` | ADMIN, FACULTY (own) | plus `options` (free rooms an admin could swap in) |
| POST | `/room-requests/{id}/cancel` | FACULTY (owner) | withdraw; locks freed |
| POST | `/room-requests/{id}/approve` | ADMIN | `{room_ids?, note?}`. Adds the rooms and **re-splits every student who is not in a finalized room** across the not-finalized rooms plus the new ones (every room keeps a mix of subjects; rooms already in the session are never dropped); records exact membership (`exam_session_room_students`) so finalized rooms keep their students; supersedes the not-finalized rooms' seating plans (they show "not generated yet" and are generated again the normal way); session returns to `SEATING_GENERATION`. `409` when a room is unavailable or seats still do not cover the students |
| POST | `/room-requests/{id}/reject` | ADMIN | `{note}` (required); session returns to its previous status |

Notifications: `ROOM_REQUEST_SUBMITTED` (every admin), `ROOM_REQUEST_APPROVED` / `ROOM_REQUEST_REJECTED` (the requesting faculty). Cancelling a session withdraws a pending request. `POST /exam-sessions/{id}/rooms/allocate` and `.../rooms/reject` refuse (`409`) while such a request is pending.

## Room Allocation

| Method | Endpoint | Auth | Errors |
|---|---|---|---|
| POST | `/exam-sessions/{id}/rooms/allocate` | ADMIN | body `{room_ids[]}` or `{auto: true, candidate_room_ids[]}` for algorithmic best-fit. With 2+ subjects in 2+ rooms, students are split so every room used holds a mix of every subject (rooms loaded in proportion to size, fewest rooms that fit); one subject or one room uses Best-Fit Decreasing | `409` capacity shortfall (EC-011), room conflict (BR-018) |

## Seating

| Method | Endpoint | Auth | Notes |
|---|---|---|---|
| POST | `/exam-sessions/{id}/seating/generate` | ADMIN | body `{room_id, strategy, constraints: {...}}` (same body on `/seating/regenerate`). A room with spare seats is spread out automatically with even gaps. One-subject rooms get a roll-number/batch/staggered-row spread, reported as `fallback_reason: SINGLE_SUBJECT_SPREAD`; **async**, `202 {job_id}`; idempotency-key required (EC-032) |
| GET | `/seating-jobs/{id}` | ADMIN | status + result summary (soft_constraint_score, violations) |
| GET | `/seating-plans/{id}` | ADMIN, FACULTY (invigilating that room), STUDENT (own seat only, via `/students/{id}/schedule`) | full plan; student-facing view is filtered to their own row only |
| POST | `/seating-plans/{id}/finalize` | ADMIN | `409` if HARD violations remain (BR-026) |
| POST | `/seating-plans/{id}/swap` | ADMIN | `{student_a_id, student_b_id}` manual override, audited |

## Invigilation

| Method | Endpoint | Auth | Errors |
|---|---|---|---|
| POST | `/exam-sessions/{id}/invigilators` | ADMIN | `{room_id, faculty_id, role}` | `409` overlap (BR-031). Notifies the assigned faculty (`INVIGILATOR_ASSIGNED`); removing the assignment sends `INVIGILATOR_REMOVED`; cancelling the session sends `INVIGILATOR_REMOVED` (cause `SESSION_CANCELLED`) to every invigilator |
| POST | `/exam-sessions/{id}/invigilators/bulk` | FACULTY (owner) | `{assignments: [{room_id, faculty_id, role}]}` (1–100). **All or nothing**: every room is checked first, then all are written in one transaction; any failure (`404` room not in session, `409` overlap/duplicate, `422` same faculty twice for a room) assigns nothing and the message starts with the room, e.g. "Room B-107: … Nothing was assigned." |
| GET | `/faculty/{id}/invigilation-duties` | self/ADMIN | — |

## Attendance

| Method | Endpoint | Auth | Request | Errors |
|---|---|---|---|---|
| POST | `/exam-sessions/{id}/attendance` | FACULTY (invigilator-of-record) | `{student_id, status, method}` | `409` duplicate (BR-033), `422` session not IN_PROGRESS (BR-032), `404` not assigned |
| PATCH | `/attendance/{id}` | FACULTY/ADMIN | `{status, reason}` | `423 Locked` if reason missing post-lock (BR-035) |
| GET | `/exam-sessions/{id}/attendance` | ADMIN, FACULTY (own room) | paginated | — |
| GET | `/students/{id}/attendance-history` | self/ADMIN | — |

## Incidents

| Method | Endpoint | Auth | Request | Errors |
|---|---|---|---|---|
| POST | `/incidents` | FACULTY | `{exam_session_id, quiz_id?, student_id?, room_id?, seat_id?, incident_type, severity, description, evidence_metadata?}` | `422` missing required fields |
| PATCH | `/incidents/{id}/status` | ADMIN | `{action: INVESTIGATE\|ESCALATE\|RESOLVE\|DISMISS, resolution?, notes?}` | `422` resolution required for RESOLVE/DISMISS |
| GET | `/incidents` | ADMIN (all), FACULTY (own reported) | filters: `status, severity, exam_session_id` | — |
| GET | `/incidents/{id}/history` | ADMIN | — | — |

`POST /incidents/bulk` (FACULTY): the same report for several students — `{exam_session_id, incident_type, severity, description, evidence_metadata?, students: [{student_id, seat_id, quiz_id, room_id?}]}` (1–200). **All or nothing**: every student is checked first (same rules as `POST /incidents`, BR-037), then every incident is written in one transaction, so a failure saves nothing and Submit can be pressed again without duplicates. Errors start with the student's roll number and end "Nothing was reported."

## Notifications

| Method | Endpoint | Auth | Notes |
|---|---|---|---|
| GET | `/me/notifications` | self | paginated, own inbox only |
| PATCH | `/me/notifications/{id}/read` | self | — |
| GET | `/me/nav-counts` | self | sidebar badge numbers, `{ counts: { <key>: n } }`, shaped by role. ADMIN: `quizzes.approval`, `suspension-requests`, `room-requests`, `incidents` (open), `notifications` (unread). FACULTY: `my-quizzes` (rejected), `assignments`, `invigilation-duties`, `incidents` (new outcomes), `notifications`. STUDENT: `notifications`. `assignments`, `invigilation-duties` and `incidents` mean "new since you last opened the page" |
| POST | `/me/nav-seen` | self | `{ key: 'assignments' \| 'invigilation-duties' \| 'incidents' }` → 204; clears that "new" badge. 400 for any other key |

## Reports

| Method | Endpoint | Auth | Notes |
|---|---|---|---|
| POST | `/reports/attendance` | ADMIN | body `{exam_session_id, format}`; **async**, `202 {job_id}` → signed URL delivered via notification |
| POST | `/reports/seating-plan` \| `/reports/incident-report` \| `/reports/room-utilization` | ADMIN | same async pattern |
| GET | `/report-jobs/{id}` | ADMIN | status + download URL when ready |

## Audit

| Method | Endpoint | Auth | Notes |
|---|---|---|---|
| GET | `/audit-logs` | ADMIN | filters: `entity_type, entity_id, actor_id, date_range`; paginated, read-only |

---

## Cross-Cutting Rules

- **Pagination**: cursor-based everywhere (`next_cursor` in response, opaque token) — never offset pagination on tables that can exceed ~10K rows (students, attendance, audit_logs, notifications).
- **Filtering**: bracket syntax `filter[status]=APPROVED&filter[subject_id]=...`, AND-combined.
- **Idempotency**: required on POST for quiz submit/approve/reject, session quiz attach, room allocation, seating generation, attendance create, bulk import, report generation.
- **Validation**: every request body schema-validated at the edge (400/422 on shape errors) AND business-rule-validated in the service layer (409/422 on rule violations) — the two are distinct failure classes and must not be conflated.
- **Authorization**: every endpoint listed above enforces both role-level (RBAC) AND resource-level (ownership/scope) checks server-side; no endpoint relies on the client to have filtered results correctly.
