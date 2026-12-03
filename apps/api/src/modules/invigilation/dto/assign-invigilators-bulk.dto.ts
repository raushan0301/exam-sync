import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, ValidateNested } from 'class-validator';
import { CreateInvigilatorDto } from './create-invigilator.dto';

/** `POST /exam-sessions/{id}/invigilators/bulk` — body `{assignments: [{room_id, faculty_id, role}, ...]}`, all or nothing. */
export class AssignInvigilatorsBulkDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => CreateInvigilatorDto)
  assignments!: CreateInvigilatorDto[];
}
