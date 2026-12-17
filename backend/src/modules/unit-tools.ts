import { BadRequestException, Body, Controller, Get, NotFoundException, Param, Post, Query, Res } from '@nestjs/common';
import ExcelJS from 'exceljs';
import { Db } from '../core/db';
import { Audit } from '../core/audit';
import { AuthUser, Perm, User, can } from '../core/auth';
import { idParam } from '../core/validate';
import { priceChange } from './crm-lib';

/**
 * Unit generator (wings × floors × units with a type per position, or plots / villas / shops in a number range) –
 * preview first, then create; existing unit numbers are never touched. And an Excel template per project type
 * (optionally filled with the current units, so editing the sheet and uploading it again is a bulk edit).
 */
const FACING = ['East', 'West', 'North', 'South', 'North-East', 'North-West', 'South-East', 'South-West'];
const COLS: Record<string, string[]> = {
  apartment: ['Unit no', 'Block / wing', 'Floor', 'Type (BHK)', 'Carpet area (sq ft)', 'Saleable area (sq ft)', 'Price (₹)', 'Facing', 'Status', 'Jantri rate'],
  mixed: ['Unit no', 'Category', 'Block / wing', 'Floor', 'Type (BHK)', 'Carpet area (sq ft)', 'Saleable area (sq ft)', 'Price (₹)', 'Facing', 'Status', 'Jantri rate'],
  commercial: ['Unit no', 'Category', 'Block / wing', 'Floor', 'Carpet area (sq ft)', 'Saleable area (sq ft)', 'Price (₹)', 'Facing', 'Status'],
  row_house: ['Unit no', 'Type (BHK)', 'Plot area (sq ft)', 'Construction area (sq ft)', 'Price (₹)', 'Facing', 'Status', 'Jantri rate'],
  plot: ['Plot no', 'Category', 'Plot area (sq ft)', 'Price (₹)', 'Facing', 'Status', 'Jantri rate'],
  industrial: ['Unit no', 'Category', 'Plot area (sq ft)', 'Construction area (sq ft)', 'Price (₹)', 'Facing', 'Status'],
  farm_land: ['Plot no', 'Category', 'Plot area (sq ft)', 'Price (₹)', 'Facing', 'Status'],
};
type GenUnit = { label: string; block: string | null; floor: number | null; config: string | null; category: string | null; area_sqft: number | null; rate: number | null; facing: string | null };

/** The "Units" sheet: headings for the project type (they match the Excel importer), with the given units or two examples. */
export function unitsSheet(wb: ExcelJS.Workbook, crmType: string | null, units: any[] | null) {
  const type = COLS[crmType ?? ''] ? crmType! : 'apartment'; const cols = COLS[type];
  const ws = wb.addWorksheet('Units');
    ws.addRow(cols); ws.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } }; ws.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE97039' } };
    cols.forEach((c, i) => { ws.getColumn(i + 1).width = Math.max(12, c.length + 2); });
    const val = (u: any, c: string) => c.startsWith('Unit') || c.startsWith('Plot no') ? u.label : c === 'Category' ? u.category : c === 'Block / wing' ? u.block : c === 'Floor' ? u.floor : c === 'Type (BHK)' ? u.config
      : /^Carpet/.test(c) ? u.carpet_sqft : /^Saleable/.test(c) ? u.saleable_sqft ?? u.area_sqft : /^Plot area/.test(c) ? u.area_sqft : /^Construction/.test(c) ? u.construction_sqft : c === 'Price (₹)' ? (u.rate != null ? Number(u.rate) : null)
      : c === 'Facing' ? u.facing : c === 'Status' ? u.status : c === 'Jantri rate' ? (u.jantri_rate != null ? Number(u.jantri_rate) : null) : null;
    if (units) {
      for (const u of units) ws.addRow(cols.map(c => val(u, c) ?? null));
    } else {
      const ex: Record<string, any[][]> = { apartment: [['A101', 'A', 1, '2BHK', 720, 1050, 3500000, 'East', 'available', ''], ['A102', 'A', 1, '3BHK', 980, 1450, 4800000, 'West', 'available', '']],
        mixed: [['S01', 'Shop', 'A', 0, '', 220, 300, 2500000, 'East', 'available', ''], ['A101', 'Flat', 'A', 1, '2BHK', 720, 1050, 3500000, 'East', 'available', '']],
        commercial: [['S01', 'Shop', 'A', 0, 220, 300, 2500000, 'East', 'available'], ['O101', 'Office', 'A', 1, 400, 550, 4000000, 'North', 'available']],
        row_house: [['1', '3BHK', 1200, 1650, 6500000, 'East', 'available', ''], ['2', '3BHK', 1200, 1650, 6500000, 'East', 'available', '']],
        plot: [['1', 'Residential plot', 1500, 1800000, 'East', 'available', ''], ['2', 'Corner plot', 1800, 2400000, 'North-East', 'available', '']],
        industrial: [['G1', 'Shed', 10000, 6000, 15000000, 'East', 'available'], ['G2', 'Industrial plot', 12000, '', 9000000, 'West', 'available']],
        farm_land: [['1', 'Farm plot', 43560, 2500000, 'East', 'available']] };
      for (const r of ex[type]) ws.addRow(r);
    }
  ws.views = [{ state: 'frozen', ySplit: 1 }]; return ws;
}
export const UNITS_ORDER = `ORDER BY block NULLS FIRST, floor NULLS FIRST, length(label), label`;

@Controller()
export class UnitToolsController {
  constructor(private db: Db, private audit: Audit) {}

  /** Build the unit list from the generator form (no database change). */
  private build(b: any): GenUnit[] {
    const out: GenUnit[] = []; const num = (x: any) => (x === '' || x == null ? null : Number(x));
    const facing = (x: any) => (FACING.includes(x) ? x : null);
    if (b?.kind === 'tower') {
      const wings: string[] = String(b.wings ?? 'A').split(/[,\s]+/).map((x: string) => x.trim().toUpperCase()).filter(Boolean).slice(0, 12);
      const f0 = Number(b.floor_from ?? 1), f1 = Number(b.floor_to ?? 1), per = Number(b.per_floor ?? 4);
      if (!(f0 >= 0 && f1 >= f0 && f1 <= 80)) throw new BadRequestException('Floors: from 0 (ground) to at most 80');
      if (!(per >= 1 && per <= 40)) throw new BadRequestException('Units per floor: 1 to 40');
      const types: any[] = Array.isArray(b.types) ? b.types.slice(0, 40) : [];
      const typeOf = (pos: number) => types.find(t => pos >= Number(t.from) && pos <= Number(t.to)) ?? {};
      for (const w of wings) for (let f = f0; f <= f1; f++) for (let n = 1; n <= per; n++) {
        const t = typeOf(n); const fl = f === 0 ? 'G' : String(f);
        out.push({ label: `${wings.length > 1 || b.prefix_wing !== false ? w : ''}${fl}${String(n).padStart(per >= 100 ? 3 : 2, '0')}`, block: w, floor: f, config: t.config || null, category: t.category || (f === 0 && b.ground_shops ? 'Shop' : null), area_sqft: num(t.area), rate: num(t.rate), facing: facing(t.facing) });
      }
    } else {
      const from = Number(b?.from ?? 1), to = Number(b?.to ?? 1);
      if (!(from >= 0 && to >= from)) throw new BadRequestException('Numbers: "to" must be ≥ "from"');
      for (let n = from; n <= to; n++) out.push({ label: `${b.prefix ?? ''}${String(n).padStart(Number(b.pad) || 0, '0')}`, block: b.block || null, floor: null, config: b.config || null, category: b.category || null, area_sqft: num(b.area), rate: num(b.rate), facing: facing(b.facing) });
    }
    if (!out.length) throw new BadRequestException('Nothing to make'); if (out.length > 1500) throw new BadRequestException(`That is ${out.length} units – at most 1,500 at a time`);
    for (const u of out) if (!u.label || u.label.length > 30) throw new BadRequestException(`Unit number "${u.label}" is not valid`);
    return out;
  }
  @Perm('crm.inventory.manage') @Post('crm/projects/:id/units/generate') async generate(@Param('id') id: string, @Body() b: any, @User() u: AuthUser) {
    const pid = idParam(id); const p = await this.db.one('SELECT id, name FROM projects WHERE id=$1', [pid]); if (!p) throw new NotFoundException('Project not found');
    const list = this.build(b);
    const dupes = new Set<string>(); const seen = new Set<string>(); for (const x of list) { if (seen.has(x.label)) dupes.add(x.label); seen.add(x.label); }
    if (dupes.size) throw new BadRequestException(`These numbers repeat: ${[...dupes].slice(0, 8).join(', ')} – use a wing letter or more digits`);
    const have = new Set((await this.db.q('SELECT label FROM crm_units WHERE project_id=$1 AND label = ANY($2::text[])', [pid, list.map(x => x.label)])).map((r: any) => r.label));
    const fresh = list.filter(x => !have.has(x.label));
    if (b?.dry_run !== false) return { dry_run: true, total: list.length, new: fresh.length, existing: [...have].slice(0, 50), existing_count: have.size, sample: fresh.slice(0, 12), types: [...new Set(fresh.map(x => x.config ?? x.category ?? '—'))] };
    const direct = can(u, 'crm.price.approve'); let added = 0;
    await this.db.tx(async c => {
      for (const x of fresh) {
        const r = await c.query(`INSERT INTO crm_units(project_id, label, block, floor, config, category, area_sqft, rate, facing) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT (project_id, label) DO NOTHING RETURNING id`,
          [pid, x.label, x.block, x.floor, x.config, x.category, x.area_sqft, direct ? x.rate : null, x.facing]);
        if (r.rows[0]) { added++; if (!direct && x.rate) await priceChange(c, u, r.rows[0].id, null, x.rate, 'New units'); }
      }
      await c.query('UPDATE projects SET for_sale=true WHERE id=$1', [pid]);
    });
    await this.audit.log(u, 'crm.units.generate', 'project', pid, null, { added, skipped: list.length - added, kind: b?.kind });
    return { dry_run: false, added, skipped: list.length - added, rates_waiting_approval: !direct };
  }

  /** Excel template for this project's type; with_units=1 fills it with the current units (edit + upload again = bulk edit). */
  @Perm('crm.inventory', 'crm.inventory.manage') @Get('crm/projects/:id/units/template') async template(@Param('id') id: string, @Query('with_units') wu: string, @Res() res: any) {
    const p = await this.db.one('SELECT id, name, crm_type FROM projects WHERE id=$1', [idParam(id)]); if (!p) throw new NotFoundException('Project not found');
    const wb = new ExcelJS.Workbook();
    unitsSheet(wb, p.crm_type, wu === '1' || wu === 'true' ? await this.db.q(`SELECT * FROM crm_units WHERE project_id=$1 ${UNITS_ORDER}`, [p.id]) : null);
    const h = wb.addWorksheet('How to fill');
    [['One row per unit. Keep the first row (headings) as it is.'], ['Unit no must be unique in the project. A unit that already exists is UPDATED; a new number is ADDED.'], ['Status: available / hold / blocked (booked units keep their status).'],
      ['Facing: ' + FACING.join(', ')], ['Price is the full unit price in rupees (no commas needed). New prices may wait for manager approval.'], ['Upload: Project → Inventory → Excel upload.']].forEach(r => h.addRow(r));
    h.getColumn(1).width = 110;
    const buf = await wb.xlsx.writeBuffer();
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${String(p.name).replace(/[^A-Za-z0-9 _-]/g, '')} units${wu ? ' (current)' : ''}.xlsx"`);
    res.end(Buffer.from(buf as ArrayBuffer));
  }
}
