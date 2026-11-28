/**
 * Module 15: allowance types & assignments (by employee / department / designation / project) with limits,
 * effective & expiry dates, pause / discontinue, maker-checker approval and history.
 * Also salary advances / loans recovered through payroll (Module 8 integration).
 */
import { BadRequestException, Body, Controller, ForbiddenException, Get, HttpCode, Module, NotFoundException, Param, Post, Put, Query } from '@nestjs/common';
import { IsBoolean, IsDateString, IsIn, IsInt, IsNumber, IsOptional, IsString, Matches, MaxLength, Min, MinLength } from 'class-validator';
import { DbService, Db } from '../../common/db.service';
import { AuditService } from '../../common/audit.service';
import { AuthUser, CurrentUser, Requires } from '../../common/auth';
import { localDate } from '../../common/time';
import { NotificationsService } from '../notifications/notifications.module';

const METHODS = ['fixed_monthly', 'per_present_day', 'per_km', 'per_trip', 'actual_claim'];
class TypeDto {
  @Matches(/^[A-Z0-9_]{2,12}$/, { message: 'code: 2–12 capital letters / digits' }) code: string; @IsString() @MinLength(2) @MaxLength(60) name: string;
  @IsIn(METHODS) calcMethod: string; @IsNumber() @Min(0) defaultRate: number; @IsOptional() @IsNumber() @Min(0) monthlyCap?: number | null;
  @IsOptional() @IsBoolean() prorate?: boolean; @IsOptional() @IsBoolean() isActive?: boolean;
}
class AssignDto {
  @IsInt() allowanceTypeId: number; @IsIn(['employee', 'department', 'designation', 'project']) scopeType: string; @IsInt() scopeId: number;
  @IsOptional() @IsNumber() @Min(0) rate?: number; @IsOptional() @IsNumber() @Min(0) monthlyCap?: number | null;
  @IsDateString() effectiveFrom: string; @IsOptional() @IsDateString() effectiveTo?: string | null; @IsOptional() @IsString() @MaxLength(300) note?: string;
}
class DecideDto { @IsOptional() @IsString() @MaxLength(300) comment?: string; }
class StatusDto { @IsIn(['pause', 'resume', 'discontinue']) action: string; @IsOptional() @IsDateString() effectiveTo?: string; @IsString() @MinLength(3) @MaxLength(300) reason: string; }
class AdvanceDto {
  @IsInt() employeeId: number; @IsIn(['advance', 'loan']) kind: string; @IsNumber() @Min(1) amount: number; @IsNumber() @Min(1) monthlyRecovery: number;
  @Matches(/^\d{4}-(0[1-9]|1[0-2])$/) startPeriod: string; @IsString() @MinLength(5) @MaxLength(300) reason: string;
}
class AdvanceDecideDto { @IsIn(['approve', 'reject']) decision: string; @IsOptional() @IsString() @MaxLength(300) comment?: string; @IsOptional() @IsDateString() paidOn?: string; @IsOptional() @IsString() @MaxLength(80) paymentReference?: string; }

@Controller()
export class AllowancesController {
  constructor(private db: DbService, private audit: AuditService, private notify: NotificationsService) {}
  private hist(c: Db, id: number, action: string, u: AuthUser, detail: object = {}) {
    return c.query('INSERT INTO allowance_assignment_history (assignment_id, action, detail, by_user) VALUES ($1,$2,$3,$4)', [id, action, JSON.stringify(detail), u.id]);
  }

  // ---- types ----
  @Get('allowances/types') types() { return this.db.query('SELECT * FROM allowance_types ORDER BY name'); }
  @Post('allowances/types') @Requires('allowances.write') async addType(@CurrentUser() u: AuthUser, @Body() d: TypeDto) {
    const r = await this.db.one(`INSERT INTO allowance_types (code, name, calc_method, default_rate, monthly_cap, prorate, is_active) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
      [d.code, d.name, d.calcMethod, d.defaultRate, d.monthlyCap ?? null, d.prorate ?? true, d.isActive ?? true]).catch((e) => { if (e.code === '23505') throw new BadRequestException('Code already used'); throw e; });
    await this.audit.log(null, u, 'allowance_type_created', 'allowance_type', r!.id, undefined, d); return r;
  }
  @Put('allowances/types/:id') @Requires('allowances.write') async editType(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() d: TypeDto) {
    const before = await this.db.one('SELECT * FROM allowance_types WHERE id=$1', [id]); if (!before) throw new NotFoundException();
    if (before.calc_method !== d.calcMethod) throw new BadRequestException('The calculation method cannot change once created – create a new allowance type');
    const r = await this.db.one(`UPDATE allowance_types SET code=$1, name=$2, default_rate=$3, monthly_cap=$4, prorate=$5, is_active=$6 WHERE id=$7 RETURNING *`,
      [d.code, d.name, d.defaultRate, d.monthlyCap ?? null, d.prorate ?? true, d.isActive ?? true, id]);
    await this.audit.log(null, u, 'allowance_type_updated', 'allowance_type', id, before, r); return r;
  }

  // ---- assignments ----
  @Get('allowances/assignments') @Requires('allowances.read') assignments(@Query() q: Record<string, string>) {
    const p: unknown[] = []; const w: string[] = [];
    if (q.status) { p.push(q.status); w.push(`a.status=$${p.length}`); }
    if (q.typeId) { p.push(Number(q.typeId)); w.push(`a.allowance_type_id=$${p.length}`); }
    return this.db.query(`SELECT a.*, t.name AS type_name, t.code AS type_code, t.calc_method,
        CASE a.scope_type WHEN 'employee' THEN (SELECT full_name || ' (' || code || ')' FROM employees WHERE id=a.scope_id) WHEN 'department' THEN (SELECT name FROM departments WHERE id=a.scope_id)
          WHEN 'designation' THEN (SELECT name FROM designations WHERE id=a.scope_id) ELSE (SELECT name FROM projects WHERE id=a.scope_id) END AS scope_name,
        cu.login AS created_by_login, au.login AS approved_by_login
      FROM allowance_assignments a JOIN allowance_types t ON t.id=a.allowance_type_id LEFT JOIN users cu ON cu.id=a.created_by LEFT JOIN users au ON au.id=a.approved_by
      ${w.length ? `WHERE ${w.join(' AND ')}` : ''} ORDER BY a.status='pending_approval' DESC, a.id DESC`, p);
  }
  @Get('allowances/assignments/:id/history') @Requires('allowances.read') history(@Param('id') id: string) {
    return this.db.query('SELECT h.*, u.login FROM allowance_assignment_history h LEFT JOIN users u ON u.id=h.by_user WHERE assignment_id=$1 ORDER BY h.id', [id]);
  }
  @Post('allowances/assignments') @Requires('allowances.write') async assign(@CurrentUser() u: AuthUser, @Body() d: AssignDto) {
    const t = await this.db.one('SELECT * FROM allowance_types WHERE id=$1 AND is_active', [d.allowanceTypeId]); if (!t) throw new BadRequestException('Unknown or inactive allowance type');
    if (d.effectiveTo && d.effectiveTo < d.effectiveFrom) throw new BadRequestException('Expiry date is before the effective date');
    const table = { employee: 'employees', department: 'departments', designation: 'designations', project: 'projects' }[d.scopeType]!;
    if (!(await this.db.one(`SELECT 1 FROM ${table} WHERE id=$1`, [d.scopeId]))) throw new BadRequestException(`${d.scopeType} not found`);
    const locked = await this.db.one(`SELECT period FROM payroll_runs WHERE status='locked' AND period >= to_char($1::date,'YYYY-MM') ORDER BY period DESC LIMIT 1`, [d.effectiveFrom]);
    if (locked) throw new BadRequestException(`Payroll ${locked.period} is locked – the effective date must be after it`);
    return this.db.tx(async (c) => {
      const r = (await c.query(`INSERT INTO allowance_assignments (allowance_type_id, scope_type, scope_id, rate, monthly_cap, effective_from, effective_to, note, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
        [d.allowanceTypeId, d.scopeType, d.scopeId, d.rate ?? t.default_rate, d.monthlyCap ?? null, d.effectiveFrom, d.effectiveTo ?? null, d.note ?? null, u.id])).rows[0];
      await this.hist(c, r.id, 'created', u, { rate: r.rate, from: r.effective_from, to: r.effective_to });
      const approvers = (await c.query(`SELECT id FROM users WHERE is_active AND role IN ('super_admin','hr_manager') AND id<>$1`, [u.id])).rows.map((x: any) => x.id);
      await this.notify.send(c, approvers, { title: `Allowance approval: ${t.name}`, body: `₹${r.rate} (${t.calc_method.replace(/_/g, ' ')}) for ${d.scopeType} #${d.scopeId} from ${d.effectiveFrom}`, module: 'allowances', refId: r.id, approvalFor: approvers });
      await this.audit.log(c, u, 'allowance_assigned', 'allowance_assignment', r.id, undefined, d); return r;
    });
  }
  private async decide(u: AuthUser, id: number, approve: boolean, comment?: string) {
    return this.db.tx(async (c) => {
      const a = (await c.query('SELECT * FROM allowance_assignments WHERE id=$1 FOR UPDATE', [id])).rows[0];
      if (!a) throw new NotFoundException(); if (a.status !== 'pending_approval') throw new BadRequestException(`Assignment is ${a.status}`);
      if (a.created_by === u.id) throw new ForbiddenException('Maker-checker: the person who created the allowance cannot approve it');
      if (!approve && !comment) throw new BadRequestException('Give a reason for rejection');
      const r = (await c.query(`UPDATE allowance_assignments SET status=$1, approved_by=$2, approved_at=now() WHERE id=$3 RETURNING *`, [approve ? 'active' : 'rejected', u.id, id])).rows[0];
      await this.hist(c, id, approve ? 'approved' : 'rejected', u, { comment: comment ?? null });
      await this.audit.log(c, u, approve ? 'allowance_approved' : 'allowance_rejected', 'allowance_assignment', id, undefined, { comment }); return r;
    });
  }
  @Post('allowances/assignments/:id/approve') @HttpCode(200) @Requires('allowances.approve') approve(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() d: DecideDto) { return this.decide(u, Number(id), true, d.comment); }
  @Post('allowances/assignments/:id/reject') @HttpCode(200) @Requires('allowances.approve') reject(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() d: DecideDto) { return this.decide(u, Number(id), false, d.comment); }
  @Post('allowances/assignments/:id/status') @HttpCode(200) @Requires('allowances.write') async status(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() d: StatusDto) {
    return this.db.tx(async (c) => {
      const a = (await c.query('SELECT * FROM allowance_assignments WHERE id=$1 FOR UPDATE', [id])).rows[0]; if (!a) throw new NotFoundException();
      let next = a.status; let to = a.effective_to;
      if (d.action === 'pause') { if (a.status !== 'active') throw new BadRequestException('Only an active allowance can be paused'); next = 'paused'; }
      if (d.action === 'resume') { if (a.status !== 'paused') throw new BadRequestException('Allowance is not paused'); next = 'active'; }
      if (d.action === 'discontinue') {
        if (!['active', 'paused'].includes(a.status)) throw new BadRequestException(`Allowance is ${a.status}`);
        to = d.effectiveTo || localDate(); if (to < a.effective_from) throw new BadRequestException('End date is before the start date');
        const locked = await c.query(`SELECT period FROM payroll_runs WHERE status='locked' AND period > to_char($1::date,'YYYY-MM') LIMIT 1`, [to]);
        if (locked.rows.length) throw new BadRequestException(`Payroll ${locked.rows[0].period} is locked – choose a later end date`);
        next = 'discontinued';
      }
      const r = (await c.query('UPDATE allowance_assignments SET status=$1, effective_to=$2 WHERE id=$3 RETURNING *', [next, to, id])).rows[0];
      await this.hist(c, Number(id), d.action, u, { reason: d.reason, effectiveTo: to });
      await this.audit.log(c, u, `allowance_${d.action}`, 'allowance_assignment', id, { status: a.status }, { status: next, reason: d.reason }); return r;
    });
  }
  /** What a person actually gets: assignments that apply to them (all scopes), most specific first */
  @Get('allowances/employee/:id') @Requires('allowances.read') forEmployee(@Param('id') id: string) { return this.effective(Number(id)); }
  @Get('me/allowances') mine(@CurrentUser() u: AuthUser) { return u.employeeId ? this.effective(u.employeeId) : []; }
  private async effective(eid: number) {
    const e = await this.db.one('SELECT department_id, designation_id, project_id FROM employees WHERE id=$1', [eid]); if (!e) throw new NotFoundException();
    return this.db.query(`SELECT a.id, a.scope_type, a.rate, COALESCE(a.monthly_cap, t.monthly_cap) AS monthly_cap, a.effective_from, a.effective_to, a.status, t.name, t.calc_method
      FROM allowance_assignments a JOIN allowance_types t ON t.id=a.allowance_type_id
      WHERE a.status IN ('active','paused','pending_approval') AND (a.effective_to IS NULL OR a.effective_to >= CURRENT_DATE)
        AND ((a.scope_type='employee' AND a.scope_id=$1) OR (a.scope_type='department' AND a.scope_id=$2) OR (a.scope_type='designation' AND a.scope_id=$3) OR (a.scope_type='project' AND a.scope_id=$4))
      ORDER BY t.name, CASE a.scope_type WHEN 'employee' THEN 1 WHEN 'project' THEN 2 WHEN 'designation' THEN 3 ELSE 4 END`, [eid, e.department_id ?? 0, e.designation_id ?? 0, e.project_id ?? 0]);
  }

  // ---- advances & loans ----
  private advSql = `SELECT a.*, e.full_name, e.code, COALESCE((SELECT sum(amount) FROM advance_recoveries r WHERE r.advance_id=a.id),0) AS recovered,
      a.amount - COALESCE((SELECT sum(amount) FROM advance_recoveries r WHERE r.advance_id=a.id),0) AS outstanding, cu.login AS created_by_login, au.login AS approved_by_login
    FROM salary_advances a JOIN employees e ON e.id=a.employee_id LEFT JOIN users cu ON cu.id=a.created_by LEFT JOIN users au ON au.id=a.approved_by`;
  @Get('advances') @Requires('allowances.read') advances(@Query('status') status?: string) {
    return this.db.query(`${this.advSql} ${status ? 'WHERE a.status=$1' : ''} ORDER BY a.status='pending_approval' DESC, a.id DESC`, status ? [status] : []);
  }
  @Get('advances/:id') @Requires('allowances.read') async advance(@Param('id') id: string) {
    const a = await this.db.one(`${this.advSql} WHERE a.id=$1`, [id]); if (!a) throw new NotFoundException();
    return { ...a, recoveries: await this.db.query('SELECT * FROM advance_recoveries WHERE advance_id=$1 ORDER BY id', [id]) };
  }
  @Get('me/advances') myAdvances(@CurrentUser() u: AuthUser) { return this.db.query(`${this.advSql} WHERE a.employee_id=$1 ORDER BY a.id DESC`, [u.employeeId ?? 0]); }
  @Post('advances') @Requires('allowances.write') async addAdvance(@CurrentUser() u: AuthUser, @Body() d: AdvanceDto) {
    if (d.monthlyRecovery > d.amount) throw new BadRequestException('Monthly recovery cannot exceed the amount');
    const e = await this.db.one('SELECT id, gross_salary, status FROM employees WHERE id=$1', [d.employeeId]); if (!e) throw new BadRequestException('Employee not found');
    if (e.status === 'Exited') throw new BadRequestException('Employee has exited');
    const locked = await this.db.one(`SELECT 1 FROM payroll_runs WHERE status='locked' AND period >= $1`, [d.startPeriod]);
    if (locked) throw new BadRequestException('Recovery must start after the last locked payroll month');
    return this.db.tx(async (c) => {
      const r = (await c.query(`INSERT INTO salary_advances (employee_id, kind, amount, monthly_recovery, start_period, reason, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
        [d.employeeId, d.kind, d.amount, d.monthlyRecovery, d.startPeriod, d.reason, u.id])).rows[0];
      const approvers = (await c.query(`SELECT id FROM users WHERE is_active AND role IN ('super_admin','hr_manager') AND id<>$1`, [u.id])).rows.map((x: any) => x.id);
      await this.notify.send(c, approvers, { title: `${d.kind === 'loan' ? 'Loan' : 'Advance'} approval needed`, body: `₹${d.amount}, recovery ₹${d.monthlyRecovery}/month from ${d.startPeriod}`, module: 'advances', refId: r.id, approvalFor: approvers });
      await this.audit.log(c, u, 'advance_created', 'salary_advance', r.id, undefined, d);
      return { ...r, warning: Number(e.gross_salary) > 0 && d.monthlyRecovery > Number(e.gross_salary) * 0.5 ? 'Monthly recovery is more than 50% of gross salary – check it is lawful and agreed in writing' : undefined };
    });
  }
  @Post('advances/:id/decide') @HttpCode(200) @Requires('allowances.approve') async decideAdvance(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() d: AdvanceDecideDto) {
    return this.db.tx(async (c) => {
      const a = (await c.query('SELECT a.*, us.id AS emp_user FROM salary_advances a LEFT JOIN users us ON us.employee_id=a.employee_id WHERE a.id=$1 FOR UPDATE OF a', [id])).rows[0];
      if (!a) throw new NotFoundException(); if (a.status !== 'pending_approval') throw new BadRequestException(`Advance is ${a.status}`);
      if (a.created_by === u.id) throw new ForbiddenException('Maker-checker: the person who entered the advance cannot approve it');
      if (d.decision === 'reject' && !d.comment) throw new BadRequestException('Give a reason for rejection');
      const r = (await c.query(`UPDATE salary_advances SET status=$1, approved_by=$2, approved_at=now(), paid_on=$3, payment_reference=$4 WHERE id=$5 RETURNING *`,
        [d.decision === 'approve' ? 'active' : 'rejected', u.id, d.decision === 'approve' ? d.paidOn ?? localDate() : null, d.paymentReference ?? null, id])).rows[0];
      await this.notify.send(c, [a.emp_user], { title: `${a.kind === 'loan' ? 'Loan' : 'Advance'} ${d.decision === 'approve' ? 'approved' : 'rejected'}`, body: d.decision === 'approve' ? `₹${a.amount}; ₹${a.monthly_recovery}/month will be recovered from salary from ${a.start_period}.` : d.comment!, module: 'advances', refId: a.id });
      await this.audit.log(c, u, `advance_${d.decision}d`, 'salary_advance', id, undefined, d); return r;
    });
  }
}

@Module({ controllers: [AllowancesController] })
export class AllowancesModule {}
