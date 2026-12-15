import { IsIn, IsUUID } from 'class-validator';

/** `POST /exam-sessions/{id}/seating/together`. Sequential is not offered: it does not mix two classes. */
export class ArrangeTogetherDto {
  @IsUUID()
  room_id!: string;

  /** The other exam session in the room. */
  @IsUUID()
  partner_session_id!: string;

  @IsIn(['ALTERNATE_SUBJECT', 'ALTERNATE_BATCH'])
  strategy!: 'ALTERNATE_SUBJECT' | 'ALTERNATE_BATCH';
}
