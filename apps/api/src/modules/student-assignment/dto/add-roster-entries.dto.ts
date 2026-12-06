import { ArrayMaxSize, ArrayMinSize, ArrayUnique, IsArray, IsUUID } from 'class-validator';

/** `POST /exam-sessions/{id}/roster` — add many students to one attached quiz in one call. */
export class AddRosterEntriesDto {
  @IsUUID()
  quiz_id!: string;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(500)
  @ArrayUnique()
  @IsUUID('all', { each: true })
  student_ids!: string[];
}
