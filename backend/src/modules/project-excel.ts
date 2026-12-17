import { BadRequestException, Body, Controller, Get, NotFoundException, Param, Post, Query, Res, StreamableFile, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import ExcelJS from 'exceljs';
import { Db } from '../core/db';
import { Audit } from '../core/audit';
import { AuthUser, Perm, User } from '../core/auth';
import { idParam } from '../core/validate';
import { ProjectHubController } from './project-hub';

/**
 * One Excel with ALL the details of a project (inventory has its own Excel): sheet "Project" (Field | Value), "Unit types"
 * and "Media" (logo, cover, layout, brochure, floor plans, photos, approvals, video links – by file name or link).
 * Download a blank sample for a new project (by type) or a filled copy; change it and upload it together with the files
 * it names: a preview shows each change; on Save the project is created (if new) and updated, and the website uploads the
 * named files into the right library folders / project slots.
 */
const TYPE_LBL: Record<string, string> = { row_house: 'Row house / villa', apartment: 'Apartment / building', mixed: 'Residential + commercial', commercial: 'Commercial / shops', plot: 'Plots', industrial: 'Industrial park', farm_land: 'Farm land' };
const STATUS_LBL: Record<string, string> = { planned: 'Planned', active: 'Active', on_hold: 'On hold', completed: 'Completed' };
type F = [label: string, key: string, kind?: 'list' | 'lines' | 'date' | 'int', hint?: string];
const FIELDS: F[] = [
  ['Project name *', 'name'], ['Project code', 'code', undefined, 'Blank = automatic'], ['Project type *', 'crm_type', undefined, Object.values(TYPE_LBL).join(' / ')], ['Status', 'status', undefined, Object.values(STATUS_LBL).join(' / ')],
  ['Location (short)', 'location', undefined, 'e.g. Namdha, Vapi'], ['RERA number', 'rera_no'], ['Total units planned', 'total_units_planned', 'int'], ['Land details', 'land_details'],
  ['Sub-type', 'details.subtype', undefined, 'e.g. G+4 tower, 3 & 4 BHK row houses'], ['Unit types (BHK)', 'details.category'], ['Short description', 'details.description'],
  ['Full address', 'location.address'], ['Area / village', 'location.area'], ['City', 'location.city'], ['District', 'location.district'], ['State', 'location.state'], ['PIN code', 'location.pin'],
  ['Survey no.', 'location.survey_no'], ['TP no.', 'location.tp_no'], ['FP no.', 'location.fp_no'], ['Plot no.', 'location.plot_no'], ['Land area', 'location.land_area'], ['Development area', 'location.development_area'],
  ['Construction area', 'location.construction_area'], ['Saleable area', 'location.saleable_area'],
  ['Buildings', 'structure.buildings'], ['Towers', 'structure.towers'], ['Wings', 'structure.wings'], ['Floors', 'structure.floors'], ['Units', 'structure.units'], ['Flats', 'structure.flats'], ['Shops', 'structure.shops'], ['Parking spaces', 'structure.parking'],
  ['Launch date', 'dates.launch', 'date'], ['Booking start', 'dates.booking_start', 'date'], ['Construction start', 'dates.construction_start', 'date'], ['Expected completion', 'dates.completion_expected', 'date'], ['Expected possession', 'dates.possession_expected', 'date'],
  ['RERA valid till', 'legal.rera_valid_till', 'date'], ['NA permission no. / date', 'legal.na_permission'], ['Building permission', 'legal.building_permission'], ['Fire NOC', 'legal.fire_noc'], ['Environment approval', 'legal.environment'], ['Other approvals', 'legal.other'],
  ['Developer / builder name', 'developer.name'],
  ['Introduction (short)', 'about.intro'], ['Highlights', 'about.highlights', 'lines', 'Separate with  ;'], ['Unique selling points', 'about.usp', 'lines', 'Separate with  ;'], ['Location advantages', 'about.location_advantages', 'lines', 'Separate with  ;'],
  ['Specifications', 'about.specifications', 'lines', 'Separate with  ;'], ['Possession details', 'about.possession'],
  ['Amenities', 'amenities', 'list', 'Separate with  ;   e.g. Club house; Swimming pool; Garden'],
];
const TOP = ['name', 'code', 'crm_type', 'status', 'location', 'rera_no', 'total_units_planned', 'land_details'];
const UT: [string, string][] = [['Type name', 'name'], ['BHK / kind', 'config'], ['Plot / land area sq ft', 'land_area'], ['Construction area sq ft', 'construction_area'], ['Carpet sq ft', 'carpet'], ['Saleable sq ft', 'saleable'], ['Floors', 'floors'], ['No. of units', 'count'], ['Price from (₹)', 'price']];
/** Media rows: [label, library category, project slot]. Value = file names or links, separated by ; */
const MEDIA: [string, string, string | null][] = [['Logo', 'Marketing creatives', 'logo'], ['Cover photo', 'Site photos', 'cover'], ['Layout / master plan', 'Site / layout plan', 'plan'], ['Brochure PDF', 'Brochure', 'brochure'],
  ['Floor plans', 'Floor plans', null], ['3D renders / elevations', '3D renders', null], ['Photos', 'Site photos', null], ['Video links / files', 'Walkthrough / video', null], ['RERA certificate', 'RERA certificate', null],
  ['NA order', 'NA order', null], ['Approvals / NOC', 'Approvals', null], ['Land documents (7/12 etc.)', 'Land documents', null], ['Other documents', 'Other', null]];
const iso = (v: any) => v instanceof Date ? v.toISOString().slice(0, 10) : String(v ?? '').trim();
const cellText = (c: any): any => c == null ? '' : c instanceof Date ? c.toISOString().slice(0, 10) : typeof c === 'object' ? ('result' in c ? cellText(c.result) : 'text' in c ? c.text : 'richText' in c ? c.richText.map((r: any) => r.text).join('') : '') : c;
const head = (ws: ExcelJS.Worksheet) => { ws.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } }; ws.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE97039' } }; ws.views = [{ state: 'frozen', ySplit: 1 }]; };

@Controller()
export class ProjectExcelController {
  constructor(private db: Db, private audit: Audit, private hub: ProjectHubController) {}

  private get(p: any, key: string) {
    if (key === 'amenities') return (p.sale_info?.amenities ?? []).map((a: any) => typeof a === 'string' ? a : a.name).join('; ');
    if (key === 'crm_type') return TYPE_LBL[p.crm_type] ?? ''; if (key === 'status') return STATUS_LBL[p.status] ?? p.status ?? '';
    if (TOP.includes(key)) return p[key] ?? '';
    const [s, k] = key.split('.'); const v = p.profile?.[s]?.[k]; return Array.isArray(v) ? v.join('; ') : v ?? '';
  }

  /** Blank sample for a new project (?type=row_house) or a filled copy of project :id. */
  @Perm('crm.inventory', 'crm.inventory.manage', 'org.manage') @Get('projects-hub/excel/sample') sample(@Query('type') type: string, @Res({ passthrough: true }) res: any) { return this.book(null, TYPE_LBL[type] ? type : 'apartment', res); }
  @Perm('crm.inventory', 'crm.inventory.manage', 'org.manage', 'crm.bookings') @Get('projects-hub/:id/excel') async filled(@Param('id') id: string, @Res({ passthrough: true }) res: any) {
    const p = await this.db.one('SELECT * FROM projects WHERE id=$1', [idParam(id)]); if (!p) throw new NotFoundException('Project not found'); return this.book(p, p.crm_type, res);
  }
  private async book(p: any, type: string, res: any) {
    const wb = new ExcelJS.Workbook(); const ws = wb.addWorksheet('Project');
    ws.addRow(['Field', 'Value', 'How to fill']); head(ws); ws.getColumn(1).width = 28; ws.getColumn(2).width = 60; ws.getColumn(3).width = 55;
    if (p) ws.addRow(['Project ID', p.id, 'Do not change – this is how the upload finds the project']).font = { color: { argb: 'FF888888' } };
    for (const [label, key, , hint] of FIELDS) {
      const v = p ? this.get(p, key) : key === 'crm_type' ? TYPE_LBL[type] : key === 'status' ? 'Active' : '';
      const r = ws.addRow([label, v === '' ? null : v, hint ?? '']); r.getCell(2).alignment = { wrapText: true, vertical: 'top' }; if (label.endsWith('*')) r.getCell(1).font = { bold: true };
    }
    const ts = wb.addWorksheet('Unit types'); ts.addRow(UT.map(x => x[0])); head(ts); UT.forEach((x, i) => { ts.getColumn(i + 1).width = Math.max(12, x[0].length + 2); });
    const types = p ? p.profile?.unit_types?.types ?? [] : type === 'row_house' ? [{ name: 'Type A', config: '3 BHK', land_area: 1200, construction_area: 1650, count: 20 }] : type === 'plot' ? [{ name: 'Standard plot', land_area: 1500, count: 40 }] : [{ name: 'Type A', config: '2 BHK', carpet: 720, saleable: 1050, floors: '1-10' }];
    for (const t of types) ts.addRow(UT.map(([, k]) => t[k] ?? null));
    const ms = wb.addWorksheet('Media'); ms.addRow(['What', 'File names or links (separate with ;)', 'Already in the project']); head(ms); ms.getColumn(1).width = 28; ms.getColumn(2).width = 70; ms.getColumn(3).width = 50;
    const docs = p ? await this.db.q('SELECT category, title, file_id, url FROM project_docs WHERE project_id=$1 ORDER BY id', [p.id]) : [];
    for (const [label, cat, slot] of MEDIA) { const have = docs.filter((d: any) => d.category === cat); ms.addRow([label, null, slot && p?.[`${slot}_file_id`] ? `Set (${have.length} in library)` : have.length ? have.map((d: any) => d.title).slice(0, 8).join('; ') : '']); }
    const h = wb.addWorksheet('How to fill'); h.getColumn(1).width = 120;
    ['Sheet "Project": write only in the Value column. Lists (amenities, highlights, specifications…) – separate items with ;  Dates as YYYY-MM-DD.',
      'Sheet "Unit types": one row per type (Type A 3 BHK …). Row house: plot + construction area. Building: carpet / saleable + floors (e.g. 1-10).',
      'Sheet "Media": write the file name (e.g. logo.png; brochure.pdf) or a link (YouTube / Drive). Upload the Excel TOGETHER with those files – they are matched by name. Links are added as they are.',
      'Inventory (units) is NOT in this file – use Inventory → Excel template / Current units → Excel.',
      p ? 'Upload this file in the project: "Project Excel" → Upload. Keep "Project ID" as it is.' : 'Upload in Projects → "Project Excel" → Upload – a new project is created with all of this.',
      'You see every change before it is saved. A blank cell never removes anything.'].forEach(t => h.addRow([t]));
    const name = p ? String(p.name).replace(/[^A-Za-z0-9 _-]/g, '') + ' project' : `New ${TYPE_LBL[type].split(' ')[0].toLowerCase()} project sample`;
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'); res.setHeader('Content-Disposition', `attachment; filename="${name}.xlsx"`);
    return new StreamableFile(Buffer.from(await wb.xlsx.writeBuffer()));
  }

  /** Read the file: what is new / changed. */
  private async read(file: any, forId?: number) {
    if (!file?.buffer?.length) throw new BadRequestException('Choose the Excel file');
    const wb = new ExcelJS.Workbook(); try { await wb.xlsx.load(file.buffer); } catch { throw new BadRequestException('This is not an Excel (.xlsx) file'); }
    const ws = wb.getWorksheet('Project'); if (!ws) throw new BadRequestException('Sheet "Project" not found – download the project Excel or sample first');
    const byLabel = new Map(FIELDS.map(f => [f[0].replace(/\s*\*$/, '').toLowerCase(), f])); const vals: Record<string, any> = {}; let pid: number | null = null;
    ws.eachRow((r, n) => { if (n === 1) return; const l = String(cellText(r.getCell(1).value)).trim().replace(/\s*\*$/, '').toLowerCase(); const v = cellText(r.getCell(2).value);
      if (l === 'project id') { pid = Number(v) || null; return; } const f = byLabel.get(l); if (f) vals[f[1]] = typeof v === 'string' ? v.trim() : v; });
    if (forId) { if (pid && pid !== forId) throw new BadRequestException('This Excel belongs to another project'); pid = forId; }
    const p = pid ? await this.db.one('SELECT * FROM projects WHERE id=$1', [pid]) : null; if (pid && !p) throw new BadRequestException('The project in this file was not found – remove the Project ID row to create a new project');
    const errors: string[] = []; const body: any = {}; const prof: any = {}; const changes: any[] = [];
    const typeKey = (x: string) => Object.entries(TYPE_LBL).find(([k, l]) => l.toLowerCase() === x.toLowerCase() || k === x.toLowerCase() || l.split(' ')[0].toLowerCase() === x.toLowerCase())?.[0];
    for (const [label, key, kind] of FIELDS) {
      if (!(key in vals)) continue; let v: any = vals[key]; const old = p ? this.get(p, key) : '';
      if (v === '' || v == null) continue; // a blank cell never wipes a value
      if (key === 'crm_type') { const t = typeKey(String(v)); if (!t) { errors.push(`Project type "${v}" – write one of: ${Object.values(TYPE_LBL).join(', ')}`); continue; } v = t; }
      if (key === 'status') { const s = Object.entries(STATUS_LBL).find(([k, l]) => l.toLowerCase() === String(v).toLowerCase() || k === String(v).toLowerCase())?.[0]; if (!s) { errors.push(`Status "${v}" – write ${Object.values(STATUS_LBL).join(' / ')}`); continue; } v = s; }
      if (kind === 'date') { v = iso(v); if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) { errors.push(`${label}: write the date as YYYY-MM-DD`); continue; } }
      if (kind === 'int') { v = Number(v); if (!Number.isInteger(v) || v < 0) { errors.push(`${label}: whole number`); continue; } }
      if (kind === 'list' || kind === 'lines') v = String(v).split(/\s*[;\n]\s*/).map(x => x.trim()).filter(Boolean);
      const same = Array.isArray(v) ? v.join('; ') === String(old) : String(v) === String(key === 'crm_type' ? p?.crm_type ?? '' : key === 'status' ? p?.status ?? '' : old);
      if (same) continue;
      changes.push({ field: label.replace(/\s*\*$/, ''), old: key === 'crm_type' || key === 'status' ? old : String(old || '—'), new: Array.isArray(v) ? v.join('; ') : key === 'crm_type' ? TYPE_LBL[v] : key === 'status' ? STATUS_LBL[v] : String(v) });
      if (key === 'amenities') { const ex = p?.sale_info?.amenities ?? []; body.amenities = v.map((n: string) => ex.find((a: any) => (a.name ?? a).toLowerCase?.() === n.toLowerCase()) ?? { name: n, status: 'planned', published: true }); }
      else if (TOP.includes(key)) body[key] = v;
      else { const [s, k] = key.split('.'); prof[s] = prof[s] ?? { ...(p?.profile?.[s] ?? {}) }; prof[s][k] = v; }
    }
    if (!body.location && !p?.location && (prof.location?.city || prof.location?.area)) body.location = [prof.location.area, prof.location.city].filter(Boolean).join(', ');
    if (!p && !vals.name) errors.push('Project name is required for a new project');
    if (!p && !body.crm_type) errors.push('Project type is required for a new project');
    if (!p && vals.name && await this.db.one('SELECT 1 FROM projects WHERE lower(name)=lower($1)', [String(vals.name)])) errors.push(`A project named "${vals.name}" already exists – download that project's Excel instead`);
    // unit types
    const ts = wb.getWorksheet('Unit types'); let types: any[] | null = null;
    if (ts) { types = []; ts.eachRow((r, n) => { if (n === 1) return; const t: any = {}; UT.forEach(([, k], i) => { const v = cellText(r.getCell(i + 1).value); if (v !== '' && v != null) t[k] = ['land_area', 'construction_area', 'carpet', 'saleable', 'count', 'price'].includes(k) ? Number(v) : String(v).trim(); }); if (t.name) types!.push(t); });
      const canon = (a: any[]) => JSON.stringify(a.map(t => Object.fromEntries(Object.entries(t).filter(([k, v]) => UT.some(x => x[1] === k) && v != null && v !== '').map(([k, v]) => [k, String(v)]).sort())));
      const oldT = JSON.stringify(p?.profile?.unit_types?.types ?? []); if (canon(types) === canon(p?.profile?.unit_types?.types ?? []) || (!types.length && !p)) types = null;
      else { prof.unit_types = { types }; changes.push({ field: 'Unit types', old: `${JSON.parse(oldT).length} type(s)`, new: `${types.length} type(s): ${types.map(t => t.name).join(', ')}` }); } }
    if (Object.keys(prof).length) body.profile = prof;
    const media: any[] = []; const mw = wb.getWorksheet('Media');
    if (mw) mw.eachRow((r, n) => { if (n === 1) return; const l = String(cellText(r.getCell(1).value)).trim().toLowerCase(); const m = MEDIA.find(x => x[0].toLowerCase() === l); if (!m) return;
      const items = String(cellText(r.getCell(2).value) ?? '').split(/\s*[;\n]\s*/).map(x => x.trim()).filter(Boolean).slice(0, 40);
      for (const it of items) media.push({ what: m[0], category: m[1], slot: m[2], item: it, link: /^https?:\/\//i.test(it) }); });
    return { project: p, body, changes, errors, media, name: String(vals.name ?? p?.name ?? '') };
  }

  @Perm('crm.inventory.manage', 'org.manage') @Post('projects-hub/excel/preview') @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 8 << 20 } }))
  async preview(@UploadedFile() file: any, @Body() b: any) {
    const r = await this.read(file, b?.project_id ? idParam(b.project_id) : undefined);
    return { project: r.project ? { id: r.project.id, name: r.project.name } : null, name: r.name, changes: r.changes, errors: r.errors, media: r.media };
  }
  /** Saves the details (and creates the project if new). The website then uploads the media files to /projects-hub/:id/docs. */
  @Perm('crm.inventory.manage', 'org.manage') @Post('projects-hub/excel/apply') @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 8 << 20 } }))
  async apply(@UploadedFile() file: any, @Body() b: any, @User() u: AuthUser) {
    const r = await this.read(file, b?.project_id ? idParam(b.project_id) : undefined); if (r.errors.length) throw new BadRequestException(r.errors.join(' · '));
    let pid = r.project?.id; const created = !pid;
    if (!pid) { const c = await this.hub.create({ name: r.name, crm_type: r.body.crm_type, status: r.body.status, code: r.body.code, location: r.body.location }, u); pid = c.project.id; for (const k of ['name', 'crm_type', 'status', 'code', 'location']) delete r.body[k]; }
    if (Object.keys(r.body).length) await this.hub.update(String(pid), r.body, u);
    const links = r.media.filter(m => m.link); for (const m of links) { const ex = await this.db.one('SELECT 1 FROM project_docs WHERE project_id=$1 AND url=$2', [pid, m.item]); if (!ex) await this.db.q('INSERT INTO project_docs(project_id, category, title, url, published, uploaded_by) VALUES ($1,$2,$3,$4,true,$5)', [pid, m.category, `${m.what} link`, m.item, u.userId]); }
    await this.audit.log(u, 'project.excel.apply', 'project', pid, null, { created, changes: r.changes.length, links: links.length });
    return { project_id: pid, created, changes: r.changes.length, links: links.length, files: r.media.filter(m => !m.link) };
  }
}
