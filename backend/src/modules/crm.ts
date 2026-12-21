import { diff, unitHist } from './inventory';
import { waItems, waShare } from './crm-plan';
import { applyCharges, costSheet } from './crm-charges';
import { priceChange } from './crm-lib';
import { cleanPayments, cleanStages, writeCustomSchedule } from './booking-edit';
import { BadRequestException, Body, ConflictException, Controller, ForbiddenException, Get, Headers, Injectable, Logger, NotFoundException, OnModuleDestroy, OnModuleInit, Param, Patch, Post, Put, Query, Req, Res, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import ExcelJS from 'exceljs';
import crypto from 'node:crypto';
import { Db, Q } from '../core/db';
import { Audit } from '../core/audit';
import { Notify } from '../core/notify';
import { encrypt, decrypt } from '../core/crypto';
import { AuthUser, Perm, Public, User, can } from '../core/auth';
import { guardRow, guardRows, dropHidden, fieldRights } from '../core/fields';
import { idParam, pick } from '../core/validate';
import { buildSchedule, ensureOutsideLogin, loginText, verifiedSum, pendingSum } from './crm-lib';

/**
 * Sales CRM (Pre-sales → Sales → Post-sales) inside SDI HRMS.
 *  Leads (with duplicate check on the mobile number, AI-style score, auto-assignment), follow-ups, site visits, telecalling queue,
 *  projects & units (inventory, hold / block), bookings with payment receipts, channel partners.
 *  Leads arrive automatically from the website form, Facebook / Instagram Lead Ads and WhatsApp (Meta Cloud API webhooks), and from Excel.
 *  Visibility: crm.leads.all sees every lead; crm.leads.own sees only leads assigned to him / her.
 */
export const LEAD_STATUSES = ['new', 'very_interested', 'warm', 'cold', 'in_followup', 'ready_to_visit', 'visit_done', 'negotiation', 'booked', 'lost'] as const;
const pickUnitRow = (x: any) => Object.fromEntries(['label', 'category', 'config', 'block', 'floor', 'area_sqft', 'carpet_sqft', 'saleable_sqft', 'rate', 'facing', 'status', 'note'].map(k => [k, x?.[k] ?? null]));
export const VISIT_STATUSES = ['scheduled', 'done_good', 'warm', 'cold', 'not_interested', 'cancelled'] as const;
export const SOURCES = ['Facebook', 'Instagram', 'WhatsApp', 'Website', 'Google Ads', '99acres', 'MagicBricks', 'Housing.com', 'NoBroker', 'Square Yards', 'PropTiger', 'JustDial', 'Google My Business', 'YouTube', 'LinkedIn', 'Property expo', 'Newspaper', 'SMS', 'Email', 'Reference', 'Walk-in', 'Telecalling', 'Channel partner', 'Hoarding', 'Other'];
const CALL_OUTCOMES = ['connected', 'interested', 'callback', 'not_reachable', 'not_interested', 'wrong_number'] as const;
const UNIT_STATUSES = ['available', 'hold', 'booked', 'sold', 'blocked'] as const;
import { PAY_MODES, PAYER_TYPES, cleanPayDetails, insertReceipt } from './payments';
import { SheetSpec, sendSheet, sheetApply, sheetPreview, sheetXlsx } from '../core/sheet-sync';
const PTYPES = ['plot', 'row_house', 'apartment', 'farm_land', 'commercial', 'mixed', 'industrial'] as const;
const SKEY = 'crm_sources';

const phone10 = (p: any) => String(p ?? '').replace(/\D/g, '').slice(-10);
const NAME_SQL = (a: string) => `COALESCE(NULLIF(trim(${a}e.first_name || ' ' || COALESCE(${a}e.last_name,'')),''), ${a}u.email)`;

/** Simple, explainable lead score 5–99: status + source quality + freshness + follow-up discipline + engagement. */
export function leadScore(l: { status: string; source?: string | null; created_at?: any; next_followup_at?: any; activities?: number; visits?: number }) {
  if (l.status === 'booked') return 99; if (l.status === 'lost') return 5;
  let s = ({ new: 45, very_interested: 78, warm: 60, cold: 22, in_followup: 55, ready_to_visit: 80, visit_done: 84, negotiation: 90 } as any)[l.status] ?? 40;
  s += ({ Reference: 8, 'Walk-in': 8, 'Channel partner': 5, Website: 3, WhatsApp: 4, '99acres': 2, MagicBricks: 2, 'Housing.com': 2, Facebook: -3, Instagram: -4, Telecalling: -2 } as any)[l.source ?? ''] ?? 0;
  const age = l.created_at ? (Date.now() - new Date(l.created_at).getTime()) / 864e5 : 0; if (age > 60) s -= 10; else if (age > 30) s -= 5;
  if (l.next_followup_at && new Date(l.next_followup_at).getTime() < Date.now() - 864e5) s -= 6;
  s += Math.min(6, (l.activities ?? 0) * 2) + Math.min(6, (l.visits ?? 0) * 3);
  return Math.max(5, Math.min(97, Math.round(s)));
}

@Injectable()
export class CrmCore implements OnModuleInit, OnModuleDestroy {
  private timer: NodeJS.Timeout | null = null; private log = new Logger('CRM');
  constructor(private db: Db, private notify: Notify) {}
  onModuleInit() { if (process.env.NODE_ENV !== 'test') this.timer = setInterval(() => this.tick().catch(e => this.log.warn(String(e))), 60_000); }
  onModuleDestroy() { if (this.timer) clearInterval(this.timer); }

  /** Users who sell: anyone whose main role or extra roles give crm.leads.own (not the owners / admins). */
  async sellers(c?: Q): Promise<{ id: number; name: string; all: boolean }[]> {
    const r = await (c ?? this.db.pool).query(`SELECT u.id, ${NAME_SQL('')} name, r.key role,
        (r.permissions || COALESCE((SELECT array_agg(x) FROM user_extra_roles ur JOIN roles r2 ON r2.id=ur.role_id, unnest(r2.permissions) x WHERE ur.user_id=u.id),'{}')
          || COALESCE((SELECT array_agg(p.permission) FROM user_permissions p WHERE p.user_id=u.id AND p.mode='grant' AND (p.expires_at IS NULL OR p.expires_at > now()) AND (p.starts_at IS NULL OR p.starts_at <= now())),'{}')) perms
      FROM users u JOIN roles r ON r.id=u.role_id LEFT JOIN employees e ON e.id=u.employee_id WHERE u.is_active ORDER BY name`);
    return r.rows.filter((x: any) => x.perms.includes('crm.leads.own') || x.perms.includes('crm.leads.all') || (x.perms.includes('*') && x.role !== 'super_admin'))
      .map((x: any) => ({ id: x.id, name: x.name, all: x.perms.includes('*') || x.perms.includes('crm.leads.all'), role: x.role }))
      .filter((x: any) => !['founder', 'director', 'admin', 'super_admin'].includes(x.role));
  }
  /** Round-robin: the seller with the fewest leads received in the last 7 days. */
  async nextOwner(c?: Q): Promise<number | null> {
    const s = (await this.sellers(c)).filter(x => !x.all); let pool = s.length ? s : await this.sellers(c); if (!pool.length) return null;
    const cnt = await (c ?? this.db.pool).query(`SELECT owner_user_id, count(*)::int n FROM crm_leads WHERE created_at > now() - interval '7 days' GROUP BY owner_user_id`);
    const m = new Map(cnt.rows.map((r: any) => [r.owner_user_id, r.n]));
    // configurable active-lead limit: a seller who already holds that many open leads gets no new automatic lead (managers then assign by hand)
    const lim = Number((await (c ?? this.db.pool).query(`SELECT value->>'active_lead_limit' l FROM system_settings WHERE key='crm_sources'`)).rows[0]?.l ?? 0);
    if (lim > 0) { const open = new Map((await (c ?? this.db.pool).query(`SELECT owner_user_id, count(*)::int n FROM crm_leads WHERE status NOT IN ('booked','lost') GROUP BY owner_user_id`)).rows.map((r: any) => [r.owner_user_id, r.n]));
      pool = pool.filter(x => ((open.get(x.id) as number) ?? 0) < lim); if (!pool.length) return null; }
    return pool.sort((a, b) => ((m.get(a.id) as number) ?? 0) - ((m.get(b.id) as number) ?? 0) || a.id - b.id)[0].id;
  }
  async managers(c?: Q) { return (await this.sellers(c)).filter(x => x.all).map(x => x.id); }

  /** Create a lead from any channel. Returns { lead, duplicate } – a known mobile number never creates a second lead. */
  async capture(d: { name?: string | null; phone: string; email?: string | null; city?: string | null; source: string; project_id?: number | null; project_name?: string | null; budget?: number | null; interest?: string | null; note?: string | null; external_ref?: string | null; owner_user_id?: number | null; partner_id?: number | null; created_by?: number | null; quiet_duplicate?: boolean; campaign_id?: number | null; placement_id?: number | null }) {
    const p10 = phone10(d.phone); if (p10.length !== 10) throw new BadRequestException('A 10-digit mobile number is needed');
    return this.db.tx(async c => {
      if (d.external_ref) { const x = (await c.query('SELECT * FROM crm_leads WHERE external_ref=$1', [d.external_ref])).rows[0]; if (x) return { lead: x, duplicate: true }; }
      const ex = (await c.query('SELECT * FROM crm_leads WHERE phone10=$1', [p10])).rows[0];
      if (ex) {
        await c.query(`INSERT INTO crm_activities(lead_id, kind, text, by_user) VALUES ($1,'note',$2,$3)`, [ex.id, `Enquired again via ${d.source}${d.note ? ': ' + d.note.slice(0, 400) : ''}`, d.created_by ?? null]);
        await c.query('UPDATE crm_leads SET last_activity_at=now() WHERE id=$1', [ex.id]);
        await c.query('INSERT INTO crm_lead_touches(lead_id, source, campaign_id, placement_id, ref) VALUES ($1,$2,$3,$4,$5)', [ex.id, d.source, d.campaign_id ?? null, d.placement_id ?? null, d.external_ref ?? null]);
        if (ex.owner_user_id && !d.quiet_duplicate) await this.notify.send([ex.owner_user_id], 'Lead enquired again', `${ex.name} (${ex.phone}) contacted again via ${d.source}`, 'crm', { type: 'crm_lead', id: ex.id }, c);
        return { lead: ex, duplicate: true };
      }
      let project = d.project_id ?? null;
      if (!project && d.project_name) project = (await c.query(`SELECT id FROM projects WHERE lower(name) LIKE '%' || lower($1) || '%' ORDER BY for_sale DESC LIMIT 1`, [d.project_name.slice(0, 60)])).rows[0]?.id ?? null;
      const auto = (await c.query(`SELECT value->>'auto_assign' a FROM system_settings WHERE key='crm_sources'`)).rows[0]?.a !== 'false';
      const owner = d.owner_user_id ?? (auto ? await this.nextOwner(c) : null);
      const status = 'new';
      const lead = (await c.query(`INSERT INTO crm_leads(name, phone, email, city, project_id, source, status, budget, interest, owner_user_id, partner_id, next_followup_at, score, created_by, external_ref, campaign_id, placement_id)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11, now() + interval '15 minutes', $12, $13, $14, $15, $16) RETURNING *`,
        [(d.name || 'Enquiry ' + p10.slice(-4)).slice(0, 120), p10, d.email ?? null, d.city ?? null, project, d.source, status, d.budget ?? null, d.interest ?? null, owner, d.partner_id ?? null, leadScore({ status, source: d.source }), d.created_by ?? null, d.external_ref ?? null, d.campaign_id ?? null, d.placement_id ?? null])).rows[0];
      await c.query('INSERT INTO crm_lead_touches(lead_id, source, campaign_id, placement_id, ref, first) VALUES ($1,$2,$3,$4,$5,true)', [lead.id, d.source, d.campaign_id ?? null, d.placement_id ?? null, d.external_ref ?? null]);
      await c.query(`INSERT INTO crm_activities(lead_id, kind, text, by_user) VALUES ($1,'created',$2,$3)`, [lead.id, `Lead from ${d.source}${d.note ? ' – ' + d.note.slice(0, 400) : ''}`, d.created_by ?? null]);
      const to = [owner, ...(await this.managers(c))].filter(Boolean) as number[];
      if (!d.created_by || d.created_by !== owner) await this.notify.send(to, `New lead – ${d.source}`, `${lead.name} · ${p10}${d.note ? ' · ' + d.note.slice(0, 80) : ''}. Call within 15 minutes.`, 'crm', { type: 'crm_lead', id: lead.id }, c);
      return { lead, duplicate: false };
    });
  }

  /** Lead sources are kept in crm_lead_sources: Admin / Super Admin can add their own (a portal, a hoarding area, an expo …). */
  private srcCache: { at: number; names: string[] } | null = null;
  async sourceNames(): Promise<string[]> {
    if (this.srcCache && Date.now() - this.srcCache.at < 30000) return this.srcCache.names;
    const names = (await this.db.q('SELECT name FROM crm_lead_sources WHERE is_active ORDER BY is_system DESC, id')).map((r: any) => r.name);
    this.srcCache = { at: Date.now(), names: names.length ? names : SOURCES }; return this.srcCache.names;
  }
  clearSourceCache() { this.srcCache = null; }
  /** Returns the source name as stored (case fixed) or refuses an unknown one. */
  async checkSource(src: string | null | undefined): Promise<string | undefined> {
    if (src == null || src === '') return undefined;
    const hit = (await this.sourceNames()).find(x => x.toLowerCase() === String(src).trim().toLowerCase());
    if (!hit) throw new BadRequestException(`Unknown lead source "${src}". Admin can add it in Sales CRM → Lead sources.`); return hit;
  }
  /** Campaign or placement (hoarding …) by its tracking code: source, project and ids for the lead. */
  async byCode(code: string | null | undefined) {
    if (!code || !/^[A-Za-z0-9-]{3,24}$/.test(code)) return null;
    const pl = await this.db.one(`SELECT p.id placement_id, c.id campaign_id, c.source, c.project_id, p.title FROM crm_campaign_placements p JOIN crm_campaigns c ON c.id=p.campaign_id WHERE upper(p.code)=upper($1)`, [code]);
    if (pl) return pl;
    return this.db.one(`SELECT NULL::int placement_id, c.id campaign_id, c.source, c.project_id, c.name title FROM crm_campaigns c WHERE upper(c.code)=upper($1)`, [code]);
  }

  async rescore(c: Q, id: number) {
    const l = (await c.query(`SELECT l.*, (SELECT count(*)::int FROM crm_activities a WHERE a.lead_id=l.id) acts, (SELECT count(*)::int FROM crm_visits v WHERE v.lead_id=l.id AND v.status<>'scheduled') vis FROM crm_leads l WHERE id=$1`, [id])).rows[0];
    if (l) await c.query('UPDATE crm_leads SET score=$2 WHERE id=$1', [id, leadScore({ ...l, activities: l.acts, visits: l.vis })]);
  }

  async tick() {
    await this.db.q(`UPDATE crm_units SET status='available', hold_until=NULL, hold_by=NULL WHERE status='hold' AND hold_until < now()`);
    const due = await this.db.q(`SELECT id, name, phone, owner_user_id, next_followup_at FROM crm_leads WHERE owner_user_id IS NOT NULL AND status NOT IN ('booked','lost')
      AND next_followup_at BETWEEN now() AND now() + interval '10 minutes' AND reminded_for IS DISTINCT FROM next_followup_at`);
    for (const l of due) {
      await this.notify.send([l.owner_user_id], 'Follow-up in 10 minutes', `Call ${l.name} (${l.phone})`, 'crm', { type: 'crm_lead', id: l.id });
      await this.db.q('UPDATE crm_leads SET reminded_for=next_followup_at WHERE id=$1', [l.id]);
    }
    const vis = await this.db.q(`SELECT v.id, v.by_user, v.visit_at, l.name, l.phone, p.name project FROM crm_visits v JOIN crm_leads l ON l.id=v.lead_id LEFT JOIN projects p ON p.id=v.project_id
      WHERE v.status='scheduled' AND NOT v.reminded AND v.by_user IS NOT NULL AND v.visit_at BETWEEN now() AND now() + interval '60 minutes'`);
    for (const v of vis) {
      await this.notify.send([v.by_user], 'Site visit in 1 hour', `${v.name} (${v.phone})${v.project ? ' – ' + v.project : ''}`, 'crm', { type: 'crm_lead', id: v.id });
      await this.db.q('UPDATE crm_visits SET reminded=true WHERE id=$1', [v.id]);
    }
  }

  async sourceSettings() { const r = await this.db.one('SELECT value FROM system_settings WHERE key=$1', [SKEY]); return { website_key: '', verify_token: '', fb_page_id: '', fb_form_ids: [] as string[], fb_token_enc: null as string | null, app_secret_enc: null as string | null, wa_phone_number_id: '', auto_assign: true, ...(r?.value ?? {}) }; }
  async saveSourceSettings(v: any) { await this.db.q(`INSERT INTO system_settings(key, value) VALUES ($1,$2) ON CONFLICT (key) DO UPDATE SET value=$2`, [SKEY, v]); }
  async ensureKeys() {
    const s = await this.sourceSettings(); let ch = false;
    if (!s.website_key) { s.website_key = crypto.randomBytes(12).toString('base64url'); ch = true; }
    if (!s.verify_token) { s.verify_token = 'sdi-' + crypto.randomBytes(9).toString('base64url'); ch = true; }
    if (ch) await this.saveSourceSettings(s); return s;
  }
  /** Fetch one Facebook lead (leadgen id) with the page token and turn its answers into a CRM lead. */
  async facebookLead(leadgenId: string, s?: any) {
    s = s ?? await this.sourceSettings(); const tok = decrypt(s.fb_token_enc); if (!tok) throw new BadRequestException('Facebook page is not connected (Settings → Lead sources)');
    const r = await fetch(`https://graph.facebook.com/v21.0/${encodeURIComponent(leadgenId)}?fields=created_time,field_data,form_id,ad_name,platform&access_token=${encodeURIComponent(tok)}`);
    const j: any = await r.json(); if (!r.ok) throw new BadRequestException('Facebook: ' + (j?.error?.message ?? r.status));
    return this.capture({ ...fbFields(j.field_data ?? []), source: j.platform === 'ig' ? 'Instagram' : 'Facebook', note: j.ad_name ? `Ad: ${j.ad_name}` : null, external_ref: 'fb:' + leadgenId });
  }
}

/** Map Facebook lead-form answers (full_name, phone_number, email, city, custom questions) to lead fields. */
export function fbFields(fd: { name: string; values: string[] }[]) {
  const get = (...k: string[]) => fd.find(f => k.some(x => f.name.toLowerCase().includes(x)))?.values?.[0] ?? null;
  const other = fd.filter(f => !/name|phone|email|city/i.test(f.name)).map(f => `${f.name.replace(/_/g, ' ')}: ${f.values?.join(', ')}`).join(' · ');
  return { name: get('full_name', 'name'), phone: get('phone') ?? '', email: get('email'), city: get('city'), interest: other ? other.slice(0, 200) : null };
}

/** The extra customer details from the full New Lead form – only known keys, plain short text. */
export function leadDetails(x: any): Record<string, any> {
  const KEYS = ['whatsapp', 'alt_phone', 'company', 'income', 'anniversary', 'property_type', 'config', 'size_sqft', 'budget_max', 'purpose', 'possession', 'loan', 'facing', 'family', 'campaign', 'referred_by', 'interest_level', 'priority', 'consent', 'next_followup_at', 'remark', 'location_pref'];
  const o: Record<string, any> = {};
  for (const k of KEYS) { const v = x?.[k]; if (v == null || v === '') continue; if (typeof v === 'boolean') o[k] = v; else if (typeof v === 'number' && Number.isFinite(v)) o[k] = v; else if (typeof v === 'string') o[k] = v.trim().slice(0, 300); }
  return o;
}

const PARTNER_EXTRA = { sponsor_id: 'int', designation: { type: 'string', maxLen: 60 }, joined_on: 'date', whatsapp: { type: 'string', maxLen: 20 }, address: { type: 'text', maxLen: 300 },
  nominee_name: { type: 'string', maxLen: 80 }, nominee_relation: { type: 'string', maxLen: 30 }, nominee_phone: { type: 'string', maxLen: 20 }, rera_valid_till: 'date' } as const;
@Controller()
export class CrmController {
  constructor(private db: Db, private audit: Audit, private notify: Notify, private core: CrmCore) {}

  private all(u: AuthUser) { return can(u, 'crm.leads.all'); }
  private scope(u: AuthUser, alias: string, p: any[]) { if (this.all(u)) return 'TRUE'; p.push(u.userId); return `${alias}.owner_user_id=$${p.length}`; }
  private async lead(u: AuthUser, id: number, c?: Q) {
    const l = (await (c ?? this.db.pool).query('SELECT * FROM crm_leads WHERE id=$1', [id])).rows[0]; if (!l) throw new NotFoundException('Lead not found');
    if (!this.all(u) && l.owner_user_id !== u.userId) throw new ForbiddenException('This lead is assigned to someone else'); return l;
  }
  private act(c: Q, lead: number, kind: string, text: string, u: AuthUser, data?: any) { return c.query('INSERT INTO crm_activities(lead_id, kind, text, by_user, data) VALUES ($1,$2,$3,$4,$5)', [lead, kind, text, u.userId, data ? JSON.stringify(data) : null]); }

  // ---------------------------------------------------------------- meta & dashboard
  @Perm('crm.leads.own', 'crm.leads.all', 'crm.inventory', 'crm.bookings') @Get('crm/meta') async meta(@User() u: AuthUser) {
    const projects = await this.db.q(`SELECT id, name, code, crm_type, location, latitude, longitude, for_sale, progress_pct FROM projects WHERE status <> 'completed' OR for_sale ORDER BY for_sale DESC, name`);
    return { sources: await this.core.sourceNames(), statuses: LEAD_STATUSES, visit_statuses: VISIT_STATUSES, call_outcomes: CALL_OUTCOMES, pay_modes: PAY_MODES, payer_types: PAYER_TYPES, project_types: PTYPES, projects,
      staff: (await this.core.sellers()).map(s => ({ id: s.id, name: s.name })), partners: await this.db.q('SELECT id, name, commission_pct FROM crm_partners WHERE is_active ORDER BY name'),
      masters: (await this.db.q(`SELECT kind, array_agg(name ORDER BY sort, lower(name)) names FROM crm_masters WHERE is_active GROUP BY kind`)).reduce((a: any, r: any) => ({ ...a, [r.kind]: r.names }), {}),
      me: { user_id: u.userId, all: this.all(u), telecall: can(u, 'crm.telecall'), manage_inventory: can(u, 'crm.inventory.manage'), bookings: can(u, 'crm.bookings'), receipts: can(u, 'crm.receipts') } };
  }

  @Perm('crm.leads.own', 'crm.leads.all', 'crm.bookings') @Get('crm/dashboard') async dashboard(@User() u: AuthUser) {
    const p: any[] = []; const sc = this.scope(u, 'l', p); const vp: any[] = []; const vsc = this.all(u) ? 'TRUE' : (vp.push(u.userId), `v.by_user=$1`);
    const today = `(now() AT TIME ZONE 'Asia/Kolkata')::date`;
    const k = await this.db.one(`SELECT
      count(*) FILTER (WHERE l.status='new')::int fresh,
      count(*) FILTER (WHERE l.status NOT IN ('booked','lost') AND (l.next_followup_at AT TIME ZONE 'Asia/Kolkata')::date = ${today})::int followups_today,
      count(*) FILTER (WHERE l.status NOT IN ('booked','lost') AND (l.next_followup_at AT TIME ZONE 'Asia/Kolkata')::date < ${today})::int followups_pending,
      count(*) FILTER (WHERE l.created_at > now() - interval '7 days')::int new_7d,
      count(*) FILTER (WHERE l.status NOT IN ('booked','lost'))::int open,
      count(*)::int total, count(*) FILTER (WHERE l.status='booked')::int booked
      FROM crm_leads l WHERE ${sc}`, p);
    const v = await this.db.one(`SELECT count(*) FILTER (WHERE v.status='scheduled' AND (v.visit_at AT TIME ZONE 'Asia/Kolkata')::date = ${today})::int today,
      count(*) FILTER (WHERE v.status='scheduled' AND v.visit_at < now() - interval '2 hours')::int pending, count(*) FILTER (WHERE v.status<>'scheduled' AND v.visit_at > now() - interval '30 days')::int done_30d
      FROM crm_visits v WHERE ${vsc}`, vp);
    const bp: any[] = []; const bsc = this.all(u) || can(u, 'crm.receipts') ? 'TRUE' : (bp.push(u.userId), 'b.owner_user_id=$1');
    const b = await this.db.one(`SELECT count(*) FILTER (WHERE b.booked_on > (now() AT TIME ZONE 'Asia/Kolkata')::date - 30)::int bookings_30d,
      COALESCE(sum(b.price - b.discount) FILTER (WHERE b.booked_on > (now() AT TIME ZONE 'Asia/Kolkata')::date - 30),0)::float value_30d, count(*)::int bookings
      FROM crm_bookings b WHERE b.status='active' AND ${bsc}`, bp);
    const coll = await this.db.one(`SELECT COALESCE(sum(r.amount),0)::float amt FROM crm_receipts r JOIN crm_bookings b ON b.id=r.booking_id WHERE b.status='active' AND r.verified_at IS NOT NULL AND r.paid_on > (now() AT TIME ZONE 'Asia/Kolkata')::date - 30 AND ${bsc}`, bp);
    const sources = await this.db.q(`SELECT l.source, count(*)::int n, count(*) FILTER (WHERE l.status='booked')::int booked FROM crm_leads l WHERE ${sc} GROUP BY 1 ORDER BY 2 DESC`, p);
    const funnel = await this.db.q(`SELECT l.status, count(*)::int n FROM crm_leads l WHERE ${sc} GROUP BY 1`, p);
    const hot = await this.db.q(`SELECT l.id, l.name, l.phone, l.status, l.score, pr.name project FROM crm_leads l LEFT JOIN projects pr ON pr.id=l.project_id WHERE ${sc} AND l.status NOT IN ('booked','lost') ORDER BY l.score DESC, l.id DESC LIMIT 6`, p);
    const team = this.all(u) ? await this.db.q(`SELECT u.id, ${NAME_SQL('')} name,
        (SELECT count(*)::int FROM crm_leads l WHERE l.owner_user_id=u.id AND l.status NOT IN ('booked','lost')) open,
        (SELECT count(*)::int FROM crm_calls c WHERE c.by_user=u.id AND c.at > now() - interval '30 days') calls,
        (SELECT count(*)::int FROM crm_visits v WHERE v.by_user=u.id AND v.status<>'scheduled' AND v.visit_at > now() - interval '30 days') visits,
        (SELECT count(*)::int FROM crm_bookings b WHERE b.owner_user_id=u.id AND b.status='active' AND b.booked_on > current_date - 30) bookings
      FROM users u LEFT JOIN employees e ON e.id=u.employee_id WHERE u.id = ANY($1) ORDER BY bookings DESC, visits DESC`, [(await this.core.sellers()).map(s => s.id)]) : [];
    const units = await this.db.q(`SELECT p.id, p.name, p.crm_type, p.progress_pct, p.location, p.logo_file_id, p.cover_file_id, count(x.id)::int total, count(x.id) FILTER (WHERE x.status='available')::int available, count(x.id) FILTER (WHERE x.status='hold')::int hold,
      count(x.id) FILTER (WHERE x.status='booked')::int booked, count(x.id) FILTER (WHERE x.status='sold')::int sold FROM projects p JOIN crm_units x ON x.project_id=p.id GROUP BY p.id ORDER BY p.name`);
    return { leads: k, visits: v, bookings: { ...b, collected_30d: coll.amt }, sources, funnel, hot, team, units };
  }

  // ---------------------------------------------------------------- leads
  @Perm('crm.leads.own', 'crm.leads.all') @Get('crm/leads') async leads(@Query() q: any, @User() u: AuthUser) {
    const p: any[] = []; const w = [this.scope(u, 'l', p)];
    if (q.status && (LEAD_STATUSES as readonly string[]).includes(q.status)) { p.push(q.status); w.push(`l.status=$${p.length}`); }
    if (q.source) { p.push(String(q.source)); w.push(`l.source=$${p.length}`); }
    if (q.campaign_id) { p.push(Number(q.campaign_id) || 0); w.push(`l.campaign_id=$${p.length}`); }
    if (q.project_id) { p.push(idParam(q.project_id)); w.push(`l.project_id=$${p.length}`); }
    if (q.owner && this.all(u)) { if (q.owner === 'none') w.push('l.owner_user_id IS NULL'); else { p.push(idParam(q.owner)); w.push(`l.owner_user_id=$${p.length}`); } }
    if (q.q) { p.push('%' + String(q.q).toLowerCase().slice(0, 60) + '%'); w.push(`(lower(l.name) LIKE $${p.length} OR l.phone10 LIKE $${p.length} OR CAST(l.id AS text) LIKE $${p.length})`); }
    const today = `(now() AT TIME ZONE 'Asia/Kolkata')::date`; const day = `(l.next_followup_at AT TIME ZONE 'Asia/Kolkata')::date`;
    if (q.tab === 'today') w.push(`l.status NOT IN ('booked','lost') AND ${day} = ${today}`);
    if (q.tab === 'pending') w.push(`l.status NOT IN ('booked','lost') AND ${day} < ${today}`);
    if (q.tab === 'open') w.push(`l.status NOT IN ('booked','lost')`);
    if (q.tab === 'mine') { p.push(u.userId); w.push(`l.owner_user_id=$${p.length}`); }
    if (q.tab === 'callback') w.push(`l.status NOT IN ('booked','lost') AND (SELECT c.outcome FROM crm_calls c WHERE c.lead_id=l.id ORDER BY c.at DESC LIMIT 1) = 'callback'`);
    if (q.tab === 'hot') w.push(`l.status IN ('very_interested','ready_to_visit','negotiation')`);
    if (q.tab === 'today_visit') w.push(`EXISTS (SELECT 1 FROM crm_visits v WHERE v.lead_id=l.id AND v.status='scheduled' AND (v.visit_at AT TIME ZONE 'Asia/Kolkata')::date = ${today})`);
    if (q.tab === 'pending_visit') w.push(`(l.status='ready_to_visit' OR EXISTS (SELECT 1 FROM crm_visits v WHERE v.lead_id=l.id AND v.status='scheduled' AND v.visit_at < now()))`);
    const order = q.tab === 'today' || q.tab === 'pending' ? 'l.next_followup_at' : q.sort === 'new' ? 'l.id DESC' : "(l.status IN ('booked','lost')), l.score DESC, l.id DESC";
    return guardRows(u, await this.db.q(`SELECT l.id, l.name, l.phone, l.email, l.city, l.project_id, pr.name project, l.source, l.status, l.budget::float, l.interest, l.owner_user_id, ${NAME_SQL('o')} owner_name, l.next_followup_at, l.score,
        l.created_at, l.last_activity_at, cp.name partner, (SELECT count(*)::int FROM crm_activities a WHERE a.lead_id=l.id) history
      FROM crm_leads l LEFT JOIN projects pr ON pr.id=l.project_id LEFT JOIN users ou ON ou.id=l.owner_user_id LEFT JOIN employees oe ON oe.id=ou.employee_id LEFT JOIN crm_partners cp ON cp.id=l.partner_id
      WHERE ${w.join(' AND ')} ORDER BY ${order} LIMIT ${Math.min(Number(q.limit) || 300, 1000)}`, p));
  }

  @Perm('crm.leads.own', 'crm.leads.all') @Get('crm/check-phone') async checkPhone(@Query('phone') ph: string) {
    const l = await this.db.one(`SELECT l.id, l.name, l.status, ${NAME_SQL('o')} owner_name FROM crm_leads l LEFT JOIN users ou ON ou.id=l.owner_user_id LEFT JOIN employees oe ON oe.id=ou.employee_id WHERE l.phone10=$1`, [phone10(ph)]);
    return { exists: !!l, lead: l };
  }

  @Perm('crm.leads.own', 'crm.leads.all') @Post('crm/leads') async create(@Body() b: any, @User() u: AuthUser) {
    const d = pick(b, { name: { type: 'string', required: true, maxLen: 120 }, phone: { type: 'string', required: true }, email: 'email', city: 'string', address: 'text', profession: 'string', dob: 'date', project_id: 'int',
      source: 'string', budget: { type: 'money', min: 0 }, interest: 'string', owner_user_id: 'int', partner_id: 'int', note: 'text', campaign_id: 'int', placement_id: 'int' });
    d.source = await this.core.checkSource(d.source);
    if (d.placement_id) { const pl = await this.db.one('SELECT campaign_id FROM crm_campaign_placements WHERE id=$1', [d.placement_id]); if (!pl) throw new BadRequestException('Unknown placement'); d.campaign_id = pl.campaign_id; }
    if (d.campaign_id) { const cp = await this.db.one('SELECT source, project_id FROM crm_campaigns WHERE id=$1', [d.campaign_id]); if (!cp) throw new BadRequestException('Unknown campaign'); d.source = d.source ?? cp.source; d.project_id = d.project_id ?? cp.project_id; }
    const details = b.details && typeof b.details === 'object' ? leadDetails(b.details) : {};
    if (phone10(d.phone).length !== 10) throw new BadRequestException('Mobile number must have 10 digits');
    const dup = await this.checkPhone(d.phone); if (dup.exists) throw new ConflictException(`This mobile is already lead #${dup.lead.id} – ${dup.lead.name} (${dup.lead.owner_name ?? 'not assigned'})`);
    const owner = this.all(u) ? (d.owner_user_id ?? await this.core.nextOwner()) : u.userId;
    const r = await this.core.capture({ ...(d as any), phone: d.phone, source: d.source ?? 'Walk-in', owner_user_id: owner, created_by: u.userId });
    await this.db.q('UPDATE crm_leads SET address=$2, profession=$3, dob=$4, details=$5::jsonb WHERE id=$1', [r.lead.id, d.address ?? null, d.profession ?? null, d.dob ?? null, JSON.stringify(details)]);
    if (details.next_followup_at && !isNaN(Date.parse(details.next_followup_at))) await this.db.q('UPDATE crm_leads SET next_followup_at=$2 WHERE id=$1', [r.lead.id, details.next_followup_at]);
    await this.audit.log(u, 'crm.lead.create', 'crm_lead', r.lead.id, { source: d.source });
    return r.lead;
  }

  /** Share one or more projects with this lead on WhatsApp (mobile "Share project details"). */
  @Perm('crm.leads.own', 'crm.leads.all') @Get('crm/leads/:id/wa-share') async waShareLead(@Param('id') id: string, @User() u: AuthUser, @Req() req: any) {
    const l = await this.lead(u, idParam(id));
    const me = await this.db.one(`SELECT ${NAME_SQL('')} n FROM users u LEFT JOIN employees e ON e.id=u.employee_id WHERE u.id=$1`, [u.userId]);
    const wa = String(l.details?.whatsapp ?? '').replace(/\D/g, '').slice(-10) || String(l.phone ?? '');
    return { phone: wa, first_name: String(l.name ?? '').split(' ')[0] || 'Sir', agent: me?.n ?? 'Shree Deshik Infra', lead_project_id: l.project_id, projects: await waShare(this.db, req) };
  }
  /** WhatsApp kit for one lead: greeting with his name + the project's brochure / plan / location links, ready to tick and send. */
  @Perm('crm.leads.own', 'crm.leads.all') @Get('crm/leads/:id/wa-kit') async waKit(@Param('id') id: string, @User() u: AuthUser, @Req() req: any, @Query('lang') lang?: string) {
    const l = await this.lead(u, idParam(id)); const k = await waItems(this.db, l.project_id, req, ['en', 'hi'].includes(String(lang)) ? String(lang) : undefined);
    const p = l.project_id ? await this.db.one('SELECT name FROM projects WHERE id=$1', [l.project_id]) : null;
    const me = await this.db.one(`SELECT ${NAME_SQL('')} n FROM users u LEFT JOIN employees e ON e.id=u.employee_id WHERE u.id=$1`, [u.userId]);
    const fill = (t: string) => t.replace(/\{name\}/g, String(l.name ?? '').split(' ')[0] || 'Sir').replace(/\{project\}/g, p?.name ?? (lang === 'hi' ? 'हमारे प्रोजेक्ट' : lang === 'en' ? 'our project' : 'hamare project')).replace(/\{agent\}/g, me?.n ?? 'Shree Deshik Infra').replace(/\{company\}/g, 'Shree Deshik Infra');
    const wa = String(l.details?.whatsapp ?? '').replace(/\D/g, '').slice(-10) || String(l.phone ?? '');
    return { phone: wa, message: fill(k.message), items: k.items };
  }
  @Perm('crm.leads.own', 'crm.leads.all') @Get('crm/leads/:id') async one(@Param('id') id: string, @User() u: AuthUser) {
    const l = await this.lead(u, idParam(id));
    const x = await this.db.one(`SELECT l.*, l.budget::float, pr.name project, ${NAME_SQL('o')} owner_name, cp.name partner FROM crm_leads l LEFT JOIN projects pr ON pr.id=l.project_id LEFT JOIN users ou ON ou.id=l.owner_user_id LEFT JOIN employees oe ON oe.id=ou.employee_id LEFT JOIN crm_partners cp ON cp.id=l.partner_id WHERE l.id=$1`, [l.id]);
    const history = await this.db.q(`SELECT a.*, ${NAME_SQL('')} by_name FROM crm_activities a LEFT JOIN users u ON u.id=a.by_user LEFT JOIN employees e ON e.id=u.employee_id WHERE a.lead_id=$1 ORDER BY a.at DESC, a.id DESC`, [l.id]);
    const visits = await this.db.q(`SELECT v.*, p.name project, ${NAME_SQL('')} by_name FROM crm_visits v LEFT JOIN projects p ON p.id=v.project_id LEFT JOIN users u ON u.id=v.by_user LEFT JOIN employees e ON e.id=u.employee_id WHERE v.lead_id=$1 ORDER BY v.visit_at DESC`, [l.id]);
    const calls = await this.db.q(`SELECT c.*, ${NAME_SQL('')} by_name FROM crm_calls c LEFT JOIN users u ON u.id=c.by_user LEFT JOIN employees e ON e.id=u.employee_id WHERE c.lead_id=$1 ORDER BY c.at DESC LIMIT 30`, [l.id]);
    const bookings = await this.db.q(`SELECT b.id, b.booked_on, b.status, x.label unit, p.name project FROM crm_bookings b JOIN crm_units x ON x.id=b.unit_id JOIN projects p ON p.id=x.project_id WHERE b.lead_id=$1`, [l.id]);
    const touches = await this.db.q(`SELECT t.id, t.source, t.first, t.at, c.name campaign, c.code campaign_code, pl.title placement FROM crm_lead_touches t LEFT JOIN crm_campaigns c ON c.id=t.campaign_id LEFT JOIN crm_campaign_placements pl ON pl.id=t.placement_id WHERE t.lead_id=$1 ORDER BY t.at DESC`, [l.id]);
    const campaign = x.campaign_id ? await this.db.one('SELECT id, name, code FROM crm_campaigns WHERE id=$1', [x.campaign_id]) : null;
    return { ...guardRow(u, x), history, visits, calls, bookings, touches, campaign };
  }

  @Perm('crm.leads.own', 'crm.leads.all') @Patch('crm/leads/:id') async update(@Param('id') id: string, @Body() b: any, @User() u: AuthUser) {
    const l = await this.lead(u, idParam(id));
    const d = pick(b, { name: { type: 'string', maxLen: 120 }, email: 'email', city: 'string', address: 'text', profession: 'string', dob: 'date', project_id: 'int', source: 'string', budget: { type: 'money', min: 0 }, interest: 'string',
      status: { type: 'string', enum: LEAD_STATUSES }, lost_reason: 'text', owner_user_id: 'int', partner_id: 'int', phone: 'string' }, true); dropHidden(u, d);
    if (d.source !== undefined) d.source = await this.core.checkSource(d.source);
    if (b.details && typeof b.details === 'object') d.details = JSON.stringify({ ...(l.details ?? {}), ...leadDetails(b.details) });
    if (d.owner_user_id !== undefined && !this.all(u)) throw new ForbiddenException('Only a sales manager can re-assign leads');
    if (d.status === 'booked') throw new BadRequestException('A lead becomes "booked" when a booking is made');
    if (d.phone !== undefined) { if (phone10(d.phone).length !== 10) throw new BadRequestException('Mobile number must have 10 digits'); const dup = await this.db.one('SELECT id FROM crm_leads WHERE phone10=$1 AND id<>$2', [phone10(d.phone), l.id]); if (dup) throw new ConflictException(`This mobile is already lead #${dup.id}`); d.phone = phone10(d.phone); }
    const keys = Object.keys(d); if (!keys.length) return l;
    return this.db.tx(async c => {
      await c.query(`UPDATE crm_leads SET ${keys.map((k, i) => `"${k}"=$${i + 2}${k === 'details' ? '::jsonb' : ''}`).join(',')}, updated_at=now(), last_activity_at=now() WHERE id=$1`, [l.id, ...keys.map(k => d[k])]);
      if (d.status && d.status !== l.status) await this.act(c, l.id, 'status', `Status → ${d.status.replace(/_/g, ' ')}${d.lost_reason ? ' (' + d.lost_reason + ')' : ''}`, u);
      if (d.owner_user_id !== undefined && d.owner_user_id !== l.owner_user_id) {
        await this.act(c, l.id, 'assign', 'Lead re-assigned', u, { from: l.owner_user_id, to: d.owner_user_id });
        if (d.owner_user_id) await this.notify.send([d.owner_user_id], 'Lead assigned to you', `${l.name} (${l.phone})`, 'crm', { type: 'crm_lead', id: l.id }, c);
      }
      await this.core.rescore(c, l.id);
      return (await c.query('SELECT * FROM crm_leads WHERE id=$1', [l.id])).rows[0];
    });
  }

  @Perm('crm.leads.all') @Post('crm/leads/assign') async assign(@Body() b: any, @User() u: AuthUser) {
    const d = pick(b, { lead_ids: { type: 'int[]', required: true }, owner_user_id: { type: 'int', required: true } });
    const n = (await this.db.q('UPDATE crm_leads SET owner_user_id=$2, updated_at=now() WHERE id = ANY($1) RETURNING id', [d.lead_ids, d.owner_user_id])).length;
    for (const id of d.lead_ids) await this.db.q(`INSERT INTO crm_activities(lead_id, kind, text, by_user) VALUES ($1,'assign','Lead re-assigned',$2)`, [id, u.userId]).catch(() => {});
    if (n) await this.notify.send([d.owner_user_id], 'Leads assigned to you', `${n} lead${n > 1 ? 's' : ''} assigned by your manager`, 'crm');
    return { assigned: n };
  }

  /** Follow-up done: what the customer said + next date. */
  @Perm('crm.leads.own', 'crm.leads.all') @Post('crm/leads/:id/followup') async followup(@Param('id') id: string, @Body() b: any, @User() u: AuthUser) {
    const l = await this.lead(u, idParam(id));
    const d = pick(b, { status: { type: 'string', enum: LEAD_STATUSES }, remark: { type: 'text', required: true }, next_followup_at: 'string', lost_reason: 'text' });
    if (d.status === 'booked') throw new BadRequestException('Make a booking to mark the lead booked');
    const next = d.next_followup_at ? new Date(d.next_followup_at) : null; if (next && isNaN(next.getTime())) throw new BadRequestException('next_followup_at is not a valid date/time');
    if (!next && !['lost'].includes(d.status ?? l.status)) throw new BadRequestException('Choose the next follow-up date');
    return this.db.tx(async c => {
      await c.query(`UPDATE crm_leads SET status=COALESCE($2,status), next_followup_at=$3, lost_reason=COALESCE($4,lost_reason), updated_at=now(), last_activity_at=now() WHERE id=$1`, [l.id, d.status ?? null, next, d.lost_reason ?? null]);
      await this.act(c, l.id, 'followup', `${(d.status ?? l.status).replace(/_/g, ' ')} – ${d.remark}`, u, { next: next?.toISOString() ?? null });
      await this.core.rescore(c, l.id); return (await c.query('SELECT * FROM crm_leads WHERE id=$1', [l.id])).rows[0];
    });
  }

  @Perm('crm.leads.own', 'crm.leads.all') @Post('crm/leads/:id/note') async note(@Param('id') id: string, @Body() b: any, @User() u: AuthUser) {
    const l = await this.lead(u, idParam(id)); const d = pick(b, { text: { type: 'text', required: true } });
    await this.db.tx(async c => { await this.act(c, l.id, 'note', d.text, u); await c.query('UPDATE crm_leads SET last_activity_at=now() WHERE id=$1', [l.id]); }); return { ok: true };
  }

  /** Telecalling / call log: outcome decides the next step automatically. */
  @Perm('crm.leads.own', 'crm.leads.all', 'crm.telecall') @Post('crm/leads/:id/call') async call(@Param('id') id: string, @Body() b: any, @User() u: AuthUser) {
    const lid = idParam(id); const l = can(u, 'crm.telecall') ? (await this.db.one('SELECT * FROM crm_leads WHERE id=$1', [lid])) : await this.lead(u, lid); if (!l) throw new NotFoundException('Lead not found');
    if (!can(u, 'crm.telecall') && !this.all(u) && l.owner_user_id !== u.userId) throw new ForbiddenException('Not your lead');
    const d = pick(b, { outcome: { type: 'string', required: true, enum: CALL_OUTCOMES }, duration_sec: { type: 'int', min: 0, max: 36000 }, direction: { type: 'string', enum: ['out', 'in'] }, note: 'text', visit_at: 'string', next_followup_at: 'string' });
    return this.db.tx(async c => {
      await c.query('INSERT INTO crm_calls(lead_id, by_user, direction, duration_sec, outcome, note) VALUES ($1,$2,$3,$4,$5,$6)', [l.id, u.userId, d.direction ?? 'out', d.outcome === 'not_reachable' ? 0 : (d.duration_sec ?? 0), d.outcome, d.note ?? null]);
      let status = l.status; let next: Date | null = l.next_followup_at; let visit: any = null; const tomorrow = new Date(Date.now() + 864e5);
      if (d.outcome === 'interested') {
        const at = d.visit_at ? new Date(d.visit_at) : null;
        if (at && !isNaN(at.getTime())) { status = 'ready_to_visit'; visit = (await c.query(`INSERT INTO crm_visits(lead_id, project_id, visit_at, by_user, created_by) VALUES ($1,$2,$3,$4,$5) RETURNING *`, [l.id, l.project_id, at, l.owner_user_id ?? u.userId, u.userId])).rows[0]; next = at;
          if (l.owner_user_id && l.owner_user_id !== u.userId) await this.notify.send([l.owner_user_id], 'Site visit fixed', `${l.name} – ${at.toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}`, 'crm', { type: 'crm_lead', id: l.id }, c); }
        else { status = l.status === 'new' ? 'very_interested' : l.status; next = d.next_followup_at ? new Date(d.next_followup_at) : tomorrow; }
      }
      if (d.outcome === 'callback' || d.outcome === 'connected') { status = l.status === 'new' ? 'in_followup' : l.status; next = d.next_followup_at ? new Date(d.next_followup_at) : tomorrow; }
      if (d.outcome === 'not_reachable') next = new Date(Date.now() + 4 * 3600e3);
      if (d.outcome === 'not_interested' || d.outcome === 'wrong_number') { status = 'lost'; next = null; }
      await c.query('UPDATE crm_leads SET status=$2, next_followup_at=$3, lost_reason=CASE WHEN $2=\'lost\' THEN $4 ELSE lost_reason END, last_activity_at=now(), updated_at=now() WHERE id=$1', [l.id, status, next, d.outcome.replace(/_/g, ' ')]);
      await this.act(c, l.id, 'call', `Call – ${d.outcome.replace(/_/g, ' ')}${d.duration_sec ? ` (${Math.round(d.duration_sec / 60)} min)` : ''}${d.note ? ': ' + d.note : ''}${visit ? ' · site visit fixed' : ''}`, u);
      await this.core.rescore(c, l.id);
      return { ok: true, status, next_followup_at: next, visit };
    });
  }

  @Perm('crm.telecall') @Get('crm/telecall/queue') async queue(@User() u: AuthUser) {
    const p: any[] = [u.userId]; const own = this.all(u) ? 'TRUE' : `(l.owner_user_id=$1 OR l.owner_user_id IS NULL OR l.status='new')`;
    return guardRows(u, await this.db.q(`SELECT l.id, l.name, l.phone, l.status, l.source, l.score, l.budget::float, l.interest, l.next_followup_at, pr.name project, pr.id project_id, ${NAME_SQL('o')} owner_name,
        (SELECT a.text FROM crm_activities a WHERE a.lead_id=l.id ORDER BY a.at DESC LIMIT 1) last_note
      FROM crm_leads l LEFT JOIN projects pr ON pr.id=l.project_id LEFT JOIN users ou ON ou.id=l.owner_user_id LEFT JOIN employees oe ON oe.id=ou.employee_id
      WHERE ${own} AND l.status NOT IN ('booked','lost') AND (l.status='new' OR l.next_followup_at <= now() + interval '30 minutes')
        AND NOT EXISTS (SELECT 1 FROM crm_calls c WHERE c.lead_id=l.id AND c.by_user=$1 AND c.at > now() - interval '3 hours')
      ORDER BY (l.status='new') DESC, l.score DESC, l.next_followup_at NULLS FIRST LIMIT 100`, p));
  }
  @Perm('crm.telecall', 'crm.leads.own', 'crm.leads.all') @Get('crm/telecall/stats') async stats(@User() u: AuthUser) {
    return this.db.one(`SELECT count(*)::int calls, count(*) FILTER (WHERE outcome NOT IN ('not_reachable','wrong_number'))::int connected, count(*) FILTER (WHERE outcome='interested')::int interested,
      COALESCE(sum(duration_sec),0)::int talk_sec FROM crm_calls WHERE by_user=$1 AND (at AT TIME ZONE 'Asia/Kolkata')::date = (now() AT TIME ZONE 'Asia/Kolkata')::date`, [u.userId]);
  }
  @Perm('crm.leads.all', 'crm.telecall') @Get('crm/calls') async calls(@Query() q: any, @User() u: AuthUser) {
    const p: any[] = []; const w = this.all(u) ? 'TRUE' : (p.push(u.userId), 'c.by_user=$1');
    return this.db.q(`SELECT c.*, l.name lead_name, l.phone, ${NAME_SQL('')} by_name FROM crm_calls c JOIN crm_leads l ON l.id=c.lead_id LEFT JOIN users u ON u.id=c.by_user LEFT JOIN employees e ON e.id=u.employee_id WHERE ${w} ORDER BY c.at DESC LIMIT 300`, p);
  }

  // ---------------------------------------------------------------- Excel round trip: download → edit → upload → preview → apply
  private async leadSheet(u: AuthUser) {
    const f = fieldRights(u); const projects = await this.db.q('SELECT id, name FROM projects ORDER BY name');
    const spec: SheetSpec = { key: 'leads', title: 'Leads', cols: [
      { key: 'name', label: 'Name', required: true, width: 24 }, { key: 'phone', label: 'Mobile', readonly: true },
      { key: 'project_id', label: 'Project', type: 'enum', options: projects.map((p: any) => ({ value: p.id, label: p.name })), width: 26 },
      { key: 'source', label: 'Source', type: 'enum', options: (await this.core.sourceNames()).map((x: string) => ({ value: x, label: x })) },
      { key: 'status', label: 'Status', type: 'enum', options: LEAD_STATUSES.map(x => ({ value: x, label: x.replace(/_/g, ' ') })) },
      { key: 'budget', label: 'Budget', type: 'number' }, { key: 'interest', label: 'Interest' }, { key: 'city', label: 'City' },
      { key: 'email', label: 'Email', readonly: !f.contact }, { key: 'profession', label: 'Profession' }, { key: 'address', label: 'Address', width: 30 },
      { key: 'owner_name', label: 'Assigned to', readonly: true }, { key: 'next_followup_at', label: 'Next follow-up', type: 'date', readonly: true }],
      note: 'Mobile number, assigned person and follow-up dates are changed on the lead screen (they keep the call history).' };
    const p: any[] = []; const rows = guardRows(u, await this.db.q(`SELECT l.id, l.name, l.phone, l.project_id, l.source, l.status, l.budget::float, l.interest, l.city, l.email, l.profession, l.address, l.next_followup_at, ${NAME_SQL('o')} owner_name
      FROM crm_leads l LEFT JOIN users ou ON ou.id=l.owner_user_id LEFT JOIN employees oe ON oe.id=ou.employee_id WHERE ${this.scope(u, 'l', p)} ORDER BY l.id`, p));
    return { spec, rows };
  }
  @Perm('crm.leads.own', 'crm.leads.all') @Get('crm/sheets/leads') async leadSheetGet(@User() u: AuthUser, @Res() res: any) {
    const { spec, rows } = await this.leadSheet(u); await this.audit.log(u, 'crm.leads.sheet.export', 'crm_lead', null, null, { rows: rows.length }); return sendSheet(res, 'Leads', await sheetXlsx(spec, rows));
  }
  @Perm('crm.leads.own', 'crm.leads.all') @Post('crm/sheets/leads/preview') @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 8 << 20 } }))
  async leadSheetPreview(@UploadedFile() file: any, @User() u: AuthUser) { const { spec, rows } = await this.leadSheet(u); return sheetPreview(spec, file, rows, r => `${r.name} (${r.phone ?? '#' + r.id})`); }
  @Perm('crm.leads.own', 'crm.leads.all') @Post('crm/sheets/leads/apply') async leadSheetApply(@Body() b: any, @User() u: AuthUser) {
    const { spec, rows } = await this.leadSheet(u);
    const r = await sheetApply(spec, b, rows, (id, set) => this.update(String(id), set, u));
    await this.audit.log(u, 'crm.leads.sheet.apply', 'crm_lead', null, null, r); return r;
  }
  private async partnerSheet() {
    const spec: SheetSpec = { key: 'partners', title: 'Associates & brokers', allowNew: true, cols: [
      { key: 'name', label: 'Name', required: true, width: 26 }, { key: 'contact_person', label: 'Contact person' }, { key: 'phone', label: 'Mobile' }, { key: 'whatsapp', label: 'WhatsApp' },
      { key: 'email', label: 'Email' }, { key: 'designation', label: 'Designation' }, { key: 'rera_no', label: 'RERA no.' }, { key: 'rera_valid_till', label: 'RERA valid till', type: 'date' },
      { key: 'commission_pct', label: 'Commission %', type: 'number' }, { key: 'commission_basis', label: 'Commission on', type: 'enum', options: [{ value: 'booking', label: 'booking' }, { value: 'collection', label: 'collection' }] },
      { key: 'joined_on', label: 'Joined on', type: 'date' }, { key: 'address', label: 'Address', width: 30 }, { key: 'is_active', label: 'Active', type: 'bool' }] };
    const rows = await this.db.q(`SELECT id, name, contact_person, phone, whatsapp, email, designation, rera_no, rera_valid_till, commission_pct::float, commission_basis, joined_on, address, is_active FROM crm_partners ORDER BY id`);
    return { spec, rows };
  }
  @Perm('crm.leads.all') @Get('crm/sheets/partners') async partnerSheetGet(@User() u: AuthUser, @Res() res: any) {
    const { spec, rows } = await this.partnerSheet(); await this.audit.log(u, 'crm.partners.sheet.export', 'crm_partner', null, null, { rows: rows.length }); return sendSheet(res, 'Associates', await sheetXlsx(spec, rows));
  }
  @Perm('crm.leads.all') @Post('crm/sheets/partners/preview') @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 8 << 20 } }))
  async partnerSheetPreview(@UploadedFile() file: any) { const { spec, rows } = await this.partnerSheet(); return sheetPreview(spec, file, rows, r => r.name); }
  @Perm('crm.leads.all') @Post('crm/sheets/partners/apply') async partnerSheetApply(@Body() b: any, @User() u: AuthUser) {
    const { spec, rows } = await this.partnerSheet();
    const r = await sheetApply(spec, b, rows, async (id, set) => { const before = rows.find((x: any) => x.id === id); const after = await this.updPartner(String(id), set); await this.audit.log(u, 'crm.partner.update', 'crm_partner', id, before, after); },
      vals => this.addPartner(vals, u));
    await this.audit.log(u, 'crm.partners.sheet.apply', 'crm_partner', null, null, r); return r;
  }

  /** Excel / CSV import (99acres, MagicBricks, old lists). Columns: name, mobile/phone, email, city, project, source, budget, note. */
  @Perm('crm.leads.all') @Post('crm/leads/import') @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 5 << 20 } }))
  async import(@UploadedFile() file: any, @Body() b: any, @User() u: AuthUser) {
    if (!file) throw new BadRequestException('Choose an Excel or CSV file');
    const rows: Record<string, string>[] = [];
    if (/\.csv$/i.test(file.originalname ?? '') || file.mimetype === 'text/csv') {
      const lines = file.buffer.toString('utf8').replace(/^﻿/, '').split(/\r?\n/).filter((x: string) => x.trim());
      const split = (s: string) => { const out: string[] = []; let cur = '', q = false; for (const ch of s) { if (ch === '"') q = !q; else if (ch === ',' && !q) { out.push(cur); cur = ''; } else cur += ch; } out.push(cur); return out.map(x => x.trim()); };
      const h = split(lines[0] ?? '').map(x => x.toLowerCase()); for (const ln of lines.slice(1)) { const v = split(ln); rows.push(Object.fromEntries(h.map((k, i) => [k, v[i] ?? '']))); }
    } else {
      const wb = new ExcelJS.Workbook(); await wb.xlsx.load(file.buffer); const ws = wb.worksheets[0]; if (!ws) throw new BadRequestException('Empty workbook');
      const h: string[] = []; ws.getRow(1).eachCell((c, i) => { h[i] = String(c.text ?? '').trim().toLowerCase(); });
      ws.eachRow((r, n) => { if (n === 1) return; const o: Record<string, string> = {}; r.eachCell((c, i) => { if (h[i]) o[h[i]] = String(c.text ?? '').trim(); }); rows.push(o); });
    }
    const col = (o: Record<string, string>, ...k: string[]) => { const key = Object.keys(o).find(x => k.some(y => x.includes(y))); return key ? o[key] : ''; };
    const srcNames = await this.core.sourceNames(); const defSource = srcNames.find(x => x.toLowerCase() === String(b?.source ?? '').toLowerCase()) ?? 'Other'; let added = 0, dup = 0; const bad: string[] = [];
    for (const [i, o] of rows.entries()) {
      const ph = col(o, 'mobile', 'phone', 'contact', 'number'); if (phone10(ph).length !== 10) { if (Object.values(o).some(Boolean)) bad.push(`Row ${i + 2}: mobile missing`); continue; }
      const src = srcNames.find(s => s.toLowerCase() === col(o, 'source').toLowerCase()) ?? defSource;
      try { const r = await this.core.capture({ name: col(o, 'name') || null, phone: ph, email: col(o, 'email') || null, city: col(o, 'city', 'location') || null, project_name: col(o, 'project') || null, budget: Number(col(o, 'budget').replace(/[^\d.]/g, '')) || null, note: col(o, 'note', 'remark', 'requirement', 'message') || null, source: src, created_by: u.userId });
        r.duplicate ? dup++ : added++; } catch (e: any) { bad.push(`Row ${i + 2}: ${e.message}`); }
    }
    await this.audit.log(u, 'crm.lead.import', 'crm_lead', null, { added, dup });
    return { added, duplicates: dup, errors: bad.slice(0, 50), total: rows.length };
  }

  // ---------------------------------------------------------------- site visits
  @Perm('crm.leads.own', 'crm.leads.all') @Get('crm/visits') async visits(@Query() q: any, @User() u: AuthUser) {
    const p: any[] = []; const w = [this.all(u) ? 'TRUE' : (p.push(u.userId), '(v.by_user=$1 OR l.owner_user_id=$1)')];
    if (q.tab === 'upcoming') w.push(`v.status='scheduled' AND v.visit_at > now() - interval '3 hours'`);
    if (q.tab === 'pending') w.push(`v.status='scheduled' AND v.visit_at < now() - interval '3 hours'`);
    if (q.tab === 'today') w.push(`(v.visit_at AT TIME ZONE 'Asia/Kolkata')::date = (now() AT TIME ZONE 'Asia/Kolkata')::date`);
    if (q.tab === 'later') w.push(`v.status='scheduled' AND (v.visit_at AT TIME ZONE 'Asia/Kolkata')::date > (now() AT TIME ZONE 'Asia/Kolkata')::date`);
    if (q.tab === 'completed') w.push(`v.status<>'scheduled'`);
    if (q.status && (VISIT_STATUSES as readonly string[]).includes(q.status)) { p.push(q.status); w.push(`v.status=$${p.length}`); }
    return this.db.q(`SELECT v.*, l.name lead_name, l.phone, l.source, l.status lead_status, p.name project, ${NAME_SQL('')} by_name FROM crm_visits v JOIN crm_leads l ON l.id=v.lead_id LEFT JOIN projects p ON p.id=v.project_id LEFT JOIN users u ON u.id=v.by_user LEFT JOIN employees e ON e.id=u.employee_id
      WHERE ${w.join(' AND ')} ORDER BY ${q.tab === 'upcoming' ? 'v.visit_at' : 'v.visit_at DESC'} LIMIT 300`, p);
  }

  /** Check-in at the site (time + location) – the outcome is written after the visit. */
  @Perm('crm.leads.own', 'crm.leads.all') @Post('crm/visits/:id/checkin') async checkin(@Param('id') id: string, @Body() b: any, @User() u: AuthUser) {
    const d = pick(b, { latitude: { type: 'number', min: -90, max: 90 }, longitude: { type: 'number', min: -180, max: 180 } });
    const v = await this.db.one(`SELECT v.*, l.owner_user_id FROM crm_visits v JOIN crm_leads l ON l.id=v.lead_id WHERE v.id=$1`, [idParam(id)]); if (!v) throw new NotFoundException('Visit not found');
    if (!this.all(u) && v.by_user !== u.userId && v.owner_user_id !== u.userId) throw new ForbiddenException('Not your visit');
    if (v.status !== 'scheduled') throw new BadRequestException('This visit is already updated');
    const r = await this.db.one('UPDATE crm_visits SET checkin_at=COALESCE(checkin_at, now()), checkin_lat=COALESCE($2, checkin_lat), checkin_lng=COALESCE($3, checkin_lng) WHERE id=$1 RETURNING *', [v.id, d.latitude ?? null, d.longitude ?? null]);
    await this.db.q(`INSERT INTO crm_activities(lead_id, kind, text, by_user) VALUES ($1,'visit',$2,$3)`, [v.lead_id, 'Checked in at the site', u.userId]);
    return r;
  }
  /** Mobile Sales home & reports: this month vs last month, tasks, lead overview, weekly trend, conversion, average closing time. */
  @Perm('crm.leads.own', 'crm.leads.all', 'crm.bookings') @Get('crm/insights') async insights(@User() u: AuthUser) {
    const p: any[] = []; const sc = this.scope(u, 'l', p); const mine = this.all(u) ? 'TRUE' : `by_user=${Number(u.userId)}`; const own = this.all(u) ? 'TRUE' : `b.owner_user_id=${Number(u.userId)}`;
    const T = `(now() AT TIME ZONE 'Asia/Kolkata')`; const m0 = `date_trunc('month', ${T})`; const m1 = `(date_trunc('month', ${T}) - interval '1 month')`;
    const per = async (from: string, to: string) => this.db.one(`SELECT
        (SELECT count(*)::int FROM crm_leads l WHERE ${sc} AND (l.created_at AT TIME ZONE 'Asia/Kolkata') >= ${from} AND (l.created_at AT TIME ZONE 'Asia/Kolkata') < ${to}) leads,
        (SELECT count(*)::int FROM crm_calls WHERE ${mine} AND (at AT TIME ZONE 'Asia/Kolkata') >= ${from} AND (at AT TIME ZONE 'Asia/Kolkata') < ${to}) calls,
        (SELECT count(*)::int FROM crm_visits WHERE ${mine} AND status<>'scheduled' AND (visit_at AT TIME ZONE 'Asia/Kolkata') >= ${from} AND (visit_at AT TIME ZONE 'Asia/Kolkata') < ${to}) visits,
        (SELECT count(*)::int FROM crm_bookings b WHERE ${own} AND b.status='active' AND b.booked_on >= (${from})::date AND b.booked_on < (${to})::date) bookings,
        (SELECT COALESCE(sum(b.price-b.discount),0)::float FROM crm_bookings b WHERE ${own} AND b.status='active' AND b.booked_on >= (${from})::date AND b.booked_on < (${to})::date) value`, p);
    const month = await per(m0, `${m0} + interval '1 month'`); const prev = await per(m1, m0);
    const pct = (a: number, b: number) => b ? Math.round((a - b) / b * 100) : a ? 100 : 0;
    const tasks = await this.db.one(`SELECT
        count(*) FILTER (WHERE l.status NOT IN ('booked','lost') AND (l.next_followup_at AT TIME ZONE 'Asia/Kolkata')::date = ${T}::date)::int followups,
        count(*) FILTER (WHERE l.status NOT IN ('booked','lost') AND (l.next_followup_at AT TIME ZONE 'Asia/Kolkata')::date < ${T}::date)::int overdue,
        (SELECT count(*)::int FROM crm_calls c JOIN crm_leads l2 ON l2.id=c.lead_id WHERE c.outcome='callback' AND l2.status NOT IN ('booked','lost') AND (l2.next_followup_at AT TIME ZONE 'Asia/Kolkata')::date <= ${T}::date AND c.${mine === 'TRUE' ? 'id>0' : mine}) callbacks
      FROM crm_leads l WHERE ${sc}`, p);
    const vt = await this.db.one(`SELECT count(*) FILTER (WHERE status='scheduled' AND (visit_at AT TIME ZONE 'Asia/Kolkata')::date = ${T}::date)::int today, count(*) FILTER (WHERE status='scheduled' AND (visit_at AT TIME ZONE 'Asia/Kolkata')::date > ${T}::date)::int upcoming FROM crm_visits WHERE ${mine}`);
    const ov = await this.db.one(`SELECT count(*)::int total, count(*) FILTER (WHERE l.status='new')::int fresh, count(*) FILTER (WHERE l.status IN ('warm','cold','in_followup'))::int in_progress,
        count(*) FILTER (WHERE l.status IN ('ready_to_visit','visit_done'))::int site_visit, count(*) FILTER (WHERE l.status IN ('very_interested','negotiation'))::int hot, count(*) FILTER (WHERE l.status IN ('booked','lost'))::int closed,
        count(*) FILTER (WHERE l.owner_user_id=$${p.length + 1})::int mine, count(*) FILTER (WHERE l.status='booked')::int booked FROM crm_leads l WHERE ${sc}`, [...p, u.userId]);
    const weekly = await this.db.q(`WITH w AS (SELECT generate_series(date_trunc('week', ${T}) - interval '4 weeks', date_trunc('week', ${T}), interval '1 week') s)
      SELECT to_char(w.s, 'DD Mon') label,
        (SELECT count(*)::int FROM crm_leads l WHERE ${sc} AND (l.created_at AT TIME ZONE 'Asia/Kolkata') >= w.s AND (l.created_at AT TIME ZONE 'Asia/Kolkata') < w.s + interval '1 week') leads,
        (SELECT count(*)::int FROM crm_visits WHERE ${mine} AND status<>'scheduled' AND (visit_at AT TIME ZONE 'Asia/Kolkata') >= w.s AND (visit_at AT TIME ZONE 'Asia/Kolkata') < w.s + interval '1 week') visits,
        (SELECT count(*)::int FROM crm_bookings b WHERE ${own} AND b.status='active' AND b.booked_on >= w.s::date AND b.booked_on < (w.s + interval '1 week')::date) bookings
      FROM w ORDER BY w.s`, p);
    const conv = await this.db.one(`SELECT count(*)::int leads, count(*) FILTER (WHERE l.status='booked')::int booked FROM crm_leads l WHERE ${sc} AND l.created_at > now() - interval '180 days'`, p);
    const close = await this.db.one(`SELECT COALESCE(round(avg(b.booked_on - (l.created_at AT TIME ZONE 'Asia/Kolkata')::date)),0)::int days FROM crm_bookings b JOIN crm_leads l ON l.id=b.lead_id WHERE ${own} AND b.status='active' AND b.booked_on > ${T}::date - 365`);
    return { month, prev, trend: { leads: pct(month.leads, prev.leads), calls: pct(month.calls, prev.calls), visits: pct(month.visits, prev.visits), bookings: pct(month.bookings, prev.bookings) },
      tasks: { ...tasks, visits: vt.today, upcoming_visits: vt.upcoming, total: tasks.followups + tasks.overdue + vt.today + tasks.callbacks }, overview: ov, weekly,
      conversion_pct: conv.leads ? Math.round(conv.booked / conv.leads * 1000) / 10 : 0, avg_closing_days: close.days };
  }
  /** The "Add New Site Visit" form: an existing lead, or a new customer typed in. Saves the visit, the outcome and the next follow-up. */
  @Perm('crm.leads.own', 'crm.leads.all') @Post('crm/visits') async addVisit(@Body() b: any, @User() u: AuthUser) {
    const d = pick(b, { lead_id: 'int', name: 'string', phone: 'string', email: 'email', dob: 'date', profession: 'string', address: 'text', project_id: 'int', budget: { type: 'money', min: 0 }, interest: 'string',
      source: 'string', by_user: 'int', visit_at: 'string', status: { type: 'string', enum: VISIT_STATUSES }, remark: 'text', next_followup_at: 'string' });
    // every missing field is reported together, so the form can mark all of them red at once
    const errs: string[] = [];
    if (!d.project_id) errs.push('project_id is required'); if (!d.status) errs.push('status is required'); if (!d.remark) errs.push('remark is required');
    if (!d.lead_id) { if (!d.name) errs.push('name is required'); if (phone10(d.phone).length !== 10) errs.push('phone must have 10 digits'); if (!d.source) errs.push('source is required'); }
    if (d.status !== 'not_interested' && d.status !== 'cancelled' && !d.next_followup_at) errs.push('next_followup_at is required');
    if (d.source) { try { d.source = await this.core.checkSource(d.source); } catch (e: any) { errs.push(e.message); } }
    if (errs.length) throw new BadRequestException({ message: 'Validation failed', errors: errs });
    let leadId = d.lead_id as number | undefined;
    if (leadId) await this.lead(u, leadId);
    else {
      const dup = await this.checkPhone(d.phone); if (dup.exists) throw new ConflictException(`This mobile is already lead #${dup.lead.id} – ${dup.lead.name}. Choose it in "Select lead".`);
      const r = await this.core.capture({ name: d.name, phone: d.phone, email: d.email, project_id: d.project_id, source: d.source, budget: d.budget, interest: d.interest, owner_user_id: this.all(u) && d.by_user ? d.by_user : u.userId, created_by: u.userId, note: 'Walked in for a site visit' });
      leadId = r.lead.id; await this.db.q('UPDATE crm_leads SET dob=$2, profession=$3, address=$4 WHERE id=$1', [leadId, d.dob ?? null, d.profession ?? null, d.address ?? null]);
    }
    const at = d.visit_at ? new Date(d.visit_at) : new Date(); const next = d.next_followup_at ? new Date(d.next_followup_at) : null;
    if (isNaN(at.getTime()) || (next && isNaN(next.getTime()))) throw new BadRequestException('Invalid date / time');
    return this.db.tx(async c => {
      const v = (await c.query(`INSERT INTO crm_visits(lead_id, project_id, visit_at, by_user, status, remark, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`, [leadId, d.project_id, at, d.by_user ?? u.userId, d.status, d.remark, u.userId])).rows[0];
      const ls = ({ scheduled: 'ready_to_visit', done_good: 'visit_done', warm: 'warm', cold: 'cold', not_interested: 'lost', cancelled: null } as any)[d.status];
      await c.query(`UPDATE crm_leads SET status=COALESCE($2,status), next_followup_at=$3, budget=COALESCE($4,budget), interest=COALESCE($5,interest), project_id=COALESCE(project_id,$6), last_activity_at=now(), updated_at=now() WHERE id=$1 AND status<>'booked'`, [leadId, ls, next, d.budget ?? null, d.interest ?? null, d.project_id]);
      await this.act(c, leadId!, 'visit', `Site visit – ${d.status.replace(/_/g, ' ')}: ${d.remark}`, u, { visit_id: v.id });
      await this.core.rescore(c, leadId!); return { ...v, lead_id: leadId };
    });
  }

  @Perm('crm.leads.own', 'crm.leads.all') @Patch('crm/visits/:id') async updVisit(@Param('id') id: string, @Body() b: any, @User() u: AuthUser) {
    const v = await this.db.one('SELECT v.*, l.owner_user_id FROM crm_visits v JOIN crm_leads l ON l.id=v.lead_id WHERE v.id=$1', [idParam(id)]); if (!v) throw new NotFoundException('Visit not found');
    if (!this.all(u) && v.by_user !== u.userId && v.owner_user_id !== u.userId) throw new ForbiddenException('Not your visit');
    const d = pick(b, { status: { type: 'string', required: true, enum: VISIT_STATUSES }, remark: 'text', visit_at: 'string' });
    return this.db.tx(async c => {
      await c.query('UPDATE crm_visits SET status=$2, remark=COALESCE($3,remark), visit_at=COALESCE($4,visit_at) WHERE id=$1', [v.id, d.status, d.remark ?? null, d.visit_at ? new Date(d.visit_at) : null]);
      const ls = ({ done_good: 'visit_done', warm: 'warm', cold: 'cold', not_interested: 'lost' } as any)[d.status];
      if (ls) await c.query(`UPDATE crm_leads SET status=$2, next_followup_at=CASE WHEN $2='lost' THEN NULL ELSE now() + interval '1 day' END, last_activity_at=now() WHERE id=$1 AND status NOT IN ('booked','negotiation')`, [v.lead_id, ls]);
      await this.act(c, v.lead_id, 'visit', `Site visit – ${d.status.replace(/_/g, ' ')}${d.remark ? ': ' + d.remark : ''}`, u, { visit_id: v.id });
      const pu = (await c.query(`SELECT u.id, l.name FROM crm_leads l JOIN users u ON u.crm_partner_id=l.partner_id AND u.is_active WHERE l.id=$1`, [v.lead_id])).rows;
      if (pu.length && d.status !== 'scheduled') await this.notify.send(pu.map((x: any) => x.id), 'Your customer visited the site', `${pu[0].name} – ${d.status.replace(/_/g, ' ')}`, 'crm', undefined, c);
      await this.core.rescore(c, v.lead_id); return { ok: true };
    });
  }

  // ---------------------------------------------------------------- projects & units
  @Perm('crm.inventory', 'crm.leads.own', 'crm.leads.all') @Get('crm/projects') async projects() {
    return this.db.q(`SELECT p.id, p.name, p.code, p.crm_type, p.location, p.latitude, p.longitude, p.for_sale, p.progress_pct, p.logo_file_id, p.cover_file_id, count(x.id)::int total, count(x.id) FILTER (WHERE x.status='available')::int available, count(x.id) FILTER (WHERE x.status='hold')::int hold,
      count(x.id) FILTER (WHERE x.status='booked')::int booked, count(x.id) FILTER (WHERE x.status='sold')::int sold, count(x.id) FILTER (WHERE x.status='blocked')::int blocked, min(x.rate) FILTER (WHERE x.status='available')::float price_from
      FROM projects p LEFT JOIN crm_units x ON x.project_id=p.id WHERE p.for_sale OR x.id IS NOT NULL GROUP BY p.id ORDER BY p.name`);
  }
  @Perm('crm.inventory.manage') @Get('crm/all-projects') allProjects() { return this.db.q('SELECT id, name, code, crm_type, location, latitude, longitude, for_sale, progress_pct FROM projects ORDER BY name'); }
  @Perm('crm.inventory.manage') @Patch('crm/projects/:id') async updProject(@Param('id') id: string, @Body() b: any, @User() u: AuthUser) {
    const d = pick(b, { crm_type: { type: 'string', enum: PTYPES }, location: 'string', latitude: { type: 'number', min: -90, max: 90 }, longitude: { type: 'number', min: -180, max: 180 }, for_sale: 'bool', progress_pct: { type: 'int', min: 0, max: 100 } }, true);
    if (('latitude' in d) !== ('longitude' in d)) throw new BadRequestException('Send both latitude and longitude'); const k = Object.keys(d); if (!k.length) throw new BadRequestException('Nothing to update');
    const r = (await this.db.q(`UPDATE projects SET ${k.map((x, i) => `"${x}"=$${i + 2}`).join(',')} WHERE id=$1 RETURNING id, name, crm_type, location, latitude, longitude, for_sale, progress_pct`, [idParam(id), ...k.map(x => d[x])]))[0]; if (!r) throw new NotFoundException('Project not found');
    await this.audit.log(u, 'crm.project.update', 'project', r.id, d); return r;
  }
  @Perm('crm.inventory', 'crm.leads.own', 'crm.leads.all') @Get('crm/projects/:id/units') async units(@Param('id') id: string) {
    await this.db.q(`UPDATE crm_units SET status='available', hold_until=NULL, hold_by=NULL WHERE status='hold' AND hold_until < now()`);
    return this.db.q(`SELECT x.*, x.area_sqft::float, x.rate::float, b.id booking_id, b.buyer_name, ${NAME_SQL('h')} hold_by_name FROM crm_units x LEFT JOIN crm_bookings b ON b.unit_id=x.id AND b.status='active' LEFT JOIN users hu ON hu.id=x.hold_by LEFT JOIN employees he ON he.id=hu.employee_id
      WHERE x.project_id=$1 ORDER BY x.floor NULLS FIRST, length(x.label), x.label`, [idParam(id)]);
  }
  /** Add many units at once: prefix + number range (e.g. "Plot " 1–51, or floors 1–5 × 8 flats = 101…508). */
  @Perm('crm.inventory.manage') @Post('crm/projects/:id/units/bulk') async bulk(@Param('id') id: string, @Body() b: any, @User() u: AuthUser) {
    const pid = idParam(id); const d = pick(b, { prefix: { type: 'string', maxLen: 20 }, from: { type: 'int', required: true, min: 0, max: 9999 }, to: { type: 'int', required: true, min: 0, max: 9999 }, floors: { type: 'int', min: 1, max: 60 },
      config: 'string', area_sqft: { type: 'number', min: 0 }, rate: { type: 'money', min: 0 }, facing: { type: 'string', enum: ['East', 'West', 'North', 'South', 'North-East', 'North-West', 'South-East', 'South-West'] } });
    if (d.to < d.from) throw new BadRequestException('"to" must be ≥ "from"');
    const labels: [string, number | null][] = [];
    if (d.floors) { for (let f = 1; f <= d.floors; f++) for (let n = d.from; n <= d.to; n++) labels.push([`${d.prefix ?? ''}${f * 100 + n}`, f]); }
    else for (let n = d.from; n <= d.to; n++) labels.push([`${d.prefix ?? ''}${n}`, null]);
    if (labels.length > 1000) throw new BadRequestException('At most 1000 units at a time');
    let added = 0;
    const direct = can(u, 'crm.price.approve');
    for (const [lab, fl] of labels) { const ins = await this.db.q(`INSERT INTO crm_units(project_id, label, config, area_sqft, rate, facing, floor) VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT (project_id, label) DO NOTHING RETURNING id`, [pid, lab, d.config ?? null, d.area_sqft ?? null, direct ? d.rate ?? null : null, d.facing ?? null, fl]);
      added += ins.length; if (ins.length && !direct && d.rate) await priceChange(this.db.pool, u, ins[0].id, null, d.rate, 'New units'); }
    await this.db.q('UPDATE projects SET for_sale=true WHERE id=$1', [pid]);
    await this.audit.log(u, 'crm.units.bulk', 'project', pid, { added }); return { added, skipped: labels.length - added };
  }
  @Perm('crm.inventory', 'crm.inventory.manage', 'crm.bookings') @Patch('crm/units/:id') async updUnit(@Param('id') id: string, @Body() b: any, @User() u: AuthUser) {
    const x = await this.db.one('SELECT * FROM crm_units WHERE id=$1', [idParam(id)]); if (!x) throw new NotFoundException('Unit not found');
    const manage = can(u, 'crm.inventory.manage');
    const d = pick(b, { status: { type: 'string', enum: UNIT_STATUSES }, label: 'string', config: 'string', area_sqft: { type: 'number', min: 0 }, rate: { type: 'money', min: 0 }, facing: 'string', floor: 'int', note: 'text', hold_hours: { type: 'int', min: 1, max: 168 }, category: 'string', block: 'string', carpet_sqft: { type: 'number', min: 0 }, saleable_sqft: { type: 'number', min: 0 } }, true);
    if (d.label !== undefined) { d.label = String(d.label).trim(); if (!d.label) throw new BadRequestException('Unit number is required'); if (await this.db.one('SELECT 1 FROM crm_units WHERE project_id=$1 AND lower(label)=lower($2) AND id<>$3', [x.project_id, d.label, x.id])) throw new BadRequestException(`Unit ${d.label} already exists in this project`); }
    if (d.facing && !['East', 'West', 'North', 'South', 'North-East', 'North-West', 'South-East', 'South-West'].includes(d.facing)) throw new BadRequestException('Unknown facing');
    if (!manage && Object.keys(d).some(k => !['status', 'hold_hours', 'note'].includes(k))) throw new ForbiddenException('Only inventory managers can change unit details');
    if (d.status && ['booked', 'sold'].includes(d.status) && !(x.status === 'booked' && d.status === 'sold')) throw new BadRequestException('Use "Book" to book a unit');
    if (d.status === 'blocked' && !manage) throw new ForbiddenException('Only inventory managers can block a unit');
    if (d.status === 'hold' && !['available', 'hold'].includes(x.status)) throw new BadRequestException('Only an available unit can be put on hold');
    if (d.status === 'available' && ['booked', 'sold'].includes(x.status)) throw new BadRequestException('Cancel the booking to free this unit');
    if (d.status === 'available' && x.status === 'hold' && x.hold_by !== u.userId && !manage) throw new ForbiddenException('Someone else holds this unit');
    let priceRequested = false;
    if (d.rate !== undefined && !(await priceChange(this.db.pool, u, x.id, x.rate, d.rate, d.note ?? null))) { delete d.rate; priceRequested = true; }
    const hold = d.status === 'hold' ? new Date(Date.now() + (d.hold_hours ?? 48) * 3600e3) : null; delete d.hold_hours;
    const k = Object.keys(d);
    const r = (await this.db.q(`UPDATE crm_units SET ${k.map((y, i) => `"${y}"=$${i + 2}`).join(',')}${k.length ? ',' : ''} hold_until=$${k.length + 2}::timestamptz, hold_by=$${k.length + 3}::int, updated_at=now() WHERE id=$1 RETURNING *`,
      // CASE on "status" would read the OLD row, so the hold time / person were lost when an available unit was put on hold – decide from the new status
      [x.id, ...k.map(y => d[y]), (d.status ?? x.status) === 'hold' ? (hold ?? x.hold_until) : null, (d.status ?? x.status) === 'hold' ? (hold ? u.userId : x.hold_by) : null]))[0];
    const ch = diff(pickUnitRow(x), pickUnitRow(r)); if (Object.keys(ch).length || priceRequested) await unitHist(this.db.pool, [{ unit_id: x.id, project_id: x.project_id, label: x.label, action: priceRequested && !Object.keys(ch).length ? 'price_request' : 'update', old: Object.fromEntries(Object.entries(ch).map(([k, v]) => [k, v[0]])), new: { ...Object.fromEntries(Object.entries(ch).map(([k, v]) => [k, v[1]])), ...(priceRequested ? { requested_rate: b?.rate } : {}) }, reason: d.note ?? null, by: u.userId }]);
    await this.audit.log(u, 'crm.unit.update', 'crm_unit', x.id, d); return { ...r, price_requested: priceRequested };
  }
  /** Price changes waiting for approval. */
  @Perm('crm.inventory.manage', 'crm.price.approve') @Get('crm/price-requests') priceRequests(@Query('status') st: string) {
    return this.db.q(`SELECT r.*, r.old_rate::float, r.new_rate::float, x.label unit, x.config, p.name project, COALESCE(e.first_name || ' ' || COALESCE(e.last_name,''), us.email) requested_by_name
      FROM crm_price_requests r JOIN crm_units x ON x.id=r.unit_id JOIN projects p ON p.id=x.project_id LEFT JOIN users us ON us.id=r.requested_by LEFT JOIN employees e ON e.id=us.employee_id
      WHERE r.status=$1 ORDER BY r.created_at DESC LIMIT 1000`, [['approved', 'rejected'].includes(st) ? st : 'pending']);
  }
  @Perm('crm.price.approve') @Post('crm/price-requests/decide') async decidePrice(@Body() b: any, @User() u: AuthUser) {
    const d = pick(b, { ids: { type: 'int[]', required: true }, decision: { type: 'string', required: true, enum: ['approve', 'reject'] }, note: 'text' });
    let n = 0;
    await this.db.tx(async c => { for (const id of d.ids) { const r = (await c.query(`UPDATE crm_price_requests SET status=$2, decided_by=$3, decided_at=now(), note=$4 WHERE id=$1 AND status='pending' RETURNING *`, [id, d.decision === 'approve' ? 'approved' : 'rejected', u.userId, d.note ?? null])).rows[0];
      if (!r) continue; n++; if (d.decision === 'approve') await c.query('UPDATE crm_units SET rate=$2, updated_at=now() WHERE id=$1', [r.unit_id, r.new_rate]);
      if (r.requested_by) await this.notify.send([r.requested_by], d.decision === 'approve' ? 'Price change approved' : 'Price change rejected', `Unit price ₹${Number(r.new_rate).toLocaleString('en-IN')}${d.note ? ' – ' + d.note : ''}`, 'crm', undefined, c); } });
    await this.audit.log(u, 'crm.price.decide', 'crm_price_requests', null, null, { ids: d.ids, decision: d.decision }); return { done: n };
  }

  // ---------------------------------------------------------------- bookings & receipts
  private bookingScope(u: AuthUser, p: any[]) { if (this.all(u) || can(u, 'crm.receipts')) return 'TRUE'; p.push(u.userId); return `b.owner_user_id=$${p.length}`; }
  @Perm('crm.bookings', 'crm.receipts') @Get('crm/bookings') async bookings(@Query() q: any, @User() u: AuthUser) {
    const p: any[] = []; const w = [this.bookingScope(u, p)]; if (q.project_id) { p.push(idParam(q.project_id)); w.push(`x.project_id=$${p.length}`); } if (q.status !== 'all') w.push(`b.status='active'`);
    return guardRows(u, await this.db.q(`SELECT b.*, b.price::float, b.discount::float, (b.price-b.discount)::float net, x.label unit, x.config, p.name project, p.id project_id, ${NAME_SQL('o')} owner_name, cp.name partner,
        COALESCE((SELECT sum(r.amount) FROM crm_receipts r WHERE r.booking_id=b.id AND r.verified_at IS NOT NULL),0)::float received,
        COALESCE((SELECT sum(r.amount) FROM crm_receipts r WHERE r.booking_id=b.id AND r.verified_at IS NULL),0)::float pending_verification
      FROM crm_bookings b JOIN crm_units x ON x.id=b.unit_id JOIN projects p ON p.id=x.project_id LEFT JOIN users ou ON ou.id=b.owner_user_id LEFT JOIN employees oe ON oe.id=ou.employee_id LEFT JOIN crm_partners cp ON cp.id=b.partner_id
      WHERE ${w.join(' AND ')} ORDER BY b.booked_on DESC, b.id DESC LIMIT 500`, p));
  }
  @Perm('crm.bookings') @Post('crm/bookings') async book(@Body() b: any, @User() u: AuthUser) {
    const d = pick(b, { unit_id: { type: 'int', required: true }, lead_id: 'int', buyer_name: { type: 'string', required: true }, phone: { type: 'string', required: true }, email: 'email', price: { type: 'money', min: 1 }, discount: { type: 'money', min: 0 },
      booked_on: 'date', plan: 'string', partner_id: 'int', loan_bank: 'string', loan_amount: { type: 'money', min: 0 },
      booking_amount: { type: 'money', min: 0 }, mode: { type: 'string', enum: PAY_MODES as any }, reference: 'string', note: 'text', plan_id: 'int', create_login: 'bool', agreement_value: { type: 'money', min: 0 }, buyer_address: 'text' });
    if (d.agreement_value != null && !fieldRights(u).price && !can(u, 'crm.receipts')) throw new ForbiddenException('You cannot set the agreement value');
    if (phone10(d.phone).length !== 10) throw new BadRequestException('Mobile number must have 10 digits');
    if (d.lead_id) await this.lead(u, d.lead_id);
    const r = await this.db.tx(async c => {
      const x = (await c.query('SELECT * FROM crm_units WHERE id=$1 FOR UPDATE', [d.unit_id])).rows[0]; if (!x) throw new NotFoundException('Unit not found');
      if (!['available', 'hold'].includes(x.status)) throw new ConflictException(`Unit ${x.label} is already ${x.status}`);
      if (x.status === 'hold' && x.hold_by && x.hold_by !== u.userId && !this.all(u)) throw new ConflictException(`Unit ${x.label} is on hold by someone else`);
      if (((d.price != null && Number(d.price) !== Number(x.rate)) || (d.discount ?? 0) > 0) && !fieldRights(u).price) throw new ForbiddenException('You cannot change the price or give a discount – book at the list price or ask your manager');
      const price = d.price ?? Number(x.rate); if (!price) throw new BadRequestException('Enter the price (this unit has no price in the price list)');
      if ((d.discount ?? 0) >= price) throw new BadRequestException('Discount must be less than the price');
      const bk = (await c.query(`INSERT INTO crm_bookings(lead_id, unit_id, buyer_name, phone, email, price, discount, booked_on, plan, owner_user_id, partner_id, loan_bank, loan_amount, loan_status, note, created_by)
        VALUES ($1,$2,$3,$4,$5,$6,$7,COALESCE($8,(now() AT TIME ZONE 'Asia/Kolkata')::date),$9,$10,$11,$12,$13,$14,$15,$16) RETURNING *`,
        [d.lead_id ?? null, x.id, d.buyer_name, phone10(d.phone), d.email ?? null, price, d.discount ?? 0, d.booked_on ?? null, d.plan ?? 'Construction linked', u.userId, d.partner_id ?? null, d.loan_bank ?? null, d.loan_amount ?? null, d.loan_bank ? 'docs_pending' : null, d.note ?? null, u.userId])).rows[0];
      if (['original', 'premium'].includes(b?.form_template)) await c.query('UPDATE crm_bookings SET form_template=$2 WHERE id=$1', [bk.id, b.form_template]); // booking form template chosen while booking
      await c.query(`UPDATE crm_units SET status='booked', hold_until=NULL, hold_by=NULL, updated_at=now() WHERE id=$1`, [x.id]);
      await unitHist(c, [{ unit_id: x.id, project_id: x.project_id, label: x.label, action: 'booked', old: { status: x.status }, new: { status: 'booked', buyer: d.buyer_name }, by: u.userId }]);
      if (d.lead_id) { await c.query(`UPDATE crm_leads SET status='booked', score=99, next_followup_at=NULL, last_activity_at=now() WHERE id=$1`, [d.lead_id]); await this.act(c, d.lead_id, 'booking', `Booked unit ${x.label} – ₹${(price - (d.discount ?? 0)).toLocaleString('en-IN')}`, u, { booking_id: bk.id }); }
      if (d.agreement_value != null || d.buyer_address) await c.query('UPDATE crm_bookings SET agreement_value=COALESCE($2, agreement_value), buyer_address=COALESCE($3, buyer_address) WHERE id=$1', [bk.id, d.agreement_value ?? null, d.buyer_address ?? null]);
      if (Array.isArray(b?.custom_stages) && b.custom_stages.length) {   // this client's own payment plan
        const rows = cleanStages(b.custom_stages, Number(bk.price) - Number(bk.discount));
        await writeCustomSchedule(c, bk, x.project_id, rows);
        await c.query('UPDATE crm_bookings SET plan=$2, plan_id=NULL, custom_plan=true WHERE id=$1', [bk.id, String(b?.custom_plan_name ?? '').trim().slice(0, 80) || `Own plan – ${d.buyer_name}`]);
      } else await buildSchedule(c, { ...bk, plan_id: d.plan_id ?? null, plan: d.plan_id ? null : (d.plan ?? 'Construction linked') }, x.project_id);
      await applyCharges(c, bk.id, Array.isArray(b?.optional_charge_ids) ? b.optional_charge_ids.map(Number).filter(Number.isInteger) : []);
      if (d.booking_amount) await this.addReceipt(c, bk.id, { paid_on: bk.booked_on, amount: d.booking_amount, mode: d.mode ?? 'RTGS', reference: d.reference }, u);
      for (const p of cleanPayments(b?.payments, (bk.booked_on instanceof Date ? bk.booked_on.toISOString() : String(bk.booked_on)).slice(0, 10))) await this.addReceipt(c, bk.id, p, u);   // payments already received
      // buyer gets a mobile-number login for the app / website (password shown once to send on WhatsApp)
      let login: any = null;
      if (d.create_login !== false) { try { const lg = await ensureOutsideLogin(c, { phone: d.phone, role: 'customer' }); login = { ...lg, whatsapp_text: lg.temporary_password ? loginText(d.buyer_name, lg.login, lg.temporary_password) : null }; } catch (e: any) { login = { error: e.message }; } }
      if (bk.partner_id) { const pu = (await c.query('SELECT id FROM users WHERE crm_partner_id=$1 AND is_active', [bk.partner_id])).rows.map((r: any) => r.id); await this.notify.send(pu, 'Booking done 🎉', `${d.buyer_name} booked unit ${x.label}. Your commission is now earned.`, 'crm', undefined, c); }
      return { ...bk, login };
    });
    const p = await this.db.one('SELECT p.name FROM projects p JOIN crm_units x ON x.project_id=p.id WHERE x.id=$1', [d.unit_id]);
    await this.notify.send(await this.core.managers(), 'New booking 🎉', `${d.buyer_name} booked ${p?.name ?? ''} – by ${u.email}`, 'crm', { type: 'crm_booking', id: r.id });
    await this.audit.log(u, 'crm.booking.create', 'crm_booking', r.id, { unit_id: d.unit_id }); return r;
  }
  private async addReceipt(c: Q, bookingId: number, d: any, u: AuthUser) { return insertReceipt(c, bookingId, d, u); }
  @Perm('crm.bookings', 'crm.receipts') @Get('crm/bookings/:id') async booking(@Param('id') id: string, @User() u: AuthUser) {
    const p: any[] = [idParam(id)]; const sc = this.bookingScope(u, p);
    const b = await this.db.one(`SELECT b.*, b.price::float, b.discount::float, (b.price-b.discount)::float net, b.loan_amount::float, x.label unit, x.config, x.area_sqft::float, x.facing, p.id project_id, p.name project, p.location, p.rera_no rera, p.progress_pct, ${NAME_SQL('o')} owner_name, cp.name partner, cp.commission_pct::float
      FROM crm_bookings b JOIN crm_units x ON x.id=b.unit_id JOIN projects p ON p.id=x.project_id LEFT JOIN users ou ON ou.id=b.owner_user_id LEFT JOIN employees oe ON oe.id=ou.employee_id LEFT JOIN crm_partners cp ON cp.id=b.partner_id WHERE b.id=$1 AND ${sc}`, p);
    if (!b) throw new NotFoundException('Booking not found');
    const receipts = await this.db.q(`SELECT r.*, r.amount::float FROM crm_receipts r WHERE r.booking_id=$1 ORDER BY r.paid_on, r.id`, [b.id]);
    return guardRow(u, { ...b, receipts, received: verifiedSum(receipts), pending_verification: pendingSum(receipts), cost_sheet: await costSheet(this.db.pool, b.id) });
  }
  @Perm('crm.receipts') @Post('crm/bookings/:id/receipts') async receipt(@Param('id') id: string, @Body() b: any, @User() u: AuthUser) {
    const bk = await this.db.one(`SELECT * FROM crm_bookings WHERE id=$1 AND status='active'`, [idParam(id)]); if (!bk) throw new NotFoundException('Active booking not found');
    const d = { ...pick(b, { paid_on: { type: 'date', required: true }, amount: { type: 'money', required: true, min: 1 }, mode: { type: 'string', required: true, enum: PAY_MODES as any }, reference: 'string', note: 'text' }), ...cleanPayDetails(b) };
    const r = await this.db.tx(c => this.addReceipt(c, bk.id, d, u));
    if (bk.owner_user_id) await this.notify.send([bk.owner_user_id], 'Payment received', `${bk.buyer_name}: ₹${Number(d.amount).toLocaleString('en-IN')} (${d.mode})`, 'crm', { type: 'crm_booking', id: bk.id });
    const buyers = await this.db.q(`SELECT u.id FROM users u JOIN roles r ON r.id=u.role_id WHERE u.login_phone=$1 AND r.key='customer' AND u.is_active`, [bk.phone]);
    await this.notify.send(buyers.map((x: any) => x.id), 'Payment received – thank you', `₹${Number(d.amount).toLocaleString('en-IN')} received (${r.receipt_no}). Receipt is in your app.`, 'crm', { type: 'crm_booking', id: bk.id });
    await this.audit.log(u, 'crm.receipt.create', 'crm_booking', bk.id, { amount: d.amount }); return r;
  }
  @Perm('crm.bookings') @Patch('crm/bookings/:id') async updBooking(@Param('id') id: string, @Body() b: any, @User() u: AuthUser) {
    const bk = await this.db.one('SELECT * FROM crm_bookings WHERE id=$1', [idParam(id)]); if (!bk) throw new NotFoundException('Booking not found');
    if (!this.all(u) && bk.owner_user_id !== u.userId && !can(u, 'crm.receipts')) throw new ForbiddenException('Not your booking');
    const d = pick(b, { loan_bank: 'string', loan_amount: { type: 'money', min: 0 }, loan_status: { type: 'string', enum: ['docs_pending', 'in_process', 'sanctioned', 'disbursed'] }, plan: 'string', note: 'text', email: 'email' }, true);
    if (!fieldRights(u).loan && ['loan_bank', 'loan_amount', 'loan_status'].some(k => k in d)) throw new ForbiddenException('You cannot change loan details'); dropHidden(u, d);
    const k = Object.keys(d); if (!k.length) return bk;
    return (await this.db.q(`UPDATE crm_bookings SET ${k.map((x, i) => `"${x}"=$${i + 2}`).join(',')} WHERE id=$1 RETURNING *`, [bk.id, ...k.map(x => d[x])]))[0];
  }
  @Perm('crm.leads.all') @Post('crm/bookings/:id/cancel') async cancel(@Param('id') id: string, @Body() b: any, @User() u: AuthUser) {
    const d = pick(b, { reason: { type: 'text', required: true } });
    return this.db.tx(async c => {
      const bk = (await c.query(`UPDATE crm_bookings SET status='cancelled', note=COALESCE(note || ' · ','') || 'Cancelled: ' || $2 WHERE id=$1 AND status='active' RETURNING *`, [idParam(id), d.reason])).rows[0]; if (!bk) throw new NotFoundException('Active booking not found');
      await c.query(`UPDATE crm_units SET status='available', updated_at=now() WHERE id=$1`, [bk.unit_id]);
      await unitHist(c, [{ unit_id: bk.unit_id, action: 'booking_cancelled', old: { status: 'booked', buyer: bk.buyer_name }, new: { status: 'available' }, reason: d.reason, by: u.userId }]);
      if (bk.lead_id) { await c.query(`UPDATE crm_leads SET status='negotiation', next_followup_at=now() + interval '1 day' WHERE id=$1`, [bk.lead_id]); await this.act(c, bk.lead_id, 'booking', `Booking cancelled – ${d.reason}`, u); }
      await this.audit.log(u, 'crm.booking.cancel', 'crm_booking', bk.id, d); return bk;
    });
  }

  // ---------------------------------------------------------------- channel partners
  /** Who brought whom (sponsor line) with each partner's own and team business. Commission per level is not calculated here. */
  @Perm('crm.leads.all', 'crm.bookings') @Get('crm/partners/tree') async partnerTree(@User() u: AuthUser) {
    const rows = await this.db.q(`SELECT cp.id, cp.name, cp.contact_person, cp.designation, cp.sponsor_id, cp.is_active, cp.commission_pct::float, cp.joined_on,
      (SELECT count(*)::int FROM crm_bookings b WHERE b.partner_id=cp.id AND b.status='active') bookings,
      (SELECT COALESCE(sum(b.price-b.discount),0)::float FROM crm_bookings b WHERE b.partner_id=cp.id AND b.status='active') business FROM crm_partners cp ORDER BY cp.name`);
    return guardRows(u, rows, { money: false });
  }
  @Perm('crm.leads.own', 'crm.leads.all', 'crm.bookings') @Get('crm/partners') async partners(@User() u: AuthUser) {
    return guardRows(u, await this.db.q(`SELECT cp.*, cp.commission_pct::float, (SELECT count(*)::int FROM crm_leads l WHERE l.partner_id=cp.id) leads, (SELECT count(*)::int FROM crm_bookings b WHERE b.partner_id=cp.id AND b.status='active') bookings,
      (SELECT COALESCE(sum((b.price-b.discount)*cp.commission_pct/100),0)::float FROM crm_bookings b WHERE b.partner_id=cp.id AND b.status='active') commission FROM crm_partners cp ORDER BY cp.is_active DESC, cp.name`), { money: false });
  }
  @Perm('crm.leads.all') @Post('crm/partners') async addPartner(@Body() b: any, @User() u: AuthUser) {
    const d = pick(b, { name: { type: 'string', required: true }, contact_person: 'string', phone: 'string', email: 'email', rera_no: 'string', commission_pct: { type: 'number', min: 0, max: 20 }, commission_basis: { type: 'string', enum: ['booking', 'collection'] }, ...PARTNER_EXTRA });
    if (d.sponsor_id && !(await this.db.one('SELECT 1 FROM crm_partners WHERE id=$1', [d.sponsor_id]))) throw new BadRequestException('Sponsor not found');
    const r = (await this.db.q(`INSERT INTO crm_partners(name, contact_person, phone, email, rera_no, commission_pct, commission_basis, sponsor_id, designation, joined_on, whatsapp, address, nominee_name, nominee_relation, nominee_phone, rera_valid_till)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,COALESCE($10::date, (now() AT TIME ZONE 'Asia/Kolkata')::date),$11,$12,$13,$14,$15,$16) RETURNING *`, [d.name, d.contact_person ?? null, d.phone ?? null, d.email ?? null, d.rera_no ?? null, d.commission_pct ?? 0, d.commission_basis ?? 'collection',
      d.sponsor_id ?? null, d.designation ?? null, d.joined_on ?? null, d.whatsapp ?? null, d.address ?? null, d.nominee_name ?? null, d.nominee_relation ?? null, d.nominee_phone ?? null, d.rera_valid_till ?? null]))[0];
    await this.audit.log(u, 'crm.partner.create', 'crm_partner', r.id, {}); return r;
  }
  @Perm('crm.leads.all') @Patch('crm/partners/:id') async updPartner(@Param('id') id: string, @Body() b: any) {
    const d = pick(b, { name: 'string', contact_person: 'string', phone: 'string', email: 'email', rera_no: 'string', commission_pct: { type: 'number', min: 0, max: 20 }, commission_basis: { type: 'string', enum: ['booking', 'collection'] }, is_active: 'bool', ...PARTNER_EXTRA }, true); const k = Object.keys(d); if (!k.length) throw new BadRequestException('Nothing to update');
    if (d.sponsor_id) { // a partner cannot sit under himself or under his own team (that would make a loop)
      const loop = await this.db.one(`WITH RECURSIVE up AS (SELECT id, sponsor_id, 1 lvl FROM crm_partners WHERE id=$1 UNION ALL SELECT p.id, p.sponsor_id, up.lvl+1 FROM crm_partners p JOIN up ON p.id=up.sponsor_id WHERE up.lvl < 50) SELECT 1 x FROM up WHERE id=$2 LIMIT 1`, [d.sponsor_id, idParam(id)]);
      if (loop) throw new BadRequestException('This sponsor is in the partner\'s own team – choose someone above'); }
    return (await this.db.q(`UPDATE crm_partners SET ${k.map((x, i) => `"${x}"=$${i + 2}`).join(',')} WHERE id=$1 RETURNING *`, [idParam(id), ...k.map(x => d[x])]))[0];
  }

  // ---------------------------------------------------------------- lead sources (website, Facebook, Instagram, WhatsApp)
  @Perm('crm.leads.all', 'settings.manage') @Get('crm/sources') async sources() {
    const s = await this.core.ensureKeys();
    return { all_sources: await this.core.sourceNames(), connections: ((s as any).connections ?? []).map((c: any) => ({ id: c.id, platform: c.platform, label: c.label ?? '', link: c.link ?? '', note: c.note ?? '', active: c.active !== false, has_key: !!c.key_enc, created_at: c.created_at })), website_key: s.website_key, verify_token: s.verify_token, fb_page_id: s.fb_page_id, fb_form_ids: s.fb_form_ids, has_fb_token: !!s.fb_token_enc, has_app_secret: !!s.app_secret_enc, wa_phone_number_id: s.wa_phone_number_id, auto_assign: s.auto_assign, active_lead_limit: Number((s as any).active_lead_limit ?? 0),
      counts: await this.db.q(`SELECT source, count(*)::int n, count(*) FILTER (WHERE created_at > now() - interval '7 days')::int week FROM crm_leads GROUP BY source ORDER BY 2 DESC`) };
  }
  @Perm('settings.manage', 'crm.leads.all') @Put('crm/sources') async putSources(@Body() b: any, @User() u: AuthUser) {
    const d = pick(b, { fb_page_id: 'string', fb_form_ids: 'string[]', fb_token: 'string', app_secret: 'string', wa_phone_number_id: 'string', auto_assign: 'bool', regenerate_website_key: 'bool', active_lead_limit: { type: 'int', min: 0, max: 5000 } }, true);
    const s = await this.core.ensureKeys();
    if (d.fb_page_id !== undefined) s.fb_page_id = (d.fb_page_id ?? '').replace(/\D/g, '');
    if (d.fb_form_ids !== undefined) s.fb_form_ids = (d.fb_form_ids ?? []).map((x: string) => x.replace(/\D/g, '')).filter(Boolean).slice(0, 20);
    if (d.fb_token) s.fb_token_enc = encrypt(d.fb_token); if (d.fb_token === null) s.fb_token_enc = null;
    if (d.app_secret) s.app_secret_enc = encrypt(d.app_secret); if (d.app_secret === null) s.app_secret_enc = null;
    if (d.wa_phone_number_id !== undefined) s.wa_phone_number_id = (d.wa_phone_number_id ?? '').replace(/\D/g, '');
    if (d.auto_assign !== undefined) s.auto_assign = d.auto_assign;
    if (d.active_lead_limit !== undefined) (s as any).active_lead_limit = d.active_lead_limit;
    if (d.regenerate_website_key) s.website_key = crypto.randomBytes(12).toString('base64url');
    await this.core.saveSourceSettings(s); await this.audit.log(u, 'crm.sources.update', 'settings', null, { fb_page_id: s.fb_page_id, forms: s.fb_form_ids.length, token: !!d.fb_token });
    return this.sources();
  }
  /** Other lead channels (99acres, MagicBricks, Instagram, YouTube …): page / profile link, their API key or token (kept encrypted), and a ready webhook link per channel. */
  @Perm('settings.manage', 'crm.leads.all') @Put('crm/sources/connections') async putConnection(@Body() b: any, @User() u: AuthUser) {
    const d = pick(b, { id: 'string', platform: { type: 'string', required: true }, label: { type: 'string', maxLen: 80 }, link: { type: 'string', maxLen: 400 }, key: { type: 'string', maxLen: 500 }, note: { type: 'text', maxLen: 500 }, active: 'bool' });
    d.platform = await this.core.checkSource(d.platform);
    if (d.link && !/^https?:\/\/\S+$/i.test(d.link)) throw new BadRequestException('The link must start with https://');
    const s: any = await this.core.ensureKeys(); const list: any[] = Array.isArray(s.connections) ? s.connections : [];
    let c = d.id ? list.find(x => x.id === d.id) : null; if (d.id && !c) throw new NotFoundException('Connection not found');
    if (!c) { if (list.length >= 40) throw new BadRequestException('At most 40 connections'); c = { id: crypto.randomBytes(6).toString('hex'), created_at: new Date().toISOString(), active: true }; list.push(c); }
    c.platform = d.platform; if (d.label !== undefined) c.label = d.label; if (d.link !== undefined) c.link = d.link; if (d.note !== undefined) c.note = d.note; if (d.active !== undefined) c.active = d.active;
    if (d.key) c.key_enc = encrypt(d.key); if (d.key === null) c.key_enc = null;
    s.connections = list; await this.core.saveSourceSettings(s); await this.audit.log(u, 'crm.sources.connection', 'settings', null, null, { platform: c.platform, key_changed: d.key !== undefined });
    return this.sources();
  }
  @Perm('settings.manage', 'crm.leads.all') @Post('crm/sources/connections/:id/remove') async delConnection(@Param('id') id: string, @User() u: AuthUser) {
    const s: any = await this.core.ensureKeys(); const before = (s.connections ?? []).length; s.connections = (s.connections ?? []).filter((x: any) => x.id !== id);
    if (s.connections.length === before) throw new NotFoundException('Connection not found'); await this.core.saveSourceSettings(s); await this.audit.log(u, 'crm.sources.connection_removed', 'settings', null, null, { id }); return this.sources();
  }
  /** Facebook: list the lead forms of the connected page (to choose which to pull). */
  @Perm('crm.leads.all', 'settings.manage') @Get('crm/sources/facebook/forms') async fbForms() {
    const s = await this.core.sourceSettings(); const tok = decrypt(s.fb_token_enc); if (!tok || !s.fb_page_id) throw new BadRequestException('Enter the Facebook Page ID and Page access token first');
    const r = await fetch(`https://graph.facebook.com/v21.0/${s.fb_page_id}/leadgen_forms?fields=id,name,status,leads_count&limit=50&access_token=${encodeURIComponent(tok)}`); const j: any = await r.json();
    if (!r.ok) throw new BadRequestException('Facebook: ' + (j?.error?.message ?? r.status)); return j.data ?? [];
  }
  /** Facebook: fetch the latest leads of the chosen forms now (also catches anything the webhook missed). */
  @Perm('crm.leads.all', 'settings.manage') @Post('crm/sources/facebook/pull') async fbPull(@User() u: AuthUser) {
    const s = await this.core.sourceSettings(); const tok = decrypt(s.fb_token_enc); if (!tok) throw new BadRequestException('Facebook page is not connected');
    let forms: string[] = s.fb_form_ids; if (!forms.length) forms = (await this.fbForms()).map((f: any) => f.id);
    let added = 0, dup = 0; const errors: string[] = [];
    for (const f of forms) {
      const r = await fetch(`https://graph.facebook.com/v21.0/${f}/leads?fields=id,created_time,field_data,ad_name,platform&limit=100&access_token=${encodeURIComponent(tok)}`); const j: any = await r.json();
      if (!r.ok) { errors.push(`Form ${f}: ${j?.error?.message ?? r.status}`); continue; }
      for (const l of j.data ?? []) { try { const x = await this.core.capture({ ...fbFields(l.field_data ?? []), source: l.platform === 'ig' ? 'Instagram' : 'Facebook', note: l.ad_name ? `Ad: ${l.ad_name}` : null, external_ref: 'fb:' + l.id }); x.duplicate ? dup++ : added++; } catch (e: any) { errors.push(e.message); } }
    }
    await this.audit.log(u, 'crm.sources.fb_pull', 'settings', null, { added }); return { added, duplicates: dup, errors: errors.slice(0, 20) };
  }
}

/** Public endpoints: website enquiry form + Meta (Facebook / Instagram / WhatsApp) webhooks. No login; protected by keys / tokens / signatures. */
const hits = new Map<string, number[]>();
function rateOk(ip: string, max = 20) { const now = Date.now(); const a = (hits.get(ip) ?? []).filter(t => now - t < 3600e3); if (a.length >= max) return false; a.push(now); hits.set(ip, a); if (hits.size > 5000) hits.clear(); return true; }
const esc = (s: any) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));

@Controller('public/crm')
export class CrmPublicController {
  private log = new Logger('CRM-public');
  constructor(private db: Db, private core: CrmCore) {}

  /** A ready enquiry page: share the link on WhatsApp / Instagram bio / QR code, or put it on the website in an <iframe>. */
  @Public() @Get('form/:key') async form(@Param('key') key: string, @Query('src') src: string, @Query('project') proj: string, @Query('c') code: string, @Res() res: any) {
    const s = await this.core.sourceSettings(); if (!s.website_key || key !== s.website_key) { res.status(404).send('Not found'); return; }
    const projects = await this.db.q(`SELECT id, name FROM projects WHERE for_sale ORDER BY name`); const srcNames = await this.core.sourceNames();
    const camp = await this.core.byCode(code); if (camp?.project_id && !proj) proj = String(camp.project_id);
    const brand = (await this.db.one(`SELECT value FROM system_settings WHERE key='branding'`))?.value ?? {};
    res.setHeader('Content-Type', 'text/html; charset=utf-8'); res.removeHeader('X-Frame-Options'); // may be shown inside the company website (iframe)
    res.send(`<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Enquiry – ${esc(brand.company_name ?? 'Shree Deshik Infra')}</title>
<style>body{margin:0;font:16px/1.5 system-ui,Segoe UI,sans-serif;background:#f6f4f1;color:#222}.c{max-width:440px;margin:0 auto;padding:22px}.card{background:#fff;border-radius:18px;padding:22px;box-shadow:0 8px 30px #0001}
h1{font-size:21px;margin:0 0 4px}p{color:#666;margin:0 0 16px;font-size:14px}label{display:block;font-size:13px;font-weight:600;margin:12px 0 4px}input,select,textarea{width:100%;box-sizing:border-box;border:1px solid #ddd;border-radius:10px;padding:11px;font:inherit}
button{margin-top:18px;width:100%;border:0;border-radius:12px;padding:13px;font:700 16px system-ui;color:#fff;background:#E4773C}.hp{position:absolute;left:-9999px}</style></head>
<body><div class="c"><div class="card"><h1>${esc(brand.company_name ?? 'Shree Deshik Infra')}</h1><p>Share your details – our team will call you shortly.</p>
<form method="post" action="../lead/${esc(key)}"><input type="hidden" name="source" value="${esc(srcNames.find(x => x === src) ?? 'Website')}"><input type="hidden" name="c" value="${esc(/^[A-Za-z0-9-]{3,24}$/.test(code ?? '') ? code : '')}"><input type="hidden" name="thanks" value="1"><input class="hp" name="website" tabindex="-1" autocomplete="off">
<label>Full name *</label><input name="name" required maxlength="100"><label>Mobile number *</label><input name="phone" required inputmode="numeric" pattern="[0-9+ ]{10,15}">
<label>Project</label><select name="project_id"><option value="">Any</option>${projects.map((p: any) => `<option value="${p.id}" ${String(p.id) === proj ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select>
<label>Message</label><textarea name="message" rows="3" maxlength="500"></textarea><button>Send enquiry</button></form></div></div></body></html>`);
  }

  /** Website / landing page / any form: POST name, phone (+ email, project_id or project, message, source). JSON or normal form post. */
  @Public() @Post('lead/:key') async webLead(@Param('key') key: string, @Body() b: any, @Req() req: any, @Res() res: any) {
    const s = await this.core.sourceSettings(); const html = !!b?.thanks || !String(req.headers['content-type'] ?? '').includes('json');
    if (!s.website_key || key !== s.website_key) { res.status(404).json({ message: 'Unknown form key' }); return; }
    if (b?.website) { res.status(200).send(html ? 'Thank you' : { ok: true }); return; } // honeypot – bots fill hidden fields
    if (!rateOk(req.ip ?? 'x')) { res.status(429).json({ message: 'Too many enquiries, please try later' }); return; }
    try {
      const camp = await this.core.byCode(b?.c ?? req.query?.c); const srcNames = await this.core.sourceNames();
      const pick1 = (x: any) => srcNames.find(n => n === x);
      const pid = Number(b?.project_id) || camp?.project_id || null;
      await this.core.capture({ name: String(b?.name ?? '').slice(0, 100) || null, phone: String(b?.phone ?? b?.mobile ?? ''), email: /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(b?.email ?? '') ? b.email : null, city: b?.city ? String(b.city).slice(0, 60) : null,
        project_id: pid && (await this.db.one('SELECT id FROM projects WHERE id=$1', [pid])) ? pid : null, project_name: b?.project ? String(b.project) : null,
        source: camp?.source ?? pick1(b?.source) ?? pick1(req.query?.source) ?? 'Website', note: [camp ? `Campaign: ${camp.title}` : '', b?.message ? String(b.message).slice(0, 500) : ''].filter(Boolean).join(' – ') || null,
        campaign_id: camp?.campaign_id ?? null, placement_id: camp?.placement_id ?? null });
    } catch (e: any) { if (html) { res.status(400).send(`<p style="font:16px system-ui;padding:30px">${esc(e.message)} <a href="javascript:history.back()">Back</a></p>`); return; } res.status(400).json({ message: e.message }); return; }
    if (html) { res.status(200).setHeader('Content-Type', 'text/html; charset=utf-8'); res.send(`<div style="font:18px system-ui;text-align:center;padding:60px 20px"><div style="font-size:50px">✅</div><b>Thank you!</b><p style="color:#666">Our team will call you shortly.</p></div>`); return; }
    res.status(201).json({ ok: true });
  }

  /** Meta webhook verification (Facebook Page leadgen + WhatsApp Business). */
  @Public() @Get('meta-webhook') async verify(@Query() q: any, @Res() res: any) {
    const s = await this.core.sourceSettings();
    if (q['hub.mode'] === 'subscribe' && s.verify_token && q['hub.verify_token'] === s.verify_token) { res.status(200).send(String(q['hub.challenge'] ?? '')); return; }
    res.status(403).send('Forbidden');
  }
  @Public() @Post('meta-webhook') async hook(@Body() b: any, @Req() req: any, @Headers('x-hub-signature-256') sig: string, @Res() res: any) {
    const s = await this.core.sourceSettings(); const secret = decrypt(s.app_secret_enc);
    if (secret) { const exp = 'sha256=' + crypto.createHmac('sha256', secret).update(req.rawBody ?? Buffer.from(JSON.stringify(b ?? {}))).digest('hex');
      if (!sig || sig.length !== exp.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(exp))) { res.status(401).send('Bad signature'); return; } }
    res.status(200).send('EVENT_RECEIVED'); // answer Meta at once; process after
    try {
      for (const e of b?.entry ?? []) for (const ch of e.changes ?? []) {
        if (b.object === 'page' && ch.field === 'leadgen' && ch.value?.leadgen_id) await this.core.facebookLead(String(ch.value.leadgen_id), s);
        if (b.object === 'whatsapp_business_account' && ch.field === 'messages') {
          const contacts = ch.value?.contacts ?? [];
          for (const m of ch.value?.messages ?? []) {
            const name = contacts.find((c: any) => c.wa_id === m.from)?.profile?.name ?? null; const text = m.text?.body ?? m.button?.text ?? m.interactive?.button_reply?.title ?? `[${m.type}]`;
            await this.core.capture({ name, phone: String(m.from), source: 'WhatsApp', note: String(text).slice(0, 400), external_ref: 'wa:' + m.id, quiet_duplicate: true });
          }
        }
      }
    } catch (e: any) { this.log.warn('Meta webhook: ' + e.message); }
  }
}
