# Exam-Sync — Exam Session redesign: Google Stitch prompts

How to use: paste **Prompt 0 (context)** first in a new Stitch project, then paste each screen prompt (1–10) one at a time
in the same project so every screen shares the same style. Generate desktop (1440 px) first, then ask Stitch for the
mobile version of screens 6, 7 and 9 (invigilators and students use phones).

---

## Prompt 0 — Product context and design system (paste first)

```
Design a web app called Exam-Sync: a university examination management platform used by Admins, Faculty and Students
(10,000+ students). I am redesigning the "Exam Session" area — everything from creating an exam session until the exam
is completed. It must feel calm, trustworthy and fast: a serious operations tool for exam day, not a playful app.

STYLE
- Font: IBM Plex Sans (UI), IBM Plex Mono (seat numbers, room codes, roll numbers, times).
- Primary accent: restrained teal-blue #2E8AA1 (hover #256F83, dark #20596A, tint #EFF8FA). No purple.
- Neutrals: page background #F7F8F9, cards #FFFFFF, hairline border #DDE1E6, text #181B21, muted text #545C68.
- Status colors (soft background / border / text): success #EAF6EE/#A9D9B8/#1E6B3A, warning #FDF3E2/#F0CD8C/#8A5A10,
  danger #FBEAEA/#E8A9A9/#9C2626, info #E9F2FA/#A8CBE8/#1E5A92, neutral #F0F1F3/#C9CED5/#4B525C.
- Radius: 4px chips, 6px inputs/buttons, 8px cards and modals. Shadows almost invisible (hairline + 1px soft shadow);
  only modals/popovers get a real shadow.
- Dense but breathable: 14px body text, 13px table text, 36px controls, 44px tap targets on mobile.
- Layout: left sidebar navigation (Admin: full; Faculty: lighter), top bar with notifications bell and user menu.
- Every data area has a loading skeleton, an empty state with one clear next action, and an inline error with retry.
- Accessible: WCAG AA contrast, never rely on color alone (icons + text in every status chip), visible focus rings.

ROLES
- Faculty: creates the exam session for their own approved quizzes, builds the roster, requests rooms, generates
  seating, invigilates and marks attendance, reports incidents.
- Admin: oversees all sessions, approves/rejects room requests and suspension requests, can assign invigilators,
  sees everything read-only plus approvals.
- Student: sees their own exam schedule: date, time, room, seat (only once seating is final), attendance afterwards.

EXAM SESSION LIFECYCLE (show as a stepper everywhere)
Draft → Assigning Students → Room Allocation → Seating Generation → Ready for Finalization → Finalized → Notified →
In Progress → Completed. Side states: Cancelled, Suspended (admin-approved), Suspension pending.

KEY CONCEPTS
- A session has a name, date, start and end time, and one or more APPROVED quizzes (a quiz = one subject's paper,
  e.g. "DBMS Mid-Term"). Several faculty's quizzes can share one session and one room (a "shared room": two or more
  subjects seated in one grid, alternated to reduce cheating).
- Roster = the students who sit the exam; added by section/batch or individually. A student can be "Detained"
  (barred from sitting, with a reason) — they stay on the roster greyed out.
- Rooms: faculty requests rooms (the system suggests rooms with enough free capacity at that time); admin approves or
  sends back with a reason. A faculty can nominate a backup room.
- Seating: generated per room with a strategy: Sequential, Randomized, Alternate Subject, Alternate Batch,
  Subject+Batch Mix, Anti-Cheating; option "leave alternate columns empty". Result has hard-constraint violations
  (block finalizing) and soft-constraint violations with a score (0–100). Plans go Draft → Validated → Finalized.
- Conflict check: finds students with overlapping exams, double-booked rooms or invigilators.
- Invigilators: faculty assigned per room.
- Attendance per student: Present, Absent, Late, Excused, Medical, Other. Marked by seat on exam day; after the exam
  the record is locked and changes need a written reason.
- Incidents: type (Cheating suspicion, Unauthorized material, Misconduct, Missing, Late, Medical, Seating, Technical,
  Room, Identity, Paper, Other), severity (Low, Medium, High, Critical), status (Open, Under review, Resolved,
  Dismissed, Escalated), linked to a student and seat.
```

---

## Prompt 1 — Exam Sessions list (Faculty and Admin)

```
Screen: "Exam Sessions" list page, desktop 1440px, Exam-Sync style from before.
- Page header: title "Exam Sessions", subtitle "Plan, seat and run your exams", primary button "New exam session".
- Summary strip of 4 small cards: "Today" (count, with next start time), "Needs action" (waiting on you: rooms to
  request, seating to generate, attendance to mark), "Waiting on admin" (room requests / suspensions pending),
  "Completed this month".
- Tabs: Upcoming | Today | Needs action | Completed | Cancelled. Search box, filters (date range, status, subject).
- Table rows: session name + quiz subjects as chips, date and time (mono), rooms count, students count,
  status chip with icon, a slim 9-step progress bar, and a "Next step" cell telling exactly what to do
  (e.g. "Request rooms", "Generate seating", "Mark attendance") as a link. Row hover shows quick actions.
- Admin variant: extra "Faculty" column and a yellow "Pending your approval" badge on rows with room or suspension
  requests.
- Empty state: illustration-free, text "No exam sessions yet" + "Create your first exam session" button.
```

## Prompt 2 — Create exam session (Faculty wizard)

```
Screen: "New exam session" — a focused 3-step form in a centered 720px column with a step indicator on top:
1 Details · 2 Quizzes · 3 Review.
Step 1 Details: Name (placeholder "B.Tech CSE Sem 5 – Mid-Term"), Date picker, Start time, End time (show computed
duration "2 h 0 min"), optional Description. Inline validation: end after start, date not in the past.
Step 2 Quizzes: list of my APPROVED quizzes as selectable cards (title, subject code, batch/section, duration,
total marks, number of enrolled students). Quizzes already scheduled are shown disabled with "Already scheduled in
<session>". If none: empty state "No approved quizzes yet — submit a quiz for admin approval".
Warn inline if a quiz's duration is longer than the session window.
Step 3 Review: summary card, "Run conflict check" result (green "No conflicts" or a list of clashing students
and sessions), button "Create session". Secondary: Back, Cancel.
Show the right side panel on desktop: "What happens next" — the 9 lifecycle steps with the first highlighted.
```

## Prompt 3 — Exam session detail: the command centre (most important screen)

```
Screen: Exam session detail page for one session, desktop 1440px. This page replaces a long stack of cards with a
guided workspace.
HEADER: breadcrumb "Exam Sessions / Mid-Term CSE Sem 5"; session name; chips for date, time range (mono), status;
buttons on the right: "Check conflicts" (secondary), "Reschedule" (secondary, only in Draft), overflow menu with
"Request suspension" (destructive). If a suspension is pending, show a full-width warning banner
"Suspension requested — waiting for admin" with the reason.
STEPPER: horizontal 9-step lifecycle with completed steps ticked, current step highlighted, future steps grey.
Under it a "Next step" callout card with one sentence and one primary button, e.g. "3 rooms approved. Generate
seating for 182 students." [Generate seating]. When ready: "Everything is ready. You can start the exam from
9:45 (15 min before)." [Start exam] (disabled with tooltip until then).
LAYOUT: left vertical section nav (sticky) with counts and status dots: Overview, Quizzes (2), Roster (182),
Rooms (3), Seating (3 plans), Invigilators (3/3), Attendance, Incidents (1). Right: the selected section.
OVERVIEW section: 4 KPI tiles (Students 182 · Seats available 240 · Rooms 3 · Invigilators 3/3), a checklist of
readiness items with ticks (Quizzes attached, Roster complete, Rooms approved, Seating finalized for all rooms,
Invigilator per room, Students notified), and an activity timeline (who did what, when).
Show it in the "Seating Generation" state with one room still unseated.
```

## Prompt 4 — Roster section

```
Screen: Roster section of the exam session detail page.
- Toolbar: search by name/roll number, filter chips (All 182 · Active 179 · Detained 3), buttons "Add students"
  and "Export CSV".
- Table: checkbox, roll number (mono), student name, batch/section, quiz/subject chip, room + seat (mono, "—" until
  seated), status chip (Active / Detained with reason tooltip), row menu (Detain, Remove).
- Bulk action bar appears when rows are selected: "Detain selected", "Remove from roster".
- "Add students" opens a right-side drawer: pick sections (multi-select with student counts), preview list with
  "Select all on this page", already-in-roster students disabled, optional "Involve specific students" search,
  footer "Add 64 students".
- Detain dialog: reason select (Attendance shortage, Fee dues, Disciplinary, Other) + note; explains "Seat will be
  cleared; the student stays busy for clash checks."
- Include a result toast "Added 64 students · 2 skipped (already scheduled at this time)".
```

## Prompt 5 — Rooms section (request, admin approval, shared rooms)

```
Screen: Rooms section of the exam session detail page, shown in two states side by side.
State A (Faculty, before request): capacity meter "182 students need seats · 0 of 182 covered". Suggested rooms list
as cards: room code (mono) + building/floor, capacity, free seats at this time, "Shared with: OS Mid-Term (40 seats
used)" if another session already uses it, a checkbox. Live total updates the meter (turns green when covered).
Optional "Backup room" select. Primary "Send request to admin". Warning if capacity is short:
"Not enough available room capacity — 22 students uncovered".
State B (Admin approval): "Pending your approval" card with requester, requested rooms, capacity vs students,
any conflicts; buttons "Approve allocation" and "Send back" (opens dialog requiring a reason).
Also show the faculty-side banners: "Room request pending admin approval" (info) and "Room request sent back by
admin: <reason>" (warning) with "Edit and resend".
After approval: allocated rooms as cards with capacity bar, invigilator avatar, seating status chip, and
"Request more rooms" link.
```

## Prompt 6 — Seating section and seat map

```
Screen: Seating section. Top: strategy picker as segmented cards with a one-line explanation each (Sequential,
Randomized, Alternate subject, Alternate batch, Subject + batch mix, Anti-cheating), toggle "Leave alternate
columns empty", button "Generate seating for all rooms".
Per-room tabs (LT-101, LT-102, Lab-3) each with a status chip (Draft / Validated / Failed / Finalized).
Main area: seat map grid of the room as seen from the front (a "Front / Board" bar on top), rows labelled A, B, C,
columns numbered. Each seat is a small rounded tile showing seat code (mono) and roll number; color-coded by subject
with a legend (DBMS = teal, OS = amber) — also a subject letter in the tile for color-blind users. Empty seats are
dotted outlines; detained students are not seated. Hover a seat: popover with student name, roll, subject, batch.
Right panel: "Validation" — hard-constraint violations in red (block finalizing) and soft-constraint violations
in amber with a score ring "Soft constraint score 92/100". Buttons: "Regenerate" (with new strategy), "Print seating
plan", primary "Finalize seating" (confirmation: "Finalize seating for all validated rooms? Students will see their
seat."). Finalized plans show a lock icon and "Change requires a reason".
Error state example: "Seating cannot be generated — room LT-102 has 40 seats for 46 students" with "Request more rooms".
```

## Prompt 7 — Invigilators section

```
Screen: Invigilators section. One row per allocated room: room code, capacity, assigned invigilator(s) as avatar +
name + department, role (Chief / Assistant), and status "Notified". Unassigned rooms show a dashed slot "Assign
invigilator". "Assign" opens a searchable faculty picker that shows availability at this time (available / busy in
another exam — disabled with reason). Admin sees "Bulk assign invigilators" which auto-fills free faculty and shows
a result summary ("3 assigned · 1 failed: no free faculty in CSE dept"). Remove asks for confirmation.
Header metric: "Invigilators 2 / 3 rooms covered" with a warning chip until complete.
```

## Prompt 8 — Exam day: start exam and live monitor (Faculty / Admin)

```
Screen: Exam day live view of a session in "In Progress" state, desktop.
Top bar: big countdown "Ends in 01:12:40", session time range, status chip "In progress", button "Complete exam"
(enabled after end time; confirmation dialog explains attendance will lock).
Before start (variant): "Start exam" button with "Available from 9:45" and a pre-start checklist.
Grid of room cards (one per room): room code, invigilator, attendance progress bar "Present 38 · Absent 2 · Late 1 ·
Unmarked 4 / 45", incident count badge, button "Open room". Totals row above: Present / Absent / Late / Unmarked
across all rooms. Side panel: live incident feed (severity chip, type, student, seat, time, reporter) and
"Report incident" button.
```

## Prompt 9 — Attendance marking for one room (mobile-first, used by invigilators)

```
Screen: Attendance for room LT-101, MOBILE 390px first, then tablet.
Sticky header: room code, session name, counts "Present 38 · Absent 2 · Late 1 · Unmarked 4", search by roll/name.
Toggle between "Seat map" and "List".
Seat map mode: the room grid; tap a seat to cycle Present → Absent → Late; long-press opens a sheet with all
statuses (Present, Absent, Late, Excused, Medical, Other + note) and "Report incident for this student".
Seat tiles colored by attendance status with an icon (✓, ✕, clock).
List mode: rows with seat (mono), roll, name, photo placeholder, and three large tap buttons P / A / L.
Bottom sticky action bar: "Mark all unmarked as Present" (confirmation) and a saving indicator ("Saved · 2s ago",
offline-safe queued state).
Locked state after completion: banner "This record is locked" — editing a status opens a dialog requiring
"Reason for change (required — record is locked)".
```

## Prompt 10 — Report incident and incidents section

```
Screen A (mobile 390px): "Report incident" bottom sheet / page. Fields: student (prefilled when opened from a seat,
shows seat highlighted on a mini seat map), Incident type as a grid of icon chips (Cheating suspicion,
Unauthorized material, Misconduct, Missing, Late, Medical, Seating, Technical, Room, Identity, Paper, Other),
Severity as a 4-step segmented control (Low, Medium, High, Critical — Critical in red), Description textarea,
time (auto, editable). Submit button "Report incident".
Screen B (desktop): Incidents section of the session: table with severity chip, type, student + seat, room,
reported by, time, status chip (Open, Under review, Resolved, Dismissed, Escalated). Clicking opens a side drawer
with details, seat highlight, status history timeline, and admin actions (Review, Resolve, Dismiss, Escalate with
note).
```

## Prompt 11 — Completed session summary and student view

```
Screen A: Completed exam session summary (desktop). Status "Completed" with completion time. KPI tiles: Present %,
Absent, Late, Incidents (by severity), Rooms used. Per-room attendance table, incident list, buttons "Download
attendance report (CSV/PDF)" and "Print seating plans". Activity timeline from creation to completion. Everything
read-only with a lock icon; edits need a reason.
Screen B (student, mobile 390px): "My exams" — a hero card for the NEXT exam: subject, date, countdown, time,
room (large, mono) and seat (large, mono) with "Seat assigned" chip, or "Seat will appear once seating is finalized"
if not yet; instructions (arrive 15 min early, bring ID). Below: upcoming list and past exams with attendance chip
(Present / Absent / Late). Notification list at the bottom.
```
