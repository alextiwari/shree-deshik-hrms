import { BadRequestException, Body, ConflictException, Controller, ForbiddenException, Get, NotFoundException, Param, Post, Query, Res, StreamableFile, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import ExcelJS from 'exceljs';
import { Db, Q } from '../core/db';
import { Audit } from '../core/audit';
import { Files } from '../core/files';
import { Notify } from '../core/notify';
import { AuthUser, Perm, User, can } from '../core/auth';
import { idParam, pick } from '../core/validate';
import { istDate } from './calc';

/**
 * (67-72) Material stock per site.
 *  IN (purchase, with bill) · USED (consumed at site) · OUT (returned / scrapped) · TRANSFER site → site · ADJUST (stock count correction)
 *  A transfer leaves the sending site immediately ("in transit") and is added to the receiving site when its supervisor confirms receipt
 *  (shortages are recorded). Every entry notifies Founder, Director, Admin, Manager & Accountant (configurable), plus low-stock alerts.
 */
@Controller()
export class MaterialsController {
  constructor(private db: Db, private audit: Audit, private files: Files, private notify: Notify) {}

  /** Site Managers / supervisors work only with their own site. */
  private siteLimit(u: AuthUser): number | null { return !u.permissions.includes('*') && u.role === 'site_manager' ? u.siteId : null; }
  private assertSite(u: AuthUser, ...sites: (number | null | undefined)[]) {
    const lim = this.siteLimit(u); if (lim == null) return;
    if (!sites.some(s => s === lim)) throw new ForbiddenException('You can only make entries for your own site');
  }

  @Perm('materials.read') @Get('materials/stock') async stock(@Query('site_id') site: string, @User() u: AuthUser) {
    const lim = this.siteLimit(u); const p: any[] = []; const w: string[] = ['s.is_active'];
    if (site) { p.push(idParam(site)); w.push(`s.id=$${p.length}`); }
    const sites = await this.db.q(`SELECT s.id, s.name, p.name project_name, s.address FROM sites s LEFT JOIN projects p ON p.id=s.project_id WHERE ${w.join(' AND ')} ORDER BY s.name`, p);
    const rows = await this.db.q(`SELECT ms.site_id, m.id material_id, m.name, m.unit, m.category, m.min_stock, round(ms.qty, 3) qty FROM material_stock ms JOIN materials m ON m.id=ms.material_id WHERE ms.qty <> 0 ORDER BY m.category, m.name`);
    const transit = await this.db.q(`SELECT to_site_id site_id, count(*)::int n FROM material_movements WHERE kind='transfer' AND status='in_transit' GROUP BY to_site_id`);
    return sites.map((s: any) => { const items = rows.filter((r: any) => r.site_id === s.id).map((r: any) => ({ ...r, qty: Number(r.qty), min_stock: Number(r.min_stock), low: Number(r.min_stock) > 0 && Number(r.qty) < Number(r.min_stock) }));
      return { ...s, my_site: lim === s.id, items, low_count: items.filter((i: any) => i.low).length, incoming_transfers: transit.find((t: any) => t.site_id === s.id)?.n ?? 0 }; });
  }

  @Perm('materials.read') @Get('materials/movements') async movements(@Query() q: any) {
    const p: any[] = []; const w: string[] = ['TRUE'];
    if (q.site_id) { p.push(idParam(q.site_id)); w.push(`(mm.site_id=$${p.length} OR mm.from_site_id=$${p.length} OR mm.to_site_id=$${p.length})`); }
    if (q.material_id) { p.push(idParam(q.material_id)); w.push(`mm.material_id=$${p.length}`); }
    if (q.kind && ['in', 'used', 'out', 'transfer', 'adjust'].includes(q.kind)) { p.push(q.kind); w.push(`mm.kind=$${p.length}`); }
    if (q.status === 'in_transit') w.push(`mm.status='in_transit'`);
    if (q.from && /^\d{4}-\d{2}-\d{2}$/.test(q.from)) { p.push(q.from); w.push(`mm.movement_date >= $${p.length}`); }
    if (q.to && /^\d{4}-\d{2}-\d{2}$/.test(q.to)) { p.push(q.to); w.push(`mm.movement_date <= $${p.length}`); }
    return this.db.q(`SELECT mm.*, m.name material, m.unit, s.name site, fs.name from_site, ts.name to_site, u.email created_by_email, ce.first_name || ' ' || COALESCE(ce.last_name,'') created_by_name, re.first_name || ' ' || COALESCE(re.last_name,'') received_by_name
      FROM material_movements mm JOIN materials m ON m.id=mm.material_id LEFT JOIN sites s ON s.id=mm.site_id LEFT JOIN sites fs ON fs.id=mm.from_site_id LEFT JOIN sites ts ON ts.id=mm.to_site_id
      LEFT JOIN users u ON u.id=mm.created_by LEFT JOIN employees ce ON ce.id=u.employee_id LEFT JOIN users ru ON ru.id=mm.received_by LEFT JOIN employees re ON re.id=ru.employee_id
      WHERE ${w.join(' AND ')} ORDER BY mm.id DESC LIMIT 500`, p);
  }

  @Perm('materials.write') @Post('materials/files') @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 8 << 20 } }))
  upload(@UploadedFile() file: any, @User() u: AuthUser) { return this.files.save(file, 'material', u.employeeId, u); }

  private async qtyAt(c: Q, siteId: number, materialId: number) { return Number((await c.query('SELECT COALESCE((SELECT qty FROM material_stock WHERE site_id=$1 AND material_id=$2),0) q', [siteId, materialId])).rows[0].q); }

  @Perm('materials.write') @Post('materials/movements') async create(@Body() b: any, @User() u: AuthUser) {
    const d = pick(b, { kind: { type: 'string', required: true, enum: ['in', 'used', 'out', 'transfer', 'adjust'] }, material_id: { type: 'int', required: true }, site_id: 'int', from_site_id: 'int', to_site_id: 'int',
      quantity: { type: 'number', required: true }, rate: { type: 'number', min: 0 }, supplier: 'string', bill_no: 'string', vehicle_no: 'string', driver_name: 'string', note: 'text', photo_file_id: 'uuid', bill_file_id: 'uuid', movement_date: 'date' });
    if (d.kind === 'adjust' && !can(u, 'materials.manage')) throw new ForbiddenException('Only stock managers can adjust stock');
    if (d.kind !== 'adjust' && !(d.quantity > 0)) throw new BadRequestException('Quantity must be more than 0');
    if (d.kind === 'adjust' && (d.quantity === 0 || !d.note)) throw new BadRequestException('Adjustment needs a quantity (+/-) and a reason');
    if (d.kind === 'transfer') { if (!d.from_site_id || !d.to_site_id || d.from_site_id === d.to_site_id) throw new BadRequestException('Choose different "from" and "to" sites'); this.assertSite(u, d.from_site_id, d.to_site_id); }
    else { if (!d.site_id) throw new BadRequestException('Choose the site'); this.assertSite(u, d.site_id); }
    const m = await this.db.one('SELECT * FROM materials WHERE id=$1 AND is_active', [d.material_id]); if (!m) throw new BadRequestException('Unknown material');
    const r = await this.db.tx(async c => {
      await c.query('SELECT pg_advisory_xact_lock(7701, $1)', [d.material_id]);
      const src = d.kind === 'transfer' ? d.from_site_id : d.site_id;
      if (['used', 'out', 'transfer'].includes(d.kind)) { const have = await this.qtyAt(c, src, d.material_id); if (d.quantity > have) throw new ConflictException(`Only ${have} ${m.unit} of ${m.name} in stock at this site`); }
      const no = 'MAT-' + String((await c.query(`SELECT nextval('material_movement_seq') n`)).rows[0].n).padStart(5, '0');
      const row = (await c.query(`INSERT INTO material_movements(movement_no, kind, material_id, site_id, from_site_id, to_site_id, quantity, rate, amount, supplier, bill_no, vehicle_no, driver_name, note, photo_file_id, bill_file_id, status, movement_date, created_by)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18::date,$19) RETURNING *`,
        [no, d.kind, d.material_id, d.kind === 'transfer' ? null : d.site_id, d.kind === 'transfer' ? d.from_site_id : null, d.kind === 'transfer' ? d.to_site_id : null, d.quantity, d.rate ?? null, d.rate != null ? Math.round(d.rate * Math.abs(d.quantity) * 100) / 100 : null,
          d.supplier ?? null, d.bill_no ?? null, d.vehicle_no ?? null, d.driver_name ?? null, d.note ?? null, d.photo_file_id ?? null, d.bill_file_id ?? null, d.kind === 'transfer' ? 'in_transit' : 'done', d.movement_date ?? istDate(), u.userId])).rows[0];
      await this.audit.log(u, `material.${d.kind}`, 'material_movements', row.id, null, row, c);
      return row;
    });
    await this.announce(r.id, 'created');
    return r;
  }

  /** Receiving site confirms the transfer (quantity actually received; shortage is recorded). */
  @Perm('materials.write') @Post('materials/movements/:id/receive') async receive(@Param('id') id: string, @Body() b: any, @User() u: AuthUser) {
    const d = pick(b, { received_qty: { type: 'number', required: true, min: 0 }, received_note: 'text' });
    const r = await this.db.tx(async c => {
      const mv = (await c.query('SELECT * FROM material_movements WHERE id=$1 FOR UPDATE', [idParam(id)])).rows[0];
      if (!mv || mv.kind !== 'transfer') throw new NotFoundException('Transfer not found');
      if (mv.status !== 'in_transit') throw new ConflictException('This transfer is already ' + mv.status);
      this.assertSite(u, mv.to_site_id);
      if (d.received_qty > Number(mv.quantity)) throw new BadRequestException(`Received cannot be more than sent (${mv.quantity})`);
      if (d.received_qty < Number(mv.quantity) && !d.received_note) throw new BadRequestException('Write why less was received');
      const row = (await c.query(`UPDATE material_movements SET status='received', received_qty=$2, received_note=$3, received_by=$4, received_at=now() WHERE id=$1 RETURNING *`, [mv.id, d.received_qty, d.received_note ?? null, u.userId])).rows[0];
      await this.audit.log(u, 'material.receive', 'material_movements', mv.id, mv, row, c); return row;
    });
    await this.announce(r.id, 'received');
    return r;
  }

  @Perm('materials.manage') @Post('materials/movements/:id/cancel') async cancel(@Param('id') id: string, @Body() b: any, @User() u: AuthUser) {
    const d = pick(b, { reason: { type: 'text', required: true } });
    const r = await this.db.tx(async c => {
      const mv = (await c.query('SELECT * FROM material_movements WHERE id=$1 FOR UPDATE', [idParam(id)])).rows[0]; if (!mv) throw new NotFoundException();
      if (mv.status === 'cancelled') throw new ConflictException('Already cancelled');
      const row = (await c.query(`UPDATE material_movements SET status='cancelled', note=COALESCE(note || ' · ', '') || 'Cancelled: ' || $2 WHERE id=$1 RETURNING *`, [mv.id, d.reason])).rows[0];
      await this.audit.log(u, 'material.cancel', 'material_movements', mv.id, mv, row, c); return row;
    });
    await this.announce(r.id, 'cancelled'); return r;
  }

  /** Notify Founder, Director, Admin, Manager, Accountant (setting material_notify.roles) + the receiving site's supervisor; low-stock alert. */
  private async announce(id: number, what: 'created' | 'received' | 'cancelled') {
    try {
      const mv = await this.db.one(`SELECT mm.*, m.name material, m.unit, m.min_stock, s.name site, fs.name from_site, ts.name to_site, ce.first_name || ' ' || COALESCE(ce.last_name,'') by_name
        FROM material_movements mm JOIN materials m ON m.id=mm.material_id LEFT JOIN sites s ON s.id=mm.site_id LEFT JOIN sites fs ON fs.id=mm.from_site_id LEFT JOIN sites ts ON ts.id=mm.to_site_id
        LEFT JOIN users u ON u.id=COALESCE(mm.received_by, mm.created_by) LEFT JOIN employees ce ON ce.id=u.employee_id WHERE mm.id=$1`, [id]);
      const cfg = (await this.db.one(`SELECT value FROM system_settings WHERE key='material_notify'`))?.value ?? {};
      const roles: string[] = cfg.roles ?? ['super_admin', 'admin', 'founder', 'director', 'accountant'];
      const users = (await this.db.q(`SELECT u.id FROM users u JOIN roles r ON r.id=u.role_id WHERE u.is_active AND r.key = ANY($1::text[])`, [roles])).map((x: any) => x.id);
      const q = `${Number(mv.quantity)} ${mv.unit} ${mv.material}`; const by = mv.by_name?.trim() ? ` · by ${mv.by_name.trim()}` : '';
      let title = '', body = '';
      if (what === 'cancelled') { title = `Material entry cancelled · ${mv.movement_no}`; body = `${q} · ${mv.note ?? ''}`; }
      else if (mv.kind === 'transfer' && what === 'received') { title = `Material received at ${mv.to_site}`; body = `${Number(mv.received_qty)} of ${q} from ${mv.from_site}${Number(mv.received_qty) < Number(mv.quantity) ? ` · SHORT ${Number(mv.quantity) - Number(mv.received_qty)} ${mv.unit}: ${mv.received_note}` : ''}${by}`; }
      else if (mv.kind === 'transfer') { title = `Material transfer: ${mv.from_site} → ${mv.to_site}`; body = `${q}${mv.vehicle_no ? ` · vehicle ${mv.vehicle_no}` : ''}${mv.driver_name ? ` · driver ${mv.driver_name}` : ''}${by}`;
        const sup = (await this.db.q(`SELECT u.id FROM users u JOIN roles r ON r.id=u.role_id JOIN employees e ON e.id=u.employee_id WHERE u.is_active AND r.key='site_manager' AND e.site_id=$1`, [mv.to_site_id])).map((x: any) => x.id); users.push(...sup); }
      else { const verb = { in: 'IN (received)', used: 'USED', out: 'OUT', adjust: 'ADJUSTED' }[mv.kind as string]; title = `Material ${verb} · ${mv.site}`; body = `${q}${mv.supplier ? ` · from ${mv.supplier}` : ''}${mv.amount ? ` · ₹${Number(mv.amount).toLocaleString('en-IN')}` : ''}${by}`; }
      await this.notify.send(users, title, body, 'material', { type: 'material_movements', id });
      if (cfg.low_stock_alert !== false && what !== 'received') {
        const site = mv.kind === 'transfer' ? mv.from_site_id : mv.site_id; const left = Number((await this.db.one('SELECT COALESCE((SELECT qty FROM material_stock WHERE site_id=$1 AND material_id=$2),0) q', [site, mv.material_id])).q);
        if (Number(mv.min_stock) > 0 && left < Number(mv.min_stock)) await this.notify.send(users, `Low stock: ${mv.material} at ${mv.kind === 'transfer' ? mv.from_site : mv.site}`, `Only ${left} ${mv.unit} left (minimum ${Number(mv.min_stock)})`, 'material', { type: 'material_movements', id });
      }
    } catch (e) { /* notifications never block the entry */ }
  }

  /** (72) Monthly report per site & material: opening, in, received, used/out, sent, adjust, closing. */
  @Perm('materials.read') @Get('materials/report') async report(@Query('from') from: string, @Query('to') to: string, @Query('format') format: string, @Res({ passthrough: true }) res: any) {
    const today = istDate();
    from = /^\d{4}-\d{2}-\d{2}$/.test(from || '') ? from : today.slice(0, 8) + '01'; to = /^\d{4}-\d{2}-\d{2}$/.test(to || '') ? to : today;
    const rows = await this.db.q(`WITH mv AS (
        SELECT site_id s, material_id, movement_date d, CASE WHEN kind='in' THEN quantity ELSE 0 END inq, 0::numeric recv, CASE WHEN kind IN ('used','out') THEN quantity ELSE 0 END outq, 0::numeric sent, CASE WHEN kind='adjust' THEN quantity ELSE 0 END adj FROM material_movements WHERE kind IN ('in','used','out','adjust') AND status<>'cancelled'
        UNION ALL SELECT from_site_id, material_id, movement_date, 0, 0, 0, quantity, 0 FROM material_movements WHERE kind='transfer' AND status<>'cancelled'
        UNION ALL SELECT to_site_id, material_id, (received_at AT TIME ZONE 'Asia/Kolkata')::date, 0, received_qty, 0, 0, 0 FROM material_movements WHERE kind='transfer' AND status='received')
      SELECT si.name site, m.name material, m.unit,
        round(sum(CASE WHEN d < $1 THEN inq+recv+adj-outq-sent ELSE 0 END),3) opening, round(sum(CASE WHEN d BETWEEN $1 AND $2 THEN inq ELSE 0 END),3) purchased,
        round(sum(CASE WHEN d BETWEEN $1 AND $2 THEN recv ELSE 0 END),3) received, round(sum(CASE WHEN d BETWEEN $1 AND $2 THEN outq ELSE 0 END),3) used_out,
        round(sum(CASE WHEN d BETWEEN $1 AND $2 THEN sent ELSE 0 END),3) sent, round(sum(CASE WHEN d BETWEEN $1 AND $2 THEN adj ELSE 0 END),3) adjusted,
        round(sum(CASE WHEN d <= $2 THEN inq+recv+adj-outq-sent ELSE 0 END),3) closing
      FROM mv JOIN sites si ON si.id=mv.s JOIN materials m ON m.id=mv.material_id GROUP BY si.name, m.name, m.unit ORDER BY si.name, m.name`, [from, to]);
    if (format !== 'xlsx') return { from, to, rows };
    const wb = new ExcelJS.Workbook(); const ws = wb.addWorksheet('Material stock');
    ws.columns = ['site', 'material', 'unit', 'opening', 'purchased', 'received', 'used_out', 'sent', 'adjusted', 'closing'].map(k => ({ header: k.replace('_', ' / ').toUpperCase(), key: k, width: k === 'material' || k === 'site' ? 26 : 12 }));
    rows.forEach((r: any) => ws.addRow(r)); ws.getRow(1).font = { bold: true };
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'); res.setHeader('Content-Disposition', `attachment; filename="material-stock-${from}-to-${to}.xlsx"`);
    return new StreamableFile(Buffer.from(await wb.xlsx.writeBuffer()));
  }
}
