import { BadRequestException, Body, Controller, ForbiddenException, Get, NotFoundException, Param, Post, Query } from '@nestjs/common';
import { Db } from '../core/db';
import { Audit } from '../core/audit';
import { Files } from '../core/files';
import { Notify } from '../core/notify';
import { AuthUser, Perm, User, can } from '../core/auth';
import { idParam, pick } from '../core/validate';
import { istDate } from './calc';
import { MaterialsController } from './materials';

const bosses = (db: Db, roles = ['super_admin', 'admin', 'founder', 'director', 'accountant']) => db.q(`SELECT u.id FROM users u JOIN roles r ON r.id=u.role_id WHERE u.is_active AND r.key = ANY($1::text[])`, [roles]).then(r => r.map((x: any) => x.id as number));
const siteOps = (u: AuthUser) => can(u, '*') || can(u, 'materials.write') || can(u, 'tasks.manage');

/** Update E: material requests, suppliers, purchase orders, bills & payments, contractors & labour, vehicles & fuel, safety / quality checks, project progress, drawings. */
@Controller()
export class OperationsController {
  private mat: MaterialsController;
  constructor(private db: Db, private audit: Audit, private files: Files, private notify: Notify) { this.mat = new MaterialsController(db, audit, files, notify); }
  private async no(prefix: string, table: string) { const n = (await this.db.one(`SELECT count(*)::int + 1 n FROM ${table}`)).n; return `${prefix}-${String(n).padStart(4, '0')}`; }
  private items(raw: any, withRate = false) {
    if (!Array.isArray(raw) || !raw.length || raw.length > 40) throw new BadRequestException('Add at least one material');
    return raw.map((x: any) => { const q = Number(x.qty); if (!Number(x.material_id) || !(q > 0)) throw new BadRequestException('Each line needs a material and quantity'); return { material_id: Number(x.material_id), qty: q, ...(withRate ? { rate: Math.max(0, Number(x.rate) || 0) } : {}), note: x.note ? String(x.note).slice(0, 200) : undefined }; });
  }
  private async withNames(items: any[]) { const m = new Map((await this.db.q('SELECT id, name, unit FROM materials')).map((x: any) => [x.id, x])); return items.map(i => ({ ...i, name: (m.get(i.material_id) as any)?.name, unit: (m.get(i.material_id) as any)?.unit })); }

  // ---------- (18) material request: site asks → Admin / Manager approves → PO or transfer
  @Get('material-requests') async requests(@Query('status') st: string, @User() u: AuthUser) {
    if (!can(u, 'materials.read')) throw new ForbiddenException();
    const rows = await this.db.q(`SELECT r.*, s.name site, COALESCE(e.first_name || ' ' || COALESCE(e.last_name,''), us.email) requested_by_name FROM material_requests r JOIN sites s ON s.id=r.site_id LEFT JOIN users us ON us.id=r.requested_by LEFT JOIN employees e ON e.id=us.employee_id
      ${st ? 'WHERE r.status=$1' : ''} ORDER BY (r.status <> 'pending'), r.id DESC LIMIT 300`, st ? [st] : []);
    for (const r of rows) r.items = await this.withNames(r.items); return rows;
  }
  @Perm('materials.write') @Post('material-requests') async request(@Body() b: any, @User() u: AuthUser) {
    const d = pick(b, { site_id: { type: 'int', required: true }, needed_by: 'date', note: 'text' }); const items = this.items(b?.items);
    const r = await this.db.one('INSERT INTO material_requests(req_no, site_id, requested_by, items, needed_by, note) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *', [await this.no('MR', 'material_requests'), d.site_id, u.userId, JSON.stringify(items), d.needed_by ?? null, d.note ?? null]);
    const site = await this.db.one('SELECT name FROM sites WHERE id=$1', [d.site_id]); const named = await this.withNames(items);
    await this.notify.send((await bosses(this.db)).filter(x => x !== u.userId), `📦 Material माँग: ${site?.name}`, named.map(i => `${i.name} ${i.qty} ${i.unit}`).join(', ') + (d.needed_by ? ` · ${d.needed_by} तक` : ''), 'material', { type: 'material_requests', id: r.id });
    await this.audit.log(u, 'create', 'material_requests', r.id, null, r); return r;
  }
  @Perm('materials.manage', 'purchase.manage') @Post('material-requests/:id/decide') async decideReq(@Param('id') id: string, @Body() b: any, @User() u: AuthUser) {
    const d = pick(b, { decision: { type: 'string', required: true, enum: ['approved', 'rejected', 'sent', 'received', 'cancelled'] }, note: 'text' });
    const r = await this.db.one('UPDATE material_requests SET status=$2, decided_by=$3, decided_at=now(), decision_note=COALESCE($4, decision_note) WHERE id=$1 RETURNING *', [idParam(id), d.decision, u.userId, d.note ?? null]); if (!r) throw new NotFoundException();
    if (r.requested_by && r.requested_by !== u.userId) await this.notify.send([r.requested_by], `Material माँग ${r.req_no}: ${({ approved: 'approved ✓', rejected: 'मना', sent: 'भेज दिया 🚚', received: 'मिल गया ✓', cancelled: 'cancel' } as any)[d.decision]}`, d.note ?? '', 'material');
    await this.audit.log(u, d.decision, 'material_requests', r.id); return r;
  }

  // ---------- (78) suppliers + what we owe them
  @Get('suppliers') suppliers(@User() u: AuthUser) {
    if (!can(u, 'materials.read') && !can(u, 'purchase.manage')) throw new ForbiddenException();
    return this.db.q(`SELECT s.*, COALESCE((SELECT sum(amount) FROM supplier_bills b WHERE b.supplier_id=s.id),0) billed, COALESCE((SELECT sum(amount) FROM supplier_payments p WHERE p.supplier_id=s.id),0) paid,
        COALESCE((SELECT sum(amount) FROM supplier_bills b WHERE b.supplier_id=s.id),0) - COALESCE((SELECT sum(amount) FROM supplier_payments p WHERE p.supplier_id=s.id),0) due,
        (SELECT count(*) FROM purchase_orders o WHERE o.supplier_id=s.id)::int pos FROM suppliers s ORDER BY s.is_active DESC, s.name`).then(r => can(u, 'purchase.manage') ? r : r.map((x: any) => ({ ...x, bank_details: undefined, pan: undefined })));
  }
  @Perm('purchase.manage') @Post('suppliers') async saveSupplier(@Body() b: any, @User() u: AuthUser) {
    const d = pick(b, { id: 'int', name: { type: 'string', required: true }, phone: 'string', gstin: 'string', address: 'text', category: 'string', is_active: 'bool', pan: 'string', email: 'email', bank_details: 'text' });
    if (d.gstin && !/^[0-9A-Z]{15}$/.test(d.gstin.toUpperCase())) throw new BadRequestException('GSTIN must be 15 letters / digits');
    if (d.pan && !/^[A-Z]{5}[0-9]{4}[A-Z]$/.test(d.pan.toUpperCase())) throw new BadRequestException('PAN must look like ABCDE1234F');
    const r = d.id ? await this.db.one('UPDATE suppliers SET name=$2, phone=$3, gstin=$4, address=$5, category=$6, is_active=COALESCE($7,is_active) WHERE id=$1 RETURNING *', [d.id, d.name, d.phone ?? null, d.gstin?.toUpperCase() ?? null, d.address ?? null, d.category ?? null, d.is_active ?? null])
      : await this.db.one('INSERT INTO suppliers(name, phone, gstin, address, category) VALUES ($1,$2,$3,$4,$5) RETURNING *', [d.name, d.phone ?? null, d.gstin?.toUpperCase() ?? null, d.address ?? null, d.category ?? null]);
    if (r && (d.pan !== undefined || d.email !== undefined || d.bank_details !== undefined)) await this.db.q('UPDATE suppliers SET pan=COALESCE($2, pan), email=COALESCE($3, email), bank_details=COALESCE($4, bank_details) WHERE id=$1', [r.id, d.pan?.toUpperCase() ?? null, d.email ?? null, d.bank_details ?? null]);
    await this.audit.log(u, d.id ? 'update' : 'create', 'suppliers', r.id); return r;
  }
  @Perm('purchase.manage') @Get('suppliers/:id/ledger') async ledger(@Param('id') id: string) {
    const sid = idParam(id);
    const bills = await this.db.q(`SELECT 'bill' kind, b.id, b.bill_date d, b.bill_no ref, b.amount, b.gst_amount, b.file_id, o.po_no FROM supplier_bills b LEFT JOIN purchase_orders o ON o.id=b.po_id WHERE b.supplier_id=$1`, [sid]);
    const pays = await this.db.q(`SELECT 'payment' kind, id, paid_on d, COALESCE(reference, mode) ref, amount FROM supplier_payments WHERE supplier_id=$1`, [sid]);
    return [...bills, ...pays].sort((a: any, b: any) => String(a.d).localeCompare(String(b.d)));
  }
  @Perm('purchase.manage') @Post('supplier-bills') async bill(@Body() b: any, @User() u: AuthUser) {
    const d = pick(b, { supplier_id: { type: 'int', required: true }, po_id: 'int', bill_no: 'string', bill_date: { type: 'date', required: true }, amount: { type: 'money', required: true, min: 1 }, gst_amount: { type: 'money', min: 0 }, tds_amount: { type: 'money', min: 0 }, project_id: 'int', file_id: 'uuid', note: 'text' });
    const proj = d.project_id ?? (d.po_id ? (await this.db.one('SELECT s.project_id FROM purchase_orders po JOIN sites s ON s.id=po.site_id WHERE po.id=$1', [d.po_id]))?.project_id : null) ?? null;
    if ((d.tds_amount ?? 0) > d.amount + (d.gst_amount ?? 0)) throw new BadRequestException('TDS cannot be more than the bill');
    const r = await this.db.one('INSERT INTO supplier_bills(supplier_id, po_id, bill_no, bill_date, amount, gst_amount, file_id, note, created_by, project_id, tds_amount) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING *', [d.supplier_id, d.po_id ?? null, d.bill_no ?? null, d.bill_date, d.amount, d.gst_amount ?? 0, d.file_id ?? null, d.note ?? null, u.userId, proj, d.tds_amount ?? 0]);
    await this.audit.log(u, 'create', 'supplier_bills', r.id, null, r); return r;
  }
  @Perm('purchase.manage') @Post('supplier-payments') async pay(@Body() b: any, @User() u: AuthUser) {
    const d = pick(b, { supplier_id: { type: 'int', required: true }, bill_id: 'int', amount: { type: 'money', required: true, min: 1 }, mode: 'string', reference: 'string', paid_on: 'date' });
    const r = await this.db.one('INSERT INTO supplier_payments(supplier_id, bill_id, amount, mode, reference, paid_on, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *', [d.supplier_id, d.bill_id ?? null, d.amount, d.mode ?? null, d.reference ?? null, d.paid_on ?? istDate(), u.userId]);
    if (d.bill_id) await this.db.q('UPDATE supplier_bills SET paid=paid+$2 WHERE id=$1', [d.bill_id, d.amount]);
    await this.audit.log(u, 'create', 'supplier_payments', r.id, null, r); return r;
  }

  // ---------- (79) purchase orders: draft → approved → sent → received (stock IN at the site automatically)
  @Get('purchase-orders') async pos(@User() u: AuthUser) {
    if (!can(u, 'purchase.manage') && !can(u, 'materials.read')) throw new ForbiddenException();
    const rows = await this.db.q(`SELECT o.*, s.name supplier, s.phone supplier_phone, s.gstin, t.name site FROM purchase_orders o JOIN suppliers s ON s.id=o.supplier_id JOIN sites t ON t.id=o.site_id ORDER BY o.id DESC LIMIT 300`);
    for (const r of rows) r.items = await this.withNames(r.items); return rows;
  }
  @Perm('purchase.manage') @Post('purchase-orders') async createPo(@Body() b: any, @User() u: AuthUser) {
    const d = pick(b, { supplier_id: { type: 'int', required: true }, site_id: { type: 'int', required: true }, request_id: 'int', gst_percent: { type: 'number', min: 0, max: 28 }, expected_on: 'date', notes: 'text' });
    const items = this.items(b?.items, true); const sub = Math.round(items.reduce((a: number, i: any) => a + i.qty * i.rate, 0) * 100) / 100; const gp = d.gst_percent ?? 18; const gst = Math.round(sub * gp) / 100;
    const r = await this.db.one(`INSERT INTO purchase_orders(po_no, supplier_id, site_id, request_id, items, subtotal, gst_percent, gst_amount, total, expected_on, notes, created_by, status, approved_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) RETURNING *`,
      [await this.no('PO', 'purchase_orders'), d.supplier_id, d.site_id, d.request_id ?? null, JSON.stringify(items), sub, gp, gst, sub + gst, d.expected_on ?? null, d.notes ?? null, u.userId, (can(u, '*') || ['founder', 'director', 'admin'].includes(u.role)) ? 'approved' : 'draft', (can(u, '*') || ['founder', 'director', 'admin'].includes(u.role)) ? u.userId : null]);
    if (d.request_id) await this.db.q(`UPDATE material_requests SET status='ordered', po_id=$2 WHERE id=$1`, [d.request_id, r.id]);
    if (r.status === 'draft') await this.notify.send((await bosses(this.db, ['founder', 'director', 'admin', 'super_admin'])).filter(x => x !== u.userId), `🧾 PO approve करें: ${r.po_no}`, `₹${Number(r.total).toLocaleString('en-IN')}`, 'material', { type: 'purchase_orders', id: r.id });
    await this.audit.log(u, 'create', 'purchase_orders', r.id, null, r); return r;
  }
  @Perm('purchase.manage') @Post('purchase-orders/:id/status') async poStatus(@Param('id') id: string, @Body() b: any, @User() u: AuthUser) {
    const d = pick(b, { status: { type: 'string', required: true, enum: ['approved', 'sent', 'received', 'cancelled'] }, bill_no: 'string', bill_file_id: 'uuid', vehicle_no: 'string' });
    const o = await this.db.one('SELECT * FROM purchase_orders WHERE id=$1', [idParam(id)]); if (!o) throw new NotFoundException();
    if (d.status === 'approved' && !(can(u, '*') || ['founder', 'director', 'admin'].includes(u.role))) throw new ForbiddenException('PO approve सिर्फ़ Founder / Director / Admin कर सकते हैं');
    if (o.status === 'received' || o.status === 'cancelled') throw new BadRequestException(`PO is ${o.status}`);
    if (d.status === 'received') {
      const sup = await this.db.one('SELECT name FROM suppliers WHERE id=$1', [o.supplier_id]);
      for (const i of o.items) await this.mat.create({ kind: 'in', material_id: i.material_id, site_id: o.site_id, quantity: i.qty, rate: i.rate, supplier: sup?.name, bill_no: d.bill_no, bill_file_id: d.bill_file_id, vehicle_no: d.vehicle_no, note: `PO ${o.po_no}` }, u);
      if (o.request_id) await this.db.q(`UPDATE material_requests SET status='received' WHERE id=$1`, [o.request_id]);
      if (d.bill_no || d.bill_file_id) await this.db.q('INSERT INTO supplier_bills(supplier_id, po_id, bill_no, bill_date, amount, gst_amount, file_id, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)', [o.supplier_id, o.id, d.bill_no ?? null, istDate(), o.total, o.gst_amount, d.bill_file_id ?? null, u.userId]);
    }
    const r = await this.db.one(`UPDATE purchase_orders SET status=$2, approved_by=CASE WHEN $2='approved' THEN $3::int ELSE approved_by END, received_at=CASE WHEN $2='received' THEN now() ELSE received_at END WHERE id=$1 RETURNING *`, [o.id, d.status, u.userId]);
    await this.audit.log(u, d.status, 'purchase_orders', o.id); return r;
  }

  // ---------- (16) contractors & daily labour count / payment
  @Get('contractors') contractors(@User() u: AuthUser) {
    if (!can(u, 'materials.read') && !siteOps(u)) throw new ForbiddenException();
    return this.db.q(`SELECT c.*, s.name site, COALESCE((SELECT sum(amount) FROM labour_attendance l WHERE l.contractor_id=c.id),0) earned, COALESCE((SELECT sum(amount) FROM contractor_payments p WHERE p.contractor_id=c.id),0) paid,
        COALESCE((SELECT sum(workers) FROM labour_attendance l WHERE l.contractor_id=c.id AND l.work_date >= date_trunc('month', now())),0)::int man_days_month FROM contractors c LEFT JOIN sites s ON s.id=c.site_id ORDER BY c.is_active DESC, c.name`).then(r => can(u, 'purchase.manage') ? r : r.map((x: any) => ({ ...x, bank_details: undefined, pan: undefined })));
  }
  @Post('contractors') async saveContractor(@Body() b: any, @User() u: AuthUser) {
    if (!siteOps(u)) throw new ForbiddenException(); const d = pick(b, { id: 'int', name: { type: 'string', required: true }, phone: 'string', trade: 'string', site_id: 'int', daily_rate: { type: 'money', min: 0 }, is_active: 'bool', pan: 'string', gstin: 'string', bank_details: 'text' });
    const saved = await (d.id ? this.db.one('UPDATE contractors SET name=$2, phone=$3, trade=$4, site_id=$5, daily_rate=$6, is_active=COALESCE($7,is_active) WHERE id=$1 RETURNING *', [d.id, d.name, d.phone ?? null, d.trade ?? null, d.site_id ?? null, d.daily_rate ?? null, d.is_active ?? null])
      : this.db.one('INSERT INTO contractors(name, phone, trade, site_id, daily_rate) VALUES ($1,$2,$3,$4,$5) RETURNING *', [d.name, d.phone ?? null, d.trade ?? null, d.site_id ?? null, d.daily_rate ?? null]));
    if (saved && (d.pan || d.gstin || d.bank_details)) await this.db.q('UPDATE contractors SET pan=COALESCE($2, pan), gstin=COALESCE($3, gstin), bank_details=COALESCE($4, bank_details) WHERE id=$1', [saved.id, d.pan?.toUpperCase() ?? null, d.gstin?.toUpperCase() ?? null, d.bank_details ?? null]);
    await this.audit.log(u, d.id ? 'update' : 'create', 'contractors', saved?.id); return saved;
  }
  @Post('labour-attendance') async labour(@Body() b: any, @User() u: AuthUser) {
    if (!siteOps(u)) throw new ForbiddenException(); const d = pick(b, { contractor_id: { type: 'int', required: true }, site_id: { type: 'int', required: true }, work_date: 'date', workers: { type: 'int', required: true, min: 0, max: 2000 }, rate: { type: 'money', min: 0 }, note: 'text', photo_file_id: 'uuid' });
    const c = await this.db.one('SELECT daily_rate FROM contractors WHERE id=$1', [d.contractor_id]); if (!c) throw new BadRequestException('Unknown contractor');
    const date = d.work_date ?? istDate(); if (date > istDate()) throw new BadRequestException('Future date not allowed');
    const rate = d.rate ?? (c.daily_rate != null ? Number(c.daily_rate) : null);
    return this.db.one(`INSERT INTO labour_attendance(contractor_id, site_id, work_date, workers, rate, amount, note, photo_file_id, marked_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
      ON CONFLICT (contractor_id, site_id, work_date) DO UPDATE SET workers=EXCLUDED.workers, rate=EXCLUDED.rate, amount=EXCLUDED.amount, note=EXCLUDED.note, photo_file_id=COALESCE(EXCLUDED.photo_file_id, labour_attendance.photo_file_id), marked_by=EXCLUDED.marked_by RETURNING *`,
      [d.contractor_id, d.site_id, date, d.workers, rate, rate != null ? rate * d.workers : null, d.note ?? null, d.photo_file_id ?? null, u.userId]);
  }
  @Get('labour-attendance') labourList(@Query() q: any, @User() u: AuthUser) {
    if (!can(u, 'materials.read') && !siteOps(u)) throw new ForbiddenException(); const p: any[] = [q.from ?? istDate().slice(0, 8) + '01', q.to ?? istDate()];
    return this.db.q(`SELECT l.*, c.name contractor, c.trade, s.name site FROM labour_attendance l JOIN contractors c ON c.id=l.contractor_id JOIN sites s ON s.id=l.site_id WHERE l.work_date BETWEEN $1 AND $2 ORDER BY l.work_date DESC, s.name LIMIT 1000`, p);
  }
  @Perm('purchase.manage') @Post('contractor-payments') async payContractor(@Body() b: any, @User() u: AuthUser) {
    const d = pick(b, { contractor_id: { type: 'int', required: true }, amount: { type: 'money', required: true, min: 1 }, paid_on: 'date', mode: 'string', note: 'text', reference: 'string', project_id: 'int', ra_bill_id: 'int' });
    let proj = d.project_id ?? null;
    if (d.ra_bill_id) { const rb = await this.db.one('SELECT b.*, w.contractor_id, w.project_id FROM con_ra_bills b JOIN con_work_orders w ON w.id=b.work_order_id WHERE b.id=$1', [d.ra_bill_id]); if (!rb || rb.contractor_id !== d.contractor_id) throw new BadRequestException('This RA bill is not of this contractor'); if (!['approved', 'paid'].includes(rb.status)) throw new BadRequestException('Approve the RA bill before paying it'); if (Number(rb.paid_amount) + d.amount > Number(rb.net_payable) + 0.005) throw new BadRequestException(`Only ₹${Number(rb.net_payable) - Number(rb.paid_amount)} is due on this bill`); proj = rb.project_id; }
    if (!proj) proj = (await this.db.one('SELECT s.project_id FROM contractors c JOIN sites s ON s.id=c.site_id WHERE c.id=$1', [d.contractor_id]))?.project_id ?? null;
    const r = await this.db.tx(async c => { const x = (await c.query('INSERT INTO contractor_payments(contractor_id, amount, paid_on, mode, note, created_by, reference, project_id, ra_bill_id) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *', [d.contractor_id, d.amount, d.paid_on ?? istDate(), d.mode ?? null, d.note ?? null, u.userId, d.reference ?? null, proj, d.ra_bill_id ?? null])).rows[0];
      if (d.ra_bill_id) await c.query(`UPDATE con_ra_bills SET paid_amount=paid_amount+$2, status=CASE WHEN paid_amount+$2 >= net_payable - 0.005 THEN 'paid' ELSE status END WHERE id=$1`, [d.ra_bill_id, d.amount]); return x; });
    await this.audit.log(u, 'create', 'contractor_payments', r.id, null, r); return r;
  }

  // ---------- (19) vehicles & fuel
  @Get('vehicles') vehicles() { return this.db.q(`SELECT v.*, e.first_name || ' ' || COALESCE(e.last_name,'') driver, (SELECT max(end_km) FROM vehicle_logs l WHERE l.vehicle_id=v.id) last_km,
      COALESCE((SELECT sum(fuel_amount) FROM vehicle_logs l WHERE l.vehicle_id=v.id AND l.log_date >= date_trunc('month', now())),0) fuel_month, COALESCE((SELECT sum(end_km - start_km) FROM vehicle_logs l WHERE l.vehicle_id=v.id AND l.log_date >= date_trunc('month', now())),0) km_month
      FROM vehicles v LEFT JOIN employees e ON e.id=v.driver_employee_id ORDER BY v.is_active DESC, v.number`); }
  @Post('vehicles') async saveVehicle(@Body() b: any, @User() u: AuthUser) {
    if (!siteOps(u) && !can(u, 'assets.manage')) throw new ForbiddenException(); const d = pick(b, { id: 'int', number: { type: 'string', required: true }, kind: 'string', driver_employee_id: 'int', is_active: 'bool' });
    return d.id ? this.db.one('UPDATE vehicles SET number=$2, kind=$3, driver_employee_id=$4, is_active=COALESCE($5,is_active) WHERE id=$1 RETURNING *', [d.id, d.number.toUpperCase(), d.kind ?? null, d.driver_employee_id ?? null, d.is_active ?? null])
      : this.db.one('INSERT INTO vehicles(number, kind, driver_employee_id) VALUES ($1,$2,$3) RETURNING *', [d.number.toUpperCase(), d.kind ?? null, d.driver_employee_id ?? null]);
  }
  @Post('vehicle-logs') async vlog(@Body() b: any, @User() u: AuthUser) {
    const d = pick(b, { vehicle_id: { type: 'int', required: true }, log_date: 'date', start_km: { type: 'number', min: 0 }, end_km: { type: 'number', min: 0 }, fuel_litres: { type: 'number', min: 0 }, fuel_amount: { type: 'money', min: 0 }, purpose: 'text', site_id: 'int', bill_file_id: 'uuid' });
    if (d.start_km != null && d.end_km != null && d.end_km < d.start_km) throw new BadRequestException('End km cannot be less than start km');
    if (!u.employeeId && !siteOps(u)) throw new ForbiddenException();
    return this.db.one('INSERT INTO vehicle_logs(vehicle_id, log_date, start_km, end_km, fuel_litres, fuel_amount, purpose, site_id, driver_employee_id, bill_file_id, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING *',
      [d.vehicle_id, d.log_date ?? istDate(), d.start_km ?? null, d.end_km ?? null, d.fuel_litres ?? null, d.fuel_amount ?? null, d.purpose ?? null, d.site_id ?? null, u.employeeId ?? null, d.bill_file_id ?? null, u.userId]);
  }
  @Get('vehicle-logs') vlogs(@Query('vehicle_id') v: string) {
    return this.db.q(`SELECT l.*, v.number, s.name site, e.first_name driver, (l.end_km - l.start_km) km FROM vehicle_logs l JOIN vehicles v ON v.id=l.vehicle_id LEFT JOIN sites s ON s.id=l.site_id LEFT JOIN employees e ON e.id=l.driver_employee_id
      ${v ? 'WHERE l.vehicle_id=$1' : ''} ORDER BY l.log_date DESC, l.id DESC LIMIT 500`, v ? [Number(v)] : []);
  }

  // ---------- (20, 76) safety & quality checklists
  @Get('site-checklists') async checklists() { return (await this.db.one(`SELECT value FROM system_settings WHERE key='site_checklists'`))?.value ?? {}; }
  @Post('site-checks') async check(@Body() b: any, @User() u: AuthUser) {
    if (!siteOps(u)) throw new ForbiddenException(); const d = pick(b, { site_id: { type: 'int', required: true }, kind: { type: 'string', required: true, enum: ['safety', 'quality'] }, check_date: 'date', title: 'string', note: 'text', photo_ids: 'string[]' });
    const items = Array.isArray(b?.items) ? b.items.slice(0, 40).map((x: any) => ({ text: String(x.text ?? '').slice(0, 200), ok: !!x.ok, note: x.note ? String(x.note).slice(0, 200) : undefined })) : [];
    if (!items.length) throw new BadRequestException('Checklist is empty');
    const score = Math.round(items.filter((x: any) => x.ok).length / items.length * 100);
    const r = await this.db.one('INSERT INTO site_checks(site_id, kind, check_date, title, items, score, photo_ids, note, done_by) VALUES ($1,$2,$3,$4,$5,$6,$7::uuid[],$8,$9) RETURNING *', [d.site_id, d.kind, d.check_date ?? istDate(), d.title ?? null, JSON.stringify(items), score, (d.photo_ids ?? []).slice(0, 8), d.note ?? null, u.userId]);
    const bad = items.filter((x: any) => !x.ok);
    if (bad.length) { const s = await this.db.one('SELECT name FROM sites WHERE id=$1', [d.site_id]); await this.notify.send((await bosses(this.db, ['super_admin', 'admin', 'founder', 'director'])).filter(x => x !== u.userId), `${d.kind === 'safety' ? '⚠️ Safety' : '🔍 Quality'} check: ${s?.name} ${score}%`, `ठीक नहीं: ${bad.map((x: any) => x.text).join(', ')}`, 'site_check', { type: 'site_checks', id: r.id }); }
    return r;
  }
  @Get('site-checks') siteChecks(@Query('kind') k: string) {
    return this.db.q(`SELECT c.*, s.name site, COALESCE(e.first_name || ' ' || COALESCE(e.last_name,''), us.email) done_by_name FROM site_checks c JOIN sites s ON s.id=c.site_id LEFT JOIN users us ON us.id=c.done_by LEFT JOIN employees e ON e.id=us.employee_id
      ${k ? 'WHERE c.kind=$1' : ''} ORDER BY c.check_date DESC, c.id DESC LIMIT 300`, k ? [k] : []);
  }

  // ---------- (73) project progress % by stage, (74) drawings & documents
  @Get('project-progress') async progress() {
    const stages: string[] = (await this.checklists()).stages ?? [];
    const latest = await this.db.q(`SELECT DISTINCT ON (p.project_id, p.stage) p.*, pr.name project FROM project_progress p JOIN projects pr ON pr.id=p.project_id ORDER BY p.project_id, p.stage, p.id DESC`);
    const projects = await this.db.q('SELECT id, name FROM projects ORDER BY name');
    return projects.map((pr: any) => { const rows = latest.filter((l: any) => l.project_id === pr.id); const by = Object.fromEntries(rows.map((r: any) => [r.stage, r]));
      const overall = stages.length ? Math.round(stages.reduce((a, s) => a + (by[s]?.percent ?? 0), 0) / stages.length) : 0;
      return { ...pr, overall, stages: stages.map(s => ({ stage: s, percent: by[s]?.percent ?? 0, note: by[s]?.note ?? null, photo_file_id: by[s]?.photo_file_id ?? null, at: by[s]?.created_at ?? null })) }; });
  }
  @Post('project-progress') async setProgress(@Body() b: any, @User() u: AuthUser) {
    if (!siteOps(u)) throw new ForbiddenException(); const d = pick(b, { project_id: { type: 'int', required: true }, stage: { type: 'string', required: true }, percent: { type: 'int', required: true, min: 0, max: 100 }, note: 'text', photo_file_id: 'uuid' });
    const r = await this.db.one('INSERT INTO project_progress(project_id, stage, percent, note, photo_file_id, updated_by) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *', [d.project_id, d.stage, d.percent, d.note ?? null, d.photo_file_id ?? null, u.userId]);
    if (d.percent === 100) { const p = await this.db.one('SELECT name FROM projects WHERE id=$1', [d.project_id]); await this.notify.send(await bosses(this.db, ['super_admin', 'admin', 'founder', 'director']), `🎉 ${p?.name}: ${d.stage} पूरा!`, d.note ?? '', 'progress'); }
    return r;
  }
  @Get('project-documents') docs(@Query('project_id') p: string, @User() u: AuthUser) {
    if (!can(u, 'materials.read') && !siteOps(u) && !can(u, 'employees.read')) throw new ForbiddenException();
    return this.db.q(`SELECT d.*, pr.name project, s.name site, f.original_name, f.mime_type FROM project_documents d LEFT JOIN projects pr ON pr.id=d.project_id LEFT JOIN sites s ON s.id=d.site_id JOIN files f ON f.id=d.file_id ${p ? 'WHERE d.project_id=$1' : ''} ORDER BY d.created_at DESC LIMIT 500`, p ? [Number(p)] : []);
  }
  @Post('project-documents') async addDoc(@Body() b: any, @User() u: AuthUser) {
    if (!siteOps(u)) throw new ForbiddenException(); const d = pick(b, { project_id: 'int', site_id: 'int', title: { type: 'string', required: true }, category: { type: 'string', enum: ['drawing', 'approval', 'agreement', 'plan', 'other'] }, file_id: { type: 'uuid', required: true } });
    const prev = await this.db.one('SELECT max(version) v FROM project_documents WHERE title=$1 AND project_id IS NOT DISTINCT FROM $2', [d.title, d.project_id ?? null]);
    return this.db.one('INSERT INTO project_documents(project_id, site_id, title, category, file_id, version, uploaded_by) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *', [d.project_id ?? null, d.site_id ?? null, d.title, d.category ?? 'drawing', d.file_id, (prev?.v ?? 0) + 1, u.userId]);
  }
}
