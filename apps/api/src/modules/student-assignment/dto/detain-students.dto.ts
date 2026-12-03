import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsEnum, IsOptional, IsString, IsUUID, MaxLength, ValidateNested } from 'class-validator';
import { DetainReason } from '@exam-sync/db';

/** One roster row: the student and which of the session's quizzes they sit. */
export class RosterEntryRefDto {
  @IsUUID()
  student_id!: string;

  @IsUUID()
  quiz_id!: string;
}

/** `POST /exam-sessions/{id}/roster/detain` — not permitted to sit the exam, with a reason (OTHER needs a note). */
export class DetainStudentsDto {
  @ValidateNested({ each: true })
  @Type(() => RosterEntryRefDto)
  @ArrayMinSize(1)
  @ArrayMaxSize(1000)
  entries!: RosterEntryRefDto[];

  @IsEnum(DetainReason)
  reason!: DetainReason;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;
}

/** `POST /exam-sessions/{id}/roster/allow` — lift a detain so the student may sit the exam again. */
export class AllowStudentsDto {
  @ValidateNested({ each: true })
  @Type(() => RosterEntryRefDto)
  @ArrayMinSize(1)
  @ArrayMaxSize(1000)
  entries!: RosterEntryRefDto[];
}
