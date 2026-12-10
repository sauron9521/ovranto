import { Module } from '@nestjs/common';

import { AccountsModule } from '#core/accounts/accounts.module';
import { WorkoutsModule } from '#core/workouts/workouts.module';
import { AdminDashboardMetricsService } from './admin-dashboard-metrics.service.js';

/** Dormant composition: no controller or import into the live Admin API yet. */
@Module({
  imports: [AccountsModule, WorkoutsModule],
  controllers: [],
  providers: [AdminDashboardMetricsService],
})
export class AdminDashboardApiModule {}
