import { BadRequestException, ConflictException } from '@nestjs/common';
import bcrypt from 'bcryptjs';
import { Q } from '../core/db';
import { tempPassword } from './auth';

/** Shared Sales-CRM helpers (payment schedule, outside logins) used by crm.ts and crm-portal.ts. */
export const IST_TODAY = `(now() AT TIME ZONE 'Asia/Kolkata')::date`;
export const NAME_SQL = (a: string) => `COALESCE(NULLIF(trim(${a}e.first_name || ' ' || COALESCE(${a}e.last_name,'')),''), ${a}u.email)`;
export const phone10 = (p: any) => String(p ?? '').replace(/\D/g, '').slice(-10);
export type Stage = { name: string; pct: number; when: 'booking' | 'days' | 'stage'; days?: number };

/** Money received means receipts verified by Accounts (verified_at set). Unverified receipts are shown but never counted. */
export const isVerified = (r: any) => r?.verified === true || (r?.verified === undefined && !!r?.verified_at);
export const verifiedSum = (rs: any[]) => Math.round(rs.filter(isVerified).reduce((a: number, r: any) => a + Number(r.amount || 0), 0) * 100) / 100;
export const pendingSum = (rs: any[]) => Math.round(rs.filter(r => !isVerified(r)).reduce((a: number, r: any) => a + Number(r.amount || 0), 0) * 100) / 100;

/** Instalments of one booking, with receipts allocated oldest-first: state = paid / part / due / overdue / upcoming. */
export async function scheduleOf(c: Q, bookingId: number) {
  const rows = (await c.query(`SELECT s.*, s.amount::float, s.pct::float FROM crm_booking_schedule s WHERE booking_id=$1 ORDER BY seq`, [bookingId])).rows;
  let left = Number((await c.query('SELECT COALESCE(sum(amount),0)::float a FROM crm_receipts WHERE booking_id=$1 AND verified_at IS NOT NULL', [bookingId])).rows[0].a);
  const today = (await c.query(`SELECT ${IST_TODAY}::text d`)).rows[0].d as string;
  // money received pays the instalments that fell due first (then the rest in order)
  const order = [...rows].sort((a: any, b: any) => String(a.due_date ? new Date(a.due_date).toISOString() : '9999').localeCompare(String(b.due_date ? new Date(b.due_date).toISOString() : '9999')) || a.seq - b.seq);
  const alloc = new Map<number, number>(); for (const r of order) { const p = Math.min(left, r.amount); alloc.set(r.id, p); left = Math.round((left - p) * 100) / 100; }
  return rows.map((r: any) => {
    const paid = alloc.get(r.id) ?? 0;
    const due = r.due_date ? (r.due_date instanceof Date ? r.due_date.toISOString().slice(0, 10) : String(r.due_date).slice(0, 10)) : null;
    const state = paid >= r.amount - 0.5 ? 'paid' : !due ? 'upcoming' : due < today ? (paid > 0 ? 'part' : 'overdue') : due <= today || r.demanded_at ? (paid > 0 ? 'part' : 'due') : 'upcoming';
    return { ...r, due_date: due, paid, balance: Math.round((r.amount - paid) * 100) / 100, state, late_days: due && due < today && state !== 'paid' ? Math.round((Date.parse(today) - Date.parse(due)) / 864e5) : 0 };
  });
}

/** Create the instalment rows for a new booking from its payment plan. Stages already done at the project fall due in 15 days. */
export async function buildSchedule(c: Q, bk: { id: number; price: any; discount: any; booked_on: any; plan_id?: number | null; plan?: string | null }, projectId: number) {
  const plan = bk.plan_id ? (await c.query('SELECT * FROM crm_payment_plans WHERE id=$1', [bk.plan_id])).rows[0] : (await c.query('SELECT * FROM crm_payment_plans WHERE name=$1 OR $1 IS NULL ORDER BY (name=$1) DESC, id LIMIT 1', [bk.plan ?? null])).rows[0];
  if (!plan) return [];
  const stages: Stage[] = plan.stages; const net = Number(bk.price) - Number(bk.discount || 0);
  const done = new Set((await c.query('SELECT stage FROM crm_stage_done WHERE project_id=$1', [projectId])).rows.map((r: any) => r.stage));
  const bookedOn = bk.booked_on instanceof Date ? bk.booked_on : new Date(String(bk.booked_on).slice(0, 10) + 'T00:00:00Z');
  let acc = 0;
  for (const [i, s] of stages.entries()) {
    const amt = i === stages.length - 1 ? Math.round((net - acc) * 100) / 100 : Math.round(net * s.pct) / 100; acc += amt;
    let due: string | null = null;
    if (s.when === 'booking') due = bookedOn.toISOString().slice(0, 10);
    if (s.when === 'days') due = new Date(bookedOn.getTime() + (s.days ?? 30) * 864e5).toISOString().slice(0, 10);
    if (s.when === 'stage' && done.has(s.name)) due = new Date(Date.now() + 15 * 864e5).toISOString().slice(0, 10);
    await c.query(`INSERT INTO crm_booking_schedule(booking_id, seq, stage, pct, amount, trigger, due_date, demanded_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT (booking_id, seq) DO NOTHING`,
      [bk.id, i + 1, s.name, s.pct, amt, s.when, due, s.when === 'booking' || (s.when === 'stage' && due) ? new Date() : null]);
  }
  await c.query('UPDATE crm_bookings SET plan_id=$2, plan=$3 WHERE id=$1', [bk.id, plan.id, plan.name]);
  return stages;
}

/** Create (or reset) the mobile-number login of a buyer or a channel partner. The password is shown once to the staff member. */
export async function ensureOutsideLogin(c: Q, d: { phone: string; role: 'customer' | 'channel_partner' | 'loan_agent' | 'vendor'; partnerId?: number | null; supplierId?: number | null; contractorId?: number | null; reset?: boolean; password?: string; mustChange?: boolean }) {
  const p10 = phone10(d.phone); if (p10.length !== 10) throw new BadRequestException('A 10-digit mobile number is needed for the login');
  const emp = (await c.query(`SELECT 1 FROM employees WHERE right(regexp_replace(COALESCE(phone,''),'\\D','','g'),10)=$1 LIMIT 1`, [p10])).rows[0];
  if (emp) throw new ConflictException('This mobile number belongs to an employee – use another number for this login');
  const role = (await c.query('SELECT id FROM roles WHERE key=$1', [d.role])).rows[0]; if (!role) throw new BadRequestException('Role missing');
  const ex = (await c.query('SELECT u.id, r.key role FROM users u JOIN roles r ON r.id=u.role_id WHERE u.login_phone=$1', [p10])).rows[0];
  if (ex && ex.role !== d.role) throw new ConflictException(`This mobile already has a ${ex.role.replace('_', ' ')} login`);
  if (ex && (d.supplierId || d.contractorId)) await c.query('UPDATE users SET supplier_id=COALESCE($2, supplier_id), contractor_id=COALESCE($3, contractor_id), is_active=true WHERE id=$1', [ex.id, d.supplierId ?? null, d.contractorId ?? null]);
  if (ex && !d.reset && !d.password) { if (d.partnerId) await c.query('UPDATE users SET crm_partner_id=$2, is_active=true WHERE id=$1', [ex.id, d.partnerId]); return { user_id: ex.id, login: p10, created: false, temporary_password: null as string | null }; }
  const pw = d.password ?? tempPassword(); const hash = await bcrypt.hash(pw, 10); const mc = d.password ? d.mustChange === true : true;
  if (ex) { await c.query('UPDATE users SET password_hash=$2, must_change_password=$3, is_active=true, failed_logins=0, locked_until=NULL WHERE id=$1', [ex.id, hash, mc]); return { user_id: ex.id, login: p10, created: false, temporary_password: pw }; }
  const u = (await c.query(`INSERT INTO users(email, password_hash, role_id, must_change_password, login_phone, crm_partner_id, supplier_id, contractor_id) VALUES ($1,$2,$3,$6,$4,$5,$7,$8) RETURNING id`,
    [`${d.role === 'customer' ? 'buyer' : d.role === 'loan_agent' ? 'loanagent' : d.role === 'vendor' ? 'vendor' : 'partner'}-${p10}@sdihrms.local`, hash, role.id, p10, d.partnerId ?? null, mc, d.supplierId ?? null, d.contractorId ?? null])).rows[0];
  return { user_id: u.id, login: p10, created: true, temporary_password: pw };
}
export const loginText = (name: string, login: string, pw: string, site = 'https://sdihrms.com') => `Namaste ${name.split(' ')[0]} ji, Shree Deshik Infra app / website login:\nMobile: ${login}\nPassword: ${pw}\n(Change it after the first login)\nApp: ${site}/download/  Website: ${site}`;


/** Price list control: only people with crm.price.approve change a unit's price directly – others create a pending request. Returns true if applied. */
export async function priceChange(c: Q, u: { userId: number; permissions: string[] }, unitId: number, oldRate: any, newRate: any, reason?: string | null) {
  const o = oldRate == null ? null : Number(oldRate), n = newRate == null ? null : Number(newRate);
  if (n == null || o === n) return true;
  if (u.permissions.includes('*') || u.permissions.includes('crm.price.approve')) return true;
  await c.query(`INSERT INTO crm_price_requests(unit_id, old_rate, new_rate, reason, requested_by) VALUES ($1,$2,$3,$4,$5)
    ON CONFLICT (unit_id) WHERE status='pending' DO UPDATE SET new_rate=EXCLUDED.new_rate, reason=EXCLUDED.reason, requested_by=EXCLUDED.requested_by, created_at=now()`, [unitId, o, n, reason ?? null, u.userId]);
  return false;
}
