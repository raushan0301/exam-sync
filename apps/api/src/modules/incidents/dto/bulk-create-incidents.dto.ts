import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsIn, IsNotEmpty, IsObject, IsOptional, IsString, IsUUID, ValidateNested } from 'class-validator';
import { IncidentSeverity, IncidentType } from '@exam-sync/db';
import { VALID_SEVERITIES, VALID_TYPES } from './create-incident.dto';

/** One student in a bulk report — where they sat and which quiz they were taking. */
export class BulkIncidentStudentDto {
  @IsUUID()
  student_id!: string;

  @IsUUID()
  seat_id!: string;

  @IsUUID()
  quiz_id!: string;

  @IsOptional()
  @IsUUID()
  room_id?: string;
}

/**
 * `POST /incidents/bulk` — the same report for several students, all or nothing:
 * `{exam_session_id, incident_type, severity, description, evidence_metadata?, students: [{student_id, seat_id, quiz_id, room_id?}]}`.
 */
export class BulkCreateIncidentsDto {
  @IsUUID()
  exam_session_id!: string;

  @IsIn(VALID_TYPES)
  incident_type!: IncidentType;

  @IsIn(VALID_SEVERITIES)
  severity!: IncidentSeverity;

  @IsString()
  @IsNotEmpty()
  description!: string;

  @IsOptional()
  @IsObject()
  evidence_metadata?: Record<string, unknown>;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  @Type(() => BulkIncidentStudentDto)
  students!: BulkIncidentStudentDto[];
}
