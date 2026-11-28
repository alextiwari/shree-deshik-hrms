/**
 * Modules 13–14: asset inventory, issue / acknowledgement / transfer / return, repair history,
 * loss & damage recovery (proposed → authorised decision, never automatic), unreturned-asset report.
 */
import { BadRequestException, Body, Controller, ForbiddenException, Get, HttpCode, Module, NotFoundException, Param, Post, Put, Query, Res, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { IsBoolean, IsDateString, IsIn, IsInt, IsNumber, IsOptional, IsString, MaxLength, Min, MinLength } from 'class-validator';
import { DbService, Db } from '../../common/db.service';
import { AuditService } from '../../common/audit.service';
import { AuthUser, CurrentUser, Requires, can } from '../../common/auth';
import { FilesService, sendStoredFile } from '../../common/files.service';
import { config } from '../../common/config';
import { localDate } from '../../common/time';
import { NotificationsService } from '../notifications/notifications.module';

const CONDITIONS = ['new', 'good', 'fair', 'damaged', 'not_working'];
class CategoryDto { @IsString() @MinLength(2) @MaxLength(60) name: string; @IsOptional() @IsBoolean() trackImei?: boolean; @IsOptional() @IsBoolean() isActive?: boolean; }
class AssetDto {
  @IsInt() categoryId: number; @IsString() @MinLength(2) @MaxLength(120) name: string;
  @IsOptional() @IsString() @MaxLength(60) brand?: string; @IsOptional() @IsString() @MaxLength(60) model?: string;
  @IsOptional() @IsString() @MaxLength(80) serialNo?: string; @IsOptional() @IsString() @MaxLength(20) imei?: string;
  @IsOptional() @IsDateString() purchaseDate?: string; @IsOptional() @IsNumber() @Min(0) purchaseCost?: number; @IsOptional() @IsString() @MaxLength(120) vendor?: string;
  @IsOptional() @IsDateString() warrantyUntil?: string; @IsOptional() @IsIn(CONDITIONS) condition?: string;
  @IsOptional() @IsInt() projectId?: number | null; @IsOptional() @IsInt() siteId?: number | null; @IsOptional() @IsString() @MaxLength(500) notes?: string;
}
class IssueDto {
  @IsInt() employeeId: number; @IsOptional() @IsDateString() issuedOn?: string; @IsIn(CONDITIONS) condition: string;
  @IsOptional() @IsString() @MaxLength(300) note?: string; @IsOptional() @IsDateString() expectedReturn?: string;
  @IsOptional() @IsInt() projectId?: number; @IsOptional() @IsInt() siteId?: number;
}
class ReturnDto {
  @IsOptional() @IsDateString() returnedOn?: string; @IsIn(CONDITIONS) condition: string; @IsOptional() @IsString() @MaxLength(300) note?: string;
  @IsOptional() @IsIn(['in_stock', 'in_repair', 'retired']) nextStatus?: string;
  @IsOptional() @IsNumber() @Min(1) recoveryAmount?: number; @IsOptional() @IsString() @MinLength(5) @MaxLength(300) recoveryReason?: string;
}
class TransferDto extends IssueDto { @IsOptional() @IsIn(CONDITIONS) returnCondition?: string; }
class RepairDto { @IsIn(['out', 'in']) action: 'out' | 'in'; @IsOptional() @IsString() @MaxLength(120) vendor?: string; @IsOptional() @IsNumber() @Min(0) cost?: number; @IsString() @MinLength(3) @MaxLength(300) note: string; @IsOptional() @IsIn(CONDITIONS) condition?: string; }
class LostDto { @IsString() @MinLength(5) @MaxLength(300) note: string; @IsOptional() @IsNumber() @Min(1) recoveryAmount?: number; @IsOptional() @IsString() @MinLength(5) @MaxLength(300) recoveryReason?: string; }
class NoteDto { @IsOptional() @IsString() @MaxLength(300) note?: string; }
class RecoveryDto { @IsIn(['approve', 'waive']) decision: 'approve' | 'waive'; @IsString() @MinLength(5) @MaxLength(300) comment: string; @IsOptional() @IsNumber() @Min(1) amount?: number; }

@Controller()
export class AssetsController {
  constructor(private db: DbService, private audit: AuditService, private files: FilesService, private notify: NotificationsService) {}

  private async event(c: Db, assetId: number, event: string, u: AuthUser, detail: object = {}, cost?: number) {
    await c.query('INSERT INTO asset_events (asset_id, event, detail, cost, by_user) VALUES ($1,$2,$3,$4,$5)', [assetId, event, JSON.stringify(detail), cost ?? null, u.id]);
  }
  private async lockAsset(c: Db, id: number) {
    const a = (await c.query('SELECT * FROM assets WHERE id=$1 FOR UPDATE', [id])).rows[0];
    if (!a) throw new NotFoundException('Asset not found'); return a;
  }
  private async openAssignment(c: Db, assetId: number) {
    return (await c.query('SELECT * FROM asset_assignments WHERE asset_id=$1 AND returned_on IS NULL AND closed_reason IS NULL FOR UPDATE', [assetId])).rows[0];
  }
  private async employeeUser(c: Db, employeeId: number) {
    return (await c.query(`SELECT e.id, e.full_name, e.status, u.id AS user_id FROM employees e LEFT JOIN users u ON u.employee_id=e.id AND u.is_active WHERE e.id=$1`, [employeeId])).rows[0];
  }

  // ---- categories ----
  @Get('assets/categories') @Requires('assets.read') categories() { return this.db.query('SELECT * FROM asset_categories ORDER BY name'); }
  @Post('assets/categories') @Requires('assets.write') async addCategory(@CurrentUser() u: AuthUser, @Body() d: CategoryDto) {
    const r = await this.db.one('INSERT INTO asset_categories (name, track_imei, is_active) VALUES ($1,$2,$3) RETURNING *', [d.name.trim(), !!d.trackImei, d.isActive ?? true]).catch((e) => { if (e.code === '23505') throw new BadRequestException('Category already exists'); throw e; });
    await this.audit.log(null, u, 'asset_category_created', 'asset_category', r!.id, undefined, d); return r;
  }
  @Put('assets/categories/:id') @Requires('assets.write') async editCategory(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() d: CategoryDto) {
    const r = await this.db.one('UPDATE asset_categories SET name=$1, track_imei=$2, is_active=$3 WHERE id=$4 RETURNING *', [d.name.trim(), !!d.trackImei, d.isActive ?? true, id]);
    if (!r) throw new NotFoundException(); await this.audit.log(null, u, 'asset_category_updated', 'asset_category', id, undefined, d); return r;
  }

  // ---- inventory ----
  @Get('assets') @Requires('assets.read') list(@Query() q: Record<string, string>) {
    const p: unknown[] = []; const w: string[] = [];
    const add = (sql: string, v: unknown) => { p.push(v); w.push(sql.replace('?', `$${p.length}`)); };
    if (q.status) add('a.status = ?', q.status);
    if (q.categoryId) add('a.category_id = ?', Number(q.categoryId));
    if (q.employeeId) add('a.current_employee_id = ?', Number(q.employeeId));
    if (q.projectId) add('a.project_id = ?', Number(q.projectId));
    if (q.q) add(`(a.asset_code ILIKE '%'||?||'%' OR a.name ILIKE '%'||$${p.length + 1}||'%' OR a.serial_no ILIKE '%'||$${p.length + 1}||'%' OR a.imei LIKE '%'||$${p.length + 1}||'%')`, q.q);
    if (q.warrantyWithinDays) add(`a.warranty_until BETWEEN CURRENT_DATE AND CURRENT_DATE + (?::int)`, Number(q.warrantyWithinDays));
    return this.db.query(`SELECT a.*, c.name AS category, e.full_name AS holder_name, e.code AS holder_code, pr.name AS project_name, s.name AS site_name,
        (SELECT aa.acknowledged_at IS NOT NULL FROM asset_assignments aa WHERE aa.asset_id=a.id AND aa.returned_on IS NULL AND aa.closed_reason IS NULL) AS acknowledged
      FROM assets a JOIN asset_categories c ON c.id=a.category_id LEFT JOIN employees e ON e.id=a.current_employee_id LEFT JOIN projects pr ON pr.id=a.project_id LEFT JOIN sites s ON s.id=a.site_id
      ${w.length ? `WHERE ${w.join(' AND ')}` : ''} ORDER BY a.asset_code LIMIT 2000`, p);
  }
  @Get('assets/summary') @Requires('assets.read') async summary() {
    const byStatus = await this.db.query(`SELECT status, count(*)::int AS n, COALESCE(sum(purchase_cost),0) AS value FROM assets GROUP BY status`);
    const byCategory = await this.db.query(`SELECT c.name, count(a.*)::int AS n, count(a.*) FILTER (WHERE a.status='assigned')::int AS assigned FROM asset_categories c LEFT JOIN assets a ON a.category_id=c.id GROUP BY c.name ORDER BY c.name`);
    const warranty = await this.db.one(`SELECT count(*)::int AS n FROM assets WHERE status NOT IN ('retired','lost') AND warranty_until BETWEEN CURRENT_DATE AND CURRENT_DATE + 30`);
    const unack = await this.db.one(`SELECT count(*)::int AS n FROM asset_assignments WHERE returned_on IS NULL AND closed_reason IS NULL AND acknowledged_at IS NULL`);
    const recoveries = await this.db.one(`SELECT count(*)::int AS n FROM asset_assignments WHERE recovery_status='proposed'`);
    return { byStatus, byCategory, warrantyExpiring30: warranty!.n, unacknowledged: unack!.n, recoveriesPending: recoveries!.n };
  }
  /** Unreturned assets of people leaving or overdue for return (Module 14 exit clearance) */
  @Get('assets/reports/unreturned') @Requires('assets.read') unreturned() {
    return this.db.query(`SELECT aa.id AS assignment_id, a.id AS asset_id, a.asset_code, a.name, c.name AS category, a.purchase_cost, aa.issued_on, aa.expected_return,
        e.id AS employee_id, e.code, e.full_name, e.status AS employee_status, x.approved_last_day, x.requested_last_day,
        CASE WHEN e.status IN ('Exited','Notice period') OR x.id IS NOT NULL THEN 'leaving' ELSE 'overdue' END AS reason
      FROM asset_assignments aa JOIN assets a ON a.id=aa.asset_id JOIN asset_categories c ON c.id=a.category_id JOIN employees e ON e.id=aa.employee_id
      LEFT JOIN employee_exits x ON x.employee_id=e.id AND x.status NOT IN ('rejected','withdrawn','closed')
      WHERE aa.returned_on IS NULL AND aa.closed_reason IS NULL AND (e.status IN ('Exited','Notice period') OR x.id IS NOT NULL OR aa.expected_return < CURRENT_DATE)
      ORDER BY e.full_name, a.asset_code`);
  }
  @Get('assets/recoveries') @Requires('assets.read') recoveries(@Query('status') status = 'proposed') {
    return this.db.query(`SELECT aa.*, a.asset_code, a.name AS asset_name, e.full_name, e.code, pu.login AS proposed_by_login FROM asset_assignments aa JOIN assets a ON a.id=aa.asset_id
      JOIN employees e ON e.id=aa.employee_id LEFT JOIN users pu ON pu.id=aa.recovery_proposed_by WHERE aa.recovery_status=$1 ORDER BY aa.id DESC`, [status]);
  }

  @Get('assets/:id') @Requires('assets.read') async get(@Param('id') id: string) {
    const a = await this.db.one(`SELECT a.*, c.name AS category, c.track_imei, e.full_name AS holder_name, pr.name AS project_name, s.name AS site_name, f.original_name AS invoice_name
      FROM assets a JOIN asset_categories c ON c.id=a.category_id LEFT JOIN employees e ON e.id=a.current_employee_id LEFT JOIN projects pr ON pr.id=a.project_id
      LEFT JOIN sites s ON s.id=a.site_id LEFT JOIN files f ON f.id=a.invoice_file_id WHERE a.id=$1`, [id]);
    if (!a) throw new NotFoundException('Asset not found');
    const assignments = await this.db.query(`SELECT aa.*, e.full_name, e.code, iu.login AS issued_by_login, ru.login AS received_by_login FROM asset_assignments aa JOIN employees e ON e.id=aa.employee_id
      LEFT JOIN users iu ON iu.id=aa.issued_by LEFT JOIN users ru ON ru.id=aa.received_by WHERE aa.asset_id=$1 ORDER BY aa.id DESC`, [id]);
    const events = await this.db.query(`SELECT ev.*, u.login FROM asset_events ev LEFT JOIN users u ON u.id=ev.by_user WHERE ev.asset_id=$1 ORDER BY ev.id DESC`, [id]);
    const repairCost = events.filter((e: any) => e.event === 'repair_in' || e.event === 'repair_out').reduce((s: number, e: any) => s + Number(e.cost || 0), 0);
    return { ...a, assignments, events, repairCost };
  }

  private validateAsset(cat: any, d: AssetDto) {
    if (d.imei && !/^\d{14,16}$/.test(d.imei)) throw new BadRequestException('IMEI must be 14–16 digits');
    if (cat.track_imei && !d.imei && !d.serialNo) throw new BadRequestException(`${cat.name}: enter the IMEI or serial number`);
    if (d.warrantyUntil && d.purchaseDate && d.warrantyUntil < d.purchaseDate) throw new BadRequestException('Warranty cannot end before the purchase date');
  }
  @Post('assets') @Requires('assets.write') async create(@CurrentUser() u: AuthUser, @Body() d: AssetDto) {
    const cat = await this.db.one('SELECT * FROM asset_categories WHERE id=$1 AND is_active', [d.categoryId]); if (!cat) throw new BadRequestException('Unknown or inactive category');
    this.validateAsset(cat, d);
    return this.db.tx(async (c) => {
      const a = (await c.query(`INSERT INTO assets (asset_code, category_id, name, brand, model, serial_no, imei, purchase_date, purchase_cost, vendor, warranty_until, condition, project_id, site_id, notes, created_by)
        VALUES ('AST-' || lpad(nextval('asset_code_seq')::text, 4, '0'), $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15) RETURNING *`,
      [d.categoryId, d.name.trim(), d.brand ?? null, d.model ?? null, d.serialNo || null, d.imei || null, d.purchaseDate ?? null, d.purchaseCost ?? null, d.vendor ?? null, d.warrantyUntil ?? null,
        d.condition ?? 'new', d.projectId ?? null, d.siteId ?? null, d.notes ?? null, u.id]).catch((e) => { if (e.code === '23505') throw new BadRequestException('An asset with this serial number / IMEI already exists'); throw e; })).rows[0];
      await this.event(c, a.id, 'created', u, { name: a.name, cost: a.purchase_cost });
      await this.audit.log(c, u, 'asset_created', 'asset', a.id, undefined, { code: a.asset_code, name: a.name }); return a;
    });
  }
  @Put('assets/:id') @Requires('assets.write') async update(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() d: AssetDto) {
    const cat = await this.db.one('SELECT * FROM asset_categories WHERE id=$1', [d.categoryId]); if (!cat) throw new BadRequestException('Unknown category');
    this.validateAsset(cat, d);
    return this.db.tx(async (c) => {
      const before = await this.lockAsset(c, Number(id));
      const a = (await c.query(`UPDATE assets SET category_id=$1, name=$2, brand=$3, model=$4, serial_no=$5, imei=$6, purchase_date=$7, purchase_cost=$8, vendor=$9, warranty_until=$10, condition=COALESCE($11,condition),
          project_id=$12, site_id=$13, notes=$14, updated_at=now() WHERE id=$15 RETURNING *`,
      [d.categoryId, d.name.trim(), d.brand ?? null, d.model ?? null, d.serialNo || null, d.imei || null, d.purchaseDate ?? null, d.purchaseCost ?? null, d.vendor ?? null, d.warrantyUntil ?? null,
        d.condition ?? null, d.projectId ?? null, d.siteId ?? null, d.notes ?? null, id]).catch((e) => { if (e.code === '23505') throw new BadRequestException('An asset with this serial number / IMEI already exists'); throw e; })).rows[0];
      await this.event(c, a.id, 'updated', u, d); await this.audit.log(c, u, 'asset_updated', 'asset', id, before, a); return a;
    });
  }
  @Post('assets/:id/invoice') @Requires('assets.write') @UseInterceptors(FileInterceptor('file', { limits: { fileSize: config.maxUploadBytes } }))
  async invoice(@CurrentUser() u: AuthUser, @Param('id') id: string, @UploadedFile() file: any) {
    if (!file) throw new BadRequestException('Attach the invoice (PDF / JPG / PNG)');
    return this.db.tx(async (c) => {
      await this.lockAsset(c, Number(id));
      const fid = await this.files.save(c, 'bill', file, u.id);
      await c.query('UPDATE assets SET invoice_file_id=$1, updated_at=now() WHERE id=$2', [fid, id]);
      await this.event(c, Number(id), 'invoice_uploaded', u, { file: file.originalname }); return { ok: true, fileId: fid };
    });
  }
  @Get('assets/:id/invoice') @Requires('assets.read') async invoiceDownload(@Param('id') id: string, @Res() res: any) {
    const f = await this.db.one('SELECT f.* FROM assets a JOIN files f ON f.id=a.invoice_file_id WHERE a.id=$1', [id]); if (!f) throw new NotFoundException('No invoice uploaded');
    sendStoredFile(res, f);
  }

  // ---- lifecycle ----
  private async issueTo(c: Db, u: AuthUser, a: any, d: IssueDto) {
    const emp = await this.employeeUser(c, d.employeeId);
    if (!emp) throw new BadRequestException('Employee not found');
    if (emp.status === 'Exited') throw new BadRequestException('Cannot issue an asset to an exited employee');
    const on = d.issuedOn || localDate();
    const asg = (await c.query(`INSERT INTO asset_assignments (asset_id, employee_id, project_id, site_id, issued_on, issued_by, issue_condition, issue_note, expected_return)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`, [a.id, d.employeeId, d.projectId ?? a.project_id, d.siteId ?? a.site_id, on, u.id, d.condition, d.note ?? null, d.expectedReturn ?? null])).rows[0];
    await c.query(`UPDATE assets SET status='assigned', current_employee_id=$1, condition=$2, updated_at=now() WHERE id=$3`, [d.employeeId, d.condition, a.id]);
    await this.event(c, a.id, 'issued', u, { employee: emp.full_name, employeeId: d.employeeId, condition: d.condition, on });
    await this.notify.send(c, [emp.user_id], { title: `Asset issued: ${a.asset_code} ${a.name}`, body: `Please check the item and acknowledge receipt in the app (condition: ${d.condition}).`, module: 'assets', refId: asg.id });
    return asg;
  }
  @Post('assets/:id/issue') @HttpCode(200) @Requires('assets.write') async issue(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() d: IssueDto) {
    return this.db.tx(async (c) => {
      const a = await this.lockAsset(c, Number(id));
      if (a.status !== 'in_stock') throw new BadRequestException(`Asset is ${a.status.replace('_', ' ')} – only in-stock assets can be issued`);
      const asg = await this.issueTo(c, u, a, d);
      await this.audit.log(c, u, 'asset_issued', 'asset', id, undefined, { employeeId: d.employeeId, assignmentId: asg.id }); return asg;
    });
  }
  @Post('assets/:id/transfer') @HttpCode(200) @Requires('assets.write') async transfer(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() d: TransferDto) {
    return this.db.tx(async (c) => {
      const a = await this.lockAsset(c, Number(id)); const open = await this.openAssignment(c, a.id);
      if (!open) throw new BadRequestException('Asset is not issued to anyone');
      if (open.employee_id === d.employeeId) throw new BadRequestException('Asset is already with this employee');
      await c.query(`UPDATE asset_assignments SET closed_reason='transferred', returned_on=$1, return_condition=$2, received_by=$3, return_note=$4 WHERE id=$5`,
        [d.issuedOn || localDate(), d.returnCondition || d.condition, u.id, `Transferred${d.note ? `: ${d.note}` : ''}`, open.id]);
      await this.event(c, a.id, 'transferred', u, { from: open.employee_id, to: d.employeeId });
      const asg = await this.issueTo(c, u, a, d);
      await this.audit.log(c, u, 'asset_transferred', 'asset', id, { employeeId: open.employee_id }, { employeeId: d.employeeId }); return asg;
    });
  }
  @Post('assets/:id/return') @HttpCode(200) @Requires('assets.write') async return(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() d: ReturnDto) {
    if (d.recoveryAmount && !d.recoveryReason) throw new BadRequestException('A recovery needs a reason (what was damaged and why the employee is responsible)');
    return this.db.tx(async (c) => {
      const a = await this.lockAsset(c, Number(id)); const open = await this.openAssignment(c, a.id);
      if (!open) throw new BadRequestException('Asset is not issued to anyone');
      const on = d.returnedOn || localDate(); if (on < open.issued_on) throw new BadRequestException('Return date is before the issue date');
      const next = d.nextStatus || (['damaged', 'not_working'].includes(d.condition) ? 'in_repair' : 'in_stock');
      const asg = (await c.query(`UPDATE asset_assignments SET returned_on=$1, return_condition=$2, received_by=$3, return_note=$4, closed_reason='returned',
          recovery_amount=$5, recovery_reason=$6, recovery_status=$7, recovery_proposed_by=$8 WHERE id=$9 RETURNING *`,
      [on, d.condition, u.id, d.note ?? null, d.recoveryAmount ?? null, d.recoveryReason ?? null, d.recoveryAmount ? 'proposed' : 'none', d.recoveryAmount ? u.id : null, open.id])).rows[0];
      await c.query(`UPDATE assets SET status=$1, current_employee_id=NULL, condition=$2, updated_at=now() WHERE id=$3`, [next, d.condition, a.id]);
      await this.event(c, a.id, 'returned', u, { employeeId: open.employee_id, condition: d.condition, next, recovery: d.recoveryAmount ?? null });
      if (d.recoveryAmount) await this.event(c, a.id, 'recovery_proposed', u, { amount: d.recoveryAmount, reason: d.recoveryReason });
      const emp = await this.employeeUser(c, open.employee_id);
      await this.notify.send(c, [emp?.user_id], { title: `Asset returned: ${a.asset_code}`, body: `Received on ${on} (condition: ${d.condition}).${d.recoveryAmount ? ` A recovery of ₹${d.recoveryAmount} has been proposed and needs management review.` : ''}`, module: 'assets', refId: asg.id });
      await this.audit.log(c, u, 'asset_returned', 'asset', id, undefined, { assignmentId: open.id, condition: d.condition, recovery: d.recoveryAmount ?? null }); return asg;
    });
  }
  @Post('assets/:id/repair') @HttpCode(200) @Requires('assets.write') async repair(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() d: RepairDto) {
    await this.db.tx(async (c) => {
      const a = await this.lockAsset(c, Number(id));
      if (d.action === 'out') {
        if (a.status === 'assigned') throw new BadRequestException('Take the asset back from the employee first (Return → In repair)');
        if (!['in_stock', 'in_repair'].includes(a.status)) throw new BadRequestException(`Asset is ${a.status}`);
        await c.query(`UPDATE assets SET status='in_repair', updated_at=now() WHERE id=$1`, [a.id]);
      } else {
        if (a.status !== 'in_repair') throw new BadRequestException('Asset is not in repair');
        await c.query(`UPDATE assets SET status='in_stock', condition=COALESCE($1,'good'), updated_at=now() WHERE id=$2`, [d.condition ?? null, a.id]);
      }
      await this.event(c, a.id, `repair_${d.action}`, u, { vendor: d.vendor ?? null, note: d.note, condition: d.condition ?? null }, d.cost);
      await this.audit.log(c, u, `asset_repair_${d.action}`, 'asset', id, undefined, d);
    });
    return this.get(id);
  }
  @Post('assets/:id/lost') @HttpCode(200) @Requires('assets.write') async lost(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() d: LostDto) {
    if (d.recoveryAmount && !d.recoveryReason) throw new BadRequestException('A recovery needs a reason');
    return this.db.tx(async (c) => {
      const a = await this.lockAsset(c, Number(id)); if (['retired', 'lost'].includes(a.status)) throw new BadRequestException(`Asset is already ${a.status}`);
      const open = await this.openAssignment(c, a.id);
      if (open) await c.query(`UPDATE asset_assignments SET closed_reason='lost', return_note=$1, recovery_amount=$2, recovery_reason=$3, recovery_status=$4, recovery_proposed_by=$5 WHERE id=$6`,
        [d.note, d.recoveryAmount ?? null, d.recoveryReason ?? null, d.recoveryAmount ? 'proposed' : 'none', d.recoveryAmount ? u.id : null, open.id]);
      else if (d.recoveryAmount) throw new BadRequestException('Recovery can only be proposed against the employee who held the asset');
      await c.query(`UPDATE assets SET status='lost', current_employee_id=NULL, updated_at=now() WHERE id=$1`, [a.id]);
      await this.event(c, a.id, 'lost', u, { note: d.note, employeeId: open?.employee_id ?? null, recovery: d.recoveryAmount ?? null });
      await this.audit.log(c, u, 'asset_lost', 'asset', id, undefined, d); return { ok: true };
    });
  }
  @Post('assets/:id/retire') @HttpCode(200) @Requires('assets.write') async retire(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() d: NoteDto) {
    return this.db.tx(async (c) => {
      const a = await this.lockAsset(c, Number(id)); if (!['in_stock', 'in_repair'].includes(a.status)) throw new BadRequestException('Only an asset in stock or in repair can be retired');
      await c.query(`UPDATE assets SET status='retired', updated_at=now() WHERE id=$1`, [a.id]);
      await this.event(c, a.id, 'retired', u, { note: d.note ?? null }); await this.audit.log(c, u, 'asset_retired', 'asset', id); return { ok: true };
    });
  }

  /** Damage / loss recovery: a different, authorised person approves or waives it. Approved recoveries are settled in Full & Final. */
  @Post('assets/assignments/:id/recovery') @HttpCode(200) @Requires('assets.recovery.decide') async recovery(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() d: RecoveryDto) {
    return this.db.tx(async (c) => {
      const asg = (await c.query('SELECT * FROM asset_assignments WHERE id=$1 FOR UPDATE', [id])).rows[0];
      if (!asg || asg.recovery_status !== 'proposed') throw new BadRequestException('No recovery is waiting for a decision');
      if (asg.recovery_proposed_by === u.id) throw new ForbiddenException('Maker-checker: the person who proposed the recovery cannot decide it');
      if (d.amount && d.amount > Number(asg.recovery_amount)) throw new BadRequestException('Approved amount cannot exceed the proposed amount');
      const status = d.decision === 'approve' ? 'approved' : 'waived';
      const r = (await c.query(`UPDATE asset_assignments SET recovery_status=$1, recovery_amount=COALESCE($2, recovery_amount), recovery_decided_by=$3, recovery_decided_at=now(),
          recovery_reason = recovery_reason || ' | Decision: ' || $4 WHERE id=$5 RETURNING *`, [status, d.amount ?? null, u.id, d.comment, id])).rows[0];
      await this.event(c, asg.asset_id, `recovery_${status}`, u, { amount: r.recovery_amount, comment: d.comment });
      const emp = await this.employeeUser(c, asg.employee_id);
      await this.notify.send(c, [emp?.user_id], { title: `Asset recovery ${status}`, body: status === 'approved' ? `₹${r.recovery_amount} will be settled in your full & final settlement or as agreed. Reason: ${d.comment}` : `No recovery will be made. ${d.comment}`, module: 'assets', refId: Number(id) });
      await this.audit.log(c, u, `asset_recovery_${status}`, 'asset_assignment', id, { amount: asg.recovery_amount }, { amount: r.recovery_amount, comment: d.comment }); return r;
    });
  }

  // ---- employee self-service ----
  @Get('me/assets') async mine(@CurrentUser() u: AuthUser) {
    if (!u.employeeId) return [];
    return this.db.query(`SELECT aa.*, a.asset_code, a.name, a.brand, a.model, a.serial_no, a.imei, c.name AS category FROM asset_assignments aa JOIN assets a ON a.id=aa.asset_id
      JOIN asset_categories c ON c.id=a.category_id WHERE aa.employee_id=$1 ORDER BY (aa.returned_on IS NULL AND aa.closed_reason IS NULL) DESC, aa.id DESC`, [u.employeeId]);
  }
  @Post('assets/assignments/:id/acknowledge') @HttpCode(200) async acknowledge(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() d: NoteDto) {
    return this.db.tx(async (c) => {
      const asg = (await c.query('SELECT * FROM asset_assignments WHERE id=$1 FOR UPDATE', [id])).rows[0];
      if (!asg) throw new NotFoundException();
      if (asg.employee_id !== u.employeeId) throw new ForbiddenException('Only the person who received the asset can acknowledge it');
      if (asg.acknowledged_at) throw new BadRequestException('Already acknowledged');
      if (asg.closed_reason) throw new BadRequestException('This assignment is closed');
      const r = (await c.query('UPDATE asset_assignments SET acknowledged_at=now(), ack_note=$1 WHERE id=$2 RETURNING *', [d.note ?? null, id])).rows[0];
      await this.event(c, asg.asset_id, 'acknowledged', u, { note: d.note ?? null });
      await this.audit.log(c, u, 'asset_acknowledged', 'asset_assignment', id); return r;
    });
  }
}

@Module({ controllers: [AssetsController] })
export class AssetsModule {}

