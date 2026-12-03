import { Body, Controller, Get, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { Roles } from '../auth/roles.decorator';
import { CurrentUser } from '../auth/current-user.decorator';
import { AuthenticatedUser, ROLE } from '../auth/auth.types';
import { RoomSharesService } from './room-shares.service';
import { DeclineRoomShareDto } from './dto/decline-room-share.dto';

/** Requests between faculty to share a room at overlapping times (see `RoomSharesService`). */
@Controller('room-shares')
export class RoomSharesController {
  constructor(private readonly roomShares: RoomSharesService) {}

  /** The calling faculty member's incoming and outgoing share requests. */
  @Roles(ROLE.FACULTY)
  @Get()
  list(@CurrentUser() actor: AuthenticatedUser) {
    return this.roomShares.listMine(actor);
  }

  /** The first quiz's faculty agrees to share. */
  @Roles(ROLE.FACULTY)
  @Post(':id/accept')
  accept(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() actor: AuthenticatedUser) {
    return this.roomShares.accept(id, actor);
  }

  /** The first quiz's faculty declines, with a reason; the asking quiz goes back to choosing rooms. */
  @Roles(ROLE.FACULTY)
  @Post(':id/decline')
  decline(@Param('id', ParseUUIDPipe) id: string, @Body() dto: DeclineRoomShareDto, @CurrentUser() actor: AuthenticatedUser) {
    return this.roomShares.decline(id, dto.reason, actor);
  }
}
