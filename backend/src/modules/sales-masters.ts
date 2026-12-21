import { BadRequestException, Body, Controller, ForbiddenException, Get, NotFoundException, Param, Post, Put, Query, Res, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { SheetSpec, sendSheet, sheetApply, sheetPreview, sheetXlsx } from '../core/sheet-sync';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Db } from '../core/db';
import { Audit } from '../core/audit';
import { AuthUser, Public, User, can } from '../core/auth';
import { idParam, pick } from '../core/validate';
import { config } from '../core/config';
import { fieldRights } from '../core/fields';
import { istDate } from './calc';
import { sendReportXlsx } from '../core/report-xlsx';
/** Person's name for reports (needs users u + employees e joined). */
const PN = `COALESCE(NULLIF(trim(e.first_name || ' ' || COALESCE(e.last_name,'')),''), u.email)`;

/**
 * Sales "General Masters" (one place for the lists used in forms), a charge library copied into projects,
 * a public "still for sale" link per project, and the month view of the sales dashboard.
 */
const KINDS = ['interest', 'budget', 'facing', 'document_type', 'bank', 'locality', 'amenity', 'lead_tag', 'sublocality', 'street', 'direction', 'cp_designation'] as const;
const canManage = (u: AuthUser) => can(u, 'crm.leads.all') || can(u, 'crm.inventory.manage') || can(u, 'settings.manage');
const crmUser = (u: AuthUser) => ['crm.leads.own', 'crm.leads.all', 'crm.inventory', 'crm.bookings', 'crm.receipts', 'loan.view', 'loan.work'].some(p => can(u, p));

@Controller()
export class SalesMastersController {
  constructor(private db: Db, private audit: Audit) {}

  // ------------------------------------------------------------------ masters
  // Excel round trip for the masters (download → edit → upload → preview → apply; new rows allowed, nothing deleted)
  private async masterSheet() {
    const spec: SheetSpec = { key: 'masters', title: 'Sales masters', allowNew: true, cols: [
      { key: 'kind', label: 'List', type: 'enum', required: true, options: KINDS.map(k => ({ value: k, label: k.replace(/_/g, ' ') })), width: 18 },
      { key: 'name', label: 'Name', required: true, width: 28 }, { key: 'alias', label: 'Short name' }, { key: 'sort', label: 'Order', type: 'number' }, { key: 'is_active', label: 'Active', type: 'bool' }] };
    return { spec, rows: await this.db.q('SELECT id, kind, name, alias, sort, is_active FROM crm_masters ORDER BY kind, sort, lower(name)') };
  }
  @Get('crm/sheets/masters') async masterSheetGet(@User() u: AuthUser, @Res() res: any) {
    if (!canManage(u)) throw new ForbiddenException(); const { spec, rows } = await this.masterSheet(); return sendSheet(res, 'Sales masters', await sheetXlsx(spec, rows));
  }
  @Post('crm/sheets/masters/preview') @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 8 << 20 } }))
  async masterSheetPreview(@UploadedFile() file: any, @User() u: AuthUser) { if (!canManage(u)) throw new ForbiddenException(); const { spec, rows } = await this.masterSheet(); return sheetPreview(spec, file, rows, r => `${r.kind.replace(/_/g, ' ')}: ${r.name}`); }
  @Post('crm/sheets/masters/apply') async masterSheetApply(@Body() b: any, @User() u: AuthUser) {
    if (!canManage(u)) throw new ForbiddenException(); const { spec, rows } = await this.masterSheet();
    return sheetApply(spec, b, rows, async (id, set) => { if (set.kind !== undefined) throw new BadRequestException('The list of a master cannot be changed – add it again in the other list'); await this.updMaster(String(id), set, u); }, vals => this.addMaster(vals, u));
  }

  @Get('crm/masters') async masters(@Query('all') all: string, @User() u: AuthUser) {
    if (!crmUser(u)) throw new ForbiddenException();
    const rows = await this.db.q(`SELECT id, kind, name, alias, sort, is_active FROM crm_masters ${all === '1' && canManage(u) ? '' : 'WHERE is_active'} ORDER BY kind, sort, lower(name)`);
    const out: Record<string, any[]> = {}; for (const k of KINDS) out[k] = rows.filter((r: any) => r.kind === k); return out;
  }
  @Post('crm/masters') async addMaster(@Body() b: any, @User() u: AuthUser) {
    if (!canManage(u)) throw new ForbiddenException('Only sales managers / inventory managers can change the masters');
    const d = pick(b, { kind: { type: 'string', required: true, enum: KINDS as any }, name: { type: 'string', required: true, maxLen: 80 }, alias: { type: 'string', maxLen: 40 }, sort: 'int' });
    const name = d.name.trim(); if (!name) throw new BadRequestException('Enter a name');
    const ex = await this.db.one('SELECT * FROM crm_masters WHERE kind=$1 AND lower(name)=lower($2)', [d.kind, name]);
    if (ex) { if (ex.is_active) throw new BadRequestException(`"${name}" is already in the list`); const r = await this.db.one('UPDATE crm_masters SET is_active=true WHERE id=$1 RETURNING *', [ex.id]); await this.audit.log(u, 'update', 'crm_masters', r.id, ex, r); return r; }
    const r = await this.db.one(`INSERT INTO crm_masters(kind, name, alias, sort, created_by) VALUES ($1,$2,$3,COALESCE($4,(SELECT COALESCE(max(sort),0)+1 FROM crm_masters WHERE kind=$1)),$5) RETURNING *`, [d.kind, name, d.alias ?? null, d.sort ?? null, u.userId]);
    await this.audit.log(u, 'create', 'crm_masters', r.id, null, r); return r;
  }
  @Put('crm/masters/:id') async updMaster(@Param('id') id: string, @Body() b: any, @User() u: AuthUser) {
    if (!canManage(u)) throw new ForbiddenException();
    const d = pick(b, { name: { type: 'string', maxLen: 80 }, alias: { type: 'string', maxLen: 40 }, sort: 'int', is_active: 'bool' }, true);
    const before = await this.db.one('SELECT * FROM crm_masters WHERE id=$1', [idParam(id)]); if (!before) throw new NotFoundException();
    if (d.name !== undefined && !String(d.name).trim()) throw new BadRequestException('Enter a name');
    const r = await this.db.one(`UPDATE crm_masters SET name=COALESCE($2,name), alias=CASE WHEN $3::bool THEN $4 ELSE alias END, sort=COALESCE($5,sort), is_active=COALESCE($6,is_active) WHERE id=$1 RETURNING *`,
      [before.id, d.name?.trim() ?? null, 'alias' in d, d.alias ?? null, d.sort ?? null, d.is_active ?? null]).catch((e: any) => { if (String(e.message).includes('crm_masters_kind_name')) throw new BadRequestException('That name is already in the list'); throw e; });
    await this.audit.log(u, 'update', 'crm_masters', r.id, before, r); return r;
  }

  // ------------------------------------------------------------------ charge library
  @Get('crm/charge-templates') chargeTemplates(@User() u: AuthUser) {
    if (!crmUser(u)) throw new ForbiddenException();
    return this.db.q('SELECT *, value::float FROM crm_charge_templates ORDER BY is_active DESC, paid_to, name');
  }
  private chargeSchema = { name: { type: 'string', required: true, maxLen: 80 }, calc: { type: 'string', required: true, enum: ['pct', 'fixed', 'per_sqft'] }, value: { type: 'money', required: true, min: 0 },
    paid_to: { type: 'string', enum: ['builder', 'government', 'other'] }, applies_to: { type: 'string', maxLen: 40 }, optional: 'bool', note: { type: 'text', maxLen: 300 }, is_active: 'bool' } as const;
  @Post('crm/charge-templates') async addCharge(@Body() b: any, @User() u: AuthUser) {
    if (!can(u, 'crm.inventory.manage')) throw new ForbiddenException();
    const d = pick(b, this.chargeSchema as any); if (d.calc === 'pct' && d.value > 100) throw new BadRequestException('Percent must be 100 or less');
    const r = await this.db.one(`INSERT INTO crm_charge_templates(name, calc, value, paid_to, applies_to, optional, note, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
      [d.name.trim(), d.calc, d.value, d.paid_to ?? 'builder', d.applies_to || null, !!d.optional, d.note ?? null, u.userId]);
    await this.audit.log(u, 'create', 'crm_charge_templates', r.id, null, r); return r;
  }
  @Put('crm/charge-templates/:id') async updCharge(@Param('id') id: string, @Body() b: any, @User() u: AuthUser) {
    if (!can(u, 'crm.inventory.manage')) throw new ForbiddenException();
    const before = await this.db.one('SELECT * FROM crm_charge_templates WHERE id=$1', [idParam(id)]); if (!before) throw new NotFoundException();
    const d = { ...before, ...pick(b, this.chargeSchema as any, true) }; if (d.calc === 'pct' && Number(d.value) > 100) throw new BadRequestException('Percent must be 100 or less');
    const r = await this.db.one(`UPDATE crm_charge_templates SET name=$2, calc=$3, value=$4, paid_to=$5, applies_to=$6, optional=$7, note=$8, is_active=$9 WHERE id=$1 RETURNING *`,
      [before.id, String(d.name).trim(), d.calc, d.value, d.paid_to, d.applies_to || null, !!d.optional, d.note ?? null, d.is_active !== false]);
    await this.audit.log(u, 'update', 'crm_charge_templates', r.id, before, r); return r;
  }
  /** Copy library charges into projects. A charge with the same name already in a project is left as it is, and a charge with no amount yet is skipped. Bookings already made keep their own charges. */
  @Post('crm/charge-templates/apply') async applyCharges(@Body() b: any, @User() u: AuthUser) {
    if (!can(u, 'crm.inventory.manage')) throw new ForbiddenException();
    const d = pick(b, { template_ids: { type: 'int[]', required: true }, project_ids: { type: 'int[]', required: true } });
    if (!d.template_ids.length || !d.project_ids.length) throw new BadRequestException('Choose charges and projects');
    let added = 0, skipped = 0;
    for (const pid of d.project_ids) for (const tid of d.template_ids) {
      const r = await this.db.one(`INSERT INTO crm_project_charges(project_id, name, calc, value, paid_to, applies_to, optional, note, sort)
        SELECT $1, t.name, t.calc, t.value, t.paid_to, t.applies_to, t.optional, t.note, COALESCE((SELECT max(sort) FROM crm_project_charges WHERE project_id=$1),0)+1 FROM crm_charge_templates t WHERE t.id=$2 AND t.is_active AND t.value > 0
        ON CONFLICT (project_id, name) DO NOTHING RETURNING id`, [pid, tid]);
      r ? added++ : skipped++;
    }
    await this.audit.log(u, 'crm.charges.apply', 'crm_project_charges', null, null, { ...d, added, skipped }); return { added, skipped };
  }

  // ------------------------------------------------------------------ public "still for sale" link per project
  @Post('crm/projects/:id/inventory-share') async share(@Param('id') id: string, @Body() b: any, @User() u: AuthUser) {
    if (!can(u, 'crm.inventory') && !can(u, 'crm.leads.own') && !can(u, 'crm.leads.all')) throw new ForbiddenException();
    const d = pick(b, { days: { type: 'int', min: 1, max: 60 }, show_price: 'bool', show_plan: 'bool', note: { type: 'text', maxLen: 300 } });
    const p = await this.db.one('SELECT id, name FROM projects WHERE id=$1', [idParam(id)]); if (!p) throw new NotFoundException('Project not found');
    const token = crypto.randomBytes(24).toString('base64url'); const exp = new Date(Date.now() + (d.days ?? 7) * 86400000);
    await this.db.q('INSERT INTO crm_inventory_shares(token, project_id, show_price, show_plan, note, expires_at, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7)', [token, p.id, !!d.show_price, d.show_plan !== false, d.note ?? null, exp, u.userId]);
    const avail = (await this.db.one(`SELECT count(*)::int n FROM crm_units WHERE project_id=$1 AND status='available'`, [p.id])).n;
    await this.audit.log(u, 'crm.inventory.share', 'project', p.id, null, { expires_at: exp, show_price: !!d.show_price });
    return { token, path: `/inventory-share/?t=${token}`, expires_at: exp.toISOString(), available: avail, text: `${p.name} – ${avail} units still available. See the live list${d.show_price ? ' with prices' : ''}:` };
  }
  @Get('crm/projects/:id/inventory-shares') async shares(@Param('id') id: string, @User() u: AuthUser) {
    if (!can(u, 'crm.inventory') && !can(u, 'crm.leads.all')) throw new ForbiddenException();
    const own = can(u, 'crm.leads.all') || can(u, 'crm.inventory.manage');
    return this.db.q(`SELECT s.token, s.show_price, s.show_plan, s.note, s.expires_at, s.revoked, s.created_at, s.opened, s.last_opened_at, cu.email created_by FROM crm_inventory_shares s LEFT JOIN users cu ON cu.id=s.created_by
      WHERE s.project_id=$1 ${own ? '' : 'AND s.created_by=$2'} ORDER BY s.created_at DESC LIMIT 50`, own ? [idParam(id)] : [idParam(id), u.userId]);
  }
  @Post('crm/inventory-shares/:token/revoke') async revoke(@Param('token') token: string, @User() u: AuthUser) {
    const s = await this.db.one('SELECT * FROM crm_inventory_shares WHERE token=$1', [String(token)]); if (!s) throw new NotFoundException();
    if (s.created_by !== u.userId && !can(u, 'crm.leads.all') && !can(u, 'crm.inventory.manage')) throw new ForbiddenException();
    await this.db.q('UPDATE crm_inventory_shares SET revoked=true WHERE token=$1', [s.token]); await this.audit.log(u, 'crm.inventory.share_revoke', 'project', s.project_id); return { ok: true };
  }
  private async liveShare(token: string) {
    const t = String(token ?? ''); if (!/^[A-Za-z0-9_-]{20,64}$/.test(t)) return null;
    const s = await this.db.one('SELECT * FROM crm_inventory_shares WHERE token=$1', [t]); if (!s || s.revoked || new Date(s.expires_at) < new Date()) return null; return s;
  }
  /** What a customer / broker sees: only units that are still available – never buyers, bookings or payments. */
  @Public() @Get('public/inventory/:token') async open(@Param('token') token: string) {
    const s = await this.liveShare(token); if (!s) throw new NotFoundException('This link has expired. Please ask us for a new one.');
    const p = await this.db.one(`SELECT id, name, location, crm_type, COALESCE(rera_no, sale_info->>'rera') rera_no, site_plan, plan_file_id IS NOT NULL has_plan, logo_file_id IS NOT NULL has_logo, sale_info->>'address' address FROM projects WHERE id=$1`, [s.project_id]);
    const units = await this.db.q(`SELECT label, category, config, block, floor, facing, area_sqft::float area_sqft, carpet_sqft::float carpet_sqft, ${s.show_price ? 'rate::float' : 'NULL::float'} rate, ${s.show_plan ? 'shape' : 'NULL::jsonb'} shape
      FROM crm_units WHERE project_id=$1 AND status='available' ORDER BY block NULLS FIRST, floor NULLS FIRST, label`, [s.project_id]);
    const all = s.show_plan ? await this.db.q(`SELECT label, shape FROM crm_units WHERE project_id=$1 AND status <> 'available' AND shape IS NOT NULL`, [s.project_id]) : [];
    const co = await this.db.one('SELECT company_name, tagline FROM branding WHERE id=1').catch(() => null);
    const by = await this.db.one(`SELECT COALESCE(e.first_name || ' ' || COALESCE(e.last_name,''), NULL) name, e.phone FROM users u LEFT JOIN employees e ON e.id=u.employee_id WHERE u.id=$1`, [s.created_by]).catch(() => null);
    await this.db.q('UPDATE crm_inventory_shares SET opened=opened+1, last_opened_at=now() WHERE token=$1', [s.token]);
    return { company: co?.company_name ?? 'Shree Deshik Infra', tagline: co?.tagline ?? null, note: s.note, contact: by?.phone ? { name: String(by.name ?? '').trim() || null, phone: by.phone } : null, expires_at: s.expires_at, show_price: s.show_price,
      project: { name: p.name, location: p.location, type: p.crm_type, rera_no: p.rera_no, address: p.address, has_plan: s.show_plan && p.has_plan, has_logo: p.has_logo, aspect: p.site_plan?.aspect ?? null, amenities: s.show_plan ? (p.site_plan?.amenities ?? []) : [] },
      units, others: all.map((x: any) => ({ label: x.label, shape: x.shape })) };
  }
  @Public() @Get('public/inventory/:token/:what') async file(@Param('token') token: string, @Param('what') what: string, @Res() res: any) {
    const s = await this.liveShare(token); if (!s || !['plan', 'logo'].includes(what) || (what === 'plan' && !s.show_plan)) { res.status(404).send('Not found'); return; }
    const f = await this.db.one(`SELECT f.stored_name, f.mime_type FROM projects p JOIN files f ON f.id = ${what === 'plan' ? 'p.plan_file_id' : 'p.logo_file_id'} WHERE p.id=$1`, [s.project_id]);
    if (!f || !String(f.mime_type).startsWith('image/')) { res.status(404).send('Not found'); return; }
    try { const buf = fs.readFileSync(path.join(config.storageDir, f.stored_name)); res.setHeader('Content-Type', f.mime_type); res.setHeader('Cache-Control', 'private, max-age=600'); res.setHeader('X-Robots-Tag', 'noindex'); res.send(buf); }
    catch { res.status(404).send('Not found'); }
  }


  // ------------------------------------------------------------------ report catalogue (each one respects the user's rights)
  @Get('crm/sales-reports/:key/excel') async reportExcel(@Param('key') key: string, @Query() q: any, @User() u: AuthUser, @Res() res: any) {
    const r: any = await this.report(key, q, u); await sendReportXlsx(res, r.title, r.rows, r.total, q);
  }
  @Get('crm/sales-reports/:key') async report(@Param('key') key: string, @Query() q: any, @User() u: AuthUser) {
    const f = fieldRights(u); const today = istDate(); const D = /^\d{4}-\d{2}-\d{2}$/;
    const from = D.test(q.from ?? '') ? q.from : today.slice(0, 8) + '01'; const to = D.test(q.to ?? '') ? q.to : today;
    const pid = q.project_id ? idParam(q.project_id) : null; const pw = pid ? `AND pr.id=${pid}` : '';
    const need = (...p: string[]) => { if (!p.some(x => can(u, x))) throw new ForbiddenException('You do not have rights for this report'); };
    const money = (...k: string[]) => (r: any) => { if (!f.price) for (const x of k) r[x] = null; return r; };
    switch (key) {
      case 'project_summary': { need('crm.inventory', 'crm.bookings', 'crm.leads.all');
        const rows = await this.db.q(`SELECT pr.id, pr.name project, count(x.*)::int total, count(*) FILTER (WHERE x.status='available')::int available, count(*) FILTER (WHERE x.status='hold')::int hold,
          count(*) FILTER (WHERE x.status='booked')::int booked, count(*) FILTER (WHERE x.status='sold')::int registry, count(*) FILTER (WHERE x.status='blocked')::int blocked,
          COALESCE(sum(x.rate) FILTER (WHERE x.status='available'),0)::float unsold_value, COALESCE((SELECT sum(b.price-b.discount) FROM crm_bookings b JOIN crm_units y ON y.id=b.unit_id WHERE y.project_id=pr.id AND b.status='active'),0)::float sold_value
          FROM projects pr JOIN crm_units x ON x.project_id=pr.id WHERE TRUE ${pw} GROUP BY pr.id ORDER BY pr.name`);
        return { title: 'Project-wise summary', rows: rows.map(money('unsold_value', 'sold_value')) }; }
      case 'unsold': { need('crm.inventory', 'crm.leads.own', 'crm.leads.all');
        const rows = await this.db.q(`SELECT pr.name project, x.label unit, COALESCE(x.config, x.category) type, x.block, x.floor, x.facing, x.area_sqft::float area_sqft, x.rate::float rate, x.status
          FROM crm_units x JOIN projects pr ON pr.id=x.project_id WHERE x.status IN ('available','hold') ${pw} ORDER BY pr.name, x.block NULLS FIRST, x.floor NULLS FIRST, x.label`);
        return { title: 'Unsold inventory', rows: rows.map(money('rate')) }; }
      case 'unassigned_leads': { need('crm.leads.all');
        return { title: 'Unassigned leads', rows: await this.db.q(`SELECT l.id, l.name, ${f.contact ? 'l.phone' : "'••••' || right(l.phone,2) phone"}, l.source, pr.name project, l.status, l.created_at
          FROM crm_leads l LEFT JOIN projects pr ON pr.id=l.project_id WHERE l.owner_user_id IS NULL AND l.status NOT IN ('booked','lost') ${pw} ORDER BY l.created_at DESC LIMIT 2000`) }; }
      case 'lead_source': { need('crm.leads.all');
        return { title: 'Lead source → visit → booking', rows: await this.db.q(`SELECT COALESCE(l.source,'—') source, count(*)::int leads,
          count(*) FILTER (WHERE EXISTS (SELECT 1 FROM crm_visits v WHERE v.lead_id=l.id AND v.status<>'scheduled'))::int visited,
          count(*) FILTER (WHERE EXISTS (SELECT 1 FROM crm_bookings b WHERE b.lead_id=l.id AND b.status<>'cancelled'))::int booked,
          round(100.0 * count(*) FILTER (WHERE EXISTS (SELECT 1 FROM crm_bookings b WHERE b.lead_id=l.id AND b.status<>'cancelled')) / GREATEST(count(*),1), 1)::float conversion_pct
          FROM crm_leads l LEFT JOIN projects pr ON pr.id=l.project_id WHERE l.created_at::date BETWEEN $1 AND $2 ${pw} GROUP BY 1 ORDER BY 2 DESC`, [from, to]) }; }
      case 'executive': { need('crm.leads.all');
        const rows = await this.db.q(`SELECT COALESCE(NULLIF(trim(e.first_name || ' ' || COALESCE(e.last_name,'')),''), u.email) person,
          (SELECT count(*)::int FROM crm_leads l WHERE l.owner_user_id=u.id AND l.created_at::date BETWEEN $1 AND $2) new_leads,
          (SELECT count(*)::int FROM crm_activities a WHERE a.by_user=u.id AND a.kind='call' AND a.at::date BETWEEN $1 AND $2) calls,
          (SELECT count(*)::int FROM crm_visits v WHERE v.by_user=u.id AND v.status<>'scheduled' AND v.visit_at::date BETWEEN $1 AND $2) visits,
          (SELECT count(*)::int FROM crm_bookings b WHERE b.owner_user_id=u.id AND b.status<>'cancelled' AND b.booked_on BETWEEN $1 AND $2) bookings,
          (SELECT COALESCE(sum(b.price-b.discount),0)::float FROM crm_bookings b WHERE b.owner_user_id=u.id AND b.status<>'cancelled' AND b.booked_on BETWEEN $1 AND $2) booked_value
          FROM users u LEFT JOIN employees e ON e.id=u.employee_id WHERE u.is_active AND (EXISTS (SELECT 1 FROM crm_leads l WHERE l.owner_user_id=u.id) OR EXISTS (SELECT 1 FROM crm_bookings b WHERE b.owner_user_id=u.id)) ORDER BY 5 DESC, 4 DESC`, [from, to]);
        return { title: 'Sales team performance', rows: rows.map(money('booked_value')) }; }
      case 'upcoming_dues': { need('crm.receipts', 'crm.leads.all'); if (!f.payments) throw new ForbiddenException('You cannot see payment details');
        return { title: 'Upcoming instalments (next 30 days)', rows: await this.db.q(`SELECT s.due_date, pr.name project, x.label unit, b.buyer_name, s.stage, s.amount::float amount
          FROM crm_booking_schedule s JOIN crm_bookings b ON b.id=s.booking_id JOIN crm_units x ON x.id=b.unit_id JOIN projects pr ON pr.id=x.project_id
          WHERE b.status='active' AND s.due_date BETWEEN $1::date AND $1::date + 30 ${pw} ORDER BY s.due_date, pr.name`, [today]) }; }
      case 'collection': { need('crm.receipts', 'crm.leads.all'); if (!f.payments) throw new ForbiddenException('You cannot see payment details');
        const rows = await this.db.q(`SELECT r.paid_on, r.receipt_no, pr.name project, x.label unit, b.buyer_name, r.mode, r.amount::float amount, CASE WHEN r.verified_at IS NULL THEN 'No' ELSE 'Yes' END verified
          FROM crm_receipts r JOIN crm_bookings b ON b.id=r.booking_id JOIN crm_units x ON x.id=b.unit_id JOIN projects pr ON pr.id=x.project_id WHERE r.paid_on BETWEEN $1 AND $2 ${pw} ORDER BY r.paid_on DESC, r.id DESC`, [from, to]);
        return { title: 'Collection list', rows, total: rows.filter((r: any) => r.verified === 'Yes').reduce((a: number, r: any) => a + r.amount, 0), pending_verification: rows.filter((r: any) => r.verified !== 'Yes').reduce((a: number, r: any) => a + r.amount, 0) }; }
      case 'collection_summary': { need('crm.receipts', 'crm.leads.all'); if (!f.payments) throw new ForbiddenException('You cannot see payment details');
        return { title: 'Collection summary (project × mode)', rows: await this.db.q(`SELECT pr.name project, r.mode, count(*)::int receipts, COALESCE(sum(r.amount) FILTER (WHERE r.verified_at IS NOT NULL),0)::float amount, COALESCE(sum(r.amount) FILTER (WHERE r.verified_at IS NULL),0)::float pending_verification
          FROM crm_receipts r JOIN crm_bookings b ON b.id=r.booking_id JOIN crm_units x ON x.id=b.unit_id JOIN projects pr ON pr.id=x.project_id WHERE r.paid_on BETWEEN $1 AND $2 ${pw} GROUP BY 1, 2 ORDER BY 1, 4 DESC`, [from, to]) }; }
      case 'associates': { need('crm.leads.all');
        const rows = await this.db.q(`SELECT cp.name associate, cp.designation, sp.name sponsor, (SELECT count(*)::int FROM crm_partners c WHERE c.sponsor_id=cp.id) direct_team,
          (SELECT count(*)::int FROM crm_leads l WHERE l.partner_id=cp.id) leads, (SELECT count(*)::int FROM crm_bookings b WHERE b.partner_id=cp.id AND b.status='active') bookings,
          (SELECT COALESCE(sum(b.price-b.discount),0)::float FROM crm_bookings b WHERE b.partner_id=cp.id AND b.status='active') business
          FROM crm_partners cp LEFT JOIN crm_partners sp ON sp.id=cp.sponsor_id WHERE cp.is_active ORDER BY 7 DESC, 1`);
        return { title: 'Associate / broker performance', rows: rows.map(money('business')) }; }

      // ---------- Pre-sales
      case 'leads_list': { need('crm.leads.own', 'crm.leads.all'); const own = can(u, 'crm.leads.all') ? 'TRUE' : `l.owner_user_id=${Number(u.userId)}`;
        return { title: 'All leads', rows: await this.db.q(`SELECT l.created_at::date added_on, l.name, ${f.contact ? 'l.phone' : "'••••' || right(l.phone,2) phone"}, l.city, pr.name project, l.source, l.status, l.budget::float budget, l.interest,
          ${PN} owner, l.next_followup_at next_followup, l.last_activity_at last_activity, l.lost_reason
          FROM crm_leads l LEFT JOIN projects pr ON pr.id=l.project_id LEFT JOIN users u ON u.id=l.owner_user_id LEFT JOIN employees e ON e.id=u.employee_id
          WHERE ${own} AND l.created_at::date BETWEEN $1 AND $2 ${pw} ORDER BY l.created_at DESC LIMIT 5000`, [from, to]) }; }
      case 'followups_due': { need('crm.leads.own', 'crm.leads.all'); const own = can(u, 'crm.leads.all') ? 'TRUE' : `l.owner_user_id=${Number(u.userId)}`;
        return { title: 'Follow-ups due (today and overdue)', rows: await this.db.q(`SELECT l.next_followup_at followup_at, CASE WHEN l.next_followup_at::date < $1::date THEN 'Overdue' ELSE 'Today' END due, l.name, ${f.contact ? 'l.phone' : "'••••' || right(l.phone,2) phone"},
          pr.name project, l.status, ${PN} owner, l.last_activity_at last_activity
          FROM crm_leads l LEFT JOIN projects pr ON pr.id=l.project_id LEFT JOIN users u ON u.id=l.owner_user_id LEFT JOIN employees e ON e.id=u.employee_id
          WHERE ${own} AND l.status NOT IN ('booked','lost') AND l.next_followup_at::date <= $1::date ${pw} ORDER BY l.next_followup_at LIMIT 5000`, [today]) }; }
      case 'visits_list': { need('crm.leads.own', 'crm.leads.all'); const own = can(u, 'crm.leads.all') ? 'TRUE' : `(v.by_user=${Number(u.userId)} OR l.owner_user_id=${Number(u.userId)})`;
        return { title: 'Site visits', rows: await this.db.q(`SELECT v.visit_at, pr.name project, l.name lead, ${f.contact ? 'l.phone' : "'••••' || right(l.phone,2) phone"}, l.source, v.status, ${PN} done_by, v.checkin_at, v.remark, l.status lead_status
          FROM crm_visits v JOIN crm_leads l ON l.id=v.lead_id LEFT JOIN projects pr ON pr.id=v.project_id LEFT JOIN users u ON u.id=v.by_user LEFT JOIN employees e ON e.id=u.employee_id
          WHERE ${own} AND v.visit_at::date BETWEEN $1 AND $2 ${pw} ORDER BY v.visit_at DESC LIMIT 5000`, [from, to]) }; }
      case 'lost_leads': { need('crm.leads.all');
        return { title: 'Lost leads and reasons', rows: await this.db.q(`SELECT COALESCE(NULLIF(l.lost_reason,''),'(no reason)') reason, count(*)::int leads, string_agg(DISTINCT COALESCE(l.source,'—'), ', ') sources
          FROM crm_leads l LEFT JOIN projects pr ON pr.id=l.project_id WHERE l.status='lost' AND l.updated_at::date BETWEEN $1 AND $2 ${pw} GROUP BY 1 ORDER BY 2 DESC`, [from, to]) }; }
      // ---------- Inventory
      case 'inventory_all': { need('crm.inventory', 'crm.leads.own', 'crm.leads.all', 'crm.bookings');
        const rows = await this.db.q(`SELECT pr.name project, x.inv_code code, x.label unit, COALESCE(pc.name, x.category) property_type, x.config type, x.block, x.floor, x.facing,
          x.carpet_sqft::float carpet_sqft, x.saleable_sqft::float saleable_sqft, x.area_sqft::float land_sqft, x.construction_sqft::float construction_sqft, x.price_mode pricing, x.rate::float base_price, x.status, x.hold_until
          FROM crm_units x JOIN projects pr ON pr.id=x.project_id LEFT JOIN project_categories pc ON pc.id=x.category_id WHERE TRUE ${pw} ORDER BY pr.name, x.block NULLS FIRST, x.floor NULLS FIRST, length(x.label), x.label`);
        return { title: 'Full inventory', rows: rows.map(money('base_price')) }; }
      case 'holds': { need('crm.inventory', 'crm.leads.all', 'crm.bookings');
        return { title: 'Units on hold', rows: await this.db.q(`SELECT pr.name project, x.label unit, x.config type, x.hold_until, ${PN} held_by, x.rate::float base_price
          FROM crm_units x JOIN projects pr ON pr.id=x.project_id LEFT JOIN users u ON u.id=x.hold_by LEFT JOIN employees e ON e.id=u.employee_id WHERE x.status='hold' ${pw} ORDER BY x.hold_until NULLS LAST`).then(r => r.map(money('base_price'))) }; }
      case 'price_list': { need('crm.inventory', 'crm.leads.own', 'crm.leads.all'); if (!f.price) throw new ForbiddenException('You cannot see prices');
        const rows = await this.db.q(`SELECT pr.name project, x.label unit, x.config type, x.floor, COALESCE(x.saleable_sqft, x.carpet_sqft, x.construction_sqft, x.area_sqft)::float area_sqft, x.price_mode pricing,
          x.price_rate::float rate, x.price_uom rate_per, x.rate::float base_price, round(x.rate / NULLIF(COALESCE(x.saleable_sqft, x.carpet_sqft, x.construction_sqft, x.area_sqft),0))::float effective_per_sqft, x.status
          FROM crm_units x JOIN projects pr ON pr.id=x.project_id WHERE x.status IN ('available','hold') ${pw} ORDER BY pr.name, x.floor NULLS FIRST, length(x.label), x.label`);
        return { title: 'Price list (unsold units)', rows }; }
      // ---------- Bookings
      case 'bookings_register': { need('crm.bookings', 'crm.receipts', 'crm.leads.all'); const own = can(u, 'crm.leads.all') || can(u, 'crm.receipts') ? 'TRUE' : `b.owner_user_id=${Number(u.userId)}`;
        const rows = await this.db.q(`SELECT b.id booking_id, b.booked_on, pr.name project, x.label unit, x.config type, b.buyer_name, ${f.contact ? 'b.phone' : "'••••' || right(b.phone,2) phone"},
          (b.price - b.discount)::float agreement_value, b.discount::float discount, COALESCE((SELECT sum(s.amount) FROM crm_booking_schedule s WHERE s.booking_id=b.id AND s.is_charge),0)::float charges,
          COALESCE((SELECT sum(r.amount) FROM crm_receipts r WHERE r.booking_id=b.id AND r.verified_at IS NOT NULL),0)::float received, b.plan payment_plan, ${PN} salesperson, cp.name associate,
          b.loan_bank, b.loan_amount::float loan_amount, b.loan_status, b.agreement_date, b.registry_date, b.registry_no, b.status
          FROM crm_bookings b JOIN crm_units x ON x.id=b.unit_id JOIN projects pr ON pr.id=x.project_id LEFT JOIN users u ON u.id=b.owner_user_id LEFT JOIN employees e ON e.id=u.employee_id LEFT JOIN crm_partners cp ON cp.id=b.partner_id
          WHERE ${own} AND b.status<>'cancelled' AND b.booked_on BETWEEN $1 AND $2 ${pw} ORDER BY b.booked_on DESC, b.id DESC`, [q.all === '1' ? '1900-01-01' : from, to]);
        for (const r of rows as any[]) { r.total_due = r.agreement_value + r.charges; r.pending = Math.round((r.total_due - r.received) * 100) / 100; }
        if (!f.payments) for (const r of rows as any[]) { r.received = null; r.pending = null; }
        return { title: 'Booking register', rows: rows.map(money('agreement_value', 'discount', 'charges', 'total_due')), total: f.payments ? rows.reduce((a: number, r: any) => a + (r.pending ?? 0), 0) : undefined }; }
      case 'cancellations': { need('crm.bookings', 'crm.leads.all');
        return { title: 'Cancelled bookings', rows: await this.db.q(`SELECT b.booked_on, pr.name project, x.label unit, b.buyer_name, (b.price-b.discount)::float agreement_value,
          COALESCE((SELECT sum(r.amount) FROM crm_receipts r WHERE r.booking_id=b.id AND r.verified_at IS NOT NULL),0)::float received, b.remarks, b.note
          FROM crm_bookings b JOIN crm_units x ON x.id=b.unit_id JOIN projects pr ON pr.id=x.project_id WHERE b.status='cancelled' ${pw} ORDER BY b.booked_on DESC`).then(r => r.map(money('agreement_value'))) }; }
      // ---------- Post-sales
      case 'outstanding': { need('crm.receipts', 'crm.leads.all'); if (!f.payments) throw new ForbiddenException('You cannot see payment details');
        const rows = await this.db.q(`SELECT pr.name project, x.label unit, b.buyer_name, ${f.contact ? 'b.phone' : "'••••' || right(b.phone,2) phone"},
          (b.price-b.discount)::float agreement_value, COALESCE(sc.total, b.price-b.discount)::float total_due, COALESCE(rc.paid,0)::float received,
          GREATEST(COALESCE(sc.due_now,0) - COALESCE(rc.paid,0), 0)::float overdue_now, sc.next_due, b.pay_followup_at next_followup, b.loan_status
          FROM crm_bookings b JOIN crm_units x ON x.id=b.unit_id JOIN projects pr ON pr.id=x.project_id
          LEFT JOIN LATERAL (SELECT sum(s.amount) total, sum(s.amount) FILTER (WHERE s.due_date <= $1::date) due_now, min(s.due_date) FILTER (WHERE s.due_date > $1::date) next_due FROM crm_booking_schedule s WHERE s.booking_id=b.id) sc ON TRUE
          LEFT JOIN LATERAL (SELECT sum(r.amount) paid FROM crm_receipts r WHERE r.booking_id=b.id AND r.verified_at IS NOT NULL) rc ON TRUE
          WHERE b.status='active' ${pw} ORDER BY pr.name, x.label`, [today]);
        for (const r of rows as any[]) r.pending = Math.round((r.total_due - r.received) * 100) / 100;
        const out = (rows as any[]).filter(r => r.pending > 0.5).map(({ next_due, next_followup, loan_status, ...r }) => ({ ...r, pending: r.pending, next_due, next_followup, loan_status }));
        return { title: 'Pending payments – customer-wise', rows: out, total: out.reduce((a, r) => a + r.pending, 0) }; }
      case 'loan_status': { need('crm.receipts', 'crm.bookings', 'loan.manage', 'loan.view');
        return { title: 'Home loan status', rows: await this.db.q(`SELECT pr.name project, x.label unit, b.buyer_name, b.loan_bank, b.loan_amount::float loan_amount, COALESCE(b.loan_status,'—') loan_status, (b.price-b.discount)::float agreement_value
          FROM crm_bookings b JOIN crm_units x ON x.id=b.unit_id JOIN projects pr ON pr.id=x.project_id WHERE b.status='active' AND (b.loan_bank IS NOT NULL OR b.loan_status IS NOT NULL OR b.loan_amount IS NOT NULL) ${pw} ORDER BY b.loan_status NULLS LAST, pr.name, x.label`).then(r => r.map(money('agreement_value'))) }; }
      case 'handover_status': { need('crm.bookings', 'crm.receipts', 'crm.inventory.manage', 'crm.leads.all');
        return { title: 'Sale deed & handover status', rows: await this.db.q(`SELECT pr.name project, x.label unit, COALESCE(x.attrs->>'owner_name', b.buyer_name) owner, x.attrs->>'sale_deed_status' sale_deed, x.attrs->>'sale_deed_date' sale_deed_date,
          x.attrs->>'sale_deed_no' sale_deed_no, CASE WHEN x.attrs ? 'sale_deed_pdf' THEN 'Yes' ELSE 'No' END sale_deed_pdf, CASE WHEN x.attrs ? 'index_copy_pdf' THEN 'Yes' ELSE 'No' END index_copy,
          x.attrs->>'gas_customer_id' gas_id, x.attrs->>'dgvcl_consumer_no' dgvcl_consumer, x.attrs->>'dgvcl_meter_no' dgvcl_meter, x.attrs->>'property_tax_status' property_tax, (x.attrs->>'property_tax_amount')::numeric::float property_tax_amount, x.attrs->>'handover_remarks' remarks
          FROM crm_units x JOIN projects pr ON pr.id=x.project_id LEFT JOIN crm_bookings b ON b.unit_id=x.id AND b.status='active'
          WHERE (x.status IN ('booked','sold') OR x.attrs ? 'sale_deed_status') ${pw} ORDER BY pr.name, length(x.label), x.label`) }; }
      // ---------- Projects
      case 'projects_list': { need('crm.inventory', 'crm.bookings', 'crm.leads.all', 'org.manage');
        return { title: 'Projects', rows: await this.db.q(`SELECT pr.name project, pr.code, COALESCE(sc.name, pr.crm_type) type, pr.location, pr.rera_no, pr.status, pr.start_date, pr.end_date possession,
          (SELECT count(*)::int FROM crm_units x WHERE x.project_id=pr.id) units, (SELECT count(*)::int FROM crm_units x WHERE x.project_id=pr.id AND x.status IN ('booked','sold')) sold, pr.progress_pct construction_pct
          FROM projects pr LEFT JOIN project_categories sc ON sc.id=pr.subcategory_id WHERE pr.archived_at IS NULL ${pw} ORDER BY pr.name`) }; }
      case 'project_charges': { need('crm.inventory', 'crm.bookings', 'crm.inventory.manage');
        return { title: 'Project charges', rows: await this.db.q(`SELECT pr.name project, c.grp "group", c.name charge, c.calc, c.value::float value, c.paid_to, c.gst_pct::float gst_pct, c.applies_to, c.is_active active
          FROM crm_project_charges c JOIN projects pr ON pr.id=c.project_id WHERE TRUE ${pw} ORDER BY pr.name, c.sort, c.id`).catch(() => []) }; }
      default: throw new NotFoundException('Unknown report');
    }
  }

  // ------------------------------------------------------------------ dashboard: month strip + counts
  @Get('crm/dashboard/month') async month(@Query('m') m: string, @User() u: AuthUser) {
    if (!['crm.leads.own', 'crm.leads.all', 'crm.bookings'].some(p => can(u, p))) throw new ForbiddenException();
    const month = /^\d{4}-(0[1-9]|1[0-2])$/.test(m ?? '') ? m : istDate().slice(0, 7); const from = `${month}-01`;
    const all = can(u, 'crm.leads.all') || can(u, 'crm.receipts'); const own = all ? 'TRUE' : `b.owner_user_id=${Number(u.userId)}`; const ownL = can(u, 'crm.leads.all') ? 'TRUE' : `l.owner_user_id=${Number(u.userId)}`;
    const f = fieldRights(u); const range = `$1::date AND ($1::date + interval '1 month' - interval '1 day')`;
    const money = await this.db.one(`SELECT
        COALESCE((SELECT sum(b.price-b.discount) FROM crm_bookings b WHERE b.status <> 'cancelled' AND b.booked_on BETWEEN ${range} AND ${own}),0)::float revenue,
        COALESCE((SELECT sum(r.amount) FROM crm_receipts r JOIN crm_bookings b ON b.id=r.booking_id WHERE r.verified_at IS NOT NULL AND r.paid_on BETWEEN ${range} AND ${own}),0)::float received,
        COALESCE((SELECT sum(s.amount) FROM crm_booking_schedule s JOIN crm_bookings b ON b.id=s.booking_id WHERE b.status='active' AND s.due_date BETWEEN ${range} AND ${own}),0)::float due,
        COALESCE((SELECT sum((b.price-b.discount) * cp.commission_pct / 100) FROM crm_bookings b JOIN crm_partners cp ON cp.id=b.partner_id WHERE b.status <> 'cancelled' AND b.booked_on BETWEEN ${range} AND ${own}),0)::float commission`, [from]);
    const prev = new Date(Date.parse(from + 'T00:00:00Z')); prev.setUTCMonth(prev.getUTCMonth() - 1); const pm = prev.toISOString().slice(0, 10);
    const before = await this.db.one(`SELECT
        COALESCE((SELECT sum(b.price-b.discount) FROM crm_bookings b WHERE b.status <> 'cancelled' AND b.booked_on BETWEEN ${range} AND ${own}),0)::float revenue,
        COALESCE((SELECT sum(r.amount) FROM crm_receipts r JOIN crm_bookings b ON b.id=r.booking_id WHERE r.verified_at IS NOT NULL AND r.paid_on BETWEEN ${range} AND ${own}),0)::float received,
        COALESCE((SELECT sum(s.amount) FROM crm_booking_schedule s JOIN crm_bookings b ON b.id=s.booking_id WHERE b.status='active' AND s.due_date BETWEEN ${range} AND ${own}),0)::float due,
        COALESCE((SELECT sum((b.price-b.discount) * cp.commission_pct / 100) FROM crm_bookings b JOIN crm_partners cp ON cp.id=b.partner_id WHERE b.status <> 'cancelled' AND b.booked_on BETWEEN ${range} AND ${own}),0)::float commission`, [pm]);
    const pct = (a: number, b: number) => b ? Math.round(((a - b) / b) * 1000) / 10 : (a ? 100 : 0);
    const counts = await this.db.one(`SELECT
        (SELECT count(*)::int FROM crm_partners WHERE is_active) partners,
        (SELECT count(DISTINCT b.phone)::int FROM crm_bookings b WHERE b.status='active' AND ${own}) customers,
        (SELECT count(*)::int FROM projects WHERE for_sale) projects,
        (SELECT count(*)::int FROM crm_leads l WHERE l.created_at >= $1::date AND l.created_at < $1::date + interval '1 month' AND ${ownL}) leads,
        (SELECT count(*)::int FROM crm_visits v WHERE v.status<>'scheduled' AND v.visit_at >= $1::date AND v.visit_at < $1::date + interval '1 month' ${all ? '' : `AND v.by_user=${Number(u.userId)}`}) visits,
        (SELECT count(*)::int FROM crm_bookings b WHERE b.booked_on BETWEEN ${range} AND b.status <> 'cancelled' AND ${own}) bookings`, [from]).catch(() => null);
    const mon = (k: string, show: boolean) => show ? { value: money[k], change_pct: pct(money[k], before[k]) } : null;
    const totals = await this.db.one(`SELECT (SELECT count(*)::int FROM crm_partners WHERE is_active) associates,
        (SELECT count(DISTINCT b.phone)::int FROM crm_bookings b WHERE b.status='active' AND ${own}) customers, (SELECT count(*)::int FROM projects WHERE for_sale) projects,
        (SELECT count(*)::int FROM crm_leads l WHERE l.status NOT IN ('booked','lost') AND ${ownL}) leads,
        (SELECT count(*)::int FROM crm_visits v WHERE v.status<>'scheduled' ${all ? '' : `AND v.by_user=${Number(u.userId)}`}) visits,
        (SELECT count(*)::int FROM crm_bookings b WHERE b.status='active' AND ${own}) bookings`);
    // star of the week: most bookings, then most visits done, in the last 7 days (sales staff only)
    const star = await this.db.one(`SELECT u.id, COALESCE(NULLIF(trim(e.first_name || ' ' || COALESCE(e.last_name,'')),''), u.email) name,
        (SELECT count(*)::int FROM crm_bookings b WHERE b.owner_user_id=u.id AND b.status<>'cancelled' AND b.booked_on >= (now() AT TIME ZONE 'Asia/Kolkata')::date - 6) bookings,
        (SELECT count(*)::int FROM crm_visits v WHERE v.by_user=u.id AND v.status<>'scheduled' AND v.visit_at > now() - interval '7 days') visits
      FROM users u LEFT JOIN employees e ON e.id=u.employee_id WHERE u.is_active ORDER BY 3 DESC, 4 DESC LIMIT 1`).catch(() => null);
    return { month, counts, totals, star: star && (star.bookings || star.visits) ? star : null, revenue: mon('revenue', f.price || f.payments), received: mon('received', f.payments), due: mon('due', f.payments), commission: mon('commission', f.commission) };
  }
}
