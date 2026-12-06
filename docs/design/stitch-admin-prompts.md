# Stitch prompts: Admin pages (screens 31–45)

The admin area is the last one not redesigned. Exam session pages (list + detail, screens 01–13) are already done and
shared with faculty, and the notifications inbox (23) is shared too — so they are NOT in this file.

Paste **Prompt 0** first in the same Stitch project so the screens share the style, then one prompt per screen.
Save results as `docs/design/stitch/31-admin-dashboard.png` … `45-system-health.png` (add `-tablet` if you also
generate the 1024px version).

| # | Screen | Today |
|---|---|---|
| 31 | Admin dashboard | 4 count tiles + incidents-by-severity list |
| 32 | Quiz approval queue + review | plain list; approve/reject on the quiz page |
| 33 | All quizzes | plain table with a status filter |
| 34 | Room requests | table + drawer |
| 35 | Suspension requests | table + drawer |
| 36 | Rooms | table + create/edit modal |
| 37 | Room detail (seat layout + blackout blocks) | basic grid + list |
| 38 | Incidents (all sessions) | table + drawer |
| 39 | Students (+ bulk CSV import) | table + modal |
| 40 | Faculty and teaching assignments | two separate pages |
| 41 | Enrollments | picker form |
| 42 | Academic structure (departments, programs, batches, subjects) | four separate table pages |
| 43 | Reports | one small form |
| 44 | Audit log | table + drawer |
| 45 | System health | two status rows |

---

## Prompt 0 — Context for the Admin area (paste first)

```
Continue the Exam-Sync design (university examination management platform). Use exactly the same design system as the
Exam Session, Faculty and Student screens already designed: IBM Plex Sans / IBM Plex Mono, primary teal-blue #2E8AA1
(hover #256F83, dark #20596A, tint #EFF8FA), page #F7F8F9, cards #FFFFFF, hairline border #DDE1E6, text #181B21, muted
#545C68, soft status chips (success #EAF6EE/#1E6B3A, warning #FDF3E2/#8A5A10, danger #FBEAEA/#9C2626, info
#E9F2FA/#1E5A92, neutral #F0F1F3/#4B525C) always with an icon + text, radius 4/6/8px, almost invisible shadows, 14px
body, 36px controls, dense but calm data tables (row height 44px, sticky header, zebra off, hover tint), loading
skeletons, empty states with one clear next action, inline errors with retry, WCAG AA.

These screens are the ADMIN area (the exam cell). Design DESKTOP FIRST at 1440px (admins work at a desk), and keep
every screen usable at 1024px. Shell: top bar (app name, global search box "Search students, quizzes, rooms…",
notifications bell with unread count, avatar menu) and a left sidebar with grouped, collapsible sections and red count
badges:
  Dashboard
  Academic structure ▸ Departments, Programs, Batches, Subjects
  People ▸ Students, Faculty, Enrollments, Teaching assignments
  Quizzes ▸ All quizzes, Approval queue (badge)
  Exam sessions
  Requests ▸ Room requests (badge), Suspension requests (badge)
  Rooms
  Incidents (badge)
  Reports, Audit log, System health

Facts to respect:
- Faculty create quizzes and run exam sessions; the ADMIN approves/rejects quizzes, approves extra-room requests and
  suspension (cancel) requests, triages incidents, manages master data, rooms and people, and downloads reports. The
  admin does NOT create exam sessions.
- Quiz statuses: Draft, Submitted (waiting for approval), Approved, Rejected (with a reason), Suspended.
- Master data is never hard-deleted: rows are Deactivated / Reactivated (status Active / Inactive).
- Students and enrollments can be imported in bulk from CSV, with a per-row result (created / skipped / failed + reason).
- Rooms have a building, room number like A-101, floor, rows × columns seat grid, capacity, status Active /
  Maintenance / Inactive; single seats can be marked inactive or accessible.
- Incident severity Low / Medium / High / Critical; status Open, Under review, Escalated, Resolved, Dismissed.
- Reports are per exam session: Attendance, Seating plan, Incidents, Room utilisation — CSV or Excel, generated in
  the background then downloaded.
- Attendance is Present / Absent only. No marks or grades anywhere.
- Example data: Thapar Institute, departments CSE / ECE / Mechanical, program "B.E. CSE", batch "2024 · 3C1-3C12",
  subjects CS301 Database Management Systems, CS302 Operating Systems, CS304 Computer Networks.
```

---

## Prompt 31 — Admin dashboard

```
Design the Admin dashboard, 1440px.
Header: "Good morning, Exam cell" + today's date; right side a secondary button "Download reports".
Row 1 — four action tiles (each a card with a big number, a short label, a trend/age hint and a "Review" link):
Quizzes waiting for approval (12 · oldest 3 days), Room requests (2), Suspension requests (1), Open incidents (5 ·
1 critical in red).
Row 2 — left (wide): "Today's exams" table: time, session name, subjects (code chips), rooms, students, status chip
(Ready / In progress / Completed), live attendance bar "182 / 240 present" for in-progress ones; row opens the session.
Right: "Needs your attention" feed — newest first, mixed items with icons (quiz submitted by Dr. Priya Nair, extra room
requested for CN End-Term, critical incident in A-101) each with a one-click action.
Row 3 — left: "This week" exam calendar strip (Mon–Sun, number of sessions per day, busiest day highlighted). Middle:
"Open incidents by severity" small horizontal bars. Right: "Rooms in use today" 14 / 32 with a meter and the top 3
busiest buildings.
Empty states: "Nothing waiting for you" with a check icon for the attention feed; "No exams today" for the table.
```

## Prompt 32 — Quiz approval queue + review

```
Design the Quiz approval queue, 1440px, as a two-pane review screen.
Left pane (420px): header "Approval queue" with count chip "12 waiting", sort (Oldest first / Exam date soonest),
filter chips by department, search. List of cards: subject code chip + quiz title, faculty name, batches ("3C1-3C12"),
preferred date/time in mono, students count, "submitted 2 days ago" (amber after 2 days, red after 5).
Right pane: the selected quiz in full — title, status chip "Submitted", subject, faculty with avatar, type (Mid-term /
End-term / Quiz / Practical), duration, students, batches, preferred slot, preferred room(s) with capacity, backup room,
instructions text, and a "Checks" box with green/amber/red lines (Room capacity OK, No student clash at preferred
slot, Faculty has another quiz at 10:00 — warning). Approval history timeline (Submitted → Rejected "Duration too long"
→ Resubmitted).
Sticky footer actions: secondary "Reject…", primary "Approve". Reject opens a dialog with a required reason textarea
and quick-reason chips (Wrong batch, Clashes with another exam, Room too small, Incomplete details).
After approving, the next quiz opens automatically and a toast "Approved — Dr. Nair notified" shows with Undo for 5 s.
Empty state: "All caught up — no quizzes waiting".
```

## Prompt 33 — All quizzes

```
Design "All quizzes", 1440px.
Status tabs with counts: All, Draft, Submitted, Approved, Rejected, Suspended. Filters: search (title / subject /
faculty), department, subject, faculty, date range. Table: subject code chip + title, faculty, batches, type, exam
date/time (mono, or "Not scheduled"), students, status chip, exam session link if attached, last updated. Row click
opens the quiz page. Bulk bar is NOT needed. Right-aligned "Export CSV".
Show a loading skeleton row set and an empty state "No quizzes match these filters — Clear filters".
```

## Prompt 34 — Room requests

```
Design the Room requests queue, 1440px. Faculty ask for more rooms when their students don't fit during seating.
Tabs: Pending (2), Approved, Declined, Withdrawn, All. Table: exam session + date/time, faculty, students to place vs
usable seats ("240 students · 198 seats · needs 42"), rooms asked for (room chips with capacity), requested ago,
status chip.
Clicking a row opens a right drawer (520px): request summary, a capacity bar (current rooms + requested rooms vs
students), each requested room as a card (A-104 · 48 seats · free at this time ✓ / clashes with "OS Quiz 2" ✗),
faculty's note, and an info box "Approving adds these rooms and re-splits students of rooms that are not finalized yet".
Footer: "Decline…" (needs a reason) and primary "Approve and add rooms". Also allow ticking only some of the rooms.
```

## Prompt 35 — Suspension requests

```
Design the Suspension requests queue, 1440px. A faculty asks to cancel an exam session (e.g. power outage, paper leak).
Tabs: Pending, Approved, Rejected, Withdrawn, All. Table: session name + date/time, faculty, reason (one line), affected
students / rooms / invigilators counts, requested ago, status chip.
Drawer: full reason, session facts, "What approving does" warning box (danger tone): "Cancels the session, frees all
rooms, releases invigilators and notifies 240 students and 6 invigilators." List of who will be notified (collapsed).
Footer: "Reject…" with a required reason, and danger button "Approve and cancel session" with a confirm step that
asks to type the session name.
```

## Prompt 36 — Rooms

```
Design the Rooms page, 1440px.
Header: title, "1,248 seats in 32 rooms", buttons "Import CSV" and primary "Add room".
Toggle Table / Cards. Filters: building, floor, status (Active / Maintenance / Inactive), min capacity, "Has accessible
seats". Table: room number (mono, large), building, floor, capacity, layout "6 × 8", accessible seats count, status
chip, "In use today" chip with the session name, ⋯ menu (Edit, Set maintenance, Deactivate).
Cards view: grouped by building, each room card shows a tiny seat-grid thumbnail, capacity and today's usage.
Add/Edit room modal: building, room number, floor, rows, columns (live seat-grid preview and computed capacity; rows
and columns are locked after creation with a note why), status.
```

## Prompt 37 — Room detail

```
Design the Room detail page for room A-101, 1440px.
Header: back link "Rooms", room number large mono, building · floor, status chip, actions Edit / Set maintenance.
KPI strip: capacity 48, active seats 46, accessible 2, exams this month 9.
Main: an editable seat map (6 rows × 8 columns, "FRONT / BOARD" bar on top, door marked): seats as tiles with their
label (A1…F8); inactive seats greyed with a strike icon; accessible seats with a wheelchair icon. Clicking a seat opens
a small popover with two switches (Active, Accessible). Legend below.
Right column: "Blackout times" — list of blocks (date, time range, reason: Maintenance / Reserved by another
department) with "Add blackout" form; and "Upcoming exams in this room" list with session, date/time, seats used.
```

## Prompt 38 — Incidents (all sessions)

```
Design the admin Incidents triage page, 1440px — matches the faculty "My reported incidents" screen but for every
session and with actions.
KPI chips (clickable filters): Open 5, Under review 3, Escalated 1, Critical 1, Resolved this week 12.
Filters: search, status, severity, session, date range, reported by. Table: severity chip, type with icon (Cheating
suspicion, Unauthorized material, Mobile phone, Misconduct, Medical, Identity issue, Seating issue, Technical, Room
issue, Other), student roll + name, session, room · seat (mono), reported by, time ago, status chip.
Selecting a row opens a side detail panel (480px): description, student/seat card with a mini seat map highlighting
the seat, evidence attachments, status timeline, internal note box, and actions Review / Escalate / Resolve / Dismiss
(Resolve and Dismiss need a resolution note). Critical incidents pinned to the top with a red left border.
```

## Prompt 39 — Students (+ bulk import)

```
Design the Students page, 1440px.
Header: "Students · 10,482", buttons "Import CSV" and primary "Add student".
Filters: search (name / roll no / email), department, program, batch, status. Table: roll number (mono), name with
initials avatar, email, program, batch "2024 · 3C12", subjects enrolled count, status chip, ⋯ (Edit, Reset password,
Deactivate). Server pagination "1–50 of 10,482".
Row click opens a right drawer: profile, login status ("Has not signed in yet — temporary password"), enrolled subjects
this semester, upcoming exams with seat, past attendance summary (Present 11 · Absent 1), and "Reset password".
Bulk import as a 3-step modal: 1) Upload — drag-and-drop CSV, "Download template", required columns listed;
2) Check — preview table with per-row validation (valid ✓ / error ✗ with reason like "Duplicate roll number",
"Unknown batch"), counts "1,204 ready · 6 with errors", option "Skip rows with errors";
3) Result — created / skipped / failed counts and "Download error report".
```

## Prompt 40 — Faculty and teaching assignments

```
Design the Faculty page, 1440px, merging faculty and their teaching assignments.
Header: "Faculty · 312", "Import CSV", primary "Add faculty".
Filters: search, department, status, "Has no teaching assignment". Table: employee code (mono), name with avatar,
department, email, subjects taught (code chips, max 3 + "+2"), quizzes this term, invigilation duties this month,
status chip.
Row click opens a wide drawer (640px) with tabs:
- Profile: details, login status, Reset password, Deactivate.
- Teaching: assignments table (subject, batch, academic year, semester, role Primary / Co-instructor, Ended) with
  "Add assignment" inline form (subject, batches multi-select, year, semester, role) and "End assignment" per row.
- Duties: upcoming invigilation duties.
```

## Prompt 41 — Enrollments

```
Design the Enrollments page, 1440px — enrolling students into subjects for a term.
Left column (stepper card): 1) Subject (searchable list with code + name), 2) Academic year + semester, 3) Sections
(checkbox chips "3C11 · 62 students", "3C12 · 58"). Right: the students of the chosen sections as a table with select
all, roll no, name, batch, "Already enrolled" chip (disabled rows), and a sticky footer "Enroll 118 students in CS301
(2026-27, Sem 5)". Secondary path: "Import CSV" (roll number, subject code, year, semester) using the same 3-step
import modal as Students.
Also a "Current enrollments" tab: filter by subject/term, table with drop (status Dropped) per row, counts per section.
Result toast/alert: "Enrolled 116 · 2 skipped (already enrolled)".
```

## Prompt 42 — Academic structure

```
Design one "Academic structure" page, 1440px, replacing four separate pages.
Top: tabs Departments · Programs · Batches · Subjects, with counts. Above the tabs a breadcrumb-style tree selector so
the admin can drill down: Department (CSE) → Program (B.E. CSE) → Batch (2024 · 3C1).
Each tab: search, status filter (Active / Inactive), table, primary "Add …" and per-row ⋯ (Edit, Deactivate /
Reactivate). Columns:
- Departments: code, name, programs, subjects, students, status.
- Programs: code, name, department, batches, students, status.
- Batches: year, section, subsection, program, students, status.
- Subjects: code (mono), name, department, program (or "Shared"), credits, quizzes this term, status.
Deactivate confirmation explains the effect ("Inactive programs can't get new batches; existing data stays").
Create/edit uses a right drawer form, not a modal.
```

## Prompt 43 — Reports

```
Design the Reports page, 1440px.
Left: "New report" card — pick an exam session (searchable, shows date and status, only completed/in-progress ones
first), choose report type as 4 cards with icon and one-line description (Attendance, Seating plan, Incidents, Room
utilisation), format toggle CSV / Excel, primary "Generate".
Right: "Recent reports" table: report type, session, format, requested by, requested at, status (Queued → Generating
with a progress spinner → Ready with "Download" / Failed with "Retry" and the error), auto-refreshing.
Info note: "Large reports are generated in the background — you can leave this page; they stay here for 7 days."
```

## Prompt 44 — Audit log

```
Design the Audit log, 1440px.
Filters: actor (search by email), action (Create / Update / Deactivate / Reactivate / Approve / Reject / …), entity
type (Quiz, Exam session, Student, Room, …), date range, request id. Table: time (mono), actor with avatar + role chip,
action chip, entity type + name (link), short summary ("status: Submitted → Approved"), reason.
Row click opens a drawer with the full change as a two-column diff (Before / After, changed fields highlighted),
request id, IP-free metadata, and "Copy as JSON". Export CSV of the filtered view. Cursor pagination "Load more".
```

## Prompt 45 — System health

```
Design System health, 1440px.
Top banner: overall state (All systems operational — success / Degraded — warning / Down — danger) with "Checked
12 s ago" and a Refresh button.
Cards for each dependency with status dot, response time and a one-line purpose: API, Database (PostgreSQL),
Redis (job queue for reports and notifications), Notification worker (queue depth, oldest pending), Scheduled jobs
(last run of outbox relay and consistency check, next run).
Below: "Background jobs" table (job, last run, duration, result chip) and "Recent errors" list (time, area, message,
count). Keep it calm and scannable; red only when something is actually down.
```

---

### Notes for building these later

- Already available: quizzes list/approve/reject, room requests, suspension requests, rooms + seats + availability
  blocks, incidents + history + status actions, students/faculty/academic CRUD with deactivate, bulk CSV imports,
  enrollments, faculty assignments, reports (queue + poll + download), audit logs, `GET /health`.
- Likely API additions when we build:
  - 31: "today's exams" and a combined attention feed (today the dashboard only has counts); rooms in use today.
  - 32: per-quiz checks (capacity / clashes) — partly exists via conflict preview; approval history exists.
  - 36/37: "in use today" and upcoming exams per room.
  - 39/40: per-student / per-faculty summaries for the drawers (enrolled subjects, duties, attendance summary);
    "Reset password" for admins if not present.
  - 42: counts per department/program/batch.
  - 43: a list of recent report jobs (today jobs are only polled by id).
  - 45: worker queue depth and last cron runs.
  - Global top-bar search across students, quizzes and rooms.
- Not in the system (keep out of designs): marks/results, admins creating exam sessions, hard delete of master data.
