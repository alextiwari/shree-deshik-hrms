import { BadRequestException, Body, Controller, Delete, ForbiddenException, Get, HttpCode, Module, NotFoundException, Param, Patch, Post, Query } from '@nestjs/common';
import { IsBoolean, IsDateString, IsIn, IsInt, IsNumber, IsOptional, IsString, Matches, Max, MaxLength, Min, MinLength } from 'class-validator';
import { DbService } from '../../common/db.service';
import { AuditService } from '../../common/audit.service';
import { AuthUser, CurrentUser, Requires } from '../../common/auth';
import { MonthService } from '../../common/month.service';
import { toRule } from '../../common/work-context.service';
import { isPeriod, localDate } from '../../common/time';
import { validateRule } from '../../../../payroll-engine/src';

const PEN = ['none', 'half_day', 'fixed_amount'];
class RuleDto {
  @IsString() @MinLength(2) @MaxLength(100) name: string;
  @IsDateString() effectiveFrom: string;
  @IsInt() @Min(0) @Max(1440) dailyRequiredMin: number;
  @IsOptional() @IsInt() @Min(0) weeklyRequiredMin?: number; @IsOptional() @IsInt() @Min(0) monthlyRequiredMin?: number;
  @IsInt() @Min(1) @Max(1440) fullDayMin: number; @IsInt() @Min(0) @Max(1440) halfDayMin: number;
  @IsOptional() @IsInt() @Min(0) @Max(31) lateFreePerMonth?: number; @IsOptional() @IsIn(PEN) latePenaltyType?: string; @IsOptional() @IsNumber() @Min(0) latePenaltyAmount?: number;
  @IsOptional() @IsInt() @Min(0) @Max(31) earlyFreePerMonth?: number; @IsOptional() @IsIn(PEN) earlyPenaltyType?: string; @IsOptional() @IsNumber() @Min(0) earlyPenaltyAmount?: number;
  @IsOptional() @IsBoolean() overtimeEnabled?: boolean; @IsOptional() @IsInt() @Min(0) overtimeAfterMin?: number; @IsOptional() @IsNumber() @Min(1) @Max(4) overtimeRate?: number;
  @IsOptional() @IsNumber() @Min(1) @Max(4) holidayDutyRate?: number; @IsOptional() @IsIn(['calendar', 'fixed_26', 'fixed_30']) perDayBasis?: string;
  @IsOptional() @IsNumber() @Min(0) @Max(100) maxDeductionPercent?: number; @IsOptional() @IsString() @MaxLength(500) notes?: string;
}
class NewRuleDto extends RuleDto { @Matches(/^[a-z0-9-]{3,40}$/, { message: 'ruleKey: 3–40 lowercase letters, digits, hyphens' }) ruleKey: string; }
class RejectDto { @IsString() @MinLength(3) reason: string; }
class AssignDto {
  @IsString() ruleKey: string; @IsIn(['company', 'department', 'designation', 'project', 'site', 'employee']) scopeType: string;
  @IsOptional() @IsInt() scopeId?: number | null; @IsDateString() effectiveFrom: string; @IsOptional() @IsDateString() effectiveTo?: string | null;
}
class PreviewDto { @IsInt() employeeId: number; @Matches(/^\d{4}-\d{2}$/) period: string; }

const COLS = ['name', 'effective_from', 'daily_required_min', 'weekly_required_min', 'monthly_required_min', 'full_day_min', 'half_day_min', 'late_free_per_month', 'late_penalty_type',
  'late_penalty_amount', 'early_free_per_month', 'early_penalty_type', 'early_penalty_amount', 'overtime_enabled', 'overtime_after_min', 'overtime_rate', 'holiday_duty_rate', 'per_day_basis', 'max_deduction_percent', 'notes'];
const vals = (d: RuleDto) => [d.name.trim(), d.effectiveFrom, d.dailyRequiredMin, d.weeklyRequiredMin ?? 0, d.monthlyRequiredMin ?? 0, d.fullDayMin, d.halfDayMin, d.lateFreePerMonth ?? 0,
  d.latePenaltyType ?? 'none', d.latePenaltyAmount ?? 0, d.earlyFreePerMonth ?? 0, d.earlyPenaltyType ?? 'none', d.earlyPenaltyAmount ?? 0, !!d.overtimeEnabled, d.overtimeAfterMin ?? 0,
  d.overtimeRate ?? 1, d.holidayDutyRate ?? 1, d.perDayBasis ?? 'calendar', d.maxDeductionPercent ?? 50, d.notes ?? null];
function check(d: RuleDto) {
  const errs = validateRule({ fullDayMin: d.fullDayMin, halfDayMin: d.halfDayMin, overtimeEnabled: d.overtimeEnabled, overtimeRate: d.overtimeRate ?? 1, maxDeductionPercent: d.maxDeductionPercent ?? 50 });
  if (errs.length) throw new BadRequestException(errs.join('; '));
}

@Controller('rules')
export class RulesController {
  constructor(private db: DbService, private audit: AuditService, private month: MonthService) {}

  @Get() @Requires('rules.read') list() {
    return this.db.query(`SELECT r.*, cu.login AS created_by_login, au.login AS approved_by_login FROM attendance_rules r LEFT JOIN users cu ON cu.id=r.created_by LEFT JOIN users au ON au.id=r.approved_by
      ORDER BY r.rule_key, r.version DESC`);
  }
  @Get('assignments') @Requires('rules.read') assignments() { return this.db.query('SELECT * FROM rule_assignments ORDER BY id'); }

  /** New rule (version 1) – saved as draft */
  @Post() @Requires('rules.write') async create(@CurrentUser() u: AuthUser, @Body() d: NewRuleDto) {
    check(d);
    if (await this.db.one('SELECT 1 FROM attendance_rules WHERE rule_key=$1', [d.ruleKey])) throw new BadRequestException('Rule key already exists – create a new version instead');
    const r = await this.db.one(`INSERT INTO attendance_rules (rule_key, version, ${COLS.join(', ')}, created_by) VALUES ($1, 1, ${COLS.map((_, i) => `$${i + 2}`).join(', ')}, $${COLS.length + 2}) RETURNING *`,
      [d.ruleKey, ...vals(d), u.id]);
    await this.audit.log(null, u, 'rule_draft_created', 'attendance_rule', r!.id, undefined, r); return r;
  }
  /** New version of an existing rule – the current approved version keeps applying until this one is approved and effective */
  @Post(':ruleKey/versions') @Requires('rules.write') async newVersion(@CurrentUser() u: AuthUser, @Param('ruleKey') key: string, @Body() d: RuleDto) {
    check(d);
    const last = await this.db.one('SELECT max(version) AS v FROM attendance_rules WHERE rule_key=$1', [key]);
    if (!last?.v) throw new NotFoundException('Rule not found');
    const r = await this.db.one(`INSERT INTO attendance_rules (rule_key, version, ${COLS.join(', ')}, created_by) VALUES ($1, $2, ${COLS.map((_, i) => `$${i + 3}`).join(', ')}, $${COLS.length + 3}) RETURNING *`,
      [key, last.v + 1, ...vals(d), u.id]);
    await this.audit.log(null, u, 'rule_version_created', 'attendance_rule', r!.id, undefined, r); return r;
  }
  @Patch(':id') @Requires('rules.write') async edit(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() d: RuleDto) {
    check(d);
    const before = await this.db.one('SELECT * FROM attendance_rules WHERE id=$1', [id]); if (!before) throw new NotFoundException();
    if (!['draft', 'rejected'].includes(before.status)) throw new BadRequestException('Only draft or rejected versions can be edited – create a new version');
    const r = await this.db.one(`UPDATE attendance_rules SET ${COLS.map((c, i) => `${c}=$${i + 1}`).join(', ')}, status='draft', rejection_reason=NULL WHERE id=$${COLS.length + 1} RETURNING *`, [...vals(d), id]);
    await this.audit.log(null, u, 'rule_draft_updated', 'attendance_rule', id, before, r); return r;
  }
  @Post(':id/submit') @HttpCode(200) @Requires('rules.write') async submit(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    const r = await this.db.one(`UPDATE attendance_rules SET status='pending_approval', submitted_at=now() WHERE id=$1 AND status IN ('draft','rejected') RETURNING *`, [id]);
    if (!r) throw new BadRequestException('Only draft/rejected versions can be submitted');
    await this.audit.log(null, u, 'rule_submitted', 'attendance_rule', id); return r;
  }
  /** Super Admin approval (maker-checker: creator cannot approve). Never changes a locked payroll period. */
  @Post(':id/approve') @HttpCode(200) @Requires('rules.approve') async approve(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.db.tx(async (c) => {
      const r = (await c.query('SELECT * FROM attendance_rules WHERE id=$1 FOR UPDATE', [id])).rows[0];
      if (!r) throw new NotFoundException();
      if (r.status !== 'pending_approval') throw new BadRequestException('Only versions pending approval can be approved');
      if (r.created_by === u.id) throw new ForbiddenException('Maker-checker: the person who created a rule cannot approve it');
      const locked = (await c.query(`SELECT period FROM payroll_runs WHERE status='locked' AND period >= to_char($1::date, 'YYYY-MM') ORDER BY period LIMIT 1`, [r.effective_from])).rows[0];
      if (locked) throw new BadRequestException(`Payroll ${locked.period} is locked – choose an effective date after it (no retroactive change to finalised payroll)`);
      const out = (await c.query(`UPDATE attendance_rules SET status='approved', approved_by=$1, approved_at=now() WHERE id=$2 RETURNING *`, [u.id, id])).rows[0];
      await this.audit.log(c, u, 'rule_approved', 'attendance_rule', id, { status: r.status }, { status: 'approved', effective_from: r.effective_from });
      return out;
    });
  }
  @Post(':id/reject') @HttpCode(200) @Requires('rules.approve') async reject(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() d: RejectDto) {
    const r = await this.db.one(`UPDATE attendance_rules SET status='rejected', rejection_reason=$1 WHERE id=$2 AND status='pending_approval' RETURNING *`, [d.reason, id]);
    if (!r) throw new BadRequestException('Only versions pending approval can be rejected');
    await this.audit.log(null, u, 'rule_rejected', 'attendance_rule', id, undefined, { reason: d.reason }); return r;
  }

  /** Calculation preview: run any version (even a draft) on an employee's real attendance and compare with the current rule. Nothing is saved. */
  @Post(':id/preview') @HttpCode(200) @Requires('rules.read') async preview(@Param('id') id: string, @Body() d: PreviewDto) {
    if (!isPeriod(d.period)) throw new BadRequestException('period must be YYYY-MM');
    const r = await this.db.one('SELECT * FROM attendance_rules WHERE id=$1', [id]); if (!r) throw new NotFoundException();
    const [withRule, current] = await Promise.all([this.month.build(d.employeeId, d.period, { ruleOverride: toRule(r) }), this.month.build(d.employeeId, d.period)]);
    const sum = (m: any) => (m.pay ? { rule: m.rule ? `${m.rule.name} v${m.rule.version}` : null, payableDays: m.pay.payableDays, deductions: m.pay.deductions, earnings: m.pay.earnings, net: m.pay.net, lines: m.pay.lines } : null);
    return { employee: withRule.employee, period: d.period, preview: sum(withRule), current: sum(current), difference: withRule.pay && current.pay ? Math.round((withRule.pay.net - current.pay.net) * 100) / 100 : null };
  }

  @Post('assignments') @Requires('rules.write') async assign(@CurrentUser() u: AuthUser, @Body() d: AssignDto) {
    if ((d.scopeType === 'company') !== (d.scopeId == null)) throw new BadRequestException('scopeId required except for company scope');
    if (!(await this.db.one('SELECT 1 FROM attendance_rules WHERE rule_key=$1', [d.ruleKey]))) throw new NotFoundException('Rule not found');
    const r = await this.db.one(`INSERT INTO rule_assignments (rule_key, scope_type, scope_id, effective_from, effective_to, created_by) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`,
      [d.ruleKey, d.scopeType, d.scopeId ?? null, d.effectiveFrom, d.effectiveTo ?? null, u.id]);
    await this.audit.log(null, u, 'rule_assigned', 'rule_assignment', r!.id, undefined, r); return r;
  }
  @Delete('assignments/:id') @Requires('rules.write') async unassign(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    const r = await this.db.one(`UPDATE rule_assignments SET effective_to=$1 WHERE id=$2 RETURNING *`, [localDate(), id]); if (!r) throw new NotFoundException();
    await this.audit.log(null, u, 'rule_unassigned', 'rule_assignment', id, undefined, r); return r;
  }
  @Get('resolve') @Requires('rules.read') async resolve(@Query('employeeId') eid: string, @Query('date') date?: string) {
    const m = await this.month.build(Number(eid), (date || localDate()).slice(0, 7));
    return { rule: m.rule, scope: m.ruleScope };
  }
}

@Module({ controllers: [RulesController] })
export class RulesModule {}
