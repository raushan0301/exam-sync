import { Controller, Get, Query } from '@nestjs/common';
import { Roles } from '../../common/auth/roles.decorator';
import { ROLE } from '../../common/auth/auth.types';
import { AdminDashboardService } from './admin-dashboard.service';

@Controller('dashboard')
export class AdminDashboardController {
  constructor(private readonly dashboard: AdminDashboardService) {}

  /** ADMIN: counts and the newest items needing attention for the exam cell's dashboard; `week_*` bound the week strip. */
  @Roles(ROLE.ADMIN)
  @Get('admin-summary')
  summary(@Query('week_from') weekFrom: string, @Query('week_to') weekTo: string) {
    return this.dashboard.summary(weekFrom, weekTo);
  }
}
