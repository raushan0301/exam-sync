import { IsString, MaxLength } from 'class-validator';

export class DeclineRoomShareDto {
  @IsString()
  @MaxLength(1000)
  reason!: string;
}
