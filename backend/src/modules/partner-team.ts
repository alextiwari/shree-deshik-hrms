import { BadRequestException, Body, ConflictException, Controller, ForbiddenException, Get, NotFoundException, Param, Post, Put } from '@nestjs/common';
import { Db, Q } from '../core/db';
import { Audit } from '../core/audit';
import { Notify } from '../core/notify';
import { AuthUser, Perm, User } from '../core/auth';
import { idParam, pick } from '../core/validate';

/**
 * Associates under associates (sponsor line) – team commission.
 *  • off (default): each associate earns only his own % on his own bookings (as before).
 *  • differential: on a booking by someone in his team, an associate earns his own % minus the highest % of the people
 *    between him and the seller (e.g. CP 3%, his sub-broker 2% → CP earns 1% on the sub-broker's sale).
 *  • levels: a fixed % per level below him (level 1 = his direct sub-brokers, level 2 = theirs …).
 * The base is the same as for own bookings: deal value, or the money the buyer has paid if his basis is "collection".
 * Sub-brokers can be added by staff, or requested by the associate in his app (inactive until a sales manager approves).
 */
export const TEAM_KEY = 'crm.team_commission';
export type TeamSettings = { mode: 'off' | 'differential' | 'levels'; levels: number[] };
const r2 = (n: number) => Math.round(n * 100) / 100;

export async function teamSettings(c: Q): Promise<TeamSettings> {
  const r = (await c.query('SELECT value FROM system_settings WHERE key=$1', [TEAM_KEY])).rows[0]?.value ?? {};
  return { mode: ['differential', 'levels'].includes(r.mode) ? r.mode : 'off', levels: Array.isArray(r.levels) ? r.levels.map(Number).filter((x: number) => x >= 0).slice(0, 10) : [] };
}

/** Team commission of one associate, booking by booking (no buyer phone numbers). */
export async function teamEarnings(c: Q, partnerId: number, bookingId?: number) {
  const s = await teamSettings(c); if (s.mode === 'off') return { settings: s, rows: [] as any[], earned: 0, paid: 0 };
  const all = (await c.query('SELECT id, name, sponsor_id, commission_pct::float pct, commission_basis FROM crm_partners')).rows;
  const by = new Map<number, any>(all.map((p: any) => [p.id, p])); const me = by.get(partnerId); if (!me) return { settings: s, rows: [], earned: 0, paid: 0 };
  // the chain from a seller up to me: [seller, his sponsor, …] (stops at me; null if I am not above him)
  const chain = (id: number) => { const out: any[] = []; let cur = by.get(id); const seen = new Set<number>();
    while (cur && !seen.has(cur.id)) { if (cur.id === partnerId) return out; seen.add(cur.id); out.push(cur); cur = cur.sponsor_id ? by.get(cur.sponsor_id) : null; } return null; };
  const team = all.filter((p: any) => p.id !== partnerId && chain(p.id)).map((p: any) => p.id); if (!team.length) return { settings: s, rows: [], earned: 0, paid: 0 };
  const bks = (await c.query(`SELECT b.id, b.partner_id, b.booked_on, (b.price-b.discount)::float net, x.label unit, p.name project,
      COALESCE((SELECT sum(amount) FROM crm_receipts r WHERE r.booking_id=b.id AND r.verified_at IS NOT NULL),0)::float received,
      COALESCE((SELECT sum(amount) FROM crm_partner_payouts o WHERE o.booking_id=b.id AND o.partner_id=$2),0)::float paid
    FROM crm_bookings b JOIN crm_units x ON x.id=b.unit_id JOIN projects p ON p.id=x.project_id WHERE b.partner_id = ANY($1::int[]) AND b.status='active' ${bookingId ? 'AND b.id=$3' : ''} ORDER BY b.booked_on DESC`,
    bookingId ? [team, partnerId, bookingId] : [team, partnerId])).rows;
  const rows = bks.map((b: any) => {
    const ch = chain(b.partner_id) as any[]; const level = ch.length;
    const pct = s.mode === 'levels' ? (s.levels[level - 1] ?? 0) : Math.max(0, r2(me.pct - Math.max(...ch.map(x => x.pct))));
    const base = me.commission_basis === 'collection' ? Math.min(b.received, b.net) : b.net;
    return { booking_id: b.id, project: b.project, unit: b.unit, booked_on: b.booked_on, net: b.net, received: b.received, seller: by.get(b.partner_id)?.name, level, via: ch.slice(1).map(x => x.name), pct, earned: r2(base * pct / 100), paid: b.paid };
  });
  return { settings: s, rows, earned: r2(rows.reduce((a, x) => a + x.earned, 0)), paid: r2(rows.reduce((a, x) => a + x.paid, 0)) };
}

@Controller()
export class PartnerTeamController {
  constructor(private db: Db, private audit: Audit, private notify: Notify) {}

  @Perm('crm.leads.all', 'crm.receipts', 'settings.manage') @Get('crm/settings/team-commission') get() { return teamSettings(this.db.pool); }
  @Perm('crm.leads.all', 'settings.manage') @Put('crm/settings/team-commission') async put(@Body() b: any, @User() u: AuthUser) {
    const mode = ['off', 'differential', 'levels'].includes(b?.mode) ? b.mode : null; if (!mode) throw new BadRequestException('Choose how team commission works');
    const levels = Array.isArray(b?.levels) ? b.levels.slice(0, 10).map((x: any) => Number(x)) : [];
    if (levels.some((x: number) => !(x >= 0 && x <= 10))) throw new BadRequestException('Each level must be 0–10 %');
    if (mode === 'levels' && !levels.some((x: number) => x > 0)) throw new BadRequestException('Enter the % for at least level 1');
    const v = { mode, levels }; const old = await teamSettings(this.db.pool);
    await this.db.q('INSERT INTO system_settings(key, value) VALUES ($1,$2) ON CONFLICT (key) DO UPDATE SET value=$2', [TEAM_KEY, v]);
    await this.audit.log(u, 'crm.team_commission.settings', 'system_settings', TEAM_KEY, old, v); return v;
  }
  /** Staff: one associate's team commission (with what was paid). */
  @Perm('crm.leads.all', 'crm.receipts') @Get('crm/partners/:id/team') async team(@Param('id') id: string) {
    const pid = idParam(id); if (!(await this.db.one('SELECT 1 FROM crm_partners WHERE id=$1', [pid]))) throw new NotFoundException('Associate not found');
    const subs = await this.db.q(`SELECT id, name, contact_person, phone, commission_pct::float, is_active, requested_at FROM crm_partners WHERE sponsor_id=$1 ORDER BY is_active DESC, name`, [pid]);
    return { ...(await teamEarnings(this.db.pool, pid)), direct: subs };
  }
  /** Staff: pay team commission on a team booking (never more than earned). */
  @Perm('crm.leads.all', 'crm.receipts') @Post('crm/partners/:id/team-payouts') async pay(@Param('id') id: string, @Body() b: any, @User() u: AuthUser) {
    const pid = idParam(id); const d = pick(b, { booking_id: { type: 'int', required: true }, amount: { type: 'money', required: true, min: 1 }, paid_on: { type: 'date', required: true }, reference: 'string' });
    const r = await this.db.tx(async c => {
      await c.query('SELECT 1 FROM crm_partners WHERE id=$1 FOR UPDATE', [pid]);
      const t = await teamEarnings(c, pid, d.booking_id); const row = t.rows[0];
      if (!row) throw new BadRequestException(t.settings.mode === 'off' ? 'Team commission is off – turn it on in Associate tree first' : 'This booking is not from this associate\'s team');
      if (row.paid + d.amount > row.earned + 0.005) throw new BadRequestException(`Only ₹${Math.max(0, r2(row.earned - row.paid)).toLocaleString('en-IN')} team commission is eligible on this booking now`);
      return (await c.query(`INSERT INTO crm_partner_payouts(partner_id, booking_id, amount, paid_on, reference, created_by, kind) VALUES ($1,$2,$3,$4,$5,$6,'team') RETURNING *`, [pid, d.booking_id, d.amount, d.paid_on, d.reference ?? null, u.userId])).rows[0];
    });
    const pu = await this.db.q('SELECT id FROM users WHERE crm_partner_id=$1 AND is_active', [pid]);
    await this.notify.send(pu.map((x: any) => x.id), 'Team commission paid', `₹${Number(d.amount).toLocaleString('en-IN')} paid on ${d.paid_on}${d.reference ? ' · ' + d.reference : ''}`, 'crm');
    await this.audit.log(u, 'crm.partner_team_payout', 'crm_partner', pid, null, { amount: d.amount, booking_id: d.booking_id }); return r;
  }

  // ---------------------------------------------------------------- the associate's own app
  private async me(u: AuthUser) { const r = await this.db.one('SELECT p.* FROM users u JOIN crm_partners p ON p.id=u.crm_partner_id WHERE u.id=$1 AND p.is_active', [u.userId]); if (!r) throw new ForbiddenException('This login is not linked to an active channel partner'); return r; }
  @Perm('partner.portal') @Get('partner/team') async myTeam(@User() u: AuthUser) {
    const p = await this.me(u); const t = await teamEarnings(this.db.pool, p.id);
    const subs = await this.db.q(`SELECT id, name, contact_person, is_active, requested_at, (SELECT count(*)::int FROM crm_bookings b WHERE b.partner_id=cp.id AND b.status='active') bookings FROM crm_partners cp WHERE sponsor_id=$1 ORDER BY is_active DESC, name`, [p.id]);
    return { mode: t.settings.mode, direct: subs, bookings: t.rows, earned: t.earned, paid: t.paid };
  }
  /** The associate asks to add a sub-broker under him; a sales manager sets the commission and turns him on. */
  @Perm('partner.portal') @Post('partner/team') async request(@Body() b: any, @User() u: AuthUser) {
    const p = await this.me(u); const d = pick(b, { name: { type: 'string', required: true, maxLen: 120 }, contact_person: { type: 'string', maxLen: 120 }, phone: { type: 'string', required: true }, email: 'email', rera_no: { type: 'string', maxLen: 60 } });
    const ph = String(d.phone).replace(/\D/g, '').slice(-10); if (ph.length !== 10) throw new BadRequestException('Mobile number must have 10 digits');
    if (await this.db.one(`SELECT 1 FROM crm_partners WHERE right(regexp_replace(COALESCE(phone,''),'\\D','','g'),10)=$1`, [ph])) throw new ConflictException('This mobile number is already registered as an associate');
    if ((await this.db.one(`SELECT count(*)::int n FROM crm_partners WHERE requested_by_partner_id=$1 AND NOT is_active`, [p.id])).n >= 20) throw new BadRequestException('You already have 20 requests waiting – ask the sales team to approve them first');
    const r = await this.db.one(`INSERT INTO crm_partners(name, contact_person, phone, email, rera_no, commission_pct, commission_basis, sponsor_id, is_active, requested_by_partner_id, requested_at)
      VALUES ($1,$2,$3,$4,$5,0,$6,$7,false,$7,now()) RETURNING id, name, is_active`, [d.name, d.contact_person ?? null, ph, d.email ?? null, d.rera_no ?? null, p.commission_basis ?? 'collection', p.id]);
    const mgr = await this.db.q(`SELECT DISTINCT u.id FROM users u JOIN roles r ON r.id=u.role_id WHERE u.is_active AND ('*' = ANY(r.permissions) OR 'crm.leads.all' = ANY(r.permissions))`);
    await this.notify.send(mgr.map((x: any) => x.id), 'New sub-broker request', `${p.name} wants to add ${d.name} under him – set the commission and turn on in Associates`, 'crm');
    await this.audit.log(u, 'crm.partner.subbroker_request', 'crm_partner', r.id, null, { sponsor: p.id }); return r;
  }
}
