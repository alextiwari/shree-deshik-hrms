import { BadRequestException, Body, Controller, Get, NotFoundException, Param, Post, Put, Res, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { SheetSpec, sendSheet, sheetApply, sheetPreview, sheetXlsx } from '../core/sheet-sync';
import { Db, Q } from '../core/db';
import { Audit } from '../core/audit';
import { AuthUser, Perm, User } from '../core/auth';
import { idParam } from '../core/validate';
import { cleanCharge, computeCharges, Ctx, VARS } from '../core/charge-engine';
import { agreementValue } from './project-hub';

/** Ready list the admin can start from – values are only suggestions, every project sets its own. */
export const CHARGE_PRESETS = [
  // Government & taxes
  { grp: 'Government & taxes', name: 'GST (residential)', calc: 'pct', value: 5, paid_to: 'government', applies_to: 'Flat', note: 'Under-construction home: 5% (1% if affordable – carpet ≤ 60 m² metro / 90 m² non-metro and value ≤ ₹45 L). No GST after completion certificate. Confirm with CA.' },
  { grp: 'Government & taxes', name: 'GST (row house / villa)', calc: 'pct', value: 5, paid_to: 'government', applies_to: 'Row house', note: 'Same rule as flats while under construction.' },
  { grp: 'Government & taxes', name: 'GST (commercial / shop)', calc: 'pct', value: 12, paid_to: 'government', applies_to: 'Shop', note: 'Shops / offices under construction usually 12%. Confirm with CA.' },
  { grp: 'Government & taxes', name: 'Stamp duty', calc: 'formula', value: 0, formula: 'max(agreement, jantri) * 4.9 / 100', paid_to: 'government', note: 'Gujarat: 3.5% + 40% surcharge on it = 4.9%, on the higher of agreement value or jantri value.' },
  { grp: 'Government & taxes', name: 'Registration fee', calc: 'pct', value: 1, paid_to: 'government', note: 'Gujarat 1% (exempt for women buyers in many cases – check current rule).' },
  // Utility connections
  { grp: 'Utility connections', name: 'DGVCL meter & deposit', calc: 'fixed', value: 25000, paid_to: 'builder', note: 'Electricity meter, cable & deposit – actual as per DGVCL estimate.' },
  { grp: 'Utility connections', name: 'Transformer / sub-station share', calc: 'per_sqft', value: 30, paid_to: 'builder' },
  { grp: 'Utility connections', name: 'Water connection', calc: 'fixed', value: 15000, paid_to: 'builder' },
  { grp: 'Utility connections', name: 'Gas pipeline connection', calc: 'fixed', value: 10000, paid_to: 'builder', note: 'Gujarat Gas / GSPC connection & deposit.' },
  { grp: 'Utility connections', name: 'Drainage / sewer connection', calc: 'fixed', value: 10000, paid_to: 'builder' },
  // Local body
  { grp: 'Local body', name: 'Gram panchayat / nagarpalika charges', calc: 'fixed', value: 10000, paid_to: 'builder', note: 'Property tax registration / NOC / development fee of the local body.' },
  { grp: 'Local body', name: 'Development / infrastructure charges', calc: 'per_sqft', value: 50, paid_to: 'builder' },
  { grp: 'Local body', name: 'Advance property tax (1 year)', calc: 'fixed', value: 3000, paid_to: 'builder' },
  // Society & maintenance
  { grp: 'Society & maintenance', name: 'Maintenance deposit (corpus fund)', calc: 'per_sqft', value: 50, paid_to: 'builder', note: 'One-time, handed over to the society.' },
  { grp: 'Society & maintenance', name: 'Advance maintenance (12 months)', calc: 'per_sqft', value: 24, paid_to: 'builder', note: 'e.g. ₹2/sq ft per month × 12.' },
  { grp: 'Society & maintenance', name: 'GST on maintenance', calc: 'pct_of', value: 18, of_charges: ['Advance maintenance (12 months)'], paid_to: 'government', note: '18% GST on advance maintenance collected by the builder – add only if it applies.' },
  { grp: 'Society & maintenance', name: 'Society formation & share money', calc: 'fixed', value: 5000, paid_to: 'builder' },
  { grp: 'Society & maintenance', name: 'Common area / amenity charges', calc: 'per_sqft', value: 75, paid_to: 'builder' },
  // Amenities & extras
  { grp: 'Amenities & extras', name: 'Car parking (covered)', calc: 'fixed', value: 150000, paid_to: 'builder', optional: true },
  { grp: 'Amenities & extras', name: 'Two-wheeler parking', calc: 'fixed', value: 25000, paid_to: 'builder', optional: true },
  { grp: 'Amenities & extras', name: 'DG power backup', calc: 'fixed', value: 30000, paid_to: 'builder', optional: true, note: 'Usually per kVA (e.g. ₹15,000 × 2 kVA).' },
  { grp: 'Amenities & extras', name: 'Lift charges', calc: 'per_sqft', value: 40, paid_to: 'builder' },
  { grp: 'Amenities & extras', name: 'Club house membership', calc: 'fixed', value: 50000, paid_to: 'builder', optional: true },
  { grp: 'Amenities & extras', name: 'Preferential location (corner / garden facing)', calc: 'per_sqft', value: 100, paid_to: 'builder', optional: true },
  { grp: 'Amenities & extras', name: 'Floor rise charges', calc: 'per_sqft', value: 25, paid_to: 'builder', optional: true, note: 'Per floor above the first – choose for the units it applies to.' },
  { grp: 'Amenities & extras', name: 'Modular kitchen / upgrade', calc: 'fixed', value: 0, paid_to: 'builder', optional: true },
  // Legal & documentation
  { grp: 'Legal & documentation', name: 'Legal & documentation', calc: 'fixed', value: 15000, paid_to: 'builder', note: 'Agreement drafting, franking, notary.' },
  { grp: 'Legal & documentation', name: 'Name transfer charges', calc: 'fixed', value: 0, paid_to: 'builder', optional: true, note: 'Only when the booking is transferred (booking form: free within 30 days).' },
  { grp: 'Legal & documentation', name: 'Agreement / registration agent fee', calc: 'fixed', value: 5000, paid_to: 'other' },
];
const r2 = (n: number) => Math.round(n * 100) / 100;

/** Unit + project facts the charge engine needs (agreement value is passed in: price − discount). */
export async function unitCtx(c: Q, unitId: number, agreement: number): Promise<{ ctx: Ctx; project_id: number; category: string | null }> {
  const x = (await c.query(`SELECT x.*, p.crm_type, p.profile FROM crm_units x JOIN projects p ON p.id=x.project_id WHERE x.id=$1`, [unitId])).rows[0];
  const jv = agreementValue(x, { crm_type: x.crm_type, profile: x.profile });
  const n = (v: any) => (v === null || v === undefined ? null : Number(v));
  return { project_id: x.project_id, category: x.category, ctx: { agreement, price: n(x.rate), jantri: jv.value, area: n(x.saleable_sqft ?? x.area_sqft ?? x.carpet_sqft), carpet: n(x.carpet_sqft), saleable: n(x.saleable_sqft), construction: n(x.construction_sqft), plot: n(x.area_sqft), floor: n(x.floor) } };
}
/** The project's charges that apply to a unit category; optional ones only when chosen (by id). */
export async function projectCharges(c: Q, projectId: number, category: string | null, chosen?: number[] | null) {
  return (await c.query(`SELECT *, value::float, gst_pct::float, min_amt::float, max_amt::float FROM crm_project_charges WHERE project_id=$1 AND is_active AND (applies_to IS NULL OR lower(applies_to)=lower(COALESCE($2,''))) ORDER BY sort, id`, [projectId, category])).rows
    .filter((x: any) => !x.optional || chosen === null || (chosen ?? []).includes(x.id));
}

/** Work out the charges of a booking from its project's list (agreement value = price − discount). Optional charges only if chosen. */
export async function applyCharges(c: Q, bookingId: number, chosen?: number[] | null) {
  const b = (await c.query(`SELECT b.id, b.booked_on, b.unit_id, (b.price-b.discount)::float agr FROM crm_bookings b WHERE b.id=$1`, [bookingId])).rows[0];
  if (!b) return [];
  const u = await unitCtx(c, b.unit_id, b.agr);
  const list = await projectCharges(c, u.project_id, u.category, chosen);
  let calc: any[]; try { calc = computeCharges(list, u.ctx); } catch (e: any) { throw new BadRequestException(e.message); }
  await c.query('DELETE FROM crm_booking_charges WHERE booking_id=$1', [bookingId]);
  await c.query('DELETE FROM crm_booking_schedule WHERE booking_id=$1 AND is_charge', [bookingId]);
  let seq = Number((await c.query('SELECT COALESCE(max(seq),0)::int m FROM crm_booking_schedule WHERE booking_id=$1', [bookingId])).rows[0].m);
  const out = [];
  for (const [i, x] of calc.entries()) {
    const amt = x.amount; if (amt <= 0) continue;
    out.push((await c.query('INSERT INTO crm_booking_charges(booking_id, name, calc, value, amount, paid_to, sort, base_amount, gst_amount, explain) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *', [bookingId, x.name, x.calc, Number(x.value) || 0, amt, x.paid_to, i, x.base_amount, x.gst_amount, x.explain])).rows[0]);
    // collected through the payment schedule → shows in Dues & demands
    if (x.collect && x.collect !== 'separate') {
      seq++; const st = `${x.name} (charge)`;
      if (x.collect === 'possession') await c.query(`INSERT INTO crm_booking_schedule(booking_id, seq, stage, pct, amount, trigger, trigger_stage, is_charge) VALUES ($1,$2,$3,0,$4,'stage','Possession',true)`, [bookingId, seq, st, amt]);
      else await c.query(`INSERT INTO crm_booking_schedule(booking_id, seq, stage, pct, amount, trigger, due_date, is_charge) VALUES ($1,$2,$3,0,$4,$5,$6::date + $7::int,true)`, [bookingId, seq, st, amt, x.collect === 'booking' ? 'booking' : 'days', b.booked_on, x.collect === 'agreement' ? 30 : 0]);
    }
  }
  return out;
}
/** Cost sheet: agreement value + every charge = total cost to the buyer. */
export async function costSheet(c: Q, bookingId: number) {
  const b = (await c.query(`SELECT (price-discount)::float agr FROM crm_bookings WHERE id=$1`, [bookingId])).rows[0]; if (!b) return null;
  const charges = (await c.query('SELECT name, calc, value::float, amount::float, paid_to, gst_amount::float, explain FROM crm_booking_charges WHERE booking_id=$1 ORDER BY sort, id', [bookingId])).rows;
  const sum = (f: (x: any) => boolean) => r2(charges.filter(f).reduce((a: number, x: any) => a + x.amount, 0));
  return { agreement_value: b.agr, charges, builder_charges: sum(x => x.paid_to === 'builder'), government_charges: sum(x => x.paid_to === 'government'), other_charges: sum(x => x.paid_to === 'other'), total: r2(b.agr + sum(() => true)) };
}

@Controller()
export class CrmChargesController {
  constructor(private db: Db, private audit: Audit) {}
  @Perm('crm.inventory', 'crm.bookings', 'crm.leads.own') @Get('crm/projects/:id/charges') async list(@Param('id') id: string) {
    const p = await this.db.one('SELECT id, name FROM projects WHERE id=$1', [idParam(id)]); if (!p) throw new NotFoundException('Project not found');
    return { project: p, charges: await this.db.q('SELECT *, value::float, gst_pct::float, min_amt::float, max_amt::float FROM crm_project_charges WHERE project_id=$1 ORDER BY sort, id', [p.id]), presets: CHARGE_PRESETS, vars: VARS };
  }
  // Excel round trip for the charges of every project: amounts, GST, who gets it, when collected, on/off. The way a charge is
  // worked out (calc / formula) stays on the screen. Each changed row is saved through the normal "save charges" check.
  private async chargeSheet() {
    const spec: SheetSpec = { key: 'charges', title: 'Project charges', cols: [
      { key: 'project', label: 'Project', readonly: true, width: 26 }, { key: 'name', label: 'Charge', required: true, width: 28 }, { key: 'calc', label: 'How worked out', readonly: true },
      { key: 'value', label: 'Value', type: 'number' }, { key: 'gst_pct', label: 'GST %', type: 'number' },
      { key: 'paid_to', label: 'Paid to', type: 'enum', options: ['builder', 'government', 'other'].map(x => ({ value: x, label: x })) },
      { key: 'collect', label: 'Collected', type: 'enum', options: ['separate', 'booking', 'agreement', 'possession'].map(x => ({ value: x, label: x })) },
      { key: 'optional', label: 'Optional', type: 'bool' }, { key: 'grp', label: 'Group' }, { key: 'note', label: 'Note', width: 30 }, { key: 'sort', label: 'Order', type: 'number' }, { key: 'is_active', label: 'Active', type: 'bool' }],
      note: 'To add a new charge or change how it is worked out (percentage, slab, formula), use Projects → Project masters → Project charges.' };
    const rows = await this.db.q(`SELECT c.*, c.value::float, c.gst_pct::float, c.min_amt::float, c.max_amt::float, p.name project FROM crm_project_charges c JOIN projects p ON p.id=c.project_id ORDER BY p.name, c.sort, c.id`);
    return { spec, rows };
  }
  @Perm('crm.inventory.manage', 'settings.manage') @Get('crm/sheets/charges') async chargeSheetGet(@Res() res: any) { const { spec, rows } = await this.chargeSheet(); return sendSheet(res, 'Project charges', await sheetXlsx(spec, rows)); }
  @Perm('crm.inventory.manage', 'settings.manage') @Post('crm/sheets/charges/preview') @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 8 << 20 } }))
  async chargeSheetPreview(@UploadedFile() file: any) { const { spec, rows } = await this.chargeSheet(); return sheetPreview(spec, file, rows, r => `${r.project} – ${r.name}`); }
  @Perm('crm.inventory.manage', 'settings.manage') @Post('crm/sheets/charges/apply') async chargeSheetApply(@Body() b: any, @User() u: AuthUser) {
    const { spec, rows } = await this.chargeSheet();
    return sheetApply(spec, b, rows, async (id, set) => {
      const row = rows.find((r: any) => r.id === id); const list = (await this.db.q('SELECT *, value::float, gst_pct::float, min_amt::float, max_amt::float FROM crm_project_charges WHERE project_id=$1 ORDER BY sort, id', [row.project_id]));
      await this.save(String(row.project_id), { charges: list.map((x: any) => x.id === id ? { ...x, ...set } : x) }, u);
    });
  }
  /** Replace the project's charge list (admin / authorised). */
  @Perm('crm.inventory.manage', 'settings.manage') @Put('crm/projects/:id/charges') async save(@Param('id') id: string, @Body() b: any, @User() u: AuthUser) {
    const p = await this.db.one('SELECT id FROM projects WHERE id=$1', [idParam(id)]); if (!p) throw new NotFoundException('Project not found');
    const rows = Array.isArray(b?.charges) ? b.charges : []; if (rows.length > 40) throw new BadRequestException('At most 40 charges');
    const names = new Set<string>();
    const clean = rows.map((x: any, i: number) => {
      const name = String(x?.name ?? '').trim().slice(0, 80); if (!name) throw new BadRequestException(`Row ${i + 1}: name is required`);
      if (names.has(name.toLowerCase())) throw new BadRequestException(`"${name}" is twice in the list`); names.add(name.toLowerCase());
      let eng: any; try { eng = cleanCharge(x, i); } catch (e: any) { throw new BadRequestException(e.message); }
      return { ...eng, paid_to: ['builder', 'government', 'other'].includes(x?.paid_to) ? x.paid_to : 'builder', applies_to: x?.applies_to ? String(x.applies_to).slice(0, 40) : null, optional: !!x?.optional, collect: ['separate', 'booking', 'agreement', 'possession'].includes(x?.collect) ? x.collect : 'separate', note: x?.note ? String(x.note).slice(0, 300) : null, grp: x?.grp ? String(x.grp).slice(0, 60) : null, is_active: x?.is_active !== false, sort: i };
    });
    try { computeCharges(clean, { agreement: 2500000, jantri: 2500000, area: 1000 }); } catch (e: any) { throw new BadRequestException(e.message); }
    await this.db.tx(async c => {
      await c.query(`DELETE FROM crm_project_charges WHERE project_id=$1 AND NOT (lower(name) = ANY($2::text[]))`, [p.id, [...names]]);
      for (const x of clean) await c.query(`INSERT INTO crm_project_charges(project_id, name, calc, value, paid_to, applies_to, optional, note, is_active, sort, grp, collect, base, of_charges, slabs, formula, gst_pct, min_amt, max_amt, round_to) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20)
        ON CONFLICT (project_id, name) DO UPDATE SET calc=EXCLUDED.calc, value=EXCLUDED.value, paid_to=EXCLUDED.paid_to, applies_to=EXCLUDED.applies_to, optional=EXCLUDED.optional, note=EXCLUDED.note, is_active=EXCLUDED.is_active, sort=EXCLUDED.sort, grp=EXCLUDED.grp, collect=EXCLUDED.collect,
          base=EXCLUDED.base, of_charges=EXCLUDED.of_charges, slabs=EXCLUDED.slabs, formula=EXCLUDED.formula, gst_pct=EXCLUDED.gst_pct, min_amt=EXCLUDED.min_amt, max_amt=EXCLUDED.max_amt, round_to=EXCLUDED.round_to`,
        [p.id, x.name, x.calc, x.value, x.paid_to, x.applies_to, x.optional, x.note, x.is_active, x.sort, x.grp, x.collect, x.base, x.of_charges, x.slabs ? JSON.stringify(x.slabs) : null, x.formula, x.gst_pct, x.min_amt, x.max_amt, x.round_to]);
    });
    await this.audit.log(u, 'crm.charges.update', 'project', p.id, null, { charges: clean.length });
    return this.list(String(p.id));
  }
  /** Live cost sheet for unsaved charges: unit (or area + rate / agreement typed in) → every charge with how it was worked out. */
  @Perm('crm.inventory', 'crm.bookings', 'crm.leads.own') @Post('crm/projects/:id/charges/preview') async preview(@Param('id') id: string, @Body() b: any) {
    const p = await this.db.one('SELECT id, crm_type, profile FROM projects WHERE id=$1', [idParam(id)]); if (!p) throw new NotFoundException('Project not found');
    let ctx: Ctx; let category: string | null = b?.category ?? null;
    if (b?.unit_id) { const x = await this.db.one('SELECT id, rate::float, project_id FROM crm_units WHERE id=$1', [idParam(String(b.unit_id))]); if (!x || x.project_id !== p.id) throw new NotFoundException('Unit not found');
      const agr = Number(b?.agreement) > 0 ? Number(b.agreement) : 0; const u = await unitCtx(this.db.pool, x.id, agr); ctx = u.ctx; category = u.category; if (!(agr > 0)) ctx.agreement = ctx.jantri ?? ctx.price ?? 0; }
    else { const area = Number(b?.area) || 0, rate = Number(b?.rate) || 0; const jv = area * rate; ctx = { agreement: Number(b?.agreement) > 0 ? Number(b.agreement) : jv, jantri: jv, area, saleable: area, construction: area, plot: area, floor: Number(b?.floor) || 0 }; }
    const rows = Array.isArray(b?.charges) ? b.charges : null;
    let list: any[];
    if (rows) { list = rows.filter((x: any) => x?.is_active !== false && (!x?.optional || b?.with_optional) && (!x?.applies_to || !category || String(x.applies_to).toLowerCase() === String(category).toLowerCase()))
      .map((x: any, i: number) => { try { return { ...x, ...cleanCharge(x, i) }; } catch (e: any) { throw new BadRequestException(e.message); } }); }
    else list = await projectCharges(this.db.pool, p.id, category, b?.with_optional ? null : []);
    let out: any[]; try { out = computeCharges(list, ctx); } catch (e: any) { throw new BadRequestException(e.message); }
    const sum = (f: (x: any) => boolean) => r2(out.filter(f).reduce((a, x) => a + x.amount, 0));
    return { ctx, charges: out.map(x => ({ name: x.name, amount: x.amount, base_amount: x.base_amount, gst_amount: x.gst_amount, explain: x.explain, paid_to: x.paid_to })), builder_charges: sum(x => x.paid_to === 'builder'), government_charges: sum(x => x.paid_to === 'government'), total: r2(ctx.agreement + sum(() => true)) };
  }
  /** Work the booking's charges out again (after the price or the project list changed); optional charges chosen by id. */
  @Perm('crm.bookings') @Put('crm/bookings/:id/charges') async recalc(@Param('id') id: string, @Body() b: any, @User() u: AuthUser) {
    const bk = await this.db.one(`SELECT id FROM crm_bookings WHERE id=$1 AND status='active'`, [idParam(id)]); if (!bk) throw new NotFoundException('Booking not found');
    const chosen = Array.isArray(b?.optional_ids) ? b.optional_ids.map((x: any) => Number(x)).filter(Number.isInteger) : [];
    await this.db.tx(c => applyCharges(c, bk.id, chosen));
    await this.audit.log(u, 'crm.booking.charges', 'crm_booking', bk.id, null, { optional: chosen });
    return costSheet(this.db.pool, bk.id);
  }
}
