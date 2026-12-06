import { ArrayMinSize, ArrayUnique, IsArray, IsDateString, IsUUID, Matches } from 'class-validator';
import { IsTimeAfter } from '../../../common/validation/is-time-after.decorator';

/** `POST /exam-sessions/conflict-preview` — the quizzes and slot a faculty is about to create a session with. */
export class PreviewSessionConflictsDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayUnique()
  @IsUUID(undefined, { each: true })
  quiz_ids!: string[];

  @IsDateString()
  session_date!: string;

  @Matches(/^\d{2}:\d{2}(:\d{2})?$/, { message: 'start_time must be in HH:MM or HH:MM:SS format' })
  start_time!: string;

  @Matches(/^\d{2}:\d{2}(:\d{2})?$/, { message: 'end_time must be in HH:MM or HH:MM:SS format' })
  @IsTimeAfter('start_time')
  end_time!: string;
}
