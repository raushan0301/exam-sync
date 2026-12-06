import { ExamSessionLiveService } from './exam-session-live.service';
import { AuthenticatedUser, ROLE } from '../../common/auth/auth.types';

const SESSION = 'session-1';
const ADMIN: AuthenticatedUser = { id: 'admin-user', roles: [ROLE.ADMIN] } as AuthenticatedUser;
const FACULTY: AuthenticatedUser = { id: 'fac-user', roles: [ROLE.FACULTY] } as AuthenticatedUser;

function build() {
  const prisma = {
    examSessionRoom: {
      findMany: jest.fn().mockResolvedValue([
        { roomId: 'r1', room: { roomNumber: 'A-101', building: 'Block A', floor: 1 } },
        { roomId: 'r2', room: { roomNumber: 'A-102', building: 'Block A', floor: 1 } },
      ]),
    },
    seatingPlan: {
      findMany: jest.fn().mockResolvedValue([
        { roomId: 'r1', _count: { assignments: 5 } },
        { roomId: 'r2', _count: { assignments: 3 } },
      ]),
    },
    examInvigilator: {
      findMany: jest.fn().mockResolvedValue([
        { roomId: 'r1', role: 'ASSISTANT_INVIGILATOR', facultyId: 'f2', faculty: { name: 'Prof. Iyer' } },
        { roomId: 'r1', role: 'LEAD_INVIGILATOR', facultyId: 'f1', faculty: { name: 'Dr. Menon' } },
      ]),
    },
    attendance: {
      findMany: jest.fn().mockResolvedValue([
        { status: 'PRESENT', seat: { roomId: 'r1' } },
        { status: 'PRESENT', seat: { roomId: 'r1' } },
        { status: 'ABSENT', seat: { roomId: 'r1' } },
        { status: 'LATE', seat: { roomId: 'r1' } },
        { status: 'MEDICAL', seat: { roomId: 'r2' } },
      ]),
    },
    auditLog: {
      findMany: jest.fn().mockResolvedValue([
        { createdAt: new Date('2026-12-20T05:00:00Z'), newValue: { status: 'DRAFT' }, actor: { faculty: { name: 'Dr. Menon' }, roles: [] } },
        // a reschedule also carries the (unchanged) status
        { createdAt: new Date('2026-12-20T06:00:00Z'), newValue: { status: 'DRAFT' }, actor: { faculty: { name: 'Dr. Menon' }, roles: [] } },
        { createdAt: new Date('2026-12-21T04:30:00Z'), newValue: { status: 'IN_PROGRESS' }, actor: { faculty: { name: 'Dr. Menon' }, roles: [] } },
        {
          createdAt: new Date('2026-12-21T07:04:00Z'),
          newValue: { status: 'COMPLETED' },
          actor: { faculty: null, roles: [{ role: { name: 'ADMIN' } }] },
        },
      ]),
    },
    incident: {
      findMany: jest
        .fn()
        // per-room counts
        .mockResolvedValueOnce([
          { roomId: 'r1', status: 'OPEN', severity: 'MEDIUM' },
          { roomId: 'r1', status: 'UNDER_REVIEW', severity: 'HIGH' },
          { roomId: 'r1', status: 'RESOLVED', severity: 'CRITICAL' },
        ])
        // feed
        .mockResolvedValueOnce([
          {
            id: 'i1',
            incidentType: 'UNAUTHORIZED_MATERIAL',
            severity: 'HIGH',
            status: 'OPEN',
            createdAt: new Date('2026-12-21T05:04:00Z'),
            student: { rollNumber: 'CS24-041' },
            room: { roomNumber: 'A-101' },
            seat: { seatLabel: 'C1' },
            reportedByFaculty: { name: 'Dr. Menon' },
          },
        ]),
    },
  };
  const access = { findScoped: jest.fn().mockResolvedValue({ id: SESSION }) };
  const facultyService = { findByUserId: jest.fn().mockResolvedValue({ id: 'f1' }) };
  const service = new ExamSessionLiveService(prisma as never, access as never, facultyService as never);
  return { service, prisma, access, facultyService };
}

describe('ExamSessionLiveService.getLive', () => {
  it('checks access with the same scoping as GET :id', async () => {
    const { service, access } = build();
    await service.getLive(SESSION, ADMIN);
    expect(access.findScoped).toHaveBeenCalledWith(SESSION, ADMIN);
  });

  it('counts seated / present / absent / late / other / unmarked per room and in total', async () => {
    const { service } = build();
    const live = await service.getLive(SESSION, ADMIN);
    const [r1, r2] = live.rooms;
    expect(r1).toMatchObject({ roomNumber: 'A-101', seated: 5, present: 2, absent: 1, late: 1, other: 0, unmarked: 1 });
    expect(r2).toMatchObject({ roomNumber: 'A-102', seated: 3, present: 0, absent: 0, late: 0, other: 1, unmarked: 2 });
    expect(live.totals).toEqual({ seated: 8, present: 2, absent: 1, late: 1, other: 1, unmarked: 3 });
  });

  it('lists the lead invigilator first and counts open incidents with their highest severity', async () => {
    const { service } = build();
    const live = await service.getLive(SESSION, ADMIN);
    expect(live.rooms[0].invigilators.map((i) => i.name)).toEqual(['Dr. Menon', 'Prof. Iyer']);
    expect(live.rooms[0].incidents).toEqual({ total: 3, open: 2, highestOpenSeverity: 'HIGH' });
    expect(live.rooms[1].incidents).toEqual({ total: 0, open: 0, highestOpenSeverity: null });
  });

  it('returns the feed with roll number, room, seat and reporter only', async () => {
    const { service } = build();
    const live = await service.getLive(SESSION, ADMIN);
    expect(live.incidents).toEqual([
      expect.objectContaining({
        id: 'i1',
        type: 'UNAUTHORIZED_MATERIAL',
        severity: 'HIGH',
        studentLabel: 'CS24-041',
        roomNumber: 'A-101',
        seatLabel: 'C1',
        reportedBy: 'Dr. Menon',
      }),
    ]);
  });

  it('returns the status lifecycle (changes only) and incident totals by severity', async () => {
    const { service } = build();
    const live = await service.getLive(SESSION, ADMIN);
    expect(live.lifecycle).toEqual([
      { status: 'DRAFT', at: new Date('2026-12-20T05:00:00Z'), actorName: 'Dr. Menon' },
      { status: 'IN_PROGRESS', at: new Date('2026-12-21T04:30:00Z'), actorName: 'Dr. Menon' },
      { status: 'COMPLETED', at: new Date('2026-12-21T07:04:00Z'), actorName: 'Admin' },
    ]);
    expect(live.incidentTotals).toEqual({ total: 3, open: 2, bySeverity: { LOW: 0, MEDIUM: 1, HIGH: 1, CRITICAL: 1 } });
  });

  it('ADMIN: sees every incident of the session and has no rooms of their own', async () => {
    const { service, prisma } = build();
    const live = await service.getLive(SESSION, ADMIN);
    expect(prisma.incident.findMany.mock.calls[0][0].where).toEqual({ examSessionId: SESSION });
    expect(live.rooms.every((r) => !r.mine)).toBe(true);
  });

  it('FACULTY: only incidents they reported, and "mine" marks the rooms they invigilate', async () => {
    const { service, prisma } = build();
    const live = await service.getLive(SESSION, FACULTY);
    for (const call of prisma.incident.findMany.mock.calls) {
      expect(call[0].where).toEqual({ examSessionId: SESSION, reportedByFacultyId: 'f1' });
    }
    expect(live.rooms.map((r) => r.mine)).toEqual([true, false]);
  });

  it('FACULTY without a faculty profile: matches no incidents', async () => {
    const { service, prisma, facultyService } = build();
    facultyService.findByUserId.mockResolvedValue(null);
    await service.getLive(SESSION, FACULTY);
    expect(prisma.incident.findMany.mock.calls[0][0].where.reportedByFacultyId).toBe('00000000-0000-0000-0000-000000000000');
  });
});
