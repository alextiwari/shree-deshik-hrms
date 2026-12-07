import { BadRequestException, Body, Controller, Get, NotFoundException, Param, Post, Put, Res, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Db } from '../core/db';
import { Audit } from '../core/audit';
import { Files } from '../core/files';
import { AuthUser, Perm, Public, User, can } from '../core/auth';
import { priceChange } from './crm-lib';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { config } from '../core/config';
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
    if (!col && b?.kind !== 'extra') throw new BadRequestException('kind must be logo, cover, plan, brochure or extra');
    if (!file) throw new BadRequestException('Choose a file');
    if (b.kind !== 'brochure' && b.kind !== 'extra' && file.mimetype === 'application/pdf') throw new BadRequestException('Upload an image (JPG / PNG) for the logo, photo or plan');
    const f = await this.files.save(file, 'project', null, u);
    if (col) await this.db.q(`UPDATE projects SET ${col}=$2 WHERE id=$1`, [p.id, f.id]);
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
        const cur = (await c.query('SELECT id, rate FROM crm_units WHERE project_id=$1 AND lower(label)=lower($2)', [p.id, r.label])).rows[0];
        let reqRate: any = null; if (r.rate !== undefined && !can(u, 'crm.price.approve') && Number(r.rate) !== Number(cur?.rate ?? NaN)) { reqRate = r.rate; delete r.rate; }
        const ks = COLS.filter(k => (r as any)[k] !== undefined); const vs = ks.map(k => k === 'shape' ? ((r as any)[k] ? JSON.stringify((r as any)[k]) : null) : (r as any)[k]);
        if (cur) { if (ks.length) { await c.query(`UPDATE crm_units SET ${ks.map((k, i) => `"${k}"=$${i + 2}`).join(',')}, updated_at=now() WHERE id=$1`, [cur.id, ...vs]); updated++; } }
        else { await c.query(`INSERT INTO crm_units(project_id, label${ks.map(k => `,"${k}"`).join('')}) VALUES ($1,$2${ks.map((_, i) => `,$${i + 3}`).join('')})`, [p.id, r.label, ...vs]); added++; }
        if (reqRate != null) { const id2 = cur?.id ?? (await c.query('SELECT id FROM crm_units WHERE project_id=$1 AND lower(label)=lower($2)', [p.id, r.label])).rows[0].id; await priceChange(c, u, id2, cur?.rate ?? null, reqRate, 'Site plan / units'); }
      }
      await c.query('UPDATE projects SET for_sale=true WHERE id=$1', [p.id]);
      await this.audit.log(u, 'crm.plan.units', 'project', p.id, null, { added, updated }, c);
      return { added, updated };
    });
  }
}


/* ------------------------------------------------------------------ WhatsApp kit: what sales staff send to a customer in one tap */
export const WA_KEY = 'crm_wa_kit';
export const WA_DEFAULT = 'Namaste {name} ji 🙏\nMain {agent}, Shree Deshik Infra se. Aapne {project} ke baare mein poocha tha – details neeche hain:';
/** Permanent link for a project file (brochure, layout, photo, price list) that a customer can open without logging in. */
export function shareToken(fileId: string) { return fileId + '.' + crypto.createHmac('sha256', config.jwtSecret).update('wa-share:' + fileId).digest('base64url').slice(0, 22); }
export function shareBase(req: any) { return config.publicBaseUrl || (req ? `${req.protocol}://${req.get?.('host') ?? req.headers?.host}` : ''); }
type Kit = { message?: string; projects?: Record<string, { message?: string; brochure?: boolean; plan?: boolean; cover?: boolean; location?: boolean; links?: { label: string; url: string }[]; files?: { label: string; file_id: string }[]; note?: string }> };
export async function waKit(db: Db): Promise<Kit> { return (await db.one(`SELECT value FROM system_settings WHERE key=$1`, [WA_KEY]))?.value ?? {}; }
/** Ready-to-send pieces for one project. */
export async function waItems(db: Db, projectId: number | null, req: any) {
  const kit = await waKit(db); const base = shareBase(req) + '/api/public/crm/f/';
  if (!projectId) return { message: kit.message || WA_DEFAULT, items: [] as any[] };
  const p = await db.one(`SELECT id, name, location, brochure_file_id, plan_file_id, cover_file_id, sale_info FROM projects WHERE id=$1`, [projectId]);
  if (!p) return { message: kit.message || WA_DEFAULT, items: [] };
  const c = kit.projects?.[String(p.id)] ?? { brochure: true, plan: true, cover: false, location: true };
  const items: { key: string; label: string; text: string; checked: boolean }[] = [];
  if (c.brochure !== false && p.brochure_file_id) items.push({ key: 'brochure', label: 'Brochure', text: `📄 Brochure: ${base}${shareToken(p.brochure_file_id)}`, checked: true });
  if (c.plan !== false && p.plan_file_id) items.push({ key: 'plan', label: 'Layout plan', text: `🗺 Layout plan: ${base}${shareToken(p.plan_file_id)}`, checked: false });
  if (c.cover && p.cover_file_id) items.push({ key: 'cover', label: 'Project photo', text: `🏡 Photo: ${base}${shareToken(p.cover_file_id)}`, checked: false });
  for (const [i, f] of (c.files ?? []).entries()) items.push({ key: 'f' + i, label: f.label, text: `📎 ${f.label}: ${base}${shareToken(f.file_id)}`, checked: false });
  const addr = p.sale_info?.address || p.location;
  if (c.location !== false && addr) items.push({ key: 'location', label: 'Location', text: `📍 Location: ${/^https?:\/\//.test(p.location ?? '') ? p.location : 'https://maps.google.com/?q=' + encodeURIComponent(addr)}`, checked: true });
  for (const [i, l] of (c.links ?? []).entries()) items.push({ key: 'l' + i, label: l.label, text: `🔗 ${l.label}: ${l.url}`, checked: false });
  if (c.note) items.push({ key: 'note', label: 'Note', text: c.note, checked: false });
  return { message: c.message || kit.message || WA_DEFAULT, items };
}
async function kitFileIds(db: Db) { const k = await waKit(db); return new Set(Object.values(k.projects ?? {}).flatMap(p => (p.files ?? []).map(f => f.file_id))); }

@Controller()
export class WaKitController {
  constructor(private db: Db, private audit: Audit) {}
  @Perm('crm.inventory.manage', 'settings.manage', 'crm.leads.all') @Get('crm/wa-kit') async get() {
    const projects = await this.db.q(`SELECT id, name, location, brochure_file_id, plan_file_id, cover_file_id FROM projects WHERE for_sale ORDER BY name`);
    return { kit: await waKit(this.db), default_message: WA_DEFAULT, projects };
  }
  @Perm('crm.inventory.manage', 'settings.manage', 'crm.leads.all') @Put('crm/wa-kit') async put(@Body() b: any, @User() u: AuthUser) {
    const kit: Kit = { message: typeof b?.message === 'string' ? b.message.slice(0, 1500) : undefined, projects: {} };
    for (const [pid, c] of Object.entries<any>(b?.projects ?? {}).slice(0, 100)) {
      if (!/^\d+$/.test(pid)) continue;
      const links = (Array.isArray(c?.links) ? c.links : []).slice(0, 10).filter((l: any) => typeof l?.url === 'string' && /^https?:\/\/\S+$/i.test(l.url)).map((l: any) => ({ label: String(l.label ?? 'Link').slice(0, 60), url: l.url.slice(0, 400) }));
      const files = (Array.isArray(c?.files) ? c.files : []).slice(0, 10).filter((f: any) => /^[0-9a-f-]{36}$/i.test(f?.file_id ?? '')).map((f: any) => ({ label: String(f.label ?? 'File').slice(0, 60), file_id: f.file_id }));
      for (const f of files) if (!(await this.db.one(`SELECT 1 FROM files WHERE id=$1 AND purpose='project'`, [f.file_id]))) throw new BadRequestException('Unknown file');
      kit.projects![pid] = { message: typeof c?.message === 'string' && c.message.trim() ? c.message.slice(0, 1500) : undefined, brochure: c?.brochure !== false, plan: c?.plan !== false, cover: !!c?.cover, location: c?.location !== false, links, files, note: typeof c?.note === 'string' && c.note.trim() ? c.note.slice(0, 500) : undefined };
    }
    await this.db.q(`INSERT INTO system_settings(key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value`, [WA_KEY, kit]);
    await this.audit.log(u, 'crm.wa_kit.update', 'settings', null, null, { projects: Object.keys(kit.projects!).length });
    return this.get();
  }
  /** Public: a customer opens the brochure / plan / photo from the WhatsApp message. Only project marketing files, only with a valid signed link. */
  @Public() @Get('public/crm/f/:token') async share(@Param('token') token: string, @Res() res: any) {
    const id = String(token ?? '').split('.')[0];
    const okSig = /^[0-9a-f-]{36}$/i.test(id) && token.length === shareToken(id).length && crypto.timingSafeEqual(Buffer.from(token), Buffer.from(shareToken(id)));
    const f = okSig ? await this.db.one(`SELECT f.* FROM files f WHERE f.id=$1 AND f.purpose='project'`, [id]) : null;
    const used = f && ((await this.db.one(`SELECT 1 FROM projects WHERE $1 IN (brochure_file_id, plan_file_id, cover_file_id, logo_file_id)`, [id])) || (await kitFileIds(this.db)).has(id));
    if (!f || !used) { res.status(404).send('This link is no longer available'); return; }
    const full = path.join(config.storageDir, f.stored_name);
    if (!full.startsWith(path.resolve(config.storageDir)) || !fs.existsSync(full)) { res.status(404).send('File missing'); return; }
    res.setHeader('Content-Type', f.mime_type); res.setHeader('X-Content-Type-Options', 'nosniff'); res.setHeader('Cache-Control', 'public, max-age=600');
    res.setHeader('Content-Disposition', `inline; filename="${encodeURIComponent(f.original_name)}"`); res.sendFile(full);
  }
}

/** Multi-project WhatsApp share: for every project for sale, the ready text of each part (brochure, location, inventory, details, price & payment, floor plan, photos & videos, virtual tour, RERA & documents). Missing parts are null. */
export async function waShare(db: Db, req: any) {
  const kit = await waKit(db); const base = shareBase(req) + '/api/public/crm/f/'; const L = (id: string) => base + shareToken(id);
  const inr = (n: number) => n >= 1e7 ? `₹${(n / 1e7).toFixed(2)} Cr` : n >= 1e5 ? `₹${(n / 1e5).toFixed(1)} L` : `₹${Math.round(n).toLocaleString('en-IN')}`;
  const ps = await db.q(`SELECT p.id, p.name, p.location, p.crm_type, p.brochure_file_id, p.plan_file_id, p.cover_file_id, p.logo_file_id, p.sale_info,
      count(x.id)::int total, count(x.id) FILTER (WHERE x.status='available')::int available, min(x.rate) FILTER (WHERE x.status='available')::float rate_from,
      string_agg(DISTINCT x.config, ', ') FILTER (WHERE x.status='available' AND x.config IS NOT NULL) configs,
      min(COALESCE(x.saleable_sqft, x.area_sqft)) FILTER (WHERE x.status='available')::float a_min, max(COALESCE(x.saleable_sqft, x.area_sqft)) FILTER (WHERE x.status='available')::float a_max
    FROM projects p LEFT JOIN crm_units x ON x.project_id=p.id WHERE p.for_sale GROUP BY p.id ORDER BY p.name`);
  const plans = await db.q(`SELECT name, stages FROM crm_payment_plans WHERE is_active ORDER BY id LIMIT 3`);
  return ps.map((p: any) => {
    const c = kit.projects?.[String(p.id)] ?? {}; const si = p.sale_info ?? {}; const links = c.links ?? []; const files = c.files ?? [];
    const addr = si.address || p.location; const loc = addr ? (/^https?:\/\//.test(p.location ?? '') ? p.location : 'https://maps.google.com/?q=' + encodeURIComponent(addr)) : null;
    const vid = links.filter((l: any) => /video|youtube|youtu\.be|reel/i.test(l.label + l.url)); const tour = links.filter((l: any) => /tour|3d|360|walk/i.test(l.label + l.url));
    const otherLinks = links.filter((l: any) => !vid.includes(l) && !tour.includes(l));
    const docs = files.filter((f: any) => /rera|noc|approval|title|document|deed/i.test(f.label)); const priceFiles = files.filter((f: any) => /price|cost|payment|plan/i.test(f.label) && !docs.includes(f));
    const photos = [p.cover_file_id && `🏡 Photo: ${L(p.cover_file_id)}`, ...files.filter((f: any) => /photo|image|render|progress|site/i.test(f.label)).map((f: any) => `📷 ${f.label}: ${L(f.file_id)}`), ...vid.map((v: any) => `🎬 ${v.label}: ${v.url}`)].filter(Boolean);
    const am = (si.amenities ?? []).slice(0, 8).map((a: any) => typeof a === 'string' ? a : a?.name).filter(Boolean);
    const parts: Record<string, string | null> = {
      brochure: p.brochure_file_id ? `📄 Brochure: ${L(p.brochure_file_id)}` : null,
      location: loc ? `📍 Location: ${loc}` : null,
      inventory: p.total ? `🏘 Available: ${p.available} of ${p.total} units${p.configs ? ` (${p.configs})` : ''}` : null,
      details: [si.type || p.crm_type, p.a_min ? `Area ${Math.round(p.a_min)}${p.a_max && p.a_max !== p.a_min ? `–${Math.round(p.a_max)}` : ''} sq ft` : null, am.length ? `Amenities: ${am.join(', ')}` : null].filter(Boolean).join(' · ') || null,
      price: [p.rate_from ? `💰 Price from ${inr(p.rate_from)}` : null, ...priceFiles.map((f: any) => `${f.label}: ${L(f.file_id)}`), plans.length ? `Payment plans: ${plans.map((x: any) => x.name).join(' / ')}` : null].filter(Boolean).join('\n') || null,
      floorplan: p.plan_file_id ? `🗺 Floor / layout plan: ${L(p.plan_file_id)}` : null,
      photos: photos.length ? photos.join('\n') : null,
      tour: tour.length ? tour.map((t: any) => `🔄 ${t.label}: ${t.url}`).join('\n') : null,
      rera: [si.rera ? `RERA: ${si.rera}` : null, ...docs.map((f: any) => `📑 ${f.label}: ${L(f.file_id)}`), ...otherLinks.map((l: any) => `🔗 ${l.label}: ${l.url}`)].filter(Boolean).join('\n') || null,
    };
    if (parts.details) parts.details = `🏢 ${parts.details}`;
    return { id: p.id, name: p.name, type: si.type || p.crm_type, cover_file_id: p.cover_file_id, total: p.total, available: p.available, note: c.note ?? null, parts };
  });
}
