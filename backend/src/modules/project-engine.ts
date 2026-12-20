import { BadRequestException, Body, Controller, ForbiddenException, Get, NotFoundException, Param, Patch, Post, Put, Query, Res, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import ExcelJS from 'exceljs';
import { Files } from '../core/files';
import { cleanXlsx } from './crm-import';
import { Db, Q } from '../core/db';
import { Audit } from '../core/audit';
import { AuthUser, Perm, User, can } from '../core/auth';
import { idParam } from '../core/validate';
import { FieldDef, checkValues, cleanFields, visible } from '../core/field-engine';
import { AREA_COLUMNS, PriceSetup, Uoms, cleanSetup, computePrice, r2, reverseRates, setupOf } from '../core/price-engine';
import { priceChange } from './crm-lib';
import { unitHist } from './inventory';

/**
 * Project engine (Batch 1): categories & subcategories, field builder with project-wise changes and saved versions,
 * unit pricing (fixed / rate / hybrid / formula) with reverse rates and history, area units, inventory codes and the stacking plan.
 * Every change is checked on the server, written in one transaction and logged.
 */
const VIEW = ['crm.inventory', 'crm.inventory.manage', 'crm.leads.own', 'crm.leads.all', 'crm.bookings', 'org.manage'];
const CAT = ['project.categories'];
const UNIT_EDIT = ['crm.inventory.manage'];
/** Field keys stored in the unit's own columns rather than attrs. */
const COLUMN_KEYS: Record<string, string> = { ...AREA_COLUMNS, config: 'config' };
const STATUS_ORDER = ['available', 'hold', 'booked', 'sold', 'blocked'];

const catOut = (r: any) => ({ ...r, field_count: Number(r.field_count ?? 0), project_count: Number(r.project_count ?? 0), unit_count: Number(r.unit_count ?? 0) });

@Controller('project-engine')
export class ProjectEngineController {
  constructor(private db: Db, private audit: Audit, private files: Files) {}

  // ================================================================= area units
  async uoms(c: Q = this.db.pool): Promise<Uoms> {
    const rows = (await c.query(`SELECT code, name, to_sqft::float FROM measurement_units WHERE is_active ORDER BY sort, code`)).rows;
    return Object.fromEntries(rows.map((r: any) => [r.code, { name: r.name, to_sqft: Number(r.to_sqft) }]));
  }
  @Perm(...VIEW) @Get('uoms') listUoms() { return this.db.q(`SELECT code, name, to_sqft::float, note, sort, is_active FROM measurement_units ORDER BY sort, code`); }
  @Perm(...CAT) @Put('uoms/:code') async saveUom(@Param('code') code: string, @Body() b: any, @User() u: AuthUser) {
    const k = String(code).toLowerCase(); if (!/^[a-z][a-z0-9_]{0,19}$/.test(k)) throw new BadRequestException('Unit code: a-z, 0-9, _');
    const to = Number(b?.to_sqft); if (!(to > 0)) throw new BadRequestException('Enter how many sq ft one unit is');
    if (k === 'sqft' && to !== 1) throw new BadRequestException('Sq ft is the base unit and stays 1');
    const name = String(b?.name ?? '').trim().slice(0, 40); if (!name) throw new BadRequestException('Enter the unit name');
    const before = await this.db.one('SELECT * FROM measurement_units WHERE code=$1', [k]);
    await this.db.q(`INSERT INTO measurement_units(code, name, to_sqft, note, sort, is_active) VALUES ($1,$2,$3,$4,COALESCE($5,99),COALESCE($6,true))
      ON CONFLICT (code) DO UPDATE SET name=EXCLUDED.name, to_sqft=EXCLUDED.to_sqft, note=EXCLUDED.note, is_active=EXCLUDED.is_active`, [k, name, to, b?.note ? String(b.note).slice(0, 200) : null, b?.sort ?? null, k === 'sqft' ? true : b?.is_active ?? true]);
    await this.audit.log(u, 'project.uom.save', 'measurement_unit', k, before, { name, to_sqft: to });
    return { ok: true };
  }

  // ================================================================= categories
  @Perm(...VIEW) @Get('categories') async categories(@Query('project_id') pid?: string, @Query('all') all?: string) {
    const p = pid ? idParam(pid) : null;
    const rows = await this.db.q(`SELECT c.*, (SELECT count(*) FROM category_fields f WHERE f.category_id=c.id AND f.project_id IS NULL AND f.is_active) field_count,
        (SELECT count(*) FROM projects pr WHERE pr.category_id=c.id OR pr.subcategory_id=c.id) project_count, (SELECT count(*) FROM crm_units x WHERE x.category_id=c.id) unit_count,
        pr.name project_name
      FROM project_categories c LEFT JOIN projects pr ON pr.id=c.project_id
      WHERE (c.project_id IS NULL OR c.project_id=$1 OR $2::boolean) AND (c.is_active OR $2::boolean) ORDER BY c.parent_id NULLS FIRST, c.sort, c.name`, [p, all === '1']);
    const list = rows.map(catOut);
    return list.filter(c => !c.parent_id).map(c => ({ ...c, children: list.filter(x => x.parent_id === c.id) }))
      .concat(list.filter(c => c.parent_id && !list.some(x => x.id === c.parent_id))); // children whose parent is inactive / hidden
  }
  private catBody(b: any, partial = false) {
    const out: any = {};
    if (!partial || b.name !== undefined) { out.name = String(b?.name ?? '').trim().slice(0, 80); if (!out.name) throw new BadRequestException('Enter the category name'); }
    if (!partial || b.code !== undefined) { out.code = String(b?.code ?? '').trim().toUpperCase().slice(0, 12); if (!/^[A-Z][A-Z0-9]{0,11}$/.test(out.code)) throw new BadRequestException('Code: 1–12 capital letters / digits, starting with a letter (e.g. PRV)'); }
    for (const k of ['description', 'icon', 'color', 'unit_word', 'default_area_basis']) if (b?.[k] !== undefined) out[k] = b[k] == null || b[k] === '' ? null : String(b[k]).slice(0, k === 'description' ? 300 : 40);
    if (out.color && !/^#[0-9a-fA-F]{6}$/.test(out.color)) throw new BadRequestException('Colour must look like #E8611A');
    if (b?.default_price_mode !== undefined) { if (!['fixed', 'rate', 'hybrid', 'formula'].includes(b.default_price_mode)) throw new BadRequestException('Pricing mode not valid'); out.default_price_mode = b.default_price_mode; }
    if (b?.sort !== undefined) out.sort = Number(b.sort) || 0;
    if (b?.is_active !== undefined) out.is_active = !!b.is_active;
    if (b?.is_template !== undefined) out.is_template = !!b.is_template;
    return out;
  }
  private async snapshot(c: Q, catId: number, projectId: number | null, by: number | null, note: string) {
    const cat = (await c.query('SELECT * FROM project_categories WHERE id=$1', [catId])).rows[0];
    const fields = (await c.query('SELECT key, label, type, unit, options, placeholder, default_value, required, read_only, hidden, min_value, max_value, formula, show_if, grp, sort FROM category_fields WHERE category_id=$1 AND project_id IS NOT DISTINCT FROM $2 AND is_active ORDER BY sort', [catId, projectId])).rows;
    const ov = projectId ? (await c.query('SELECT f.key, o.label, o.hidden, o.required, o.sort FROM project_field_overrides o JOIN category_fields f ON f.id=o.field_id WHERE o.project_id=$1 AND f.category_id=$2', [projectId, catId])).rows : [];
    const v = projectId ? Number((await c.query('SELECT COALESCE(max(version),0)+1 v FROM category_config_versions WHERE category_id=$1 AND project_id=$2', [catId, projectId])).rows[0].v) : Number(cat.version);
    await c.query('INSERT INTO category_config_versions(category_id, project_id, version, snapshot, note, by_user) VALUES ($1,$2,$3,$4,$5,$6)', [catId, projectId, v, JSON.stringify({ category: cat, fields, overrides: ov }), note, by]);
  }
  @Perm(...CAT) @Post('categories') async createCat(@Body() b: any, @User() u: AuthUser) {
    const d = this.catBody(b); const parent = b?.parent_id ? idParam(b.parent_id) : null; const pid = b?.project_id ? idParam(b.project_id) : null;
    if (parent) { const p = await this.db.one('SELECT id, parent_id FROM project_categories WHERE id=$1', [parent]); if (!p) throw new BadRequestException('Parent category not found'); }
    if (pid && !(await this.db.one('SELECT 1 FROM projects WHERE id=$1', [pid]))) throw new BadRequestException('Project not found');
    if (await this.db.one('SELECT 1 FROM project_categories WHERE upper(code)=$1', [d.code])) throw new BadRequestException(`Code ${d.code} is already used – choose another`);
    let fields: FieldDef[] = []; try { fields = cleanFields(b?.fields ?? []); } catch (e: any) { throw new BadRequestException(e.message); }
    const id = await this.db.tx(async c => {
      const r = await c.query(`INSERT INTO project_categories(parent_id, code, name, description, icon, color, unit_word, default_price_mode, default_area_basis, project_id, is_template, sort, created_by)
        VALUES ($1,$2,$3,$4,$5,$6,$7,COALESCE($8,'fixed'),$9,$10,COALESCE($11,true),COALESCE($12,0),$13) RETURNING id`,
        [parent, d.code, d.name, d.description ?? null, d.icon ?? null, d.color ?? null, d.unit_word ?? null, d.default_price_mode ?? null, d.default_area_basis ?? null, pid, pid ? (d.is_template ?? false) : (d.is_template ?? true), d.sort ?? null, u.userId]);
      const cid = r.rows[0].id; await this.writeFields(c, cid, null, fields); await this.snapshot(c, cid, null, u.userId, 'Created'); return cid;
    });
    await this.audit.log(u, 'project.category.create', 'project_category', id, null, { ...d, parent_id: parent, project_id: pid, fields: fields.length });
    return { id };
  }
  @Perm(...CAT) @Patch('categories/:id') async updateCat(@Param('id') id: string, @Body() b: any, @User() u: AuthUser) {
    const cid = idParam(id); const before = await this.db.one('SELECT * FROM project_categories WHERE id=$1', [cid]); if (!before) throw new NotFoundException('Category not found');
    const d = this.catBody(b, true);
    if (d.code && d.code !== before.code.toUpperCase() && await this.db.one('SELECT 1 FROM project_categories WHERE upper(code)=$1 AND id<>$2', [d.code, cid])) throw new BadRequestException(`Code ${d.code} is already used`);
    if (b?.parent_id !== undefined) {
      const parent = b.parent_id ? idParam(b.parent_id) : null;
      if (parent === cid) throw new BadRequestException('A category cannot be inside itself');
      if (parent) { // no loops
        let x: any = parent; for (let i = 0; x && i < 20; i++) { if (x === cid) throw new BadRequestException('That would put the category inside its own subcategory'); x = (await this.db.one('SELECT parent_id FROM project_categories WHERE id=$1', [x]))?.parent_id; }
      }
      d.parent_id = parent;
    }
    const keys = Object.keys(d); if (!keys.length) return { ok: true };
    await this.db.tx(async c => {
      await c.query(`UPDATE project_categories SET ${keys.map((k, i) => `${k}=$${i + 2}`).join(', ')}, version=version+1, updated_at=now() WHERE id=$1`, [cid, ...keys.map(k => d[k])]);
      await this.snapshot(c, cid, null, u.userId, 'Details changed');
    });
    await this.audit.log(u, 'project.category.update', 'project_category', cid, before, d);
    return { ok: true };
  }
  @Perm(...CAT) @Post('categories/:id/duplicate') async dupCat(@Param('id') id: string, @Body() b: any, @User() u: AuthUser) {
    const cid = idParam(id); const src = await this.db.one('SELECT * FROM project_categories WHERE id=$1', [cid]); if (!src) throw new NotFoundException('Category not found');
    const code = String(b?.code ?? '').trim().toUpperCase(); if (!/^[A-Z][A-Z0-9]{0,11}$/.test(code)) throw new BadRequestException('Enter a new code for the copy');
    if (await this.db.one('SELECT 1 FROM project_categories WHERE upper(code)=$1', [code])) throw new BadRequestException(`Code ${code} is already used`);
    const name = String(b?.name ?? `${src.name} (copy)`).trim().slice(0, 80);
    const fromProject = b?.from_project_id ? idParam(b.from_project_id) : null; // "save this project's setup as a template"
    const nid = await this.db.tx(async c => {
      const r = await c.query(`INSERT INTO project_categories(parent_id, code, name, description, icon, color, unit_word, default_price_mode, default_area_basis, is_template, sort, created_by)
        SELECT parent_id, $2, $3, description, icon, color, unit_word, default_price_mode, default_area_basis, true, sort, $4 FROM project_categories WHERE id=$1 RETURNING id`, [cid, code, name, u.userId]);
      const n = r.rows[0].id;
      const fields = fromProject ? await this.fieldsFor(c, cid, fromProject) : await this.fieldsFor(c, cid, null);
      await this.writeFields(c, n, null, fields.filter(f => !f.hidden).map(({ id: _i, project_only: _p, ...f }) => f));
      await this.snapshot(c, n, null, u.userId, fromProject ? `Saved from project #${fromProject}` : `Copied from ${src.code}`); return n;
    });
    await this.audit.log(u, 'project.category.duplicate', 'project_category', nid, null, { from: cid, code, from_project_id: fromProject });
    return { id: nid };
  }

  // ================================================================= fields
  /** Fields a unit of this category has in this project: template fields with the project's changes, plus project-only fields. */
  async fieldsFor(c: Q, catId: number, projectId: number | null): Promise<(FieldDef & { id: number })[]> {
    const rows = (await c.query(`SELECT f.id, f.key, f.type, f.unit, f.options, f.placeholder, f.default_value, f.read_only, f.min_value::float, f.max_value::float, f.formula, f.show_if, f.grp,
        COALESCE(o.label, f.label) label, COALESCE(o.hidden, f.hidden) hidden, COALESCE(o.required, f.required) required, COALESCE(o.sort, f.sort) sort, f.project_id IS NOT NULL project_only
      FROM category_fields f LEFT JOIN project_field_overrides o ON o.field_id=f.id AND o.project_id=$2
      WHERE f.category_id=$1 AND f.is_active AND (f.project_id IS NULL OR f.project_id=$2) ORDER BY COALESCE(o.sort, f.sort), f.id`, [catId, projectId])).rows;
    return rows;
  }
  private async writeFields(c: Q, catId: number, projectId: number | null, fields: FieldDef[]) {
    // keep ids of fields that stay (so project changes and saved values stay linked); others are switched off, not deleted
    const keep = fields.map(f => f.key);
    await c.query('UPDATE category_fields SET is_active=false, updated_at=now() WHERE category_id=$1 AND project_id IS NOT DISTINCT FROM $2 AND NOT (key = ANY($3::text[]))', [catId, projectId, keep]);
    for (const [i, f] of fields.entries()) {
      await c.query(`INSERT INTO category_fields(category_id, project_id, key, label, type, unit, options, placeholder, default_value, required, read_only, hidden, min_value, max_value, formula, show_if, grp, sort, is_active)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,true)
        ON CONFLICT (category_id, COALESCE(project_id, 0), key) DO UPDATE SET label=EXCLUDED.label, type=EXCLUDED.type, unit=EXCLUDED.unit, options=EXCLUDED.options, placeholder=EXCLUDED.placeholder,
          default_value=EXCLUDED.default_value, required=EXCLUDED.required, read_only=EXCLUDED.read_only, hidden=EXCLUDED.hidden, min_value=EXCLUDED.min_value, max_value=EXCLUDED.max_value,
          formula=EXCLUDED.formula, show_if=EXCLUDED.show_if, grp=EXCLUDED.grp, sort=EXCLUDED.sort, is_active=true, updated_at=now()`,
        [catId, projectId, f.key, f.label, f.type, f.unit ?? null, JSON.stringify(f.options ?? []), f.placeholder ?? null, f.default_value ?? null, !!f.required, !!f.read_only, !!f.hidden,
          f.min_value ?? null, f.max_value ?? null, f.formula ?? null, f.show_if ? JSON.stringify(f.show_if) : null, f.grp ?? null, i + 1]);
    }
  }
  @Perm(...VIEW) @Get('categories/:id/fields') async fields(@Param('id') id: string, @Query('project_id') pid?: string) {
    const cid = idParam(id); const cat = await this.db.one('SELECT * FROM project_categories WHERE id=$1', [cid]); if (!cat) throw new NotFoundException('Category not found');
    const p = pid ? idParam(pid) : null;
    return { category: cat, fields: await this.fieldsFor(this.db.pool, cid, p), project_id: p };
  }
  /** Save the template's fields (whole list in order). Projects keep their own changes. */
  @Perm(...CAT) @Put('categories/:id/fields') async saveFields(@Param('id') id: string, @Body() b: any, @User() u: AuthUser) {
    const cid = idParam(id); if (!(await this.db.one('SELECT 1 FROM project_categories WHERE id=$1', [cid]))) throw new NotFoundException('Category not found');
    let fields: FieldDef[]; try { fields = cleanFields(b?.fields); } catch (e: any) { throw new BadRequestException(e.message); }
    const before = await this.fieldsFor(this.db.pool, cid, null);
    await this.db.tx(async c => { await this.writeFields(c, cid, null, fields); await c.query('UPDATE project_categories SET version=version+1, updated_at=now() WHERE id=$1', [cid]); await this.snapshot(c, cid, null, u.userId, b?.note ? String(b.note).slice(0, 200) : 'Fields changed'); });
    await this.audit.log(u, 'project.category.fields', 'project_category', cid, { fields: before.map(f => f.key) }, { fields: fields.map(f => f.key) });
    return { ok: true, count: fields.length };
  }
  /** Project-wise: change template fields (hide / rename / required / order) and add fields only this project has. The template is not touched. */
  @Perm(...CAT, ...UNIT_EDIT) @Put('projects/:pid/categories/:id/fields') async saveProjectFields(@Param('pid') pidS: string, @Param('id') id: string, @Body() b: any, @User() u: AuthUser) {
    const pid = idParam(pidS), cid = idParam(id);
    if (!(await this.db.one('SELECT 1 FROM projects WHERE id=$1', [pid]))) throw new NotFoundException('Project not found');
    const tpl = (await this.db.q('SELECT id, key FROM category_fields WHERE category_id=$1 AND project_id IS NULL AND is_active', [cid]));
    const tplIds = new Map(tpl.map((r: any) => [Number(r.id), r.key]));
    const overrides = Array.isArray(b?.overrides) ? b.overrides.slice(0, 100) : [];
    for (const o of overrides) if (!tplIds.has(Number(o.field_id))) throw new BadRequestException('A changed field is not part of this category');
    let extra: FieldDef[]; try { extra = cleanFields(b?.extra ?? []); } catch (e: any) { throw new BadRequestException(e.message); }
    const clash = extra.find(f => [...tplIds.values()].includes(f.key)); if (clash) throw new BadRequestException(`“${clash.key}” is already a field of this category`);
    await this.db.tx(async c => {
      await c.query('DELETE FROM project_field_overrides WHERE project_id=$1 AND field_id = ANY($2::int[])', [pid, [...tplIds.keys()]]);
      for (const o of overrides) {
        const label = o.label ? String(o.label).trim().slice(0, 80) : null;
        await c.query('INSERT INTO project_field_overrides(project_id, field_id, label, hidden, required, sort) VALUES ($1,$2,$3,$4,$5,$6)',
          [pid, Number(o.field_id), label || null, o.hidden == null ? null : !!o.hidden, o.required == null ? null : !!o.required, o.sort == null ? null : Number(o.sort)]);
      }
      await this.writeFields(c, cid, pid, extra.map((f, i) => ({ ...f, sort: 500 + i })));
      await this.snapshot(c, cid, pid, u.userId, 'Project fields changed');
    });
    await this.audit.log(u, 'project.fields.project', 'project', pid, null, { category_id: cid, overrides: overrides.length, extra: extra.map(f => f.key) });
    return { ok: true };
  }
  @Perm(...VIEW) @Get('categories/:id/versions') versions(@Param('id') id: string, @Query('project_id') pid?: string) {
    return this.db.q(`SELECT v.id, v.version, v.note, v.created_at, jsonb_array_length(v.snapshot->'fields') fields, COALESCE(e.first_name || ' ' || COALESCE(e.last_name,''), us.email) by_name
      FROM category_config_versions v LEFT JOIN users us ON us.id=v.by_user LEFT JOIN employees e ON e.id=us.employee_id
      WHERE v.category_id=$1 AND v.project_id IS NOT DISTINCT FROM $2 ORDER BY v.created_at DESC, v.id DESC LIMIT 50`, [idParam(id), pid ? idParam(pid) : null]);
  }
  @Perm(...CAT) @Post('categories/:id/versions/:vid/restore') async restore(@Param('id') id: string, @Param('vid') vid: string, @User() u: AuthUser) {
    const cid = idParam(id); const v = await this.db.one('SELECT * FROM category_config_versions WHERE id=$1 AND category_id=$2', [idParam(vid), cid]); if (!v) throw new NotFoundException('Version not found');
    if (v.project_id) throw new BadRequestException('This is a project setup – restore it from the project');
    let fields: FieldDef[]; try { fields = cleanFields(v.snapshot.fields ?? []); } catch (e: any) { throw new BadRequestException(`Old setup cannot be used: ${e.message}`); }
    await this.db.tx(async c => { await this.writeFields(c, cid, null, fields); await c.query('UPDATE project_categories SET version=version+1, updated_at=now() WHERE id=$1', [cid]); await this.snapshot(c, cid, null, u.userId, `Restored version ${v.version}`); });
    await this.audit.log(u, 'project.category.restore', 'project_category', cid, null, { version: v.version });
    return { ok: true };
  }

  // ================================================================= project ↔ category
  @Perm(...CAT, ...UNIT_EDIT) @Patch('projects/:pid/category') async setProjectCat(@Param('pid') pidS: string, @Body() b: any, @User() u: AuthUser) {
    const pid = idParam(pidS); const p = await this.db.one('SELECT id, category_id, subcategory_id FROM projects WHERE id=$1', [pid]); if (!p) throw new NotFoundException('Project not found');
    const cat = b?.category_id ? idParam(b.category_id) : null, sub = b?.subcategory_id ? idParam(b.subcategory_id) : null;
    if (sub) { const s = await this.db.one('SELECT parent_id FROM project_categories WHERE id=$1 AND is_active', [sub]); if (!s) throw new BadRequestException('Subcategory not found'); if (cat && s.parent_id !== cat) throw new BadRequestException('That subcategory is not under the chosen category'); }
    if (cat && !(await this.db.one('SELECT 1 FROM project_categories WHERE id=$1 AND is_active', [cat]))) throw new BadRequestException('Category not found');
    await this.db.q('UPDATE projects SET category_id=$2, subcategory_id=$3 WHERE id=$1', [pid, cat ?? (sub ? (await this.db.one('SELECT parent_id FROM project_categories WHERE id=$1', [sub]))?.parent_id : null), sub]);
    await this.audit.log(u, 'project.category.set', 'project', pid, p, { category_id: cat, subcategory_id: sub });
    return { ok: true };
  }
  /** Which unit categories a project uses (subcategory, plus any used by its units), with counts. */
  @Perm(...VIEW) @Get('projects/:pid/setup') async projectSetup(@Param('pid') pidS: string) {
    const pid = idParam(pidS); const p = await this.db.one('SELECT id, name, code, crm_type, category_id, subcategory_id FROM projects WHERE id=$1', [pid]); if (!p) throw new NotFoundException('Project not found');
    const used = await this.db.q(`SELECT c.id, c.code, c.name, c.unit_word, c.default_price_mode, c.default_area_basis, count(x.id)::int units FROM project_categories c
      LEFT JOIN crm_units x ON x.category_id=c.id AND x.project_id=$1 WHERE c.id=$2 OR c.id IN (SELECT category_id FROM crm_units WHERE project_id=$1) GROUP BY c.id ORDER BY c.name`, [pid, p.subcategory_id]);
    const none = (await this.db.one('SELECT count(*)::int n FROM crm_units WHERE project_id=$1 AND category_id IS NULL', [pid]))!.n;
    return { project: p, categories: used, units_without_category: none };
  }

  // ================================================================= unit details (category + field values)
  private async unit(c: Q, id: number, lock = false) {
    const x = (await c.query(`SELECT x.*, x.rate::float, x.price_fixed::float, x.price_rate::float, x.area_sqft::float, x.carpet_sqft::float, x.saleable_sqft::float, x.construction_sqft::float FROM crm_units x WHERE x.id=$1${lock ? ' FOR UPDATE' : ''}`, [id])).rows[0];
    if (!x) throw new NotFoundException('Unit not found'); return x;
  }
  @Perm(...VIEW) @Get('units/:id') async unitDetail(@Param('id') id: string, @User() u: AuthUser) {
    const x = await this.unit(this.db.pool, idParam(id)); const uoms = await this.uoms();
    const cat = x.category_id ? await this.db.one('SELECT id, code, name, unit_word, default_price_mode, default_area_basis FROM project_categories WHERE id=$1', [x.category_id]) : null;
    const fields = cat ? await this.fieldsFor(this.db.pool, cat.id, x.project_id) : [];
    const values: Record<string, any> = { ...x.attrs }; for (const [k, col] of Object.entries(COLUMN_KEYS)) if (x[col] != null) values[k] = x[col];
    const areaKeys: Record<string, string> = Object.fromEntries(fields.filter(f => f.type === 'area').map(f => [f.key, f.label]));
    return { unit: this.priceVisible(u) ? x : { ...x, rate: null, price_fixed: null, price_rate: null }, category: cat, fields: fields.map(f => ({ ...f, show: visible(f, { ...values, floor: x.floor, block: x.block, facing: x.facing }) })), values,
      pricing: this.priceVisible(u) ? this.pricingOf(x, uoms, areaKeys) : null };
  }
  private priceVisible(u: AuthUser) { return ['crm.inventory', 'crm.inventory.manage', 'crm.bookings', 'crm.leads.own', 'crm.leads.all'].some(p => can(u, p)); }
  /** Set a unit's category and field values (areas go to the unit's own columns, everything else to attrs). */
  @Perm(...UNIT_EDIT) @Patch('units/:id') async saveUnit(@Param('id') id: string, @Body() b: any, @User() u: AuthUser) {
    const uid = idParam(id);
    const res = await this.db.tx(async c => {
      const x = await this.unit(c, uid, true);
      let catId = x.category_id;
      if (b?.category_id !== undefined) { catId = b.category_id ? idParam(b.category_id) : null; if (catId && !(await c.query('SELECT 1 FROM project_categories WHERE id=$1 AND is_active', [catId])).rows[0]) throw new BadRequestException('Category not found'); }
      const fields = catId ? await this.fieldsFor(c, catId, x.project_id) : [];
      const typed: Record<string, any> = b?.values && typeof b.values === 'object' ? b.values : {};
      const current: Record<string, any> = { ...x.attrs }; for (const [k, col] of Object.entries(COLUMN_KEYS)) if (x[col] != null) current[k] = x[col];
      const merged = { ...current, ...typed };
      // area typed in another unit → sq ft, the typed value is kept as well
      const uoms = await this.uoms(c); const inputs: Record<string, any> = { ...(x.attrs?.__in ?? {}) };
      for (const f of fields) if (f.type === 'area' && typed[f.key] != null && typed[f.key] !== '' && typed[`${f.key}__uom`]) {
        const uom = String(typed[`${f.key}__uom`]); if (!uoms[uom]) throw new BadRequestException(`${f.label}: unknown area unit`);
        inputs[f.key] = { v: Number(typed[f.key]), u: uom }; merged[f.key] = r2(Number(typed[f.key]) * uoms[uom].to_sqft);
      }
      let clean: Record<string, any>;
      const untouched = new Set(Object.keys(current).filter(k => !(k in typed)));
      try { clean = checkValues(fields, merged, { floor: x.floor, block: x.block, facing: x.facing }, untouched); } catch (e: any) { throw new BadRequestException({ message: 'Please check the unit details', errors: e.errors ?? [e.message] }); }
      const cols: Record<string, any> = {}; const attrs: Record<string, any> = {};
      for (const [k, v] of Object.entries(clean)) { if (COLUMN_KEYS[k]) cols[COLUMN_KEYS[k]] = v; else attrs[k] = v; }
      // keep values of fields not in this category (nothing is lost when a category changes); keep typed inputs
      const keepOld = Object.fromEntries(Object.entries(x.attrs ?? {}).filter(([k]) => !fields.some(f => f.key === k) && k !== '__in'));
      const newAttrs = { ...keepOld, ...attrs, ...(Object.keys(inputs).length ? { __in: inputs } : {}) };
      const catText = catId && !x.category ? (await c.query('SELECT unit_word FROM project_categories WHERE id=$1', [catId])).rows[0]?.unit_word ?? null : x.category;
      const sets = ['category_id=$2', 'attrs=$3', 'category=$4', 'updated_at=now()']; const vals: any[] = [uid, catId, JSON.stringify(newAttrs), catText];
      for (const [col, v] of Object.entries(cols)) { vals.push(v); sets.push(`${col}=$${vals.length}`); }
      await c.query(`UPDATE crm_units SET ${sets.join(', ')} WHERE id=$1`, vals);
      const after = await this.unit(c, uid);
      const ch: Record<string, [any, any]> = {}; for (const [col, v] of Object.entries(cols)) if (String(x[col] ?? '') !== String(v ?? '')) ch[col] = [x[col], v];
      for (const k of Object.keys(attrs)) if (JSON.stringify(x.attrs?.[k] ?? null) !== JSON.stringify(attrs[k])) ch[k] = [x.attrs?.[k] ?? null, attrs[k]];
      if (catId !== x.category_id) ch.category_id = [x.category_id, catId];
      if (Object.keys(ch).length) await unitHist(c, [{ unit_id: uid, project_id: x.project_id, label: x.label, action: 'details', old: Object.fromEntries(Object.entries(ch).map(([k, v]) => [k, v[0]])), new: Object.fromEntries(Object.entries(ch).map(([k, v]) => [k, v[1]])), by: u.userId }]);
      // a fixed price is never touched by an area change. A rate / formula price is shown as "needs update", not changed silently.
      const stale = after.price_mode !== 'fixed' ? this.staleOf(after, uoms) : false;
      return { changed: Object.keys(ch), price_needs_update: stale };
    });
    await this.audit.log(u, 'crm.unit.details', 'crm_unit', uid, null, res);
    return { ok: true, ...res };
  }


  // ================================================================= unit files + unit data sheet (all units × fields, Excel in / out)
  /** Upload a file into a unit's file field (sale deed PDF, index copy, tax receipt …). Stored as a private CRM file. */
  @Perm(...UNIT_EDIT) @Post('units/:id/files/:key') @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 25 << 20 } }))
  async unitFile(@Param('id') id: string, @Param('key') key: string, @UploadedFile() file: any, @User() u: AuthUser) {
    const uid = idParam(id); const x = await this.unit(this.db.pool, uid);
    const f = x.category_id ? (await this.fieldsFor(this.db.pool, x.category_id, x.project_id)).find(z => z.key === key) : null;
    if (!f || !['file', 'image'].includes(f.type)) throw new BadRequestException('This unit has no such file field');
    const saved = await this.files.save(file, 'crm', null, u);
    await this.db.tx(async c => {
      await c.query(`UPDATE crm_units SET attrs = jsonb_set(attrs, $2, $3::jsonb), updated_at=now() WHERE id=$1`, [uid, `{${key}}`, JSON.stringify(saved.id)]);
      await unitHist(c, [{ unit_id: uid, project_id: x.project_id, label: x.label, action: 'file', old: { [key]: x.attrs?.[key] ?? null }, new: { [key]: saved.id }, reason: saved.original_name, by: u.userId }]);
    });
    await this.audit.log(u, 'crm.unit.file', 'crm_unit', uid, null, { key, file: saved.id, name: saved.original_name });
    return { ok: true, file_id: saved.id, name: saved.original_name };
  }
  /** Fields used by the units of a project (one category, or all used ones). */
  private async sheetFields(c: Q, pid: number, catId: number | null) {
    const cats: number[] = catId ? [catId] : (await c.query('SELECT DISTINCT category_id FROM crm_units WHERE project_id=$1 AND category_id IS NOT NULL', [pid])).rows.map((r: any) => r.category_id);
    const seen = new Map<string, any>();
    for (const cid of cats) for (const f of await this.fieldsFor(c, cid, pid)) if (!f.hidden && f.type !== 'formula' && f.type !== 'table' && !seen.has(f.key)) seen.set(f.key, f);
    return [...seen.values()];
  }
  private valuesOf(x: any) { const v: Record<string, any> = { ...(x.attrs ?? {}) }; delete v.__in; for (const [k, col] of Object.entries(COLUMN_KEYS)) if (x[col] != null) v[k] = x[col]; return v; }
  @Perm(...VIEW) @Get('projects/:pid/unit-data') async unitData(@Param('pid') pidS: string, @Query('category_id') cat?: string) {
    const pid = idParam(pidS); const cid = cat ? idParam(cat) : null;
    const fields = await this.sheetFields(this.db.pool, pid, cid);
    const rows = (await this.db.q(`SELECT x.*, x.area_sqft::float, x.carpet_sqft::float, x.saleable_sqft::float, x.construction_sqft::float, x.rate::float FROM crm_units x WHERE x.project_id=$1 ${cid ? 'AND x.category_id=$2' : ''} ORDER BY x.block NULLS FIRST, x.floor NULLS FIRST, length(x.label), x.label`, cid ? [pid, cid] : [pid]))
      .map((x: any) => ({ id: x.id, label: x.label, inv_code: x.inv_code, status: x.status, category_id: x.category_id, values: this.valuesOf(x) }));
    return { fields, rows };
  }
  @Perm(...VIEW) @Get('projects/:pid/unit-data/excel') async unitDataExcel(@Param('pid') pidS: string, @Query('category_id') cat: string | undefined, @Res() res: any) {
    const pid = idParam(pidS); const p = await this.db.one('SELECT name FROM projects WHERE id=$1', [pid]); if (!p) throw new NotFoundException('Project not found');
    const d = await this.unitData(pidS, cat); const fields = d.fields.filter(f => !['file', 'image'].includes(f.type));
    const wb = new ExcelJS.Workbook(); const ws = wb.addWorksheet('Unit details');
    ws.addRow(['Unit no', ...fields.map(f => f.label)]); ws.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } }; ws.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE97039' } };
    ws.addRow(['(do not change)', ...fields.map(f => f.key)]); ws.getRow(2).font = { italic: true, color: { argb: 'FF888888' } };
    for (const r of d.rows) ws.addRow([r.label, ...fields.map(f => { const v = r.values[f.key]; return Array.isArray(v) ? v.join(', ') : typeof v === 'boolean' ? (v ? 'Yes' : 'No') : v ?? null; })]);
    fields.forEach((f, i) => { ws.getColumn(i + 2).width = Math.max(12, f.label.length + 2); if (f.options?.length) ws.getColumn(i + 2).eachCell((c, n) => { if (n > 2) c.dataValidation = { type: 'list', allowBlank: true, formulae: [`"${f.options!.join(',').slice(0, 250)}"`] }; }); });
    ws.getColumn(1).width = 14; ws.views = [{ state: 'frozen', ySplit: 2, xSplit: 1 }];
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${p.name.replace(/[^\w ]+/g, '')} unit details.xlsx"`);
    res.end(Buffer.from(await wb.xlsx.writeBuffer()));
  }
  /**
   * Upload the "Unit details" Excel: row 1 = field names (or keys), one row per unit by unit number. Only filled cells change;
   * every row is checked like the unit form. dry_run (default) shows what would change.
   */
  @Perm(...UNIT_EDIT) @Post('projects/:pid/unit-data/import') @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 5 << 20 } }))
  async unitDataImport(@Param('pid') pidS: string, @UploadedFile() file: any, @Body() b: any, @User() u: AuthUser) {
    if (!file) throw new BadRequestException('Choose the Excel file');
    const pid = idParam(pidS); const dry = String(b?.dry_run ?? 'true') !== 'false';
    const wb = new ExcelJS.Workbook(); try { await wb.xlsx.load(await cleanXlsx(file.buffer)); } catch { throw new BadRequestException('Could not read this Excel file – save it as .xlsx and try again'); }
    const ws = wb.worksheets[0]; if (!ws) throw new BadRequestException('The file has no sheet');
    const head: string[] = []; ws.getRow(1).eachCell((c, i) => { head[i] = String(c.text ?? '').trim(); });
    const keysRow: string[] = []; ws.getRow(2).eachCell((c, i) => { keysRow[i] = String(c.text ?? '').trim(); });
    const hasKeys = String(ws.getRow(2).getCell(1).text ?? '').includes('do not change');
    const units = (await this.db.q(`SELECT x.*, x.area_sqft::float, x.carpet_sqft::float, x.saleable_sqft::float, x.construction_sqft::float FROM crm_units x WHERE x.project_id=$1`, [pid]));
    const norm = (s: any) => String(s ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    const digits = (s: any) => String(Number((String(s ?? '').match(/(\d+)\s*$/) ?? [])[1] ?? NaN));
    const byLabel = new Map(units.map((x: any) => [norm(x.label), x]));
    const byNum = new Map<string, any[]>(); for (const x of units) { const d = digits(x.label); if (d !== 'NaN') byNum.set(d, [...(byNum.get(d) ?? []), x]); }
    const projSub: number | null = (await this.db.one('SELECT subcategory_id FROM projects WHERE id=$1', [pid]))?.subcategory_id ?? null;
    const fieldCache = new Map<number, FieldDef[]>();
    const out: any[] = []; const changes: { x: any; cols: Record<string, any>; attrs: Record<string, any>; ch: string[] }[] = [];
    for (let r = hasKeys ? 3 : 2; r <= ws.rowCount; r++) {
      const row = ws.getRow(r); const lab = String(row.getCell(1).text ?? '').trim(); if (!lab || /^total/i.test(lab)) continue;
      const x = byLabel.get(norm(lab)) ?? ((byNum.get(digits(lab)) ?? []).length === 1 ? byNum.get(digits(lab))![0] : null);
      if (!x) { out.push({ row: r, unit: lab, action: 'skip', why: 'no unit with this number in the project' }); continue; }
      if (!x.category_id) x.category_id = projSub;
      if (!x.category_id) { out.push({ row: r, unit: lab, action: 'skip', why: 'choose the property type of this unit first' }); continue; }
      if (!fieldCache.has(x.category_id)) fieldCache.set(x.category_id, await this.fieldsFor(this.db.pool, x.category_id, pid));
      const fields = fieldCache.get(x.category_id)!;
      const typed: Record<string, any> = {};
      for (let i = 2; i <= Math.max(head.length, keysRow.length); i++) {
        const k = (hasKeys && keysRow[i]) || ''; const f = fields.find(z => z.key === k) ?? fields.find(z => z.label.toLowerCase() === String(head[i] ?? '').toLowerCase());
        if (!f) continue; const cell = row.getCell(i); let v: any = cell.value;
        if (v == null || String(cell.text ?? '').trim() === '') continue;
        if (v instanceof Date) v = v.toISOString().slice(0, 10); else if (typeof v === 'object' && v && 'hyperlink' in v) v = (v as any).hyperlink; else if (typeof v === 'object' && v && 'result' in v) v = (v as any).result; else v = typeof v === 'number' ? v : String(cell.text).trim();
        if (f.type === 'date' && typeof v === 'string' && /^\d{1,2}[/.-]\d{1,2}[/.-]\d{4}$/.test(v)) { const [dd, mm, yy] = v.split(/[/.-]/); v = `${yy}-${mm.padStart(2, '0')}-${dd.padStart(2, '0')}`; }
        if (['boolean', 'checkbox'].includes(f.type)) v = /^(yes|y|true|1|haan|ha)$/i.test(String(v));
        if (f.type === 'multiselect' && typeof v === 'string') v = v.split(',').map((s: string) => s.trim()).filter(Boolean);
        if (['dropdown', 'radio'].includes(f.type)) { const m = (f.options ?? []).find(o => o.toLowerCase() === String(v).toLowerCase()); if (m) v = m; }
        typed[f.key] = v;
      }
      if (!Object.keys(typed).length) { out.push({ row: r, unit: x.label, action: 'nothing', why: 'no values' }); continue; }
      const current = this.valuesOf(x); const merged = { ...current, ...typed };
      try {
        const clean = checkValues(fields, merged, { floor: x.floor, block: x.block, facing: x.facing }, new Set(Object.keys(current).filter(k => !(k in typed))), new Set(Object.keys(typed)));
        const cols: Record<string, any> = {}; const attrs: Record<string, any> = {}; const ch: string[] = [];
        for (const k of Object.keys(typed)) { if (!(k in clean)) continue; if (JSON.stringify(current[k] ?? null) === JSON.stringify(clean[k])) continue; ch.push(k); if (COLUMN_KEYS[k]) cols[COLUMN_KEYS[k]] = clean[k]; else attrs[k] = clean[k]; }
        out.push({ row: r, unit: x.label, action: ch.length ? 'update' : 'same', fields: ch.map(k => fields.find(f => f.key === k)?.label ?? k) });
        if (ch.length) changes.push({ x, cols, attrs, ch });
      } catch (e: any) { out.push({ row: r, unit: x.label, action: 'skip', why: (e.errors ?? [e.message]).join('; ') }); }
    }
    if (!dry && changes.length) {
      await this.db.tx(async c => {
        for (const z of changes) {
          const sets = ['attrs = attrs || $2::jsonb', 'category_id = COALESCE(category_id, $3)', 'updated_at=now()']; const vals: any[] = [z.x.id, JSON.stringify(z.attrs), z.x.category_id];
          for (const [col, v] of Object.entries(z.cols)) { vals.push(v); sets.push(`${col}=$${vals.length}`); }
          await c.query(`UPDATE crm_units SET ${sets.join(', ')} WHERE id=$1`, vals);
          await unitHist(c, [{ unit_id: z.x.id, project_id: pid, label: z.x.label, action: 'details', old: Object.fromEntries(z.ch.map(k => [k, this.valuesOf(z.x)[k] ?? null])), new: { ...z.attrs, ...z.cols }, reason: 'Excel: unit details', by: u.userId }]);
        }
      });
      await this.audit.log(u, 'crm.units.details.import', 'project', pid, null, { units: changes.length });
    }
    const cnt = (a: string) => out.filter(o => o.action === a).length;
    return { dry_run: dry, rows: out, update: cnt('update'), same: cnt('same'), skipped: cnt('skip') };
  }

  // ================================================================= pricing
  /** Area fields of the unit's category (custom ones, with their names) – used for reverse rates. */
  private async areaFields(c: Q, x: any): Promise<Record<string, string>> {
    if (!x.category_id) return {};
    const f = await this.fieldsFor(c, x.category_id, x.project_id);
    return Object.fromEntries(f.filter(z => z.type === 'area').map(z => [z.key, z.label]));
  }
  private pricingOf(x: any, uoms: Uoms, areaKeys: Record<string, string> = {}) {
    const setup = setupOf(x); let computed: any = null; let error: string | null = null;
    try { computed = computePrice(setup, x, uoms); } catch (e: any) { error = e.message; }
    const price = x.rate != null ? Number(x.rate) : null;
    return { setup, price, computed: computed?.price ?? null, explain: computed?.explain ?? null, parts: computed?.parts ?? [], error,
      needs_update: setup.mode !== 'fixed' && computed != null && price != null && Math.round(computed.price) !== Math.round(price),
      reverse: price ? reverseRates(price, x, uoms, areaKeys) : [], reverse_basis: x.reverse_basis ?? null };
  }
  private staleOf(x: any, uoms: Uoms) { try { const p = computePrice(setupOf(x), x, uoms).price; return x.rate != null && Math.round(p) !== Math.round(Number(x.rate)); } catch { return true; } }

  /** Try a setup on a unit (or on typed areas) without saving: price, how it was worked out and reverse rates. */
  @Perm(...VIEW) @Post('pricing/preview') async preview(@Body() b: any) {
    const uoms = await this.uoms(); let setup: PriceSetup; try { setup = cleanSetup(b?.setup, uoms); } catch (e: any) { throw new BadRequestException(e.message); }
    let unitLike: any;
    if (b?.unit_id) unitLike = await this.unit(this.db.pool, idParam(b.unit_id));
    else { const a = b?.areas ?? {}; unitLike = { carpet_sqft: a.carpet ?? null, saleable_sqft: a.saleable ?? null, area_sqft: a.plot ?? null, construction_sqft: a.construction ?? null, floor: a.floor ?? null, attrs: a.attrs ?? {} }; }
    const extra = b?.unit_id ? await this.areaFields(this.db.pool, unitLike) : {};
    try { const r = computePrice(setup, unitLike, uoms); return { ...r, reverse: reverseRates(r.price, unitLike, uoms, extra) }; }
    catch (e: any) { throw new BadRequestException(e.message); }
  }
  @Perm(...VIEW) @Get('units/:id/pricing') async unitPricing(@Param('id') id: string) {
    const uid = idParam(id); const x = await this.unit(this.db.pool, uid); const uoms = await this.uoms();
    const history = await this.db.q(`SELECT h.id, h.old_price::float, h.new_price::float, h.mode, h.explain, h.status, h.created_at, COALESCE(e.first_name || ' ' || COALESCE(e.last_name,''), us.email) by_name
      FROM unit_price_history h LEFT JOIN users us ON us.id=h.by_user LEFT JOIN employees e ON e.id=us.employee_id WHERE h.unit_id=$1 ORDER BY h.created_at DESC, h.id DESC LIMIT 30`, [uid]);
    const pending = await this.db.one(`SELECT new_rate::float, reason, created_at FROM crm_price_requests WHERE unit_id=$1 AND status='pending'`, [uid]);
    return { label: x.label, ...this.pricingOf(x, uoms, await this.areaFields(this.db.pool, x)), history, pending };
  }
  /** Apply a pricing setup to one or more units. The price goes through the normal approval (people without approve rights send a request). */
  private async applySetup(c: Q, u: AuthUser, x: any, setup: PriceSetup, uoms: Uoms, reason: string | null, reverseBasis?: string | null) {
    if (['booked', 'sold'].includes(x.status) && !can(u, 'crm.price.approve')) throw new ForbiddenException(`${x.label} is ${x.status} – only someone who can approve prices may change it`);
    const r = computePrice(setup, x, uoms);
    await c.query(`UPDATE crm_units SET price_mode=$2, price_fixed=$3, price_rate=$4, price_basis=$5, price_uom=$6, price_components=$7, price_formula=$8, reverse_basis=COALESCE($9, reverse_basis), updated_at=now() WHERE id=$1`,
      [x.id, setup.mode, setup.fixed_price ?? null, setup.rate ?? null, setup.basis ?? null, setup.uom ?? 'sqft', JSON.stringify(setup.components ?? []), setup.formula ?? null, reverseBasis ?? null]);
    const old = x.rate != null ? Number(x.rate) : null; let status: 'applied' | 'waiting_approval' = 'applied';
    if (old !== r.price) {
      const direct = await priceChange(c, u, x.id, old, r.price, reason ?? `Pricing: ${setup.mode}`);
      if (direct) await c.query('UPDATE crm_units SET rate=$2 WHERE id=$1', [x.id, r.price]); else status = 'waiting_approval';
      await unitHist(c, [{ unit_id: x.id, project_id: x.project_id, label: x.label, action: direct ? 'price' : 'price_request', old: { rate: old }, new: { rate: r.price, mode: setup.mode }, reason, by: u.userId }]);
    }
    await c.query('INSERT INTO unit_price_history(unit_id, old_price, new_price, mode, setup, explain, status, by_user) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)', [x.id, old, r.price, setup.mode, JSON.stringify(setup), r.explain, status, u.userId]);
    return { unit_id: x.id, label: x.label, old_price: old, new_price: r.price, status: old === r.price ? 'same' : status };
  }
  @Perm(...UNIT_EDIT) @Post('units/:id/pricing') async setPricing(@Param('id') id: string, @Body() b: any, @User() u: AuthUser) {
    const uid = idParam(id); const uoms = await this.uoms(); let setup: PriceSetup; try { setup = cleanSetup(b?.setup, uoms); } catch (e: any) { throw new BadRequestException(e.message); }
    const reason = b?.reason ? String(b.reason).slice(0, 200) : null; const rb = b?.reverse_basis ? String(b.reverse_basis).slice(0, 40) : null;
    const out = await this.db.tx(async c => { const x = await this.unit(c, uid, true); try { return await this.applySetup(c, u, x, setup, uoms, reason, rb); } catch (e: any) { if (e.getStatus) throw e; throw new BadRequestException(e.message); } });
    await this.audit.log(u, 'crm.unit.pricing', 'crm_unit', uid, null, { ...out, setup });
    return out;
  }
  /**
   * Same setup for many units (e.g. "₹2,200 per sq ft on saleable area" for all 2 BHK on floors 5–13). dry_run shows every unit's new price first.
   * For a fixed price in bulk, every selected unit gets the same amount.
   */
  @Perm(...UNIT_EDIT) @Post('projects/:pid/pricing/bulk') async bulk(@Param('pid') pidS: string, @Body() b: any, @User() u: AuthUser) {
    const pid = idParam(pidS); const uoms = await this.uoms(); let setup: PriceSetup; try { setup = cleanSetup(b?.setup, uoms); } catch (e: any) { throw new BadRequestException(e.message); }
    const ids: number[] = Array.isArray(b?.unit_ids) ? [...new Set<number>(b.unit_ids.map(Number).filter((n: number) => Number.isInteger(n) && n > 0))].slice(0, 2000) : [];
    if (!ids.length) throw new BadRequestException('Select the units');
    const reason = b?.reason ? String(b.reason).slice(0, 200) : 'Bulk pricing';
    const run = async (c: Q) => {
      const units = (await c.query(`SELECT x.*, x.rate::float, x.area_sqft::float, x.carpet_sqft::float, x.saleable_sqft::float, x.construction_sqft::float FROM crm_units x WHERE x.project_id=$1 AND x.id = ANY($2::int[]) ORDER BY x.id${b?.dry_run === false ? ' FOR UPDATE' : ''}`, [pid, ids])).rows;
      if (units.length !== ids.length) throw new BadRequestException('Some selected units are not in this project');
      const rows: any[] = []; const errors: any[] = [];
      for (const x of units) {
        if (b?.dry_run !== false) { try { const r = computePrice(setup, x, uoms); rows.push({ unit_id: x.id, label: x.label, status: x.status, old_price: x.rate, new_price: r.price, explain: r.explain }); } catch (e: any) { errors.push({ label: x.label, error: e.message }); } continue; }
        try { rows.push(await this.applySetup(c, u, x, setup, uoms, reason)); } catch (e: any) { errors.push({ label: x.label, error: e.message }); }
      }
      return { rows, errors };
    };
    if (b?.dry_run !== false) { const r = await run(this.db.pool); const total = r.rows.reduce((s, x) => s + x.new_price, 0), before = r.rows.reduce((s, x) => s + (x.old_price ?? 0), 0); return { dry_run: true, ...r, total_before: before, total_after: total, change: total - before }; }
    const r = await this.db.tx(async c => { const out = await run(c); if (out.errors.length) throw new BadRequestException({ message: 'Nothing was changed – some units could not be priced', errors: out.errors.map(e => `${e.label}: ${e.error}`) }); return out; });
    await this.audit.log(u, 'crm.units.pricing.bulk', 'project', pid, null, { units: r.rows.length, setup, waiting: r.rows.filter(x => x.status === 'waiting_approval').length });
    return { dry_run: false, ...r, waiting_approval: r.rows.filter(x => x.status === 'waiting_approval').length };
  }

  // ================================================================= inventory codes
  private async codeCfg(c: Q = this.db.pool) { return (await c.query(`SELECT value FROM system_settings WHERE key='inventory_code'`)).rows[0]?.value ?? {}; }
  @Perm(...VIEW) @Get('code-format') async getCode() { return this.codeCfg(); }
  @Perm(...CAT) @Put('code-format') async setCode(@Body() b: any, @User() u: AuthUser) {
    const prefix = String(b?.prefix ?? 'SDI').trim().toUpperCase().slice(0, 10), sep = String(b?.separator ?? '-').slice(0, 2);
    if (!/^[A-Z0-9]*$/.test(prefix)) throw new BadRequestException('Prefix: capital letters and digits only'); if (!/^[-_/.]?$/.test(sep)) throw new BadRequestException('Separator: one of - _ / . or none');
    const fmt = String(b?.format ?? '').slice(0, 120), pfmt = String(b?.plot_format ?? '').slice(0, 120);
    for (const f of [fmt, pfmt]) { if (!f.includes('{unit}')) throw new BadRequestException('The format must contain {unit}'); const bad = (f.match(/\{[^}]*\}/g) ?? []).filter(t => !['{prefix}', '{sep}', '{project}', '{block}', '{floor}', '{unit}', '{cat}', '{seq}'].includes(t)); if (bad.length) throw new BadRequestException(`Unknown part ${bad[0]}`); }
    const pad = (v: any, d: number) => Math.min(Math.max(Number(v) || d, 1), 6);
    const short = b?.project_codes && typeof b.project_codes === 'object' ? Object.fromEntries(Object.entries(b.project_codes).filter(([k, v]) => /^\d+$/.test(k) && /^[A-Z0-9]{1,8}$/.test(String(v).toUpperCase())).map(([k, v]) => [k, String(v).toUpperCase()])) : (await this.codeCfg()).project_codes ?? {};
    const value = { prefix, separator: sep, format: fmt, plot_format: pfmt, pad_floor: pad(b?.pad_floor, 2), pad_unit: pad(b?.pad_unit, 2), pad_plot: pad(b?.pad_plot, 3), project_codes: short };
    const before = await this.codeCfg();
    await this.db.q(`INSERT INTO system_settings(key, value) VALUES ('inventory_code', $1) ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value`, [JSON.stringify(value)]);
    await this.audit.log(u, 'project.code_format', 'system_settings', 'inventory_code', before, value); return value;
  }
  /** Short project code: set by admin, else initials of the name (Ayodhya Villa → AV). */
  private projShort(cfg: any, p: any) {
    const set = cfg.project_codes?.[String(p.id)]; if (set) return set;
    const words = String(p.name ?? '').toUpperCase().replace(/[^A-Z0-9 ]/g, ' ').split(/\s+/).filter(Boolean);
    return (words.length > 1 ? words.map(w => w[0]).join('') : (words[0] ?? 'P').slice(0, 3)).slice(0, 6);
  }
  codeFor(cfg: any, p: any, x: any, catCode: string | null) {
    const clean = (s: any) => String(s ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    const label = clean(x.label); const digits = (label.match(/(\d+)$/) ?? [])[1] ?? '';
    const pf = Math.max(1, Number(cfg.pad_floor) || 2), pu = Math.max(1, Number(cfg.pad_unit) || 2), pp = Math.max(1, Number(cfg.pad_plot) || 3);
    const hasFloor = x.floor !== null && x.floor !== undefined;
    let unit: string;
    if (hasFloor && digits.length > pu) unit = digits.slice(-pu); // A1204 on floor 12 → 04
    else if (digits) unit = digits.padStart(hasFloor ? pu : pp, '0'); else unit = label || String(x.id);
    const fmt = hasFloor ? (cfg.format || '{prefix}{sep}{project}{sep}{block}{sep}F{floor}{sep}{unit}') : (cfg.plot_format || '{prefix}{sep}{project}{sep}{cat}{sep}{unit}');
    const sep = cfg.separator ?? '-';
    const parts: Record<string, string> = { prefix: clean(cfg.prefix ?? 'SDI'), project: this.projShort(cfg, p), block: clean(x.block), floor: hasFloor ? (Number(x.floor) === 0 ? 'G' : String(x.floor).padStart(pf, '0')) : '', unit, cat: clean(catCode ?? x.category ?? ''), seq: String(x.id) };
    let out: string = String(fmt).replace(/\{(\w+)\}/g, (_: string, k: string) => (k === 'sep' ? '\u0000' : parts[k] ?? ''));
    // drop empty parts (e.g. no block): collapse repeated separators, strip a lone "F" left by an empty floor
    out = out.split('\u0000').filter((s: string) => s && s !== 'F').join(sep);
    return out;
  }
  /** Make codes for every unit of a project that has none (or all, with overwrite). Locked per project so two people cannot clash. */
  @Perm(...UNIT_EDIT) @Post('projects/:pid/codes') async genCodes(@Param('pid') pidS: string, @Body() b: any, @User() u: AuthUser) {
    const pid = idParam(pidS); const p = await this.db.one('SELECT id, name, code FROM projects WHERE id=$1', [pid]); if (!p) throw new NotFoundException('Project not found');
    const overwrite = b?.overwrite === true; if (overwrite && !can(u, 'project.categories')) throw new ForbiddenException('Only the category admin can re-make existing codes');
    const cfg = await this.codeCfg(); const dry = b?.dry_run !== false;
    const go = async (c: Q) => {
      if (!dry) await c.query('SELECT pg_advisory_xact_lock(64064, $1)', [pid]);
      const units = (await c.query(`SELECT x.id, x.label, x.block, x.floor, x.category, x.inv_code, pc.code cat_code FROM crm_units x LEFT JOIN project_categories pc ON pc.id=x.category_id WHERE x.project_id=$1 ${overwrite ? '' : 'AND x.inv_code IS NULL'} ORDER BY x.block NULLS FIRST, x.floor NULLS FIRST, length(x.label), x.label`, [pid])).rows;
      const taken = new Set<string>((await c.query(`SELECT upper(inv_code) k FROM crm_units WHERE inv_code IS NOT NULL ${overwrite ? 'AND project_id<>$1' : ''}`, overwrite ? [pid] : [])).rows.map((r: any) => r.k));
      const out: any[] = [];
      for (const x of units) {
        let code = this.codeFor(cfg, p, x, x.cat_code);
        if (taken.has(code.toUpperCase())) { const alt = `${code}${cfg.separator ?? '-'}${String(x.label).toUpperCase().replace(/[^A-Z0-9]/g, '')}`; code = taken.has(alt.toUpperCase()) ? `${alt}${cfg.separator ?? '-'}${x.id}` : alt; }
        taken.add(code.toUpperCase()); out.push({ id: x.id, label: x.label, old: x.inv_code, code });
      }
      if (!dry) {
        if (overwrite) await c.query('UPDATE crm_units SET inv_code=NULL WHERE project_id=$1', [pid]);
        for (const r of out) await c.query('UPDATE crm_units SET inv_code=$2, updated_at=now() WHERE id=$1', [r.id, r.code]);
        await unitHist(c, out.filter(r => r.old !== r.code).slice(0, 2000).map(r => ({ unit_id: r.id, project_id: pid, label: r.label, action: 'code', old: { inv_code: r.old }, new: { inv_code: r.code }, by: u.userId })));
      }
      return out;
    };
    const rows = dry ? await go(this.db.pool) : await this.db.tx(go);
    if (!dry) await this.audit.log(u, 'crm.units.codes', 'project', pid, null, { made: rows.length, overwrite });
    return { dry_run: dry, count: rows.length, rows: rows.slice(0, dry ? 30 : 2000) };
  }
  @Perm(...UNIT_EDIT) @Patch('units/:id/code') async setCode2(@Param('id') id: string, @Body() b: any, @User() u: AuthUser) {
    if (!can(u, 'crm.price.approve') && !can(u, 'project.categories')) throw new ForbiddenException('Changing a code by hand needs approval rights');
    const uid = idParam(id); const code = String(b?.code ?? '').trim().toUpperCase(); if (!/^[A-Z0-9][A-Z0-9\-_/.]{1,39}$/.test(code)) throw new BadRequestException('Code: 2–40 letters / digits / - _ / .');
    return this.db.tx(async c => {
      const x = await this.unit(c, uid, true);
      if ((await c.query('SELECT 1 FROM crm_units WHERE upper(inv_code)=$1 AND id<>$2', [code, uid])).rows[0]) throw new BadRequestException(`${code} is already used by another unit`);
      await c.query('UPDATE crm_units SET inv_code=$2, updated_at=now() WHERE id=$1', [uid, code]);
      await unitHist(c, [{ unit_id: uid, project_id: x.project_id, label: x.label, action: 'code', old: { inv_code: x.inv_code }, new: { inv_code: code }, reason: b?.reason ? String(b.reason).slice(0, 200) : 'Changed by hand', by: u.userId }]);
      await this.audit.log(u, 'crm.unit.code', 'crm_unit', uid, { inv_code: x.inv_code }, { inv_code: code }, c);
      return { ok: true, code };
    });
  }

  // ================================================================= stacking plan
  /** Block → floor → units grid (status colours). Buyer names are not sent here (inventory may be shown to brokers). */
  @Perm(...VIEW) @Get('projects/:pid/stacking') async stacking(@Param('pid') pidS: string, @User() u: AuthUser) {
    const pid = idParam(pidS); const p = await this.db.one('SELECT id, name, code, crm_type FROM projects WHERE id=$1', [pid]); if (!p) throw new NotFoundException('Project not found');
    await this.db.q(`UPDATE crm_units SET status='available', hold_until=NULL, hold_by=NULL WHERE project_id=$1 AND status='hold' AND hold_until < now()`, [pid]);
    const price = this.priceVisible(u);
    const units = await this.db.q(`SELECT x.id, x.label, x.block, x.floor, x.config, x.category, x.status, x.facing, x.inv_code, x.hold_until, x.price_mode, ${price ? 'x.rate::float' : 'NULL::float rate'},
        COALESCE(x.saleable_sqft, x.carpet_sqft, x.construction_sqft, x.area_sqft)::float area, pc.name cat_name, pc.code cat_code,
        EXISTS (SELECT 1 FROM crm_price_requests r WHERE r.unit_id=x.id AND r.status='pending') price_pending
      FROM crm_units x LEFT JOIN project_categories pc ON pc.id=x.category_id WHERE x.project_id=$1 ORDER BY x.block NULLS LAST, x.floor DESC NULLS LAST, length(x.label), x.label`, [pid]);
    const counts = Object.fromEntries(STATUS_ORDER.map(s => [s, units.filter(x => x.status === s).length]));
    const blocks = new Map<string, Map<string, any[]>>(); const loose: any[] = [];
    for (const x of units) {
      if (x.floor === null || x.floor === undefined) { loose.push(x); continue; }
      const bk = x.block ?? '—'; if (!blocks.has(bk)) blocks.set(bk, new Map()); const fl = blocks.get(bk)!; const fk = String(x.floor); if (!fl.has(fk)) fl.set(fk, []); fl.get(fk)!.push(x);
    }
    const grid = [...blocks.entries()].map(([block, fl]) => ({ block, floors: [...fl.entries()].sort((a, b) => Number(b[0]) - Number(a[0])).map(([floor, list]) => ({ floor: Number(floor), units: list })), max_per_floor: Math.max(...[...fl.values()].map(l => l.length)) }));
    const value = price ? units.reduce((s, x) => s + (x.rate ?? 0), 0) : null;
    return { project: p, counts, total: units.length, value, grid, loose };
  }
}
