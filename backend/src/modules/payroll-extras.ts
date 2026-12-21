import { BadRequestException, Body, ConflictException, Controller, ForbiddenException, Get, NotFoundException, Param, Post, Put, Query, Res, StreamableFile } from '@nestjs/common';
import ExcelJS from 'exceljs';
import PDFDocument from 'pdfkit';
import { Db, Q } from '../core/db';
import { Audit } from '../core/audit';
import { Notify } from '../core/notify';
import { AuthUser, Perm, User, can } from '../core/auth';
import { idParam, pick } from '../core/validate';
import { istDate } from './calc';
import { checklistScope, isCompany } from './checklists';
import { docLang, pdfFonts } from '../core/doclang';

/**
 * Older ideas, batch B (payroll side):
 *  #10 payslip on WhatsApp (link to the app, never the amount in the message) with sent / not sent status
 *  #16 overtime approval — only approved minutes reach payroll
 *  #18 sales incentive rules and festival bonus batches → payroll adjustments after approval (not by the maker)
 *  #20 full & final statement (draft figures + gratuity estimate, PDF)
 *  #22 PF (ECR text), ESI, PT and TDS reports from a payroll run
 */
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
const r2 = (n: number) => Math.round(n * 100) / 100;
const inr = (n: any) => `Rs ${Number(n ?? 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
async function periodClosed(db: Db | Q, period: string) {
  const q = 'q' in db ? (db as Db).q.bind(db) : async (s: string, p: any[]) => (await (db as Q).query(s, p)).rows;
  return (await q(`SELECT 1 FROM payroll_runs WHERE period=$1 AND status IN ('approved','locked')`, [period])).length > 0;
}

@Controller()
export class PayrollExtrasController {
  constructor(private db: Db, private audit: Audit, private notify: Notify) {}

  // ------------------------------------------------------------------ #10 payslip on WhatsApp
  @Get('payroll/runs/:id/whatsapp') async waList(@Param('id') id: string, @User() u: AuthUser) {
    if (!can(u, 'payroll.run') && !can(u, 'payroll.lock')) throw new ForbiddenException();
    const run = await this.db.one('SELECT id, period, status, payslips_published FROM payroll_runs WHERE id=$1', [idParam(id)]); if (!run) throw new NotFoundException();
    if (run.status !== 'locked') throw new BadRequestException('Payslips can be shared only after the payroll is locked');
    const rows = await this.db.q(`SELECT i.id item_id, e.id employee_id, e.employee_code, e.first_name, e.first_name || ' ' || COALESCE(e.last_name,'') name, e.phone, i.wa_sent_at, su.email sent_by
      FROM payroll_items i JOIN employees e ON e.id=i.employee_id LEFT JOIN users su ON su.id=i.wa_sent_by WHERE i.payroll_run_id=$1 ORDER BY e.employee_code`, [run.id]);
    return { run, rows, sent: rows.filter((r: any) => r.wa_sent_at).length };
  }
  @Post('payroll/items/:id/whatsapp-sent') async waSent(@Param('id') id: string, @Body() b: any, @User() u: AuthUser) {
    if (!can(u, 'payroll.run') && !can(u, 'payroll.lock')) throw new ForbiddenException();
    const undo = b?.undo === true;
    const r = await this.db.one(`UPDATE payroll_items i SET wa_sent_at=${undo ? 'NULL' : 'now()'}, wa_sent_by=${undo ? 'NULL' : '$2'} FROM payroll_runs r WHERE i.id=$1 AND r.id=i.payroll_run_id AND r.status='locked' RETURNING i.id, i.wa_sent_at`, undo ? [idParam(id)] : [idParam(id), u.userId]);
    if (!r) throw new NotFoundException('Payslip not found or payroll not locked'); return r;
  }

  // ------------------------------------------------------------------ #16 overtime approval
  private async otSetting() {
    const v = (await this.db.one(`SELECT value FROM system_settings WHERE key='punch_out_reminder'`))?.value ?? {};
    return { needsReason: v.overtime_needs_reason !== false, needsApproval: v.overtime_needs_approval === true };
  }
  @Get('overtime') async otList(@Query() q: any, @User() u: AuthUser) {
    const month = MONTH.test(q.month ?? '') ? q.month : istDate().slice(0, 7); const st = ['pending', 'approved', 'rejected', 'all'].includes(q.status) ? q.status : 'pending';
    const s = await this.otSetting(); const p: any[] = [`${month}-01`]; const w = checklistScope(u, 'e', p);
    if (!isCompany(u) && !can(u, 'approvals.act') && !can(u, 'tasks.manage') && !can(u, 'attendance.read')) throw new ForbiddenException();
    const rows = await this.db.q(`SELECT a.id, a.work_date, a.overtime_minutes, a.ot_reason, a.ot_status, a.ot_approved_minutes, a.ot_note, a.ot_decided_at, du.email decided_by, a.punch_out_at,
        e.id employee_id, e.employee_code, e.first_name || ' ' || COALESCE(e.last_name,'') name, d.name department,
        EXISTS (SELECT 1 FROM payroll_runs r WHERE r.period=to_char(a.work_date,'YYYY-MM') AND r.status IN ('approved','locked')) closed
      FROM attendance a JOIN employees e ON e.id=a.employee_id LEFT JOIN departments d ON d.id=e.department_id LEFT JOIN users du ON du.id=a.ot_decided_by
      WHERE a.work_date >= $1::date AND a.work_date < ($1::date + interval '1 month') AND a.overtime_minutes > 0 ${s.needsReason ? 'AND a.ot_reason IS NOT NULL' : ''}
        AND e.id <> ${Number(u.employeeId ?? -1)} AND ${w}
        ${st === 'pending' ? 'AND a.ot_status IS NULL' : st === 'all' ? '' : `AND a.ot_status='${st}'`}
      ORDER BY a.work_date DESC, name LIMIT 500`, p);
    return { month, status: st, needs_approval: s.needsApproval, rows };
  }
  @Post('overtime/decide') async otDecide(@Body() b: any, @User() u: AuthUser) {
    const d = pick(b, { ids: { type: 'int[]', required: true }, decision: { type: 'string', required: true, enum: ['approved', 'rejected'] }, minutes: { type: 'int', min: 0, max: 960 }, note: { type: 'text', maxLen: 500 } });
    if (!d.ids.length || d.ids.length > 300) throw new BadRequestException('Choose 1 to 300 entries');
    if (d.decision === 'rejected' && !d.note?.trim()) throw new BadRequestException('Write why the overtime is rejected');
    if (d.minutes != null && d.ids.length > 1) throw new BadRequestException('Change minutes one entry at a time');
    const done: number[] = [];
    await this.db.tx(async c => {
      for (const id of d.ids) {
        const p: any[] = [id]; const a = (await c.query(`SELECT a.*, e.id emp FROM attendance a JOIN employees e ON e.id=a.employee_id WHERE a.id=$1 AND ${checklistScope(u, 'e', p)} FOR UPDATE OF a`, p)).rows[0];
        if (!a) throw new ForbiddenException(`Entry ${id}: not in your team`);
        if (a.emp === u.employeeId) throw new ForbiddenException('You cannot approve your own overtime');
        if (!(a.overtime_minutes > 0)) throw new BadRequestException(`Entry ${id}: no overtime`);
        const period = String(a.work_date instanceof Date ? a.work_date.toISOString() : a.work_date).slice(0, 7);
        if (await periodClosed(c, period)) throw new ConflictException(`Payroll for ${period} is already final – overtime cannot be changed`);
        const mins = d.decision === 'approved' ? Math.min(d.minutes ?? a.overtime_minutes, a.overtime_minutes) : 0;
        await c.query(`UPDATE attendance SET ot_status=$2, ot_approved_minutes=$3, ot_note=$4, ot_decided_by=$5, ot_decided_at=now() WHERE id=$1`, [id, d.decision, mins, d.note ?? null, u.userId]);
        await this.audit.log(u, 'overtime.' + d.decision, 'attendance', id, { ot_status: a.ot_status, ot_approved_minutes: a.ot_approved_minutes }, { ot_status: d.decision, ot_approved_minutes: mins, note: d.note }, c);
        const eu = (await c.query('SELECT id FROM users WHERE employee_id=$1 AND is_active', [a.emp])).rows[0];
        if (eu) await this.notify.send([eu.id], d.decision === 'approved' ? '✅ Overtime approved' : '❌ Overtime not approved', `${String(a.work_date).slice(0, 10)}: ${d.decision === 'approved' ? `${mins} minutes will be paid` : d.note}`, 'attendance', undefined, c);
        done.push(id);
      }
    });
    return { ok: true, done: done.length };
  }
  @Put('overtime/settings') async otSettings(@Body() b: any, @User() u: AuthUser) {
    if (!can(u, 'settings.manage') && !can(u, 'policies.manage')) throw new ForbiddenException();
    const d = pick(b, { needs_approval: { type: 'bool', required: true } });
    await this.db.q(`INSERT INTO system_settings(key, value) VALUES ('punch_out_reminder', $1) ON CONFLICT (key) DO UPDATE SET value = system_settings.value || $1, updated_by=$2, updated_at=now()`, [{ overtime_needs_approval: d.needs_approval }, u.userId]);
    await this.audit.log(u, 'update', 'system_settings', 'punch_out_reminder', null, { overtime_needs_approval: d.needs_approval }); return { ok: true };
  }
  @Get('me/overtime') async myOt(@User() u: AuthUser) {
    if (!u.employeeId) return [];
    return this.db.q(`SELECT id, work_date, overtime_minutes, ot_reason, ot_status, ot_approved_minutes, ot_note FROM attendance WHERE employee_id=$1 AND overtime_minutes > 0 ORDER BY work_date DESC LIMIT 60`, [u.employeeId]);
  }

  // ------------------------------------------------------------------ #18 incentive rules & entries
  @Get('incentives/rules') async rules(@User() u: AuthUser) {
    if (!can(u, 'payroll.run') && !can(u, 'payroll.approve') && !can(u, 'sales.targets')) throw new ForbiddenException();
    return this.db.q(`SELECT r.*, r.value::float, p.name project, (SELECT count(*)::int FROM incentive_entries x WHERE x.rule_id=r.id) entries FROM incentive_rules r LEFT JOIN projects p ON p.id=r.project_id ORDER BY r.is_active DESC, r.id DESC`);
  }
  private ruleSchema = { name: { type: 'string', required: true, maxLen: 120 }, project_id: 'int', basis: { type: 'string', required: true, enum: ['percent', 'fixed'] }, value: { type: 'money', required: true, min: 0.01 },
    trigger: { type: 'string', enum: ['booking', 'payment'] }, payment_pct: { type: 'int', min: 1, max: 100 }, valid_from: 'date', valid_to: 'date', is_active: 'bool' } as const;
  @Perm('payroll.run') @Post('incentives/rules') async addRule(@Body() b: any, @User() u: AuthUser) {
    const d = pick(b, this.ruleSchema as any); this.checkRule(d);
    const r = await this.db.one(`INSERT INTO incentive_rules(name, project_id, basis, value, trigger, payment_pct, valid_from, valid_to, is_active, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`,
      [d.name, d.project_id ?? null, d.basis, d.value, d.trigger ?? 'booking', d.trigger === 'payment' ? d.payment_pct : null, d.valid_from ?? null, d.valid_to ?? null, d.is_active ?? true, u.userId]);
    await this.audit.log(u, 'create', 'incentive_rules', r.id, null, r); return r;
  }
  @Perm('payroll.run') @Put('incentives/rules/:id') async updRule(@Param('id') id: string, @Body() b: any, @User() u: AuthUser) {
    const before = await this.db.one('SELECT * FROM incentive_rules WHERE id=$1', [idParam(id)]); if (!before) throw new NotFoundException();
    const d = { ...before, ...pick(b, this.ruleSchema as any, true) }; d.value = Number(d.value); this.checkRule(d);
    const r = await this.db.one(`UPDATE incentive_rules SET name=$2, project_id=$3, basis=$4, value=$5, trigger=$6, payment_pct=$7, valid_from=$8, valid_to=$9, is_active=$10 WHERE id=$1 RETURNING *`,
      [before.id, d.name, d.project_id ?? null, d.basis, d.value, d.trigger, d.trigger === 'payment' ? d.payment_pct : null, d.valid_from ?? null, d.valid_to ?? null, d.is_active]);
    await this.audit.log(u, 'update', 'incentive_rules', r.id, before, r); return r;
  }
  private checkRule(d: any) {
    if (d.basis === 'percent' && Number(d.value) > 20) throw new BadRequestException('Percent incentive above 20% looks wrong – check the value');
    if (d.trigger === 'payment' && !d.payment_pct) throw new BadRequestException('Give the % of payment received that earns the incentive');
    if (d.valid_from && d.valid_to && String(d.valid_to) < String(d.valid_from)) throw new BadRequestException('Valid to is before valid from');
  }
  /** Finds bookings that earned an incentive (each rule pays once per booking). Cancelled bookings cancel pending entries. */
  @Post('incentives/scan') async scan(@User() u: AuthUser) {
    if (!can(u, 'payroll.run')) throw new ForbiddenException();
    let added = 0;
    await this.db.q(`UPDATE incentive_entries x SET status='cancelled', note='Booking cancelled' FROM crm_bookings b WHERE b.id=x.booking_id AND b.status='cancelled' AND x.status='pending'`);
    for (const r of await this.db.q('SELECT * FROM incentive_rules WHERE is_active')) {
      const rows = await this.db.q(`SELECT b.id, b.booked_on, (b.price-b.discount)::float net, ou.employee_id,
          (SELECT COALESCE(sum(amount),0)::float FROM crm_receipts rc WHERE rc.booking_id=b.id AND rc.verified_at IS NOT NULL) received,
          (SELECT max(rc.paid_on) FROM crm_receipts rc WHERE rc.booking_id=b.id AND rc.verified_at IS NOT NULL) last_receipt
        FROM crm_bookings b JOIN crm_units x ON x.id=b.unit_id JOIN users ou ON ou.id=b.owner_user_id
        WHERE b.status='active' AND ou.employee_id IS NOT NULL AND ($1::int IS NULL OR x.project_id=$1) AND ($2::date IS NULL OR b.booked_on >= $2) AND ($3::date IS NULL OR b.booked_on <= $3)
          AND NOT EXISTS (SELECT 1 FROM incentive_entries e WHERE e.rule_id=$4 AND e.booking_id=b.id)`, [r.project_id, r.valid_from, r.valid_to, r.id]);
      for (const b of rows) {
        if (r.trigger === 'payment' && b.received < b.net * r.payment_pct / 100) continue;
        const amount = r2(r.basis === 'percent' ? b.net * Number(r.value) / 100 : Number(r.value)); if (!(amount > 0)) continue;
        const earned = r.trigger === 'payment' ? (b.last_receipt ?? b.booked_on) : b.booked_on;
        const ins = await this.db.one(`INSERT INTO incentive_entries(rule_id, booking_id, employee_id, base, amount, earned_on) VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING RETURNING id`, [r.id, b.id, b.employee_id, b.net, amount, earned]);
        if (ins) added++;
      }
    }
    return { added };
  }
  @Get('incentives') async entries(@Query() q: any, @User() u: AuthUser) {
    if (!can(u, 'payroll.run') && !can(u, 'payroll.approve')) throw new ForbiddenException();
    const st = ['pending', 'approved', 'rejected', 'cancelled'].includes(q.status) ? q.status : null;
    return this.db.q(`SELECT x.*, x.amount::float, x.base::float, r.name rule, e.employee_code, e.first_name || ' ' || COALESCE(e.last_name,'') employee, b.buyer_name, un.label unit, p.name project
      FROM incentive_entries x JOIN incentive_rules r ON r.id=x.rule_id JOIN employees e ON e.id=x.employee_id JOIN crm_bookings b ON b.id=x.booking_id JOIN crm_units un ON un.id=b.unit_id JOIN projects p ON p.id=un.project_id
      ${st ? 'WHERE x.status=$1' : ''} ORDER BY x.earned_on DESC, x.id DESC LIMIT 500`, st ? [st] : []);
  }
  @Post('incentives/decide') async decide(@Body() b: any, @User() u: AuthUser) {
    if (!can(u, 'payroll.approve')) throw new ForbiddenException('Only payroll approvers (Founder / Director / Admin) can approve incentives');
    const d = pick(b, { ids: { type: 'int[]', required: true }, decision: { type: 'string', required: true, enum: ['approved', 'rejected'] }, period: 'string', note: { type: 'text', maxLen: 500 } });
    if (d.decision === 'approved' && !MONTH.test(d.period ?? '')) throw new BadRequestException('Choose the salary month (YYYY-MM) in which to pay');
    if (d.decision === 'rejected' && !d.note?.trim()) throw new BadRequestException('Write why it is rejected');
    if (d.decision === 'approved' && await periodClosed(this.db, d.period)) throw new ConflictException(`Payroll for ${d.period} is already final – choose a later month`);
    let n = 0;
    await this.db.tx(async c => {
      for (const id of d.ids) {
        const x = (await c.query(`SELECT x.*, r.name rule, b.buyer_name, un.label unit, r.created_by rule_by FROM incentive_entries x JOIN incentive_rules r ON r.id=x.rule_id JOIN crm_bookings b ON b.id=x.booking_id JOIN crm_units un ON un.id=b.unit_id WHERE x.id=$1 FOR UPDATE OF x`, [id])).rows[0];
        if (!x || x.status !== 'pending') continue;
        const emp = (await c.query('SELECT 1 FROM users WHERE id=$1 AND employee_id=$2', [u.userId, x.employee_id])).rowCount; if (emp) throw new ForbiddenException('You cannot approve your own incentive');
        let adj: number | null = null;
        if (d.decision === 'approved') adj = (await c.query(`INSERT INTO payroll_adjustments(employee_id, period, kind, label, amount, reason, created_by) VALUES ($1,$2,'earning','Sales incentive',$3,$4,$5) RETURNING id`,
          [x.employee_id, d.period, x.amount, `${x.rule} – booking #${x.booking_id} (${x.unit}, ${x.buyer_name})`, u.userId])).rows[0].id;
        await c.query(`UPDATE incentive_entries SET status=$2, period=$3, adjustment_id=$4, decided_by=$5, decided_at=now(), note=$6 WHERE id=$1`, [id, d.decision, d.decision === 'approved' ? d.period : null, adj, u.userId, d.note ?? null]);
        await this.audit.log(u, 'incentive.' + d.decision, 'incentive_entries', id, null, { amount: x.amount, period: d.period }, c); n++;
      }
    });
    return { ok: true, done: n };
  }
  @Get('me/incentives') async myIncentives(@User() u: AuthUser) {
    if (!u.employeeId) return [];
    return this.db.q(`SELECT x.id, x.amount::float, x.status, x.period, x.earned_on, r.name rule, un.label unit FROM incentive_entries x JOIN incentive_rules r ON r.id=x.rule_id JOIN crm_bookings b ON b.id=x.booking_id JOIN crm_units un ON un.id=b.unit_id WHERE x.employee_id=$1 ORDER BY x.earned_on DESC LIMIT 100`, [u.employeeId]);
  }

  // ------------------------------------------------------------------ #18 bonus batches (festival bonus etc.)
  @Get('bonus-batches') async batches(@User() u: AuthUser) {
    if (!can(u, 'payroll.run') && !can(u, 'payroll.approve')) throw new ForbiddenException();
    return this.db.q(`SELECT b.*, b.value::float, cu.email created_by_email, du.email decided_by_email, (SELECT count(*)::int FROM bonus_lines l WHERE l.batch_id=b.id) people, (SELECT COALESCE(sum(amount),0)::float FROM bonus_lines l WHERE l.batch_id=b.id) total
      FROM bonus_batches b LEFT JOIN users cu ON cu.id=b.created_by LEFT JOIN users du ON du.id=b.decided_by ORDER BY b.id DESC`);
  }
  @Get('bonus-batches/:id') async batch(@Param('id') id: string, @User() u: AuthUser) {
    if (!can(u, 'payroll.run') && !can(u, 'payroll.approve')) throw new ForbiddenException();
    const b = await this.db.one('SELECT *, value::float FROM bonus_batches WHERE id=$1', [idParam(id)]); if (!b) throw new NotFoundException();
    const lines = await this.db.q(`SELECT l.id, l.employee_id, l.amount::float, e.employee_code, e.first_name || ' ' || COALESCE(e.last_name,'') name, d.name department FROM bonus_lines l JOIN employees e ON e.id=l.employee_id LEFT JOIN departments d ON d.id=e.department_id WHERE l.batch_id=$1 ORDER BY e.employee_code`, [b.id]);
    return { ...b, lines };
  }
  @Perm('payroll.run') @Post('bonus-batches') async newBatch(@Body() b: any, @User() u: AuthUser) {
    const d = pick(b, { title: { type: 'string', required: true, maxLen: 120 }, period: { type: 'string', required: true }, basis: { type: 'string', required: true, enum: ['fixed', 'percent'] }, value: { type: 'money', required: true, min: 0.01 },
      department_id: 'int', employee_ids: 'int[]', note: { type: 'text', maxLen: 500 } });
    if (!MONTH.test(d.period)) throw new BadRequestException('period must be YYYY-MM');
    if (d.basis === 'percent' && d.value > 100) throw new BadRequestException('Percent must be 100 or less');
    if (await periodClosed(this.db, d.period)) throw new ConflictException(`Payroll for ${d.period} is already final – choose a later month`);
    return this.db.tx(async c => {
      const bt = (await c.query(`INSERT INTO bonus_batches(title, period, basis, value, note, created_by) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`, [d.title, d.period, d.basis, d.value, d.note ?? null, u.userId])).rows[0];
      const emps = (await c.query(`SELECT id, salary_basis, monthly_salary::float ms, daily_rate::float dr, hourly_rate::float hr FROM employees WHERE status IN ('active','on_notice')
        AND ($1::int IS NULL OR department_id=$1) AND ($2::int[] IS NULL OR id = ANY($2))`, [d.department_id ?? null, d.employee_ids?.length ? d.employee_ids : null])).rows;
      if (!emps.length) throw new BadRequestException('No employees match');
      for (const e of emps) {
        const monthly = e.salary_basis === 'daily' ? (e.dr ?? 0) * 26 : e.salary_basis === 'hourly' ? (e.hr ?? 0) * 208 : e.ms;
        const amt = r2(d.basis === 'fixed' ? d.value : monthly * d.value / 100);
        await c.query('INSERT INTO bonus_lines(batch_id, employee_id, amount) VALUES ($1,$2,$3)', [bt.id, e.id, amt]);
      }
      await this.audit.log(u, 'create', 'bonus_batches', bt.id, null, { ...bt, people: emps.length }, c); return bt;
    });
  }
  @Perm('payroll.run') @Put('bonus-lines/:id') async editLine(@Param('id') id: string, @Body() b: any, @User() u: AuthUser) {
    const d = pick(b, { amount: { type: 'money', required: true, min: 0 } });
    const l = await this.db.one(`SELECT l.*, b.status FROM bonus_lines l JOIN bonus_batches b ON b.id=l.batch_id WHERE l.id=$1`, [idParam(id)]); if (!l) throw new NotFoundException();
    if (l.status !== 'draft' && l.status !== 'rejected') throw new ConflictException('Only a draft can be changed');
    const r = await this.db.one('UPDATE bonus_lines SET amount=$2 WHERE id=$1 RETURNING *', [l.id, d.amount]); await this.audit.log(u, 'update', 'bonus_lines', l.id, { amount: l.amount }, { amount: d.amount }); return r;
  }
  @Perm('payroll.run') @Post('bonus-batches/:id/submit') async submit(@Param('id') id: string, @User() u: AuthUser) {
    const r = await this.db.one(`UPDATE bonus_batches SET status='submitted' WHERE id=$1 AND status IN ('draft','rejected') RETURNING *`, [idParam(id)]); if (!r) throw new ConflictException('Only a draft can be sent');
    const ap = (await this.db.q(`SELECT DISTINCT u.id FROM users u JOIN roles r ON r.id=u.role_id WHERE u.is_active AND u.id<>$1 AND ('*'=ANY(r.permissions) OR 'payroll.approve'=ANY(r.permissions))`, [u.userId])).map((x: any) => x.id);
    await this.notify.send(ap, '🎁 Bonus waiting for approval', `${r.title} (${r.period})`, 'payroll').catch(() => {}); return r;
  }
  @Post('bonus-batches/:id/decide') async decideBatch(@Param('id') id: string, @Body() b: any, @User() u: AuthUser) {
    if (!can(u, 'payroll.approve')) throw new ForbiddenException();
    const d = pick(b, { decision: { type: 'string', required: true, enum: ['approved', 'rejected'] }, note: { type: 'text', maxLen: 500 } });
    return this.db.tx(async c => {
      const bt = (await c.query('SELECT * FROM bonus_batches WHERE id=$1 FOR UPDATE', [idParam(id)])).rows[0]; if (!bt) throw new NotFoundException();
      if (bt.status !== 'submitted') throw new ConflictException('Not waiting for approval');
      if (bt.created_by === u.userId) throw new ForbiddenException('The person who made the bonus list cannot approve it');
      if (d.decision === 'approved') {
        if (await periodClosed(c, bt.period)) throw new ConflictException(`Payroll for ${bt.period} is already final`);
        for (const l of (await c.query('SELECT * FROM bonus_lines WHERE batch_id=$1 AND amount > 0', [bt.id])).rows) {
          const adj = (await c.query(`INSERT INTO payroll_adjustments(employee_id, period, kind, label, amount, reason, created_by) VALUES ($1,$2,'earning',$3,$4,$5,$6) RETURNING id`, [l.employee_id, bt.period, bt.title.slice(0, 60), l.amount, `Bonus batch #${bt.id}`, u.userId])).rows[0].id;
          await c.query('UPDATE bonus_lines SET adjustment_id=$2 WHERE id=$1', [l.id, adj]);
        }
      } else if (!d.note?.trim()) throw new BadRequestException('Write why it is rejected');
      const r = (await c.query(`UPDATE bonus_batches SET status=$2, decided_by=$3, decided_at=now(), note=COALESCE($4, note) WHERE id=$1 RETURNING *`, [bt.id, d.decision, u.userId, d.note ?? null])).rows[0];
      await this.audit.log(u, 'bonus.' + d.decision, 'bonus_batches', bt.id, null, r, c); return r;
    });
  }

  // ------------------------------------------------------------------ #20 full & final statement
  @Perm('hr.lifecycle') @Get('exits/:id/fnf') async fnf(@Param('id') id: string) { return this.fnfData(idParam(id)); }
  private async fnfData(id: number) {
    const x = await this.db.one(`SELECT x.*, e.employee_code, e.first_name || ' ' || COALESCE(e.last_name,'') name, e.joining_date, e.monthly_salary::float monthly_salary, e.salary_basis, e.daily_rate::float daily_rate, e.salary_policy_key,
        d.name department, g.name designation FROM exit_requests x JOIN employees e ON e.id=x.employee_id LEFT JOIN departments d ON d.id=e.department_id LEFT JOIN designations g ON g.id=e.designation_id WHERE x.id=$1`, [id]);
    if (!x) throw new NotFoundException();
    if (x.settlement?.fnf_lines) return { exit: x, final: true, lines: x.settlement.fnf_lines, net: x.settlement.fnf_net, gratuity: x.settlement.gratuity ?? null };
    const lwd = String(x.last_working_day instanceof Date ? x.last_working_day.toISOString() : x.last_working_day).slice(0, 10); const join = String(x.joining_date instanceof Date ? x.joining_date.toISOString() : x.joining_date).slice(0, 10);
    const monthly = x.salary_basis === 'daily' ? (x.daily_rate ?? 0) * 26 : x.monthly_salary;
    // salary days not yet paid: from the day after the last finished payroll to the last working day (estimate; the final payroll run is the real figure)
    const lastRun = await this.db.one(`SELECT max(period_end) d FROM payroll_runs r JOIN payroll_items i ON i.payroll_run_id=r.id WHERE i.employee_id=$1 AND r.status IN ('approved','locked')`, [x.employee_id]);
    const from = lastRun?.d ? new Date(new Date(lastRun.d).getTime() + 86400000).toISOString().slice(0, 10) : `${lwd.slice(0, 7)}-01`;
    const days = Math.max(0, Math.round((new Date(lwd).getTime() - new Date(from).getTime()) / 86400000) + 1);
    const dim = new Date(Number(lwd.slice(0, 4)), Number(lwd.slice(5, 7)), 0).getDate();
    const salary = r2(monthly / dim * days);
    // gratuity estimate (Payment of Gratuity Act): 15/26 × last basic × years, 5 years of service needed, ceiling Rs 20 lakh
    const pol = await this.db.one(`SELECT rules FROM policies WHERE kind='salary' AND policy_key=$1 AND status='active' ORDER BY effective_from DESC LIMIT 1`, [x.salary_policy_key ?? 'default']);
    const basicPct = Number(pol?.rules?.basic_percent_of_gross) || 50; const basic = monthly * basicPct / 100;
    const yrs = (new Date(lwd).getTime() - new Date(join).getTime()) / (365.25 * 86400000); const rounded = Math.floor(yrs) + ((yrs % 1) >= 0.5 ? 1 : 0);
    const gratuity = { years: r2(yrs), counted_years: rounded, basic: r2(basic), basic_percent: basicPct, eligible: yrs >= 5, amount: yrs >= 5 ? Math.min(2000000, Math.round(15 / 26 * basic * rounded)) : 0 };
    const reimb = await this.db.one(`SELECT COALESCE(sum(approved_amount - paid_amount),0)::float v FROM expense_claims WHERE employee_id=$1 AND status NOT IN ('draft','rejected')`, [x.employee_id]);
    const adv = await this.db.one(`SELECT COALESCE(sum(principal - recovered),0)::float v FROM salary_advances WHERE employee_id=$1 AND status='active'`, [x.employee_id]);
    const enc = x.settlement?.leave_encashment?.amount ?? null;
    const lines = [
      { kind: 'earning', label: `Salary ${from} to ${lwd} (${days} days, estimate)`, amount: salary },
      ...(enc != null ? [{ kind: 'earning', label: 'Leave encashment', amount: Number(enc) }] : [{ kind: 'earning', label: 'Leave encashment (worked out when settled)', amount: 0 }]),
      { kind: 'earning', label: 'Reimbursement payable', amount: r2(reimb.v) },
      { kind: 'earning', label: gratuity.eligible ? `Gratuity (${rounded} years, estimate)` : 'Gratuity (less than 5 years – not due)', amount: gratuity.amount },
      { kind: 'deduction', label: 'Advance / loan outstanding', amount: r2(adv.v) },
    ];
    return { exit: x, final: false, lines, net: r2(lines.reduce((a, l) => a + (l.kind === 'earning' ? 1 : -1) * l.amount, 0)), gratuity };
  }
  @Perm('hr.lifecycle') @Get('exits/:id/fnf.pdf') async fnfPdf(@Param('id') id: string, @Res({ passthrough: true }) res: any) {
    const f = await this.fnfData(idParam(id)); const lang = docLang(res.req);
    const brand = await this.db.one('SELECT company_name FROM branding WHERE id=1').catch(() => null);
    const doc = new PDFDocument({ size: 'A4', margin: 50 }); const fonts = pdfFonts(doc, lang); const chunks: Buffer[] = []; doc.on('data', (c: Buffer) => chunks.push(c));
    const done = new Promise<Buffer>(r => doc.on('end', () => r(Buffer.concat(chunks))));
    doc.font(fonts.B).fontSize(16).text(brand?.company_name ?? 'Shree Deshik Infra', { align: 'center' }).moveDown(0.3);
    doc.fontSize(13).text('Full & Final Settlement Statement', { align: 'center' }).moveDown(0.2);
    doc.font(fonts.R).fontSize(9).fillColor('#666').text(f.final ? 'Final – as settled' : 'DRAFT – estimate, to be checked by HR / Accounts', { align: 'center' }).fillColor('#000').moveDown(1);
    const e = f.exit; const kv = (k: string, v: string) => { doc.font(fonts.B).fontSize(10).text(`${k}: `, { continued: true }).font(fonts.R).text(v); };
    kv('Employee', `${String(e.name).trim()} (${e.employee_code})`); kv('Department / designation', `${e.department ?? '—'} / ${e.designation ?? '—'}`);
    kv('Joining date', String(e.joining_date).slice(0, 10)); kv('Last working day', String(e.last_working_day instanceof Date ? e.last_working_day.toISOString() : e.last_working_day).slice(0, 10)); kv('Exit type', String(e.exit_type).replace(/_/g, ' '));
    doc.moveDown(0.8);
    const row = (a: string, b: string, bold = false) => { const y = doc.y; doc.font(bold ? fonts.B : fonts.R).fontSize(10).text(a, 50, y, { width: 360 }); doc.text(b, 410, y, { width: 135, align: 'right' }); doc.moveDown(0.3); };
    row('Earnings', 'Amount', true); for (const l of f.lines.filter((l: any) => l.kind === 'earning')) row(l.label, inr(l.amount));
    doc.moveDown(0.4); row('Deductions', 'Amount', true); for (const l of f.lines.filter((l: any) => l.kind === 'deduction')) row(l.label, inr(l.amount));
    doc.moveDown(0.4); row(f.net >= 0 ? 'Net payable to employee' : 'Net recoverable from employee', inr(Math.abs(f.net)), true);
    if (f.gratuity) { doc.moveDown(0.6).font(fonts.R).fontSize(8.5).fillColor('#555').text(`Gratuity: ${f.gratuity.years} years of service; basic ${inr(f.gratuity.basic)} (${f.gratuity.basic_percent}% of salary). Formula 15/26 × basic × years, ceiling Rs 20,00,000. Check with the CA before payment.`); }
    doc.moveDown(2).fillColor('#000').fontSize(10).text('HR: ____________________        Accounts: ____________________        Employee: ____________________');
    doc.end(); const buf = await done;
    res.setHeader('Content-Type', 'application/pdf'); res.setHeader('Content-Disposition', `attachment; filename="FnF-${e.employee_code}.pdf"`); return new StreamableFile(buf);
  }
  /** Save the final F&F figures (HR may add / change lines, e.g. notice pay, bonus); the settle step keeps using the existing flow. */
  @Perm('hr.lifecycle') @Put('exits/:id/fnf') async saveFnf(@Param('id') id: string, @Body() b: any, @User() u: AuthUser) {
    const d = pick(b, { lines: { type: 'json', required: true } });
    const raw = typeof d.lines === 'string' ? JSON.parse(d.lines) : d.lines;
    if (!Array.isArray(raw) || !raw.length || raw.length > 30) throw new BadRequestException('Give 1 to 30 lines');
    const lines = raw.map((l: any) => { const amount = Number(l?.amount); const kind = l?.kind === 'deduction' ? 'deduction' : 'earning'; const label = String(l?.label ?? '').trim().slice(0, 120);
      if (!label || !Number.isFinite(amount) || amount < 0) throw new BadRequestException('Each line needs a label and an amount of 0 or more'); return { kind, label, amount: r2(amount) }; });
    const x = await this.db.one('SELECT * FROM exit_requests WHERE id=$1', [idParam(id)]); if (!x) throw new NotFoundException();
    if (x.status === 'settled' && x.settlement?.fnf_lines) throw new ConflictException('Already settled – figures are final');
    const draft = await this.fnfData(x.id); const net = r2(lines.reduce((a: number, l: any) => a + (l.kind === 'earning' ? 1 : -1) * l.amount, 0));
    await this.db.q(`UPDATE exit_requests SET settlement = COALESCE(settlement,'{}'::jsonb) || $2::jsonb WHERE id=$1`, [x.id, JSON.stringify({ fnf_lines: lines, fnf_net: net, gratuity: draft.gratuity, fnf_saved_by: u.userId, fnf_saved_at: new Date().toISOString() })]);
    await this.audit.log(u, 'fnf.save', 'exit_requests', x.id, null, { lines, net }); return { ok: true, net };
  }

  // ------------------------------------------------------------------ #22 PF / ESI / PT / TDS
  @Get('payroll/runs/:id/statutory') async statutory(@Param('id') id: string, @Query() q: any, @User() u: AuthUser, @Res({ passthrough: true }) res: any) {
    if (!can(u, 'payroll.run') && !can(u, 'payroll.lock') && !can(u, 'payroll.approve')) throw new ForbiddenException();
    const kind = ['pf', 'esi', 'pt', 'tds'].includes(q.kind) ? q.kind : 'pf';
    const run = await this.db.one('SELECT * FROM payroll_runs WHERE id=$1', [idParam(id)]); if (!run) throw new NotFoundException();
    const items = await this.db.q(`SELECT i.breakdown, i.gross::float gross, e.employee_code, e.first_name || ' ' || COALESCE(e.last_name,'') name, e.uan, e.esic_ip FROM payroll_items i JOIN employees e ON e.id=i.employee_id WHERE i.payroll_run_id=$1 ORDER BY e.employee_code`, [run.id]);
    const ded = (it: any, code: string) => (it.breakdown?.deductions ?? []).filter((d: any) => d.code === code || (code === 'TDS' && /\bTDS\b/i.test(`${d.code} ${d.label}`)));
    const sum = (a: any[]) => r2(a.reduce((s, d) => s + Number(d.amount || 0), 0));
    const ncp = (it: any) => { const d = it.breakdown?.days ?? {}; return Math.round(Number(d.absent || 0) + Number(d.unpaid_leave || 0) + Number(d.half_day || 0) * 0.5); };
    let rows: any[] = []; let cols: [string, string][] = [];
    if (kind === 'pf') {
      cols = [['uan', 'UAN'], ['name', 'Name'], ['gross', 'Gross wages'], ['epf_wages', 'EPF wages'], ['eps_wages', 'EPS wages'], ['edli_wages', 'EDLI wages'], ['ee_share', 'EE share (12%)'], ['eps', 'EPS (8.33%)'], ['er_diff', 'ER diff (3.67%)'], ['ncp', 'NCP days']];
      for (const it of items) { const pf = ded(it, 'PF'); if (!pf.length) continue; const ee = sum(pf);
        const m = /PF wage ₹([\d.]+)/.exec(pf[0].reason ?? ''); const wage = m ? Math.round(Number(m[1])) : Math.round(ee / 0.12); const eps = Math.min(wage, 15000);
        const epsAmt = Math.round(eps * 0.0833); rows.push({ uan: it.uan ?? '', code: it.employee_code, name: String(it.name).trim(), gross: Math.round(it.gross), epf_wages: wage, eps_wages: eps, edli_wages: eps, ee_share: Math.round(ee), eps: epsAmt, er_diff: Math.round(wage * 0.12) - epsAmt, ncp: ncp(it) }); }
    } else if (kind === 'esi') {
      cols = [['esic_ip', 'IP number'], ['name', 'Name'], ['days', 'Days paid'], ['gross', 'Wages'], ['ee', 'Employee (0.75%)'], ['er', 'Employer (3.25%)']];
      for (const it of items) { const e = ded(it, 'ESI'); if (!e.length) continue; rows.push({ esic_ip: it.esic_ip ?? '', code: it.employee_code, name: String(it.name).trim(), days: Number(it.breakdown?.days?.payable ?? 0), gross: Math.round(it.gross), ee: sum(e), er: Math.ceil(it.gross * 0.0325) }); }
    } else if (kind === 'pt') {
      cols = [['code', 'Code'], ['name', 'Name'], ['gross', 'Gross'], ['pt', 'Professional tax']];
      for (const it of items) { const p = ded(it, 'PT'); if (p.length) rows.push({ code: it.employee_code, name: String(it.name).trim(), gross: Math.round(it.gross), pt: sum(p) }); }
    } else {
      cols = [['code', 'Code'], ['name', 'Name'], ['gross', 'Gross'], ['tds', 'TDS deducted']];
      const adj = await this.db.q(`SELECT a.employee_id, e.employee_code, sum(a.amount)::float amt FROM payroll_adjustments a JOIN employees e ON e.id=a.employee_id WHERE a.period=$1 AND a.kind='deduction' AND a.label ~* '\\mTDS\\M' GROUP BY 1, 2`, [run.period]);
      for (const it of items) { const t = sum(ded(it, 'TDS')); if (t > 0) rows.push({ code: it.employee_code, name: String(it.name).trim(), gross: Math.round(it.gross), tds: t }); }
      for (const a of adj) if (!rows.some(r => r.code === a.employee_code)) { const it = items.find((i: any) => i.employee_code === a.employee_code); rows.push({ code: a.employee_code, name: String(it?.name ?? '').trim(), gross: Math.round(it?.gross ?? 0), tds: a.amt }); }
    }
    const missing = kind === 'pf' ? rows.filter(r => !r.uan).length : kind === 'esi' ? rows.filter(r => !r.esic_ip).length : 0;
    const note = 'Prepared from the payroll run. Check with your CA before filing / uploading.' + (missing ? ` ${missing} employee(s) have no ${kind === 'pf' ? 'UAN' : 'ESIC IP number'} – fill it in the employee profile.` : '');
    if (q.format === 'ecr' && kind === 'pf') {
      const txt = rows.map(r => [r.uan, r.name, r.gross, r.epf_wages, r.eps_wages, r.edli_wages, r.ee_share, r.eps, r.er_diff, r.ncp, 0].join('#~#')).join('\n');
      res.setHeader('Content-Type', 'text/plain; charset=utf-8'); res.setHeader('Content-Disposition', `attachment; filename="ECR-${run.period}.txt"`); return new StreamableFile(Buffer.from(txt));
    }
    if (q.format === 'xlsx') {
      const wb = new ExcelJS.Workbook(); const ws = wb.addWorksheet(kind.toUpperCase());
      ws.addRow([`${kind.toUpperCase()} report – ${run.period} (${run.status})`]).font = { bold: true }; ws.addRow([note]); ws.addRow([]);
      ws.addRow(cols.map(c => c[1])).font = { bold: true }; for (const r of rows) ws.addRow(cols.map(c => r[c[0]]));
      const tot = cols.map(([k], i) => i === 0 ? 'Total' : (typeof rows[0]?.[k] === 'number' && !['days', 'ncp'].includes(k) ? r2(rows.reduce((s, r) => s + r[k], 0)) : ''));
      ws.addRow(tot).font = { bold: true }; cols.forEach((_, i) => { ws.getColumn(i + 1).width = i === 1 ? 26 : 14; });
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'); res.setHeader('Content-Disposition', `attachment; filename="${kind.toUpperCase()}-${run.period}.xlsx"`);
      return new StreamableFile(Buffer.from(await wb.xlsx.writeBuffer()));
    }
    return { run: { id: run.id, period: run.period, status: run.status }, kind, cols, rows, missing, note };
  }
}
