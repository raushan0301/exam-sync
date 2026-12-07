import { Module } from '@nestjs/common';
import { AdminDashboardController } from './admin-dashboard.controller';
import { AdminDashboardService } from './admin-dashboard.service';

/**
 * AdministrationModule — exam-cell-wide views that belong to no single domain module. Today: the admin dashboard
 * summary (counts computed in the database instead of in the browser).
 */
@Module({
  controllers: [AdminDashboardController],
  providers: [AdminDashboardService],
})
export class AdministrationModule {}
