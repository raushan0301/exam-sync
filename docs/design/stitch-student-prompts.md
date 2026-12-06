# Stitch prompts: Student pages (screens 24–30)

Students have a small area today: **My exams** (`/student/dashboard`, first pass in screen 14), **Notifications**
(`/student/notifications`, shared inbox), plus the shared **Sign in** and **Change password** pages they hit first.
These prompts redesign every student-facing page, mobile first (students use their phones on exam day), and add three
screens students need: one exam's detail with a room map, past exams, and my subjects/profile.

Paste **Prompt 0** first in the same Stitch project so the screens share the style, then one prompt per screen.
Save results as `docs/design/stitch/24-sign-in.png` … `30-my-subjects.png` (add `-mobile` / `-desktop` for the second
size).

---

## Prompt 0 — Context for the Student area (paste first)

```
Continue the Exam-Sync design (university examination management platform). Use exactly the same design system as the
Exam Session and Faculty screens already designed: IBM Plex Sans / IBM Plex Mono, primary teal-blue #2E8AA1 (hover
#256F83, dark #20596A, tint #EFF8FA), page #F7F8F9, cards #FFFFFF, hairline border #DDE1E6, text #181B21, muted #545C68,
soft status chips (success #EAF6EE/#1E6B3A, warning #FDF3E2/#8A5A10, danger #FBEAEA/#9C2626, info #E9F2FA/#1E5A92,
neutral #F0F1F3/#4B525C) always with an icon + text, radius 4/6/8px, almost invisible shadows, 14px body (16px on
mobile), 36px controls (44px tap targets on mobile). Loading skeletons, empty states with one clear next action, inline
errors with retry. WCAG AA, readable in bright sunlight on a phone.

These screens are the STUDENT area. Design MOBILE FIRST (390px) — students mostly open this on their phone, often
standing outside the exam hall — and also show a 1440px desktop version. On mobile: top bar with app name, notifications
bell with unread count, avatar menu; a bottom tab bar with: My exams, Past, Subjects, Notifications. On desktop: the same
items as a slim left sidebar.

Facts to respect:
- A student only sees their own data. They never see other students' names or seats.
- Each exam = a quiz of one subject (code like CS301 + name) inside an exam session, with date, start–end time (IST,
  24h shown as "10:00 – 12:00"), duration.
- The room and seat appear only after seating is finalized; before that the exam shows "Seat pending". Room = building,
  room number like A-101, floor. Seat label like "B4" (row B, column 4).
- A student can be "Not permitted" (detained) for an exam, with a reason: Attendance shortage, Fee dues, Disciplinary,
  Other — plus an optional note from the admin. Detained students have no seat.
- Attendance is Present or Absent only, shown after the exam.
- Exams can be rescheduled or cancelled; students get notifications for seat assigned, rescheduled, cancelled,
  detained, detain lifted.
- No marks/results in this system — do not design grades.
```

---

## Prompt 24 — Sign in (all roles, student-friendly)

```
Design the Sign in page, mobile 390px and desktop 1440px.
Desktop: split layout — left 55%: a calm brand panel in dark teal #20596A with the Exam-Sync logo, one line "Your exams,
rooms and seats — in one place", and three small feature lines with icons (Seat & room before the exam, Live updates if
anything changes, Works on your phone). Right 45%: the sign-in card centred.
Card: title "Sign in", subtitle "Use your university email". Fields: Email, Password (show/hide eye toggle), "Forgot
password? Contact your exam cell" as muted helper text (no self-service reset). Primary full-width button "Sign in".
States: inline field errors, a danger banner "Email or password is incorrect", a "Too many attempts — try again in 1
minute" warning banner, and the loading button.
Mobile: logo on top, the card full width, brand panel hidden. Footer: "Exam-Sync · Thapar Institute" muted.
```

## Prompt 25 — First sign-in: set a new password

```
Design "Set a new password" shown on a student's first sign-in (forced), mobile 390px and desktop 1440px (centred
480px card on the plain page background).
Top: small step indicator "Step 1 of 1 · First sign-in", title "Choose a new password", one line "You're signed in with
a temporary password. Pick your own to continue."
Fields: Current (temporary) password, New password, Confirm new password — each with show/hide.
Under New password: a live checklist with ticks (At least 8 characters, One number, One letter, Not the same as the
temporary one) and a 3-step strength bar.
Primary full-width button "Save and continue"; secondary text link "Sign out".
States: mismatch error under Confirm, server error banner, success toast "Password updated" before redirecting.
```

## Prompt 26 — My exams (student home)

```
Design "My exams", the student home, mobile 390px (primary) and desktop 1440px.
Header: "Hi, Aarav" (falls back to "Hi there") and today's date; a small roll number chip in mono "CS24-018".
Top: the NEXT exam as a hero card — subject code chip + subject name, exam title ("DBMS Mid-Term"), date, time range in
mono, a countdown ("Today · starts in 1h 20m" / "In 3 days"), and a big ROOM + SEAT block: room "A-101" (large mono),
"Academic Block A · Floor 1", seat "B4" (very large mono, in a dark teal tile). Under it: "Arrive 15 minutes early.
Carry your ID card." and a secondary button "View room map".
Hero states (show all as small variants):
 1) Seat assigned (as above, success chip "Seat assigned");
 2) Seat pending — room/seat block replaced by a neutral panel "Seat not assigned yet — you'll get a notification";
 3) Not permitted — danger card "Not permitted for this exam", reason "Fee dues" and the admin's note, "Contact the exam
    cell" link; no seat;
 4) Exam in progress now — info chip "In progress", seat still shown;
 5) Rescheduled — warning chip "Rescheduled" with "was 18 Dec 10:00".
Below: "Upcoming" — compact cards in date order (date block "21 DEC", subject code + title, time, room · seat or "Seat
pending" / "Not permitted" chip).
Desktop: hero on the left (wide), a right column with "This week" mini-calendar strip (7 days with dots on exam days) and
"Recent notifications" (3 items, View all).
Empty state: "No exams scheduled — when you're added to an exam you'll see it here."
```

## Prompt 27 — Exam detail (one exam)

```
Design the Exam detail page a student opens from My exams, mobile 390px (primary) and desktop 1440px.
Header: back link "My exams", subject code chip, exam title, status chip (Upcoming / In progress / Completed / Not
permitted / Rescheduled).
Sections (cards):
1. When — date (large), time range in mono, duration "90 min", countdown; an "Add to calendar" secondary button.
2. Where — room A-101, building, floor, and a SMALL ROOM MAP: a grid of seats with "FRONT / BOARD" at the top, all seats
   plain grey squares with no names, the student's seat highlighted in teal with a "You" label and a pulsing ring, the
   door marked. Helper text "Your seat is B4 — row B, 4th from the left when facing the board."
3. Before you go — checklist with icons: Carry your ID card; Arrive 15 minutes early; No phones or smart watches inside;
   Only a basic calculator if allowed (show "Allowed: Basic calculator" from the exam's instructions).
4. Instructions from your teacher — the quiz's instruction text (multi-line), or "No special instructions".
5. After the exam — attendance result chip: Present (success) / Absent (danger) / "Not marked yet".
Not permitted variant: sections 2 and 3 replaced by a danger card with the reason and note, and "Contact the exam cell".
Seat pending variant: the map card shows "Your seat appears here once seating is finalized".
```

## Prompt 28 — Past exams

```
Design "Past exams", mobile 390px and desktop 1440px.
Header: title, subtitle "Exams you have taken this year". Filters: Semester (chips: All, Sem 5, Sem 4…), Subject
(select).
Summary strip: "12 exams · 11 present · 1 absent" with a small green/red bar.
List grouped by month ("December 2026"): each row = date block, subject code chip + exam title, time, room · seat in mono,
and an attendance chip (Present success / Absent danger / Not permitted neutral with the reason on tap).
Desktop: a table instead of cards (Date, Subject, Exam, Room, Seat, Attendance).
Empty state: "No past exams yet."
```

## Prompt 29 — Notifications (student)

```
Design the student Notifications inbox, mobile 390px (primary) and desktop 1440px, matching the faculty inbox already
designed (day groups Today / Yesterday / Earlier this week, category icon in a tinted circle, unread dot + bold title,
one-line body, relative time, "Mark all as read").
Student filter chips: All, Unread, Seats, Schedule changes, Permission.
Example items:
- Seat assigned — "DBMS Mid-Term on 21 Dec at 10:00: room A-101, seat B4" → action "View seat".
- Exam rescheduled — "CN End-Term moved to 23 Dec, 14:00" → "View exam".
- Exam cancelled — "OS Quiz 2 on 19 Dec was cancelled".
- Not permitted — "You are not permitted to sit DBMS Mid-Term: Fee dues" (danger tone) → "View details".
- Permission restored — "You can now sit DBMS Mid-Term" (success tone).
Swipe left on mobile reveals "Mark read". Empty state "You're all caught up."
Also show the bell dropdown on desktop (latest 5, View all).
```

## Prompt 30 — My subjects & profile

```
Design "My subjects" with the student profile, mobile 390px and desktop 1440px.
Top: profile card — initials avatar, name, roll number (mono), email, program and batch ("B.E. CSE · Batch 2024-A"),
current semester. A secondary button "Change password".
Below: "Subjects this semester" — one card per enrolled subject: code chip, name, teacher name(s), and the next exam
for it ("Next: Mid-Term · 21 Dec" or "No exam scheduled"). Read-only; a note "Enrollment is managed by your department".
Bottom: "Sign out" (danger text button).
Empty state: "You're not enrolled in any subjects yet."
```

---

### Notes for building these later

- Data already available: `GET /me/exam-schedule` (24/26/27/28 use it — exams, room, seat, attendance, detained
  reason/note), `GET /me/notifications` + unread count + read-all (29), `GET /users/me` (email), login and
  change-password endpoints (24, 25).
- Needs small API additions when we build:
  - 26/30: student name, roll number, program/batch — `/users/me` has only the email today.
  - 27: the room's seat grid for the student's own room (return `roomId` in the schedule; the seat grid must show no
    other students' details) and the quiz's instructions.
  - 30: the student's enrolled subjects with teacher names and next exam.
- Not in the system (keep out of designs): marks/results, self-service password reset, admit-card download.
