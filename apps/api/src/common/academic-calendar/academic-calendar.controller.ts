import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, Put } from '@nestjs/common';
import { Roles } from '../auth/roles.decorator';
import { CurrentUser } from '../auth/current-user.decorator';
import { AuthenticatedUser, ROLE } from '../auth/auth.types';
import { AcademicCalendarService } from './academic-calendar.service';
import { SaveCalendarEntryDto } from './save-calendar-entry.dto';

/** Holidays and exam periods: everyone planning exams reads them, only the admin changes them. */
@Controller('calendar-entries')
export class AcademicCalendarController {
  constructor(private readonly calendar: AcademicCalendarService) {}

  @Roles(ROLE.ADMIN, ROLE.FACULTY)
  @Get()
  list() {
    return this.calendar.list();
  }

  @Roles(ROLE.ADMIN)
  @Post()
  create(@Body() dto: SaveCalendarEntryDto, @CurrentUser() actor: AuthenticatedUser) {
    return this.calendar.create(dto, actor);
  }

  @Roles(ROLE.ADMIN)
  @Put(':id')
  update(@Param('id', ParseUUIDPipe) id: string, @Body() dto: SaveCalendarEntryDto, @CurrentUser() actor: AuthenticatedUser) {
    return this.calendar.update(id, dto, actor);
  }

  @Roles(ROLE.ADMIN)
  @Delete(':id')
  @HttpCode(204)
  remove(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() actor: AuthenticatedUser) {
    return this.calendar.remove(id, actor);
  }
}
