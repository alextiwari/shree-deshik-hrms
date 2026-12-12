import { Module } from '@nestjs/common';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { Db } from './core/db';
import { AuthGuard } from './core/auth';
import { Audit } from './core/audit';
import { Files } from './core/files';
import { Live, Notify } from './core/notify';
import { Approvals } from './core/approvals';
import { ErrorFilter, ErrorTracker } from './core/errors';
import { SystemErrorsController } from './modules/system-errors';
import { HelpController } from './modules/help';
import { Calc } from './modules/calc';
import { AuthController } from './modules/auth';
import { MastersController } from './modules/masters';
import { EmployeesController } from './modules/employees';
import { ProfileChangesController } from './modules/profile-changes';
import { InsuranceSelfController } from './modules/insurance-self';
import { LoginSupportController } from './modules/login-support';
import { BirthdaysController } from './modules/birthdays';
import { EmployeeFileController } from './modules/employee-file';
import { HrPoliciesController } from './modules/hr-policies';
import { CampaignsController } from './modules/campaigns';
import { CrmCustomersController } from './modules/crm-customers';
import { LoanConnectController } from './modules/loan-connect';
import { AlertsController, ExpiryDaily } from './modules/alerts';
import { PayrollExtrasController } from './modules/payroll-extras';
import { QuotesRosterController } from './modules/quotes-roster';
import { ChecklistsController, ChecklistCore, ChecklistDaily } from './modules/checklists';
import { AttendanceController } from './modules/attendance';
import { LeaveController } from './modules/leave';
import { LeaveEngine } from './modules/leave-engine';
import { LeaveReportsController } from './modules/leave-reports';
import { PayrollController } from './modules/payroll';
import { ExpensesController } from './modules/expenses';
import { AssetsController } from './modules/assets';
import { StudioController } from './modules/studio';
import { SecurityController } from './modules/security';
import { TasksController } from './modules/tasks';
import { TeamController } from './modules/team';
import { FrontDeskController } from './modules/frontdesk';
import { AssistantController } from './modules/assistant';
import { SelfServiceController } from './modules/selfservice';
import { OperationsController } from './modules/operations';
import { PeopleController } from './modules/people';
import { WorkController } from './modules/work';
import { DashboardController } from './modules/dashboard';
import { WhatsAppController, WhatsAppReport } from './modules/whatsapp';
import { MaterialsController } from './modules/materials';
import { UpdatesController } from './modules/updates';
import { CrmController, CrmCore, CrmPublicController } from './modules/crm';
import { CrmDaily, CrmPostSalesController, PortalController } from './modules/crm-portal';
import { LoanController, LoanCore, LoanDaily } from './modules/loan';
import { CrmChargesController } from './modules/crm-charges';
import { CrmClientsController } from './modules/crm-clients';
import { CrmBookingImportController } from './modules/crm-import';
import { CrmPlanController, WaKitController } from './modules/crm-plan';
import { ShreeAi, ShreeAiController } from './modules/shree-ai';
import { AccCore, AccountsController } from './modules/accounts';
import { ConDaily, ConstructionController } from './modules/construction';
import { ErpController } from './modules/erp';
import { InventoryController } from './modules/inventory';
import { VariantsController } from './modules/variants';
import { ExtrasController, ExtrasDaily } from './modules/extras';

@Module({
  controllers: [HelpController, SystemErrorsController, QuotesRosterController, PayrollExtrasController, AlertsController, LoanConnectController, CrmCustomersController, CampaignsController, HrPoliciesController, EmployeeFileController, BirthdaysController, ChecklistsController, LoginSupportController, InsuranceSelfController, ExtrasController, VariantsController, InventoryController, AccountsController, ConstructionController, ErpController, AuthController, MastersController, EmployeesController, ProfileChangesController, AttendanceController, LeaveController, LeaveReportsController, PayrollController, ExpensesController, AssetsController, StudioController, WorkController, DashboardController, WhatsAppController, MaterialsController, UpdatesController, SecurityController, TasksController, TeamController, FrontDeskController, AssistantController, SelfServiceController, OperationsController, PeopleController, CrmController, CrmPublicController, CrmPostSalesController, PortalController, CrmPlanController, WaKitController, CrmBookingImportController, CrmClientsController, CrmChargesController, LoanController, ShreeAiController],
  providers: [ErrorTracker, ExpiryDaily, ChecklistCore, ChecklistDaily, ExtrasDaily, AccCore, ConDaily, LoanCore, LoanDaily, ShreeAi, Db, Audit, Files, Live, Notify, Approvals, Calc, LeaveEngine, WhatsAppReport, CrmCore, CrmDaily, { provide: APP_GUARD, useClass: AuthGuard }, { provide: APP_FILTER, useClass: ErrorFilter }],
})
export class AppModule {}
