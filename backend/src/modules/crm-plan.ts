import { BadRequestException, Body, Controller, Get, NotFoundException, Param, Post, Put, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Db } from '../core/db';
import { Audit } from '../core/audit';
import { Files } from '../core/files';
import { AuthUser, Perm, User, can } from '../core/auth';
import { idParam, pick } from '../core/validate';

const KINDS = { logo: 'logo_file_id', cover: 'cover_file_id', plan: 'plan_file_id', brochure: 'brochure_file_id' } as const;
const CATS = ['Flat', 'Shop', 'Office', 'Row house', 'Villa', 'Plot', 'Industrial plot', 'Shed', 'Other'];

/** Clean a free-form JSON object coming from the website: only plain text, numbers, booleans, short arrays and nested objects survive. */
function cleanJson(v: any, depth = 0): any {
  if (v == null) return null;
  if (typeof v === 'string') return v.slice(0, 2000);
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v === 'boolean') return v;
  if (depth > 4) return null;
  if (Array.isArray(v)) return v.slice(0, 300).map(x => cleanJson(x, depth + 1));
  if (typeof v === 'object') { const o: any = {}; for (const [k, x] of Object.entries(v).slice(0, 60)) if (/^[\w ]{1,40}$/.test(k)) o[k] = cleanJson(x, depth + 1); return o; }
  return null;
}
function shapeOf(v: any): number[] | null {
  if (v == null) return null;
  if (!Array.isArray(v) || v.length !== 4 || !v.every(n => typeof n === 'number' && Number.isFinite(n) && n >= -50 && n <= 4000)) throw new BadRequestException('shape must be [x1, y1, x2, y2]');
  const [a, b, c, d] = v.map(n => Math.round(n * 10) / 10); return [Math.min(a, c), Math.min(b, d), Math.max(a, c), Math.max(b, d)];
}

/** Project profile (logo, photos, brochure, amenities) and the clickable site plan / building view. */
@Controller()
export class CrmPlanController {
  constructor(private db: Db, private audit: Audit, private files: Files) {}

  private async project(id: number) { const p = await this.db.one(`SELECT id, name, code, crm_type, location, for_sale, progress_pct, logo_file_id, cover_file_id, plan_file_id, brochure_file_id, sale_info, site_plan FROM projects WHERE id=$1`, [id]); if (!p) throw new NotFoundException('Project not found'); return p; }

  @Perm('crm.inventory', 'crm.inventory.manage', 'crm.leads.own', 'crm.leads.all', 'partner.portal') @Get('crm/projects/:id/plan')
  async get(@Param('id') id: string, @User() u: AuthUser) {
    const p = await this.project(idParam(id));
    const inside = ['crm.inventory', 'crm.inventory.manage', 'crm.leads.own', 'crm.leads.all'].some(x => can(u, x));
    if (!inside && !p.for_sale) throw new NotFoundException('Project not found');
    await this.db.q(`UPDATE crm_units SET status='available', hold_until=NULL, hold_by=NULL WHERE status='hold' AND hold_until < now()`);
    const buyer = can(u, 'crm.bookings') || can(u, 'crm.leads.all');
    const units = await this.db.q(`SELECT x.id, x.label, x.status, x.config, x.category, x.block, x.floor, x.facing, x.area_sqft::float, x.carpet_sqft::float, x.saleable_sqft::float, x.rate::float, x.shape, x.hold_until,
        ${buyer ? 'b.id booking_id, b.buyer_name' : 'NULL::int booking_id, NULL::text buyer_name'}
      FROM crm_units x LEFT JOIN crm_bookings b ON b.unit_id=x.id AND b.status='active' WHERE x.project_id=$1 ORDER BY x.floor NULLS FIRST, length(x.label), x.label`, [p.id]);
    return { project: p, units };
  }

  @Perm('crm.inventory.manage') @Put('crm/projects/:id/plan')
  async save(@Param('id') id: string, @Body() b: any, @User() u: AuthUser) {
    const p = await this.project(idParam(id));
    const d = pick(b, { sale_info: 'json', site_plan: 'json', crm_type: 'string', location: 'string' }, true);
    const sets: string[] = []; const vals: any[] = [p.id];
    if (b.sale_info !== undefined) { vals.push(JSON.stringify(cleanJson(b.sale_info) ?? {})); sets.push(`sale_info=$${vals.length}::jsonb`); }
    if (b.site_plan !== undefined) { vals.push(JSON.stringify(cleanJson(b.site_plan) ?? {})); sets.push(`site_plan=$${vals.length}::jsonb`); }
    if (d.location !== undefined) { vals.push(d.location); sets.push(`location=$${vals.length}`); }
    if (!sets.length) throw new BadRequestException('Nothing to update');
    await this.db.q(`UPDATE projects SET ${sets.join(',')}, for_sale=true WHERE id=$1`, vals);
    await this.audit.log(u, 'crm.project.plan', 'project', p.id, { keys: Object.keys(b ?? {}) });
    return this.project(p.id);
  }

  /** kind = logo | cover | plan | brochure. The plan may be an image of the layout page; the brochure is the original PDF. */
  @Perm('crm.inventory.manage') @Post('crm/projects/:id/files') @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 40 << 20 } }))
  async upload(@Param('id') id: string, @UploadedFile() file: any, @Body() b: any, @User() u: AuthUser) {
    const p = await this.project(idParam(id)); const col = (KINDS as any)[b?.kind];
    if (!col) throw new BadRequestException('kind must be logo, cover, plan or brochure');
    if (!file) throw new BadRequestException('Choose a file');
    if (b.kind !== 'brochure' && file.mimetype === 'application/pdf') throw new BadRequestException('Upload an image (JPG / PNG) for the logo, photo or plan');
    const f = await this.files.save(file, 'project', null, u);
    await this.db.q(`UPDATE projects SET ${col}=$2 WHERE id=$1`, [p.id, f.id]);
    await this.audit.log(u, 'crm.project.file', 'project', p.id, { kind: b.kind, file: f.id });
    return { kind: b.kind, file_id: f.id };
  }

  /** Create / update units from a brochure, a layout plan or an inventory sheet. Status and bookings are never touched here. */
  @Perm('crm.inventory.manage') @Put('crm/projects/:id/plan/units')
  async units(@Param('id') id: string, @Body() b: any, @User() u: AuthUser) {
    const p = await this.project(idParam(id));
    const rows: any[] = Array.isArray(b?.units) ? b.units : []; if (!rows.length) throw new BadRequestException('No units to save');
    if (rows.length > 1500) throw new BadRequestException('At most 1500 units at a time');
    const clean = rows.map((r, i) => {
      const d = pick(r, { label: { type: 'string', required: true, maxLen: 30 }, config: { type: 'string', maxLen: 60 }, category: { type: 'string', enum: CATS }, block: { type: 'string', maxLen: 30 }, floor: { type: 'int', min: -5, max: 120 },
        area_sqft: { type: 'number', min: 0, max: 10000000 }, carpet_sqft: { type: 'number', min: 0, max: 10000000 }, saleable_sqft: { type: 'number', min: 0, max: 10000000 }, rate: { type: 'money', min: 0 },
        facing: { type: 'string', enum: ['East', 'West', 'North', 'South', 'North-East', 'North-West', 'South-East', 'South-West'] } }, true);
      if (!d.label) throw new BadRequestException(`Row ${i + 1}: unit number is missing`);
      return { ...d, shape: r.shape === undefined ? undefined : shapeOf(r.shape) } as Record<string, any>;
    });
    const seen = new Set<string>(); for (const r of clean) { const k = r.label.toLowerCase(); if (seen.has(k)) throw new BadRequestException(`Unit ${r.label} appears twice`); seen.add(k); }
    const COLS = ['config', 'category', 'block', 'floor', 'area_sqft', 'carpet_sqft', 'saleable_sqft', 'rate', 'facing', 'shape'];
    return this.db.tx(async c => {
      let added = 0, updated = 0;
      for (const r of clean) {
        const cur = (await c.query('SELECT id FROM crm_units WHERE project_id=$1 AND lower(label)=lower($2)', [p.id, r.label])).rows[0];
        const ks = COLS.filter(k => (r as any)[k] !== undefined); const vs = ks.map(k => k === 'shape' ? ((r as any)[k] ? JSON.stringify((r as any)[k]) : null) : (r as any)[k]);
        if (cur) { if (ks.length) { await c.query(`UPDATE crm_units SET ${ks.map((k, i) => `"${k}"=$${i + 2}`).join(',')}, updated_at=now() WHERE id=$1`, [cur.id, ...vs]); updated++; } }
        else { await c.query(`INSERT INTO crm_units(project_id, label${ks.map(k => `,"${k}"`).join('')}) VALUES ($1,$2${ks.map((_, i) => `,$${i + 3}`).join('')})`, [p.id, r.label, ...vs]); added++; }
      }
      await c.query('UPDATE projects SET for_sale=true WHERE id=$1', [p.id]);
      await this.audit.log(u, 'crm.plan.units', 'project', p.id, null, { added, updated }, c);
      return { added, updated };
    });
  }
}
