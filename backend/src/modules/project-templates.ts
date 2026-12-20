import { BadRequestException, Body, Controller, Get, NotFoundException, Param, Patch, Post } from '@nestjs/common';
import { Db, Q } from '../core/db';
import { Audit } from '../core/audit';
import { AuthUser, Perm, User } from '../core/auth';
import { idParam } from '../core/validate';
import { cleanCharge, computeCharges } from '../core/charge-engine';

/**
 * Project templates: a project's setup (charges, payment plans, amenities, Jantri basis, custom sections, About section titles,
 * document categories) saved once and used for new projects. Applying never overwrites – items with the same name are skipped.
 */
const VIEW = ['crm.inventory', 'crm.leads.all', 'org.manage', 'construction.view', 'crm.bookings'];
const EDIT = ['crm.inventory.manage', 'org.manage'];
export const PARTS = ['charges', 'plans', 'amenities', 'jantri', 'custom_sections', 'about_sections', 'doc_categories'] as const;

const ch = (name: string, calc: string, value: number, paid_to: string, extra: any = {}) => ({ name, calc, value, paid_to, base: 'agreement', collect: 'separate', ...extra });
const STD_GOVT = [ch('Stamp duty', 'formula', 0, 'government', { formula: 'max(agreement, jantri) * 4.9 / 100', grp: 'Government & taxes' }), ch('Registration fee', 'pct', 1, 'government', { grp: 'Government & taxes' })];
/** Ready-made starting points (no database row) – shown with the saved templates. */
export const BUILTIN: Record<string, any> = {
  'std-row-house': { name: 'Row house / villa scheme', crm_type: 'row_house', description: 'Jantri on construction area, GST 5%, stamp duty on higher of agreement / Jantri, DGVCL by size, maintenance with GST.', data: {
    jantri: { basis: 'construction', round: 1 },
    charges: [ch('GST', 'pct', 5, 'government', { grp: 'Government & taxes' }), ...STD_GOVT, ch('DGVCL meter & deposit', 'slab', 0, 'builder', { grp: 'Utility connections', slabs: [{ upto: 1200, amount: 25000, per: 'fixed' }, { upto: null, amount: 35000, per: 'fixed' }] }),
      ch('Maintenance deposit', 'per_sqft', 50, 'builder', { grp: 'Society & maintenance' }), ch('Advance maintenance (12 months)', 'per_sqft', 24, 'builder', { grp: 'Society & maintenance' }), ch('GST on maintenance', 'pct_of', 18, 'government', { of_charges: ['Advance maintenance (12 months)'], grp: 'Society & maintenance' }),
      ch('Legal & documentation', 'fixed', 15000, 'builder', { grp: 'Legal & documentation' })],
    plans: [{ name: '10:20:70 villa plan', stages: [{ name: 'Booking amount', pct: 10, when: 'booking' }, { name: 'Agreement', pct: 20, when: 'days', days: 30 }, { name: 'Plinth', pct: 20, when: 'stage' }, { name: 'Slab', pct: 30, when: 'stage' }, { name: 'Possession', pct: 20, when: 'stage' }] }],
    amenities: ['Club house', 'Garden', 'Temple', 'Children play area', '24×7 security', 'CCTV', 'Gated entry'].map(name => ({ name, status: 'planned' })),
    custom_sections: [{ title: 'Connections', fields: [{ label: 'Electricity', type: 'text' }, { label: 'Water source', type: 'text' }, { label: 'Gas pipeline', type: 'checkbox' }] }],
    about_sections: ['Lifestyle', 'Construction quality', 'Nearby'], doc_categories: ['Row house plans', 'Sale deeds'] } },
  'std-tower': { name: 'Apartment tower with shops', crm_type: 'mixed', description: 'Jantri on saleable area, GST 5% flats / 12% shops, floor rise, lift, parking optional.', data: {
    jantri: { basis: 'saleable', round: 1 },
    charges: [ch('GST (flats)', 'pct', 5, 'government', { applies_to: 'Flat', grp: 'Government & taxes' }), ch('GST (shops)', 'pct', 12, 'government', { applies_to: 'Shop', grp: 'Government & taxes' }), ...STD_GOVT,
      ch('Floor rise', 'formula', 0, 'builder', { formula: 'max(floor - 1, 0) * 25 * area', grp: 'Amenities & extras' }), ch('Lift charges', 'per_sqft', 40, 'builder', { grp: 'Amenities & extras' }),
      ch('Car parking (covered)', 'fixed', 150000, 'builder', { optional: true, grp: 'Amenities & extras' }), ch('Maintenance deposit', 'per_sqft', 50, 'builder', { grp: 'Society & maintenance' }), ch('Legal & documentation', 'fixed', 15000, 'builder', { grp: 'Legal & documentation' })],
    plans: [{ name: 'Construction linked (tower)', stages: [{ name: 'Booking amount', pct: 10, when: 'booking' }, { name: 'Agreement', pct: 10, when: 'days', days: 30 }, { name: 'Plinth', pct: 10, when: 'stage' }, { name: 'Slab', pct: 40, when: 'stage' }, { name: 'Brickwork', pct: 10, when: 'stage' }, { name: 'Possession', pct: 20, when: 'stage' }] }],
    amenities: ['Lift', 'Power backup', 'Fire safety', 'Covered parking', 'CCTV', '24×7 security'].map(name => ({ name, status: 'planned' })),
    custom_sections: [{ title: 'Society', fields: [{ label: 'Society name', type: 'text' }, { label: 'Monthly maintenance ₹', type: 'currency' }] }], about_sections: ['Floor plans', 'Shops'], doc_categories: ['Floor plans', 'Fire NOC'] } },
  'std-gp-flats': { name: 'Affordable flats – Gram Panchayat area (Sanjan pattern)', crm_type: 'apartment', description: 'Agreement value fixed per flat type. Extra ₹72,000 (Gram Panchayat, generator, gas, 1-year maintenance, meter) + stamp duty 4.9%, registration 1%, GST 1% and documentation.', data: {
    jantri: { basis: 'saleable', round: 1 },
    charges: [ch('Gram Panchayat charges', 'fixed', 10000, 'builder', { grp: 'Extra charges' }), ch('Generator', 'fixed', 15000, 'builder', { grp: 'Extra charges' }), ch('Gas connection charges', 'fixed', 10000, 'builder', { grp: 'Extra charges' }),
      ch('1 year maintenance', 'fixed', 12000, 'builder', { grp: 'Extra charges' }), ch('Electric meter (GEB) connection', 'fixed', 25000, 'builder', { grp: 'Extra charges' }),
      ch('Stamp duty', 'pct', 4.9, 'government', { grp: 'Government & documentation' }), ch('Registration fee', 'pct', 1, 'government', { grp: 'Government & documentation' }), ch('GST', 'pct', 1, 'government', { grp: 'Government & documentation' }),
      ch('Documentation charges', 'fixed', 15065, 'builder', { grp: 'Government & documentation' })],
    plans: [{ name: 'Booking 10% · agreement 20% · loan / balance 70%', stages: [{ name: 'Booking amount', pct: 10, when: 'booking' }, { name: 'Agreement', pct: 20, when: 'days', days: 30 }, { name: 'Balance / home loan', pct: 70, when: 'days', days: 90 }] }],
    amenities: [], custom_sections: [], about_sections: [], doc_categories: ['Agreements', 'Sale deeds'] } },
  'std-plots': { name: 'Plots / industrial park', crm_type: 'plot', description: 'Jantri on plot area, development charges per sq ft, no GST on land.', data: {
    jantri: { basis: 'plot', round: 1 },
    charges: [...STD_GOVT, ch('Development / infrastructure charges', 'per_sqft', 50, 'builder', { grp: 'Local body' }), ch('Legal & documentation', 'fixed', 15000, 'builder', { grp: 'Legal & documentation' })],
    plans: [{ name: '25:75 plot plan', stages: [{ name: 'Booking amount', pct: 25, when: 'booking' }, { name: 'Sale deed', pct: 75, when: 'days', days: 60 }] }],
    amenities: ['Internal roads', 'Street lights', 'Drainage', 'Water line'].map(name => ({ name, status: 'planned' })), custom_sections: [], about_sections: ['Connectivity'], doc_categories: ['NA order', 'Plot layout'] } },
};

/** Puts a template's data into a project. Existing items (same name) are kept. Returns what was added. */
export async function applyTemplate(c: Q, pid: number, data: any, parts: string[] = [...PARTS]) {
  const add: Record<string, number> = {}; const has = (k: string) => parts.includes(k) && data?.[k] !== undefined;
  if (has('charges')) {
    const list = (Array.isArray(data.charges) ? data.charges : []).slice(0, 40).map((x: any, i: number) => { try { return { ...x, ...cleanCharge(x, i) }; } catch (e: any) { throw new BadRequestException(`Template charge: ${e.message}`); } });
    try { computeCharges(list, { agreement: 2500000, jantri: 2500000, area: 1000, floor: 2 }); } catch (e: any) { throw new BadRequestException(e.message); }
    const start = Number((await c.query('SELECT COALESCE(max(sort),0)::int m FROM crm_project_charges WHERE project_id=$1', [pid])).rows[0].m);
    add.charges = 0;
    for (const [i, x] of list.entries()) {
      const r = await c.query(`INSERT INTO crm_project_charges(project_id, name, calc, value, paid_to, applies_to, optional, note, is_active, sort, grp, collect, base, of_charges, slabs, formula, gst_pct, min_amt, max_amt, round_to)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,true,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19) ON CONFLICT (project_id, name) DO NOTHING`,
        [pid, x.name, x.calc, x.value, ['builder', 'government', 'other'].includes(x.paid_to) ? x.paid_to : 'builder', x.applies_to ?? null, !!x.optional, x.note ?? null, start + i + 1, x.grp ?? null,
          ['separate', 'booking', 'agreement', 'possession'].includes(x.collect) ? x.collect : 'separate', x.base, x.of_charges, x.slabs ? JSON.stringify(x.slabs) : null, x.formula, x.gst_pct, x.min_amt, x.max_amt, x.round_to]);
      add.charges += r.rowCount ?? 0;
    }
  }
  if (has('plans')) { add.plans = 0;
    for (const pl of (Array.isArray(data.plans) ? data.plans : []).slice(0, 10)) {
      const st = (Array.isArray(pl?.stages) ? pl.stages : []).slice(0, 30).map((s: any) => ({ name: String(s?.name ?? '').slice(0, 80), pct: Number(s?.pct) || 0, when: ['booking', 'days', 'stage'].includes(s?.when) ? s.when : 'stage', ...(s?.when === 'days' ? { days: Number(s.days) || 30 } : {}) })).filter((s: any) => s.name);
      const name = String(pl?.name ?? '').trim().slice(0, 80); if (!name || !st.length) continue;
      if (Math.abs(st.reduce((a: number, s: any) => a + s.pct, 0) - 100) > 0.01) throw new BadRequestException(`Plan "${name}" must total 100%`);
      if ((await c.query('SELECT 1 FROM crm_payment_plans WHERE COALESCE(project_id,0)=$1 AND lower(name)=lower($2)', [pid, name])).rowCount) continue;
      await c.query('INSERT INTO crm_payment_plans(name, stages, project_id) VALUES ($1,$2,$3)', [name, JSON.stringify(st), pid]); add.plans++;
    } }
  const p = (await c.query('SELECT profile, sale_info FROM projects WHERE id=$1 FOR UPDATE', [pid])).rows[0]; const prof = p.profile ?? {}; const sale = p.sale_info ?? {};
  if (has('amenities')) { const cur: any[] = sale.amenities ?? []; const names = new Set(cur.map((a: any) => String(typeof a === 'string' ? a : a.name).toLowerCase()));
    const nw = (data.amenities ?? []).map((a: any) => typeof a === 'string' ? { name: a, status: 'planned' } : { name: String(a.name), status: a.status ?? 'planned' }).filter((a: any) => a.name && !names.has(a.name.toLowerCase()));
    sale.amenities = [...cur, ...nw].slice(0, 80); add.amenities = nw.length; }
  if (has('jantri') && data.jantri) { prof.jantri = { ...(data.jantri ?? {}), ...(prof.jantri ?? {}), basis: prof.jantri?.basis ?? data.jantri.basis }; add.jantri = 1; }
  if (has('custom_sections')) { const cur: any[] = prof.custom_sections ?? []; const t = new Set(cur.map((x: any) => String(x.title).toLowerCase()));
    const nw = (data.custom_sections ?? []).filter((x: any) => x?.title && !t.has(String(x.title).toLowerCase())).map((x: any) => ({ title: String(x.title).slice(0, 80), fields: (x.fields ?? []).slice(0, 40).map((f: any) => ({ label: String(f.label ?? '').slice(0, 80), type: f.type ?? 'text', options: f.options, value: '' })) }));
    prof.custom_sections = [...cur, ...nw]; add.custom_sections = nw.length; }
  if (has('about_sections')) { const ab = prof.about ?? {}; const cur: any[] = ab.sections ?? []; const t = new Set(cur.map((x: any) => String(x.title).toLowerCase()));
    const nw = (data.about_sections ?? []).map((x: any) => String(typeof x === 'string' ? x : x.title)).filter((x: string) => x && !t.has(x.toLowerCase())).map((title: string) => ({ title, body: '', published: false }));
    prof.about = { ...ab, sections: [...cur, ...nw] }; add.about_sections = nw.length; }
  if (has('doc_categories')) { const cur: string[] = prof.doc_categories ?? []; const nw = (data.doc_categories ?? []).map(String).filter((x: string) => x && !cur.includes(x)); prof.doc_categories = [...cur, ...nw].slice(0, 60); add.doc_categories = nw.length; }
  await c.query('UPDATE projects SET profile=$2, sale_info=$3 WHERE id=$1', [pid, JSON.stringify(prof), JSON.stringify(sale)]);
  return add;
}

/** Reads a project's setup as template data. */
async function snapshot(c: Q, pid: number, parts: string[]) {
  const p = (await c.query('SELECT * FROM projects WHERE id=$1', [pid])).rows[0]; if (!p) throw new NotFoundException('Project not found'); const d: any = {};
  if (parts.includes('charges')) d.charges = (await c.query(`SELECT name, calc, value::float, paid_to, applies_to, optional, note, grp, collect, base, of_charges, slabs, formula, gst_pct::float, min_amt::float, max_amt::float, round_to FROM crm_project_charges WHERE project_id=$1 AND is_active ORDER BY sort, id`, [pid])).rows;
  if (parts.includes('plans')) d.plans = (await c.query('SELECT name, stages FROM crm_payment_plans WHERE project_id=$1 AND is_active ORDER BY id', [pid])).rows;
  if (parts.includes('amenities')) d.amenities = (p.sale_info?.amenities ?? []).map((a: any) => typeof a === 'string' ? { name: a, status: 'planned' } : { name: a.name, status: 'planned' });
  if (parts.includes('jantri')) d.jantri = { basis: p.profile?.jantri?.basis ?? null, rate: p.profile?.jantri?.rate ?? null, round: p.profile?.jantri?.round ?? 1 };
  if (parts.includes('custom_sections')) d.custom_sections = (p.profile?.custom_sections ?? []).map((s: any) => ({ title: s.title, fields: (s.fields ?? []).map((f: any) => ({ label: f.label, type: f.type, options: f.options })) }));
  if (parts.includes('about_sections')) d.about_sections = (p.profile?.about?.sections ?? []).map((s: any) => s.title);
  if (parts.includes('doc_categories')) d.doc_categories = [...new Set([...(p.profile?.doc_categories ?? []), ...(await c.query('SELECT DISTINCT category FROM project_docs WHERE project_id=$1', [pid]).then(r => r.rows.map((x: any) => x.category)).catch(() => []))])];
  return { p, d };
}
const partsOf = (x: any) => { const a = Array.isArray(x) ? x.filter((k: any) => (PARTS as readonly string[]).includes(k)) : [...PARTS]; if (!a.length) throw new BadRequestException('Choose at least one part'); return a; };
const summary = (d: any) => ({ charges: d.charges?.length ?? 0, plans: d.plans?.length ?? 0, amenities: d.amenities?.length ?? 0, custom_sections: d.custom_sections?.length ?? 0, about_sections: d.about_sections?.length ?? 0, doc_categories: d.doc_categories?.length ?? 0, jantri: d.jantri?.basis ?? null });

@Controller()
export class ProjectTemplatesController {
  constructor(private db: Db, private audit: Audit) {}
  @Perm(...VIEW) @Get('project-templates') async list() {
    const saved = await this.db.q(`SELECT t.id, t.name, t.crm_type, t.description, t.data, t.created_at, t.updated_at, sp.name source_project, COALESCE(NULLIF(trim(e.first_name || ' ' || COALESCE(e.last_name,'')),''), us.email) by_name,
      (SELECT count(*)::int FROM projects x WHERE x.template_id=t.id) used FROM project_templates t LEFT JOIN projects sp ON sp.id=t.source_project_id LEFT JOIN users us ON us.id=t.created_by LEFT JOIN employees e ON e.id=us.employee_id WHERE t.is_active ORDER BY t.name`);
    return [...Object.entries(BUILTIN).map(([key, t]) => ({ key, builtin: true, name: t.name, crm_type: t.crm_type, description: t.description, summary: summary(t.data), data: t.data })),
      ...saved.map((t: any) => ({ ...t, key: `t${t.id}`, builtin: false, summary: summary(t.data) }))];
  }
  /** Save a project's setup as a template. */
  @Perm(...EDIT) @Post('project-templates') async create(@Body() b: any, @User() u: AuthUser) {
    const name = String(b?.name ?? '').trim().slice(0, 80); if (!name) throw new BadRequestException('Template name is required');
    if (await this.db.one('SELECT 1 FROM project_templates WHERE is_active AND lower(name)=lower($1)', [name]) || Object.values(BUILTIN).some(t => t.name.toLowerCase() === name.toLowerCase())) throw new BadRequestException(`A template named "${name}" already exists`);
    const parts = partsOf(b?.parts); const { p, d } = await snapshot(this.db.pool, idParam(String(b?.project_id)), parts);
    const t = await this.db.one('INSERT INTO project_templates(name, crm_type, description, data, source_project_id, created_by) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *', [name, p.crm_type, b?.description ? String(b.description).slice(0, 300) : null, JSON.stringify(d), p.id, u.userId]);
    await this.audit.log(u, 'project_template.create', 'project_template', t.id, null, { name, from: p.id, ...summary(d) }); return { ...t, summary: summary(d) };
  }
  @Perm(...EDIT) @Patch('project-templates/:id') async update(@Param('id') id: string, @Body() b: any, @User() u: AuthUser) {
    const t = await this.db.one('SELECT * FROM project_templates WHERE id=$1 AND is_active', [idParam(id)]); if (!t) throw new NotFoundException('Template not found');
    const name = b?.name !== undefined ? String(b.name).trim().slice(0, 80) : t.name; if (!name) throw new BadRequestException('Template name is required');
    if (name.toLowerCase() !== t.name.toLowerCase() && await this.db.one('SELECT 1 FROM project_templates WHERE is_active AND lower(name)=lower($1)', [name])) throw new BadRequestException(`A template named "${name}" already exists`);
    let data = t.data; if (b?.refresh_from_project && t.source_project_id) data = (await snapshot(this.db.pool, t.source_project_id, partsOf(b?.parts))).d;
    const r = await this.db.one('UPDATE project_templates SET name=$2, description=$3, data=$4, updated_at=now() WHERE id=$1 RETURNING *', [t.id, name, b?.description !== undefined ? (b.description ? String(b.description).slice(0, 300) : null) : t.description, JSON.stringify(data)]);
    await this.audit.log(u, 'project_template.update', 'project_template', t.id); return { ...r, summary: summary(r.data) };
  }
  @Perm(...EDIT) @Post('project-templates/:id/remove') async remove(@Param('id') id: string, @User() u: AuthUser) {
    const r = await this.db.one('UPDATE project_templates SET is_active=false WHERE id=$1 AND is_active RETURNING id', [idParam(id)]); if (!r) throw new NotFoundException('Template not found');
    await this.audit.log(u, 'project_template.remove', 'project_template', r.id); return { ok: true };
  }
  /** Apply a template to an existing project (adds what is missing). */
  @Perm(...EDIT) @Post('projects-hub/:id/apply-template') async apply(@Param('id') id: string, @Body() b: any, @User() u: AuthUser) {
    const pid = idParam(id); if (!await this.db.one('SELECT 1 FROM projects WHERE id=$1', [pid])) throw new NotFoundException('Project not found');
    const t = await templateData(this.db, b?.template); const parts = partsOf(b?.parts);
    const added = await this.db.tx(async c => { const a = await applyTemplate(c, pid, t.data, parts); if (t.id) await c.query('UPDATE projects SET template_id=COALESCE(template_id,$2) WHERE id=$1', [pid, t.id]); return a; });
    await this.audit.log(u, 'project.apply_template', 'project', pid, null, { template: t.name, added }); return { template: t.name, added };
  }
}
/** "std-row-house" (built-in) or "t12" / 12 (saved). */
export async function templateData(db: Db, key: any): Promise<{ id: number | null; name: string; data: any; crm_type: string | null }> {
  const k = String(key ?? '').trim(); if (!k) throw new BadRequestException('Choose a template');
  if (BUILTIN[k]) return { id: null, name: BUILTIN[k].name, data: BUILTIN[k].data, crm_type: BUILTIN[k].crm_type };
  const id = Number(k.replace(/^t/, '')); if (!Number.isInteger(id) || id <= 0) throw new BadRequestException('Unknown template');
  const t = await db.one('SELECT * FROM project_templates WHERE id=$1 AND is_active', [id]); if (!t) throw new NotFoundException('Template not found');
  return { id: t.id, name: t.name, data: t.data, crm_type: t.crm_type };
}
