import { BadRequestException, Body, Controller, Get, NotFoundException, Param, Put } from '@nestjs/common';
import { Db, Q } from '../core/db';
import { Audit } from '../core/audit';
import { AuthUser, Perm, User } from '../core/auth';
import { idParam } from '../core/validate';

/** Ready list the admin can start from – values are only suggestions, every project sets its own. */
export const CHARGE_PRESETS = [
  { name: 'GST', calc: 'pct', value: 5, paid_to: 'government', note: 'On agreement value. Usually 5% (1% affordable housing) for under-construction homes, 12%/18% commercial – confirm with CA.' },
  { name: 'Stamp duty', calc: 'pct', value: 4.9, paid_to: 'government', note: 'On agreement value (Gujarat 4.9%).' },
  { name: 'Registration fee', calc: 'pct', value: 1, paid_to: 'government', note: 'On agreement value.' },
  { name: 'DGVCL / electricity connection', calc: 'fixed', value: 0, paid_to: 'builder' },
  { name: 'Gram panchayat / local body', calc: 'fixed', value: 0, paid_to: 'builder' },
  { name: 'Legal & documentation', calc: 'fixed', value: 0, paid_to: 'builder' },
  { name: 'Maintenance deposit', calc: 'per_sqft', value: 0, paid_to: 'builder' },
  { name: 'Advance maintenance (1 year)', calc: 'per_sqft', value: 0, paid_to: 'builder' },
  { name: 'Car parking', calc: 'fixed', value: 0, paid_to: 'builder', optional: true },
  { name: 'DG backup', calc: 'fixed', value: 0, paid_to: 'builder', optional: true },
  { name: 'Water connection', calc: 'fixed', value: 0, paid_to: 'builder' },
  { name: 'Club house membership', calc: 'fixed', value: 0, paid_to: 'builder', optional: true },
];
const r2 = (n: number) => Math.round(n * 100) / 100;

/** Work out the charges of a booking from its project's list (agreement value = price − discount). Optional charges only if chosen. */
export async function applyCharges(c: Q, bookingId: number, chosen?: number[] | null) {
  const b = (await c.query(`SELECT b.id, (b.price-b.discount)::float agr, x.project_id, x.category, COALESCE(x.saleable_sqft, x.area_sqft, x.carpet_sqft)::float sqft FROM crm_bookings b JOIN crm_units x ON x.id=b.unit_id WHERE b.id=$1`, [bookingId])).rows[0];
  if (!b) return [];
  const list = (await c.query(`SELECT * FROM crm_project_charges WHERE project_id=$1 AND is_active AND (applies_to IS NULL OR lower(applies_to)=lower(COALESCE($2,''))) ORDER BY sort, id`, [b.project_id, b.category])).rows
    .filter((x: any) => !x.optional || (chosen ?? []).includes(x.id));
  await c.query('DELETE FROM crm_booking_charges WHERE booking_id=$1', [bookingId]);
  const out = [];
  for (const [i, x] of list.entries()) {
    const v = Number(x.value); const amt = x.calc === 'pct' ? r2(b.agr * v / 100) : x.calc === 'per_sqft' ? r2(v * (b.sqft ?? 0)) : v;
    if (amt <= 0) continue;
    out.push((await c.query('INSERT INTO crm_booking_charges(booking_id, name, calc, value, amount, paid_to, sort) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *', [bookingId, x.name, x.calc, v, amt, x.paid_to, i])).rows[0]);
  }
  return out;
}
/** Cost sheet: agreement value + every charge = total cost to the buyer. */
export async function costSheet(c: Q, bookingId: number) {
  const b = (await c.query(`SELECT (price-discount)::float agr FROM crm_bookings WHERE id=$1`, [bookingId])).rows[0]; if (!b) return null;
  const charges = (await c.query('SELECT name, calc, value::float, amount::float, paid_to FROM crm_booking_charges WHERE booking_id=$1 ORDER BY sort, id', [bookingId])).rows;
  const sum = (f: (x: any) => boolean) => r2(charges.filter(f).reduce((a: number, x: any) => a + x.amount, 0));
  return { agreement_value: b.agr, charges, builder_charges: sum(x => x.paid_to === 'builder'), government_charges: sum(x => x.paid_to === 'government'), other_charges: sum(x => x.paid_to === 'other'), total: r2(b.agr + sum(() => true)) };
}

@Controller()
export class CrmChargesController {
  constructor(private db: Db, private audit: Audit) {}
  @Perm('crm.inventory', 'crm.bookings', 'crm.leads.own') @Get('crm/projects/:id/charges') async list(@Param('id') id: string) {
    const p = await this.db.one('SELECT id, name FROM projects WHERE id=$1', [idParam(id)]); if (!p) throw new NotFoundException('Project not found');
    return { project: p, charges: await this.db.q('SELECT *, value::float FROM crm_project_charges WHERE project_id=$1 ORDER BY sort, id', [p.id]), presets: CHARGE_PRESETS };
  }
  /** Replace the project's charge list (admin / authorised). */
  @Perm('crm.inventory.manage', 'settings.manage') @Put('crm/projects/:id/charges') async save(@Param('id') id: string, @Body() b: any, @User() u: AuthUser) {
    const p = await this.db.one('SELECT id FROM projects WHERE id=$1', [idParam(id)]); if (!p) throw new NotFoundException('Project not found');
    const rows = Array.isArray(b?.charges) ? b.charges : []; if (rows.length > 40) throw new BadRequestException('At most 40 charges');
    const names = new Set<string>();
    const clean = rows.map((x: any, i: number) => {
      const name = String(x?.name ?? '').trim().slice(0, 80); if (!name) throw new BadRequestException(`Row ${i + 1}: name is required`);
      if (names.has(name.toLowerCase())) throw new BadRequestException(`"${name}" is twice in the list`); names.add(name.toLowerCase());
      if (!['pct', 'fixed', 'per_sqft'].includes(x?.calc)) throw new BadRequestException(`${name}: choose %, fixed ₹ or ₹ per sq ft`);
      const value = Number(x?.value); if (!(value >= 0) || (x.calc === 'pct' && value > 100) || value > 1e9) throw new BadRequestException(`${name}: wrong value`);
      return { name, calc: x.calc, value, paid_to: ['builder', 'government', 'other'].includes(x?.paid_to) ? x.paid_to : 'builder', applies_to: x?.applies_to ? String(x.applies_to).slice(0, 40) : null, optional: !!x?.optional, note: x?.note ? String(x.note).slice(0, 300) : null, is_active: x?.is_active !== false, sort: i };
    });
    await this.db.tx(async c => {
      await c.query(`DELETE FROM crm_project_charges WHERE project_id=$1 AND NOT (lower(name) = ANY($2::text[]))`, [p.id, [...names]]);
      for (const x of clean) await c.query(`INSERT INTO crm_project_charges(project_id, name, calc, value, paid_to, applies_to, optional, note, is_active, sort) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
        ON CONFLICT (project_id, name) DO UPDATE SET calc=EXCLUDED.calc, value=EXCLUDED.value, paid_to=EXCLUDED.paid_to, applies_to=EXCLUDED.applies_to, optional=EXCLUDED.optional, note=EXCLUDED.note, is_active=EXCLUDED.is_active, sort=EXCLUDED.sort`,
        [p.id, x.name, x.calc, x.value, x.paid_to, x.applies_to, x.optional, x.note, x.is_active, x.sort]);
    });
    await this.audit.log(u, 'crm.charges.update', 'project', p.id, null, { charges: clean.length });
    return this.list(String(p.id));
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
