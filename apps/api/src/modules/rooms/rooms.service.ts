import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { ExamSessionStatus, Prisma, Room, RoomAvailability, RoomSeat, RoomStatus, SeatingPlanStatus, SeatInactiveReason, ImportJob } from '@exam-sync/db';
import { PrismaService } from '../../common/prisma/prisma.service';
import { AuditHookService } from '../../common/audit/audit-hook.service';
import { AuthenticatedUser } from '../../common/auth/auth.types';
import {
  cursorFindManyArgs,
  PaginatedResult,
  resolveLimit,
  toPaginatedResult,
} from '../../common/pagination/paginate';
import { ImportJobsService } from '../../common/import-jobs/import-jobs.service';
import { RoomHoldsService } from '../../common/room-holds/room-holds.service';
import { ImportRowResult } from '../../common/import-jobs/import-jobs.types';
import { parseExcelBuffer } from '../../common/bulk-import/parse-excel';
import { generateExcelTemplate } from '../../common/bulk-import/generate-template';
import { CreateRoomDto } from './dto/create-room.dto';
import { UpdateRoomDto } from './dto/update-room.dto';
import { UpdateSeatDto } from './dto/update-seat.dto';
import { CreateAvailabilityBlockDto } from './dto/create-availability-block.dto';
import { assertValidImportRow } from '../../common/bulk-import/validate-row';
import { wallClockDate } from '../../common/exam-clock';
import { roomLabel } from '../../common/room-label';

export interface ListRoomsParams {
  cursor?: string;
  limit?: number;
  search?: string;
  status?: RoomStatus;
  building?: string;
  minCapacity?: number;
}

export interface FindAvailableRoomsParams {
  date: string;
  start_time: string;
  end_time: string;
  min_capacity?: number;
}

/**
 * Owns `rooms` + `room_seats` + `room_availability` (ARCHITECTURE.md §R,
 * IMPLEMENTATION_PLAN.md Phase 11: "rooms, seats, availability calendar").
 *
 * Deliberately does NOT touch `exam_session_rooms` or the BR-018 exclusion
 * constraint — that table/constraint is Phase 12's own DB-changes item
 * (§S "Room Allocation Algorithm"), built on top of what this phase
 * creates. `findAvailable` below checks ONLY `rooms.status` and
 * `room_availability` blocks (this phase's own data) — it does NOT check
 * for existing session bookings, since there is no booking table yet;
 * Phase 12's real allocation flow re-validates against `exam_session_rooms`
 * itself once that exists.
 */
@Injectable()
export class RoomsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditHook: AuditHookService,
    private readonly importJobsService: ImportJobsService,
    private readonly roomHolds: RoomHoldsService,
  ) { }

  /**
   * `POST /rooms` (ADMIN). Immediately generates the room's `room_seats`
   * map from `rows`×`columns` (IMPLEMENTATION_PLAN.md test note) —
   * `A1..A{columns}`, `B1..`, etc., extending past single letters (`AA1`)
   * for `rows` > 26 the same way spreadsheet columns do, since the
   * documented example (`'A1'`) never states a row-count ceiling.
   */
  async create(dto: CreateRoomDto, actor: AuthenticatedUser): Promise<Room> {
    const room = await this.prisma
      .$transaction(async (tx) => {
        const created = await tx.room.create({
          data: {
            building: dto.building,
            floor: dto.floor,
            roomNumber: dto.room_number,
            capacity: dto.capacity,
            rows: dto.rows,
            columns: dto.columns,
            accessibilityInfo: dto.accessibility_info as Prisma.InputJsonValue | undefined,
          },
        });

        const seats: Prisma.RoomSeatCreateManyInput[] = [];
        for (let rowIndex = 0; rowIndex < dto.rows; rowIndex++) {
          for (let colIndex = 0; colIndex < dto.columns; colIndex++) {
            seats.push({
              roomId: created.id,
              seatLabel: `${this.rowLabel(rowIndex)}${colIndex + 1}`,
              rowIndex,
              colIndex,
            });
          }
        }
        await tx.roomSeat.createMany({ data: seats });

        await this.auditHook.record(
          {
            actor,
            action: 'CREATE',
            entityType: 'Room',
            entityId: created.id,
            newValue: created,
          },
          tx,
        );

        return created;
      })
      .catch((err) => this.mapUniqueViolation(err, dto.building, dto.room_number));

    return room;
  }

  async findById(id: string): Promise<Room> {
    const room = await this.prisma.room.findUnique({ where: { id } });
    if (!room) {
      throw new NotFoundException();
    }
    return room;
  }

  /** `GET /rooms` — open to any authenticated role (per the user's explicit Phase 11 authorization decision: "ADMIN write, any authenticated role can read"). */
  async list(params: ListRoomsParams): Promise<PaginatedResult<Room & { activeSeats: number; accessibleSeats: number }>> {
    const limit = resolveLimit(params.limit);

    const rows = await this.prisma.room.findMany({
      ...cursorFindManyArgs(params.cursor, limit),
      where: {
        status: params.status,
        building: params.building,
        ...(params.minCapacity !== undefined ? { capacity: { gte: params.minCapacity } } : {}),
        ...(params.search
          ? {
            OR: [
              { building: { contains: params.search, mode: 'insensitive' } },
              { roomNumber: { contains: params.search, mode: 'insensitive' } },
            ],
          }
          : {}),
      },
      orderBy: { createdAt: 'asc' },
    });

    // Seat counts for the list (one grouped query for the page, not one per room).
    const counts = rows.length
      ? await this.prisma.roomSeat.groupBy({
        by: ['roomId', 'isActive', 'isAccessible'],
        where: { roomId: { in: rows.map((r) => r.id) } },
        _count: { _all: true },
      })
      : [];
    const items = rows.map((room) => {
      const mine = counts.filter((c) => c.roomId === room.id);
      return {
        ...room,
        activeSeats: mine.filter((c) => c.isActive).reduce((n, c) => n + c._count._all, 0),
        accessibleSeats: mine.filter((c) => c.isActive && c.isAccessible).reduce((n, c) => n + c._count._all, 0),
      };
    });

    return toPaginatedResult(items, limit);
  }

  /**
   * `PATCH /rooms/{id}` (ADMIN). A `status` transition to/from `INACTIVE`
   * is audited as DEACTIVATE/REACTIVATE (same convention as
   * SubjectsService's boolean `is_active`, adapted for this table's
   * 3-state enum); any other status change (e.g. ACTIVE <-> MAINTENANCE)
   * or field edit is a plain UPDATE.
   */
  async update(id: string, dto: UpdateRoomDto, actor: AuthenticatedUser): Promise<Room> {
    const existing = await this.findById(id);

    // Taking a room out of service would leave exams already allocated to it with nowhere to sit.
    if (dto.status && dto.status !== RoomStatus.ACTIVE && existing.status === RoomStatus.ACTIVE) {
      const exams = await this.upcomingExamsInRoom(id);
      if (exams.length > 0) {
        throw new ConflictException(
          `${roomLabel(existing)} is allocated to upcoming exam(s): ${describeExams(exams)}. Move them to another room before taking this room out of service.`,
        );
      }
    }

    const room = await this.prisma
      .$transaction(async (tx) => {
        const updated = await tx.room.update({
          where: { id },
          data: {
            building: dto.building,
            floor: dto.floor,
            roomNumber: dto.room_number,
            capacity: dto.capacity,
            status: dto.status,
            accessibilityInfo: dto.accessibility_info as Prisma.InputJsonValue | undefined,
          },
        });

        let action: 'UPDATE' | 'DEACTIVATE' | 'REACTIVATE' = 'UPDATE';
        if (dto.status && dto.status !== existing.status) {
          if (dto.status === RoomStatus.INACTIVE) {
            action = 'DEACTIVATE';
          } else if (existing.status === RoomStatus.INACTIVE) {
            action = 'REACTIVATE';
          }
        }

        await this.auditHook.record(
          {
            actor,
            action,
            entityType: 'Room',
            entityId: updated.id,
            oldValue: existing,
            newValue: updated,
          },
          tx,
        );

        return updated;
      })
      .catch((err) => this.mapUniqueViolation(err, dto.building, dto.room_number));

    return room;
  }

  /** Exams still to run (not cancelled/completed, today or later) with this room allocated; optionally only those overlapping a window. */
  private async upcomingExamsInRoom(
    roomId: string,
    window?: { date: Date; start: Date; end: Date },
  ): Promise<{ name: string; sessionDate: Date; startTime: Date }[]> {
    const today = new Date(`${wallClockDate(new Date())}T00:00:00.000Z`);
    const rows = await this.prisma.examSessionRoom.findMany({
      where: {
        roomId,
        examSession: {
          status: { notIn: [ExamSessionStatus.CANCELLED, ExamSessionStatus.COMPLETED] },
          ...(window
            ? { sessionDate: window.date, startTime: { lt: window.end }, endTime: { gt: window.start } }
            : { sessionDate: { gte: today } }),
        },
      },
      select: { examSession: { select: { name: true, sessionDate: true, startTime: true } } },
      orderBy: { examSession: { sessionDate: 'asc' } },
    });
    return rows.map((r) => r.examSession);
  }

  /**
   * `GET /rooms/{id}/exams` (ADMIN) — the room-detail summary: how many exams use the room this month (exam-time
   * calendar month, cancelled ones excluded) and the exams still to come, each with its seats and students seated.
   */
  async examsInRoom(roomId: string): Promise<{
    thisMonth: number;
    upcoming: { id: string; name: string; sessionDate: Date; startTime: Date; endTime: Date; status: ExamSessionStatus; allocatedCapacity: number; seated: number }[];
  }> {
    await this.findById(roomId);
    const todayText = wallClockDate(new Date());
    const today = new Date(`${todayText}T00:00:00.000Z`);
    const monthStart = new Date(`${todayText.slice(0, 7)}-01T00:00:00.000Z`);
    const monthEnd = new Date(Date.UTC(monthStart.getUTCFullYear(), monthStart.getUTCMonth() + 1, 1));
    const live = { status: { not: ExamSessionStatus.CANCELLED } };
    const [thisMonth, rows] = await Promise.all([
      this.prisma.examSessionRoom.count({ where: { roomId, examSession: { ...live, sessionDate: { gte: monthStart, lt: monthEnd } } } }),
      this.prisma.examSessionRoom.findMany({
        where: { roomId, examSession: { status: { notIn: [ExamSessionStatus.CANCELLED, ExamSessionStatus.COMPLETED] }, sessionDate: { gte: today } } },
        select: {
          allocatedCapacity: true,
          examSession: { select: { id: true, name: true, sessionDate: true, startTime: true, endTime: true, status: true } },
        },
        orderBy: [{ sessionDate: 'asc' }, { startTime: 'asc' }],
        take: 20,
      }),
    ]);
    const seatedRows = rows.length
      ? await this.prisma.seatingPlan.findMany({
        where: { roomId, examSessionId: { in: rows.map((r) => r.examSession.id) }, status: { in: ['VALIDATED', 'FINALIZED'] } },
        select: { examSessionId: true, _count: { select: { assignments: true } } },
      })
      : [];
    const seated = new Map(seatedRows.map((p) => [p.examSessionId, p._count.assignments]));
    return {
      thisMonth,
      upcoming: rows.map((r) => ({ ...r.examSession, allocatedCapacity: r.allocatedCapacity, seated: seated.get(r.examSession.id) ?? 0 })),
    };
  }

  /** `GET /rooms/{id}/seats`. */
  async listSeats(roomId: string): Promise<RoomSeat[]> {
    await this.findById(roomId);
    return this.prisma.roomSeat.findMany({
      where: { roomId },
      orderBy: [{ rowIndex: 'asc' }, { colIndex: 'asc' }],
    });
  }

  /** `PATCH /rooms/{id}/seats/{seatId}` (ADMIN) — individual seat disable/enable, or mark accessible. */
  async updateSeat(
    roomId: string,
    seatId: string,
    dto: UpdateSeatDto,
    actor: AuthenticatedUser,
  ): Promise<RoomSeat> {
    const existing = await this.prisma.roomSeat.findUnique({ where: { id: seatId } });
    if (!existing || existing.roomId !== roomId) {
      throw new NotFoundException();
    }

    // A seat a student is already seated on (in a plan of an exam still to run) cannot just disappear.
    if (dto.is_active === false && existing.isActive) {
      const used = await this.prisma.seatingAssignment.findFirst({
        where: {
          seatId,
          seatingPlan: {
            status: { in: [SeatingPlanStatus.DRAFT, SeatingPlanStatus.VALIDATED, SeatingPlanStatus.FINALIZED] },
            examSession: { status: { notIn: [ExamSessionStatus.CANCELLED, ExamSessionStatus.COMPLETED] } },
          },
        },
        select: { seatingPlan: { select: { examSession: { select: { name: true, sessionDate: true } } } } },
      });
      if (used) {
        const exam = used.seatingPlan.examSession;
        throw new ConflictException(
          `This seat is used in the seating of "${exam.name}" (${exam.sessionDate.toISOString().slice(0, 10)}). That exam's seating has to be redone without it first.`,
        );
      }
    }

    const willBeActive = dto.is_active ?? existing.isActive;
    if (dto.inactive_reason && willBeActive) {
      throw new BadRequestException('A reason can only be given for a seat that is out of use.');
    }
    // Back in use: the reason goes. Taken out of use: the reason given, else "other".
    const inactiveReason = willBeActive ? null : (dto.inactive_reason ?? existing.inactiveReason ?? SeatInactiveReason.OTHER);

    const seat = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.roomSeat.update({
        where: { id: seatId },
        data: { isActive: dto.is_active, isAccessible: dto.is_accessible, inactiveReason },
      });

      let action: 'UPDATE' | 'DEACTIVATE' | 'REACTIVATE' = 'UPDATE';
      if (dto.is_active !== undefined && dto.is_active !== existing.isActive) {
        action = dto.is_active ? 'REACTIVATE' : 'DEACTIVATE';
      }

      await this.auditHook.record(
        {
          actor,
          action,
          entityType: 'RoomSeat',
          entityId: updated.id,
          oldValue: existing,
          newValue: updated,
        },
        tx,
      );

      return updated;
    });

    return seat;
  }

  /** `POST /rooms/{id}/availability-blocks` (ADMIN). */
  async createAvailabilityBlock(
    roomId: string,
    dto: CreateAvailabilityBlockDto,
    actor: AuthenticatedUser,
  ): Promise<RoomAvailability> {
    await this.findById(roomId);

    const blockDate = this.toDate(dto.date);
    const blockStart = this.toTime(dto.start_time);
    const blockEnd = this.toTime(dto.end_time);
    const clashing = await this.upcomingExamsInRoom(roomId, { date: blockDate, start: blockStart, end: blockEnd });
    if (clashing.length > 0) {
      throw new ConflictException(
        `This room is allocated to ${describeExams(clashing)} during that time. Move the exam to another room before blocking it.`,
      );
    }

    const block = await this.prisma.$transaction(async (tx) => {
      const created = await tx.roomAvailability.create({
        data: {
          roomId,
          date: this.toDate(dto.date),
          startTime: this.toTime(dto.start_time),
          endTime: this.toTime(dto.end_time),
          reason: dto.reason,
        },
      });

      await this.auditHook.record(
        {
          actor,
          action: 'CREATE',
          entityType: 'RoomAvailability',
          entityId: created.id,
          newValue: created,
        },
        tx,
      );

      return created;
    });

    return block;
  }

  /** `GET /rooms/{id}/availability-blocks` — disclosed addition (API_CONTRACT.md documents only the POST; a write-only calendar has no way to be read back otherwise). */
  async listAvailabilityBlocks(
    roomId: string,
    params: { cursor?: string; limit?: number },
  ): Promise<PaginatedResult<RoomAvailability>> {
    await this.findById(roomId);
    const limit = resolveLimit(params.limit);

    const rows = await this.prisma.roomAvailability.findMany({
      ...cursorFindManyArgs(params.cursor, limit),
      where: { roomId },
      orderBy: { date: 'asc' },
    });

    return toPaginatedResult(rows, limit);
  }

  /**
   * `GET /rooms/available` — query `{date, start_time, end_time,
   * min_capacity}` (API_CONTRACT.md). A room qualifies iff: `ACTIVE`,
   * `capacity >= min_capacity` (when given), and no `room_availability`
   * block on that date overlaps `[start_time, end_time)` (same
   * half-open-interval overlap rule as BR-019's session-overlap check —
   * no documented buffer, back-to-back blocks don't conflict). Ordered by
   * capacity ascending (smallest sufficient room first) — a reasonable,
   * undocumented but harmless default; Phase 12's real allocation makes
   * its own choice regardless.
   */
  /**
   * `GET /rooms/availability?date=YYYY-MM-DD[&room_id=...]` — backs the new
   * visual room-availability calendar (faculty picking a room/time BEFORE
   * allocating; admin's read-only schedule view). For every room (or one,
   * if `roomId` is given), returns its real booked time ranges on `date`:
   * `exam_session_rooms` rows for that date (an actual allocation — joined
   * with the owning `ExamSession` for a human label) PLUS `room_availability`
   * blocks for that same date (an admin-declared maintenance/unavailable
   * block, same source `findAvailable` above already checks). Unlike
   * `findAvailable`, this does NOT filter by `ACTIVE` status or capacity —
   * it's a visibility view of what's booked, not an eligibility filter.
   */
  async getAvailabilityCalendar(
    date: string,
    roomId?: string,
  ): Promise<
    Array<{
      room: Room;
      bookedRanges: Array<{
        start_time: string;
        end_time: string;
        source: 'EXAM_SESSION' | 'AVAILABILITY_BLOCK' | 'SEAT_HOLD';
        exam_session_id?: string;
        exam_session_name?: string;
        reason?: string | null;
        /** SEAT_HOLD only: seats held by approved quizzes (not yet allocated to an exam session) and which quizzes. */
        seats_held?: number;
        quiz_titles?: string[];
      }>;
    }>
  > {
    if (!date || Number.isNaN(this.toDate(date).getTime())) {
      throw new BadRequestException('date (YYYY-MM-DD) is required.');
    }
    const day = this.toDate(date);

    const rooms = await this.prisma.room.findMany({
      where: roomId ? { id: roomId } : {},
      orderBy: [{ building: 'asc' }, { roomNumber: 'asc' }],
    });

    const roomIds = rooms.map((r) => r.id);

    const [sessionBookings, availabilityBlocks, seatHolds] = await Promise.all([
      this.prisma.examSessionRoom.findMany({
        where: { roomId: { in: roomIds }, sessionDate: day },
        include: { examSession: { select: { id: true, name: true } } },
      }),
      this.prisma.roomAvailability.findMany({
        where: { roomId: { in: roomIds }, date: day },
      }),
      this.roomHolds.runningHoldsOnDay(this.prisma, roomIds, day),
    ]);

    const timeLabel = (t: Date): string => t.toISOString().slice(11, 16);

    return rooms.map((room) => ({
      room,
      bookedRanges: [
        ...sessionBookings
          .filter((b) => b.roomId === room.id)
          .map((b) => ({
            start_time: timeLabel(b.startTime),
            end_time: timeLabel(b.endTime),
            source: 'EXAM_SESSION' as const,
            exam_session_id: b.examSession.id,
            exam_session_name: b.examSession.name,
          })),
        ...availabilityBlocks
          .filter((b) => b.roomId === room.id)
          .map((b) => ({
            start_time: timeLabel(b.startTime),
            end_time: timeLabel(b.endTime),
            source: 'AVAILABILITY_BLOCK' as const,
            reason: b.reason,
          })),
        // Seats an approved quiz keeps free for this slot: the room is shared, not full.
        ...seatHolds
          .filter((h) => h.roomId === room.id)
          .map((h) => ({
            start_time: timeLabel(h.start),
            end_time: timeLabel(h.end),
            source: 'SEAT_HOLD' as const,
            seats_held: h.seats,
            quiz_titles: h.quizTitles,
          })),
      ].sort((a, b) => a.start_time.localeCompare(b.start_time)),
    }));
  }

  async findAvailable(params: FindAvailableRoomsParams): Promise<Room[]> {
    const date = this.toDate(params.date);
    const startTime = this.toTime(params.start_time);
    const endTime = this.toTime(params.end_time);

    return this.prisma.room.findMany({
      where: {
        status: RoomStatus.ACTIVE,
        ...(params.min_capacity !== undefined ? { capacity: { gte: params.min_capacity } } : {}),
        availabilityBlocks: {
          none: {
            date,
            startTime: { lt: endTime },
            endTime: { gt: startTime },
          },
        },
      },
      orderBy: { capacity: 'asc' },
    });
  }

  /** `A, B, ... Z, AA, AB, ...` — spreadsheet-style row labeling, generalizing the documented single-letter example past 26 rows. */
  private rowLabel(rowIndex: number): string {
    let n = rowIndex;
    let label = '';
    do {
      label = String.fromCharCode(65 + (n % 26)) + label;
      n = Math.floor(n / 26) - 1;
    } while (n >= 0);
    return label;
  }

  private toDate(dateStr: string): Date {
    return new Date(`${dateStr}T00:00:00Z`);
  }

  private toTime(timeStr: string): Date {
    return new Date(`1970-01-01T${timeStr}Z`);
  }

  private mapUniqueViolation(err: unknown, building: string | undefined, roomNumber: string | undefined): never {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
      throw new ConflictException(
        `Room "${roomNumber}" already exists in building "${building}" (BR: room codes are unique per building).`,
      );
    }
    throw err;
  }

  /** `GET /rooms/bulk-import/template` (ADMIN). */
  async generateBulkImportTemplate(): Promise<Buffer> {
    return generateExcelTemplate({
      entityName: 'Room',
      uniqueFieldsNote: 'Unique combination: building + room_number',
      columns: [
        { header: 'building', example: 'F-Block', note: 'Building name.' },
        { header: 'room_number', example: 'F-101', note: 'Unique together with building.' },
        { header: 'floor', example: 'G', note: 'Integer floor number, or "G" for ground floor (stored as 0).' },
        { header: 'capacity', example: '60', note: 'Integer seating capacity.' },
        { header: 'rows', example: '10', note: 'Integer number of seat rows.' },
        { header: 'columns', example: '6', note: 'Integer number of seat columns.' },
      ],
    });
  }

  /** `POST /rooms/bulk-import` (ADMIN). No FK resolution needed; duplicate (building, room_number) is a per-row failure. */
  async bulkImport(buffer: Buffer, actor: AuthenticatedUser): Promise<ImportJob> {
    const records = await parseExcelBuffer(buffer, [
      'building',
      'room_number',
      'floor',
      'capacity',
      'rows',
      'columns',
    ]);

    const results: ImportRowResult[] = [];
    let successCount = 0;
    let failureCount = 0;

    for (let i = 0; i < records.length; i++) {
      const rowNumber = i + 2;
      const record = records[i];
      try {
        const numericFields: Record<string, number> = {};
        for (const field of ['floor', 'capacity', 'rows', 'columns'] as const) {
          const raw = String(record[field] ?? '').trim();
          // Ground floor is commonly written "G" — stored as floor 0.
          const value = field === 'floor' && /^(g|ground)$/i.test(raw) ? 0 : Number(raw);
          if (raw === '' || !Number.isFinite(value) || !Number.isInteger(value)) {
            throw new BadRequestException(`'${field}' must be a number`);
          }
          numericFields[field] = value;
        }

        const existingRoom = await this.prisma.room.findUnique({
          where: { building_roomNumber: { building: record.building, roomNumber: record.room_number } },
        });
        if (existingRoom) {
          throw new ConflictException(
            `Room '${record.room_number}' already exists in building '${record.building}'`,
          );
        }

        const dto: CreateRoomDto = {
          building: record.building,
          room_number: record.room_number,
          floor: numericFields.floor,
          capacity: numericFields.capacity,
          rows: numericFields.rows,
          columns: numericFields.columns,
        };
        await assertValidImportRow(CreateRoomDto, dto);
        const room = await this.create(dto, actor);
        results.push({ row: rowNumber, status: 'SUCCESS', id: room.id });
        successCount++;
      } catch (err) {
        results.push({
          row: rowNumber,
          status: 'FAILURE',
          error: err instanceof Error ? err.message : 'Unknown error',
        });
        failureCount++;
      }
    }

    return this.importJobsService.create({
      resourceType: 'rooms',
      totalRows: records.length,
      successCount,
      failureCount,
      results,
      createdByUserId: actor.id,
    });
  }
}

function describeExams(exams: { name: string; sessionDate: Date; startTime: Date }[]): string {
  const shown = exams.slice(0, 3).map((e) => `"${e.name}" (${e.sessionDate.toISOString().slice(0, 10)} ${e.startTime.toISOString().slice(11, 16)})`);
  return exams.length > 3 ? `${shown.join(', ')} and ${exams.length - 3} more` : shown.join(', ');
}
