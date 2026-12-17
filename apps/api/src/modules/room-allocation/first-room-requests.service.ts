import { Injectable } from '@nestjs/common';
import { Prisma, RoomRequestStatus } from '@exam-sync/db';
import { PrismaService } from '../../common/prisma/prisma.service';
import { PaginatedResult, resolveLimit, toPaginatedResult } from '../../common/pagination/paginate';

export interface FirstRoomRequestView {
  id: string;
  examSessionId: string;
  examSessionName: string;
  examSessionDate: Date;
  examSessionStartTime: Date;
  examSessionEndTime: Date;
  facultyName: string | null;
  status: Exclude<RoomRequestStatus, 'PENDING'>;
  requestedRooms: string[];
  /** Rooms the admin gave; empty unless approved. */
  approvedRooms: string[];
  /** Why it was sent back; null unless declined. */
  note: string | null;
  requestedAt: Date;
  decidedAt: Date;
}

interface HistoryRow {
  id: string;
  exam_session_id: string;
  name: string;
  session_date: Date;
  start_time: Date;
  end_time: Date;
  faculty_name: string | null;
  asked_ids: string[] | null;
  given_ids: string[] | null;
  outcome: string;
  note: string | null;
  requested_at: Date;
  decided_at: Date;
}

/** What the session moved to when its first room request was answered. */
const OUTCOME: Record<string, FirstRoomRequestView['status']> = {
  SEATING_GENERATION: RoomRequestStatus.APPROVED,
  ASSIGNING_STUDENTS: RoomRequestStatus.REJECTED,
  CANCELLED: RoomRequestStatus.CANCELLED,
};

/**
 * A session's FIRST room request lives on the session itself and is cleared once an admin answers it, so answered ones
 * are read back from the audit log: the request entry, paired with the next entry that took the session out of
 * ROOM_ALLOCATION. ("More rooms" requests during seating have their own table, see `RoomExtensionService`.)
 */
@Injectable()
export class FirstRoomRequestsService {
  constructor(private readonly prisma: PrismaService) {}

  async history(params: { status?: RoomRequestStatus; cursor?: string; limit?: number }): Promise<PaginatedResult<FirstRoomRequestView>> {
    const limit = resolveLimit(params.limit);
    const outcomes = Object.keys(OUTCOME).filter((s) => !params.status || OUTCOME[s] === params.status);
    if (outcomes.length === 0) return { items: [], next_cursor: null }; // PENDING: those are on the exam sessions board

    const before = params.cursor
      ? Prisma.sql`AND (asked.created_at, asked.id) < (SELECT c.created_at, c.id FROM audit_logs c WHERE c.id = ${params.cursor}::uuid)`
      : Prisma.empty;
    const rows = await this.prisma.$queryRaw<HistoryRow[]>(Prisma.sql`
      SELECT asked.id, es.id AS exam_session_id, es.name, es.session_date, es.start_time, es.end_time,
             f.name AS faculty_name,
             asked.new_value->'requestedRoomIds' AS asked_ids,
             answer.new_value->'roomIds' AS given_ids,
             answer.new_value->>'status' AS outcome,
             answer.new_value->>'roomRejectionReason' AS note,
             asked.created_at AS requested_at,
             answer.created_at AS decided_at
      FROM audit_logs asked
      JOIN exam_sessions es ON es.id::text = asked.entity_id
      LEFT JOIN faculty f ON f.user_id = asked.actor_id
      JOIN LATERAL (
        SELECT a.new_value, a.created_at
        FROM audit_logs a
        WHERE a.entity_type = 'ExamSession' AND a.entity_id = asked.entity_id AND a.created_at > asked.created_at
          AND a.old_value->>'status' = 'ROOM_ALLOCATION' AND a.new_value->>'status' <> 'ROOM_ALLOCATION'
        ORDER BY a.created_at, a.id
        LIMIT 1
      ) answer ON TRUE
      WHERE asked.entity_type = 'ExamSession'
        AND asked.old_value->>'status' = 'ASSIGNING_STUDENTS'
        AND asked.new_value->>'status' = 'ROOM_ALLOCATION'
        AND answer.new_value->>'status' IN (${Prisma.join(outcomes)})
        ${before}
      ORDER BY asked.created_at DESC, asked.id DESC
      LIMIT ${limit + 1}`);

    const roomIds = [...new Set(rows.flatMap((r) => [...(r.asked_ids ?? []), ...(r.given_ids ?? [])]))];
    const rooms = await this.prisma.room.findMany({ where: { id: { in: roomIds } }, select: { id: true, roomNumber: true } });
    const numbers = new Map(rooms.map((r) => [r.id, r.roomNumber]));
    const named = (ids: string[] | null) =>
      (ids ?? []).map((id) => numbers.get(id) ?? 'Removed room').sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));

    return toPaginatedResult(
      rows.map((r) => ({
        id: r.id,
        examSessionId: r.exam_session_id,
        examSessionName: r.name,
        examSessionDate: r.session_date,
        examSessionStartTime: r.start_time,
        examSessionEndTime: r.end_time,
        facultyName: r.faculty_name,
        status: OUTCOME[r.outcome],
        requestedRooms: named(r.asked_ids),
        approvedRooms: named(r.given_ids),
        note: r.note,
        requestedAt: r.requested_at,
        decidedAt: r.decided_at,
      })),
      limit,
    );
  }
}
