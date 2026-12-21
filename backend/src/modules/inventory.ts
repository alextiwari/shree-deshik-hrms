import { BadRequestException, Body, Controller, ForbiddenException, Get, NotFoundException, Param, Post, Query, Res, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import ExcelJS from 'exceljs';
import crypto from 'node:crypto';
import { Db, Q } from '../core/db';
import { Audit } from '../core/audit';
import { AuthUser, Perm, User, can } from '../core/auth';
import { idParam, pick } from '../core/validate';
import { priceChange } from './crm-lib';
import { CAT, CFG, cleanXlsx, num } from './crm-import';

/**
 * Inventory CRUD & bulk management on top of the existing crm_units table (same ids, same screens keep working):
 *  • table view with search / filters / paging / Excel export; unit detail with booking, money, loan, price requests and full history
 *  • add, duplicate, edit (old → new values recorded), bulk edit with preview (fields + price by fixed amount / % / new value)
 *  • bulk delete with preview → recycle bin (soft delete; restore any time); units with bookings, loans or defects are never deleted; admin-only right
 *  • multi-project Excel import with validation, row-numbered errors, preview, background job with progress, error report download
 * Every bulk change runs in one database transaction – if anything fails nothing is saved.
 */
export const FACINGS = ['East', 'West', 'North', 'South', 'North-East', 'North-West', 'South-East', 'South-West'];
const FIELDS = ['label', 'variant_id', 'category', 'config', 'block', 'floor', 'area_sqft', 'carpet_sqft', 'saleable_sqft', 'rate', 'facing', 'status', 'note'] as const;
const EDIT_STATUSES = ['available', 'hold', 'blocked'];
const CATS = ['Flat', 'Shop', 'Office', 'Row house', 'Villa', 'Plot', 'Industrial plot', 'Shed', 'Other'];
const r0 = (n: number) => Math.round(n);
const pickUnit = (x: any) => Object.fromEntries(FIELDS.map(k => [k, x[k] == null ? null : ['area_sqft', 'carpet_sqft', 'saleable_sqft', 'rate'].includes(k) ? Number(x[k]) : x[k]]));

export async function unitHist(c: Q, rows: { unit_id: number; project_id?: number | null; label?: string | null; action: string; old?: any; new?: any; reason?: string | null; batch?: string | null; by?: number | null }[]) {
  for (const r of rows) await c.query('INSERT INTO crm_unit_history(unit_id, project_id, label, action, old, new, reason, batch, by_user) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)',
    [r.unit_id, r.project_id ?? null, r.label ?? null, r.action, r.old == null ? null : JSON.stringify(r.old), r.new == null ? null : JSON.stringify(r.new), r.reason ?? null, r.batch ?? null, r.by ?? null]);
}
/** Only what changed: { field: [old, new] }. */
export function diff(a: any, b: any) { const o: Record<string, [any, any]> = {}; for (const k of Object.keys(b)) { const x = a?.[k] ?? null, y = b[k] ?? null; if (String(x) !== String(y) && !(x != null && y != null && Number(x) === Number(y) && !isNaN(Number(x)))) o[k] = [x, y]; } return o; }

@Controller()
export class InventoryController {
  constructor(private db: Db, private audit: Audit) {}
  private view(u: AuthUser) { if (!['crm.inventory', 'crm.inventory.manage', 'crm.leads.own', 'crm.leads.all'].some(p => can(u, p))) throw new ForbiddenException(); }
  private filters(q: any) {
    const p: any[] = []; const w: string[] = []; const add = (sql: string, v: any) => { p.push(v); w.push(sql.replace('?', `$${p.length}`)); };
    if (Number(q.project_id)) add('x.project_id = ?', Number(q.project_id)); else w.push('pr.archived_at IS NULL');
    if (q.status) add('x.status = ?', String(q.status)); if (q.category) add('x.category = ?', String(q.category)); if (q.facing) add('x.facing = ?', String(q.facing));
    if (q.floor === 'none') w.push('x.floor IS NULL'); else if (q.floor !== undefined && q.floor !== '' && !isNaN(Number(q.floor))) add('x.floor = ?', Number(q.floor));
    if (q.block) add('x.block = ?', String(q.block));
    if (q.variant_id === 'none') w.push('x.variant_id IS NULL'); else if (Number(q.variant_id)) add('x.variant_id = ?', Number(q.variant_id));
    if (q.q) { p.push(`%${String(q.q).slice(0, 60)}%`); const n = p.length; w.push(`(x.label ILIKE $${n} OR x.config ILIKE $${n} OR b.buyer_name ILIKE $${n})`); }
    if (Number(q.min_price)) add('x.rate >= ?', Number(q.min_price)); if (Number(q.max_price)) add('x.rate <= ?', Number(q.max_price));
    return { p, where: w.length ? 'WHERE ' + w.join(' AND ') : '' };
  }
  private base = `FROM crm_units x JOIN projects pr ON pr.id=x.project_id LEFT JOIN crm_variants vr ON vr.id=x.variant_id LEFT JOIN crm_bookings b ON b.unit_id=x.id AND b.status='active'`;

  // ---------------------------------------------------------------- list / export / detail
  @Get('crm/inventory/units') async list(@Query() q: any, @User() u: AuthUser) {
    this.view(u); const { p, where } = this.filters(q);
    const size = Math.min(Math.max(Number(q.size) || 50, 1), q.all ? 20000 : 500), page = Math.max(Number(q.page) || 1, 1);
    const SORT: Record<string, string> = { label: 'pr.name, x.floor NULLS FIRST, length(x.label), x.label', price: 'x.rate NULLS LAST', price_desc: 'x.rate DESC NULLS LAST', status: 'x.status, x.label', updated: 'x.updated_at DESC' };
    const total = (await this.db.one(`SELECT count(*)::int n ${this.base} ${where}`, p))?.n ?? 0;
    const showBuyer = can(u, 'crm.bookings') || can(u, 'crm.leads.all');
    const rows = await this.db.q(`SELECT x.id, x.project_id, pr.name project, x.label, x.category, x.config, x.block, x.floor, x.area_sqft::float, x.carpet_sqft::float, x.saleable_sqft::float, x.rate::float, x.facing, x.status, x.note, x.hold_until, (SELECT COALESCE(he.first_name || ' ' || COALESCE(he.last_name,''), hu.email) FROM users hu LEFT JOIN employees he ON he.id=hu.employee_id WHERE hu.id=x.hold_by) hold_by_name, x.updated_at, x.variant_id, vr.name variant,
        b.id booking_id, ${showBuyer ? 'b.buyer_name' : 'NULL'} buyer_name, EXISTS (SELECT 1 FROM crm_price_requests r WHERE r.unit_id=x.id AND r.status='pending') price_pending
      ${this.base} ${where} ORDER BY ${SORT[q.sort] ?? SORT.label} LIMIT ${size} OFFSET ${(page - 1) * size}`, p);
    const facets = await this.db.one(`SELECT COALESCE(json_agg(DISTINCT x.floor) FILTER (WHERE x.floor IS NOT NULL), '[]') floors, COALESCE(json_agg(DISTINCT x.block) FILTER (WHERE x.block IS NOT NULL), '[]') blocks,
        COALESCE(json_agg(DISTINCT x.category) FILTER (WHERE x.category IS NOT NULL), '[]') categories, COALESCE(json_agg(DISTINCT jsonb_build_object('id', vr.id, 'name', vr.name)) FILTER (WHERE vr.id IS NOT NULL), '[]') variants, count(*) FILTER (WHERE x.status='available')::int available, count(*) FILTER (WHERE x.status='hold')::int hold,
        count(*) FILTER (WHERE x.status='booked')::int booked, count(*) FILTER (WHERE x.status='sold')::int sold, count(*) FILTER (WHERE x.status='blocked')::int blocked ${this.base} ${where}`, p);
    return { rows, total, page, size, pages: Math.ceil(total / size), facets };
  }
  /** Ids of every unit matching the filters – for "select all" across pages. */
  @Get('crm/inventory/unit-ids') async ids(@Query() q: any, @User() u: AuthUser) { this.view(u); const { p, where } = this.filters(q); return (await this.db.q(`SELECT x.id ${this.base} ${where} LIMIT 20000`, p)).map((r: any) => r.id); }
  @Get('crm/inventory/export') async export(@Query() q: any, @User() u: AuthUser, @Res() res: any) {
    const { rows } = await this.list({ ...q, all: 1, size: 20000 }, u);
    const wb = new ExcelJS.Workbook(); const ws = wb.addWorksheet('Inventory');
    ws.addRow(['PROJECT', 'UNIT NO.', 'CATEGORY', 'TYPE', 'BLOCK / WING', 'FLOOR', 'CARPET AREA (SQ.FT.)', 'SALEABLE AREA (SQ.FT.)', 'AREA (SQ.FT.)', 'PRICE (₹)', 'FACING', 'STATUS', 'REMARKS', 'BUYER']).font = { bold: true };
    for (const r of rows) ws.addRow([r.project, r.label, r.category, r.config, r.block, r.floor, r.carpet_sqft, r.saleable_sqft, r.area_sqft, r.rate, r.facing, r.status, r.note, r.buyer_name]);
    ws.columns.forEach(c => { c.width = 16; }); ws.views = [{ state: 'frozen', ySplit: 1 }];
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'); res.setHeader('Content-Disposition', 'attachment; filename="inventory.xlsx"'); res.send(Buffer.from(await wb.xlsx.writeBuffer()));
  }
  @Get('crm/units/:id/detail') async detail(@Param('id') id: string, @User() u: AuthUser) {
    this.view(u); const x = await this.db.one(`SELECT x.*, x.area_sqft::float, x.carpet_sqft::float, x.saleable_sqft::float, x.rate::float, pr.name project FROM crm_units x JOIN projects pr ON pr.id=x.project_id WHERE x.id=$1`, [idParam(id)]);
    if (!x) throw new NotFoundException('Unit not found'); const money = can(u, 'crm.bookings') || can(u, 'crm.receipts') || can(u, 'crm.leads.all');
    const bookings = money ? await this.db.q(`SELECT b.id, b.buyer_name, b.phone, b.status, b.booked_on, (b.price-b.discount)::float net, COALESCE((SELECT sum(amount) FROM crm_receipts r WHERE r.booking_id=b.id AND r.verified_at IS NOT NULL),0)::float received,
        (SELECT count(*)::int FROM crm_documents d WHERE d.booking_id=b.id) documents FROM crm_bookings b WHERE b.unit_id=$1 ORDER BY b.id DESC`, [x.id]) : [];
    const loan = money ? await this.db.one('SELECT id, customer_name, stage FROM loan_files WHERE unit_id=$1 ORDER BY id DESC LIMIT 1', [x.id]).catch(() => null) : null;
    const prices = await this.db.q(`SELECT r.*, r.old_rate::float, r.new_rate::float FROM crm_price_requests r WHERE r.unit_id=$1 ORDER BY r.id DESC LIMIT 20`, [x.id]);
    const history = await this.history(String(x.id), u);
    return { unit: x, bookings, loan, price_requests: prices, history, can: { edit: can(u, 'crm.inventory.manage'), delete: can(u, 'crm.inventory.delete') } };
  }
  @Get('crm/units/:id/history') async history(@Param('id') id: string, @User() u: AuthUser) {
    this.view(u); return this.db.q(`SELECT h.*, COALESCE(e.first_name || ' ' || COALESCE(e.last_name,''), us.email) by_name FROM crm_unit_history h LEFT JOIN users us ON us.id=h.by_user LEFT JOIN employees e ON e.id=us.employee_id WHERE h.unit_id=$1 ORDER BY h.at DESC, h.id DESC LIMIT 200`, [idParam(id)]);
  }
  @Get('crm/inventory/history') async projHistory(@Query() q: any, @User() u: AuthUser) {
    this.view(u); return this.db.q(`SELECT h.*, p.name project, COALESCE(e.first_name || ' ' || COALESCE(e.last_name,''), us.email) by_name FROM crm_unit_history h LEFT JOIN projects p ON p.id=h.project_id LEFT JOIN users us ON us.id=h.by_user LEFT JOIN employees e ON e.id=us.employee_id
      ${Number(q.project_id) ? 'WHERE h.project_id=$1' : ''} ORDER BY h.at DESC, h.id DESC LIMIT 500`, Number(q.project_id) ? [Number(q.project_id)] : []);
  }

  // ---------------------------------------------------------------- add / duplicate
  private clean(b: any, partial: boolean) {
    const d = pick(b, { label: { type: 'string', required: !partial, max: 30 }, category: { type: 'string', enum: CATS }, config: { type: 'string', max: 60 }, block: { type: 'string', max: 30 }, floor: { type: 'int', min: -5, max: 200 },
      area_sqft: { type: 'number', min: 0, max: 10000000 }, carpet_sqft: { type: 'number', min: 0, max: 10000000 }, saleable_sqft: { type: 'number', min: 0, max: 10000000 }, rate: { type: 'money', min: 0 }, facing: { type: 'string', enum: FACINGS },
      status: { type: 'string', enum: EDIT_STATUSES }, note: 'text' }, partial);
    if (d.label !== undefined) { d.label = String(d.label).trim(); if (!d.label) throw new BadRequestException('Unit number is required'); }
    return d;
  }
  private async labelFree(c: Q, projectId: number, label: string, exceptId?: number) {
    if ((await c.query('SELECT 1 FROM crm_units WHERE project_id=$1 AND lower(label)=lower($2) AND id <> COALESCE($3, 0)', [projectId, label, exceptId ?? null])).rows[0]) throw new BadRequestException(`Unit ${label} already exists in this project`);
    if ((await c.query('SELECT 1 FROM crm_units_bin WHERE project_id=$1 AND lower(label)=lower($2)', [projectId, label])).rows[0]) throw new BadRequestException(`Unit ${label} is in the recycle bin – restore it instead of adding it again`);
  }
  private async insert(c: Q, projectId: number, d: any, u: AuthUser, action: string, reason?: string) {
    await this.labelFree(c, projectId, d.label); const direct = can(u, 'crm.price.approve'); const ks = Object.keys(d).filter(k => d[k] != null && (k !== 'rate' || direct));
    const x = (await c.query(`INSERT INTO crm_units(project_id, ${ks.map(k => `"${k}"`).join(',')}) VALUES ($1, ${ks.map((_, i) => `$${i + 2}`).join(',')}) RETURNING *`, [projectId, ...ks.map(k => d[k])])).rows[0];
    if (!direct && d.rate != null) await priceChange(c, u, x.id, null, d.rate, 'New unit price');
    await unitHist(c, [{ unit_id: x.id, project_id: projectId, label: x.label, action, new: pickUnit(x), reason, by: u.userId }]); return x;
  }
  @Perm('crm.inventory.manage') @Post('crm/projects/:id/units') async add(@Param('id') id: string, @Body() b: any, @User() u: AuthUser) {
    const p = await this.db.one('SELECT id, archived_at FROM projects WHERE id=$1', [idParam(id)]); if (!p) throw new NotFoundException('Project not found'); if (p.archived_at) throw new BadRequestException('This project is archived – restore it first');
    const d = this.clean(b, false); const x = await this.db.tx(c => this.insert(c, p.id, d, u, 'add'));
    await this.audit.log(u, 'crm.unit.add', 'crm_unit', x.id, null, x); return x;
  }
  @Perm('crm.inventory.manage') @Post('crm/units/:id/duplicate') async duplicate(@Param('id') id: string, @Body() b: any, @User() u: AuthUser) {
    const s = await this.db.one('SELECT * FROM crm_units WHERE id=$1', [idParam(id)]); if (!s) throw new NotFoundException('Unit not found');
    const d = pick(b, { label: { type: 'string', required: true, max: 30 }, project_id: 'int' }); const pid = d.project_id ?? s.project_id;
    const copy: any = { ...pickUnit(s), label: String(d.label).trim(), status: 'available' }; delete copy.note;
    const x = await this.db.tx(c => this.insert(c, pid, copy, u, 'duplicate', `Copy of ${s.label}`)); await this.audit.log(u, 'crm.unit.duplicate', 'crm_unit', x.id, { from: s.id }, x); return x;
  }

  // ---------------------------------------------------------------- bulk edit (preview → save)
  @Perm('crm.inventory.manage') @Post('crm/inventory/bulk-edit') async bulkEdit(@Body() b: any, @User() u: AuthUser) {
    const ids = pick(b, { unit_ids: { type: 'int[]', required: true } }).unit_ids as number[]; const dry = b?.dry_run !== false; const reason = String(b?.reason ?? '').slice(0, 500) || null;
    if (!ids.length || ids.length > 5000) throw new BadRequestException('Select between 1 and 5000 units');
    const set = this.clean(b?.set ?? {}, true); delete set.label;
    let variant: any = null; if (b?.set?.variant_id) { variant = await this.db.one('SELECT * FROM crm_variants WHERE id=$1', [Number(b.set.variant_id)]); if (!variant) throw new BadRequestException('Unknown variant'); }
    const pr = b?.price ? pick(b.price, { mode: { type: 'string', required: true, enum: ['set', 'add', 'pct', 'per_sqft', 'variant'] }, value: { type: 'number', required: true }, round_to: { type: 'int', min: 1, max: 100000 } }) : null;
    if (pr && pr.mode === 'pct' && (pr.value <= -90 || pr.value > 200)) throw new BadRequestException('Percentage must be between −90 and 200');
    if (pr && ['set', 'per_sqft'].includes(pr.mode) && pr.value <= 0) throw new BadRequestException('Price must be above zero');
    if (pr?.mode === 'variant' && !variant) throw new BadRequestException('Choose the variant whose price should be used');
    if (!Object.keys(set).length && !pr && !variant) throw new BadRequestException('Choose at least one field to change');
    const units = await this.db.q(`SELECT x.*, EXISTS (SELECT 1 FROM crm_bookings k WHERE k.unit_id=x.id AND k.status='active') booked FROM crm_units x WHERE x.id = ANY($1::int[]) ORDER BY x.project_id, x.floor NULLS FIRST, length(x.label), x.label`, [ids]);
    if (units.length !== new Set(ids).size) throw new BadRequestException('Some selected units no longer exist – refresh the list');
    const direct = can(u, 'crm.price.approve'); const plan: any[] = [];
    for (const x of units) {
      const nv: any = { ...set }; const notes: string[] = [];
      if (variant) { if (variant.project_id !== x.project_id) { plan.push({ id: x.id, project_id: x.project_id, label: x.label, changes: {}, notes: ['variant is of another project – skipped'], price_needs_approval: false }); continue; }
        nv.variant_id = variant.id; for (const k of ['category', 'config', 'carpet_sqft', 'saleable_sqft', 'area_sqft']) if (variant[k] != null && nv[k] === undefined) nv[k] = ['carpet_sqft', 'saleable_sqft', 'area_sqft'].includes(k) ? Number(variant[k]) : variant[k]; }
      if (nv.status && (x.booked || ['booked', 'sold'].includes(x.status))) { delete nv.status; notes.push('status kept – unit is booked/sold (cancel the booking to free it)'); }
      if (pr) { const old = Number(x.rate ?? 0), rd = pr.round_to ?? 1; const area = Number(x.saleable_sqft ?? x.area_sqft ?? x.carpet_sqft ?? 0);
        const vArea = Number(nv.saleable_sqft ?? nv.area_sqft ?? nv.carpet_sqft ?? area);
        let n = pr.mode === 'set' ? pr.value : pr.mode === 'add' ? old + pr.value : pr.mode === 'pct' ? old * (1 + pr.value / 100) : pr.mode === 'variant' ? (variant.base_price ? Number(variant.base_price) : variant.rate_per_sqft && vArea > 0 ? vArea * Number(variant.rate_per_sqft) : NaN) : area > 0 ? area * pr.value : NaN;
        if (!['set', 'per_sqft', 'variant'].includes(pr.mode) && !x.rate) notes.push('no price yet – price not changed'); else if (isNaN(n)) notes.push('no area – per sq ft price not possible');
        else { n = Math.round(n / rd) * rd; if (n <= 0) notes.push('price would be zero or less – not changed'); else nv.rate = r0(n); } }
      const ch = diff({ ...pickUnit(x), variant_id: x.variant_id ?? null }, nv); plan.push({ id: x.id, project_id: x.project_id, label: x.label, changes: ch, notes, price_needs_approval: !!ch.rate && !direct });
    }
    const changing = plan.filter(p => Object.keys(p.changes).length);
    if (dry) return { dry_run: true, selected: units.length, will_change: changing.length, unchanged: units.length - changing.length, price_needs_approval: changing.some(p => p.price_needs_approval), rows: plan };
    const batch = crypto.randomUUID();
    await this.db.tx(async c => {
      for (const p of changing) {
        const upd: any = Object.fromEntries(Object.entries(p.changes).map(([k, v]: any) => [k, v[1]]));
        if (upd.rate !== undefined && !(await priceChange(c, u, p.id, p.changes.rate[0], upd.rate, reason ?? 'Bulk price revision'))) { delete upd.rate; await unitHist(c, [{ unit_id: p.id, project_id: p.project_id, label: p.label, action: 'price_request', old: { rate: p.changes.rate[0] }, new: { rate: p.changes.rate[1] }, reason, batch, by: u.userId }]); }
        const k = Object.keys(upd); if (!k.length) continue;
        await c.query(`UPDATE crm_units SET ${k.map((y, i) => `"${y}"=$${i + 2}`).join(',')}${upd.status && upd.status !== 'hold' ? ', hold_until=NULL, hold_by=NULL' : upd.status === 'hold' ? `, hold_until=now() + interval '48 hours', hold_by=${Number(u.userId)}` : ''}, updated_at=now() WHERE id=$1`, [p.id, ...k.map(y => upd[y])]);
        await unitHist(c, [{ unit_id: p.id, project_id: p.project_id, label: p.label, action: 'bulk_edit', old: Object.fromEntries(k.map(y => [y, p.changes[y][0]])), new: upd, reason, batch, by: u.userId }]);
      }
      await this.audit.log(u, 'crm.units.bulk_edit', 'crm_units', null, { units: changing.length, batch }, { set, price: pr, reason }, c);
    });
    return { dry_run: false, changed: changing.length, batch, price_requests: direct ? 0 : changing.filter(p => p.changes.rate).length };
  }

  // ---------------------------------------------------------------- delete → recycle bin, restore
  async deleteUnits(ids: number[], reason: string | null, dry: boolean, u: AuthUser) {
    if (!ids.length || ids.length > 5000) throw new BadRequestException('Select between 1 and 5000 units');
    const units = await this.db.q(`SELECT x.id, x.project_id, x.label, x.status, pr.name project, EXISTS (SELECT 1 FROM crm_bookings b WHERE b.unit_id=x.id) booked, EXISTS (SELECT 1 FROM loan_files f WHERE f.unit_id=x.id) loan,
        EXISTS (SELECT 1 FROM con_issues i WHERE i.unit_id=x.id) issue FROM crm_units x JOIN projects pr ON pr.id=x.project_id WHERE x.id = ANY($1::int[]) ORDER BY pr.name, x.label`, [ids]);
    const ok = units.filter((x: any) => !x.booked && !x.loan && !x.issue && EDIT_STATUSES.includes(x.status));
    const kept = units.filter((x: any) => !ok.includes(x)).map((x: any) => ({ id: x.id, label: x.label, project: x.project, why: x.booked ? 'has a booking (even cancelled) – payments and history must stay' : x.loan ? 'has a home-loan file' : x.issue ? 'has a site defect record' : `status ${x.status}` }));
    const list = ok.map((x: any) => ({ id: x.id, label: x.label, project: x.project, status: x.status }));
    if (dry) return { dry_run: true, will_delete: list, kept };
    if (!reason) throw new BadRequestException('Write why these units are deleted');
    const batch = crypto.randomUUID();
    if (ok.length) await this.db.tx(async c => {
      for (const x of ok) {
        const row = (await c.query('SELECT * FROM crm_units WHERE id=$1 FOR UPDATE', [x.id])).rows[0];
        await c.query('INSERT INTO crm_units_bin(id, project_id, label, data, reason, batch, deleted_by) VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT (id) DO UPDATE SET data=EXCLUDED.data, reason=EXCLUDED.reason, batch=EXCLUDED.batch, deleted_by=EXCLUDED.deleted_by, deleted_at=now()',
          [x.id, x.project_id, x.label, JSON.stringify(row), reason, batch, u.userId]);
        await c.query('DELETE FROM crm_units WHERE id=$1', [x.id]);
        await unitHist(c, [{ unit_id: x.id, project_id: x.project_id, label: x.label, action: 'delete', old: pickUnit(row), reason, batch, by: u.userId }]);
      }
      await this.audit.log(u, 'crm.units.delete', 'crm_units', null, { units: list.map(x => `${x.project} ${x.label}`) }, { reason, batch }, c);
    });
    return { dry_run: false, deleted: ok.length, deleted_labels: list.map(x => x.label), kept, batch };
  }
  @Perm('crm.inventory.delete') @Post('crm/inventory/delete') del(@Body() b: any, @User() u: AuthUser) {
    const d = pick(b, { unit_ids: { type: 'int[]', required: true }, reason: 'text', dry_run: 'bool' }); return this.deleteUnits(d.unit_ids, d.reason ?? null, d.dry_run !== false, u);
  }
  @Get('crm/inventory/bin') bin(@Query('project_id') pid: string, @User() u: AuthUser) {
    this.view(u); return this.db.q(`SELECT bn.id, bn.project_id, p.name project, bn.label, bn.reason, bn.deleted_at, bn.data->>'config' config, (bn.data->>'rate')::float rate, COALESCE(e.first_name || ' ' || COALESCE(e.last_name,''), us.email) deleted_by_name,
        EXISTS (SELECT 1 FROM crm_units x WHERE x.project_id=bn.project_id AND lower(x.label)=lower(bn.label)) label_taken
      FROM crm_units_bin bn JOIN projects p ON p.id=bn.project_id LEFT JOIN users us ON us.id=bn.deleted_by LEFT JOIN employees e ON e.id=us.employee_id ${Number(pid) ? 'WHERE bn.project_id=$1' : ''} ORDER BY bn.deleted_at DESC LIMIT 5000`, Number(pid) ? [Number(pid)] : []);
  }
  @Perm('crm.inventory.delete') @Post('crm/inventory/restore') async restore(@Body() b: any, @User() u: AuthUser) {
    const d = pick(b, { ids: { type: 'int[]', required: true } }); if (!d.ids.length) throw new BadRequestException('Choose units to restore');
    const rows = await this.db.q('SELECT * FROM crm_units_bin WHERE id = ANY($1::int[])', [d.ids]); const skipped: any[] = []; let restored = 0; const batch = crypto.randomUUID();
    await this.db.tx(async c => {
      for (const r of rows) {
        if ((await c.query('SELECT 1 FROM crm_units WHERE project_id=$1 AND lower(label)=lower($2)', [r.project_id, r.label])).rows[0]) { skipped.push({ label: r.label, why: 'a unit with this number exists now' }); continue; }
        const data = { ...r.data, status: EDIT_STATUSES.includes(r.data.status) && r.data.status !== 'hold' ? r.data.status : 'available', hold_until: null, hold_by: null };
        await c.query(`INSERT INTO crm_units SELECT * FROM jsonb_populate_record(NULL::crm_units, $1::jsonb)`, [JSON.stringify(data)]);
        await c.query('DELETE FROM crm_units_bin WHERE id=$1', [r.id]); restored++;
        await unitHist(c, [{ unit_id: r.id, project_id: r.project_id, label: r.label, action: 'restore', new: pickUnit(data), reason: `Restored (deleted for: ${r.reason})`, batch, by: u.userId }]);
      }
      await c.query(`SELECT setval(pg_get_serial_sequence('crm_units','id'), GREATEST((SELECT max(id) FROM crm_units), 1))`).catch(() => null);
      await this.audit.log(u, 'crm.units.restore', 'crm_units', null, null, { restored, skipped }, c);
    });
    return { restored, skipped };
  }

  // ---------------------------------------------------------------- Excel import (all projects), background job, error report
  private async parse(buf: Buffer, defaultProject: number | null) {
    const wb = new ExcelJS.Workbook(); try { await wb.xlsx.load(await cleanXlsx(buf)); } catch { throw new BadRequestException('Could not read this Excel file'); }
    let ws: any = null, hr = 0; const h: Record<string, number> = {};
    for (const w of wb.worksheets) { for (let r = 1; r <= Math.min(w.rowCount, 15) && !hr; r++) { const t: string[] = []; w.getRow(r).eachCell((c: any, i: number) => { t[i] = String(c.text ?? '').trim().toUpperCase(); }); if (t.some(x => /^(UNIT|FLAT|SHOP|PLOT)\b/.test(x ?? '')) && t.filter(Boolean).length >= 2) { hr = r; t.forEach((x, i) => { if (x) h[x] = i; }); } } if (hr) { ws = w; break; } }
    if (!ws) throw new BadRequestException('No sheet with a "Unit no." column was found – use the template');
    const col = (...k: RegExp[]) => { const key = Object.keys(h).find(x => k.some(y => y.test(x))); return key ? h[key] : 0; };
    const C = { project: col(/^PROJECT/), unit: col(/^(UNIT|FLAT|SHOP|PLOT)\b/), cat: col(/CATEGORY/), type: col(/^TYPE|BHK|CONFIG/), block: col(/BLOCK|WING|TOWER/), floor: col(/FLOOR/), carpet: col(/CARPET/), sale: col(/SALEABLE|SUPER|BUILT/),
      area: col(/^AREA|PLOT AREA/), rate: col(/^(?!.*(JANTRI|AGREEMENT)).*(PRICE|RATE|VALUE|COST)/), facing: col(/FACING/), status: col(/STATUS/), note: col(/REMARK|NOTE/) };
    const projects = await this.db.q('SELECT id, name, archived_at FROM projects'); const byName = new Map(projects.map((p: any) => [p.name.trim().toLowerCase(), p]));
    const rows: any[] = []; const seen = new Set<string>();
    for (let r = hr + 1; r <= ws.rowCount; r++) {
      const row = ws.getRow(r); const g = (i: number) => i ? String(row.getCell(i).text ?? '').trim() : ''; const label = g(C.unit); const errs: string[] = [];
      if (!label && !row.values?.toString().replace(/,/g, '').trim()) continue; if (/^(total|note)/i.test(label)) continue;
      if (!label) errs.push('unit no. is empty'); else if (label.length > 30) errs.push('unit no. longer than 30 letters');
      const pn = g(C.project); let pid = defaultProject; let newProject: string | null = null;
      if (pn) { const p: any = byName.get(pn.toLowerCase()); if (p) { pid = p.id; if (p.archived_at) errs.push(`project "${pn}" is archived`); } else { pid = null; newProject = pn.slice(0, 120); } }
      else if (!pid) errs.push('project is empty (fill the Project column or choose a project)');
      const key = `${pid ?? newProject}|${label.toLowerCase()}`; if (label && seen.has(key)) errs.push('same unit no. twice in the file'); seen.add(key);
      const nums: Record<string, number | null> = {}; for (const [k, ci] of [['carpet_sqft', C.carpet], ['saleable_sqft', C.sale], ['area_sqft', C.area], ['rate', C.rate]] as [string, number][]) { const t = g(ci); nums[k] = t ? num(t) : null; if (t && nums[k] == null) errs.push(`${k === 'rate' ? 'price' : k.replace('_sqft', ' area')} "${t}" is not a number`); }
      const fl = g(C.floor); const floor = !fl ? null : /^-?\d+$/.test(fl) ? Number(fl) : /ground|^g$/i.test(fl) ? 0 : undefined; if (floor === undefined) errs.push(`floor "${fl}" is not a number (use 0 for ground)`);
      const ft = g(C.facing); const facing = ft ? FACINGS.find(f => f.toLowerCase() === ft.toLowerCase().replace(/\s+/g, '-')) : null; if (ft && !facing) errs.push(`facing "${ft}" – use ${FACINGS.join(', ')}`);
      const stt = g(C.status).toLowerCase(); const status = !stt || /avail/.test(stt) ? 'available' : /hold/.test(stt) ? 'hold' : /block|not for sale/.test(stt) ? 'blocked' : /book|sold/.test(stt) ? 'keep' : null; if (!status) errs.push(`status "${g(C.status)}" – use Available, Hold or Blocked`);
      const type = g(C.type), catTxt = g(C.cat) || type;
      rows.push({ row: r, project_id: pid, new_project: newProject, unit: label, category: catTxt ? CAT(catTxt) : null, config: CFG(type) ?? (type && !/shop|plot/i.test(type) ? type.slice(0, 60) : null), block: g(C.block) || null, floor: floor ?? null,
        carpet_sqft: nums.carpet_sqft, saleable_sqft: nums.saleable_sqft, area_sqft: nums.area_sqft ?? nums.saleable_sqft ?? nums.carpet_sqft, rate: nums.rate, facing: facing ?? null, status, note: g(C.note) || null, errors: errs });
    }
    if (!rows.length) throw new BadRequestException('No unit rows found under the header');
    return rows;
  }
  @Perm('crm.inventory.manage') @Post('crm/inventory/import') @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 15 << 20 } }))
  async import(@UploadedFile() file: any, @Body() b: any, @User() u: AuthUser) {
    if (!file) throw new BadRequestException('Choose the Excel file'); const dry = String(b?.dry_run ?? 'true') !== 'false'; const createProjects = String(b?.create_projects ?? 'false') === 'true';
    const rows = await this.parse(file.buffer, Number(b?.project_id) || null);
    if (createProjects && rows.some(r => r.new_project) && !can(u, 'org.manage') && !can(u, '*')) throw new ForbiddenException('Only project admins (org.manage) can create new projects from Excel');
    for (const r of rows) if (r.new_project && !createProjects) r.errors.push(`project "${r.new_project}" does not exist – tick "create new projects" or fix the name`);
    // add or update? (existing unit of the same project = update; never a duplicate)
    for (const r of rows.filter(x => x.project_id && x.unit)) {
      const cur = await this.db.one(`SELECT x.id, EXISTS (SELECT 1 FROM crm_bookings k WHERE k.unit_id=x.id AND k.status='active') booked FROM crm_units x WHERE x.project_id=$1 AND lower(x.label)=lower($2)`, [r.project_id, r.unit]);
      r.action = cur ? 'update' : 'add'; r.unit_id = cur?.id ?? null; r.booked = !!cur?.booked;
      if (!cur && (await this.db.one('SELECT 1 FROM crm_units_bin WHERE project_id=$1 AND lower(label)=lower($2)', [r.project_id, r.unit]))) r.errors.push('this unit is in the recycle bin – restore it instead');
      if (r.status === 'keep' && !cur?.booked) r.errors.push('status booked/sold needs a booking – add it in Bookings (or Import bookings)');
    }
    for (const r of rows) { if (r.new_project) r.action = 'add'; if (r.errors.length) r.action = 'error'; }
    const summary = { total: rows.length, will_add: rows.filter(r => r.action === 'add').length, will_update: rows.filter(r => r.action === 'update').length, errors: rows.filter(r => r.action === 'error').length, new_projects: [...new Set(rows.filter(r => r.new_project && !r.errors.length).map(r => r.new_project))] };
    if (dry) return { dry_run: true, ...summary, rows };
    const good = rows.filter(r => r.action !== 'error'); if (!good.length) throw new BadRequestException('No correct row to import – fix the errors and try again');
    const job = await this.db.one(`INSERT INTO crm_import_jobs(kind, project_id, file_name, status, total, skipped, errors, by_user) VALUES ('units',$1,$2,'queued',$3,$4,$5,$6) RETURNING *`,
      [Number(b?.project_id) || null, String(file.originalname ?? '').slice(0, 120), good.length, rows.length - good.length, JSON.stringify(rows.filter(r => r.action === 'error').map(r => ({ row: r.row, unit: r.unit, errors: r.errors }))), u.userId]);
    const run = () => this.runImport(job.id, good, u).catch(async e => { await this.db.q(`UPDATE crm_import_jobs SET status='failed', message=$2, finished_at=now() WHERE id=$1`, [job.id, String(e?.message ?? e).slice(0, 500)]); });
    if (good.length > 200 && String(b?.wait ?? '') !== 'true') { setImmediate(run); return { dry_run: false, job_id: job.id, background: true, ...summary }; }
    await run(); return { dry_run: false, job_id: job.id, background: false, ...summary, job: await this.job(String(job.id), u) };
  }
  /** One transaction for the whole file (all or nothing); progress is written outside it so the screen can show it. */
  private async runImport(jobId: number, rows: any[], u: AuthUser) {
    await this.db.q(`UPDATE crm_import_jobs SET status='running' WHERE id=$1`, [jobId]); const batch = `import-${jobId}`; let added = 0, updated = 0; const direct = can(u, 'crm.price.approve');
    await this.db.tx(async c => {
      const made = new Map<string, number>();
      for (const [i, r] of rows.entries()) {
        let pid = r.project_id; if (!pid && r.new_project) { const k = r.new_project.toLowerCase(); pid = made.get(k) ?? (await c.query(`INSERT INTO projects(name, status, for_sale) VALUES ($1,'active',true) RETURNING id`, [r.new_project])).rows[0].id; made.set(k, pid); }
        const v: any = { category: r.category, config: r.config, block: r.block, floor: r.floor, carpet_sqft: r.carpet_sqft, saleable_sqft: r.saleable_sqft, area_sqft: r.area_sqft, rate: r.rate, facing: r.facing, note: r.note };
        const cur = r.unit_id ? (await c.query('SELECT * FROM crm_units WHERE id=$1 FOR UPDATE', [r.unit_id])).rows[0] : null;
        if (cur) {
          const upd: any = Object.fromEntries(Object.entries(v).filter(([k, x]) => x != null && (k !== 'rate' || direct))); if (r.status && r.status !== 'keep' && !r.booked) upd.status = r.status;
          const ch = diff(pickUnit(cur), upd); const k = Object.keys(ch);
          if (k.length) { await c.query(`UPDATE crm_units SET ${k.map((y, j) => `"${y}"=$${j + 2}`).join(',')}, updated_at=now() WHERE id=$1`, [cur.id, ...k.map(y => upd[y])]); updated++;
            await unitHist(c, [{ unit_id: cur.id, project_id: cur.project_id, label: cur.label, action: 'import', old: Object.fromEntries(k.map(y => [y, ch[y][0]])), new: Object.fromEntries(k.map(y => [y, ch[y][1]])), batch, by: u.userId }]); }
          if (!direct && r.rate != null && Number(cur.rate) !== r.rate) await priceChange(c, u, cur.id, cur.rate, r.rate, 'Excel import');
        } else {
          const d: any = Object.fromEntries(Object.entries({ ...v, label: r.unit, status: r.status === 'keep' ? 'available' : r.status }).filter(([, x]) => x != null));
          if ((await c.query('SELECT 1 FROM crm_units WHERE project_id=$1 AND lower(label)=lower($2)', [pid, r.unit])).rows[0]) throw new BadRequestException(`Row ${r.row}: unit ${r.unit} was added by someone else meanwhile – run the import again`);
          await this.insert(c, pid, d, u, 'import', `Excel row ${r.row}`); added++;
        }
        if ((i + 1) % 100 === 0 || i === rows.length - 1) await this.db.q('UPDATE crm_import_jobs SET processed=$2, added=$3, updated=$4 WHERE id=$1', [jobId, i + 1, added, updated]);
      }
      for (const pid of new Set(rows.map(r => r.project_id).filter(Boolean))) await c.query('UPDATE projects SET for_sale=true WHERE id=$1', [pid]);
    });
    await this.db.q(`UPDATE crm_import_jobs SET status='done', processed=total, added=$2, updated=$3, finished_at=now() WHERE id=$1`, [jobId, added, updated]);
    await this.audit.log(u, 'crm.units.import', 'crm_import_jobs', jobId, null, { added, updated });
  }
  @Get('crm/import-jobs/:id') async job(@Param('id') id: string, @User() u: AuthUser) {
    const j = await this.db.one('SELECT * FROM crm_import_jobs WHERE id=$1', [idParam(id)]); if (!j) throw new NotFoundException('Import not found');
    if (j.by_user !== u.userId && !can(u, 'crm.inventory.manage')) throw new ForbiddenException(); return { ...j, pct: j.total ? Math.round(j.processed * 100 / j.total) : 100 };
  }
  @Get('crm/import-jobs/:id/errors') async jobErrors(@Param('id') id: string, @User() u: AuthUser, @Res() res: any) {
    const j = await this.job(id, u); const wb = new ExcelJS.Workbook(); const ws = wb.addWorksheet('Errors');
    ws.addRow(['Excel row', 'Unit no.', 'What to fix']).font = { bold: true }; for (const e of j.errors ?? []) ws.addRow([e.row, e.unit, (e.errors ?? []).join('; ')]);
    if (j.message) ws.addRow(['', '', j.message]); ws.columns.forEach((c, i) => { c.width = i === 2 ? 90 : 14; });
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'); res.setHeader('Content-Disposition', `attachment; filename="import-${j.id}-errors.xlsx"`); res.send(Buffer.from(await wb.xlsx.writeBuffer()));
  }
}
