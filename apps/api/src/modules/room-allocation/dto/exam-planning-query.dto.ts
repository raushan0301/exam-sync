import { Transform, Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsInt, IsOptional, IsUUID, Matches, Max, Min } from 'class-validator';

export class ExamPlanningQueryDto {
  /** The date chosen so far; without it only the best dates are returned. */
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'date must be YYYY-MM-DD' })
  date?: string;

  @Matches(/^([01]\d|2[0-3]):[0-5]\d$/, { message: 'time must be HH:MM' })
  time!: string;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(1440)
  duration_minutes!: number;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100_000)
  student_count!: number;

  /** Comma-separated. */
  @Transform(({ value }) => (typeof value === 'string' ? value.split(',').filter(Boolean) : value))
  @ArrayMinSize(1)
  @ArrayMaxSize(50)
  @IsUUID(undefined, { each: true })
  batch_ids!: string[];

  /** The quiz being edited: not counted against itself. */
  @IsOptional()
  @IsUUID()
  ignore_quiz_id?: string;
}
