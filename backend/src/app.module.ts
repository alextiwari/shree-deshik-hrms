import { Controller, Get, Global, Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { JwtModule } from '@nestjs/jwt';
import { config } from './common/config';
import { DbService } from './common/db.service';
import { AuditService } from './common/audit.service';
import { AuthGuard, Public } from './common/auth';
import { FilesService } from './common/files.service';
import { WorkContextService } from './common/work-context.service';
import { MonthService } from './common/month.service';
import { PayExtrasService } from './common/pay-extras.service';
import { AuthModule } from './modules/auth/auth.module';
import { OrgModule } from './modules/org/org.module';
import { EmployeesModule } from './modules/employees/employees.module';
import { ShiftsModule } from './modules/shifts/shifts.module';
import { RulesModule } from './modules/rules/rules.module';
import { AttendanceModule } from './modules/attendance/attendance.module';
import { PayrollModule } from './modules/payroll/payroll.module';
import { NotificationsModule } from './modules/notifications/notifications.module';
import { LeaveModule } from './modules/leave/leave.module';
import { ReportsModule } from './modules/reports/reports.module';
import { AssetsModule } from './modules/assets/assets.module';
import { AllowancesModule } from './modules/allowances/allowances.module';
import { ExpensesModule } from './modules/expenses/expenses.module';
import { TasksModule } from './modules/tasks/tasks.module';
import { LifecycleModule } from './modules/lifecycle/lifecycle.module';
import { LiveModule } from './common/live.gateway';
import { GpsModule } from './modules/gps/gps.module';
import { SoundsModule } from './modules/sounds/sounds.module';
import { BrandingModule } from './modules/branding/branding.module';
import { ReportCenterModule } from './modules/reports/report-center.module';

@Controller()
class HealthController {
  constructor(private db: DbService) {}
  @Public() @Get('health') async health() { await this.db.query('SELECT 1'); return { ok: true, service: 'sdi-hrms', time: new Date().toISOString() }; }
}

@Global()
@Module({
  imports: [JwtModule.register({ secret: config.jwtSecret, signOptions: { expiresIn: config.jwtExpires as any } })],
  providers: [DbService, AuditService, FilesService, WorkContextService, MonthService, PayExtrasService],
  exports: [DbService, AuditService, FilesService, WorkContextService, MonthService, PayExtrasService, JwtModule],
})
class CoreModule {}

@Module({
  imports: [CoreModule, AuthModule, OrgModule, EmployeesModule, ShiftsModule, RulesModule, AttendanceModule, PayrollModule, NotificationsModule, LeaveModule, ReportsModule, AssetsModule, AllowancesModule, ExpensesModule, TasksModule, LifecycleModule, LiveModule, GpsModule, SoundsModule, BrandingModule, ReportCenterModule],
  controllers: [HealthController],
  providers: [{ provide: APP_GUARD, useClass: AuthGuard }],
})
export class AppModule {}
