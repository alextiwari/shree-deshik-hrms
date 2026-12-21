import { clientWishes } from './crm-clients';
import { teamEarnings } from './partner-team';
const r2t = (n: number) => Math.round(n * 100) / 100;
import { possessionDaily } from './crm-customers';
import { costSheet } from './crm-charges';
import { BadRequestException, Body, ConflictException, Controller, ForbiddenException, Get, Injectable, Logger, NotFoundException, OnModuleDestroy, OnModuleInit, Param, Post, Query, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Db, Q } from '../core/db';
import { Audit } from '../core/audit';
import { Files } from '../core/files';
import { Notify } from '../core/notify';
import { AuthUser, Perm, User, can } from '../core/auth';
import { idParam, pick } from '../core/validate';
import { CrmCore } from './crm';
import { IST_TODAY, NAME_SQL, buildSchedule, ensureOutsideLogin, loginText, phone10, scheduleOf, verifiedSum } from './crm-lib';

/**
 * Sales CRM part 2 – post-sales and outside logins.
 *  • Payment plan per booking → instalment schedule. Instalments fall due on the booking date, N days later, or when a construction
 *    stage is marked done for the project (one click raises the demand to every buyer of that project, with app notification).
 *  • Daily job: due-date demands and overdue reminders (1, 7 and 15 days late) to the buyer, the sales person and Accounts.
 *  • Buyer documents, construction updates with photos, customer requests (help desk), channel-partner commission payouts.
 *  • Logins: channel partners and customers sign in with their mobile number (website and app) and see only their own data.
 */
@Injectable()
export class CrmDaily implements OnModuleInit, OnModuleDestroy {
  private timer: NodeJS.Timeout | null = null; private log = new Logger('CRM-daily');
  constructor(private db: Db, private notify: Notify) {}
  onModuleInit() { if (process.env.NODE_ENV !== 'test') this.timer = setInterval(() => this.tick().catch(e => this.log.warn(String(e))), 60_000); }
  onModuleDestroy() { if (this.timer) clearInterval(this.timer); }
  async buyers(c: Q | null, phone: string) { return (await (c ?? this.db.pool).query(`SELECT u.id FROM users u JOIN roles r ON r.id=u.role_id WHERE u.login_phone=$1 AND r.key='customer' AND u.is_active`, [phone10(phone)])).rows.map((r: any) => r.id); }
  async accounts() { return (await this.db.q(`SELECT u.id FROM users u JOIN roles r ON r.id=u.role_id WHERE u.is_active AND r.key='accountant'`)).map((r: any) => r.id); }
  async tick() {
    const now = new Date(Date.now() + 330 * 60000); if (now.getUTCHours() < 10) return; const day = now.toISOString().slice(0, 10);
    const last = await this.db.one(`SELECT value->>'day' d FROM system_settings WHERE key='job_crm_daily'`); if (last?.d === day) return;
    await this.db.q(`INSERT INTO system_settings(key, value) VALUES ('job_crm_daily', $1) ON CONFLICT (key) DO UPDATE SET value=$1`, [{ day }]);
    await this.run();
    await clientWishes(this.db, this.notify).catch(e => this.log.warn(String(e)));
    await possessionDaily(this.db, this.notify).catch(e => this.log.warn(String(e)));
  }
  /** Raise "days" instalments that fall due today and remind late payers (1, 7, 15, 30 … days late). Returns counts (used by tests). */
  async run() {
    let demanded = 0, reminded = 0;
    const fresh = await this.db.q(`SELECT s.id, s.stage, s.amount::float, b.id booking_id, b.buyer_name, b.phone, b.owner_user_id FROM crm_booking_schedule s JOIN crm_bookings b ON b.id=s.booking_id
      WHERE b.status='active' AND s.demanded_at IS NULL AND s.due_date IS NOT NULL AND s.due_date <= ${IST_TODAY}`);
    for (const s of fresh) {
      await this.db.q('UPDATE crm_booking_schedule SET demanded_at=now() WHERE id=$1', [s.id]); demanded++;
      await this.notify.send(await this.buyers(null, s.phone), 'Payment due', `${s.stage}: ₹${Math.round(s.amount).toLocaleString('en-IN')} is due now. Thank you – Shree Deshik Infra`, 'crm', { type: 'crm_booking', id: s.booking_id });
    }
    const late = await this.db.q(`SELECT DISTINCT b.id, b.buyer_name, b.phone, b.owner_user_id FROM crm_booking_schedule s JOIN crm_bookings b ON b.id=s.booking_id WHERE b.status='active' AND s.due_date < ${IST_TODAY}`);
    const acc = await this.accounts();
    for (const b of late) {
      const sch = (await scheduleOf(this.db.pool, b.id)).filter((x: any) => ['overdue', 'part'].includes(x.state));
      const due = sch.filter((x: any) => [1, 7, 15].includes(x.late_days) || (x.late_days > 15 && x.late_days % 15 === 0));
      if (!due.length) continue; const amt = sch.reduce((a: number, x: any) => a + x.balance, 0);
      await this.notify.send(await this.buyers(null, b.phone), 'Payment reminder', `₹${Math.round(amt).toLocaleString('en-IN')} is pending (${due.map((x: any) => x.stage).join(', ')}). Please pay to avoid delay.`, 'crm', { type: 'crm_booking', id: b.id });
      await this.notify.send([b.owner_user_id, ...acc].filter(Boolean), 'Buyer payment late', `${b.buyer_name}: ₹${Math.round(amt).toLocaleString('en-IN')} late by ${Math.max(...due.map((x: any) => x.late_days))} days`, 'crm', { type: 'crm_booking', id: b.id });
      await this.db.q('UPDATE crm_booking_schedule SET last_reminder_at=now() WHERE id = ANY($1)', [due.map((x: any) => x.id)]); reminded++;
    }
    return { demanded, reminded };
  }
}

@Controller()
export class CrmPostSalesController {
  constructor(private db: Db, private audit: Audit, private files: Files, private notify: Notify, private core: CrmCore, private daily: CrmDaily) {}
  private all(u: AuthUser) { return can(u, 'crm.leads.all') || can(u, 'crm.receipts'); }
  private async booking(u: AuthUser, id: number) {
    const b = await this.db.one('SELECT b.*, x.project_id FROM crm_bookings b JOIN crm_units x ON x.id=b.unit_id WHERE b.id=$1', [id]); if (!b) throw new NotFoundException('Booking not found');
    if (!this.all(u) && b.owner_user_id !== u.userId) throw new ForbiddenException('Not your booking'); return b;
  }

  @Perm('crm.bookings', 'crm.receipts', 'crm.inventory', 'crm.leads.own') @Get('crm/plans') plans(@Query('project_id') pid?: string) { return pid ? this.db.q('SELECT pl.*, p.name project FROM crm_payment_plans pl LEFT JOIN projects p ON p.id=pl.project_id WHERE pl.is_active AND (pl.project_id IS NULL OR pl.project_id=$1) ORDER BY pl.project_id NULLS LAST, pl.id', [idParam(pid)]) : this.db.q('SELECT pl.*, p.name project FROM crm_payment_plans pl LEFT JOIN projects p ON p.id=pl.project_id WHERE pl.is_active ORDER BY pl.id'); }
  @Perm('crm.inventory.manage') @Post('crm/plans') async addPlan(@Body() b: any, @User() u: AuthUser) {
    const d = pick(b, { name: { type: 'string', required: true }, stages: { type: 'json', required: true }, project_id: 'int' }); const st = JSON.parse(d.stages);
    if (d.project_id && !(await this.db.one('SELECT 1 FROM projects WHERE id=$1', [d.project_id]))) throw new BadRequestException('Project not found');
    if (await this.db.one('SELECT 1 FROM crm_payment_plans WHERE COALESCE(project_id,0)=$1 AND lower(name)=lower($2)', [d.project_id ?? 0, d.name])) throw new BadRequestException(`A plan named "${d.name}" already exists`);
    if (!Array.isArray(st) || !st.length || st.some((s: any) => !s.name || !(s.pct > 0) || !['booking', 'days', 'stage'].includes(s.when))) throw new BadRequestException('Each stage needs name, pct > 0 and when = booking / days / stage');
    const tot = st.reduce((a: number, s: any) => a + Number(s.pct), 0); if (Math.abs(tot - 100) > 0.01) throw new BadRequestException(`Stages must add up to 100% (now ${tot}%)`);
    const r = (await this.db.q('INSERT INTO crm_payment_plans(name, stages, project_id) VALUES ($1,$2,$3) RETURNING *', [d.name, JSON.stringify(st), d.project_id ?? null]))[0]; await this.audit.log(u, 'crm.plan.create', 'crm_plan', r.id); return r;
  }

  /** Everything after the sale for one booking: instalments, documents, buyer login, requests. */
  @Perm('crm.bookings', 'crm.receipts') @Get('crm/bookings/:id/post-sales') async post(@Param('id') id: string, @User() u: AuthUser) {
    const b = await this.booking(u, idParam(id));
    const schedule = await scheduleOf(this.db.pool, b.id);
    const documents = await this.db.q('SELECT d.*, f.original_name, f.mime_type FROM crm_documents d JOIN files f ON f.id=d.file_id WHERE d.booking_id=$1 ORDER BY d.id DESC', [b.id]);
    const login = await this.db.one(`SELECT u.id, u.last_login_at, u.must_change_password FROM users u JOIN roles r ON r.id=u.role_id WHERE u.login_phone=$1 AND r.key='customer'`, [phone10(b.phone)]);
    const requests = await this.db.q('SELECT * FROM crm_requests WHERE booking_id=$1 ORDER BY id DESC', [b.id]);
    return { schedule, documents, login, requests, due_now: schedule.filter((s: any) => ['due', 'overdue', 'part'].includes(s.state)).reduce((a: number, s: any) => a + s.balance, 0) };
  }
  @Perm('crm.bookings', 'crm.receipts') @Post('crm/bookings/:id/schedule') async rebuild(@Param('id') id: string, @Body() b: any, @User() u: AuthUser) {
    const bk = await this.booking(u, idParam(id)); const d = pick(b, { plan_id: { type: 'int', required: true } });
    if (!can(u, 'crm.leads.all') && !can(u, 'crm.receipts')) throw new ForbiddenException('Only a sales manager or Accounts can change the payment plan');
    return this.db.tx(async c => { await c.query('DELETE FROM crm_booking_schedule WHERE booking_id=$1', [bk.id]); await buildSchedule(c, { ...bk, plan_id: d.plan_id }, bk.project_id); await this.audit.log(u, 'crm.booking.plan', 'crm_booking', bk.id, d, null, c); return scheduleOf(c, bk.id); });
  }
  @Perm('crm.bookings', 'crm.receipts') @Post('crm/bookings/:id/documents') @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 10 << 20 } }))
  async doc(@Param('id') id: string, @UploadedFile() file: any, @Body() b: any, @User() u: AuthUser) {
    const bk = await this.booking(u, idParam(id)); const title = String(b?.title ?? '').trim().slice(0, 120) || 'Document';
    const f = await this.files.save(file, 'crm', null, u);
    const r = (await this.db.q('INSERT INTO crm_documents(booking_id, title, file_id, visible_to_buyer, uploaded_by) VALUES ($1,$2,$3,$4,$5) RETURNING *', [bk.id, title, f.id, b?.visible_to_buyer !== 'false', u.userId]))[0];
    if (b?.visible_to_buyer !== 'false') await this.notify.send(await this.daily.buyers(null, bk.phone), 'New document', `${title} is ready in your app`, 'crm', { type: 'crm_booking', id: bk.id });
    await this.audit.log(u, 'crm.document.add', 'crm_booking', bk.id, { title }); return r;
  }
  @Perm('crm.bookings') @Post('crm/bookings/:id/login') async buyerLogin(@Param('id') id: string, @Body() b: any, @User() u: AuthUser) {
    const bk = await this.booking(u, idParam(id));
    const r = await this.db.tx(c => ensureOutsideLogin(c, { phone: bk.phone, role: 'customer', reset: b?.reset === true }));
    await this.audit.log(u, 'crm.buyer_login', 'crm_booking', bk.id, { created: r.created, reset: !!r.temporary_password });
    return { ...r, whatsapp_text: r.temporary_password ? loginText(bk.buyer_name, r.login, r.temporary_password) : null, phone: phone10(bk.phone) };
  }

  /** Construction stage done at a project → instalments of that stage fall due for every buyer (15 days), with notifications. */
  @Perm('crm.inventory', 'crm.bookings', 'crm.receipts') @Get('crm/projects/:id/stages') async stages(@Param('id') id: string) {
    const pid = idParam(id);
    const used = await this.db.q(`SELECT COALESCE(s.trigger_stage, s.stage) stage, min(s.seq) seq, count(DISTINCT s.booking_id)::int bookings, COALESCE(sum(s.amount) FILTER (WHERE s.due_date IS NULL),0)::float pending_amount
      FROM crm_booking_schedule s JOIN crm_bookings b ON b.id=s.booking_id JOIN crm_units x ON x.id=b.unit_id WHERE x.project_id=$1 AND b.status='active' AND s.trigger='stage' GROUP BY 1 ORDER BY 2`, [pid]);
    const plans = (await this.db.q('SELECT stages FROM crm_payment_plans WHERE is_active')).flatMap((p: any) => p.stages.filter((s: any) => s.when === 'stage').map((s: any) => s.name));
    const done = await this.db.q(`SELECT d.stage, d.done_on, ${NAME_SQL('')} by_name FROM crm_stage_done d LEFT JOIN users u ON u.id=d.by_user LEFT JOIN employees e ON e.id=u.employee_id WHERE d.project_id=$1`, [pid]);
    const names = [...new Set([...used.map((x: any) => x.stage), ...plans])];
    return names.map(n => ({ stage: n, ...(used.find((x: any) => x.stage === n) ?? { bookings: 0, pending_amount: 0 }), done: done.find((x: any) => x.stage === n) ?? null }));
  }
  @Perm('crm.inventory.manage') @Post('crm/projects/:id/stage-done') async stageDone(@Param('id') id: string, @Body() b: any, @User() u: AuthUser) {
    const pid = idParam(id); const d = pick(b, { stage: { type: 'string', required: true }, due_in_days: { type: 'int', min: 0, max: 90 }, progress_pct: { type: 'int', min: 0, max: 100 } });
    const r = await this.db.tx(async c => {
      const ins = (await c.query(`INSERT INTO crm_stage_done(project_id, stage, done_on, by_user) VALUES ($1,$2,${IST_TODAY},$3) ON CONFLICT DO NOTHING RETURNING *`, [pid, d.stage, u.userId])).rows[0];
      if (!ins) throw new ConflictException('This stage is already marked done for this project');
      const rows = (await c.query(`UPDATE crm_booking_schedule s SET due_date=${IST_TODAY} + $3::int, demanded_at=now() FROM crm_bookings b, crm_units x
        WHERE b.id=s.booking_id AND x.id=b.unit_id AND x.project_id=$1 AND b.status='active' AND COALESCE(s.trigger_stage, s.stage)=$2 AND s.trigger='stage' AND s.due_date IS NULL RETURNING s.booking_id, s.amount::float, b.phone, b.buyer_name, b.owner_user_id`, [pid, d.stage, d.due_in_days ?? 15])).rows;
      if (d.progress_pct != null) await c.query('UPDATE projects SET progress_pct=GREATEST(progress_pct,$2) WHERE id=$1', [pid, d.progress_pct]);
      const pname = (await c.query('SELECT name FROM projects WHERE id=$1', [pid])).rows[0]?.name ?? '';
      await c.query('INSERT INTO crm_project_updates(project_id, text, created_by) VALUES ($1,$2,$3)', [pid, `${d.stage} completed at ${pname} 🎉`, u.userId]);
      for (const x of rows) await this.notify.send(await this.daily.buyers(c, x.phone), 'Construction update & payment due', `${d.stage} is complete at ${pname}. Instalment ₹${Math.round(x.amount).toLocaleString('en-IN')} is due in ${d.due_in_days ?? 15} days.`, 'crm', { type: 'crm_booking', id: x.booking_id }, c);
      const sellers = [...new Set(rows.map((x: any) => x.owner_user_id).filter(Boolean))] as number[];
      if (sellers.length) await this.notify.send(sellers, 'Demand raised', `${d.stage} – ${pname}: demand sent to your buyers`, 'crm', undefined, c);
      return { demands: rows.length, amount: rows.reduce((a: number, x: any) => a + x.amount, 0) };
    });
    await this.audit.log(u, 'crm.stage.done', 'project', pid, d); return r;
  }
  @Perm('crm.inventory', 'crm.bookings', 'crm.receipts') @Get('crm/projects/:id/updates') updates(@Param('id') id: string) {
    return this.db.q(`SELECT p.*, ${NAME_SQL('')} by_name FROM crm_project_updates p LEFT JOIN users u ON u.id=p.created_by LEFT JOIN employees e ON e.id=u.employee_id WHERE p.project_id=$1 ORDER BY p.id DESC LIMIT 50`, [idParam(id)]);
  }
  @Perm('crm.inventory.manage') @Post('crm/projects/:id/updates') @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 8 << 20 } }))
  async addUpdate(@Param('id') id: string, @UploadedFile() file: any, @Body() b: any, @User() u: AuthUser) {
    const pid = idParam(id); const text = String(b?.text ?? '').trim().slice(0, 1000); if (!text) throw new BadRequestException('Write the update');
    const f = file ? await this.files.save(file, 'crm', null, u) : null;
    const r = (await this.db.q('INSERT INTO crm_project_updates(project_id, text, photo_file_id, created_by) VALUES ($1,$2,$3,$4) RETURNING *', [pid, text, f?.id ?? null, u.userId]))[0];
    const buyers = await this.db.q(`SELECT DISTINCT u.id FROM crm_bookings b JOIN crm_units x ON x.id=b.unit_id JOIN users u ON u.login_phone=b.phone JOIN roles r ON r.id=u.role_id AND r.key='customer' WHERE x.project_id=$1 AND b.status='active'`, [pid]);
    await this.notify.send(buyers.map((x: any) => x.id), 'Construction update', text.slice(0, 140), 'crm', { type: 'crm_update', id: r.id });
    return r;
  }

  // help desk
  @Perm('crm.bookings', 'crm.receipts', 'crm.leads.all') @Get('crm/requests') async requests(@Query('status') st: string, @User() u: AuthUser) {
    const p: any[] = []; const w = [this.all(u) ? 'TRUE' : (p.push(u.userId), 'b.owner_user_id=$1')]; if (['open', 'replied', 'closed'].includes(st)) { p.push(st); w.push(`q.status=$${p.length}`); }
    return this.db.q(`SELECT q.*, b.buyer_name, b.phone, x.label unit, pr.name project FROM crm_requests q JOIN crm_bookings b ON b.id=q.booking_id JOIN crm_units x ON x.id=b.unit_id JOIN projects pr ON pr.id=x.project_id WHERE ${w.join(' AND ')} ORDER BY (q.status='open') DESC, q.id DESC LIMIT 300`, p);
  }
  @Perm('crm.bookings', 'crm.receipts', 'crm.leads.all') @Post('crm/requests/:id/reply') async reply(@Param('id') id: string, @Body() b: any, @User() u: AuthUser) {
    const d = pick(b, { reply: { type: 'text', required: true }, close: 'bool' });
    const q = await this.db.one('SELECT q.*, b.owner_user_id FROM crm_requests q JOIN crm_bookings b ON b.id=q.booking_id WHERE q.id=$1', [idParam(id)]); if (!q) throw new NotFoundException('Request not found');
    if (!this.all(u) && q.owner_user_id !== u.userId) throw new ForbiddenException('Not your buyer');
    await this.db.q('UPDATE crm_requests SET reply=$2, status=$3, replied_by=$4, replied_at=now() WHERE id=$1', [q.id, d.reply, d.close ? 'closed' : 'replied', u.userId]);
    if (q.user_id) await this.notify.send([q.user_id], 'Reply from Shree Deshik Infra', `${q.subject}: ${d.reply.slice(0, 120)}`, 'crm', { type: 'crm_request', id: q.id });
    return { ok: true };
  }

  // channel partners: login + commission payouts
  @Perm('crm.leads.all') @Post('crm/partners/:id/login') async partnerLogin(@Param('id') id: string, @Body() b: any, @User() u: AuthUser) {
    const p = await this.db.one('SELECT * FROM crm_partners WHERE id=$1', [idParam(id)]); if (!p) throw new NotFoundException('Partner not found');
    const phone = b?.phone ? String(b.phone) : p.phone; if (!phone) throw new BadRequestException('Add the partner\'s mobile number first');
    const r = await this.db.tx(async c => { if (b?.phone) await c.query('UPDATE crm_partners SET phone=$2 WHERE id=$1', [p.id, phone10(phone)]); return ensureOutsideLogin(c, { phone, role: 'channel_partner', partnerId: p.id, reset: b?.reset === true }); });
    await this.audit.log(u, 'crm.partner_login', 'crm_partner', p.id, { created: r.created });
    return { ...r, whatsapp_text: r.temporary_password ? loginText(p.contact_person || p.name, r.login, r.temporary_password) : null, phone: phone10(phone) };
  }
  @Perm('crm.leads.all', 'crm.receipts') @Get('crm/partners/:id/statement') async statement(@Param('id') id: string) {
    const pid = idParam(id);
    const bookings = await this.db.q(`SELECT b.id, b.buyer_name, b.booked_on, (b.price-b.discount)::float net, x.label unit, p.name project, round((CASE WHEN cp.commission_basis='collection' THEN LEAST(COALESCE((SELECT sum(amount) FROM crm_receipts r WHERE r.booking_id=b.id AND r.verified_at IS NOT NULL),0), b.price-b.discount) ELSE b.price-b.discount END)*cp.commission_pct/100, 2)::float commission, round((b.price-b.discount)*cp.commission_pct/100, 2)::float full_commission, cp.commission_basis,
      COALESCE((SELECT sum(amount) FROM crm_partner_payouts o WHERE o.booking_id=b.id AND o.partner_id=b.partner_id),0)::float paid, COALESCE((SELECT sum(amount) FROM crm_receipts r WHERE r.booking_id=b.id AND r.verified_at IS NOT NULL),0)::float received
      FROM crm_bookings b JOIN crm_partners cp ON cp.id=b.partner_id JOIN crm_units x ON x.id=b.unit_id JOIN projects p ON p.id=x.project_id WHERE b.partner_id=$1 AND b.status='active' ORDER BY b.booked_on DESC`, [pid]);
    const payouts = await this.db.q('SELECT o.*, o.amount::float FROM crm_partner_payouts o WHERE partner_id=$1 ORDER BY paid_on DESC', [pid]);
    const team = await teamEarnings(this.db.pool, pid);
    const login = await this.db.one(`SELECT u.id, u.login_phone, u.last_login_at FROM users u WHERE u.crm_partner_id=$1 AND u.is_active`, [pid]);
    return { bookings, payouts, login, team: { mode: team.settings.mode, rows: team.rows, earned: team.earned, paid: team.paid } };
  }
  @Perm('crm.leads.all', 'crm.receipts') @Post('crm/partners/:id/payouts') async payout(@Param('id') id: string, @Body() b: any, @User() u: AuthUser) {
    const pid = idParam(id); const d = pick(b, { booking_id: 'int', amount: { type: 'money', required: true, min: 1 }, paid_on: { type: 'date', required: true }, reference: 'string' });
    if (d.booking_id && !(await this.db.one('SELECT 1 FROM crm_bookings WHERE id=$1 AND partner_id=$2', [d.booking_id, pid]))) throw new BadRequestException('This booking is not from this partner');
    if (d.booking_id) { const e = await this.db.one(`SELECT round(CASE WHEN cp.commission_basis='collection' THEN LEAST(COALESCE((SELECT sum(amount) FROM crm_receipts r WHERE r.booking_id=b.id AND r.verified_at IS NOT NULL),0), b.price-b.discount) ELSE b.price-b.discount END * cp.commission_pct/100, 2)::float earned,
        COALESCE((SELECT sum(amount) FROM crm_partner_payouts o WHERE o.booking_id=b.id AND o.partner_id=b.partner_id),0)::float paid, cp.commission_basis FROM crm_bookings b JOIN crm_partners cp ON cp.id=b.partner_id WHERE b.id=$1`, [d.booking_id]);
      if (e && e.paid + d.amount > e.earned + 0.005) throw new BadRequestException(`Only ₹${Math.max(0, Math.round((e.earned - e.paid) * 100) / 100)} commission is eligible on this booking now${e.commission_basis === 'collection' ? ' (commission follows the money the buyer has paid)' : ''}`); }
    const r = (await this.db.q('INSERT INTO crm_partner_payouts(partner_id, booking_id, amount, paid_on, reference, created_by) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *', [pid, d.booking_id ?? null, d.amount, d.paid_on, d.reference ?? null, u.userId]))[0];
    const pu = await this.db.q('SELECT id FROM users WHERE crm_partner_id=$1 AND is_active', [pid]);
    await this.notify.send(pu.map((x: any) => x.id), 'Commission paid', `₹${Number(d.amount).toLocaleString('en-IN')} paid on ${d.paid_on}${d.reference ? ' · ' + d.reference : ''}`, 'crm');
    await this.audit.log(u, 'crm.partner_payout', 'crm_partner', pid, { amount: d.amount }); return r;
  }

  /** Accounts: every instalment that is due or late, across all bookings. */
  @Perm('crm.receipts', 'crm.leads.all') @Get('crm/dues') async dues() {
    const bs = await this.db.q(`SELECT b.id, b.buyer_name, b.phone, x.label unit, p.name project, b.pay_followup_at, b.price_pending_only, (SELECT f.note FROM crm_booking_followups f WHERE f.booking_id=b.id ORDER BY f.at DESC LIMIT 1) last_note, (SELECT count(*)::int FROM crm_bookings o WHERE o.status='active' AND o.phone=b.phone) units_of_buyer FROM crm_bookings b JOIN crm_units x ON x.id=b.unit_id JOIN projects p ON p.id=x.project_id WHERE b.status='active' AND EXISTS (SELECT 1 FROM crm_booking_schedule s WHERE s.booking_id=b.id AND s.due_date <= ${IST_TODAY} + 7)`);
    const out: any[] = [];
    for (const b of bs) for (const s of await scheduleOf(this.db.pool, b.id)) if (['due', 'overdue', 'part'].includes(s.state) || (s.state === 'upcoming' && s.due_date)) out.push({ ...b, schedule_id: s.id, stage: s.stage, amount: s.amount, balance: s.balance, due_date: s.due_date, state: s.state, late_days: s.late_days });
    return out.sort((a, b) => b.late_days - a.late_days || String(a.due_date).localeCompare(String(b.due_date)));
  }
  @Perm('crm.receipts', 'crm.leads.all') @Post('crm/jobs/daily') runDaily() { return this.daily.run(); }
}

/** What channel partners and customers see after logging in with their mobile number. */
@Controller()
export class PortalController {
  constructor(private db: Db, private core: CrmCore, private notify: Notify) {}
  private async partner(u: AuthUser) { const r = await this.db.one('SELECT p.* FROM users u JOIN crm_partners p ON p.id=u.crm_partner_id WHERE u.id=$1 AND p.is_active', [u.userId]); if (!r) throw new ForbiddenException('This login is not linked to an active channel partner'); return r; }
  private async phone(u: AuthUser) { const r = await this.db.one('SELECT login_phone FROM users WHERE id=$1', [u.userId]); if (!r?.login_phone) throw new ForbiddenException('This login has no mobile number'); return r.login_phone as string; }

  @Perm('partner.portal') @Get('partner/me') async pme(@User() u: AuthUser) {
    const p = await this.partner(u);
    const leads = await this.db.one(`SELECT count(*)::int total, count(*) FILTER (WHERE status NOT IN ('booked','lost'))::int open, count(*) FILTER (WHERE status IN ('visit_done','negotiation'))::int visited, count(*) FILTER (WHERE status='booked')::int booked FROM crm_leads WHERE partner_id=$1`, [p.id]);
    const money = await this.db.one(`SELECT count(*)::int bookings, COALESCE(sum((CASE WHEN cp.commission_basis='collection' THEN LEAST(COALESCE((SELECT sum(amount) FROM crm_receipts r WHERE r.booking_id=b.id AND r.verified_at IS NOT NULL),0), b.price-b.discount) ELSE b.price-b.discount END)*$2/100),0)::float earned, COALESCE(sum((b.price-b.discount)*$2/100),0)::float on_full_payment, COALESCE(sum(b.price-b.discount),0)::float sales FROM crm_bookings b JOIN crm_partners cp ON cp.id=b.partner_id WHERE b.partner_id=$1 AND b.status='active'`, [p.id, p.commission_pct]);
    const paid = await this.db.one(`SELECT COALESCE(sum(amount) FILTER (WHERE kind='own'),0)::float paid, COALESCE(sum(amount) FILTER (WHERE kind='team'),0)::float team_paid FROM crm_partner_payouts WHERE partner_id=$1`, [p.id]);
    const team = await teamEarnings(this.db.pool, p.id);
    return { team: { mode: team.settings.mode, earned: team.earned, paid: paid.team_paid, due: Math.max(0, r2t(team.earned - paid.team_paid)) }, partner: { id: p.id, name: p.name, contact_person: p.contact_person, phone: p.phone, rera_no: p.rera_no, commission_pct: Number(p.commission_pct), commission_basis: p.commission_basis }, leads, ...money, paid: paid.paid, due: Math.max(0, money.earned - paid.paid) };
  }
  @Perm('partner.portal') @Get('partner/leads') async pleads(@User() u: AuthUser) {
    const p = await this.partner(u);
    return this.db.q(`SELECT l.id, l.name, l.phone, l.status, l.created_at, l.budget::float, pr.name project, (SELECT max(v.visit_at) FROM crm_visits v WHERE v.lead_id=l.id) last_visit,
      (SELECT x.label FROM crm_bookings b JOIN crm_units x ON x.id=b.unit_id WHERE b.lead_id=l.id AND b.status='active' LIMIT 1) booked_unit FROM crm_leads l LEFT JOIN projects pr ON pr.id=l.project_id WHERE l.partner_id=$1 ORDER BY l.id DESC`, [p.id]);
  }
  @Perm('partner.portal') @Post('partner/leads') async paddLead(@Body() b: any, @User() u: AuthUser) {
    const p = await this.partner(u);
    const d = pick(b, { name: { type: 'string', required: true, maxLen: 120 }, phone: { type: 'string', required: true }, project_id: 'int', budget: { type: 'money', min: 0 }, note: 'text' });
    if (phone10(d.phone).length !== 10) throw new BadRequestException('Mobile number must have 10 digits');
    if (await this.db.one('SELECT 1 FROM crm_leads WHERE phone10=$1', [phone10(d.phone)])) throw new ConflictException('This customer is already registered with Shree Deshik Infra – please call the sales team');
    const r = await this.core.capture({ name: d.name, phone: d.phone, project_id: d.project_id ?? null, budget: d.budget ?? null, note: d.note ?? null, source: 'Channel partner', partner_id: p.id, created_by: u.userId });
    return { id: r.lead.id, name: r.lead.name, status: r.lead.status };
  }
  @Perm('partner.portal') @Get('partner/inventory') async pinv(@User() u: AuthUser) {
    const pt: any = await this.partner(u); const allow: number[] | null = pt?.project_ids?.length ? pt.project_ids.map(Number) : null;
    const projects = await this.db.q(`SELECT p.id, p.name, p.location, p.crm_type, p.progress_pct, count(x.id) FILTER (WHERE x.status='available')::int available, count(x.id)::int total, min(x.rate) FILTER (WHERE x.status='available')::float price_from
      FROM projects p JOIN crm_units x ON x.project_id=p.id WHERE p.for_sale AND ($1::int[] IS NULL OR p.id = ANY($1)) GROUP BY p.id ORDER BY p.name`, [allow]);
    const units = await this.db.q(`SELECT x.id, x.project_id, x.label, x.config, x.area_sqft::float, x.rate::float, x.facing, x.floor, CASE WHEN x.status IN ('available','hold') THEN x.status ELSE 'sold' END status FROM crm_units x JOIN projects p ON p.id=x.project_id WHERE p.for_sale AND ($1::int[] IS NULL OR p.id = ANY($1)) ORDER BY x.project_id, x.floor NULLS FIRST, length(x.label), x.label`, [allow]);
    return { projects, units };
  }
  @Perm('partner.portal') @Get('partner/bookings') async pbook(@User() u: AuthUser) {
    const p = await this.partner(u);
    const rows = await this.db.q(`SELECT b.id, b.buyer_name, b.booked_on, x.label unit, pr.name project, (b.price-b.discount)::float net, round((CASE WHEN cp.commission_basis='collection' THEN LEAST(COALESCE((SELECT sum(amount) FROM crm_receipts r WHERE r.booking_id=b.id AND r.verified_at IS NOT NULL),0), b.price-b.discount) ELSE b.price-b.discount END)*$2/100,2)::float commission, COALESCE((SELECT sum(amount) FROM crm_receipts r WHERE r.booking_id=b.id AND r.verified_at IS NOT NULL),0)::float received,
      COALESCE((SELECT sum(amount) FROM crm_partner_payouts o WHERE o.booking_id=b.id AND o.partner_id=b.partner_id),0)::float paid FROM crm_bookings b JOIN crm_partners cp ON cp.id=b.partner_id JOIN crm_units x ON x.id=b.unit_id JOIN projects pr ON pr.id=x.project_id WHERE b.partner_id=$1 AND b.status='active' ORDER BY b.booked_on DESC`, [p.id, p.commission_pct]);
    const payouts = await this.db.q('SELECT amount::float, paid_on, reference, booking_id, kind FROM crm_partner_payouts WHERE partner_id=$1 ORDER BY paid_on DESC', [p.id]);
    return { bookings: rows, payouts };
  }

  @Perm('customer.portal') @Get('customer/me') async cme(@User() u: AuthUser) {
    const ph = await this.phone(u);
    const bookings = await this.db.q(`SELECT b.id, b.buyer_name, b.booked_on, b.plan, (b.price-b.discount)::float net, b.price::float, b.discount::float, b.loan_bank, b.loan_status, x.label unit, x.config, x.area_sqft::float, x.facing,
      p.id project_id, p.name project, p.location, p.progress_pct, ${NAME_SQL('o')} sales_person, oe.phone sales_phone
      FROM crm_bookings b JOIN crm_units x ON x.id=b.unit_id JOIN projects p ON p.id=x.project_id LEFT JOIN users ou ON ou.id=b.owner_user_id LEFT JOIN employees oe ON oe.id=ou.employee_id WHERE b.phone=$1 AND b.status='active' ORDER BY b.id`, [ph]);
    const out = [];
    for (const b of bookings) {
      const schedule = await scheduleOf(this.db.pool, b.id);
      const receipts = await this.db.q('SELECT receipt_no, paid_on, amount::float, mode, reference, verified_at IS NOT NULL verified FROM crm_receipts WHERE booking_id=$1 ORDER BY paid_on, id', [b.id]);
      const documents = await this.db.q('SELECT d.id, d.title, d.file_id, d.created_at, f.mime_type FROM crm_documents d JOIN files f ON f.id=d.file_id WHERE d.booking_id=$1 AND d.visible_to_buyer ORDER BY d.id DESC', [b.id]);
      const updates = await this.db.q('SELECT id, text, photo_file_id, created_at FROM crm_project_updates WHERE project_id=$1 ORDER BY id DESC LIMIT 20', [b.project_id]);
      const requests = await this.db.q('SELECT id, subject, message, status, reply, created_at, replied_at FROM crm_requests WHERE booking_id=$1 ORDER BY id DESC', [b.id]);
      const received = verifiedSum(receipts);
      const cost_sheet = await costSheet(this.db.pool, b.id);
      out.push({ ...b, cost_sheet, received, balance: b.net - received, due_now: schedule.filter((s: any) => ['due', 'overdue', 'part'].includes(s.state)).reduce((a: number, s: any) => a + s.balance, 0), next: schedule.find((s: any) => s.state !== 'paid') ?? null, schedule, receipts, documents, updates, requests });
    }
    return { phone: ph, bookings: out };
  }
  @Perm('customer.portal') @Post('customer/requests') async creq(@Body() b: any, @User() u: AuthUser) {
    const ph = await this.phone(u); const d = pick(b, { booking_id: { type: 'int', required: true }, subject: { type: 'string', required: true, maxLen: 120 }, message: { type: 'text', required: true } });
    const bk = await this.db.one(`SELECT * FROM crm_bookings WHERE id=$1 AND phone=$2 AND status='active'`, [d.booking_id, ph]); if (!bk) throw new ForbiddenException('Not your booking');
    const r = (await this.db.q('INSERT INTO crm_requests(booking_id, user_id, subject, message) VALUES ($1,$2,$3,$4) RETURNING *', [bk.id, u.userId, d.subject, d.message]))[0];
    const to = [bk.owner_user_id, ...(await this.core.managers())].filter(Boolean) as number[];
    await this.notify.send(to, 'Buyer request', `${bk.buyer_name}: ${d.subject}`, 'crm', { type: 'crm_request', id: r.id });
    return r;
  }
}

