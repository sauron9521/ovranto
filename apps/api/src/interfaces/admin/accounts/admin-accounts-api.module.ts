import { Module } from '@nestjs/common';

import { AdminAuditModule } from '#common/audit/admin-audit.module';
import { AdminOriginGuard } from '#common/auth/admin-origin.guard';
import { AdminSessionPurposeGuard } from '#common/auth/admin-session-purpose.guard';
import { AccountsModule } from '#core/accounts/accounts.module';

import { AdminDashboardApiModule } from '../dashboard/admin-dashboard-api.module.js';
import { AdminDashboardMetricsController } from './controllers/admin-dashboard-metrics.controller.js';
import { AdminDashboardMetricsGuard } from './controllers/admin-dashboard-metrics.guard.js';
import { AdminUsersController } from './controllers/admin-users.controller.js';
import { AdminUsersReadGuard } from './controllers/admin-users-read.guard.js';

@Module({
  imports: [AccountsModule, AdminAuditModule, AdminDashboardApiModule],
  controllers: [AdminUsersController, AdminDashboardMetricsController],
  providers: [
    AdminDashboardMetricsGuard,
    AdminUsersReadGuard,
    AdminOriginGuard,
    AdminSessionPurposeGuard,
  ],
})
export class AdminAccountsApiModule {}
