import { Controller, Get } from '@nestjs/common';
import { Roles } from '../../common/auth/roles.decorator';
import { CurrentUser } from '../../common/auth/current-user.decorator';
import { AuthenticatedUser, ROLE } from '../../common/auth/auth.types';
import { StudentScheduleService } from './student-schedule.service';

/** The student's own exam schedule — self-scoped, no ids in the path. */
@Controller('me')
export class StudentScheduleController {
  constructor(private readonly schedule: StudentScheduleService) {}

  @Roles(ROLE.STUDENT)
  @Get('exam-schedule')
  async mine(@CurrentUser() user: AuthenticatedUser) {
    return this.schedule.listMine(user);
  }
}
