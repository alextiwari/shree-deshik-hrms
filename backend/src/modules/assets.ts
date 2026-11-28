import { BadRequestException, Body, ConflictException, Controller, Get, NotFoundException, Param, Post, Query } from '@nestjs/common';
import { Db } from '../core/db';
import { Audit } from '../core/audit';
import { Notify } from '../core/notify';
import { AuthUser, Perm, User, requireEmployee } from '../core/auth';
import { idParam, pick } from '../core/validate';

@Controller()
export class AssetsController {
  constructor(private db: Db, private audit: Audit, private notify: Notify) {}

  @Perm('assets.manage') @Post('assets/:id/assign') async assign(@Param('id') id: string, @Body() b: any, @User() u: AuthUser) {
    const d = pick(b, { employee_id: { type: 'int', required: true }, issue_condition: { type: 'string', required: true, enum: ['new', 'good', 'fair', 'damaged'] }, project_id: 'int', site_id: 'int', notes: 'text' });
    return this.db.tx(async c => {
      const a = (await c.query('SELECT * FROM assets WHERE id=$1 FOR UPDATE', [idParam(id)])).rows[0]; if (!a) throw new NotFoundException();
      if (a.status !== 'in_stock') throw new ConflictException(`Asset is ${a.status.replace('_', ' ')}${a.current_employee_id ? ' — return or transfer it first' : ''}`);
      const e = (await c.query(`SELECT id FROM employees WHERE id=$1 AND status IN ('active','onboarding','on_notice')`, [d.employee_id])).rows[0]; if (!e) throw new BadRequestException('Employee not active');
      const as = (await c.query(`INSERT INTO asset_assignments(asset_id, employee_id, issued_by, issue_condition, project_id, site_id, notes) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`, [a.id, d.employee_id, u.userId, d.issue_condition, d.project_id ?? null, d.site_id ?? null, d.notes ?? null])).rows[0];
      await c.query(`UPDATE assets SET status='assigned', current_employee_id=$2, condition=$3 WHERE id=$1`, [a.id, d.employee_id, d.issue_condition]);
      const eu = await this.notify.userOfEmployee(d.employee_id, c);
      if (eu) await this.notify.send([eu], `Asset issued: ${a.name} (${a.asset_code})`, 'Please acknowledge receipt in the app.', 'asset', { type: 'asset', id: a.id }, c);
      await this.audit.log(u, 'assign', 'assets', a.id, null, as, c); return as;
    });
  }
  @Perm('assets.manage') @Post('assets/:id/return') async ret(@Param('id') id: string, @Body() b: any, @User() u: AuthUser) {
    const d = pick(b, { return_condition: { type: 'string', required: true, enum: ['good', 'fair', 'damaged', 'lost'] }, notes: 'text' });
    return this.db.tx(async c => {
      const as = (await c.query('SELECT * FROM asset_assignments WHERE asset_id=$1 AND returned_at IS NULL FOR UPDATE', [idParam(id)])).rows[0];
      if (!as) throw new BadRequestException('Asset is not currently assigned');
      await c.query('UPDATE asset_assignments SET returned_at=now(), return_condition=$2, received_by=$3, notes=COALESCE($4, notes) WHERE id=$1', [as.id, d.return_condition, u.userId, d.notes ?? null]);
      await c.query(`UPDATE assets SET status=$2, current_employee_id=NULL, condition=$3 WHERE id=$1`, [as.asset_id, d.return_condition === 'lost' ? 'lost' : 'in_stock', d.return_condition]);
      await this.audit.log(u, 'return', 'assets', as.asset_id, as, d, c); return { ok: true };
    });
  }
  @Perm('assets.manage') @Post('assets/:id/transfer') async transfer(@Param('id') id: string, @Body() b: any, @User() u: AuthUser) {
    const d = pick(b, { to_employee_id: { type: 'int', required: true }, condition: { type: 'string', required: true, enum: ['new', 'good', 'fair', 'damaged'] }, notes: 'text' });
    return this.db.tx(async c => {
      const as = (await c.query('SELECT * FROM asset_assignments WHERE asset_id=$1 AND returned_at IS NULL FOR UPDATE', [idParam(id)])).rows[0];
      if (!as) throw new BadRequestException('Asset is not currently assigned');
      if (as.employee_id === d.to_employee_id) throw new BadRequestException('Already assigned to this employee');
      await c.query('UPDATE asset_assignments SET returned_at=now(), return_condition=$2, received_by=$3 WHERE id=$1', [as.id, d.condition, u.userId]);
      const nw = (await c.query(`INSERT INTO asset_assignments(asset_id, employee_id, issued_by, issue_condition, notes) VALUES ($1,$2,$3,$4,$5) RETURNING *`, [as.asset_id, d.to_employee_id, u.userId, d.condition, d.notes ?? 'Transferred'])).rows[0];
      await c.query('UPDATE asset_assignments SET transferred_to_assignment_id=$2 WHERE id=$1', [as.id, nw.id]);
      await c.query('UPDATE assets SET current_employee_id=$2, condition=$3 WHERE id=$1', [as.asset_id, d.to_employee_id, d.condition]);
      const eu = await this.notify.userOfEmployee(d.to_employee_id, c); if (eu) await this.notify.send([eu], 'Asset transferred to you', 'Please acknowledge receipt in the app.', 'asset', { type: 'asset', id: as.asset_id }, c);
      await this.audit.log(u, 'transfer', 'assets', as.asset_id, as, nw, c); return nw;
    });
  }
  @Perm('assets.manage') @Post('assets/:id/repair') async repair(@Param('id') id: string, @Body() b: any, @User() u: AuthUser) {
    const d = pick(b, { sent_on: { type: 'date', required: true }, vendor: 'string', issue: { type: 'text', required: true }, cost: { type: 'money', min: 0 } });
    return this.db.tx(async c => {
      const a = (await c.query('SELECT * FROM assets WHERE id=$1 FOR UPDATE', [idParam(id)])).rows[0]; if (!a) throw new NotFoundException();
      if (a.status === 'assigned') throw new ConflictException('Take the asset back (return) before sending for repair');
      const r = (await c.query('INSERT INTO asset_repairs(asset_id, sent_on, vendor, issue, cost) VALUES ($1,$2,$3,$4,$5) RETURNING *', [a.id, d.sent_on, d.vendor ?? null, d.issue, d.cost ?? null])).rows[0];
      await c.query(`UPDATE assets SET status='in_repair' WHERE id=$1`, [a.id]); await this.audit.log(u, 'repair', 'assets', a.id, null, r, c); return r;
    });
  }
  @Perm('assets.manage') @Post('assets/:id/repair-complete') async repaired(@Param('id') id: string, @Body() b: any, @User() u: AuthUser) {
    const d = pick(b, { returned_on: { type: 'date', required: true }, cost: { type: 'money', min: 0 }, condition: { type: 'string', enum: ['good', 'fair', 'damaged', 'scrapped'] } });
    const a = await this.db.one(`SELECT * FROM assets WHERE id=$1 AND status='in_repair'`, [idParam(id)]); if (!a) throw new BadRequestException('Asset is not in repair');
    await this.db.q(`UPDATE asset_repairs SET returned_on=$2, cost=COALESCE($3,cost) WHERE asset_id=$1 AND returned_on IS NULL`, [a.id, d.returned_on, d.cost ?? null]);
    await this.db.q(`UPDATE assets SET status=$2, condition=COALESCE($3,condition) WHERE id=$1`, [a.id, d.condition === 'scrapped' ? 'retired' : 'in_stock', d.condition ?? null]);
    await this.audit.log(u, 'repair_complete', 'assets', a.id, null, d); return { ok: true };
  }
  @Perm('assets.manage') @Get('assets/:id/history') async history(@Param('id') id: string) {
    const aid = idParam(id);
    return { assignments: await this.db.q(`SELECT aa.*, e.employee_code, e.first_name || ' ' || COALESCE(e.last_name,'') employee_name, iu.email issued_by_email, ru.email received_by_email FROM asset_assignments aa JOIN employees e ON e.id=aa.employee_id LEFT JOIN users iu ON iu.id=aa.issued_by LEFT JOIN users ru ON ru.id=aa.received_by WHERE asset_id=$1 ORDER BY aa.issued_at DESC`, [aid]),
      repairs: await this.db.q('SELECT * FROM asset_repairs WHERE asset_id=$1 ORDER BY sent_on DESC', [aid]) };
  }
  @Perm('assets.manage') @Get('assets-report/unreturned') unreturned() {
    return this.db.q(`SELECT a.asset_code, a.name, c.name category, e.employee_code, e.first_name || ' ' || COALESCE(e.last_name,'') employee_name, e.status employee_status, aa.issued_at, aa.acknowledged_at
      FROM asset_assignments aa JOIN assets a ON a.id=aa.asset_id JOIN asset_categories c ON c.id=a.category_id JOIN employees e ON e.id=aa.employee_id WHERE aa.returned_at IS NULL AND (e.status IN ('on_notice','exited') OR $1::boolean) ORDER BY e.status DESC`, [false]);
  }
  @Perm('assets.manage') @Get('assets-summary') summary() {
    return this.db.q(`SELECT c.name category, count(a.id) total, count(a.id) FILTER (WHERE a.status='assigned') assigned, count(a.id) FILTER (WHERE a.status='in_stock') in_stock, count(a.id) FILTER (WHERE a.status='in_repair') in_repair, COALESCE(sum(a.purchase_cost),0) value FROM asset_categories c LEFT JOIN assets a ON a.category_id=c.id GROUP BY c.id ORDER BY c.id`);
  }
  // Employee side
  @Get('me/assets') mine(@User() u: AuthUser) {
    return this.db.q(`SELECT aa.id assignment_id, aa.issued_at, aa.issue_condition, aa.acknowledged_at, a.asset_code, a.name, a.brand, a.model, a.serial_no, a.imei, a.phone_number, a.registration_no, c.name category
      FROM asset_assignments aa JOIN assets a ON a.id=aa.asset_id JOIN asset_categories c ON c.id=a.category_id WHERE aa.employee_id=$1 AND aa.returned_at IS NULL ORDER BY aa.issued_at DESC`, [requireEmployee(u)]);
  }
  @Post('me/assets/:assignmentId/acknowledge') async ack(@Param('assignmentId') id: string, @User() u: AuthUser) {
    const r = await this.db.one(`UPDATE asset_assignments SET acknowledged_at=now() WHERE id=$1 AND employee_id=$2 AND acknowledged_at IS NULL AND returned_at IS NULL RETURNING *`, [idParam(id), requireEmployee(u)]);
    if (!r) throw new BadRequestException('Nothing to acknowledge'); await this.audit.log(u, 'acknowledge', 'asset_assignments', r.id); return r;
  }
}
