import { BadRequestException, Body, Controller, ForbiddenException, Get, NotFoundException, Param, Patch, Post, Query, Res, StreamableFile, UploadedFile, UseInterceptors } from '@nestjs/common';
import ExcelJS from 'exceljs';
import { applyTemplate, templateData } from './project-templates';
import { FileInterceptor } from '@nestjs/platform-express';
import { Db, Q } from '../core/db';
import { Audit } from '../core/audit';
import { Files } from '../core/files';
import { AuthUser, Perm, User, can } from '../core/auth';
import { idParam, pick } from '../core/validate';

/**
 * Project Command Center: one place for everything about a project. It reuses the existing project row (projects),
 * units (crm_units), charges (crm_project_charges), payment plans, bookings and receipts – nothing is copied.
 * New here: projects.profile (details, about, developer, structure, dates, jantri, custom sections …), the documents & media
 * library (project_docs), JV partners & deals, and unit-wise ownership with history.
 */
const VIEW = ['crm.inventory', 'crm.leads.all', 'org.manage', 'construction.view', 'crm.bookings'];
const EDIT = ['crm.inventory.manage', 'org.manage'];
const canJv = (u: AuthUser) => can(u, 'crm.inventory.manage') || can(u, 'settings.manage');
const PTYPES = ['plot', 'row_house', 'apartment', 'farm_land', 'commercial', 'mixed', 'industrial'];
const STATUS = ['planned', 'active', 'on_hold', 'completed'];
const SECTIONS = ['details', 'location', 'structure', 'dates', 'about', 'developer', 'jantri', 'custom_sections', 'branding', 'connectivity', 'legal', 'deliverables', 'pricing', 'unit_types'];
const KINDS = ['builder', 'land_owner', 'co_builder', 'investor', 'other'];
const OWN = ['builder', 'land_owner', 'partner', 'joint', 'unallocated'];
const BASES = ['units', 'carpet', 'saleable', 'construction', 'plot', 'value', 'revenue', 'manual'];
export const DOC_CATEGORIES = ['Brochure', 'RERA certificate', 'NA order', 'Approvals', 'NOC', 'Legal documents', 'Land documents', 'JV agreements', 'Architectural drawings', 'Structural drawings',
  'Site / layout plan', 'Floor plans', 'Unit plans', 'Parking plans', '3D renders', 'Walkthrough / video', 'Site photos', 'Construction photos', 'Drone photos', 'Sample flat', 'Amenities', 'Marketing creatives', 'Cost sheets', 'Customer documents', 'Other'];
const SLOTS: Record<string, string> = { logo: 'logo_file_id', cover: 'cover_file_id', plan: 'plan_file_id', brochure: 'brochure_file_id' };

/** Which area the agreement value (Jantri) uses: row house / villa → construction area, apartment → saleable, plots → plot area. Changeable per project. */
export function jantriBasis(p: any): string { const b = p?.profile?.jantri?.basis; if (b) return b; return p?.crm_type === 'row_house' ? 'construction' : ['apartment', 'mixed'].includes(p?.crm_type) ? 'saleable' : 'plot'; }
export function unitArea(x: any, basis: string): number | null {
  const v = basis === 'construction' ? x.construction_sqft : basis === 'saleable' ? x.saleable_sqft : basis === 'carpet' ? x.carpet_sqft : basis === 'built_up' ? (x.saleable_sqft ?? x.area_sqft) : x.area_sqft;
  const n = Number(v ?? (basis === 'plot' ? null : x.area_sqft)); return n > 0 ? n : null;
}
export function agreementValue(x: any, p: any) { const basis = jantriBasis(p); const area = unitArea(x, basis); const rate = Number(x.jantri_rate ?? p?.profile?.jantri?.rate ?? 0); const round = Number(p?.profile?.jantri?.round ?? 1) || 1;
  return { basis, area, rate: rate || null, value: area && rate ? Math.round(area * rate / round) * round : null }; }

@Controller()
export class ProjectHubController {
  constructor(private db: Db, private audit: Audit, private files: Files) {}
  private async project(id: any, c?: Q) { const p = (await (c ?? this.db.pool).query('SELECT * FROM projects WHERE id=$1', [idParam(id)])).rows[0]; if (!p) throw new NotFoundException('Project not found'); return p; }
  private jv(u: AuthUser) { if (!canJv(u)) throw new ForbiddenException('JV deals and ownership are only for Admin / inventory managers'); }

  /** All projects as cards: type, status, location, logo/cover, inventory counts and money. */
  @Perm(...VIEW) @Get('projects-hub') async list() {
    return this.db.q(`SELECT p.id, p.name, p.code, p.crm_type, p.status, p.location, p.latitude, p.longitude, p.is_jv, p.for_sale, p.progress_pct, p.logo_file_id, p.cover_file_id, p.rera_no, p.archived_at,
        p.profile->'details'->>'subtype' subtype, p.profile->'about'->>'intro' intro, p.profile->'developer'->>'name' developer,
        count(x.id)::int total, count(x.id) FILTER (WHERE x.status='available')::int available, count(x.id) FILTER (WHERE x.status='hold')::int hold,
        count(x.id) FILTER (WHERE x.status='booked')::int booked, count(x.id) FILTER (WHERE x.status='sold')::int sold, count(x.id) FILTER (WHERE x.status='blocked')::int blocked,
        COALESCE((SELECT sum(b.price-b.discount) FROM crm_bookings b JOIN crm_units u ON u.id=b.unit_id WHERE u.project_id=p.id AND b.status='active'),0)::float booking_value,
        COALESCE((SELECT sum(r.amount) FROM crm_receipts r JOIN crm_bookings b ON b.id=r.booking_id JOIN crm_units u ON u.id=b.unit_id WHERE u.project_id=p.id AND b.status='active' AND r.verified_at IS NOT NULL),0)::float received
      FROM projects p LEFT JOIN crm_units x ON x.project_id=p.id GROUP BY p.id ORDER BY p.archived_at NULLS FIRST, p.for_sale DESC, p.name`);
  }
  /** Create a project (Project Command Center → Create project). */
  @Perm(...EDIT) @Post('projects-hub') async create(@Body() b: any, @User() u: AuthUser) {
    const d = pick(b, { name: { type: 'string', required: true, maxLen: 120 }, code: { type: 'string', maxLen: 30 }, crm_type: { type: 'string', enum: PTYPES as any }, status: { type: 'string', enum: STATUS as any }, location: 'string', subtype: { type: 'string', maxLen: 80 }, is_jv: 'bool', for_sale: 'bool', template: { type: 'string', maxLen: 30 } });
    const tpl = d.template ? await templateData(this.db, d.template) : null; if (tpl && !d.crm_type && PTYPES.includes(tpl.crm_type as any)) d.crm_type = tpl.crm_type;
    if (await this.db.one('SELECT 1 FROM projects WHERE lower(name)=lower($1)', [d.name])) throw new BadRequestException(`A project named "${d.name}" already exists`);
    if (d.code && await this.db.one('SELECT 1 FROM projects WHERE lower(code)=lower($1)', [d.code])) throw new BadRequestException(`Code ${d.code} is already used`);
    const co = await this.db.one('SELECT id FROM companies ORDER BY id LIMIT 1');
    const r = await this.db.tx(async c => {
      const p = (await c.query(`INSERT INTO projects(company_id, name, code, crm_type, status, location, is_jv, for_sale, created_by, profile) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`,
        [co?.id ?? null, d.name, d.code ?? null, d.crm_type ?? null, d.status ?? 'active', d.location ?? null, d.is_jv ?? false, d.for_sale ?? true, u.userId, JSON.stringify({ details: { subtype: d.subtype ?? null } })])).rows[0];
      if (!d.code) await c.query(`UPDATE projects SET code='PRJ-' || lpad(id::text, 5, '0') WHERE id=$1 AND code IS NULL`, [p.id]);
      if (tpl) { await applyTemplate(c, p.id, tpl.data); await c.query('UPDATE projects SET template_id=$2 WHERE id=$1', [p.id, tpl.id]); }
      return p;
    });
    await this.audit.log(u, 'project.create', 'project', r.id, null, { name: d.name }); return this.one(String(r.id), u);
  }

  /** Everything about one project for the Command Center. */
  @Perm(...VIEW) @Get('projects-hub/:id') async one(@Param('id') id: string, @User() u: AuthUser) {
    const p = await this.project(id);
    const units = await this.db.q(`SELECT x.id, x.status, x.area_sqft::float, x.carpet_sqft::float, x.saleable_sqft::float, x.construction_sqft::float, x.jantri_rate::float, x.category, x.config, x.owner_kind, x.owner_partner_id FROM crm_units x WHERE x.project_id=$1`, [p.id]);
    const by = (s: string) => units.filter((x: any) => x.status === s).length;
    let agreement = 0, priced = 0; for (const x of units) { const a = agreementValue(x, p); if (a.value) { agreement += a.value; priced++; } }
    const money = await this.db.one(`SELECT count(*)::int bookings, COALESCE(sum(b.price-b.discount),0)::float booking_value, COALESCE(sum((SELECT sum(r.amount) FROM crm_receipts r WHERE r.booking_id=b.id AND r.verified_at IS NOT NULL)),0)::float received
      FROM crm_bookings b JOIN crm_units x ON x.id=b.unit_id WHERE x.project_id=$1 AND b.status='active'`, [p.id]);
    const sales = await this.db.one(`SELECT (SELECT count(*)::int FROM crm_leads WHERE project_id=$1) leads, (SELECT count(*)::int FROM crm_leads WHERE project_id=$1 AND status NOT IN ('booked','lost')) open_leads,
      (SELECT count(*)::int FROM crm_visits WHERE project_id=$1) visits`, [p.id]).catch(() => ({ leads: 0, open_leads: 0, visits: 0 }));
    const cats = [...new Set(units.map((x: any) => x.category ?? x.config).filter(Boolean))];
    const creator = p.created_by ? await this.db.one(`SELECT COALESCE(NULLIF(trim(e.first_name || ' ' || COALESCE(e.last_name,'')),''), u.email) n FROM users u LEFT JOIN employees e ON e.id=u.employee_id WHERE u.id=$1`, [p.created_by]) : null;
    return {
      project: { ...p, created_by_name: creator?.n ?? null }, jv_allowed: canJv(u), edit_allowed: EDIT.some(x => can(u, x)), doc_categories: [...new Set([...DOC_CATEGORIES, ...(p.profile?.doc_categories ?? [])])],
      kpis: { total: units.length, available: by('available'), hold: by('hold'), booked: by('booked'), sold: by('sold'), blocked: by('blocked'), agreement_value: agreement, priced_units: priced,
        booking_value: money.booking_value, received: money.received, outstanding: Math.max(0, money.booking_value - money.received), bookings: money.bookings, progress: p.progress_pct ?? 0, ...sales },
      jantri: { basis: jantriBasis(p), rate: p.profile?.jantri?.rate ?? null }, categories: cats,
      docs: await this.db.q(`SELECT d.*, f.mime_type, f.size_bytes, f.original_name FROM project_docs d LEFT JOIN files f ON f.id=d.file_id WHERE d.project_id=$1 ORDER BY d.category, d.created_at DESC`, [p.id]),
      charges: await this.db.q('SELECT *, value::float FROM crm_project_charges WHERE project_id=$1 ORDER BY sort, id', [p.id]),
      plans: await this.db.q('SELECT * FROM crm_payment_plans WHERE is_active AND (project_id IS NULL OR project_id=$1) ORDER BY project_id NULLS LAST, id', [p.id]),
      stages_done: (await this.db.q('SELECT stage FROM crm_stage_done WHERE project_id=$1', [p.id])).map((r: any) => r.stage),
      partners: canJv(u) ? await this.db.q('SELECT * FROM project_partners WHERE project_id=$1 ORDER BY is_active DESC, kind, name', [p.id]) : [],
    };
  }

  /** Save any part of the project: main columns and profile sections (details, about, developer, jantri, custom sections …). */
  @Perm(...EDIT) @Patch('projects-hub/:id') async update(@Param('id') id: string, @Body() b: any, @User() u: AuthUser) {
    const p = await this.project(id);
    const d = pick(b, { name: { type: 'string', maxLen: 120 }, code: { type: 'string', maxLen: 30 }, crm_type: { type: 'string', enum: PTYPES as any }, status: { type: 'string', enum: STATUS as any }, location: 'string', rera_no: { type: 'string', maxLen: 80 },
      land_details: 'text', progress_pct: { type: 'int', min: 0, max: 100 }, for_sale: 'bool', is_jv: 'bool', total_units_planned: { type: 'int', min: 0, max: 100000 } }, true);
    if (d.is_jv !== undefined && !canJv(u)) throw new ForbiddenException('Only Admin / inventory managers can switch JV on or off');
    if (d.name && await this.db.one('SELECT 1 FROM projects WHERE lower(name)=lower($1) AND id<>$2', [d.name, p.id])) throw new BadRequestException(`A project named "${d.name}" already exists`);
    if (d.code && await this.db.one('SELECT 1 FROM projects WHERE lower(code)=lower($1) AND id<>$2', [d.code, p.id])) throw new BadRequestException(`Code ${d.code} is already used`);
    const prof: Record<string, any> = {};
    if (b?.profile !== undefined) { if (typeof b.profile !== 'object' || Array.isArray(b.profile)) throw new BadRequestException('profile must be an object');
      for (const [k, v] of Object.entries(b.profile)) { if (!SECTIONS.includes(k)) throw new BadRequestException(`Unknown section ${k}`); prof[k] = v; }
      if (JSON.stringify(prof).length > 200_000) throw new BadRequestException('Too much text in one save');
      const j = prof.jantri; if (j) { if (j.rate != null && !(Number(j.rate) >= 0)) throw new BadRequestException('Jantri rate must be a number'); if (j.basis && !['construction', 'saleable', 'carpet', 'plot', 'built_up'].includes(j.basis)) throw new BadRequestException('Unknown area basis'); }
    }
    const amen = b?.amenities; if (amen !== undefined && (!Array.isArray(amen) || amen.length > 80)) throw new BadRequestException('amenities must be a list');
    const r = await this.db.tx(async c => {
      const k = Object.keys(d); if (k.length) await c.query(`UPDATE projects SET ${k.map((x, i) => `"${x}"=$${i + 2}`).join(',')} WHERE id=$1`, [p.id, ...k.map(x => d[x])]);
      if (Object.keys(prof).length) await c.query(`UPDATE projects SET profile = profile || $2::jsonb WHERE id=$1`, [p.id, JSON.stringify(prof)]);
      // keep what WhatsApp shares, brochures and the website read in step (sale_info)
      const si: any = {};
      if (prof.location?.address) si.address = prof.location.address;
      if (d.rera_no !== undefined) si.rera = d.rera_no;
      if (prof.developer?.name) si.developer = prof.developer.name;
      if (prof.details?.subtype) si.type = prof.details.subtype;
      if (amen !== undefined) si.amenities = amen.map((a: any) => typeof a === 'string' ? { name: a } : { name: String(a?.name ?? '').slice(0, 60), status: a?.status ?? null, note: a?.note ?? null, published: a?.published !== false }).filter((a: any) => a.name);
      if (Object.keys(si).length) await c.query(`UPDATE projects SET sale_info = sale_info || $2::jsonb WHERE id=$1`, [p.id, JSON.stringify(si)]);
      return (await c.query('SELECT * FROM projects WHERE id=$1', [p.id])).rows[0];
    });
    await this.audit.log(u, 'project.update', 'project', p.id, null, { fields: Object.keys(d), sections: Object.keys(prof), amenities: amen?.length });
    return r;
  }

  // ------------------------------------------------------------------ documents & media
  @Perm(...EDIT) @Post('projects-hub/:id/docs') @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 40 << 20 } }))
  async addDoc(@Param('id') id: string, @UploadedFile() file: any, @Body() b: any, @User() u: AuthUser) {
    const p = await this.project(id);
    const category = String(b?.category ?? '').trim().slice(0, 60); if (!category) throw new BadRequestException('Choose or create a category');
    const url = String(b?.url ?? '').trim(); if (!file && !/^https?:\/\/\S+$/i.test(url)) throw new BadRequestException('Choose a file or paste a link (https://…)');
    const f = file ? await this.files.save(file, 'project', null, u) : null;
    const title = String(b?.title ?? '').trim().slice(0, 120) || f?.original_name || url.slice(0, 120);
    const tags = String(b?.tags ?? '').split(',').map(s => s.trim()).filter(Boolean).slice(0, 12);
    const r = (await this.db.q(`INSERT INTO project_docs(project_id, category, title, file_id, url, tags, published, uploaded_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
      [p.id, category, title, f?.id ?? null, file ? null : url, tags, String(b?.published ?? 'true') !== 'false', u.userId]))[0];
    // a brochure / layout / cover uploaded here also becomes the project's brochure / plan / photo when that slot is still empty
    const slot = b?.use_as && SLOTS[b.use_as] ? b.use_as : null;
    if (f && slot) await this.db.q(`UPDATE projects SET ${SLOTS[slot]}=$2 WHERE id=$1`, [p.id, f.id]);
    await this.audit.log(u, 'project.doc.add', 'project', p.id, null, { category, title, slot }); return r;
  }
  @Perm(...EDIT) @Patch('projects-hub/docs/:docId') async updDoc(@Param('docId') docId: string, @Body() b: any, @User() u: AuthUser) {
    const d = pick(b, { title: { type: 'string', maxLen: 120 }, category: { type: 'string', maxLen: 60 }, published: 'bool', tags: 'string[]' }, true); const k = Object.keys(d); if (!k.length) throw new BadRequestException('Nothing to update');
    const r = (await this.db.q(`UPDATE project_docs SET ${k.map((x, i) => `"${x}"=$${i + 2}`).join(',')} WHERE id=$1 RETURNING *`, [idParam(docId), ...k.map(x => d[x])]))[0]; if (!r) throw new NotFoundException('Document not found');
    await this.audit.log(u, 'project.doc.update', 'project', r.project_id, null, d); return r;
  }
  @Perm(...EDIT) @Post('projects-hub/docs/:docId/remove') async delDoc(@Param('docId') docId: string, @User() u: AuthUser) {
    const r = (await this.db.q('DELETE FROM project_docs WHERE id=$1 RETURNING *', [idParam(docId)]))[0]; if (!r) throw new NotFoundException('Document not found');
    await this.audit.log(u, 'project.doc.remove', 'project', r.project_id, null, { title: r.title }); return { ok: true };
  }
  /** Use a library file as the project's logo / cover / layout plan / brochure (these feed WhatsApp, letters and the website). */
  @Perm(...EDIT) @Post('projects-hub/docs/:docId/use') async useDoc(@Param('docId') docId: string, @Body() b: any, @User() u: AuthUser) {
    const r = await this.db.one('SELECT d.*, f.mime_type FROM project_docs d LEFT JOIN files f ON f.id=d.file_id WHERE d.id=$1', [idParam(docId)]); if (!r?.file_id) throw new BadRequestException('Only an uploaded file can be used');
    const slot = String(b?.slot ?? ''); if (!SLOTS[slot]) throw new BadRequestException('slot must be logo, cover, plan or brochure');
    if (slot !== 'brochure' && r.mime_type === 'application/pdf') throw new BadRequestException('Logo, cover and plan must be an image (JPG / PNG)');
    if (slot === 'brochure' && r.mime_type !== 'application/pdf') throw new BadRequestException('The brochure must be a PDF');
    await this.db.q(`UPDATE projects SET ${SLOTS[slot]}=$2 WHERE id=$1`, [r.project_id, r.file_id]); await this.audit.log(u, 'project.doc.use', 'project', r.project_id, null, { slot }); return { ok: true };
  }

  // ------------------------------------------------------------------ units (inventory with ownership & agreement value), single and bulk update
  @Perm(...VIEW) @Get('projects-hub/:id/units') async units(@Param('id') id: string, @User() u: AuthUser) {
    const p = await this.project(id);
    const rows = await this.db.q(`SELECT x.id, x.label, x.block, x.floor, x.category, x.config, x.facing, x.status, x.area_sqft::float, x.carpet_sqft::float, x.saleable_sqft::float, x.construction_sqft::float,
        x.rate::float, x.jantri_rate::float, x.owner_kind, x.owner_partner_id, x.owner_deal_id, x.owner_note, x.owner_at, pp.name owner_name, pp.kind owner_partner_kind, b.buyer_name, b.owner_user_id booked_by
      FROM crm_units x LEFT JOIN project_partners pp ON pp.id=x.owner_partner_id LEFT JOIN crm_bookings b ON b.unit_id=x.id AND b.status='active'
      WHERE x.project_id=$1 ORDER BY x.block NULLS FIRST, x.floor NULLS FIRST, length(x.label), x.label`, [p.id]);
    const jv = canJv(u); const names = can(u, 'crm.bookings') || can(u, 'crm.leads.all');   // buyer names only for booking staff / managers, or the salesperson who booked it
    return rows.map(({ booked_by, ...x }: any) => ({ ...x, buyer_name: names || booked_by === u.userId ? x.buyer_name : (x.buyer_name ? 'Booked' : null), ...(jv ? {} : { owner_kind: null, owner_partner_id: null, owner_name: null, owner_deal_id: null, owner_note: null }), agreement: agreementValue(x, p) }));
  }
  @Perm(...EDIT) @Post('projects-hub/:id/units/update') async updUnits(@Param('id') id: string, @Body() b: any, @User() u: AuthUser) {
    const p = await this.project(id); const ids: number[] = Array.isArray(b?.unit_ids) ? b.unit_ids.map(Number).filter(Number.isInteger) : []; if (!ids.length) throw new BadRequestException('Choose units');
    const d = pick(b?.set ?? {}, { construction_sqft: { type: 'number', min: 0 }, saleable_sqft: { type: 'number', min: 0 }, carpet_sqft: { type: 'number', min: 0 }, area_sqft: { type: 'number', min: 0 }, jantri_rate: { type: 'number', min: 0 },
      category: { type: 'string', maxLen: 40 }, config: { type: 'string', maxLen: 60 }, block: { type: 'string', maxLen: 40 }, floor: { type: 'int', min: -5, max: 200 } }, true);
    const clear = (Array.isArray(b?.clear) ? b.clear : []).filter((k: string) => ['jantri_rate', 'construction_sqft'].includes(k));
    const k = Object.keys(d); if (!k.length && !clear.length) throw new BadRequestException('Nothing to change');
    const sets = [...k.map((x, i) => `"${x}"=$${i + 3}`), ...clear.map((x: string) => `"${x}"=NULL`)];
    const r = await this.db.q(`UPDATE crm_units SET ${sets.join(',')}, updated_at=now() WHERE project_id=$1 AND id = ANY($2::int[]) RETURNING id`, [p.id, ids, ...k.map(x => d[x])]);
    await this.audit.log(u, 'project.units.update', 'project', p.id, null, { units: r.length, fields: [...k, ...clear] }); return { updated: r.length };
  }

  // ------------------------------------------------------------------ JV: partners, deals, ownership
  @Perm(...EDIT) @Post('projects-hub/:id/partners') async addPartner(@Param('id') id: string, @Body() b: any, @User() u: AuthUser) {
    this.jv(u); const p = await this.project(id); const d = this.partnerFields(b, true);
    const r = (await this.db.q(`INSERT INTO project_partners(project_id, name, company, kind, phone, email, address, pan, gst, note, color, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING *`,
      [p.id, d.name, d.company ?? null, d.kind ?? 'land_owner', d.phone ?? null, d.email ?? null, d.address ?? null, d.pan ?? null, d.gst ?? null, d.note ?? null, d.color ?? null, u.userId]))[0];
    await this.audit.log(u, 'project.partner.add', 'project', p.id, null, { name: d.name, kind: r.kind }); return r;
  }
  private partnerFields(b: any, req = false) { return pick(b, { name: { type: 'string', required: req, maxLen: 120 }, company: { type: 'string', maxLen: 120 }, kind: { type: 'string', enum: KINDS as any }, phone: { type: 'string', maxLen: 20 }, email: 'email',
    address: 'text', pan: { type: 'string', maxLen: 20 }, gst: { type: 'string', maxLen: 20 }, note: 'text', color: { type: 'string', maxLen: 9 }, is_active: 'bool' }, !req); }
  @Perm(...EDIT) @Patch('projects-hub/partners/:pid') async updPartner(@Param('pid') pid: string, @Body() b: any, @User() u: AuthUser) {
    this.jv(u); const d = this.partnerFields(b); const k = Object.keys(d); if (!k.length) throw new BadRequestException('Nothing to update');
    const r = (await this.db.q(`UPDATE project_partners SET ${k.map((x, i) => `"${x}"=$${i + 2}`).join(',')} WHERE id=$1 RETURNING *`, [idParam(pid), ...k.map(x => d[x])]))[0]; if (!r) throw new NotFoundException('Partner not found');
    await this.audit.log(u, 'project.partner.update', 'project', r.project_id, null, d); return r;
  }
  @Perm(...EDIT) @Post('projects-hub/partners/:pid/remove') async delPartner(@Param('pid') pid: string, @User() u: AuthUser) {
    this.jv(u); const r = await this.db.one('SELECT * FROM project_partners WHERE id=$1', [idParam(pid)]); if (!r) throw new NotFoundException('Partner not found');
    const used = await this.db.one('SELECT count(*)::int n FROM crm_units WHERE owner_partner_id=$1', [r.id]);
    if (used.n) { await this.db.q('UPDATE project_partners SET is_active=false WHERE id=$1', [r.id]); await this.audit.log(u, 'project.partner.deactivate', 'project', r.project_id, null, { name: r.name }); return { deactivated: true, units: used.n }; }
    await this.db.q('DELETE FROM project_partners WHERE id=$1', [r.id]); await this.audit.log(u, 'project.partner.remove', 'project', r.project_id, null, { name: r.name }); return { removed: true };
  }
  private async dealFields(projectId: number, b: any, req = false) {
    const d = pick(b, { name: { type: 'string', required: req, maxLen: 120 }, ref_no: { type: 'string', maxLen: 60 }, basis: { type: 'string', enum: BASES as any }, agreement_date: 'date', effective_date: 'date', applies: 'text', terms: 'text', status: { type: 'string', enum: ['draft', 'active', 'archived'] as any } }, !req);
    if (b?.shares !== undefined) {
      if (!Array.isArray(b.shares) || b.shares.length > 20) throw new BadRequestException('shares must be a list');
      const ps = new Set((await this.db.q('SELECT id FROM project_partners WHERE project_id=$1', [projectId])).map((r: any) => r.id)); const seen = new Set<number>();
      const sh = b.shares.map((s: any) => { const pid = Number(s?.partner_id), pct = Number(s?.pct); if (!ps.has(pid)) throw new BadRequestException('Every share needs a partner of this project'); if (seen.has(pid)) throw new BadRequestException('A partner is twice in the shares'); seen.add(pid);
        if (!(pct >= 0 && pct <= 100)) throw new BadRequestException('Share % must be 0–100'); return { partner_id: pid, pct: Math.round(pct * 1000) / 1000, note: s?.note ? String(s.note).slice(0, 200) : undefined }; });
      const tot = sh.reduce((a: number, s: any) => a + s.pct, 0); if (tot > 100.001) throw new BadRequestException(`Shares add up to ${tot}% – more than 100%`);
      if ((d.status ?? b?._status) === 'active' && sh.length && Math.abs(tot - 100) > 0.001) throw new BadRequestException(`An active deal's shares must add up to 100% (now ${tot}%) – save as draft until then`);
      (d as any).shares = JSON.stringify(sh);
    }
    return d;
  }
  @Perm(...EDIT) @Post('projects-hub/:id/deals') async addDeal(@Param('id') id: string, @Body() b: any, @User() u: AuthUser) {
    this.jv(u); const p = await this.project(id); const d: any = await this.dealFields(p.id, b, true);
    const r = (await this.db.q(`INSERT INTO jv_deals(project_id, name, ref_no, basis, agreement_date, effective_date, shares, applies, terms, status, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING *`,
      [p.id, d.name, d.ref_no ?? null, d.basis ?? 'units', d.agreement_date ?? null, d.effective_date ?? null, d.shares ?? '[]', d.applies ?? null, d.terms ?? null, d.status ?? 'draft', u.userId]))[0];
    await this.audit.log(u, 'project.deal.add', 'project', p.id, null, { name: d.name }); return r;
  }
  @Perm(...EDIT) @Patch('projects-hub/deals/:did') async updDeal(@Param('did') did: string, @Body() b: any, @User() u: AuthUser) {
    this.jv(u); const old = await this.db.one('SELECT * FROM jv_deals WHERE id=$1', [idParam(did)]); if (!old) throw new NotFoundException('Deal not found');
    const d: any = await this.dealFields(old.project_id, { ...b, _status: b?.status ?? old.status, shares: b?.shares ?? (b?.status === 'active' ? old.shares : undefined) }); const k = Object.keys(d); if (!k.length) throw new BadRequestException('Nothing to update');
    const r = (await this.db.q(`UPDATE jv_deals SET ${k.map((x, i) => `"${x}"=$${i + 2}`).join(',')}, updated_at=now() WHERE id=$1 RETURNING *`, [old.id, ...k.map(x => d[x])]))[0];
    await this.audit.log(u, 'project.deal.update', 'project', old.project_id, { shares: old.shares, status: old.status }, { fields: k }); return r;
  }
  @Perm(...EDIT) @Post('projects-hub/deals/:did/duplicate') async dupDeal(@Param('did') did: string, @User() u: AuthUser) {
    this.jv(u); const o = await this.db.one('SELECT * FROM jv_deals WHERE id=$1', [idParam(did)]); if (!o) throw new NotFoundException('Deal not found');
    const r = (await this.db.q(`INSERT INTO jv_deals(project_id, name, ref_no, basis, agreement_date, effective_date, shares, applies, terms, status, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'draft',$10) RETURNING *`,
      [o.project_id, o.name + ' (copy)', o.ref_no, o.basis, o.agreement_date, o.effective_date, JSON.stringify(o.shares), o.applies, o.terms, u.userId]))[0];
    await this.audit.log(u, 'project.deal.duplicate', 'project', o.project_id, null, { from: o.id }); return r;
  }
  /** Assign units (one or many) to Builder / Land Owner / a partner / Joint / Unallocated. Sales status is not touched. */
  @Perm(...EDIT) @Post('projects-hub/:id/ownership') async own(@Param('id') id: string, @Body() b: any, @User() u: AuthUser) {
    this.jv(u); const p = await this.project(id);
    const ids: number[] = Array.isArray(b?.unit_ids) ? b.unit_ids.map(Number).filter(Number.isInteger) : []; if (!ids.length) throw new BadRequestException('Choose units');
    const kind = String(b?.kind ?? ''); if (!OWN.includes(kind)) throw new BadRequestException('kind must be builder, land_owner, partner, joint or unallocated');
    const partner = b?.partner_id ? await this.db.one('SELECT * FROM project_partners WHERE id=$1 AND project_id=$2 AND is_active', [idParam(b.partner_id), p.id]) : null;
    if (b?.partner_id && !partner) throw new BadRequestException('Partner is not part of this project');
    if (kind === 'partner' && !partner) throw new BadRequestException('Choose the partner');
    const deal = b?.deal_id ? await this.db.one('SELECT id FROM jv_deals WHERE id=$1 AND project_id=$2', [idParam(b.deal_id), p.id]) : null; if (b?.deal_id && !deal) throw new BadRequestException('Deal is not part of this project');
    const reason = b?.reason ? String(b.reason).slice(0, 300) : null;
    const n = await this.db.tx(async c => {
      const cur = (await c.query('SELECT id, owner_kind, owner_partner_id FROM crm_units WHERE project_id=$1 AND id = ANY($2::int[]) FOR UPDATE', [p.id, ids])).rows;
      if (cur.length !== new Set(ids).size) throw new BadRequestException('Some units are not in this project');
      const newKind = kind === 'unallocated' ? null : kind; const newPartner = kind === 'unallocated' ? null : partner?.id ?? null;
      for (const x of cur) {
        if ((x.owner_kind ?? null) === newKind && (x.owner_partner_id ?? null) === newPartner) continue;
        await c.query('UPDATE crm_units SET owner_kind=$2, owner_partner_id=$3, owner_deal_id=$4, owner_note=$5, owner_at=now() WHERE id=$1', [x.id, newKind, newPartner, deal?.id ?? null, reason]);
        await c.query('INSERT INTO unit_owner_history(unit_id, project_id, old_kind, old_partner_id, new_kind, new_partner_id, deal_id, reason, by_user) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)', [x.id, p.id, x.owner_kind, x.owner_partner_id, newKind, newPartner, deal?.id ?? null, reason, u.userId]);
      }
      return cur.length;
    });
    await this.audit.log(u, 'project.ownership', 'project', p.id, null, { units: n, kind, partner: partner?.name ?? null }); return { updated: n };
  }
  /** Add units from a list (plan OCR / manual) – existing unit numbers are skipped. */
  @Perm(...EDIT) @Post('projects-hub/:id/units/add') async addUnits(@Param('id') id: string, @Body() b: any, @User() u: AuthUser) {
    const p = await this.project(id); const rows = Array.isArray(b?.units) ? b.units.slice(0, 1000) : []; if (!rows.length) throw new BadRequestException('No units to add');
    const n = (v: any) => (v === '' || v === null || v === undefined ? null : Number(v));
    const clean = rows.map((x: any, i: number) => { const label = String(x?.label ?? '').trim().slice(0, 30); if (!label) throw new BadRequestException(`Row ${i + 1}: unit number is required`);
      const v = { label, category: x?.category ? String(x.category).slice(0, 40) : null, config: x?.config ? String(x.config).slice(0, 40) : null, block: x?.block ? String(x.block).slice(0, 40) : null, floor: n(x?.floor),
        carpet_sqft: n(x?.carpet_sqft), saleable_sqft: n(x?.saleable_sqft), construction_sqft: n(x?.construction_sqft), area_sqft: n(x?.area_sqft) };
      for (const k of ['floor', 'carpet_sqft', 'saleable_sqft', 'construction_sqft', 'area_sqft'] as const) { const z = (v as any)[k]; if (z !== null && (!Number.isFinite(z) || z < (k === 'floor' ? -5 : 0) || z > 1e7)) throw new BadRequestException(`${label}: ${k.replace('_sqft', '')} is wrong`); }
      return v; });
    const r = await this.db.tx(async c => { let added = 0; const skipped: string[] = [];
      for (const x of clean) { if ((await c.query('SELECT 1 FROM crm_units WHERE project_id=$1 AND lower(label)=lower($2)', [p.id, x.label])).rowCount) { skipped.push(x.label); continue; }
        await c.query(`INSERT INTO crm_units(project_id, label, category, config, block, floor, carpet_sqft, saleable_sqft, construction_sqft, area_sqft, status) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'available')`,
          [p.id, x.label, x.category, x.config, x.block, x.floor, x.carpet_sqft, x.saleable_sqft, x.construction_sqft, x.area_sqft]); added++; }
      return { added, skipped }; });
    await this.audit.log(u, 'project.units_add', 'project', p.id, null, { added: r.added, source: b?.source === 'ocr' ? 'plan photo' : 'list' }); return r;
  }
  /** JV summary: partners, deals, contractual share vs actual allocation on the deal's basis, unallocated units, recent changes. */
  @Perm(...VIEW) @Get('projects-hub/:id/jv') async jvSummary(@Param('id') id: string, @User() u: AuthUser) {
    this.jv(u); const p = await this.project(id);
    const partners = await this.db.q('SELECT * FROM project_partners WHERE project_id=$1 ORDER BY is_active DESC, kind, name', [p.id]);
    const deals = await this.db.q('SELECT * FROM jv_deals WHERE project_id=$1 ORDER BY status, id', [p.id]);
    const units = await this.db.q(`SELECT x.id, x.status, x.owner_kind, x.owner_partner_id, x.area_sqft::float, x.carpet_sqft::float, x.saleable_sqft::float, x.construction_sqft::float, x.jantri_rate::float, x.rate::float,
      COALESCE((SELECT sum(b.price-b.discount) FROM crm_bookings b WHERE b.unit_id=x.id AND b.status='active'),0)::float revenue FROM crm_units x WHERE x.project_id=$1`, [p.id]);
    const measure = (x: any, basis: string) => basis === 'units' ? 1 : basis === 'value' ? (agreementValue(x, p).value ?? x.rate ?? 0) : basis === 'revenue' ? x.revenue : (unitArea(x, basis) ?? 0);
    const holder = (x: any) => x.owner_partner_id ? `p${x.owner_partner_id}` : x.owner_kind ? `k${x.owner_kind}` : 'none';
    const allocation = deals.map((dl: any) => {
      const basis = dl.basis === 'manual' ? 'units' : dl.basis; const tot = units.reduce((a: number, x: any) => a + measure(x, basis), 0) || 1;
      return { deal_id: dl.id, basis, shares: (dl.shares ?? []).map((s: any) => { const got = units.filter((x: any) => x.owner_partner_id === s.partner_id).reduce((a: number, x: any) => a + measure(x, basis), 0); const actual = Math.round(got / tot * 10000) / 100;
        return { partner_id: s.partner_id, contract_pct: s.pct, actual_pct: actual, actual_value: got, variance: Math.round((actual - s.pct) * 100) / 100 }; }) };
    });
    const groups = new Map<string, any>();
    for (const x of units) { const k = holder(x); const g = groups.get(k) ?? { key: k, partner_id: x.owner_partner_id ?? null, kind: x.owner_kind ?? null, units: 0, available: 0, booked: 0, sold: 0, area: 0, value: 0, revenue: 0 }; g.units++; if (x.status === 'available') g.available++; if (x.status === 'booked') g.booked++; if (x.status === 'sold') g.sold++;
      g.area += unitArea(x, jantriBasis(p)) ?? 0; g.value += agreementValue(x, p).value ?? 0; g.revenue += x.revenue; groups.set(k, g); }
    const history = await this.db.q(`SELECT h.*, x.label, op.name old_name, np.name new_name, COALESCE(NULLIF(trim(e.first_name || ' ' || COALESCE(e.last_name,'')),''), us.email) by_name
      FROM unit_owner_history h JOIN crm_units x ON x.id=h.unit_id LEFT JOIN project_partners op ON op.id=h.old_partner_id LEFT JOIN project_partners np ON np.id=h.new_partner_id LEFT JOIN users us ON us.id=h.by_user LEFT JOIN employees e ON e.id=us.employee_id
      WHERE h.project_id=$1 ORDER BY h.at DESC LIMIT 60`, [p.id]);
    return { is_jv: p.is_jv, partners, deals, allocation, by_holder: [...groups.values()], unallocated: units.filter((x: any) => !x.owner_kind && !x.owner_partner_id).length, total: units.length, history };
  }
  /** JV report: holder-wise units / area / value / sold / revenue / collected, deal shares (agreement vs actual), unit list. ?format=xlsx downloads Excel. */
  @Perm(...VIEW) @Get('projects-hub/:id/jv-report') async jvReport(@Param('id') id: string, @Query('format') fmt: string, @User() u: AuthUser, @Res({ passthrough: true }) res: any) {
    this.jv(u); const p = await this.project(id); const s = await this.jvSummary(id, u);
    const units = await this.db.q(`SELECT x.id, x.label, x.block, x.floor, x.config, x.category, x.status, x.owner_kind, x.owner_partner_id, x.owner_note, x.area_sqft::float, x.carpet_sqft::float, x.saleable_sqft::float, x.construction_sqft::float, x.jantri_rate::float, x.rate::float,
        pp.name owner_name, b.buyer_name, (b.price-b.discount)::float booking_value, COALESCE((SELECT sum(r.amount) FROM crm_receipts r WHERE r.booking_id=b.id AND r.verified_at IS NOT NULL),0)::float received
      FROM crm_units x LEFT JOIN project_partners pp ON pp.id=x.owner_partner_id
      LEFT JOIN LATERAL (SELECT bb.* FROM crm_bookings bb WHERE bb.unit_id=x.id AND bb.status='active' ORDER BY bb.id DESC LIMIT 1) b ON true
      WHERE x.project_id=$1 ORDER BY x.block NULLS FIRST, x.floor NULLS FIRST, x.label`, [p.id]);
    const KIND: Record<string, string> = { builder: 'Builder', land_owner: 'Land owner', partner: 'JV partner', joint: 'Joint' };
    const holderName = (x: any) => x.owner_name ?? (x.owner_kind ? KIND[x.owner_kind] ?? x.owner_kind : 'Unallocated');
    const rows = units.map((x: any) => ({ ...x, holder: holderName(x), agreement_value: agreementValue(x, p).value ?? null, area: unitArea(x, jantriBasis(p)) }));
    const hold = new Map<string, any>();
    for (const x of rows) { const g = hold.get(x.holder) ?? { holder: x.holder, units: 0, available: 0, hold: 0, booked: 0, sold: 0, area: 0, agreement_value: 0, booking_value: 0, received: 0 };
      g.units++; if (g[x.status] !== undefined) g[x.status]++; g.area += x.area ?? 0; g.agreement_value += x.agreement_value ?? 0; g.booking_value += x.booking_value ?? 0; g.received += x.received ?? 0; hold.set(x.holder, g); }
    const pn = (pid: number) => s.partners.find((x: any) => x.id === pid)?.name ?? '—';
    const deals = s.deals.map((d: any) => ({ id: d.id, name: d.name, basis: d.basis, status: d.status, ref_no: d.ref_no, agreement_date: d.agreement_date, applies: d.applies, terms: d.terms,
      shares: (s.allocation.find((a: any) => a.deal_id === d.id)?.shares ?? []).map((x: any) => ({ ...x, partner: pn(x.partner_id) })) }));
    const out = { project: { id: p.id, name: p.name, code: p.code, location: p.location, rera_no: p.rera_no, crm_type: p.crm_type }, generated_at: new Date().toISOString(), jantri_basis: jantriBasis(p),
      holders: [...hold.values()], deals, partners: s.partners, units: rows, unallocated: s.unallocated, total: s.total, history: s.history };
    await this.audit.log(u, 'project.jv_report', 'project', p.id, null, { format: fmt === 'xlsx' ? 'xlsx' : 'json' });
    if (fmt !== 'xlsx') return out;
    const wb = new ExcelJS.Workbook(); wb.creator = 'SDIHRMS';
    const sheet = (name: string, head: string[], data: any[][], money: number[] = []) => { const ws = wb.addWorksheet(name); const h = ws.addRow(head); h.font = { bold: true, color: { argb: 'FFFFFFFF' } }; h.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F1B2D' } };
      for (const r of data) ws.addRow(r); ws.columns.forEach((c, i) => { c.width = Math.max(12, Math.min(40, head[i].length + 4)); if (money.includes(i)) c.numFmt = '#,##,##0'; }); ws.views = [{ state: 'frozen', ySplit: 1 }]; return ws; };
    const t = wb.addWorksheet('Summary'); t.addRow([`JV report – ${p.name} (${p.code ?? ''})`]).font = { bold: true, size: 14 }; t.addRow([`Generated ${new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })} · ${s.total} units · ${s.unallocated} unallocated · Jantri on ${jantriBasis(p)} area`]); t.addRow([]);
    const hh = t.addRow(['Holder', 'Units', 'Available', 'Hold', 'Booked', 'Sold', 'Area (sq ft)', 'Agreement value', 'Booking value', 'Collected']); hh.font = { bold: true };
    for (const g of hold.values()) t.addRow([g.holder, g.units, g.available, g.hold, g.booked, g.sold, Math.round(g.area), Math.round(g.agreement_value), Math.round(g.booking_value), Math.round(g.received)]);
    t.columns.forEach((c, i) => { c.width = i === 0 ? 28 : 15; if (i >= 6) c.numFmt = '#,##,##0'; });
    sheet('Deals', ['Deal', 'Status', 'Basis', 'Partner', 'Agreement %', 'Allocated %', 'Difference %', 'Allocated measure'], deals.flatMap((d: any) => d.shares.length ? d.shares.map((x: any) => [d.name, d.status, d.basis, x.partner, x.contract_pct, x.actual_pct, x.variance, Math.round(x.actual_value)]) : [[d.name, d.status, d.basis, '', '', '', '', '']]));
    sheet('Units', ['Unit', 'Block', 'Floor', 'Type', 'Category', 'Status', 'Owner', 'Area (sq ft)', 'Jantri rate', 'Agreement value', 'Buyer', 'Booking value', 'Collected', 'Note'],
      rows.map((x: any) => [x.label, x.block, x.floor, x.config, x.category, x.status, x.holder, x.area, x.jantri_rate, x.agreement_value, x.buyer_name, x.booking_value, x.received || null, x.owner_note]), [9, 11, 12]);
    sheet('Partners', ['Name', 'Type', 'Company', 'Phone', 'Email', 'PAN', 'GST', 'Active'], s.partners.map((x: any) => [x.name, x.kind, x.company, x.phone, x.email, x.pan, x.gst, x.is_active ? 'Yes' : 'No']));
    sheet('Ownership changes', ['When', 'Unit', 'From', 'To', 'Reason', 'By'], s.history.map((h: any) => [new Date(h.at).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' }), h.label, h.old_name ?? h.old_kind ?? 'Unallocated', h.new_name ?? h.new_kind ?? 'Unallocated', h.reason, h.by_name]));
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'); res.setHeader('Content-Disposition', `attachment; filename="JV-report-${String(p.code ?? p.id)}.xlsx"`);
    return new StreamableFile(Buffer.from(await wb.xlsx.writeBuffer()));
  }
}
