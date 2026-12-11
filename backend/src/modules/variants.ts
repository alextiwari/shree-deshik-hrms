import { BadRequestException, Body, Controller, ForbiddenException, Get, NotFoundException, Param, Post, Put, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import fs from 'node:fs';
import path from 'node:path';
import { Db, Q } from '../core/db';
import { Audit } from '../core/audit';
import { Files } from '../core/files';
import { config } from '../core/config';
import { AuthUser, Perm, User, can } from '../core/auth';
import { idParam, pick } from '../core/validate';
import { ShreeAi } from './shree-ai';
import { unitHist } from './inventory';

/**
 * Unit variants (1BHK / 2BHK / 3BHK / shop / plot sizes …) per project, and "read the brochure":
 *  • variants: name, category, type, carpet / saleable / plot area, base price or ₹/sq ft, planned count; units link to a variant (counts & price by variant)
 *  • brochure: the PDF is read by Shree (Gemini) → project details, amenities, variants and the building / villa layout come back as a preview;
 *    nothing is saved until the user checks it and presses Apply. Apply fills the project, the variants, the 3D tower plan and (optionally) creates the units.
 */
const CATS = ['Flat', 'Shop', 'Office', 'Row house', 'Villa', 'Plot', 'Industrial plot', 'Shed', 'Other'];
const n = (v: any) => { const x = Number(String(v ?? '').replace(/[^\d.]/g, '')); return x > 0 && x < 1e8 ? Math.round(x * 100) / 100 : null; };
const s = (v: any, max = 120) => v == null || v === '' ? null : String(v).trim().slice(0, max) || null;

@Controller()
export class VariantsController {
  constructor(private db: Db, private audit: Audit, private files: Files, private ai: ShreeAi) {}
  private async project(id: any) { const p = await this.db.one('SELECT * FROM projects WHERE id=$1', [Number(id)]); if (!p) throw new NotFoundException('Project not found'); return p; }

  // ---------------------------------------------------------------- variants
  @Get('crm/projects/:id/variants') async list(@Param('id') id: string, @User() u: AuthUser) {
    if (!['crm.inventory', 'crm.inventory.manage', 'crm.leads.own', 'crm.leads.all'].some(p => can(u, p))) throw new ForbiddenException();
    return this.db.q(`SELECT v.*, v.carpet_sqft::float, v.saleable_sqft::float, v.area_sqft::float, v.base_price::float, v.rate_per_sqft::float,
        count(x.id)::int units, count(x.id) FILTER (WHERE x.status='available')::int available, count(x.id) FILTER (WHERE x.status='hold')::int hold,
        count(x.id) FILTER (WHERE x.status IN ('booked','sold'))::int sold, min(x.rate)::float price_from, max(x.rate)::float price_to
      FROM crm_variants v LEFT JOIN crm_units x ON x.variant_id=v.id WHERE v.project_id=$1 GROUP BY v.id ORDER BY v.sort, v.name`, [idParam(id)]);
  }
  private cleanVariant(b: any) {
    const d = pick(b, { id: 'int', name: { type: 'string', required: true, max: 60 }, category: { type: 'string', enum: CATS }, config: { type: 'string', max: 60 }, carpet_sqft: { type: 'number', min: 0 }, saleable_sqft: { type: 'number', min: 0 },
      area_sqft: { type: 'number', min: 0 }, base_price: { type: 'money', min: 0 }, rate_per_sqft: { type: 'money', min: 0 }, planned_units: { type: 'int', min: 0, max: 100000 }, description: 'text' });
    d.name = String(d.name).trim(); if (!d.name) throw new BadRequestException('Variant name is required'); return d;
  }
  private async upsert(c: Q, pid: number, vs: any[], removeOthers: boolean) {
    const names = new Set<string>(); for (const v of vs) { const k = v.name.toLowerCase(); if (names.has(k)) throw new BadRequestException(`Variant "${v.name}" is written twice`); names.add(k); }
    const keep: number[] = [];
    for (const [i, v] of vs.entries()) {
      const cols = ['name', 'category', 'config', 'carpet_sqft', 'saleable_sqft', 'area_sqft', 'base_price', 'rate_per_sqft', 'planned_units', 'description'];
      const ex = v.id ? (await c.query('SELECT id FROM crm_variants WHERE id=$1 AND project_id=$2', [v.id, pid])).rows[0] : (await c.query('SELECT id FROM crm_variants WHERE project_id=$1 AND lower(name)=lower($2)', [pid, v.name])).rows[0];
      if (ex) { await c.query(`UPDATE crm_variants SET ${cols.map((k, j) => `${k}=$${j + 2}`).join(',')}, sort=$${cols.length + 2} WHERE id=$1`, [ex.id, ...cols.map(k => v[k] ?? null), i]); keep.push(ex.id); }
      else keep.push((await c.query(`INSERT INTO crm_variants(project_id, ${cols.join(',')}, sort) VALUES ($1, ${cols.map((_, j) => `$${j + 2}`).join(',')}, $${cols.length + 2}) RETURNING id`, [pid, ...cols.map(k => v[k] ?? null), i])).rows[0].id);
    }
    if (removeOthers) {
      const gone = (await c.query('SELECT v.id, v.name, (SELECT count(*)::int FROM crm_units x WHERE x.variant_id=v.id) n FROM crm_variants v WHERE v.project_id=$1 AND NOT (v.id = ANY($2::int[]))', [pid, keep])).rows;
      for (const g of gone) { if (g.n) throw new BadRequestException(`Variant "${g.name}" has ${g.n} units – move them to another variant before removing it`); await c.query('DELETE FROM crm_variants WHERE id=$1', [g.id]); }
    }
    return keep;
  }
  @Perm('crm.inventory.manage') @Put('crm/projects/:id/variants') async save(@Param('id') id: string, @Body() b: any, @User() u: AuthUser) {
    const p = await this.project(idParam(id)); if (!Array.isArray(b?.variants) || b.variants.length > 60) throw new BadRequestException('Send the variants');
    const vs = b.variants.map((v: any) => this.cleanVariant(v)); const before = await this.list(String(p.id), u);
    await this.db.tx(c => this.upsert(c, p.id, vs, true)); await this.audit.log(u, 'update', 'crm_variants', p.id, before, vs); return this.list(String(p.id), u);
  }
  /** Link units to variants by their type (e.g. "2 BHK" → variant 2BHK) and fill empty areas from the variant. */
  @Perm('crm.inventory.manage') @Post('crm/projects/:id/variants/link') async link(@Param('id') id: string, @Body() b: any, @User() u: AuthUser) {
    const p = await this.project(idParam(id)); const fill = b?.fill_areas !== false;
    const vs = await this.db.q('SELECT * FROM crm_variants WHERE project_id=$1', [p.id]); if (!vs.length) throw new BadRequestException('Add variants first');
    const norm = (t: any) => String(t ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
    let linked = 0; const unmatched: string[] = [];
    await this.db.tx(async c => {
      const units = (await c.query('SELECT * FROM crm_units WHERE project_id=$1 AND variant_id IS NULL', [p.id])).rows;
      for (const x of units) {
        const v = vs.find((v: any) => norm(v.name) === norm(x.config)) ?? vs.find((v: any) => v.config && norm(v.config) === norm(x.config) && (!v.category || !x.category || v.category === x.category)) ?? (vs.length === 1 ? vs[0] : null);
        if (!v) { unmatched.push(x.label); continue; }
        const set: any = { variant_id: v.id }; if (fill) for (const k of ['carpet_sqft', 'saleable_sqft', 'area_sqft', 'category', 'config']) if (x[k] == null && v[k] != null) set[k] = v[k];
        const k = Object.keys(set); await c.query(`UPDATE crm_units SET ${k.map((y, i) => `"${y}"=$${i + 2}`).join(',')}, updated_at=now() WHERE id=$1`, [x.id, ...k.map(y => set[y])]); linked++;
        await unitHist(c, [{ unit_id: x.id, project_id: p.id, label: x.label, action: 'update', old: {}, new: { variant: v.name, ...Object.fromEntries(k.filter(y => y !== 'variant_id').map(y => [y, set[y]])) }, reason: 'Linked to variant', by: u.userId }]);
      }
    });
    return { linked, unmatched };
  }

  // ---------------------------------------------------------------- brochure → preview
  @Perm('crm.inventory.manage') @Post('crm/projects/:id/brochure/read') @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 20 << 20 } }))
  async read(@Param('id') id: string, @UploadedFile() file: any, @User() u: AuthUser) {
    const p = await this.project(idParam(id)); const ai = await this.ai.ready();
    if (!ai) throw new BadRequestException('Shree (Gemini) is not switched on or today\'s limit is used – Settings → Shree (Gemini)');
    let buf: Buffer, fileId: string | null = null, mime = 'application/pdf';
    if (file) { const f = await this.files.save(file, 'project', null, u); fileId = f.id; buf = file.buffer; mime = f.mime_type; if (!p.brochure_file_id && mime === 'application/pdf') await this.db.q('UPDATE projects SET brochure_file_id=$2 WHERE id=$1', [p.id, f.id]); }
    else if (p.brochure_file_id) { const f = await this.db.one('SELECT * FROM files WHERE id=$1', [p.brochure_file_id]); fileId = f.id; mime = f.mime_type; buf = fs.readFileSync(path.join(config.storageDir, f.stored_name)); }
    else throw new BadRequestException('Upload the brochure PDF');
    if (buf.length > 18 << 20) throw new BadRequestException('Brochure is bigger than 18 MB – compress it (e.g. ilovepdf.com) and try again');
    const system = 'You read Indian real-estate project brochures and return facts as JSON. Use ONLY what is printed in the brochure; use null when a value is not printed. Never guess prices, never invent units. Areas in square feet (convert sq.m × 10.764). Return JSON only.';
    const prompt = `Read this brochure of the project "${p.name}". Return JSON exactly in this shape:
{"project":{"name":str|null,"location":str|null,"address":str|null,"rera_no":str|null,"developer":str|null,"architect":str|null,"possession":str|null,"land_area":str|null,"description":str|null},
 "amenities":[str],
 "variants":[{"name":"short name e.g. 2BHK-A","category":"Flat|Shop|Office|Row house|Villa|Plot|Industrial plot|Shed|Other","config":"e.g. 2 BHK","carpet_sqft":num|null,"saleable_sqft":num|null,"area_sqft":num|null,"count":num|null,"per_floor":num|null,"description":str|null}],
 "layout":{"kind":"tower|rowhouse|plot|mixed","towers":[{"name":str,"floors":num|null,"from_floor":num|null}],"shop_floors":num|null,"total_units":num|null,"notes":str|null},
 "notes":[str]}
"per_floor" = how many units of that variant are on one typical floor (towers only). "notes" = anything unclear the user must check.`;
    let raw = ''; try { raw = await this.ai.callFile(ai.key, ai.model, system, prompt, buf, mime); } catch (e: any) { throw new BadRequestException(`Could not read the brochure: ${e.message}`); }
    await this.db.q(`INSERT INTO assistant_log(user_id, question, intent, reply) VALUES ($1,$2,'ai.brochure','')`, [u.userId, `brochure ${p.name}`]).catch(() => null);
    let j: any; try { j = JSON.parse(raw.replace(/^```json\s*|```$/g, '')); } catch { throw new BadRequestException('The brochure could not be understood – try a clearer PDF'); }
    const out = this.cleanRead(j);
    const r = await this.db.one('INSERT INTO crm_brochure_reads(project_id, file_id, result, by_user) VALUES ($1,$2,$3,$4) RETURNING id', [p.id, fileId, JSON.stringify(out), u.userId]);
    await this.audit.log(u, 'crm.brochure.read', 'projects', p.id, null, { read_id: r.id, variants: out.variants.length });
    return { read_id: r.id, ...out };
  }
  private cleanRead(j: any): any {
    const pr = j?.project ?? {}; const lay = j?.layout ?? {};
    return {
      project: { name: s(pr.name), location: s(pr.location), address: s(pr.address, 300), rera_no: s(pr.rera_no, 60), developer: s(pr.developer), architect: s(pr.architect), possession: s(pr.possession, 60), land_area: s(pr.land_area, 60), description: s(pr.description, 1000) },
      amenities: (Array.isArray(j?.amenities) ? j.amenities : []).map((a: any) => s(a, 60)).filter(Boolean).slice(0, 60),
      variants: (Array.isArray(j?.variants) ? j.variants : []).slice(0, 40).map((v: any, i: number) => ({ name: s(v.name, 60) ?? `Type ${i + 1}`, category: CATS.find(c => c.toLowerCase() === String(v.category ?? '').toLowerCase()) ?? 'Flat', config: s(v.config, 60),
        carpet_sqft: n(v.carpet_sqft), saleable_sqft: n(v.saleable_sqft), area_sqft: n(v.area_sqft), count: n(v.count), per_floor: n(v.per_floor), description: s(v.description, 300) })),
      layout: { kind: ['tower', 'rowhouse', 'plot', 'mixed'].includes(lay.kind) ? lay.kind : 'tower', towers: (Array.isArray(lay.towers) ? lay.towers : []).slice(0, 20).map((t: any, i: number) => ({ name: s(t.name, 20) ?? String.fromCharCode(65 + i), floors: n(t.floors), from_floor: n(t.from_floor) ?? 1 })),
        shop_floors: n(lay.shop_floors), total_units: n(lay.total_units), notes: s(lay.notes, 500) },
      notes: (Array.isArray(j?.notes) ? j.notes : []).map((x: any) => s(x, 300)).filter(Boolean).slice(0, 20),
    };
  }

  // ---------------------------------------------------------------- apply (after the user checked / edited the preview)
  /** Units for a layout: towers = block-floor-position (A-101…), villas / plots = prefix + running number. Existing unit numbers are skipped. */
  private plan(layout: any, variants: any[]) {
    const units: any[] = [];
    if (layout.kind === 'tower' || layout.kind === 'mixed') {
      const flats = variants.filter(v => v.per_floor && !['Shop', 'Office', 'Plot', 'Row house', 'Villa'].includes(v.category));
      const shops = variants.filter(v => ['Shop', 'Office'].includes(v.category) && v.count);
      const towers = layout.towers?.length ? layout.towers : [{ name: '', floors: null, from_floor: 1 }];
      for (const t of towers) {
        const pre = t.name && towers.length > 1 ? `${t.name}-` : t.name ? `${t.name}-` : ''; const from = Math.max(1, Number(t.from_floor) || 1), to = Number(t.floors) || 0;
        for (let f = from; f <= to && f < 200; f++) { let pos = 0; for (const v of flats) for (let k = 0; k < Number(v.per_floor); k++) { pos++; units.push({ label: `${pre}${f * 100 + pos}`, floor: f, block: t.name || null, variant: v.name }); } }
        for (const v of shops) { const per = Math.ceil(Number(v.count) / Math.max(1, towers.length)); for (let k = 1; k <= per; k++) units.push({ label: `${pre}Shop ${k}`, floor: 0, block: t.name || null, variant: v.name }); }
      }
    } else {
      let i = 0; for (const v of variants) { const pre = layout.kind === 'plot' || v.category === 'Plot' ? 'P-' : ''; for (let k = 0; k < (Number(v.count) || 0) && units.length < 2000; k++) { i++; units.push({ label: `${pre}${i}`, floor: null, block: null, variant: v.name }); } }
    }
    return units.slice(0, 3000);
  }
  @Perm('crm.inventory.manage') @Post('crm/projects/:id/brochure/apply') async apply(@Param('id') id: string, @Body() b: any, @User() u: AuthUser) {
    const p = await this.project(idParam(id)); const dry = b?.dry_run !== false; const make = b?.create_units !== false;
    const data = this.cleanRead(b ?? {}); const variants: any[] = data.variants.map((v: any) => ({ ...this.cleanVariant({ ...v, planned_units: v.count ?? undefined }), per_floor: v.per_floor, count: v.count }));
    const planned = make ? this.plan(data.layout, variants) : [];
    const existing = new Set((await this.db.q('SELECT lower(label) l FROM crm_units WHERE project_id=$1 UNION SELECT lower(label) FROM crm_units_bin WHERE project_id=$1', [p.id])).map((r: any) => r.l));
    const fresh = planned.filter(x => !existing.has(x.label.toLowerCase())); const skipped = planned.length - fresh.length;
    const byVariant: Record<string, number> = {}; for (const x of fresh) byVariant[x.variant] = (byVariant[x.variant] ?? 0) + 1;
    if (dry) return { dry_run: true, will_create: fresh.length, skipped_existing: skipped, by_variant: byVariant, sample: fresh.slice(0, 30).map(x => x.label), floors: Math.max(0, ...fresh.map(x => x.floor ?? 0)) };
    await this.db.tx(async c => {
      const pr = data.project; const info = { ...(p.sale_info ?? {}) };
      for (const k of ['address', 'developer', 'architect', 'possession', 'land_area', 'description'] as const) if (pr[k]) info[k] = pr[k];
      if (pr.rera_no) info.rera = pr.rera_no; if (data.amenities.length) info.amenities = data.amenities;
      await c.query('UPDATE projects SET sale_info=$2, location=COALESCE($3, location), rera_no=COALESCE($4, rera_no), for_sale=true WHERE id=$1', [p.id, JSON.stringify(info), pr.location, pr.rera_no]);
      const ids = await this.upsert(c, p.id, variants, false); const vid = new Map(variants.map((v: any, i: number) => [v.name, ids[i]]));
      if (data.layout.kind === 'tower' || data.layout.kind === 'mixed') { const floors = Math.max(0, ...fresh.map(x => x.floor ?? 0), ...data.layout.towers.map((t: any) => Number(t.floors) || 0));
        await c.query(`UPDATE projects SET site_plan = COALESCE(site_plan,'{}'::jsonb) || $2::jsonb WHERE id=$1`, [p.id, JSON.stringify({ kind: 'tower', floors: floors + 1, towers: data.layout.towers, amenities: data.amenities.map((a: any) => ({ name: a })), source: 'Read from brochure' })]); }
      for (const x of fresh) {
        const v = variants.find((y: any) => y.name === x.variant)!;
        const r = (await c.query(`INSERT INTO crm_units(project_id, label, floor, block, category, config, carpet_sqft, saleable_sqft, area_sqft, variant_id, status) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'available') RETURNING id`,
          [p.id, x.label, x.floor, x.block, v.category ?? null, v.config ?? v.name, v.carpet_sqft ?? null, v.saleable_sqft ?? null, v.area_sqft ?? v.saleable_sqft ?? v.carpet_sqft ?? null, vid.get(v.name)])).rows[0];
        await unitHist(c, [{ unit_id: r.id, project_id: p.id, label: x.label, action: 'add', new: { variant: v.name, floor: x.floor }, reason: 'Created from brochure', by: u.userId }]);
      }
      if (b?.read_id) await c.query('UPDATE crm_brochure_reads SET applied_at=now() WHERE id=$1 AND project_id=$2', [Number(b.read_id), p.id]);
      await this.audit.log(u, 'crm.brochure.apply', 'projects', p.id, null, { variants: variants.length, units: fresh.length }, c);
    });
    return { dry_run: false, created: fresh.length, skipped_existing: skipped, variants: variants.length };
  }
}
