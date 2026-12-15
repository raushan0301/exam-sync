import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import request from 'supertest';
import * as argon2 from 'argon2';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/common/prisma/prisma.service';

/**
 * Two faculty members, two subjects, two classes, ONE room at the same time — through the real API, from asking to share
 * until both classes have seats. Every exam here keeps its own session.
 */
describe('Two faculty share one room at the same time (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let admin: string;
  let drA: string;
  let drB: string;
  let drC: string;

  const suffix = Date.now().toString(36);
  const password = 'CorrectHorseBatteryStaple1!';
  const building = `Bldg-SH-${suffix}`;
  const ids: Record<string, string> = {};

  const http = () => request(app.getHttpServer());
  const post = (path: string, token: string, body: object = {}) => http().post(path).set('Authorization', `Bearer ${token}`).send(body);
  const get = (path: string, token: string) => http().get(path).set('Authorization', `Bearer ${token}`);

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleFixture.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
    await app.init();
    prisma = app.get(PrismaService);

    for (const name of ['ADMIN', 'FACULTY', 'STUDENT', 'INVIGILATOR']) await prisma.role.upsert({ where: { name }, create: { name }, update: {} });
    const passwordHash = await argon2.hash(password, { type: argon2.argon2id });
    const login = async (email: string) => (await http().post('/auth/login').send({ email, password }).expect(200)).body.access_token as string;

    const adminRole = await prisma.role.findUniqueOrThrow({ where: { name: 'ADMIN' } });
    await prisma.user.create({ data: { email: `sh-admin-${suffix}@test.local`, passwordHash, isActive: true, roles: { create: { roleId: adminRole.id } } } });
    admin = await login(`sh-admin-${suffix}@test.local`);

    ids.dept = (await prisma.department.create({ data: { name: 'CSE', code: `SH-${suffix}` } })).id;
    ids.program = (await prisma.program.create({ data: { departmentId: ids.dept, name: 'B.Tech', code: `SHP-${suffix}` } })).id;
    for (const key of ['A', 'B', 'C']) {
      ids[`subject${key}`] = (await prisma.subject.create({ data: { departmentId: ids.dept, code: `SH${key}-${suffix}`, name: `Subject ${key}` } })).id;
      ids[`batch${key}`] = (await prisma.batch.create({ data: { programId: ids.program, year: '2026', section: `SH${key}`, subsection: key } })).id;
      const email = `sh-${key}-${suffix}@test.local`;
      const faculty = await post('/faculty', admin, { name: `Dr ${key}`, email, department_id: ids.dept, employee_code: `SH${key}-${suffix}` }).expect(201);
      ids[`faculty${key}`] = faculty.body.id;
      await prisma.user.update({ where: { email }, data: { passwordHash, mustChangePassword: false } });
      await post('/faculty-assignments', admin, {
        faculty_id: faculty.body.id,
        subject_id: ids[`subject${key}`],
        batch_id: ids[`batch${key}`],
        academic_year: '2026',
        semester: 1,
        role: 'PRIMARY_INSTRUCTOR',
      }).expect(201);
      for (let i = 1; i <= 6; i++) {
        const student = await post('/students', admin, {
          name: `Student ${key}${i}`,
          email: `sh-s${key}${i}-${suffix}@test.local`,
          program_id: ids.program,
          batch_id: ids[`batch${key}`],
          roll_number: `SH${key}${i}-${suffix}`,
        }).expect(201);
        await post('/enrollments', admin, { student_id: student.body.id, subject_id: ids[`subject${key}`], batch_id: ids[`batch${key}`], academic_year: '2026', semester: 1 }).expect(201);
      }
    }
    [drA, drB, drC] = await Promise.all(['A', 'B', 'C'].map((k) => login(`sh-${k}-${suffix}@test.local`)));
  }, 120_000);

  afterAll(async () => {
    const users = (await prisma.user.findMany({ where: { email: { contains: suffix } }, select: { id: true } })).map((u) => u.id);
    const mySession = { examSession: { createdByAdminId: { in: users } } };
    const myQuiz = { subject: { departmentId: ids.dept } };
    await prisma.roomShareRequest.deleteMany({ where: { room: { building } } });
    await prisma.roomHold.deleteMany({ where: { room: { building } } });
    await prisma.seatingAssignment.deleteMany({ where: { seatingPlan: mySession } });
    await prisma.seatingPlan.deleteMany({ where: mySession });
    await prisma.examInvigilator.deleteMany({ where: mySession });
    await prisma.examSessionRoomStudent.deleteMany({ where: { examSessionRoom: mySession } });
    await prisma.examSessionRoomQuiz.deleteMany({ where: { examSessionRoom: mySession } });
    await prisma.examSessionRoom.deleteMany({ where: mySession });
    await prisma.quizStudentAssignment.deleteMany({ where: mySession });
    await prisma.examSessionQuiz.deleteMany({ where: mySession });
    await prisma.examSession.deleteMany({ where: { createdByAdminId: { in: users } } });
    await prisma.quizApprovalHistory.deleteMany({ where: { quiz: myQuiz } });
    await prisma.quizBatch.deleteMany({ where: { quiz: myQuiz } });
    await prisma.quiz.deleteMany({ where: myQuiz });
    await prisma.studentSubjectEnrollment.deleteMany({ where: myQuiz });
    await prisma.notification.deleteMany({ where: { recipientId: { in: users } } });
    await prisma.student.deleteMany({ where: { programId: ids.program } });
    await prisma.facultySubjectBatchAssignment.deleteMany({ where: myQuiz });
    await prisma.faculty.deleteMany({ where: { departmentId: ids.dept } });
    await prisma.roomSeat.deleteMany({ where: { room: { building } } });
    await prisma.room.deleteMany({ where: { building } });
    await prisma.subject.deleteMany({ where: { departmentId: ids.dept } });
    await prisma.batch.deleteMany({ where: { programId: ids.program } });
    await prisma.program.deleteMany({ where: { id: ids.program } });
    await prisma.department.deleteMany({ where: { id: ids.dept } });
    await app.close();
  }, 60_000);

  let rooms = 0;
  async function createRoom(rows: number, columns: number): Promise<string> {
    rooms += 1;
    const res = await post('/rooms', admin, { building, floor: 1, room_number: `SH${rooms}`, capacity: rows * columns, rows, columns }).expect(201);
    return res.body.id;
  }

  const tokenOf = (key: string) => ({ A: drA, B: drB, C: drC })[key] as string;

  let quizzes = 0;
  async function draftQuiz(key: string, date: string, time = '10:00', roomIds: string[] = []): Promise<{ id: string; version: number }> {
    quizzes += 1;
    const token = tokenOf(key);
    const created = await post('/quizzes', token, {
      title: `${key} quiz ${quizzes}`,
      subject_id: ids[`subject${key}`],
      batch_ids: [ids[`batch${key}`]],
      academic_year: '2026',
      semester: 1,
      student_count: 6,
      preferred_date: date,
      preferred_time: time,
    }).expect(201);
    await http()
      .patch(`/quizzes/${created.body.id}`)
      .set('Authorization', `Bearer ${token}`)
      .set('If-Match', String(created.body.version))
      .send({ duration_minutes: 60, quiz_type: 'QUIZ' })
      .expect(200);
    if (roomIds.length > 0) await post(`/quizzes/${created.body.id}/rooms/request`, token, { room_ids: roomIds }).expect(201);
    return created.body;
  }

  const approve = (quizId: string, version: number) => post(`/quizzes/${quizId}/approve`, admin).set('If-Match', String(version));

  /** An approved quiz (no rooms unless given) in its own exam session, students assigned, ready to ask for rooms. */
  async function sessionFor(key: string, date: string, start: string, end: string): Promise<string> {
    const token = tokenOf(key);
    const quiz = await draftQuiz(key, date, start);
    const submitted = await post(`/quizzes/${quiz.id}/submit`, token).expect(201);
    await approve(quiz.id, submitted.body.version).expect(201);
    const session = await post('/exam-sessions', token, { name: `${key} session ${quizzes}`, session_date: date, start_time: start, end_time: end }).expect(201);
    await http().patch(`/exam-sessions/${session.body.id}/quizzes`).set('Authorization', `Bearer ${token}`).send({ add: [quiz.id], remove: [] }).expect(200);
    await post(`/exam-sessions/${session.body.id}/assign-students`, token).expect(202);
    return session.body.id;
  }

  const ask = (sessionId: string, key: string, roomIds: string[]) => post(`/exam-sessions/${sessionId}/rooms/request`, tokenOf(key), { room_ids: roomIds });
  const allocate = (sessionId: string, roomIds?: string[]) => post(`/exam-sessions/${sessionId}/rooms/allocate`, admin, roomIds ? { room_ids: roomIds } : {});
  const incoming = async (token: string, roomId: string) =>
    ((await get('/room-shares', token).expect(200)).body as any[]).filter((s) => s.direction === 'INCOMING' && s.room.id === roomId);

  it('exam sessions: the second teacher sees the room, asks, the first agrees, the admin approves, and both classes get different seats', async () => {
    const room = await createRoom(4, 4); // 16 seats for 6 + 6 students
    const a = await sessionFor('A', '2031-03-03', '10:00', '11:00');
    await ask(a, 'A', [room]).expect(201);
    await allocate(a).expect(201);

    // Dr B's exam only overlaps (10:30–11:30): the room is offered, with who is there and how many seats are left.
    const b = await sessionFor('B', '2031-03-03', '10:30', '11:30');
    const suggest = await get(`/exam-sessions/${b}/rooms/suggest`, drB).expect(200);
    const option = suggest.body.allRooms.find((r: any) => r.roomId === room);
    expect(option).toMatchObject({ capacity: 10, sharedWith: [{ ownerName: 'Dr A', stage: 'ALLOCATED', needsAgreement: true, seats: 6, startTime: '10:00', endTime: '11:00' }] });

    await ask(b, 'B', [room]).expect(201);
    const [request] = await incoming(drA, room);
    expect(request).toMatchObject({ status: 'PENDING', requesterName: 'Dr B', seatsRequested: 6, startTime: '10:30', endTime: '11:30' });

    // The admin sees what it is waiting for, and cannot approve before Dr A agrees.
    const before = await get(`/exam-sessions/${b}/rooms/preview`, admin).expect(200);
    expect(before.body.requestedRooms[0]).toMatchObject({ available: false, needsAgreement: true });
    const tooEarly = await allocate(b).expect(409);
    expect(tooEarly.body.message).toMatch(/Waiting for Dr A to agree/);

    await post(`/room-shares/${request.id}/accept`, drB).expect(404); // only Dr A may answer
    await post(`/room-shares/${request.id}/accept`, drA).expect(201);
    const after = await get(`/exam-sessions/${b}/rooms/preview`, admin).expect(200);
    expect(after.body.requestedRooms[0]).toMatchObject({ available: true, freeSeats: 10 });
    await allocate(b).expect(201);

    for (const [sessionId, token] of [[a, drA], [b, drB]] as const) {
      await post(`/exam-sessions/${sessionId}/seating/generate`, token, { room_id: room, strategy: 'SEQUENTIAL' }).expect((r) => {
        if (r.status >= 300) throw new Error(`generate ${r.status}: ${JSON.stringify(r.body)}`);
      });
    }
    const seats = await prisma.seatingAssignment.findMany({
      where: { seatingPlan: { roomId: room, status: { in: ['DRAFT', 'VALIDATED', 'FINALIZED'] } } },
      select: { seatId: true, seatingPlan: { select: { examSessionId: true } } },
    });
    expect(seats).toHaveLength(12);
    expect(new Set(seats.map((s) => s.seatId)).size).toBe(12); // nobody shares a seat
    expect(new Set(seats.map((s) => s.seatingPlan.examSessionId))).toEqual(new Set([a, b]));

    // A third exam at that time is refused, and the room is listed with the reason instead of vanishing.
    const c = await sessionFor('C', '2031-03-03', '10:30', '11:30');
    const third = await get(`/exam-sessions/${c}/rooms/suggest`, drC).expect(200);
    expect(third.body.allRooms.some((r: any) => r.roomId === room)).toBe(false);
    expect(third.body.closedRooms.find((r: any) => r.roomId === room)).toMatchObject({ reason: 'TWO_EXAMS' });
    await ask(c, 'C', [room]).expect(409);
  }, 60_000);

  it('declined: the session goes back to choosing rooms with the reason, and can ask for another one', async () => {
    const room = await createRoom(4, 4);
    const other = await createRoom(3, 3);
    const a = await sessionFor('A', '2031-03-04', '10:00', '11:00');
    await ask(a, 'A', [room]).expect(201);
    await allocate(a).expect(201);
    const b = await sessionFor('B', '2031-03-04', '10:00', '11:00');
    await ask(b, 'B', [room]).expect(201);

    const [request] = await incoming(drA, room);
    await post(`/room-shares/${request.id}/decline`, drA, { reason: 'I need the whole room.' }).expect(201);

    const session = await get(`/exam-sessions/${b}`, drB).expect(200);
    expect(session.body.status).toBe('ASSIGNING_STUDENTS');
    expect(session.body.roomRejectionReason).toMatch(/Dr A declined to share .*I need the whole room\./);
    await ask(b, 'B', [other]).expect(201);
    await allocate(b).expect(201);
  }, 60_000);

  it('both still waiting for the admin: the second asks the first, even before either has the room', async () => {
    const room = await createRoom(4, 4);
    const a = await sessionFor('A', '2031-03-05', '10:00', '11:00');
    await ask(a, 'A', [room]).expect(201);
    const b = await sessionFor('B', '2031-03-05', '10:00', '11:00');
    await ask(b, 'B', [room]).expect(201);
    expect(await incoming(drA, room)).toHaveLength(1);
    expect(await incoming(drB, room)).toHaveLength(0);
    await post(`/room-shares/${(await incoming(drA, room))[0].id}/accept`, drA).expect(201);
    await allocate(b).expect(201); // the order the admin approves in does not matter
    await allocate(a).expect(201);
  }, 60_000);

  it('taken meanwhile: an approval that now needs an agreement asks for it instead of getting stuck', async () => {
    const room = await createRoom(4, 4);
    const a = await sessionFor('A', '2031-03-06', '10:00', '11:00');
    const b = await sessionFor('B', '2031-03-06', '10:00', '11:00');
    await ask(b, 'B', [room]).expect(201);
    // Simulates a room given to Dr A in between, without Dr A having been asked.
    await ask(a, 'A', [room]).expect(201);
    await prisma.roomShareRequest.deleteMany({ where: { roomId: room } });
    await allocate(a).expect(409); // asks Dr B, who was there first
    expect(await incoming(drB, room)).toHaveLength(1);
  }, 60_000);

  it('cancelled or sent back: waiting requests are withdrawn', async () => {
    const room = await createRoom(4, 4);
    const a = await sessionFor('A', '2031-03-07', '10:00', '11:00');
    await ask(a, 'A', [room]).expect(201);
    await allocate(a).expect(201);
    const b = await sessionFor('B', '2031-03-07', '10:00', '11:00');
    await ask(b, 'B', [room]).expect(201);
    await post(`/exam-sessions/${b}/rooms/reject`, admin, { reason: 'Please pick another day.' }).expect(201);
    expect((await incoming(drA, room)).map((s) => s.status)).toEqual(['CANCELLED']);
  }, 60_000);

  it('quizzes: two teachers can also agree while planning, and a full room is refused', async () => {
    const room = await createRoom(4, 4);
    const a = await draftQuiz('A', '2031-03-10', '10:00', [room]);
    const aSubmitted = await post(`/quizzes/${a.id}/submit`, drA).expect(201);
    const b = await draftQuiz('B', '2031-03-10', '10:30');
    const suggest = await get(`/quizzes/${b.id}/rooms/suggest`, drB).expect(200);
    expect(suggest.body.allRooms.find((r: any) => r.roomId === room)).toMatchObject({ capacity: 10, sharedWith: [{ ownerName: 'Dr A', stage: 'REQUESTED' }] });
    await post(`/quizzes/${b.id}/rooms/request`, drB, { room_ids: [room] }).expect(201);
    const bSubmitted = await post(`/quizzes/${b.id}/submit`, drB).expect(201);
    await approve(b.id, bSubmitted.body.version).expect(409);
    await post(`/room-shares/${(await incoming(drA, room))[0].id}/accept`, drA).expect(201);
    await approve(a.id, aSubmitted.body.version).expect(201);
    await approve(b.id, bSubmitted.body.version).expect(201);

    const tiny = await createRoom(2, 3); // exactly Dr A's 6 students
    const a2 = await sessionFor('A', '2031-03-11', '10:00', '11:00');
    await ask(a2, 'A', [tiny]).expect(201);
    await allocate(a2).expect(201);
    const b2 = await sessionFor('B', '2031-03-11', '10:00', '11:00');
    const full = await get(`/exam-sessions/${b2}/rooms/suggest`, drB).expect(200);
    expect(full.body.closedRooms.find((r: any) => r.roomId === tiny)).toMatchObject({ reason: 'FULL' });
    const refused = await ask(b2, 'B', [tiny]).expect(409);
    expect(refused.body.details[0].message).toMatch(/no free seats left/);
  }, 60_000);

  describe('seating both classes together', () => {
    /** Dr A and Dr B, both allocated to one new room, at the seating step. */
    async function sharedPair(date: string, rows = 4, columns = 4) {
      const room = await createRoom(rows, columns);
      const a = await sessionFor('A', date, '10:00', '11:00');
      await ask(a, 'A', [room]).expect(201);
      await allocate(a).expect(201);
      const b = await sessionFor('B', date, '10:30', '11:30');
      await ask(b, 'B', [room]).expect(201);
      await post(`/room-shares/${(await incoming(drA, room))[0].id}/accept`, drA).expect(201);
      await allocate(b).expect(201);
      return { room, a, b };
    }
    const together = (own: string, partner: string, room: string, token: string, strategy = 'ALTERNATE_SUBJECT') =>
      post(`/exam-sessions/${own}/seating/together`, token, { room_id: room, partner_session_id: partner, strategy });
    const currentPlan = async (sessionId: string, room: string, token: string) => {
      const { seating_plan_id } = (await get(`/exam-sessions/${sessionId}/seating/current?room_id=${room}`, token).expect(200)).body;
      return seating_plan_id ? (await get(`/seating-plans/${seating_plan_id}`, token).expect(200)).body : null;
    };
    const sameClassNeighbours = (plan: any) => {
      const at = new Set(plan.assignments.map((x: any) => `${x.seat.rowIndex}:${x.seat.colIndex}`));
      return plan.assignments.filter((x: any) => at.has(`${x.seat.rowIndex}:${x.seat.colIndex + 1}`) || at.has(`${x.seat.rowIndex + 1}:${x.seat.colIndex}`)).length;
    };

    it('either teacher arranges both: papers alternate, each exam keeps its own plan, the other teacher is told', async () => {
      const { room, a, b } = await sharedPair('2031-04-01', 3, 4); // 12 seats for 6 + 6: completely full
      await post(`/exam-sessions/${a}/seating/generate`, drA, { room_id: room, strategy: 'SEQUENTIAL' }).expect(202);
      const oldPlan = await currentPlan(a, room, drA);
      const shared = (await get(`/exam-sessions/${b}/seating/shared?room_id=${room}`, drB).expect(200)).body;
      expect(shared.partners).toEqual([
        expect.objectContaining({ examSessionId: a, facultyNames: ['Dr A'], students: 6, planStatus: 'VALIDATED', mode: 'TOGETHER', blockedReason: null }),
      ]);

      await together(b, a, room, drB).expect(202);
      const [planA, planB] = [await currentPlan(a, room, drA), await currentPlan(b, room, drB)];
      expect(planA.id).not.toBe(oldPlan.id);
      for (const plan of [planA, planB]) {
        expect(plan).toMatchObject({ status: 'VALIDATED', strategy: 'ALTERNATE_SUBJECT', sharedSeating: 'TOGETHER' });
        expect(plan.assignments).toHaveLength(6);
        expect(plan.takenByOthers).toHaveLength(6);
        expect(sameClassNeighbours(plan)).toBe(0);
      }
      const told = await prisma.notification.findMany({ where: { eventType: 'SEATING_ARRANGED_TOGETHER', payload: { path: ['exam_session_id'], equals: a } } });
      expect(told.length).toBeGreaterThan(0);
      expect(told[0].payload).toMatchObject({ arranged_by: 'Dr B', replaced: true });

      // Each teacher still finalizes their own exam.
      await post(`/seating-plans/${planB.id}/finalize`, drB).expect(201);
      expect((await currentPlan(a, room, drA)).status).toBe('VALIDATED');
      await post(`/seating-plans/${planA.id}/finalize`, drA).expect(201);
      await together(a, b, room, drA).expect(409);
    }, 60_000);

    it('a finalized class never moves: the other one is fitted around it', async () => {
      const { room, a, b } = await sharedPair('2031-04-02');
      await together(a, b, room, drA, 'ALTERNATE_BATCH').expect(202);
      const planA = await currentPlan(a, room, drA);
      await post(`/seating-plans/${planA.id}/finalize`, drA).expect(201);
      expect((await get(`/exam-sessions/${b}/seating/shared?room_id=${room}`, drB).expect(200)).body.partners[0]).toMatchObject({ mode: 'AROUND', planStatus: 'FINALIZED' });

      await together(b, a, room, drB).expect(202);
      const after = await currentPlan(a, room, drA);
      expect(after).toMatchObject({ id: planA.id, status: 'FINALIZED' });
      expect(after.assignments.map((x: any) => x.seatId).sort()).toEqual(planA.assignments.map((x: any) => x.seatId).sort());
      const planB = await currentPlan(b, room, drB);
      expect(planB).toMatchObject({ status: 'VALIDATED', sharedSeating: 'AROUND' });
      const seatsA = new Set(after.assignments.map((x: any) => x.seatId));
      expect(planB.assignments.some((x: any) => seatsA.has(x.seatId))).toBe(false);
    }, 60_000);

    it('one teacher seating only their own class again ends the shared pattern, without touching the other plan', async () => {
      const { room, a, b } = await sharedPair('2031-04-03');
      await together(a, b, room, drA).expect(202);
      const planB = await currentPlan(b, room, drB);
      await post(`/exam-sessions/${a}/seating/regenerate`, drA, { room_id: room, strategy: 'SEQUENTIAL' }).expect(202);
      const after = await currentPlan(b, room, drB);
      expect(after).toMatchObject({ id: planB.id, sharedSeating: null });
    }, 60_000);

    it('refuses strangers, exams that do not share the room, Sequential, and two clicks at once never double-seat', async () => {
      const { room, a, b } = await sharedPair('2031-04-04');
      const elsewhere = await sessionFor('C', '2031-04-04', '10:00', '11:00');
      await together(a, b, room, drC).expect(404);
      await together(a, elsewhere, room, drA).expect(409);
      // B's own exam asked for more rooms: its seating is paused, so A can't rearrange it.
      await prisma.examSession.update({ where: { id: b }, data: { status: 'ROOM_ALLOCATION' } });
      expect((await get(`/exam-sessions/${a}/seating/shared?room_id=${room}`, drA).expect(200)).body.partners[0].blockedReason).toEqual(expect.any(String));
      await together(a, b, room, drA).expect(409);
      await prisma.examSession.update({ where: { id: b }, data: { status: 'SEATING_GENERATION' } });
      await together(a, b, room, drA, 'SEQUENTIAL').expect(400);
      const results = await Promise.all([together(a, b, room, drA), together(b, a, room, drB)]);
      expect(results.some((r) => r.status === 202)).toBe(true);
      expect(results.every((r) => [202, 409].includes(r.status))).toBe(true);
      const live = await prisma.seatingPlan.findMany({ where: { roomId: room, status: { not: 'SUPERSEDED' } }, include: { assignments: true } });
      expect(live).toHaveLength(2);
      const used = live.flatMap((p) => p.assignments.map((x) => x.seatId));
      expect(new Set(used).size).toBe(12);
    }, 60_000);
  });
});
