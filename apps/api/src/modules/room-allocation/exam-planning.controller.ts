import { Controller, Get, Query } from '@nestjs/common';
import { Roles } from '../../common/auth/roles.decorator';
import { CurrentUser } from '../../common/auth/current-user.decorator';
import { AuthenticatedUser, ROLE } from '../../common/auth/auth.types';
import { ExamPlanningQueryDto } from './dto/exam-planning-query.dto';
import { ExamPlanningService } from './exam-planning.service';

/** Help with choosing a date on the quiz form. Reads only; nothing is booked or held. */
@Controller('exam-planning')
export class ExamPlanningController {
  constructor(private readonly planning: ExamPlanningService) {}

  @Roles(ROLE.FACULTY)
  @Get()
  plan(@Query() query: ExamPlanningQueryDto, @CurrentUser() actor: AuthenticatedUser) {
    return this.planning.plan(query, actor);
  }
}
