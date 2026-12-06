import { Controller, Get } from '@nestjs/common';
import { Roles } from '../../common/auth/roles.decorator';
import { CurrentUser } from '../../common/auth/current-user.decorator';
import { AuthenticatedUser, ROLE } from '../../common/auth/auth.types';
import { StudentScheduleService } from './student-schedule.service';
import { StudentProfileService } from './student-profile.service';

/** The student's own exam schedule and profile — self-scoped, no ids in the path. */
@Controller('me')
export class StudentScheduleController {
  constructor(
    private readonly schedule: StudentScheduleService,
    private readonly profile: StudentProfileService,
  ) {}

  @Roles(ROLE.STUDENT)
  @Get('exam-schedule')
  async mine(@CurrentUser() user: AuthenticatedUser) {
    return this.schedule.listMine(user);
  }

  @Roles(ROLE.STUDENT)
  @Get('student-profile')
  async myProfile(@CurrentUser() user: AuthenticatedUser) {
    return this.profile.getMine(user);
  }
}
