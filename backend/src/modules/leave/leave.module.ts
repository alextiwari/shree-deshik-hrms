import { BadRequestException, Body, Controller, ForbiddenException, Get, HttpCode, Module, NotFoundException, Param, Patch, Post, Put, Query, Res, UploadedFiles, UseInterceptors } from '@nestjs/common';
import { FilesInterceptor } from '@nestjs/platform-express';
import { Transform, Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsDateString, IsHexColor, IsIn, IsInt, IsNumber, IsOptional, IsString, Matches, Max, MaxLength, Min, MinLength, ValidateNested } from 'class-validator';
import { createReadStream, existsSync } from 'fs';
import { DbService } from '../../common/db.service';
import { AuditService } from '../../common/audit.service';
import { AuthUser, CurrentUser, Requires } from '../../common/auth';
import { config } from '../../common/config';
import { WorkContextService } from '../../common/work-context.service';
import { isPeriod, localDate } from '../../common/time';
import { daysOfPeriod } from '../../../../payroll-engine/src';
import { LeaveService } from './leave.service';

const toNum = ({ value }: { value: unknown }) => (value === '' || value == null ? undefined : Number(value));
const toBool = ({ value }: { value: unknown }) => value === true || value === 'true';
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
class ApplyDto {
  @IsOptional() @Transform(toNum) @IsInt() employeeId?: number;
  @IsOptional() @Transform(toNum) @IsInt() leaveTypeId?: number;
  @IsOptional() @IsIn(['multi_day', 'full_day', 'half_day', 'hourly', 'custom_time']) durationType?: string;
  @IsDateString() startDate: string; @IsOptional() @IsDateString() endDate?: string;
  @IsOptional() @IsIn(['first_half', 'second_half']) halfDaySession?: string;
  @IsOptional() @Matches(TIME) startTime?: string; @IsOptional() @Matches(TIME) endTime?: string;
  @IsOptional() @Transform(toNum) @IsNumber() @Min(0.25) @Max(12) hours?: number;
  @IsOptional() @IsString() @MaxLength(300) reason?: string; @IsOptional() @IsString() @MaxLength(1000) description?: string;
  @IsOptional() @Transform(toBool) @IsBoolean() isEmergency?: boolean; @IsOptional() @IsIn(['web', 'android', 'ios', 'desktop']) submittedVia?: string;
}
class DecisionDto { @IsOptional() @IsString() @MaxLength(500) comment?: string; @IsOptional() @IsBoolean() override?: boolean; }
class CancelDto { @IsOptional() @IsString() @MaxLength(300) reason?: string; }
class TypeDto {
  @Matches(/^[A-Z0-9]{2,8}$/) code: string; @IsString() @MinLength(2) @MaxLength(60) name: string; @IsIn(['leave', 'permission', 'wfh']) category: string;
  @IsOptional() @IsIn(['late_coming', 'early_going', 'short_break', 'hourly', 'other']) permissionKind?: string | null;
  @IsBoolean() isPaid: boolean; @IsOptional() @IsBoolean() isEmergency?: boolean; @IsBoolean() deductsBalance: boolean; @IsNumber() @Min(0) @Max(366) annualQuota: number;
  @IsOptional() @IsBoolean() allowHalfDay?: boolean; @IsOptional() @IsBoolean() allowHourly?: boolean; @IsOptional() @IsBoolean() requiresDocument?: boolean;
  @IsOptional() @IsHexColor() color?: string; @IsOptional() @IsBoolean() isActive?: boolean;
}
class AdjustDto { @IsInt() employeeId: number; @IsInt() leaveTypeId: number; @IsInt() year: number; @IsNumber() @Min(-366) @Max(366) days: number; @IsString() @MinLength(5) reason: string; }
class StepDto {
  @IsInt() @Min(1) @Max(10) stepOrder: number; @IsIn(['reporting_manager', 'senior', 'department_head', 'hr_manager', 'company_head', 'super_admin', 'employee']) approverType: string;
  @IsOptional() @IsInt() approverEmployeeId?: number | null; @IsIn(['all', 'any']) parallelRule: string; @IsBoolean() isFinalAuthority: boolean;
}
class WorkflowDto {
  @IsString() @MinLength(3) @MaxLength(100) name: string; @IsIn(['default', 'employee', 'reporting_manager', 'department', 'designation', 'project', 'site']) scopeType: string;
  @IsOptional() @IsInt() scopeId?: number | null; @IsOptional() @IsArray() @IsInt({ each: true }) leaveTypeIds?: number[] | null;
  @IsBoolean() isEmergency: boolean; @IsBoolean() allowDirectAdmin: boolean; @IsArray() @IsIn(['hr_manager', 'super_admin', 'accountant', 'site_manager', 'department_head'], { each: true }) notifyRoles: string[];
  @IsOptional() @IsArray() @IsInt({ each: true }) notifyEmployeeIds?: number[]; @IsInt() priority: number; @IsBoolean() isActive: boolean;
  @IsArray() @ArrayMaxSize(20) @ValidateNested({ each: true }) @Type(() => StepDto) steps: StepDto[];
}

@Controller('leave')
export class LeaveController {
  constructor(private db: DbService, private audit: AuditService, private s: LeaveService, private ctx: WorkContextService) {}

  // ---- applications ----
  @Post('requests') @UseInterceptors(FilesInterceptor('documents', 5, { limits: { fileSize: config.maxUploadBytes } }))
  apply(@CurrentUser() u: AuthUser, @Body() d: ApplyDto, @UploadedFiles() files: any[] = []) { return this.s.submit(u, d, files || []); }
  /** Emergency: only the date is required */
  @Post('emergency') @UseInterceptors(FilesInterceptor('documents', 5, { limits: { fileSize: config.maxUploadBytes } }))
  emergency(@CurrentUser() u: AuthUser, @Body() d: ApplyDto, @UploadedFiles() files: any[] = []) { return this.s.submit(u, { ...d, leaveTypeId: d.leaveTypeId, isEmergency: true }, files || []); }

  @Get('requests') async list(@CurrentUser() u: AuthUser, @Query() q: Record<string, string>) {
    const p: unknown[] = []; const w: string[] = [];
    const add = (sql: string, v: unknown) => { p.push(v); w.push(sql.replace('?', `$${p.length}`)); };
    if (q.mine === 'true' || u.role === 'employee') add('r.employee_id = ?', u.employeeId);
    else { const team = await this.ctx.teamIds(u); if (team) { p.push(team, u.id); w.push(`(r.employee_id = ANY($${p.length - 1}) OR r.employee_id = ${Number(u.employeeId) || 0} OR EXISTS (SELECT 1 FROM leave_approvals a WHERE a.request_id=r.id AND a.approver_user_id=$${p.length}))`); } }
    if (q.status === 'pending') w.push(`r.status IN ('pending','in_review')`); else if (q.status) add('r.status = ?', q.status);
    if (q.emergency === 'true') w.push('r.is_emergency');
    if (q.category) add('t.category = ?', q.category);
    if (q.employeeId) add('r.employee_id = ?', Number(q.employeeId));
    if (q.departmentId) add('e.department_id = ?', Number(q.departmentId));
    if (q.projectId) add('e.project_id = ?', Number(q.projectId));
    if (q.from) add('r.end_date >= ?', q.from); if (q.to) add('r.start_date <= ?', q.to);
    if (q.awaitingMe === 'true') { p.push(u.id); w.push(`r.status IN ('pending','in_review') AND EXISTS (SELECT 1 FROM leave_approvals a WHERE a.request_id=r.id AND a.approver_user_id=$${p.length} AND a.decision='pending' AND (r.is_emergency OR a.step_order=r.current_step))`); }
    return this.db.query(`SELECT r.id, r.request_no, r.status, r.duration_type, r.start_date, r.end_date, r.start_time, r.end_time, r.half_day_session, r.total_days, r.total_minutes, r.reason,
        r.is_emergency, r.paid_days, r.unpaid_days, r.decided_at, r.decision_comment, r.created_at, r.submitted_via, t.name AS type_name, t.code AS type_code, t.color, t.category,
        e.id AS employee_id, e.code AS employee_code, e.full_name AS employee_name, d.name AS department, de.full_name AS decided_by_name
      FROM leave_requests r JOIN leave_types t ON t.id=r.leave_type_id JOIN employees e ON e.id=r.employee_id LEFT JOIN departments d ON d.id=e.department_id
      LEFT JOIN users du ON du.id=r.decided_by LEFT JOIN employees de ON de.id=du.employee_id
      ${w.length ? `WHERE ${w.join(' AND ')}` : ''} ORDER BY (r.is_emergency AND r.status IN ('pending','in_review')) DESC, r.id DESC LIMIT 500`, p);
  }
  @Get('requests/:id') async get(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    const r = await this.s.get(this.db.pool, Number(id)); if (!(await this.s.canView(u, r))) throw new ForbiddenException('Not allowed'); return r;
  }
  @Post('requests/:id/approve') @HttpCode(200) approve(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() d: DecisionDto) { return this.s.decide(u, Number(id), 'approved', d.comment, !!d.override); }
  @Post('requests/:id/reject') @HttpCode(200) reject(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() d: DecisionDto) { return this.s.decide(u, Number(id), 'rejected', d.comment, !!d.override); }
  @Post('requests/:id/cancel') @HttpCode(200) cancel(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() d: CancelDto) { return this.s.cancel(u, Number(id), d.reason); }
  @Get('files/:fileId') async file(@CurrentUser() u: AuthUser, @Param('fileId') fileId: string, @Res() res: any) {
    const f = await this.db.one('SELECT f.*, la.request_id FROM files f JOIN leave_attachments la ON la.file_id=f.id WHERE f.id=$1', [fileId]);
    if (!f) throw new NotFoundException();
    const r = await this.s.get(this.db.pool, f.request_id); if (!(await this.s.canView(u, r))) throw new ForbiddenException('Not allowed');
    if (!existsSync(f.storage_path)) throw new NotFoundException('File missing');
    res.setHeader('Content-Type', f.mime_type); res.setHeader('Content-Disposition', `attachment; filename="${encodeURIComponent(f.original_name)}"`);
    createReadStream(f.storage_path).pipe(res);
  }

  // ---- calendar & balances ----
  @Get('calendar') async calendar(@CurrentUser() u: AuthUser, @Query('month') month: string, @Query() q: Record<string, string>) {
    if (!isPeriod(month)) throw new BadRequestException('month must be YYYY-MM');
    const days = daysOfPeriod(month);
    const rows = (await this.list(u, { ...q, from: days[0], to: days[days.length - 1] })).filter((r: any) => r.status !== 'cancelled');
    const holidays = await this.db.query(`SELECT holiday_date, name, scope_type FROM holidays WHERE holiday_date BETWEEN $1 AND $2 ORDER BY holiday_date`, [days[0], days[days.length - 1]]);
    return { month, holidays, requests: rows };
  }
  @Get('balances') async balances(@CurrentUser() u: AuthUser, @Query('employeeId') eid?: string, @Query('year') year?: string) {
    let empId = u.employeeId;
    if (eid && Number(eid) !== u.employeeId) {
      const team = await this.ctx.teamIds(u);
      if (u.role === 'employee' || (team && !team.includes(Number(eid)))) throw new ForbiddenException('Not allowed');
      empId = Number(eid);
    }
    if (!empId) throw new NotFoundException('No employee profile');
    const y = Number(year) || Number(localDate().slice(0, 4));
    const types = await this.db.query(`SELECT * FROM leave_types WHERE is_active AND category='leave' AND is_paid AND deducts_balance ORDER BY name`);
    const out = [];
    for (const t of types) { const b = await this.s.balance(this.db.pool, empId, t.id, y); out.push({ leave_type_id: t.id, code: t.code, name: t.name, color: t.color, opening: b.opening, adjusted: b.adjusted, used: b.used, pending: b.pending, available: b.available }); }
    return out;
  }
  @Post('balances/adjust') @HttpCode(200) @Requires('employees.write') async adjust(@CurrentUser() u: AuthUser, @Body() d: AdjustDto) {
    return this.db.tx(async (c) => {
      const b = await this.s.balance(c, d.employeeId, d.leaveTypeId, d.year, true);
      if (b.available + d.days < 0) throw new BadRequestException('Adjustment would make the balance negative');
      await c.query('UPDATE leave_balances SET adjusted = adjusted + $1 WHERE id=$2', [d.days, b.id]);
      await c.query('INSERT INTO leave_balance_adjustments (balance_id, days, reason, created_by) VALUES ($1,$2,$3,$4)', [b.id, d.days, d.reason, u.id]);
      await this.audit.log(c, u, 'leave_balance_adjusted', 'leave_balance', b.id, { available: b.available }, { days: d.days, reason: d.reason });
      return this.s.balance(c, d.employeeId, d.leaveTypeId, d.year);
    });
  }
  @Get('permissions') async permissions(@CurrentUser() u: AuthUser) {
    const team = u.role === 'employee' ? [u.employeeId] : await this.ctx.teamIds(u);
    return this.db.query(`SELECT p.*, r.request_no, e.full_name, e.code FROM attendance_permissions p JOIN leave_requests r ON r.id=p.request_id JOIN employees e ON e.id=p.employee_id
      ${team ? 'WHERE p.employee_id = ANY($1)' : ''} ORDER BY p.permission_date DESC LIMIT 300`, team ? [team] : []);
  }

  // ---- configuration ----
  @Get('types') types() { return this.db.query('SELECT * FROM leave_types ORDER BY category, name'); }
  @Post('types') @Requires('rules.write') async addType(@CurrentUser() u: AuthUser, @Body() d: TypeDto) { return this.saveType(u, d); }
  @Put('types/:id') @Requires('rules.write') async editType(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() d: TypeDto) { return this.saveType(u, d, Number(id)); }
  private async saveType(u: AuthUser, d: TypeDto, id?: number) {
    if ((d.category === 'permission') !== !!d.permissionKind) throw new BadRequestException('permissionKind is required for permissions and only for permissions');
    const v = [d.code, d.name.trim(), d.category, d.permissionKind ?? null, d.isPaid, !!d.isEmergency, d.category === 'leave' && d.deductsBalance, d.annualQuota, d.allowHalfDay ?? true, d.allowHourly ?? false, !!d.requiresDocument, d.color ?? '#E06C37', d.isActive ?? true];
    const before = id ? await this.db.one('SELECT * FROM leave_types WHERE id=$1', [id]) : undefined;
    const r = id ? await this.db.one(`UPDATE leave_types SET code=$1, name=$2, category=$3, permission_kind=$4, is_paid=$5, is_emergency=$6, deducts_balance=$7, annual_quota=$8, allow_half_day=$9, allow_hourly=$10, requires_document=$11, color=$12, is_active=$13 WHERE id=$14 RETURNING *`, [...v, id])
      : await this.db.one(`INSERT INTO leave_types (code, name, category, permission_kind, is_paid, is_emergency, deducts_balance, annual_quota, allow_half_day, allow_hourly, requires_document, color, is_active) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING *`, v)
        .catch((e) => { if (e.code === '23505') throw new BadRequestException('Code already exists'); throw e; });
    if (!r) throw new NotFoundException();
    await this.audit.log(null, u, id ? 'leave_type_updated' : 'leave_type_created', 'leave_type', r.id, before, r); return r;
  }

  @Get('workflows') async workflows() {
    const w = await this.db.query('SELECT * FROM approval_workflows ORDER BY is_emergency DESC, priority DESC, id');
    const s = await this.db.query('SELECT * FROM approval_workflow_steps ORDER BY step_order, id');
    return w.map((x: any) => ({ ...x, steps: s.filter((y: any) => y.workflow_id === x.id) }));
  }
  @Post('workflows') @Requires('rules.write') saveNew(@CurrentUser() u: AuthUser, @Body() d: WorkflowDto) { return this.saveWorkflow(u, d); }
  @Put('workflows/:id') @Requires('rules.write') saveOld(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() d: WorkflowDto) { return this.saveWorkflow(u, d, Number(id)); }
  private async saveWorkflow(u: AuthUser, d: WorkflowDto, id?: number) {
    if (!d.steps.length) throw new BadRequestException('Add at least one approval step');
    if ((d.scopeType === 'default') !== (d.scopeId == null)) throw new BadRequestException('scopeId required unless scope is default');
    for (const s of d.steps) if ((s.approverType === 'employee') !== !!s.approverEmployeeId) throw new BadRequestException('approverEmployeeId only for approverType=employee');
    return this.db.tx(async (c) => {
      const v = [d.name.trim(), d.scopeType, d.scopeId ?? null, d.leaveTypeIds?.length ? d.leaveTypeIds : null, d.isEmergency, d.allowDirectAdmin, d.notifyRoles, d.notifyEmployeeIds ?? [], d.priority, d.isActive];
      let row;
      if (id) {
        row = (await c.query(`UPDATE approval_workflows SET name=$1, scope_type=$2, scope_id=$3, leave_type_ids=$4, is_emergency=$5, allow_direct_admin=$6, notify_roles=$7, notify_employee_ids=$8, priority=$9, is_active=$10 WHERE id=$11 RETURNING *`, [...v, id])).rows[0];
        if (!row) throw new NotFoundException();
        await c.query('DELETE FROM approval_workflow_steps WHERE workflow_id=$1', [id]);
      } else row = (await c.query(`INSERT INTO approval_workflows (name, scope_type, scope_id, leave_type_ids, is_emergency, allow_direct_admin, notify_roles, notify_employee_ids, priority, is_active) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`, v)).rows[0];
      for (const s of d.steps) await c.query(`INSERT INTO approval_workflow_steps (workflow_id, step_order, approver_type, approver_employee_id, parallel_rule, is_final_authority) VALUES ($1,$2,$3,$4,$5,$6)`,
        [row.id, s.stepOrder, s.approverType, s.approverEmployeeId ?? null, s.parallelRule, s.isFinalAuthority]);
      await this.audit.log(c, u, id ? 'workflow_updated' : 'workflow_created', 'approval_workflow', row.id, undefined, d);
      return row;
    });
  }
}

@Module({ providers: [LeaveService], controllers: [LeaveController], exports: [LeaveService] })
export class LeaveModule {}
