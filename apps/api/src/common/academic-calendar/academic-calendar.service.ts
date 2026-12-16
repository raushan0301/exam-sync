import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { CalendarEntry, CalendarEntryKind } from '@exam-sync/db';
import { PrismaService } from '../prisma/prisma.service';
import { AuditHookService } from '../audit/audit-hook.service';
import { AuthenticatedUser } from '../auth/auth.types';
import { SaveCalendarEntryDto } from './save-calendar-entry.dto';

export interface CalendarEntryDto {
  id: string;
  title: string;
  kind: CalendarEntryKind;
  /** "YYYY-MM-DD", both included. */
  startDate: string;
  endDate: string;
}

/** Longest single entry. Catches a mistyped year, which would otherwise block exams for months. */
export const MAX_ENTRY_DAYS = 184;

const iso = (d: Date) => d.toISOString().slice(0, 10);
const readable = (d: Date) => d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const toDto = (e: CalendarEntry): CalendarEntryDto => ({ id: e.id, title: e.title, kind: e.kind, startDate: iso(e.startDate), endDate: iso(e.endDate) });

/** Holidays and exam periods on the exam calendar, and the rule that no exam is planned on a holiday. */
@Injectable()
export class AcademicCalendarService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditHook: AuditHookService,
  ) {}

  /** Entries touching the range, earliest first; everything when no range is given. */
  async list(from?: Date, to?: Date): Promise<CalendarEntryDto[]> {
    const rows = await this.prisma.calendarEntry.findMany({
      where: { ...(to && { startDate: { lte: to } }), ...(from && { endDate: { gte: from } }) },
      orderBy: [{ startDate: 'asc' }, { title: 'asc' }],
    });
    return rows.map(toDto);
  }

  /** Refuses a date that falls on a holiday. Exam periods never block. */
  async assertNotHoliday(date: Date | null | undefined): Promise<void> {
    if (!date) return;
    const holiday = await this.prisma.calendarEntry.findFirst({
      where: { kind: 'HOLIDAY', startDate: { lte: date }, endDate: { gte: date } },
      select: { title: true },
    });
    if (holiday) throw new BadRequestException(`${readable(date)} is a holiday (${holiday.title}). Choose another date.`);
  }

  async create(dto: SaveCalendarEntryDto, actor: AuthenticatedUser): Promise<CalendarEntryDto> {
    const data = this.toData(dto);
    return this.prisma.$transaction(async (tx) => {
      const created = await tx.calendarEntry.create({ data });
      await this.auditHook.record({ actor, action: 'CREATE', entityType: 'CalendarEntry', entityId: created.id, newValue: created }, tx);
      return toDto(created);
    });
  }

  async update(id: string, dto: SaveCalendarEntryDto, actor: AuthenticatedUser): Promise<CalendarEntryDto> {
    const data = this.toData(dto);
    return this.prisma.$transaction(async (tx) => {
      const existing = await tx.calendarEntry.findUnique({ where: { id } });
      if (!existing) throw new NotFoundException('This calendar entry no longer exists.');
      const updated = await tx.calendarEntry.update({ where: { id }, data });
      await this.auditHook.record(
        { actor, action: 'UPDATE', entityType: 'CalendarEntry', entityId: id, oldValue: existing, newValue: updated },
        tx,
      );
      return toDto(updated);
    });
  }

  async remove(id: string, actor: AuthenticatedUser): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      const existing = await tx.calendarEntry.findUnique({ where: { id } });
      if (!existing) throw new NotFoundException('This calendar entry no longer exists.');
      await tx.calendarEntry.delete({ where: { id } });
      // The audit vocabulary has no DELETE; the old value keeps what was removed.
      await this.auditHook.record(
        { actor, action: 'DEACTIVATE', entityType: 'CalendarEntry', entityId: id, oldValue: existing, reason: 'Removed from the calendar' },
        tx,
      );
    });
  }

  private toData(dto: SaveCalendarEntryDto) {
    const startDate = this.day(dto.start_date);
    const endDate = this.day(dto.end_date);
    const days = (endDate.getTime() - startDate.getTime()) / 86_400_000 + 1;
    if (days < 1) throw new BadRequestException('The last day cannot be before the first day.');
    if (days > MAX_ENTRY_DAYS) throw new BadRequestException(`One entry can cover at most ${MAX_ENTRY_DAYS} days. Check the year.`);
    return { title: dto.title, kind: dto.kind, startDate, endDate };
  }

  private day(value: string): Date {
    const d = new Date(`${value}T00:00:00.000Z`);
    if (Number.isNaN(d.getTime()) || iso(d) !== value) throw new BadRequestException(`"${value}" is not a real date.`);
    return d;
  }
}
