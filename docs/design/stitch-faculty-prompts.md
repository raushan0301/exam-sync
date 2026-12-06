# Stitch prompts: remaining Faculty pages (screens 15–23)

The exam-session redesign (screens 01–14, `stitch-exam-session-prompts.md`) covered these faculty pages:
`/faculty/exam-sessions` (list, new, detail and every section), the attendance page, and Report Incident.
The pages below still use the old look. Paste **Prompt 0** first in the same Stitch project so the new screens share the
same style, then one prompt per screen.

Save the results as `docs/design/stitch/15-faculty-dashboard.png` … `23-notifications.png`.

---

## Prompt 0 — Context for the rest of the Faculty area (paste first)

```
Continue the Exam-Sync design (university examination management platform). Use exactly the same design system as the
Exam Session screens already designed: IBM Plex Sans / IBM Plex Mono, primary teal-blue #2E8AA1 (hover #256F83, dark
#20596A, tint #EFF8FA), page #F7F8F9, cards #FFFFFF, hairline border #DDE1E6, text #181B21, muted #545C68, soft status
chips (success #EAF6EE/#1E6B3A, warning #FDF3E2/#8A5A10, danger #FBEAEA/#9C2626, info #E9F2FA/#1E5A92, neutral
#F0F1F3/#4B525C) always with an icon + text, radius 4/6/8px, almost invisible shadows, 14px body, 13px tables, 36px
controls, 44px tap targets on mobile. Loading skeletons, empty states with one clear next action, inline errors with
retry. WCAG AA.

These screens are the rest of the FACULTY area. Faculty left sidebar, in this order: Dashboard, My Quizzes,
My Assignments, Room Share Requests, Exam Sessions, My Invigilation Duties, Incidents (My Incidents, Report Incident),
Notifications. Unread counts appear as small badges on the sidebar items. Top bar: notifications bell with count, user
menu showing the faculty's email.

Facts to respect:
- A faculty member is assigned to teach subjects to batches (assignment = subject + batch + academic year + semester +
  role such as Primary or Co-faculty). They can only create quizzes for those.
- Quiz lifecycle: Draft → Submitted → Approved or Rejected (with the admin's reason; can be edited and resubmitted).
  An approved quiz can be Suspended if its exam session is suspended. Only approved quizzes go into exam sessions.
- Attendance is Present / Absent only.
- Room share request: another faculty asks to seat their subject in a room you already have for an overlapping time
  (or you ask them). The owner agrees or declines with a reason. States: Waiting, Agreed, Declined, Closed.
- Invigilation duty: a faculty assigned to supervise one room of one exam session (role Lead or Assistant).
- Incidents: type, severity (Low, Medium, High, Critical), status (Open, Under review, Resolved, Dismissed, Escalated),
  linked to an exam session, room, student and seat.
```

---

## Prompt 15 — Faculty dashboard (home)

```
Design the Faculty Dashboard, desktop 1440 wide (also show a 390px mobile version).
Header: "Good morning, Dr. Sharma" (falls back to the email) with today's date.
Top: a "Today" strip — if the faculty has an exam or invigilation duty today, a prominent card per item: session name,
time range (mono), room code (mono, large), role ("Invigilating · Lead" or "Your quiz"), and a primary button
("Open live monitor" / "Mark attendance"). If nothing today: a quiet line "Nothing scheduled today · next: DBMS
Mid-Term on Mon 21 Dec".
Row of 4 KPI tiles: Quizzes awaiting admin (Submitted), Quizzes needing changes (Rejected, danger tone), Sessions
waiting on you (rooms, seating, attendance), Open incidents you reported.
Two columns below:
- Left (wide): "Needs your attention" — a to-do list where each row is one concrete action with a link: "Resubmit
  'OS Quiz 2' — rejected: question paper missing", "Respond to room share request from Dr. Rao (A-101, 21 Dec)",
  "Generate seating for CN End-Term (2 rooms)", "Assign invigilators for DBMS Mid-Term". Empty: "You're all caught up".
- Left, below: "Upcoming" — next 5 exam sessions and invigilation duties in date order, each a compact row with date
  block, name, time, rooms, status chip.
- Right (narrow): "My quizzes by status" as a small segmented bar + counts (Draft, Submitted, Approved, Rejected,
  Suspended), and "Recent notifications" (5 items, unread dot, "View all").
Show the loaded state; include a small inset of the empty state for a brand-new faculty ("Create your first quiz").
```

## Prompt 16 — My Quizzes (list)

```
Design "My Quizzes", desktop 1440 wide.
Header: title, subtitle "Create quizzes for the subjects you teach and send them for approval", primary button
"+ New quiz".
Status tabs with counts: All, Draft, Submitted, Approved, Rejected, Suspended. Search box ("Search quizzes or subject
codes") and filters: Academic year, Semester, Subject.
Table (13px): Title (bold) with exam type below (Mid-Term / End-Term / Quiz); Subject (code mono + name); Year /
Semester; Exam session (linked session name + date, or "Not in a session" muted, for approved quizzes); Status chip
(Draft neutral, Submitted info, Approved success, Rejected danger, Suspended warning); Updated (relative time); row
action menu (Edit, Submit for approval, Duplicate, Delete draft).
Rejected rows show the admin's reason as a second line in danger text with a "Fix and resubmit" link.
Cursor pagination at the bottom ("Showing 1–25 · Next").
Also show: empty state ("No quizzes yet — create one for a subject you teach") and a filtered-empty state.
```

## Prompt 17 — New / edit quiz

```
Design the "New quiz" form, desktop 1440 wide with a centred 720px form column and a sticky right summary card
(collapses below the form on mobile; also show 390px mobile).
Sections (each a card with a heading):
1. Subject — searchable select limited to the faculty's assigned subjects, showing "CS301 · Database Management Systems
   · Batch 2023-A · Sem 5"; Academic year and Semester fill from the chosen assignment (read-only chips).
2. Details — Title, Exam type (segmented: Quiz / Mid-Term / End-Term / Practical), Duration (minutes), Number of
   students (with helper "Enrolled in this subject: 68").
3. Preferred schedule — Preferred date, Preferred time; helper text "Admin may change this when building the exam
   session".
4. Instructions — multi-line text with character count.
Right summary card: what will be submitted, a checklist of required fields (ticks), and the two actions: secondary
"Save draft", primary "Submit for approval". Inline validation errors under fields and an error summary at the top
when submit fails.
Also show the edit state of a Rejected quiz: a danger banner at the top quoting the admin's rejection reason, reviewer
and date, with the button "Resubmit for approval".
```

## Prompt 18 — Quiz detail

```
Design the Quiz detail page for a faculty, desktop 1440 wide.
Header: breadcrumb My Quizzes › title; title; chips for subject code, exam type, duration, status. Actions depend on
status: Draft → "Edit" + primary "Submit for approval"; Rejected → primary "Edit and resubmit"; Approved → "Create exam
session with this quiz" (primary) or a link to its session.
Banners: Rejected — danger banner with reason; Suspended — warning banner "This quiz's exam session was suspended"
with the admin's note.
Main column:
- "Details" card: subject, academic year, semester, students, preferred date/time, instructions.
- "Exam session" card: the session it belongs to (name, date, time, status stepper mini-view), or an empty state.
- "Rooms": room suggestion (rooms with enough free capacity at the preferred time, capacity bars), final allocated
  rooms (room code mono, building, floor, seats used / capacity), and "Shared rooms" — which other subject shares the
  room and with which faculty, with share status chip.
Right column: "Approval history" timeline (Created, Submitted, Rejected with reason, Resubmitted, Approved — actor,
date-time, note), newest first.
```

## Prompt 19 — My Assignments (subjects I teach)

```
Design "My Assignments", desktop 1440 wide: what the faculty is assigned to teach (set by the admin, read-only here).
Header: title, subtitle "Subjects and batches you teach. You can create quizzes for these."
Filters: Academic year (default current), Semester. A small "New since your last visit" highlight on recently added rows.
Show the current term as cards grouped by subject: each card = subject code (mono) + name, then one row per batch
(batch name, student count, role chip Primary / Co-faculty, status chip Active / Ended) and a quick action "New quiz
for this batch".
Below: "History" — a compact table of past terms (Subject, Batch, Role, Academic year, Semester, Status).
Empty state: "No subjects assigned yet — your admin assigns subjects and batches."
```

## Prompt 20 — Room Share Requests

```
Design "Room Share Requests", desktop 1440 wide (also 390px mobile).
Explain at the top in one line: "Faculty can seat two subjects in one room when their exams overlap. Agree or decline
requests for your rooms."
Two sections as tabs or stacked: "Asking to share your rooms" (incoming) and "Your requests to share" (outgoing), each
with a count and status filter (Waiting, Agreed, Declined, Closed).
Each request is a card: requesting faculty name, their subject + quiz, their session name, date, time; YOUR room code
(mono, large) with capacity and how many seats are already used by your students vs. how many they need, an
"overlap" pill showing the overlapping time window; status chip.
Incoming Waiting cards have actions: primary "Agree to share", secondary "Decline" (opens a modal requiring a reason).
Agreed cards note "Seats are first come, first served when seating is generated." Declined cards show the reason.
Empty state for each section.
```

## Prompt 21 — My Invigilation Duties

```
Design "My Invigilation Duties", desktop 1440 wide (also 390px mobile — faculty often check this on their phone).
Header: title, subtitle "Rooms you are supervising."
Top: next duty highlighted as a large card: date, time range (mono), countdown ("In 2 days"), exam session name,
subjects in the room, ROOM code very large (mono) with building and floor, role chip (Lead / Assistant), co-invigilators,
number of students seated, and a primary button that changes with timing: "View seating" before the day, "Mark
attendance" once the exam has started, "Attendance locked" after.
Below: "Upcoming" list (compact cards: date block, session, time, room, role, status chip Assigned / In progress).
Then "History" table: Date, Time, Exam session, Room, Role, Status (Completed / Cancelled), Attendance summary
("62 present · 4 absent").
Empty state: "No invigilation duties assigned."
```

## Prompt 22 — My Incidents (list + detail)

```
Design "My Reported Incidents", desktop 1440 wide.
Header: title, primary button "Report incident".
KPI chips row: Open, Under review, Escalated, Resolved this month.
Filters: status, severity, exam session, search.
Table: Severity (chip with icon, Critical/High/Medium/Low), Type, Student (name + roll number mono), Exam session + room
+ seat (mono), Reported (date-time), Status chip, short description (truncated).
Clicking a row opens a right-side detail drawer (560px): type, severity, status, full description, the student and seat
highlighted on a small room seat map, reported by/at, a status timeline (Open → Under review → Resolved, with admin
notes), and attachments. Faculty can add a follow-up note; they cannot change status.
Empty state: "No incidents reported — incidents you report during an exam appear here."
```

## Prompt 23 — Notifications inbox

```
Design the Notifications inbox for faculty, desktop 1440 wide (also 390px mobile).
Header: title, "Mark all as read" button. Filter tabs: All, Unread, Quizzes, Exam sessions, Rooms, Invigilation,
Incidents.
List grouped by day (Today, Yesterday, Earlier this week). Each item: category icon in a tinted circle, title in bold
when unread with an unread dot, one-line body ("Admin rejected 'OS Quiz 2': question paper missing"), relative time,
and a link action ("Open quiz", "Review request", "View seating"). Hover shows "Mark as read".
Load more at the bottom. Empty state: "You're all caught up."
Also show the notifications bell dropdown in the top bar: the latest 5, unread count, "View all".
```
