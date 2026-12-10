import { Module } from '@nestjs/common';

import { AccountsModule } from '#core/accounts/accounts.module';
import { WorkoutsModule } from '#core/workouts/workouts.module';
import { AdminDashboardMetricsService } from './admin-dashboard-metrics.service.js';

/** Same-audience composition provider; HTTP ownership stays in Admin Accounts. */
@Module({
  imports: [AccountsModule, WorkoutsModule],
  controllers: [],
  providers: [AdminDashboardMetricsService],
  exports: [AdminDashboardMetricsService],
})
export class AdminDashboardApiModule {}
