import { BadRequestException, Body, ConflictException, Controller, ForbiddenException, Get, NotFoundException, OnModuleDestroy, OnModuleInit, Param, Patch, Post, Query, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import crypto from 'node:crypto';
import { Db } from '../core/db';
import { Audit } from '../core/audit';
import { Files } from '../core/files';
import { Notify } from '../core/notify';
import { AuthUser, Perm, User, can } from '../core/auth';
import { idParam, pick } from '../core/validate';
import { istDate } from './calc';
import { CrmCore } from './crm';

const SRC_KINDS = ['digital', 'portal', 'physical', 'print', 'event', 'direct', 'partner', 'other'];
const CTYPES = ['digital', 'portal', 'physical', 'print', 'event', 'other'];
const CSTATUS = ['planned', 'running', 'paused', 'completed', 'cancelled'];
const PKINDS = ['hoarding', 'banner', 'flex', 'pamphlet', 'expo', 'newspaper', 'event', 'other'];
const newCode = (p: string) => p + crypto.randomBytes(4).toString('hex').toUpperCase().slice(0, 6);
const num = (v: any) => v == null ? null : Number(v);
/** Lead numbers per campaign: first-touch leads, all enquiries (touches), site visits, bookings. */
const METRICS = `(SELECT count(*)::int FROM crm_leads l WHERE l.campaign_id=c.id) leads,
  (SELECT count(*)::int FROM crm_lead_touches t WHERE t.campaign_id=c.id) enquiries,
  (SELECT count(DISTINCT v.lead_id)::int FROM crm_visits v JOIN crm_leads l ON l.id=v.lead_id WHERE l.campaign_id=c.id AND v.status <> 'scheduled') visits,
  (SELECT count(*)::int FROM crm_leads l WHERE l.campaign_id=c.id AND l.status='booked') booked,
  COALESCE((SELECT sum(s.amount) FROM crm_campaign_spends s WHERE s.campaign_id=c.id AND s.status='approved'),0)::float spent,
  COALESCE((SELECT sum(s.amount) FROM crm_campaign_spends s WHERE s.campaign_id=c.id AND s.status='pending'),0)::float spend_pending`;

/** #39 — marketing campaigns, physical placements (hoardings …), spends, field checks, admin-managed lead sources. Leads stay in the one CRM. */
@Controller()
export class CampaignsController implements OnModuleInit, OnModuleDestroy {
  private timer?: NodeJS.Timeout;
  constructor(private db: Db, private audit: Audit, private files: Files, private notify: Notify, private core: CrmCore) {}
  onModuleInit() { if (process.env.NODE_ENV !== 'test') this.timer = setInterval(() => this.renewals().catch(e => console.warn('campaign renewals', e.message)), 3600_000); }
  onModuleDestroy() { if (this.timer) clearInterval(this.timer); }

  private mkt(u: AuthUser) { if (!can(u, 'crm.campaigns') && !can(u, 'crm.leads.all')) throw new ForbiddenException('Marketing rights needed'); }

  // ---------------------------------------------------------------- lead sources
  @Get('crm/lead-sources') async sources(@User() u: AuthUser) {
    if (!['crm.leads.own', 'crm.leads.all', 'crm.campaigns', 'settings.manage'].some(p => can(u, p))) throw new ForbiddenException();
    return this.db.q(`SELECT s.*, (SELECT count(*)::int FROM crm_leads l WHERE lower(l.source)=lower(s.name)) leads FROM crm_lead_sources s ORDER BY s.is_active DESC, s.is_system DESC, s.name`);
  }
  /** Admin / Super Admin: add a source (e.g. "Hoarding – Vapi highway", "Facebook – Diwali offer"). */
  @Perm('settings.manage') @Post('crm/lead-sources') async addSource(@Body() b: any, @User() u: AuthUser) {
    const d = pick(b, { name: { type: 'string', required: true, maxLen: 60 }, kind: { type: 'string', enum: SRC_KINDS } });
    const name = String(d.name).trim().replace(/\s+/g, ' '); if (name.length < 2) throw new BadRequestException('Name is too short');
    if (await this.db.one('SELECT 1 FROM crm_lead_sources WHERE lower(name)=lower($1)', [name])) throw new ConflictException('This source already exists');
    const r = await this.db.one('INSERT INTO crm_lead_sources(name, kind, created_by) VALUES ($1,$2,$3) RETURNING *', [name, d.kind ?? 'other', u.userId]);
    this.core.clearSourceCache(); await this.audit.log(u, 'create', 'crm_lead_sources', r.id, null, r); return r;
  }
  @Perm('settings.manage') @Patch('crm/lead-sources/:id') async editSource(@Param('id') id: string, @Body() b: any, @User() u: AuthUser) {
    const d = pick(b, { name: { type: 'string', maxLen: 60 }, kind: { type: 'string', enum: SRC_KINDS }, is_active: 'bool' }, true);
    const s = await this.db.one('SELECT * FROM crm_lead_sources WHERE id=$1', [idParam(id)]); if (!s) throw new NotFoundException();
    const name = d.name != null ? String(d.name).trim().replace(/\s+/g, ' ') : s.name;
    if (name !== s.name) {
      if (s.is_system) throw new BadRequestException('Built-in sources cannot be renamed (they are used by the website / Facebook connections). Add a new source instead.');
      if (await this.db.one('SELECT 1 FROM crm_lead_sources WHERE lower(name)=lower($1) AND id<>$2', [name, s.id])) throw new ConflictException('This source already exists');
    }
    if (d.is_active === false && ['Website', 'Walk-in', 'Other'].includes(s.name)) throw new BadRequestException('This source is needed by the system and cannot be switched off');
    const r = await this.db.tx(async c => {
      const x = (await c.query('UPDATE crm_lead_sources SET name=$2, kind=COALESCE($3,kind), is_active=COALESCE($4,is_active) WHERE id=$1 RETURNING *', [s.id, name, d.kind ?? null, d.is_active ?? null])).rows[0];
      if (name !== s.name) { await c.query('UPDATE crm_leads SET source=$2 WHERE source=$1', [s.name, name]); await c.query('UPDATE crm_lead_touches SET source=$2 WHERE source=$1', [s.name, name]); await c.query('UPDATE crm_campaigns SET source=$2 WHERE source=$1', [s.name, name]); }
      return x;
    });
    this.core.clearSourceCache(); await this.audit.log(u, 'update', 'crm_lead_sources', s.id, s, r); return r;
  }

  // ---------------------------------------------------------------- campaigns
  private campFields(b: any, partial: boolean) {
    return pick(b, { name: { type: 'string', required: !partial, maxLen: 120 }, project_id: 'int', source: { type: 'string', required: !partial }, ctype: { type: 'string', enum: CTYPES },
      owner_user_id: 'int', department: { type: 'string', maxLen: 80 }, agency: { type: 'string', maxLen: 120 }, start_date: 'date', end_date: 'date', budget: { type: 'money', min: 0 },
      status: { type: 'string', enum: CSTATUS }, notes: { type: 'text', maxLen: 2000 } }, partial);
  }
  @Get('crm/campaigns') async list(@Query() q: any, @User() u: AuthUser) {
    this.mkt(u); const p: any[] = []; const w: string[] = ['true'];
    if (q.project_id) { p.push(Number(q.project_id) || 0); w.push(`c.project_id=$${p.length}`); }
    if (q.status && CSTATUS.includes(q.status)) { p.push(q.status); w.push(`c.status=$${p.length}`); }
    if (q.mine === '1') { p.push(u.userId); w.push(`c.owner_user_id=$${p.length}`); }
    return this.db.q(`SELECT c.*, c.budget::float, pr.name project, ou.email owner_email, COALESCE(oe.first_name || ' ' || COALESCE(oe.last_name,''), ou.email) owner_name,
        (SELECT count(*)::int FROM crm_campaign_placements x WHERE x.campaign_id=c.id AND x.removed_on IS NULL) placements, ${METRICS}
      FROM crm_campaigns c LEFT JOIN projects pr ON pr.id=c.project_id LEFT JOIN users ou ON ou.id=c.owner_user_id LEFT JOIN employees oe ON oe.id=ou.employee_id
      WHERE ${w.join(' AND ')} ORDER BY (c.status='running') DESC, c.start_date DESC NULLS LAST, c.id DESC`, p);
  }
  @Post('crm/campaigns') async create(@Body() b: any, @User() u: AuthUser) {
    this.mkt(u); const d = this.campFields(b, false); d.source = await this.core.checkSource(d.source);
    if (d.end_date && d.start_date && d.end_date < d.start_date) throw new BadRequestException('End date is before the start date');
    const r = await this.db.one(`INSERT INTO crm_campaigns(code, name, project_id, source, ctype, owner_user_id, department, agency, start_date, end_date, budget, status, notes, created_by)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) RETURNING *`, [newCode('C'), d.name, d.project_id ?? null, d.source, d.ctype ?? 'digital', d.owner_user_id ?? u.userId, d.department ?? null, d.agency ?? null,
      d.start_date ?? null, d.end_date ?? null, d.budget ?? null, d.status ?? 'planned', d.notes ?? null, u.userId]);
    await this.audit.log(u, 'create', 'crm_campaigns', r.id); return this.one(String(r.id), u);
  }
  @Patch('crm/campaigns/:id') async edit(@Param('id') id: string, @Body() b: any, @User() u: AuthUser) {
    this.mkt(u); const c = await this.db.one('SELECT * FROM crm_campaigns WHERE id=$1', [idParam(id)]); if (!c) throw new NotFoundException();
    const d = this.campFields(b, true); if (d.source !== undefined) d.source = await this.core.checkSource(d.source);
    const k = Object.keys(d); if (!k.length) return this.one(id, u);
    await this.db.q(`UPDATE crm_campaigns SET ${k.map((x, i) => `"${x}"=$${i + 2}`).join(', ')}, updated_at=now() WHERE id=$1`, [c.id, ...k.map(x => d[x])]);
    await this.audit.log(u, 'update', 'crm_campaigns', c.id, null, d); return this.one(id, u);
  }
  @Get('crm/campaigns/:id') async one(@Param('id') id: string, @User() u: AuthUser) {
    this.mkt(u);
    const c = await this.db.one(`SELECT c.*, c.budget::float, pr.name project, ${METRICS} FROM crm_campaigns c LEFT JOIN projects pr ON pr.id=c.project_id WHERE c.id=$1`, [idParam(id)]); if (!c) throw new NotFoundException();
    const placements = await this.db.q(`SELECT x.*, x.cost::float, (x.expires_on - $2::date) days_left,
        (SELECT count(*)::int FROM crm_leads l WHERE l.placement_id=x.id) leads,
        (SELECT row_to_json(k) FROM (SELECT ch.condition, ch.at, ch.photo_file_id, ch.note FROM crm_placement_checks ch WHERE ch.placement_id=x.id ORDER BY ch.at DESC LIMIT 1) k) last_check
      FROM crm_campaign_placements x WHERE x.campaign_id=$1 ORDER BY x.removed_on NULLS FIRST, x.id`, [c.id, istDate()]);
    const spends = await this.db.q(`SELECT s.*, s.amount::float, ru.email reviewed_by_email, cu.email created_by_email FROM crm_campaign_spends s LEFT JOIN users ru ON ru.id=s.reviewed_by LEFT JOIN users cu ON cu.id=s.created_by WHERE s.campaign_id=$1 ORDER BY s.spent_on DESC, s.id DESC`, [c.id]);
    const leads = await this.db.q(`SELECT l.id, l.name, l.status, l.source, l.created_at, pl.title placement FROM crm_leads l LEFT JOIN crm_campaign_placements pl ON pl.id=l.placement_id WHERE l.campaign_id=$1 ORDER BY l.created_at DESC LIMIT 200`, [c.id]);
    const key = (await this.core.ensureKeys()).website_key;
    return { ...c, placements, spends, lead_list: leads, tracking: { form_path: key ? `/public/crm/form/${key}?c=${c.code}` : null } };
  }

  // ---------------------------------------------------------------- placements (hoardings, banners, pamphlet areas …)
  private plFields(b: any, partial: boolean) {
    return pick(b, { kind: { type: 'string', enum: PKINDS }, title: { type: 'string', required: !partial, maxLen: 160 }, address: { type: 'text', maxLen: 400 }, lat: { type: 'number', min: -90, max: 90 }, lng: { type: 'number', min: -180, max: 180 },
      vendor: { type: 'string', maxLen: 120 }, cost: { type: 'money', min: 0 }, installed_on: 'date', expires_on: 'date', removed_on: 'date', notes: { type: 'text', maxLen: 1000 } }, partial);
  }
  @Post('crm/campaigns/:id/placements') async addPlacement(@Param('id') id: string, @Body() b: any, @User() u: AuthUser) {
    this.mkt(u); const c = await this.db.one('SELECT id FROM crm_campaigns WHERE id=$1', [idParam(id)]); if (!c) throw new NotFoundException();
    const d = this.plFields(b, false); if (d.expires_on && d.installed_on && d.expires_on < d.installed_on) throw new BadRequestException('Expiry is before installation');
    const r = await this.db.one(`INSERT INTO crm_campaign_placements(campaign_id, code, kind, title, address, lat, lng, vendor, cost, installed_on, expires_on, notes, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING *`,
      [c.id, newCode('H'), d.kind ?? 'hoarding', d.title, d.address ?? null, d.lat ?? null, d.lng ?? null, d.vendor ?? null, d.cost ?? null, d.installed_on ?? null, d.expires_on ?? null, d.notes ?? null, u.userId]);
    await this.audit.log(u, 'create', 'crm_campaign_placements', r.id); return r;
  }
  @Patch('crm/placements/:id') async editPlacement(@Param('id') id: string, @Body() b: any, @User() u: AuthUser) {
    this.mkt(u); const x = await this.db.one('SELECT * FROM crm_campaign_placements WHERE id=$1', [idParam(id)]); if (!x) throw new NotFoundException();
    const d = this.plFields(b, true); const k = Object.keys(d); if (!k.length) return x;
    if (d.expires_on !== undefined && d.expires_on !== x.expires_on) (d as any).reminded_for = null;
    const keys = Object.keys(d);
    const r = await this.db.one(`UPDATE crm_campaign_placements SET ${keys.map((y, i) => `"${y}"=$${i + 2}`).join(', ')} WHERE id=$1 RETURNING *`, [x.id, ...keys.map(y => (d as any)[y])]);
    await this.audit.log(u, 'update', 'crm_campaign_placements', x.id, null, d); return r;
  }
  @Post('crm/placements/:id/photo') @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 10 << 20 } }))
  async placementPhoto(@Param('id') id: string, @UploadedFile() file: any, @User() u: AuthUser) {
    this.mkt(u); const x = await this.db.one('SELECT id FROM crm_campaign_placements WHERE id=$1', [idParam(id)]); if (!x) throw new NotFoundException();
    const f = await this.files.save(file, 'marketing', null, u); await this.db.q('UPDATE crm_campaign_placements SET photo_file_id=$2 WHERE id=$1', [x.id, f.id]); return { file_id: f.id };
  }
  /** Field check from the phone: photo + GPS + condition. A first check with GPS also fills the placement's map pin. */
  @Post('crm/placements/:id/checks') @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 10 << 20 } }))
  async check(@Param('id') id: string, @UploadedFile() file: any, @Body() b: any, @User() u: AuthUser) {
    this.mkt(u); const x = await this.db.one('SELECT * FROM crm_campaign_placements WHERE id=$1', [idParam(id)]); if (!x) throw new NotFoundException();
    const d = pick(b, { lat: { type: 'number', min: -90, max: 90 }, lng: { type: 'number', min: -180, max: 180 }, condition: { type: 'string', enum: ['ok', 'damaged', 'missing', 'removed'] }, note: { type: 'text', maxLen: 500 } });
    const f = file?.buffer?.length ? await this.files.save(file, 'marketing', null, u) : null;
    const r = await this.db.one('INSERT INTO crm_placement_checks(placement_id, photo_file_id, lat, lng, condition, note, by_user) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *', [x.id, f?.id ?? null, d.lat ?? null, d.lng ?? null, d.condition ?? 'ok', d.note ?? null, u.userId]);
    if (x.lat == null && d.lat != null && d.lng != null) await this.db.q('UPDATE crm_campaign_placements SET lat=$2, lng=$3 WHERE id=$1', [x.id, d.lat, d.lng]);
    if (!x.photo_file_id && f) await this.db.q('UPDATE crm_campaign_placements SET photo_file_id=$2 WHERE id=$1', [x.id, f.id]);
    if (d.condition === 'removed' && !x.removed_on) await this.db.q('UPDATE crm_campaign_placements SET removed_on=$2 WHERE id=$1', [x.id, istDate()]);
    if (d.condition === 'damaged' || d.condition === 'missing') {
      const c = await this.db.one('SELECT owner_user_id, name FROM crm_campaigns WHERE id=$1', [x.campaign_id]);
      if (c?.owner_user_id && c.owner_user_id !== u.userId) await this.notify.send([c.owner_user_id], `⚠️ ${x.title}: ${d.condition}`, `${c.name}${d.note ? ' – ' + d.note : ''}`, 'crm');
    }
    return r;
  }

  // ---------------------------------------------------------------- spends (bills) → Accounts approves
  @Post('crm/campaigns/:id/spends') @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 10 << 20 } }))
  async addSpend(@Param('id') id: string, @UploadedFile() file: any, @Body() b: any, @User() u: AuthUser) {
    this.mkt(u); const c = await this.db.one('SELECT id, name FROM crm_campaigns WHERE id=$1', [idParam(id)]); if (!c) throw new NotFoundException();
    const d = pick(b, { amount: { type: 'money', required: true, min: 1 }, spent_on: { type: 'date', required: true }, vendor: { type: 'string', maxLen: 120 }, note: { type: 'text', maxLen: 500 }, placement_id: 'int' });
    if (d.placement_id && !(await this.db.one('SELECT 1 FROM crm_campaign_placements WHERE id=$1 AND campaign_id=$2', [d.placement_id, c.id]))) throw new BadRequestException('That placement is not in this campaign');
    const f = file?.buffer?.length ? await this.files.save(file, 'marketing', null, u) : null;
    const r = await this.db.one('INSERT INTO crm_campaign_spends(campaign_id, placement_id, amount, spent_on, vendor, note, bill_file_id, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *',
      [c.id, d.placement_id ?? null, d.amount, d.spent_on, d.vendor ?? null, d.note ?? null, f?.id ?? null, u.userId]);
    const acc = (await this.db.q(`SELECT DISTINCT u.id FROM users u JOIN roles r ON r.id=u.role_id WHERE u.is_active AND u.id<>$1 AND ('*' = ANY(r.permissions) OR 'payments.record' = ANY(r.permissions))`, [u.userId])).map((x: any) => x.id);
    await this.notify.send(acc, '🧾 Marketing bill to check', `${c.name}: ₹${d.amount}${d.vendor ? ' – ' + d.vendor : ''}`, 'accounts');
    await this.audit.log(u, 'create', 'crm_campaign_spends', r.id, null, { amount: d.amount }); return r;
  }
  @Get('crm/campaign-spends') async spends(@Query('status') status: string, @User() u: AuthUser) {
    if (!can(u, 'payments.record') && !can(u, 'accounts.manage') && !can(u, 'crm.leads.all')) throw new ForbiddenException();
    return this.db.q(`SELECT s.*, s.amount::float, c.name campaign, c.code, pr.name project, cu.email created_by_email FROM crm_campaign_spends s JOIN crm_campaigns c ON c.id=s.campaign_id LEFT JOIN projects pr ON pr.id=c.project_id LEFT JOIN users cu ON cu.id=s.created_by
      WHERE ($1::text IS NULL OR s.status=$1) ORDER BY s.created_at DESC LIMIT 300`, [['pending', 'approved', 'rejected'].includes(status) ? status : null]);
  }
  @Post('crm/campaign-spends/:id/review') async review(@Param('id') id: string, @Body() b: any, @User() u: AuthUser) {
    if (!can(u, 'payments.record') && !can(u, 'accounts.manage')) throw new ForbiddenException('Only Accounts can approve marketing bills');
    const d = pick(b, { decision: { type: 'string', required: true, enum: ['approve', 'reject'] }, note: { type: 'string', maxLen: 300 } });
    const s = await this.db.one('SELECT * FROM crm_campaign_spends WHERE id=$1', [idParam(id)]); if (!s) throw new NotFoundException();
    if (s.status !== 'pending') throw new ConflictException('Already decided'); if (s.created_by === u.userId) throw new ForbiddenException('You added this bill – someone else must approve it');
    if (d.decision === 'reject' && !d.note) throw new BadRequestException('Write why it is rejected');
    const r = await this.db.one('UPDATE crm_campaign_spends SET status=$2, reviewed_by=$3, reviewed_at=now(), review_note=$4 WHERE id=$1 RETURNING *', [s.id, d.decision === 'approve' ? 'approved' : 'rejected', u.userId, d.note ?? null]);
    if (s.created_by) await this.notify.send([s.created_by], d.decision === 'approve' ? '✅ Marketing bill approved' : '↩️ Marketing bill rejected', `₹${s.amount}${d.note ? ' – ' + d.note : ''}`, 'crm');
    await this.audit.log(u, d.decision, 'crm_campaign_spends', s.id, null, d); return r;
  }

  // ---------------------------------------------------------------- reports
  @Get('crm/campaign-report') async report(@Query() q: any, @User() u: AuthUser) {
    this.mkt(u);
    const from = /^\d{4}-\d{2}-\d{2}$/.test(q.from ?? '') ? q.from : '2000-01-01', to = /^\d{4}-\d{2}-\d{2}$/.test(q.to ?? '') ? q.to : '2999-12-31';
    const proj = Number(q.project_id) || null;
    const bySource = await this.db.q(`SELECT l.source, count(*)::int leads, count(*) FILTER (WHERE l.status='booked')::int booked,
        count(*) FILTER (WHERE EXISTS (SELECT 1 FROM crm_visits v WHERE v.lead_id=l.id AND v.status<>'scheduled'))::int visits
      FROM crm_leads l WHERE (l.created_at AT TIME ZONE 'Asia/Kolkata')::date BETWEEN $1 AND $2 AND ($3::int IS NULL OR l.project_id=$3) GROUP BY 1 ORDER BY 2 DESC`, [from, to, proj]);
    const byCampaign = await this.db.q(`SELECT c.id, c.code, c.name, c.source, c.status, pr.name project, c.budget::float,
        (SELECT count(*)::int FROM crm_leads l WHERE l.campaign_id=c.id AND (l.created_at AT TIME ZONE 'Asia/Kolkata')::date BETWEEN $1 AND $2) leads,
        (SELECT count(*)::int FROM crm_leads l WHERE l.campaign_id=c.id AND l.status='booked' AND (l.created_at AT TIME ZONE 'Asia/Kolkata')::date BETWEEN $1 AND $2) booked,
        COALESCE((SELECT sum(s.amount) FROM crm_campaign_spends s WHERE s.campaign_id=c.id AND s.status='approved' AND s.spent_on BETWEEN $1 AND $2),0)::float spent
      FROM crm_campaigns c LEFT JOIN projects pr ON pr.id=c.project_id WHERE ($3::int IS NULL OR c.project_id=$3) ORDER BY spent DESC, leads DESC`, [from, to, proj]);
    for (const c of byCampaign) { c.cost_per_lead = c.leads ? Math.round(c.spent / c.leads) : null; c.cost_per_booking = c.booked ? Math.round(c.spent / c.booked) : null; }
    const byProject = await this.db.q(`SELECT pr.id, pr.name, count(DISTINCT c.id)::int campaigns,
        COALESCE(sum(s.amount) FILTER (WHERE s.status='approved' AND s.spent_on BETWEEN $1 AND $2),0)::float spent
      FROM projects pr JOIN crm_campaigns c ON c.project_id=pr.id LEFT JOIN crm_campaign_spends s ON s.campaign_id=c.id GROUP BY pr.id, pr.name ORDER BY spent DESC`, [from, to]);
    const expiring = await this.db.q(`SELECT x.id, x.title, x.kind, x.expires_on, (x.expires_on - $1::date) days_left, c.name campaign, c.id campaign_id FROM crm_campaign_placements x JOIN crm_campaigns c ON c.id=x.campaign_id
      WHERE x.removed_on IS NULL AND x.expires_on IS NOT NULL AND x.expires_on <= $1::date + 30 ORDER BY x.expires_on`, [istDate()]);
    return { from, to, by_source: bySource, by_campaign: byCampaign, by_project: byProject, expiring };
  }

  /** Hoarding / banner renewal: tell the campaign owner and marketing 7 days and 1 day before it ends. */
  async renewals(day = istDate()) {
    const rows = await this.db.q(`SELECT x.*, (x.expires_on - $1::date) days_left, c.name campaign, c.owner_user_id FROM crm_campaign_placements x JOIN crm_campaigns c ON c.id=x.campaign_id
      WHERE x.removed_on IS NULL AND x.expires_on IS NOT NULL AND x.expires_on BETWEEN $1::date AND $1::date + 7
        AND (x.reminded_for IS NULL OR (x.expires_on - $1::date <= 1 AND x.reminded_for < x.expires_on - 1))`, [day]);
    if (!rows.length) return 0;
    const mkt = (await this.db.q(`SELECT DISTINCT u.id FROM users u JOIN roles r ON r.id=u.role_id WHERE u.is_active AND ('crm.campaigns' = ANY(r.permissions) OR EXISTS (SELECT 1 FROM user_extra_roles ur JOIN roles r2 ON r2.id=ur.role_id WHERE ur.user_id=u.id AND 'crm.campaigns' = ANY(r2.permissions)))`)).map((x: any) => x.id);
    for (const x of rows) {
      await this.notify.send([...new Set([x.owner_user_id, ...mkt].filter(Boolean))] as number[], `🪧 Renew soon: ${x.title}`, `${x.campaign} – ends ${String(x.expires_on).slice(0, 10)} (${x.days_left} day${x.days_left === 1 ? '' : 's'} left)${x.vendor ? ' · ' + x.vendor : ''}`, 'crm');
      await this.db.q('UPDATE crm_campaign_placements SET reminded_for=$2 WHERE id=$1', [x.id, day]);
    }
    return rows.length;
  }
  @Perm('settings.manage') @Post('jobs/campaign-renewals/run') runRenewals(@Body() b: any) { const d = pick(b, { date: 'date' }); return this.renewals(d.date ?? istDate()).then(n => ({ reminded: n })); }
}
