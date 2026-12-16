import { CalendarEntryKind } from '@exam-sync/db';
import { Transform } from 'class-transformer';
import { IsEnum, IsString, Length, Matches } from 'class-validator';

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** Body of `POST /calendar-entries` and `PUT /calendar-entries/:id` (the whole entry is replaced). */
export class SaveCalendarEntryDto {
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @Length(1, 80)
  title!: string;

  @IsEnum(CalendarEntryKind)
  kind!: CalendarEntryKind;

  @Matches(DAY, { message: 'start_date must be YYYY-MM-DD' })
  start_date!: string;

  @Matches(DAY, { message: 'end_date must be YYYY-MM-DD' })
  end_date!: string;
}
