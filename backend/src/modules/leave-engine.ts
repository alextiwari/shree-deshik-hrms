import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { Db, Q } from '../core/db';
import { Notify } from '../core/notify';
import { Audit } from '../core/audit';
import { AuthUser } from '../core/auth';
import { weekdayOf } from '@sdi/payroll-engine';
import { Calc, istDate } from './calc';

/**
 * Leave engine — Shree Deshik Infra Employee Leave Management Policy + Gujarat Shops & Establishments Act 2019, Sec. 18.
 *
 * Every balance movement is one row in leave_ledger. leave_balances is only a cache rebuilt from the ledger
 * (recalc), so a balance can always be explained line by line. Unique indexes on the ledger make every yearly
 * job and every approval idempotent: running them twice can never credit or deduct twice.
 */
export interface LeaveSettings {
  el_eligibility_days: number; el_days_per_credit: number; el_max_accumulation: number; el_rounding: 'floor' | 'round' | 'half';
  el_half_day_counts: number; el_count_paid_holidays: boolean; el_refusal_notice_days: number;
  comp_off_expiry_days: number; comp_off_claim_within_days: number; comp_off_half_day_minutes: number; comp_off_full_day_minutes: number;
  festival_work_double_wages: boolean; festival_holidays_per_year: number;
  wfh_requires_approval: boolean; wfh_daily_report_required: boolean; unauthorized_absence_tracking: boolean; auto_year_end: boolean;
  encashment_day_divisor: number; prorate_new_joiner_cl_sl: boolean; hr_can_override_notice: boolean;
}
export const DEFAULT_SETTINGS: LeaveSettings = {
  el_eligibility_days: 240, el_days_per_credit: 20, el_max_accumulation: 63, el_rounding: 'floor', el_half_day_counts: 0.5, el_count_paid_holidays: false,
  el_refusal_notice_days: 15, comp_off_expiry_days: 90, comp_off_claim_within_days: 30, comp_off_half_day_minutes: 240, comp_off_full_day_minutes: 420,
  festival_work_double_wages: true, festival_holidays_per_year: 8, wfh_requires_approval: true, wfh_daily_report_required: true,
  unauthorized_absence_tracking: true, auto_year_end: true, encashment_day_divisor: 26, prorate_new_joiner_cl_sl: true, hr_can_override_notice: true,
};
export const SETTINGS_SCHEMA: Record<keyof LeaveSettings, { type: 'int' | 'number' | 'bool' | 'enum'; min?: number; max?: number; values?: string[]; label: string }> = {
  el_eligibility_days: { type: 'int', min: 1, max: 366, label: 'EL eligibility: days worked in calendar year' },
  el_days_per_credit: { type: 'int', min: 1, max: 100, label: 'EL: days worked per 1 day of EL' },
  el_max_accumulation: { type: 'number', min: 0, max: 400, label: 'EL maximum accumulation (days)' },
  el_rounding: { type: 'enum', values: ['floor', 'round', 'half'], label: 'EL rounding (floor = whole days earned)' },
  el_half_day_counts: { type: 'number', min: 0, max: 1, label: 'A worked half day counts as (days worked)' },
  el_count_paid_holidays: { type: 'bool', label: 'Count paid holidays as days worked for EL eligibility' },
  el_refusal_notice_days: { type: 'int', min: 0, max: 90, label: 'EL refused after this much notice is flagged (Sec 18(6))' },
  comp_off_expiry_days: { type: 'int', min: 1, max: 730, label: 'Compensatory off expires after (days)' },
  comp_off_claim_within_days: { type: 'int', min: 1, max: 365, label: 'Claim compensatory off within (days of working)' },
  comp_off_half_day_minutes: { type: 'int', min: 30, max: 1440, label: 'Minimum minutes worked for ½ day comp-off' },
  comp_off_full_day_minutes: { type: 'int', min: 30, max: 1440, label: 'Minimum minutes worked for 1 day comp-off' },
  festival_work_double_wages: { type: 'bool', label: 'Work on national/festival holiday: pay double wages through payroll' },
  festival_holidays_per_year: { type: 'int', min: 0, max: 30, label: 'Paid festival holidays per year' },
  wfh_requires_approval: { type: 'bool', label: 'WFH punch needs an approved WFH request' },
  wfh_daily_report_required: { type: 'bool', label: 'Daily work report compulsory on WFH days' },
  unauthorized_absence_tracking: { type: 'bool', label: 'Mark absence without information as Unauthorized Absence' },
  auto_year_end: { type: 'bool', label: 'Run year opening automatically in January (CL/SL credit & lapse, EL)' },
  encashment_day_divisor: { type: 'int', min: 1, max: 31, label: 'Leave encashment: monthly salary ÷ (days)' },
  prorate_new_joiner_cl_sl: { type: 'bool', label: 'Pro-rate CL/SL for employees joining mid-year' },
  hr_can_override_notice: { type: 'bool', label: 'HR may skip advance-notice rule when entering leave' },
};

export type LeaveKind = 'full_day' | 'half_day' | 'hourly' | 'emergency' | 'late_arrival' | 'early_departure' | 'short_break' | 'wfh';
export const PERMISSION_KINDS = ['hourly', 'late_arrival', 'early_departure', 'short_break'];
export interface ApplyInput {
  employee_id: number; request_kind: LeaveKind; leave_type_id?: number | null; from_date: string; to_date?: string | null;
  from_time?: string | null; to_time?: string | null; hours?: number | null; half_day_session?: 'first_half' | 'second_half' | null;
  reason: string; attachment_file_id?: string | null; is_emergency?: boolean;
}
type Ledger = { employee_id: number; leave_type_id: number; year: number; entry_type: string; days: number; ref_type?: string | null; ref_id?: number | null; note?: string | null; created_by?: number | null };

const r2 = (n: number) => Math.round(n * 100) / 100;
const addDays = (d: string, n: number) => { const x = new Date(d + 'T00:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
const daysBetween = (a: string, b: string) => Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 86400000);
export function dateRange(from: string, to: string) { const out: string[] = []; for (let d = from; d <= to; d = addDays(d, 1)) out.push(d); return out; }

@Injectable()
export class LeaveEngine implements OnModuleInit, OnModuleDestroy {
  private log = new Logger('Leave');
  private timer?: NodeJS.Timeout;
  constructor(private db: Db, private calc: Calc, private notify: Notify, private audit: Audit) {}

  onModuleInit() { if (process.env.NODE_ENV !== 'test') { this.timer = setInterval(() => this.tick().catch(e => this.log.warn(`tick: ${e.message}`)), 10 * 60_000); setTimeout(() => this.tick().catch(() => {}), 60_000); } }
  onModuleDestroy() { if (this.timer) clearInterval(this.timer); }

  // ------------------------------------------------------------------ settings
  async settings(c: Q = this.db.pool): Promise<LeaveSettings> {
    const v = (await c.query(`SELECT value FROM system_settings WHERE key='leave_policy'`)).rows[0]?.value ?? {};
    return { ...DEFAULT_SETTINGS, ...v };
  }
  validateSettings(body: any): Partial<LeaveSettings> {
    if (!body || typeof body !== 'object') throw new BadRequestException('Settings must be an object');
    const out: any = {}; const errs: string[] = [];
    for (const [k, spec] of Object.entries(SETTINGS_SCHEMA)) {
      if (!(k in body)) continue; const v = body[k];
      if (spec.type === 'bool') { if (typeof v !== 'boolean') errs.push(`${k} must be true/false`); else out[k] = v; continue; }
      if (spec.type === 'enum') { if (!spec.values!.includes(v)) errs.push(`${k} must be one of ${spec.values!.join(', ')}`); else out[k] = v; continue; }
      const n = Number(v); if (!Number.isFinite(n) || (spec.type === 'int' && !Number.isInteger(n))) { errs.push(`${k} must be a ${spec.type === 'int' ? 'whole ' : ''}number`); continue; }
      if (spec.min != null && n < spec.min) errs.push(`${k} must be ≥ ${spec.min}`); else if (spec.max != null && n > spec.max) errs.push(`${k} must be ≤ ${spec.max}`); else out[k] = n;
    }
    if (out.comp_off_half_day_minutes != null && out.comp_off_full_day_minutes != null && out.comp_off_half_day_minutes > out.comp_off_full_day_minutes) errs.push('½-day comp-off minutes cannot exceed full-day minutes');
    if (errs.length) throw new BadRequestException({ message: 'Validation failed', errors: errs });
    return out;
  }

  // ------------------------------------------------------------------ ledger & balances
  /** Adds one ledger row and refreshes the balance cache. Returns false when the same entry already exists (idempotent). */
  async post(c: Q, e: Ledger): Promise<boolean> {
    if (!Number.isFinite(e.days)) throw new Error('Invalid ledger days');
    const r = await c.query(`INSERT INTO leave_ledger(employee_id, leave_type_id, year, entry_type, days, ref_type, ref_id, note, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT DO NOTHING RETURNING id`,
      [e.employee_id, e.leave_type_id, e.year, e.entry_type, r2(e.days), e.ref_type ?? null, e.ref_id ?? null, e.note ?? null, e.created_by ?? null]);
    if (!r.rowCount) return false;
    await this.recalc(c, e.employee_id, e.leave_type_id, e.year);
    return true;
  }
  async recalc(c: Q, eid: number, typeId: number, year: number) {
    await c.query(`INSERT INTO leave_balances(employee_id, leave_type_id, year, allocated, used, carried_forward, carried_out, lapsed, encashed, updated_at)
      SELECT $1, $2, $3,
        COALESCE(sum(days) FILTER (WHERE entry_type IN ('opening','annual_credit','joining_credit','el_accrual','carry_forward','grant','comp_off_credit','adjustment')),0),
        COALESCE(-sum(days) FILTER (WHERE entry_type IN ('debit','reversal')),0),
        COALESCE(sum(days) FILTER (WHERE entry_type='carry_forward'),0),
        COALESCE(-sum(days) FILTER (WHERE entry_type='carried_out'),0),
        COALESCE(-sum(days) FILTER (WHERE entry_type IN ('lapse','cap_excess','comp_off_expiry')),0),
        COALESCE(-sum(days) FILTER (WHERE entry_type IN ('encashment','encashment_due')),0), now()
      FROM leave_ledger WHERE employee_id=$1 AND leave_type_id=$2 AND year=$3
      ON CONFLICT (employee_id, leave_type_id, year) DO UPDATE SET allocated=EXCLUDED.allocated, used=EXCLUDED.used, carried_forward=EXCLUDED.carried_forward,
        carried_out=EXCLUDED.carried_out, lapsed=EXCLUDED.lapsed, encashed=EXCLUDED.encashed, updated_at=now()`, [eid, typeId, year]);
  }
  /** Ledger balance (credits − everything taken out) for one employee / type / year. */
  async available(c: Q, eid: number, typeId: number, year: number): Promise<number> {
    return Number((await c.query(`SELECT COALESCE(sum(days),0) s FROM leave_ledger WHERE employee_id=$1 AND leave_type_id=$2 AND year=$3`, [eid, typeId, year])).rows[0].s);
  }
  async pendingDays(c: Q, eid: number, typeId: number, year: number, excludeId = 0): Promise<number> {
    return Number((await c.query(`SELECT COALESCE(sum(COALESCE((year_split->>($3::int)::text)::numeric, CASE WHEN extract(year from from_date)=$3 THEN days ELSE 0 END)),0) s
      FROM leave_requests WHERE employee_id=$1 AND leave_type_id=$2 AND status='pending' AND id<>$4`, [eid, typeId, year, excludeId])).rows[0].s);
  }
  /** Unexpired compensatory-off lots on a date (FIFO by expiry). */
  async compOffLots(c: Q, eid: number, onDate: string) {
    return (await c.query(`SELECT id, work_date, expires_on, days, days_used, days_expired, (days - days_used - days_expired) remaining FROM comp_off_earnings
      WHERE employee_id=$1 AND status='approved' AND expires_on >= $2 AND days - days_used - days_expired > 0 ORDER BY expires_on, id`, [eid, onDate])).rows;
  }
  async compOffBalance(c: Q, eid: number, onDate = istDate()) {
    const lots = await this.compOffLots(c, eid, onDate);
    const pending = Number((await c.query(`SELECT COALESCE(sum(l.days),0) s FROM leave_requests l JOIN leave_types t ON t.id=l.leave_type_id WHERE l.employee_id=$1 AND t.credit_mode='comp_off' AND l.status='pending'`, [eid])).rows[0].s);
    const total = r2(lots.reduce((a, l) => a + Number(l.remaining), 0));
    return { available: total, pending, usable: r2(total - pending), lots };
  }

  /** Balances of every active leave type for a year (CO from lots). */
  async balances(c: Q, eid: number, year: number) {
    const emp = (await c.query('SELECT staff_category, gender FROM employees WHERE id=$1', [eid])).rows[0];
    const types = (await c.query(`SELECT * FROM leave_types WHERE is_active ORDER BY sort_order, id`)).rows.filter(t => this.applicable(t, emp));
    const out = [];
    for (const t of types) {
      const b = (await c.query('SELECT * FROM leave_balances WHERE employee_id=$1 AND leave_type_id=$2 AND year=$3', [eid, t.id, year])).rows[0];
      const pending = await this.pendingDays(c, eid, t.id, year);
      let available = t.deducts_balance ? await this.available(c, eid, t.id, year) : null;
      let extra: any = {};
      if (t.credit_mode === 'comp_off') { const co = await this.compOffBalance(c, eid); available = co.available; extra = { lots: co.lots, next_expiry: co.lots[0]?.expires_on ?? null }; }
      const used = Number(b?.used ?? 0);
      const availed = t.deducts_balance ? used : Number((await c.query(`SELECT COALESCE(sum(COALESCE((year_split->>($3::int)::text)::numeric, days)),0) s FROM leave_requests WHERE employee_id=$1 AND leave_type_id=$2 AND status='approved' AND (extract(year from from_date)=$3 OR extract(year from to_date)=$3)`, [eid, t.id, year])).rows[0].s);
      out.push({ leave_type_id: t.id, code: t.code, name: t.name, color: t.color, is_paid: t.is_paid, deducts_balance: t.deducts_balance, credit_mode: t.credit_mode,
        allow_half_day: t.allow_half_day, allow_hourly: t.allow_hourly, min_notice_days: t.min_notice_days, allow_emergency: t.allow_emergency, requires_attachment: t.requires_attachment, attachment_after_days: t.attachment_after_days,
        allocated: Number(b?.allocated ?? 0), carried_forward: Number(b?.carried_forward ?? 0), used: availed, lapsed: Number(b?.lapsed ?? 0), encashed: Number(b?.encashed ?? 0),
        pending, available: available == null ? null : r2(available), usable: available == null ? null : r2(available - pending), max_accumulation: t.max_accumulation, ...extra });
    }
    return out;
  }
  applicable(t: any, emp: { staff_category?: string; gender?: string | null }) {
    if (t.applicable_categories?.length && !t.applicable_categories.includes(emp.staff_category)) return false;
    if (t.applicable_gender && emp.gender && String(emp.gender).toLowerCase() !== t.applicable_gender) return false;
    return true;
  }

  // ------------------------------------------------------------------ calendar
  /** Holidays (with type) and weekly offs for an employee; leave days exclude both (Sec 18(9)). */
  async calendar(c: Q, eid: number, from: string, to: string) {
    const e = (await c.query('SELECT weekly_off_days, department_id, site_id FROM employees WHERE id=$1', [eid])).rows[0];
    if (!e) throw new NotFoundException('Employee not found');
    const hol = new Map<string, any>((await c.query(`SELECT holiday_date, name, holiday_type, is_paid FROM holidays WHERE holiday_date BETWEEN $1 AND $2 AND (scope='company' OR (scope='department' AND department_id=$3) OR (scope='site' AND site_id=$4) OR (scope='employee' AND employee_id=$5))`,
      [from, to, e.department_id, e.site_id, eid])).rows.map(r => [r.holiday_date, r]));
    const offs: number[] = e.weekly_off_days ?? [0];
    const working = dateRange(from, to).filter(d => !hol.has(d) && !offs.includes(weekdayOf(d)));
    return { holidays: hol, weeklyOff: offs, working, isOff: (d: string) => hol.has(d) || offs.includes(weekdayOf(d)) };
  }
  splitByYear(dates: string[], perDay = 1): Record<string, number> {
    const m: Record<string, number> = {}; for (const d of dates) m[d.slice(0, 4)] = r2((m[d.slice(0, 4)] ?? 0) + perDay); return m;
  }
  async payrollLocked(c: Q, from: string, to: string) {
    return !!(await c.query(`SELECT 1 FROM payroll_runs WHERE status='locked' AND period_start <= $2 AND period_end >= $1`, [from, to])).rowCount;
  }

  // ------------------------------------------------------------------ apply
  /**
   * Validates a request against the policy and creates it (status pending). Used by the employee app and by HR entering leave.
   * Runs inside the caller's transaction with a per-employee lock, so two taps / two devices can't create duplicates.
   */
  async createRequest(c: Q, d: ApplyInput, actor: AuthUser, opts: { byHr?: boolean; dryRun?: boolean } = {}): Promise<{ request: any; type: any; preview?: any }> {
    const s = await this.settings(c);
    await c.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`leave:${d.employee_id}`]);
    const emp = (await c.query(`SELECT id, status, joining_date, exit_date, staff_category, gender, leave_eligible, first_name, employee_code FROM employees WHERE id=$1`, [d.employee_id])).rows[0];
    if (!emp) throw new NotFoundException('Employee not found');
    if (['exited', 'suspended'].includes(emp.status)) throw new BadRequestException(`Leave cannot be applied for an employee who is ${emp.status}`);
    const today = istDate(); const hrOverride = !!opts.byHr && s.hr_can_override_notice;
    d.to_date ??= d.from_date;
    if (d.to_date < d.from_date) throw new BadRequestException('To date cannot be before from date');
    if (d.from_date < emp.joining_date) throw new BadRequestException(`Leave cannot start before the joining date (${emp.joining_date})`);
    if (emp.exit_date && d.to_date > emp.exit_date) throw new BadRequestException(`Leave cannot go beyond the last working day (${emp.exit_date})`);
    if (daysBetween(d.from_date, d.to_date) > 366) throw new BadRequestException('A single request cannot be longer than one year');
    const isPerm = PERMISSION_KINDS.includes(d.request_kind);
    if (isPerm || d.request_kind === 'half_day') d.to_date = d.from_date;
    if (d.request_kind === 'half_day' && !d.half_day_session) throw new BadRequestException('Choose First Half (before lunch) or Second Half (after lunch)');
    if (isPerm) {
      if (!d.hours && d.from_time && d.to_time) { const [a, b] = [d.from_time, d.to_time].map(t => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5))); d.hours = r2((b - a) / 60); }
      if (!d.hours || d.hours <= 0) throw new BadRequestException('Specify hours (e.g. 1, 2, 3 or custom) or a from/to time');
    }
    if (d.request_kind === 'emergency') { d.is_emergency = true; if (d.hours && !d.half_day_session) d.to_date = d.from_date; }

    // ---- leave type
    let type: any = null;
    if (d.leave_type_id) type = (await c.query('SELECT * FROM leave_types WHERE id=$1 AND is_active', [d.leave_type_id])).rows[0];
    else if (isPerm) type = (await c.query(`SELECT * FROM leave_types WHERE code='PERM' AND is_active`)).rows[0];
    else if (d.request_kind === 'emergency') type = (await c.query(`SELECT * FROM leave_types WHERE code='EMG' AND is_active`)).rows[0];
    if (d.request_kind === 'wfh') type = null;
    else if (!type) throw new BadRequestException('Select a leave type');
    if (type) {
      if (!this.applicable(type, emp)) throw new BadRequestException(`${type.name} is not applicable to this employee`);
      if (!emp.leave_eligible && type.is_paid && type.deducts_balance) throw new BadRequestException(`${emp.first_name} is not eligible for paid leave; apply Leave Without Pay`);
      if (d.request_kind === 'half_day' && !type.allow_half_day) throw new BadRequestException(`${type.name} cannot be taken as half day`);
      if ((isPerm || (d.request_kind === 'emergency' && d.hours)) && !type.allow_hourly) throw new BadRequestException(`${type.name} cannot be taken hourly`);
    }

    // ---- notice & back-dating (policy §2, §4, §6, §9)
    const notice = daysBetween(today, d.from_date);
    if (d.request_kind === 'wfh' && s.wfh_requires_approval && notice < 0 && !opts.byHr) throw new BadRequestException('Work From Home needs prior approval – it cannot be applied for a past date');
    if (type && notice < 0 && -notice > type.max_backdated_days && !opts.byHr) throw new BadRequestException(`${type.name} can be applied at most ${type.max_backdated_days} day(s) after the date. Contact HR.`);
    if (type && type.min_notice_days > 0 && notice < type.min_notice_days && !hrOverride) {
      if (!(d.is_emergency && type.allow_emergency))
        throw new BadRequestException(`${type.name} should be requested at least ${type.min_notice_days} day(s) in advance${type.allow_emergency ? '. For an emergency, mark the request as Emergency and inform your reporting manager.' : '. Contact HR for an exception.'}`);
    }

    // ---- days (holidays & weekly offs excluded)
    const cal = await this.calendar(c, d.employee_id, d.from_date, d.to_date);
    let days = 0; let split: Record<string, number> = {};
    if (d.request_kind === 'half_day' || (d.request_kind === 'emergency' && d.half_day_session)) {
      if (cal.isOff(d.from_date)) throw new BadRequestException('That date is a holiday / weekly off');
      days = 0.5; split = { [d.from_date.slice(0, 4)]: 0.5 };
    } else if (d.request_kind === 'full_day' || (d.request_kind === 'emergency' && !d.hours)) {
      days = cal.working.length; split = this.splitByYear(cal.working);
      if (days === 0) throw new BadRequestException('Selected dates fall entirely on holidays / weekly offs');
    } else if (d.request_kind === 'wfh') {
      if (!cal.working.length) throw new BadRequestException('Selected dates fall entirely on holidays / weekly offs');
    }

    // ---- duplicates / overlaps (policy §16)
    if (!isPerm) {
      const rows = (await c.query(`SELECT id, request_no, request_kind, half_day_session, from_date, to_date FROM leave_requests WHERE employee_id=$1 AND status IN ('pending','approved')
        AND request_kind IN ('full_day','half_day','emergency','wfh') AND from_date <= $3 AND to_date >= $2`, [d.employee_id, d.from_date, d.to_date])).rows;
      const clash = rows.find(r => !(r.request_kind === 'half_day' && d.request_kind === 'half_day' && r.half_day_session !== d.half_day_session));
      if (clash) throw new ConflictException(`A leave / WFH request already exists for these dates (${clash.request_no ?? '#' + clash.id}). Cancel it first or choose other dates.`);
    }

    // ---- balance (pending requests are reserved)
    if (type?.deducts_balance && days > 0) {
      if (type.credit_mode === 'comp_off') {
        const lots = await this.compOffLots(c, d.employee_id, d.to_date);
        const pend = Number((await c.query(`SELECT COALESCE(sum(days),0) s FROM leave_requests WHERE employee_id=$1 AND leave_type_id=$2 AND status='pending'`, [d.employee_id, type.id])).rows[0].s);
        const avail = r2(lots.reduce((a, l) => a + Number(l.remaining), 0) - pend);
        if (days > avail) throw new BadRequestException(`Insufficient Compensatory Off: ${Math.max(0, avail)} day(s) usable on ${d.to_date} (expired comp-offs cannot be used), ${days} requested.`);
      } else {
        for (const [y, n] of Object.entries(split)) {
          const avail = r2(await this.available(c, d.employee_id, type.id, Number(y)) - await this.pendingDays(c, d.employee_id, type.id, Number(y)));
          if (n > avail) throw new BadRequestException(`Insufficient ${type.name} balance for ${y}: ${Math.max(0, avail)} day(s) available, ${n} requested. Choose Leave Without Pay or another leave type.`);
        }
      }
    }
    // ---- documents
    const needsDocument = !!type && (type.requires_attachment || (type.attachment_after_days != null && days > Number(type.attachment_after_days)));
    if (needsDocument && !d.attachment_file_id && !opts.dryRun)
      throw new BadRequestException(type.requires_attachment ? `${type.name} requires a supporting document` : `${type.name} of more than ${Number(type.attachment_after_days)} day(s) needs a medical certificate / document`);
    // ---- locked payroll
    if (await this.payrollLocked(c, d.from_date, d.to_date)) throw new ConflictException('Payroll for these dates is already locked. HR must make an authorized adjustment instead.');

    if (opts.dryRun) {
      let balance_after: number | null = null;
      if (type?.deducts_balance && days > 0) {
        if (type.credit_mode === 'comp_off') balance_after = r2((await this.compOffBalance(c, d.employee_id, d.to_date)).usable - days);
        else { const y = Number(d.from_date.slice(0, 4)); balance_after = r2(await this.available(c, d.employee_id, type.id, y) - await this.pendingDays(c, d.employee_id, type.id, y) - (split[String(y)] ?? 0)); }
      }
      const excluded = d.request_kind === 'full_day' || d.request_kind === 'wfh' ? dateRange(d.from_date, d.to_date).filter(x => cal.isOff(x)).map(x => ({ date: x, why: cal.holidays.get(x)?.name ?? 'Weekly off' })) : [];
      return { request: null, type, preview: { days, year_split: split, working_dates: d.request_kind === 'full_day' || d.request_kind === 'wfh' ? cal.working : [d.from_date], excluded, notice_days: notice,
        is_paid: d.request_kind === 'wfh' ? true : !!type?.is_paid, leave_type: type ? { id: type.id, code: type.code, name: type.name } : null, balance_after, is_emergency: !!d.is_emergency, needs_document: needsDocument } };
    }
    const no = (await c.query(`SELECT 'LV-' || $1 || '-' || lpad(nextval('leave_request_no_seq')::text, 6, '0') n`, [today.slice(0, 4)])).rows[0].n;
    const r = (await c.query(`INSERT INTO leave_requests(employee_id, request_no, request_kind, leave_type_id, from_date, to_date, from_time, to_time, hours, half_day_session, days, year_split, reason, attachment_file_id, is_emergency, notice_days, created_by_user)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17) RETURNING *`,
      [d.employee_id, no, d.request_kind, type?.id ?? null, d.from_date, d.to_date, d.from_time ?? null, d.to_time ?? null, d.hours ?? null, d.half_day_session ?? null, days,
        Object.keys(split).length ? JSON.stringify(split) : null, d.reason, d.attachment_file_id ?? null, !!d.is_emergency, notice, opts.byHr ? actor.userId : null])).rows[0];
    return { request: r, type };
  }

  // ------------------------------------------------------------------ approve / reject / cancel
  /** Called once, inside the approval transaction, when the final level approves. Debits the balance exactly once. */
  async onApproved(c: Q, id: number, by: AuthUser | null) {
    const l = (await c.query('SELECT * FROM leave_requests WHERE id=$1 FOR UPDATE', [id])).rows[0];
    if (!l) throw new NotFoundException('Leave request not found');
    if (l.status !== 'pending') throw new ConflictException(`Request is already ${l.status}`);
    if (await this.payrollLocked(c, l.from_date, l.to_date)) throw new ConflictException('Payroll is locked for these dates; approve via an authorized adjustment instead');
    const type = l.leave_type_id ? (await c.query('SELECT * FROM leave_types WHERE id=$1', [l.leave_type_id])).rows[0] : null;
    // Paid / unpaid follows the leave type configured by Admin (approved paid leave is never deducted from salary)
    const isPaid = l.request_kind === 'wfh' ? true : (type?.is_paid ?? false);
    if (type?.deducts_balance && Number(l.days) > 0) {
      if (type.credit_mode === 'comp_off') await this.useCompOff(c, l, type, by);
      else {
        const split: Record<string, number> = l.year_split ?? { [l.from_date.slice(0, 4)]: Number(l.days) };
        for (const [y, n] of Object.entries(split)) {
          const done = (await c.query(`SELECT 1 FROM leave_ledger WHERE ref_type='leave_request' AND ref_id=$1 AND year=$2 AND entry_type='debit'`, [id, Number(y)])).rowCount;
          if (done) continue;
          const avail = await this.available(c, l.employee_id, type.id, Number(y));
          if (Number(n) > avail + 1e-9) throw new ConflictException(`Only ${r2(avail)} day(s) of ${type.name} left for ${y}; reject this request or ask the employee to apply Leave Without Pay`);
          await this.post(c, { employee_id: l.employee_id, leave_type_id: type.id, year: Number(y), entry_type: 'debit', days: -Number(n), ref_type: 'leave_request', ref_id: id, note: l.request_no, created_by: by?.userId ?? null });
        }
      }
    }
    await c.query(`UPDATE leave_requests SET status='approved', is_paid=$2, decided_at=now() WHERE id=$1`, [id, isPaid]);
    // a late-applied leave regularises any unauthorized absence marked for those dates
    await c.query(`UPDATE unauthorized_absences SET status='regularized', leave_request_id=$2, updated_at=now(), hr_note=COALESCE(hr_note,'') || ' Regularised by ' || $5
      WHERE employee_id=$1 AND absence_date BETWEEN $3 AND $4 AND status IN ('open','contacted','explained')`, [l.employee_id, id, l.from_date, l.to_date, l.request_no ?? 'leave']);
  }
  private async useCompOff(c: Q, l: any, type: any, by: AuthUser | null) {
    if ((await c.query(`SELECT 1 FROM comp_off_usage WHERE leave_request_id=$1 AND reversed_at IS NULL`, [l.id])).rowCount) return;
    let need = Number(l.days);
    const lots = (await c.query(`SELECT * FROM comp_off_earnings WHERE employee_id=$1 AND status='approved' AND expires_on >= $2 AND days - days_used - days_expired > 0 ORDER BY expires_on, id FOR UPDATE`, [l.employee_id, l.to_date])).rows;
    for (const lot of lots) {
      if (need <= 0) break;
      const take = Math.min(need, Number(lot.days) - Number(lot.days_used) - Number(lot.days_expired));
      await c.query('UPDATE comp_off_earnings SET days_used = days_used + $2 WHERE id=$1', [lot.id, take]);
      await c.query('INSERT INTO comp_off_usage(earning_id, leave_request_id, days) VALUES ($1,$2,$3)', [lot.id, l.id, take]);
      need = r2(need - take);
    }
    if (need > 0) throw new ConflictException(`Not enough unexpired Compensatory Off for this request (${need} day(s) short)`);
    await this.post(c, { employee_id: l.employee_id, leave_type_id: type.id, year: Number(l.from_date.slice(0, 4)), entry_type: 'debit', days: -Number(l.days), ref_type: 'leave_request', ref_id: l.id, note: l.request_no, created_by: by?.userId ?? null });
  }
  async onRejected(c: Q, id: number, comment: string | null) {
    const l = (await c.query('SELECT l.*, t.code FROM leave_requests l LEFT JOIN leave_types t ON t.id=l.leave_type_id WHERE l.id=$1 FOR UPDATE OF l', [id])).rows[0];
    if (l.status !== 'pending') throw new ConflictException(`Request is already ${l.status}`);
    const s = await this.settings(c);
    // Sec 18(6): EL applied ≥ 15 days ahead and refused is recorded, it decides encashment of leave above 63 days
    const statutory = !!(l.code && (await c.query(`SELECT 1 FROM leave_types WHERE id=$1 AND credit_mode='el_accrual'`, [l.leave_type_id])).rowCount && Number(l.notice_days ?? 0) >= s.el_refusal_notice_days);
    await c.query(`UPDATE leave_requests SET status='rejected', decision_comment=$2, decided_at=now(), statutory_refusal=$3 WHERE id=$1`, [id, comment, statutory]);
  }
  /** Cancels a pending or approved request and returns every debited day (exactly once). */
  async cancel(c: Q, id: number, by: AuthUser, reason: string | null, opts: { byHr: boolean }) {
    const l = (await c.query('SELECT * FROM leave_requests WHERE id=$1 FOR UPDATE', [id])).rows[0];
    if (!l) throw new NotFoundException();
    if (!['pending', 'approved'].includes(l.status)) throw new BadRequestException(`Request is already ${l.status}`);
    if (l.status === 'approved' && !opts.byHr && l.from_date <= istDate()) throw new BadRequestException('Approved leave that has started cannot be cancelled from the app. Contact HR.');
    if (l.status === 'approved' && await this.payrollLocked(c, l.from_date, l.to_date)) throw new ConflictException('Payroll for these dates is locked; the leave cannot be cancelled now.');
    if (l.status === 'approved') await this.reverse(c, l, by);
    await c.query(`UPDATE leave_requests SET status='cancelled', cancel_reason=$2, cancelled_by=$3, cancelled_at=now() WHERE id=$1`, [l.id, reason, by.userId]);
    await c.query(`UPDATE approval_tasks SET status='skipped' WHERE request_type='leave' AND request_id=$1 AND status IN ('pending','waiting')`, [l.id]);
    await this.audit.log(by, 'cancel', 'leave_requests', l.id, l, { reason }, c);
    return { ok: true, request_no: l.request_no };
  }
  private async reverse(c: Q, l: any, by: AuthUser) {
    const debits = (await c.query(`SELECT * FROM leave_ledger WHERE ref_type='leave_request' AND ref_id=$1 AND entry_type='debit'`, [l.id])).rows;
    for (const d of debits) await this.post(c, { employee_id: d.employee_id, leave_type_id: d.leave_type_id, year: d.year, entry_type: 'reversal', days: -Number(d.days), ref_type: 'leave_request', ref_id: l.id, note: `Cancelled ${l.request_no ?? ''}`.trim(), created_by: by.userId });
    for (const u of (await c.query(`SELECT * FROM comp_off_usage WHERE leave_request_id=$1 AND reversed_at IS NULL FOR UPDATE`, [l.id])).rows) {
      await c.query('UPDATE comp_off_earnings SET days_used = GREATEST(0, days_used - $2) WHERE id=$1', [u.earning_id, u.days]);
      await c.query('UPDATE comp_off_usage SET reversed_at=now() WHERE id=$1', [u.id]);
    }
    // legacy approvals (before the ledger) had no debit row: give the days back through the ledger as well
    if (!debits.length && l.leave_type_id && Number(l.days) > 0 && (await c.query(`SELECT 1 FROM leave_types WHERE id=$1 AND deducts_balance AND credit_mode <> 'comp_off'`, [l.leave_type_id])).rowCount)
      await this.post(c, { employee_id: l.employee_id, leave_type_id: l.leave_type_id, year: Number(l.from_date.slice(0, 4)), entry_type: 'reversal', days: Number(l.days), ref_type: 'leave_request', ref_id: l.id, note: `Cancelled ${l.request_no ?? ''} (pre-ledger)`, created_by: by.userId });
  }

  // ------------------------------------------------------------------ credits
  /** CL/SL for a new joiner in the joining year (pro-rated if configured). Other annual types credited in full. */
  async creditNewJoiner(c: Q, eid: number, by: AuthUser | null) {
    const s = await this.settings(c);
    const e = (await c.query('SELECT joining_date, staff_category, gender, leave_eligible FROM employees WHERE id=$1', [eid])).rows[0];
    if (!e?.leave_eligible) return [];
    const year = Math.max(Number(istDate().slice(0, 4)), Number(e.joining_date.slice(0, 4)));
    const month = e.joining_date.slice(0, 4) === String(year) ? Number(e.joining_date.slice(5, 7)) : 1;
    const out = [];
    for (const t of (await c.query(`SELECT * FROM leave_types WHERE is_active AND deducts_balance AND credit_mode='annual_fixed' AND annual_quota > 0`)).rows) {
      if (!this.applicable(t, e)) continue;
      const prorate = month > 1 && (t.prorate_new_joiner || (s.prorate_new_joiner_cl_sl && ['CL', 'SL'].includes(t.code)));
      const days = prorate ? Math.round(Number(t.annual_quota) * (13 - month) / 12 * 2) / 2 : Number(t.annual_quota);
      if (days <= 0) continue;
      if (await this.hasCredit(c, eid, t.id, year)) continue;
      await this.post(c, { employee_id: eid, leave_type_id: t.id, year, entry_type: 'joining_credit', days, ref_type: 'employee', ref_id: eid, note: prorate ? `Joined ${e.joining_date}: ${t.annual_quota} × ${13 - month}/12` : 'Joining credit', created_by: by?.userId ?? null });
      out.push({ code: t.code, days });
    }
    return out;
  }
  private async hasCredit(c: Q, eid: number, typeId: number, year: number) {
    return !!(await c.query(`SELECT 1 FROM leave_ledger WHERE employee_id=$1 AND leave_type_id=$2 AND year=$3 AND entry_type IN ('opening','annual_credit','joining_credit')`, [eid, typeId, year])).rowCount;
  }

  /**
   * Days worked in a calendar year for EL (Sec 18(4), 18(8)).
   * worked  = present / short-hours / missed-punch days + worked half days (paid holidays optional) → earns EL
   * counted = leave of types marked "counts as worked" (EL taken, maternity) → counts for 240-day eligibility but earns nothing
   */
  async daysWorked(eid: number, year: number, c: Q = this.db.pool) {
    const s = await this.settings(c);
    const from = `${year}-01-01`, to = `${year}-12-31`;
    const ev = await this.calc.evaluate(eid, from, to, c);
    let worked = 0, holidays = 0;
    for (const d of ev.days as any[]) {
      if (['present', 'short_hours', 'missed_punch'].includes(d.status)) worked += 1;
      else if (d.status === 'half_day') worked += d.leave ? 0.5 : s.el_half_day_counts;
      else if (d.status === 'holiday' && s.el_count_paid_holidays) holidays += 1;
    }
    const counted = Number((await c.query(`SELECT COALESCE(sum(COALESCE((l.year_split->>($2::int)::text)::numeric, CASE WHEN extract(year from l.from_date)=$2 THEN l.days ELSE 0 END)),0) s
      FROM leave_requests l JOIN leave_types t ON t.id=l.leave_type_id WHERE l.employee_id=$1 AND l.status='approved' AND t.counts_as_worked`, [eid, year])).rows[0].s);
    const earning = worked + holidays;
    const eligibleDays = r2(earning + counted);
    const eligible = eligibleDays >= s.el_eligibility_days;
    const raw = earning / s.el_days_per_credit;
    const accrual = !eligible ? 0 : s.el_rounding === 'round' ? Math.round(raw) : s.el_rounding === 'half' ? Math.floor(raw * 2) / 2 : Math.floor(raw);
    return { year, worked: r2(worked), paid_holidays_counted: holidays, counted_leave: r2(counted), eligibility_days: eligibleDays, threshold: s.el_eligibility_days, eligible, accrual, per: s.el_days_per_credit };
  }

  /**
   * Opens leave year Y: lapse CL/SL of Y−1, credit CL/SL for Y, EL accrual for Y−1 work and carry forward to Y with the 63-day cap.
   * Re-running is safe (ledger unique keys). preview=true calculates without writing anything.
   */
  async yearEnd(year: number, opts: { by?: AuthUser | null; preview?: boolean; auto?: boolean; employeeIds?: number[] } = {}) {
    const s = await this.settings(); const prev = year - 1;
    const types = (await this.db.q(`SELECT * FROM leave_types WHERE is_active AND deducts_balance AND credit_mode IN ('annual_fixed','el_accrual')`));
    const emps = await this.db.q(`SELECT id, employee_code, first_name || ' ' || COALESCE(last_name,'') name, staff_category, gender, leave_eligible, joining_date, status FROM employees
      WHERE status <> 'exited' AND joining_date <= $1 ${opts.employeeIds?.length ? 'AND id = ANY($2)' : ''} ORDER BY id`, opts.employeeIds?.length ? [`${year}-12-31`, opts.employeeIds] : [`${year}-12-31`]);
    const rows: any[] = []; const errors: any[] = [];
    for (const e of emps) {
      const row: any = { employee_id: e.id, employee_code: e.employee_code, name: e.name, actions: [] };
      try {
        const run = async (c: Q) => {
          for (const t of types) {
            if (!this.applicable(t, e)) continue;
            const closing = r2(await this.available(c, e.id, t.id, prev));
            if (t.credit_mode === 'annual_fixed') {
              if (closing > 0) {
                if (t.carry_forward) {
                  const cap = t.max_accumulation != null ? Number(t.max_accumulation) : Infinity; const cf = Math.min(closing, cap);
                  row.actions.push({ code: t.code, type: 'carry_forward', days: cf, lapsed: r2(closing - cf) });
                  if (!opts.preview) { await this.post(c, { employee_id: e.id, leave_type_id: t.id, year: prev, entry_type: 'carried_out', days: -cf, ref_type: 'year_end', ref_id: year, note: `Carried to ${year}` });
                    if (closing > cf) await this.post(c, { employee_id: e.id, leave_type_id: t.id, year: prev, entry_type: 'cap_excess', days: -(closing - cf), ref_type: 'year_end', ref_id: year, note: `Above ${cap}-day limit` });
                    await this.post(c, { employee_id: e.id, leave_type_id: t.id, year, entry_type: 'carry_forward', days: cf, ref_type: 'year_end', ref_id: year, note: `From ${prev}` }); }
                } else {
                  row.actions.push({ code: t.code, type: 'lapse', year: prev, days: closing });
                  if (!opts.preview) await this.post(c, { employee_id: e.id, leave_type_id: t.id, year: prev, entry_type: 'lapse', days: -closing, ref_type: 'year_end', ref_id: year, note: `Unused ${t.code} of ${prev} lapsed on 31 Dec` });
                }
              }
              if (e.leave_eligible && Number(t.annual_quota) > 0 && !(await this.hasCredit(c, e.id, t.id, year))) {
                row.actions.push({ code: t.code, type: 'credit', year, days: Number(t.annual_quota) });
                if (!opts.preview) await this.post(c, { employee_id: e.id, leave_type_id: t.id, year, entry_type: 'annual_credit', days: Number(t.annual_quota), ref_type: 'year_end', ref_id: year, note: `Credited 1 Jan ${year}` });
              }
            } else {
              // Earned Leave
              const w = e.leave_eligible ? await this.daysWorked(e.id, prev, c) : { accrual: 0, eligible: false, eligibility_days: 0, worked: 0, counted_leave: 0 } as any;
              row.el = w;
              const alreadyAccrued = (await c.query(`SELECT 1 FROM leave_ledger WHERE employee_id=$1 AND leave_type_id=$2 AND year=$3 AND entry_type='el_accrual'`, [e.id, t.id, prev])).rowCount;
              const accrual = alreadyAccrued ? 0 : w.accrual;
              const total = r2(closing + accrual);
              const cap = t.max_accumulation != null ? Number(t.max_accumulation) : s.el_max_accumulation;
              const cf = Math.min(total, cap); const excess = r2(total - cf);
              const refused = excess > 0 && !!(await c.query(`SELECT 1 FROM leave_requests WHERE employee_id=$1 AND leave_type_id=$2 AND statutory_refusal AND extract(year from from_date)=$3`, [e.id, t.id, prev])).rowCount;
              row.actions.push({ code: t.code, type: 'el', opening_closing: closing, accrual, carried: cf, excess, excess_treatment: excess > 0 ? (refused ? 'encashment_due' : 'cap_excess') : null });
              if (!opts.preview) {
                if (accrual > 0) await this.post(c, { employee_id: e.id, leave_type_id: t.id, year: prev, entry_type: 'el_accrual', days: accrual, ref_type: 'year_end', ref_id: year, note: `${w.worked} days worked in ${prev} (eligibility ${w.eligibility_days}/${w.threshold}) ÷ ${w.per}` });
                if (excess > 0) await this.post(c, { employee_id: e.id, leave_type_id: t.id, year: prev, entry_type: refused ? 'encashment_due' : 'cap_excess', days: -excess, ref_type: 'year_end', ref_id: year,
                  note: refused ? `Above ${cap} days; EL was refused after ${s.el_refusal_notice_days}+ days notice → encash (Sec 18(6))` : `Above ${cap}-day accumulation limit` });
                if (cf > 0) { await this.post(c, { employee_id: e.id, leave_type_id: t.id, year: prev, entry_type: 'carried_out', days: -cf, ref_type: 'year_end', ref_id: year, note: `Carried to ${year}` });
                  await this.post(c, { employee_id: e.id, leave_type_id: t.id, year, entry_type: 'carry_forward', days: cf, ref_type: 'year_end', ref_id: year, note: `EL from ${prev}` }); }
              }
            }
          }
        };
        if (opts.preview) await run(this.db.pool); else await this.db.tx(run);
      } catch (err: any) { errors.push({ employee_code: e.employee_code, error: err.message }); row.error = err.message; }
      rows.push(row);
    }
    const summary = {
      year, employees: emps.length, errors: errors.length,
      credited: rows.reduce((a, r) => a + r.actions.filter((x: any) => x.type === 'credit').length, 0),
      lapsed_days: r2(rows.reduce((a, r) => a + r.actions.filter((x: any) => x.type === 'lapse').reduce((b: number, x: any) => b + x.days, 0), 0)),
      el_accrued_days: r2(rows.reduce((a, r) => a + r.actions.filter((x: any) => x.type === 'el').reduce((b: number, x: any) => b + x.accrual, 0), 0)),
      el_cap_excess_days: r2(rows.reduce((a, r) => a + r.actions.filter((x: any) => x.type === 'el').reduce((b: number, x: any) => b + x.excess, 0), 0)),
    };
    if (!opts.preview && !opts.employeeIds?.length) {
      await this.db.q(`INSERT INTO leave_year_runs(year, status, summary, run_by, auto) VALUES ($1,$2,$3,$4,$5) ON CONFLICT (year) DO UPDATE SET status=EXCLUDED.status, summary=EXCLUDED.summary, run_by=EXCLUDED.run_by, auto=EXCLUDED.auto, created_at=now()`,
        [year, errors.length ? 'failed' : 'completed', JSON.stringify({ ...summary, errors }), opts.by?.userId ?? null, !!opts.auto]);
      await this.audit.log(opts.by ?? null, 'leave.year_end', 'leave_year_runs', year, null, summary);
      for (const r of rows) { const uid = await this.notify.userOfEmployee(r.employee_id); const cr = r.actions.filter((x: any) => x.type === 'credit' || (x.type === 'el' && x.carried > 0));
        if (uid && cr.length) await this.notify.send([uid], `Leave credited for ${year}`, cr.map((x: any) => `${x.code}: ${x.type === 'el' ? x.carried : x.days}`).join(', '), 'leave'); }
    }
    return { summary, errors, rows };
  }

  // ------------------------------------------------------------------ compensatory off
  async compOffDayKind(c: Q, eid: number, date: string): Promise<'weekly_off' | 'holiday' | 'festival_holiday' | null> {
    const cal = await this.calendar(c, eid, date, date);
    const h = cal.holidays.get(date);
    if (h) return ['national', 'festival'].includes(h.holiday_type) ? 'festival_holiday' : 'holiday';
    return cal.weeklyOff.includes(weekdayOf(date)) ? 'weekly_off' : null;
  }
  async onCompOffApproved(c: Q, id: number, by: AuthUser | null) {
    const s = await this.settings(c);
    const e = (await c.query('SELECT * FROM comp_off_earnings WHERE id=$1 FOR UPDATE', [id])).rows[0];
    if (e.status !== 'pending') throw new ConflictException(`Claim is already ${e.status}`);
    const type = (await c.query(`SELECT * FROM leave_types WHERE credit_mode='comp_off' AND is_active ORDER BY id LIMIT 1`)).rows[0];
    if (!type) throw new BadRequestException('No active Compensatory Off leave type – Admin must enable it');
    const expires = addDays(e.work_date, s.comp_off_expiry_days);
    await c.query(`UPDATE comp_off_earnings SET status='approved', expires_on=$2, decided_at=now() WHERE id=$1`, [id, expires]);
    await this.post(c, { employee_id: e.employee_id, leave_type_id: type.id, year: Number(e.work_date.slice(0, 4)), entry_type: 'comp_off_credit', days: Number(e.days), ref_type: 'comp_off', ref_id: id, note: `Worked on ${e.day_kind.replace('_', ' ')} ${e.work_date}; valid till ${expires}`, created_by: by?.userId ?? null });
    // Festival / national holiday work: double wages through payroll (Sec 18(7)) in addition to the day off
    if (e.day_kind === 'festival_holiday' && s.festival_work_double_wages) {
      const emp = (await c.query('SELECT monthly_salary, salary_basis, daily_rate, hourly_rate, daily_hours FROM employees WHERE id=$1', [e.employee_id])).rows[0];
      const dayRate = emp.salary_basis === 'daily' ? Number(emp.daily_rate ?? 0) : emp.salary_basis === 'hourly' ? Number(emp.hourly_rate ?? 0) * Number(emp.daily_hours ?? 8) : Number(emp.monthly_salary) / s.encashment_day_divisor;
      const amount = r2(dayRate * 2 * Number(e.days));
      if (amount > 0) {
        let period = e.work_date.slice(0, 7);
        if ((await c.query(`SELECT 1 FROM payroll_runs WHERE period=$1 AND status IN ('approved','locked')`, [period])).rowCount) period = istDate().slice(0, 7);
        const adj = (await c.query(`INSERT INTO payroll_adjustments(employee_id, period, kind, label, amount, reason, created_by) VALUES ($1,$2,'earning',$3,$4,$5,$6) RETURNING id`,
          [e.employee_id, period, 'Holiday work – double wages', amount, `Worked on festival/national holiday ${e.work_date} (${e.days} day × 2 × ₹${r2(dayRate)}); comp-off claim #${id}`, by?.userId ?? null])).rows[0];
        await c.query('UPDATE comp_off_earnings SET double_wages_amount=$2, payroll_adjustment_id=$3 WHERE id=$1', [id, amount, adj.id]);
      }
    }
  }
  async expireCompOff(today = istDate()) {
    let expired = 0;
    await this.db.tx(async c => {
      const type = (await c.query(`SELECT id FROM leave_types WHERE credit_mode='comp_off' ORDER BY id LIMIT 1`)).rows[0];
      for (const lot of (await c.query(`SELECT * FROM comp_off_earnings WHERE status='approved' AND expires_on < $1 AND days - days_used - days_expired > 0 FOR UPDATE`, [today])).rows) {
        const rem = r2(Number(lot.days) - Number(lot.days_used) - Number(lot.days_expired));
        await c.query('UPDATE comp_off_earnings SET days_expired = days_expired + $2 WHERE id=$1', [lot.id, rem]);
        if (type) await this.post(c, { employee_id: lot.employee_id, leave_type_id: type.id, year: Number(lot.expires_on.slice(0, 4)), entry_type: 'comp_off_expiry', days: -rem, ref_type: 'comp_off', ref_id: lot.id, note: `Expired on ${lot.expires_on}` });
        const uid = await this.notify.userOfEmployee(lot.employee_id, c); if (uid) await this.notify.send([uid], 'Compensatory off expired', `${rem} day(s) earned on ${lot.work_date} expired on ${lot.expires_on}.`, 'leave', undefined, c);
        expired += rem;
      }
      for (const lot of (await c.query(`SELECT * FROM comp_off_earnings WHERE status='approved' AND NOT expiry_reminded AND expires_on BETWEEN $1 AND $2 AND days - days_used - days_expired > 0`, [today, addDays(today, 7)])).rows) {
        const uid = await this.notify.userOfEmployee(lot.employee_id, c);
        if (uid) await this.notify.send([uid], 'Compensatory off expiring soon', `${r2(Number(lot.days) - Number(lot.days_used))} day(s) earned on ${lot.work_date} expire on ${lot.expires_on}. Apply CO before that date.`, 'leave', undefined, c);
        await c.query('UPDATE comp_off_earnings SET expiry_reminded=true WHERE id=$1', [lot.id]);
      }
    });
    return { expired_days: r2(expired) };
  }

  // ------------------------------------------------------------------ unauthorized absence (policy §12)
  async detectUnauthorized(date: string) {
    const s = await this.settings(); if (!s.unauthorized_absence_tracking) return { date, marked: 0, skipped: 'disabled' };
    const emps = await this.db.q(`SELECT e.id, e.first_name || ' ' || COALESCE(e.last_name,'') name, e.employee_code, e.reporting_manager_id FROM employees e
      WHERE e.status IN ('active','on_notice') AND e.joining_date <= $1 AND (e.exit_date IS NULL OR e.exit_date >= $1) AND NOT COALESCE(e.attendance_exempt,false)`, [date]);
    const hr = await this.db.q(`SELECT DISTINCT u.id FROM users u JOIN roles r ON r.id=u.role_id WHERE u.is_active AND (r.key IN ('hr_manager','super_admin') OR u.id IN (SELECT user_id FROM org_approvers WHERE approver_type='hr'))`);
    let marked = 0; const names: string[] = [];
    for (const e of emps) {
      const ev = await this.calc.evaluate(e.id, date, date).catch(() => null); const day: any = ev?.days?.[0];
      if (!day || day.status !== 'absent' || day.leave) continue;
      const informed = (await this.db.q(`SELECT 1 FROM leave_requests WHERE employee_id=$1 AND status='pending' AND $2::date BETWEEN from_date AND to_date`, [e.id, date])).length;
      if (informed) continue;
      const ins = await this.db.q(`INSERT INTO unauthorized_absences(employee_id, absence_date) VALUES ($1,$2) ON CONFLICT DO NOTHING RETURNING id`, [e.id, date]);
      if (!ins.length) continue;
      marked++; names.push(`${e.name} (${e.employee_code})`);
      const uid = await this.notify.userOfEmployee(e.id);
      if (uid) await this.notify.send([uid], `Absent without information on ${date}`, 'You were absent without an approved leave. Please apply leave or give your explanation to HR.', 'leave');
      const mgr = await this.notify.userOfEmployee(e.reporting_manager_id); if (mgr) await this.notify.send([mgr], `Unauthorized absence: ${e.name}`, `${date} – no leave applied`, 'leave');
    }
    if (marked) await this.notify.send(hr.map(h => h.id), `${marked} unauthorized absence(s) on ${date}`, names.slice(0, 15).join(', '), 'leave');
    return { date, marked };
  }

  // ------------------------------------------------------------------ encashment (policy §13, Sec 18(6))
  async encashment(c: Q, eid: number, asOf = istDate()) {
    const s = await this.settings(c); const year = Number(asOf.slice(0, 4));
    const e = (await c.query('SELECT monthly_salary, salary_basis, daily_rate, hourly_rate, daily_hours FROM employees WHERE id=$1', [eid])).rows[0];
    const perDay = e.salary_basis === 'daily' ? Number(e.daily_rate ?? 0) : e.salary_basis === 'hourly' ? Number(e.hourly_rate ?? 0) * Number(e.daily_hours ?? 8) : r2(Number(e.monthly_salary) / s.encashment_day_divisor);
    const items = [];
    for (const t of (await c.query(`SELECT * FROM leave_types WHERE encashable_on_exit AND deducts_balance`)).rows) {
      const days = Math.max(0, r2(await this.available(c, eid, t.id, year)));
      if (days > 0) items.push({ leave_type_id: t.id, code: t.code, name: t.name, days, per_day: perDay, amount: r2(days * perDay) });
    }
    const due = (await c.query(`SELECT l.id, l.year, -l.days days, l.note FROM leave_ledger l WHERE l.employee_id=$1 AND l.entry_type='encashment_due' AND NOT EXISTS (SELECT 1 FROM leave_ledger p WHERE p.ref_type='encashment_due' AND p.ref_id=l.id)`, [eid])).rows
      .map(r => ({ ...r, days: Number(r.days), per_day: perDay, amount: r2(Number(r.days) * perDay) }));
    return { as_of: asOf, per_day: perDay, basis: e.salary_basis === 'monthly' ? `Monthly salary ₹${e.monthly_salary} ÷ ${s.encashment_day_divisor}` : `${e.salary_basis} rate`,
      items, statutory_due: due, total_days: r2(items.reduce((a, i) => a + i.days, 0) + due.reduce((a, i) => a + i.days, 0)), total_amount: r2(items.reduce((a, i) => a + i.amount, 0) + due.reduce((a, i) => a + i.amount, 0)),
      note: 'CL and SL are not encashed (policy §13). Earned leave is paid in Full & Final Settlement.' };
  }
  /** Posts the encashment in the ledger (balance becomes 0) – once per exit. */
  async postEncashment(c: Q, eid: number, refType: string, refId: number, by: AuthUser, asOf = istDate()) {
    const enc = await this.encashment(c, eid, asOf); const year = Number(asOf.slice(0, 4));
    for (const i of enc.items) await this.post(c, { employee_id: eid, leave_type_id: i.leave_type_id, year, entry_type: 'encashment', days: -i.days, ref_type: refType, ref_id: refId, note: `Encashed ₹${i.amount} (${i.days} × ₹${i.per_day})`, created_by: by.userId });
    for (const d of enc.statutory_due) await c.query(`INSERT INTO leave_ledger(employee_id, leave_type_id, year, entry_type, days, ref_type, ref_id, note, created_by) SELECT employee_id, leave_type_id, year, 'adjustment', 0, 'encashment_due', id, $2, $3 FROM leave_ledger WHERE id=$1`, [d.id, `Paid ₹${d.amount} in F&F`, by.userId]);
    return enc;
  }

  // ------------------------------------------------------------------ scheduler
  async tick() {
    const s = await this.settings(); const today = istDate(); const year = Number(today.slice(0, 4));
    if (s.auto_year_end && today.slice(5, 7) === '01' && !(await this.db.one('SELECT 1 FROM leave_year_runs WHERE year=$1', [year]))) {
      this.log.log(`Opening leave year ${year}`); await this.yearEnd(year, { auto: true });
    }
    await this.expireCompOff(today);
    const last = (await this.db.one(`SELECT value->>'date' d FROM system_settings WHERE key='leave_ua_last'`))?.d;
    const yesterday = addDays(today, -1);
    if (last !== yesterday) {
      await this.detectUnauthorized(yesterday);
      await this.db.q(`INSERT INTO system_settings(key, value) VALUES ('leave_ua_last', $1) ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value, updated_at=now()`, [JSON.stringify({ date: yesterday })]);
    }
  }
}
export { addDays, daysBetween, r2 };
