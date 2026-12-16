import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import request from 'supertest';
import * as argon2 from 'argon2';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/common/prisma/prisma.service';

/**
 * Exam sessions under the faculty-led lifecycle: FACULTY create sessions and attach their own (or co-instructed)
 * APPROVED quizzes; ADMIN can read every session but no longer creates or changes them. There is no direct cancel —
 * a faculty files a suspension request and an ADMIN approving it cancels the session (its quizzes become SUSPENDED).
 */
describe('Exam Sessions (e2e) — faculty-led lifecycle', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let adminToken: string;

  const adminEmail = 'e2e-p8-admin@test.local';
  const password = 'CorrectHorseBatteryStaple1!';
  const suffix = Date.now().toString(36);
  const deptCode = `CSE-P8-${suffix}`;
  const progCode = `BTCSE-P8-${suffix}`;
  const emailA = `facultyA-${suffix}@test.local`;
  const emailB = `facultyB-${suffix}@test.local`;
  const emailC = `facultyC-${suffix}@test.local`;

  let departmentId: string;
  let batchAId: string;
  let dbmsSubjectId: string;

  let facultyAToken: string; // owns the quizzes
  let facultyBToken: string; // unrelated faculty
  let facultyCToken: string; // CO_INSTRUCTOR of DBMS / batch A

  const http = () => request(app.getHttpServer());

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleFixture.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
    await app.init();
    prisma = app.get(PrismaService);

    for (const name of ['ADMIN', 'FACULTY', 'STUDENT', 'INVIGILATOR']) {
      await prisma.role.upsert({ where: { name }, create: { name }, update: {} });
    }
    const passwordHash = await argon2.hash(password, { type: argon2.argon2id });
    const adminRole = await prisma.role.findUniqueOrThrow({ where: { name: 'ADMIN' } });
    const admin = await prisma.user.upsert({
      where: { email: adminEmail },
      create: { email: adminEmail, passwordHash, isActive: true },
      update: {},
    });
    await prisma.userRole.upsert({
      where: { userId_roleId: { userId: admin.id, roleId: adminRole.id } },
      create: { userId: admin.id, roleId: adminRole.id },
      update: {},
    });
    adminToken = (await http().post('/auth/login').send({ email: adminEmail, password }).expect(200)).body.access_token;

    const dept = await prisma.department.create({ data: { name: 'CSE', code: deptCode } });
    departmentId = dept.id;
    const prog = await prisma.program.create({ data: { departmentId, name: 'B.Tech CSE', code: progCode } });
    batchAId = (await prisma.batch.create({ data: { programId: prog.id, year: '2026', section: 'A', subsection: 'A' } })).id;
    dbmsSubjectId = (await prisma.subject.create({ data: { departmentId, code: `DBMS-${suffix}`, name: 'DBMS' } })).id;

    const facultyIds: Record<string, string> = {};
    for (const [label, email] of [
      ['A', emailA],
      ['B', emailB],
      ['C', emailC],
    ] as const) {
      const res = await http()
        .post('/faculty')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ name: `Faculty ${label}`, email, department_id: departmentId, employee_code: `FAC${label}-${suffix}` })
        .expect(201);
      facultyIds[label] = res.body.id;
      await prisma.user.update({ where: { email }, data: { passwordHash, mustChangePassword: false } });
    }
    facultyAToken = (await http().post('/auth/login').send({ email: emailA, password }).expect(200)).body.access_token;
    facultyBToken = (await http().post('/auth/login').send({ email: emailB, password }).expect(200)).body.access_token;
    facultyCToken = (await http().post('/auth/login').send({ email: emailC, password }).expect(200)).body.access_token;

    for (const [facultyId, role] of [
      [facultyIds.A, 'PRIMARY_INSTRUCTOR'],
      [facultyIds.C, 'CO_INSTRUCTOR'],
    ]) {
      await http()
        .post('/faculty-assignments')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ faculty_id: facultyId, subject_id: dbmsSubjectId, batch_id: batchAId, academic_year: '2026', semester: 1, role })
        .expect(201);
    }
  });

  afterAll(async () => {
    const users = await prisma.user.findMany({ where: { email: { in: [adminEmail, emailA, emailB, emailC] } }, select: { id: true } });
    const userIds = users.map((u) => u.id);
    const sessionWhere = { createdByAdminId: { in: userIds } };
    await prisma.examSessionSuspensionRequest.deleteMany({ where: { examSession: sessionWhere } });
    await prisma.quizStudentAssignment.deleteMany({ where: { examSession: sessionWhere } });
    await prisma.examSessionQuiz.deleteMany({ where: { quiz: { subjectId: dbmsSubjectId } } });
    await prisma.examSession.deleteMany({ where: sessionWhere });
    await prisma.roomHold.deleteMany({ where: { quiz: { subjectId: dbmsSubjectId } } });
    await prisma.quizApprovalHistory.deleteMany({ where: { quiz: { subjectId: dbmsSubjectId } } });
    await prisma.quizBatch.deleteMany({ where: { batch: { program: { code: progCode } } } });
    await prisma.quiz.deleteMany({ where: { subjectId: dbmsSubjectId } });
    await prisma.facultySubjectBatchAssignment.deleteMany({ where: { subjectId: dbmsSubjectId } });
    await prisma.faculty.deleteMany({ where: { department: { code: deptCode } } });
    await prisma.notification.deleteMany({ where: { recipientId: { in: userIds } } });
    await prisma.userRole.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } }).catch(() => undefined);
    await prisma.subject.deleteMany({ where: { code: `DBMS-${suffix}` } });
    await prisma.batch.deleteMany({ where: { program: { code: progCode } } });
    await prisma.program.deleteMany({ where: { code: progCode } });
    await prisma.department.deleteMany({ where: { code: deptCode } });
    await app.close();
  });

  let quizCounter = 0;
  async function createDraftQuiz() {
    quizCounter += 1;
    const created = await http()
      .post('/quizzes')
      .set('Authorization', `Bearer ${facultyAToken}`)
      .send({
        title: `P8 Quiz ${suffix}-${quizCounter}`,
        subject_id: dbmsSubjectId,
        batch_ids: [batchAId],
        academic_year: '2026',
        semester: 1,
        student_count: 60,
        preferred_date: '2026-05-01',
        preferred_time: '10:00',
      })
      .expect(201);
    const edited = await http()
      .patch(`/quizzes/${created.body.id}`)
      .set('Authorization', `Bearer ${facultyAToken}`)
      .set('If-Match', String(created.body.version))
      .send({ duration_minutes: 60, quiz_type: 'QUIZ' })
      .expect(200);
    return edited.body as { id: string; version: number };
  }

  async function submitAndApprove(quizId: string) {
    const submitted = await http().post(`/quizzes/${quizId}/submit`).set('Authorization', `Bearer ${facultyAToken}`).expect(201);
    const approved = await http()
      .post(`/quizzes/${quizId}/approve`)
      .set('Authorization', `Bearer ${adminToken}`)
      .set('If-Match', String(submitted.body.version))
      .expect(201);
    return approved.body as { id: string; version: number; status: string };
  }

  async function createApprovedQuiz() {
    return submitAndApprove((await createDraftQuiz()).id);
  }

  async function createSession(
    token = facultyAToken,
    overrides: Partial<{ name: string; session_date: string; start_time: string; end_time: string }> = {},
  ) {
    const res = await http()
      .post('/exam-sessions')
      .set('Authorization', `Bearer ${token}`)
      .send({
        name: `Session ${suffix}-${Date.now()}-${Math.random()}`,
        session_date: '2026-05-01',
        start_time: '10:00',
        end_time: '11:00',
        ...overrides,
      })
      .expect(201);
    return res.body as { id: string; status: string; version: number };
  }

  async function attach(sessionId: string, quizIds: string[], token = facultyAToken) {
    return http().patch(`/exam-sessions/${sessionId}/quizzes`).set('Authorization', `Bearer ${token}`).send({ add: quizIds, remove: [] });
  }

  /** There is no direct cancel: the owning faculty asks, an ADMIN approves. */
  async function cancelViaSuspension(sessionId: string) {
    const requested = await http()
      .post(`/exam-sessions/${sessionId}/suspension-request`)
      .set('Authorization', `Bearer ${facultyAToken}`)
      .send({ reason: 'Venue unavailable on that day' })
      .expect(201);
    await http().post(`/suspension-requests/${requested.body.id}/approve`).set('Authorization', `Bearer ${adminToken}`).send({}).expect(200);
  }

  describe('GET /exam-sessions/calendar — every faculty\'s exams', () => {
    const calendar = (token: string, from = '2026-05-01', to = '2026-05-31') =>
      http().get('/exam-sessions/calendar').query({ from, to }).set('Authorization', `Bearer ${token}`);

    it('shows another faculty planned and waiting exams without private details, never drafts', async () => {
      const draft = await createDraftQuiz();
      const waiting = await createDraftQuiz();
      await http().post(`/quizzes/${waiting.id}/submit`).set('Authorization', `Bearer ${facultyAToken}`).expect(201);
      const approved = await createApprovedQuiz();

      const items = (await calendar(facultyBToken).expect(200)).body.items as Record<string, unknown>[];
      const find = (id: string) => items.filter((i) => i.quizId === id);
      expect(find(draft.id)).toHaveLength(0);
      expect(find(waiting.id)[0]).toMatchObject({ state: 'WAITING', date: '2026-05-01', startTime: '10:00', endTime: '11:00', mine: false });
      expect(find(approved.id)).toEqual([
        {
          quizId: approved.id,
          state: 'PLANNED',
          date: '2026-05-01',
          startTime: '10:00',
          endTime: '11:00',
          subjectCode: `DBMS-${suffix}`,
          subjectName: 'DBMS',
          departmentId,
          quizType: 'QUIZ',
          batches: [{ id: batchAId, label: '2026 A' }],
          facultyName: 'Faculty A',
          mine: false,
        },
      ]);
      const own = (await calendar(facultyAToken).expect(200)).body.items as { quizId: string; mine: boolean }[];
      expect(own.find((i) => i.quizId === approved.id)?.mine).toBe(true);
      await calendar(adminToken).expect(200);
    });

    it('counts a quiz in a session once, on the session date; a cancelled session drops it', async () => {
      const quiz = await createApprovedQuiz();
      const session = await createSession(facultyAToken, { session_date: '2026-05-20', start_time: '14:00', end_time: '15:30' });
      await attach(session.id, [quiz.id]).then((r) => expect(r.status).toBe(200));
      const mine = async () => ((await calendar(facultyBToken).expect(200)).body.items as { quizId: string }[]).filter((i) => i.quizId === quiz.id);
      expect(await mine()).toEqual([expect.objectContaining({ state: 'PLANNED', date: '2026-05-20', startTime: '14:00', endTime: '15:30' })]);

      await cancelViaSuspension(session.id);
      expect(await mine()).toEqual([]);
    });

    it('needs a login and a sensible range', async () => {
      await http().get('/exam-sessions/calendar').query({ from: '2026-05-01', to: '2026-05-31' }).expect(401);
      await http().get('/exam-sessions/calendar').set('Authorization', `Bearer ${facultyBToken}`).expect(400);
      await calendar(facultyBToken, '2026-05-31', '2026-05-01').expect(400);
      await calendar(facultyBToken, '2026-02-30', '2026-03-02').expect(400);
      await calendar(facultyBToken, '2026-01-01', '2026-12-31').expect(400);
    });
  });

  describe('Holidays and exam periods — /calendar-entries', () => {
    const as = (token: string) => ({ Authorization: `Bearer ${token}` });
    const holiday = { title: `  Diwali ${suffix}  `, kind: 'HOLIDAY', start_date: '2026-11-07', end_date: '2026-11-10' };
    const add = (body: object, token = adminToken) => http().post('/calendar-entries').set(as(token)).send(body);
    const madeIds: string[] = [];
    afterAll(() => prisma.calendarEntry.deleteMany({ where: { id: { in: madeIds } } }));

    it('only the admin changes them; faculty read them; nobody without a login', async () => {
      await http().get('/calendar-entries').expect(401);
      await add(holiday, facultyAToken).expect(403);
      const made = (await add(holiday).expect(201)).body;
      madeIds.push(made.id);
      expect(made).toEqual({ id: made.id, title: `Diwali ${suffix}`, kind: 'HOLIDAY', startDate: '2026-11-07', endDate: '2026-11-10' });
      await http().put(`/calendar-entries/${made.id}`).set(as(facultyAToken)).send(holiday).expect(403);
      await http().delete(`/calendar-entries/${made.id}`).set(as(facultyAToken)).expect(403);
      expect((await http().get('/calendar-entries').set(as(facultyAToken)).expect(200)).body).toEqual(expect.arrayContaining([made]));
      // On the calendar when the range only touches its last day.
      const res = await http().get('/exam-sessions/calendar').query({ from: '2026-11-10', to: '2026-11-30' }).set(as(facultyBToken)).expect(200);
      expect(res.body.entries).toEqual(expect.arrayContaining([made]));
    });

    it('refuses a blank name, an unknown kind, dates that are not real, in the wrong order or too long', async () => {
      for (const bad of [
        { title: '   ' },
        { kind: 'PARTY' },
        { start_date: '2026-11-31' },
        { start_date: '2026-11-11' },
        { end_date: '2062-11-10' },
        { end_date: '2026-11-10T00:00:00Z' },
      ])
        await add({ ...holiday, ...bad }).expect(400);
    });

    it('a holiday blocks new exams on its first and last day, not the days around it', async () => {
      const session = (date: string) =>
        http()
          .post('/exam-sessions')
          .set(as(facultyAToken))
          .send({ name: `Holiday ${suffix} ${date}`, session_date: date, start_time: '10:00', end_time: '11:00' });
      const refused = await session('2026-11-07').expect(400);
      expect(refused.body.message).toBe(`7 Nov 2026 is a holiday (Diwali ${suffix}). Choose another date.`);
      await session('2026-11-10').expect(400);
      await session('2026-11-06').expect(201);
      const free = (await session('2026-11-11').expect(201)).body;
      await http()
        .post(`/exam-sessions/${free.id}/reschedule`)
        .set(as(facultyAToken))
        .send({ session_date: '2026-11-08', start_time: '10:00', end_time: '11:00' })
        .expect(400);

      const draft = await createDraftQuiz();
      const patch = (body: object, version = draft.version) =>
        http().patch(`/quizzes/${draft.id}`).set(as(facultyAToken)).set('If-Match', String(version)).send(body);
      await patch({ preferred_date: '2026-11-08' }).expect(400);
    });

    it('a date that becomes a holiday later: the draft stays editable but cannot be submitted until it moves', async () => {
      const draft = await createDraftQuiz(); // 2026-05-01
      const made = (await add({ title: 'Labour Day', kind: 'HOLIDAY', start_date: '2026-05-01', end_date: '2026-05-01' }).expect(201)).body;
      try {
        const edited = await http()
          .patch(`/quizzes/${draft.id}`)
          .set(as(facultyAToken))
          .set('If-Match', String(draft.version))
          .send({ instructions: 'Bring a pen', preferred_date: '2026-05-01' })
          .expect(200);
        await http().post(`/quizzes/${draft.id}/submit`).set(as(facultyAToken)).expect(400);
        await http()
          .patch(`/quizzes/${draft.id}`)
          .set(as(facultyAToken))
          .set('If-Match', String(edited.body.version))
          .send({ preferred_date: '2026-05-04' })
          .expect(200);
        await http().post(`/quizzes/${draft.id}/submit`).set(as(facultyAToken)).expect(201);
      } finally {
        await http().delete(`/calendar-entries/${made.id}`).set(as(adminToken)).expect(204);
      }
      await http().delete(`/calendar-entries/${made.id}`).set(as(adminToken)).expect(404);
    });

    it('an exam period never blocks, and turning a holiday into one unblocks its dates', async () => {
      const id = madeIds[0];
      await http().put(`/calendar-entries/${id}`).set(as(adminToken)).send({ ...holiday, title: 'MST', kind: 'EXAM_PERIOD' }).expect(200);
      await createSession(facultyAToken, { session_date: '2026-11-08' });
      const log = await prisma.auditLog.findMany({ where: { entityType: 'CalendarEntry', entityId: id }, select: { action: true } });
      expect(log.map((l) => l.action).sort()).toEqual(['CREATE', 'UPDATE']);
    });
  });

  describe('POST /exam-sessions — FACULTY only', () => {
    it('rejects unauthenticated callers and ADMIN (admins no longer create sessions)', async () => {
      const body = { name: 'X', session_date: '2026-05-01', start_time: '10:00', end_time: '11:00' };
      await http().post('/exam-sessions').send(body).expect(401);
      await http().post('/exam-sessions').set('Authorization', `Bearer ${adminToken}`).send(body).expect(403);
    });

    it('creates a DRAFT session for a faculty member', async () => {
      const session = await createSession();
      expect(session.status).toBe('DRAFT');
      expect(session.version).toBe(1);
    });

    it('rejects a session shorter than the minimum exam length (400)', async () => {
      await http()
        .post('/exam-sessions')
        .set('Authorization', `Bearer ${facultyAToken}`)
        .send({ name: 'Too short', session_date: '2026-05-01', start_time: '10:00', end_time: '10:05' })
        .expect(400);
    });

    it('rejects an end time before the start time (400)', async () => {
      await http()
        .post('/exam-sessions')
        .set('Authorization', `Bearer ${facultyAToken}`)
        .send({ name: 'Backwards', session_date: '2026-05-01', start_time: '11:00', end_time: '10:00' })
        .expect(400);
    });
  });

  describe('GET /exam-sessions/:id — scoped access', () => {
    it('lets ADMIN view any session', async () => {
      const session = await createSession();
      await http().get(`/exam-sessions/${session.id}`).set('Authorization', `Bearer ${adminToken}`).expect(200);
    });

    it('lets the faculty who created it view it even before any quiz is attached', async () => {
      const session = await createSession();
      await http().get(`/exam-sessions/${session.id}`).set('Authorization', `Bearer ${facultyAToken}`).expect(200);
    });

    it('blocks an unrelated faculty with 404, not 403', async () => {
      const session = await createSession();
      await attach(session.id, [(await createApprovedQuiz()).id]).then((r) => expect(r.status).toBe(200));
      await http().get(`/exam-sessions/${session.id}`).set('Authorization', `Bearer ${facultyBToken}`).expect(404);
    });

    it('lets a CO-INSTRUCTOR of an attached quiz view the session', async () => {
      const session = await createSession();
      await attach(session.id, [(await createApprovedQuiz()).id]).then((r) => expect(r.status).toBe(200));
      await http().get(`/exam-sessions/${session.id}`).set('Authorization', `Bearer ${facultyCToken}`).expect(200);
      const list = await http().get('/exam-sessions?limit=100').set('Authorization', `Bearer ${facultyCToken}`).expect(200);
      expect(list.body.items.map((s: { id: string }) => s.id)).toContain(session.id);
    });

    it('404s for a non-existent session', async () => {
      await http().get('/exam-sessions/00000000-0000-0000-0000-000000000000').set('Authorization', `Bearer ${adminToken}`).expect(404);
    });
  });

  describe('PATCH /exam-sessions/:id/quizzes — approved-only (BR-011/017), one active session per quiz (BR-053), ownership', () => {
    it('rejects attaching a DRAFT (non-approved) quiz — 409 with structured details', async () => {
      const session = await createSession();
      const draft = await createDraftQuiz();
      const res = await attach(session.id, [draft.id]);
      expect(res.status).toBe(409);
      expect(res.body.details).toEqual([expect.objectContaining({ type: 'UNAPPROVED_QUIZ', quizId: draft.id })]);
    });

    it('collects multiple hard conflicts in one 409 rather than failing fast', async () => {
      const session = await createSession();
      const draft = await createDraftQuiz();
      const elsewhere = await createApprovedQuiz();
      const other = await createSession();
      expect((await attach(other.id, [elsewhere.id])).status).toBe(200);

      const res = await attach(session.id, [draft.id, elsewhere.id]);
      expect(res.status).toBe(409);
      expect(res.body.details.map((d: { type: string }) => d.type).sort()).toEqual(['QUIZ_ALREADY_ATTACHED_ELSEWHERE', 'UNAPPROVED_QUIZ']);
    });

    it('attaches an approved quiz successfully', async () => {
      const session = await createSession();
      const res = await attach(session.id, [(await createApprovedQuiz()).id]);
      expect(res.status).toBe(200);
      expect(res.body.version).toBe(2);
    });

    it("ADMIN cannot attach (403); an unrelated faculty cannot attach someone else's quiz (403)", async () => {
      const quiz = await createApprovedQuiz();
      const session = await createSession();
      expect((await attach(session.id, [quiz.id], adminToken)).status).toBe(403);
      const bSession = await createSession(facultyBToken);
      expect((await attach(bSession.id, [quiz.id], facultyBToken)).status).toBe(403);
    });

    it("an unrelated faculty cannot change a session that already has another faculty's quiz (404)", async () => {
      const session = await createSession();
      expect((await attach(session.id, [(await createApprovedQuiz()).id])).status).toBe(200);
      const res = await http()
        .patch(`/exam-sessions/${session.id}/quizzes`)
        .set('Authorization', `Bearer ${facultyBToken}`)
        .send({ add: [], remove: [] });
      expect(res.status).toBe(404);
    });

    it('BR-053: rejects attaching a quiz already actively attached to a DIFFERENT session', async () => {
      const one = await createSession();
      const two = await createSession();
      const quiz = await createApprovedQuiz();
      expect((await attach(one.id, [quiz.id])).status).toBe(200);
      const res = await attach(two.id, [quiz.id]);
      expect(res.status).toBe(409);
      expect(res.body.details).toEqual([expect.objectContaining({ type: 'QUIZ_ALREADY_ATTACHED_ELSEWHERE', quizId: quiz.id })]);
    });

    it('BR-053 concurrency: two concurrent attaches of the same quiz to two sessions — exactly one wins', async () => {
      const one = await createSession();
      const two = await createSession();
      const quiz = await createApprovedQuiz();
      const [r1, r2] = await Promise.all([attach(one.id, [quiz.id]), attach(two.id, [quiz.id])]);
      expect([r1.status, r2.status].filter((s) => s === 200)).toHaveLength(1);
      expect(await prisma.examSessionQuiz.count({ where: { quizId: quiz.id, isActiveAttachment: true } })).toBe(1);
    });

    it('re-adding an already-attached quiz to the SAME session is an idempotent no-op', async () => {
      const session = await createSession();
      const quiz = await createApprovedQuiz();
      expect((await attach(session.id, [quiz.id])).status).toBe(200);
      const key = { examSessionId_quizId: { examSessionId: session.id, quizId: quiz.id } };
      const before = await prisma.examSessionQuiz.findUniqueOrThrow({ where: key });
      expect((await attach(session.id, [quiz.id])).status).toBe(200);
      const after = await prisma.examSessionQuiz.findUniqueOrThrow({ where: key });
      expect(after.attachedAt).toEqual(before.attachedAt);
    });

    it('detaches a quiz, then allows re-attaching it to a DIFFERENT session (ADR-006)', async () => {
      const one = await createSession();
      const two = await createSession();
      const quiz = await createApprovedQuiz();
      expect((await attach(one.id, [quiz.id])).status).toBe(200);
      await http()
        .patch(`/exam-sessions/${one.id}/quizzes`)
        .set('Authorization', `Bearer ${facultyAToken}`)
        .send({ add: [], remove: [quiz.id] })
        .expect(200);
      expect((await attach(two.id, [quiz.id])).status).toBe(200);
      const active = await prisma.examSessionQuiz.findMany({ where: { quizId: quiz.id, isActiveAttachment: true } });
      expect(active.map((a) => a.examSessionId)).toEqual([two.id]);
    });

    it('rejects changing quizzes on a CANCELLED session with 409', async () => {
      const session = await createSession();
      await cancelViaSuspension(session.id);
      expect((await attach(session.id, [(await createApprovedQuiz()).id])).status).toBe(409);
    });
  });

  describe('POST /exam-sessions/:id/reschedule', () => {
    it('reschedules a DRAFT session (owner only — others get 404)', async () => {
      const session = await createSession();
      const body = { session_date: '2026-06-15', start_time: '09:00', end_time: '10:30' };
      await http().post(`/exam-sessions/${session.id}/reschedule`).set('Authorization', `Bearer ${facultyBToken}`).send(body).expect(404);
      const res = await http().post(`/exam-sessions/${session.id}/reschedule`).set('Authorization', `Bearer ${facultyAToken}`).send(body).expect(201);
      expect(res.body.version).toBe(2);
    });

    it('rejects rescheduling a CANCELLED session with 409', async () => {
      const session = await createSession();
      await cancelViaSuspension(session.id);
      await http()
        .post(`/exam-sessions/${session.id}/reschedule`)
        .set('Authorization', `Bearer ${facultyAToken}`)
        .send({ session_date: '2026-06-15', start_time: '09:00', end_time: '10:30' })
        .expect(409);
    });
  });

  describe('Cancelling = an approved suspension request', () => {
    it('there is no direct cancel endpoint any more', async () => {
      const session = await createSession();
      await http().post(`/exam-sessions/${session.id}/cancel`).set('Authorization', `Bearer ${facultyAToken}`).send({ reason: 'x' }).expect(404);
    });

    it('a suspension request needs a real reason (400)', async () => {
      const session = await createSession();
      await http()
        .post(`/exam-sessions/${session.id}/suspension-request`)
        .set('Authorization', `Bearer ${facultyAToken}`)
        .send({ reason: 'short' })
        .expect(400);
    });

    it('approval cancels the session, releases its quizzes, and marks them SUSPENDED until resubmitted and re-approved', async () => {
      const session = await createSession();
      const quiz = await createApprovedQuiz();
      expect((await attach(session.id, [quiz.id])).status).toBe(200);

      await cancelViaSuspension(session.id);

      const cancelled = await http().get(`/exam-sessions/${session.id}`).set('Authorization', `Bearer ${adminToken}`).expect(200);
      expect(cancelled.body.status).toBe('CANCELLED');
      const attachment = await prisma.examSessionQuiz.findUniqueOrThrow({
        where: { examSessionId_quizId: { examSessionId: session.id, quizId: quiz.id } },
      });
      expect(attachment.isActiveAttachment).toBe(false);
      expect(attachment.detachedAt).not.toBeNull();
      expect((await prisma.quiz.findUniqueOrThrow({ where: { id: quiz.id } })).status).toBe('SUSPENDED');

      // A suspended quiz can't be scheduled again as-is…
      const fresh = await createSession();
      expect((await attach(fresh.id, [quiz.id])).status).toBe(409);
      // …but once resubmitted and re-approved it can.
      await submitAndApprove(quiz.id);
      expect((await attach(fresh.id, [quiz.id])).status).toBe(200);
    });

    it('a second suspension request on an already-CANCELLED session is refused (409)', async () => {
      const session = await createSession();
      await cancelViaSuspension(session.id);
      await http()
        .post(`/exam-sessions/${session.id}/suspension-request`)
        .set('Authorization', `Bearer ${facultyAToken}`)
        .send({ reason: 'Asking again after cancellation' })
        .expect(409);
    });
  });

  describe('GET /exam-sessions/:id/conflicts — dry run', () => {
    it('returns an empty hard/warnings result for a clean session (ADMIN and the owning faculty)', async () => {
      const session = await createSession();
      expect((await attach(session.id, [(await createApprovedQuiz()).id])).status).toBe(200);
      for (const token of [adminToken, facultyAToken]) {
        const res = await http().get(`/exam-sessions/${session.id}/conflicts`).set('Authorization', `Bearer ${token}`).expect(200);
        expect(res.body).toEqual({ hard: [], warnings: [] });
      }
    });

    it("hides another faculty's session (404)", async () => {
      const session = await createSession();
      expect((await attach(session.id, [(await createApprovedQuiz()).id])).status).toBe(200);
      await http().get(`/exam-sessions/${session.id}/conflicts`).set('Authorization', `Bearer ${facultyBToken}`).expect(404);
    });
  });
  describe('GET /exam-sessions/:id/overview — command-centre counts and activity', () => {
    it('returns counts and a readable activity feed for ADMIN and the owner; hides the session from others (404)', async () => {
      const session = await createSession();
      expect((await attach(session.id, [(await createApprovedQuiz()).id])).status).toBe(200);
      for (const token of [adminToken, facultyAToken]) {
        const res = await http().get(`/exam-sessions/${session.id}/overview`).set('Authorization', `Bearer ${token}`).expect(200);
        expect(res.body.roster).toEqual({ total: 0, detained: 0 });
        expect(res.body.roomSeating).toEqual([]);
        expect(res.body.invigilatedRoomIds).toEqual([]);
        expect(res.body.incidents).toEqual({ total: 0, open: 0 });
        const summaries = res.body.activity.map((a: { summary: string }) => a.summary);
        expect(summaries).toEqual(expect.arrayContaining(['created the session', 'attached 1 quiz']));
        // Only a projection — never the raw audit values.
        expect(Object.keys(res.body.activity[0]).sort()).toEqual(['actorName', 'at', 'id', 'summary', 'tone']);
      }
      await http().get(`/exam-sessions/${session.id}/overview`).set('Authorization', `Bearer ${facultyBToken}`).expect(404);
    });
  });

  describe('GET /exam-sessions/:id/live — exam-day monitor', () => {
    it('returns empty counts for ADMIN and the owner; hides the session from others (404)', async () => {
      const session = await createSession();
      expect((await attach(session.id, [(await createApprovedQuiz()).id])).status).toBe(200);
      for (const token of [adminToken, facultyAToken]) {
        const res = await http().get(`/exam-sessions/${session.id}/live`).set('Authorization', `Bearer ${token}`).expect(200);
        expect(res.body).toEqual({
          totals: { seated: 0, present: 0, absent: 0, late: 0, other: 0, unmarked: 0 },
          lifecycle: expect.any(Array),
          incidentTotals: { total: 0, open: 0, bySeverity: { LOW: 0, MEDIUM: 0, HIGH: 0, CRITICAL: 0 } },
          rooms: [],
          incidents: [],
        });
        // Status changes from the audit log, oldest first.
        expect(res.body.lifecycle[0]).toEqual({ status: 'DRAFT', at: expect.any(String), actorName: expect.any(String) });
      }
      await http().get(`/exam-sessions/${session.id}/live`).set('Authorization', `Bearer ${facultyBToken}`).expect(404);
    });
  });

  describe('POST /exam-sessions/conflict-preview — dry run before a session exists', () => {
    const preview = (token: string, body: Record<string, unknown>) =>
      http().post('/exam-sessions/conflict-preview').set('Authorization', `Bearer ${token}`).send(body);
    const slot = { session_date: '2026-05-02', start_time: '10:00', end_time: '11:30' };

    it('returns no conflicts for the owner’s free approved quiz, and creates nothing', async () => {
      const quiz = await createApprovedQuiz();
      const before = await prisma.examSession.count();
      const res = await preview(facultyAToken, { quiz_ids: [quiz.id], ...slot }).expect(200);
      expect(res.body).toEqual({ hard: [], warnings: [] });
      expect(await prisma.examSession.count()).toBe(before);
    });

    it('flags a quiz already attached to another session and one that does not fit the window', async () => {
      const attached = await createApprovedQuiz();
      const session = await createSession();
      expect((await attach(session.id, [attached.id])).status).toBe(200);
      const fresh = await createApprovedQuiz(); // 60-minute quiz

      const elsewhere = await preview(facultyAToken, { quiz_ids: [attached.id], ...slot }).expect(200);
      expect(elsewhere.body.hard.map((c: { type: string }) => c.type)).toEqual(['QUIZ_ALREADY_ATTACHED_ELSEWHERE']);
      const tooLong = await preview(facultyAToken, {
        quiz_ids: [fresh.id],
        session_date: '2026-05-02',
        start_time: '10:00',
        end_time: '10:30',
      }).expect(200);
      expect(tooLong.body.hard.map((c: { type: string }) => c.type)).toEqual(['QUIZ_TOO_LONG']);
    });

    it('refuses quizzes the caller does not own or co-instruct (403), admins (403) and bad input (400)', async () => {
      const quiz = await createApprovedQuiz();
      await preview(facultyBToken, { quiz_ids: [quiz.id], ...slot }).expect(403);
      await preview(adminToken, { quiz_ids: [quiz.id], ...slot }).expect(403);
      await preview(facultyAToken, { quiz_ids: [], ...slot }).expect(400);
      await preview(facultyAToken, { quiz_ids: [quiz.id], session_date: '2026-05-02', start_time: '11:00', end_time: '10:00' }).expect(400);
    });

    it('lists approved quizzes with their subject and batch labels for the wizard’s cards', async () => {
      const quiz = await createApprovedQuiz();
      const res = await http().get('/quizzes').query({ status: 'APPROVED', limit: 100 }).set('Authorization', `Bearer ${facultyAToken}`).expect(200);
      const row = res.body.items.find((q: { id: string }) => q.id === quiz.id);
      expect(row.subject).toMatchObject({ code: `DBMS-${suffix}`, name: 'DBMS' });
      expect(row.batchLabels).toEqual(['2026 A']);
      expect(row).not.toHaveProperty('batches');
    });
  });

  describe('GET /exam-sessions/board', () => {
    const board = (token: string, query: Record<string, string>) =>
      http().get('/exam-sessions/board').query(query).set('Authorization', `Bearer ${token}`);

    it('lists the owner’s session with its subjects and counts, and hides it from an unrelated faculty', async () => {
      const name = `Board Own ${suffix}`;
      const session = await createSession(facultyAToken, { name });
      expect((await attach(session.id, [(await createApprovedQuiz()).id])).status).toBe(200);

      const own = await board(facultyAToken, { tab: 'upcoming', q: name }).expect(200);
      expect(own.body.items).toHaveLength(1);
      expect(own.body.items[0]).toMatchObject({
        id: session.id,
        quizCount: 1,
        roomCount: 0,
        roomNumbers: [],
        studentCount: 0,
        seatedRooms: 0,
        invigilatedRooms: 0,
        roomsRequested: false,
        pendingRoomRequest: false,
        pendingSuspension: false,
        ownerName: 'Faculty A',
      });
      expect(own.body.items[0].subjects).toEqual([{ id: dbmsSubjectId, code: `DBMS-${suffix}`, name: 'DBMS' }]);
      expect(own.body.subjects).toEqual(expect.arrayContaining([expect.objectContaining({ id: dbmsSubjectId })]));
      expect(Object.keys(own.body.summary).sort()).toEqual(
        ['active', 'completedThisMonth', 'needsAction', 'today', 'todayInProgress', 'todayNextStart', 'waitingOnAdmin'].sort(),
      );

      // Searching by subject code finds it too; the subject filter narrows to it.
      expect(
        (await board(facultyAToken, { tab: 'upcoming', q: `DBMS-${suffix}` }).expect(200)).body.items.map((i: { id: string }) => i.id),
      ).toContain(session.id);
      expect((await board(facultyAToken, { tab: 'upcoming', q: name, subjectId: dbmsSubjectId }).expect(200)).body.items).toHaveLength(1);

      expect((await board(facultyBToken, { tab: 'upcoming', q: name }).expect(200)).body.items).toHaveLength(0);
      expect((await board(adminToken, { tab: 'upcoming', q: name }).expect(200)).body.items).toHaveLength(1);
    });

    it('puts a draft under the faculty’s "Needs action" but not the admin’s; a pending suspension flips that', async () => {
      const name = `Board Action ${suffix}`;
      const session = await createSession(facultyAToken, { name });
      expect((await attach(session.id, [(await createApprovedQuiz()).id])).status).toBe(200);

      expect((await board(facultyAToken, { tab: 'needs_action', q: name }).expect(200)).body.items).toHaveLength(1);
      expect((await board(adminToken, { tab: 'needs_action', q: name }).expect(200)).body.items).toHaveLength(0);

      await http()
        .post(`/exam-sessions/${session.id}/suspension-request`)
        .set('Authorization', `Bearer ${facultyAToken}`)
        .send({ reason: 'Venue unavailable on that day' })
        .expect(201);

      expect((await board(facultyAToken, { tab: 'needs_action', q: name }).expect(200)).body.items).toHaveLength(0);
      const adminView = await board(adminToken, { tab: 'needs_action', q: name }).expect(200);
      expect(adminView.body.items).toHaveLength(1);
      expect(adminView.body.items[0].pendingSuspension).toBe(true);
    });

    it('moves a cancelled session from Upcoming to Cancelled', async () => {
      const name = `Board Cancelled ${suffix}`;
      const session = await createSession(facultyAToken, { name });
      expect((await attach(session.id, [(await createApprovedQuiz()).id])).status).toBe(200);
      await cancelViaSuspension(session.id);

      expect((await board(facultyAToken, { tab: 'upcoming', q: name }).expect(200)).body.items).toHaveLength(0);
      const cancelled = await board(facultyAToken, { tab: 'cancelled', q: name }).expect(200);
      expect(cancelled.body.items.map((i: { id: string; status: string }) => [i.id, i.status])).toEqual([[session.id, 'CANCELLED']]);
    });

    it('rejects an unknown tab, range or status (400)', async () => {
      await board(facultyAToken, { tab: 'everything' }).expect(400);
      await board(facultyAToken, { tab: 'upcoming', range: 'year' }).expect(400);
      await board(facultyAToken, { tab: 'upcoming', status: 'NOPE' }).expect(400);
    });
  });
});
