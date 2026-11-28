/**
 * Modules 16–18: work logs, expense claims with receipts, review (request info / approve verified amount / reject),
 * payment (direct or through payroll) with duplicate-payment protection, employee-wise and project-wise ledgers.
 * Submitted, approved, payable and paid amounts are always kept separate.
 */
import { BadRequestException, Body, Controller, Delete, ForbiddenException, Get, Header, HttpCode, Module, NotFoundException, Param, Post, Put, Query, Res, UploadedFiles, UseInterceptors } from '@nestjs/common';
import { FilesInterceptor } from '@nestjs/platform-express';
import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsDateString, IsIn, IsInt, IsNumber, IsOptional, IsString, Matches, MaxLength, Min, MinLength, ValidateNested } from 'class-validator';
import { DbService, Db } from '../../common/db.service';
import { AuditService } from '../../common/audit.service';
import { AuthUser, CurrentUser, Requires, can } from '../../common/auth';
import { FilesService, sendStoredFile } from '../../common/files.service';
import { WorkContextService } from '../../common/work-context.service';
import { config } from '../../common/config';
import { localDate } from '../../common/time';
import { round2 } from '../../../../payroll-engine/src';
import { NotificationsService } from '../notifications/notifications.module';

const ACTIVITIES = ['site_visit', 'client_meeting', 'vendor_meeting', 'purchase', 'travel', 'office_work', 'site_work', 'other'];
class CategoryDto {
  @Matches(/^[A-Z0-9_]{2,12}$/) code: string; @IsString() @MinLength(2) @MaxLength(60) name: string; @IsIn(['amount', 'km', 'trip']) unit: string;
  @IsOptional() @IsNumber() @Min(0) rate?: number | null; @IsOptional() @IsNumber() @Min(0) perClaimLimit?: number | null; @IsOptional() @IsBoolean() requiresReceipt?: boolean;
  @IsOptional() @IsInt() allowanceTypeId?: number | null; @IsOptional() @IsBoolean() isActive?: boolean;
}
class WorkLogDto {
  @IsDateString() logDate: string; @IsIn(ACTIVITIES) activity: string; @IsOptional() @IsInt() projectId?: number; @IsOptional() @IsInt() siteId?: number;
  @IsOptional() @Matches(/^\d{2}:\d{2}$/) startTime?: string; @IsOptional() @Matches(/^\d{2}:\d{2}$/) endTime?: string;
  @IsOptional() @IsString() @MaxLength(120) fromPlace?: string; @IsOptional() @IsString() @MaxLength(120) toPlace?: string; @IsOptional() @IsNumber() @Min(0) distanceKm?: number;
  @IsString() @MinLength(3) @MaxLength(1000) description: string; @IsOptional() @IsString() @MaxLength(500) outcome?: string; @IsOptional() @IsInt() taskId?: number;
}
class ItemDto {
  @IsDateString() expenseDate: string; @IsInt() categoryId: number; @IsString() @MinLength(2) @MaxLength(300) description: string; @IsOptional() @IsString() @MaxLength(300) purpose?: string;
  @IsOptional() @IsNumber() @Min(0.01) quantity?: number; @IsOptional() @IsNumber() @Min(0.01) amount?: number;
  @IsOptional() @IsInt() projectId?: number; @IsOptional() @IsInt() siteId?: number; @IsOptional() @IsInt() workLogId?: number;
}
class ClaimDto {
  @IsString() @MinLength(3) @MaxLength(120) title: string; @IsOptional() @IsInt() projectId?: number; @IsOptional() @IsInt() siteId?: number;
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(50) @ValidateNested({ each: true }) @Type(() => ItemDto) items: ItemDto[];
}
class ReviewItemDto { @IsInt() id: number; @IsNumber() @Min(0) approvedAmount: number; @IsOptional() @IsString() @MaxLength(300) adjustReason?: string; }
class ReviewDto {
  @IsIn(['start', 'request_info', 'approve', 'reject']) action: string; @IsOptional() @IsString() @MaxLength(500) comment?: string;
  @IsOptional() @IsArray() @ValidateNested({ each: true }) @Type(() => ReviewItemDto) items?: ReviewItemDto[];
}
class ScheduleDto { @IsIn(['direct', 'payroll']) payVia: string; @IsOptional() @Matches(/^\d{4}-(0[1-9]|1[0-2])$/) payrollPeriod?: string; }
class PaymentDto {
  @IsNumber() @Min(0.01) amount: number; @IsDateString() paidOn: string; @IsIn(['bank_transfer', 'upi', 'cash', 'cheque']) method: string;
  @IsOptional() @IsString() @MaxLength(80) reference?: string; @IsOptional() @IsString() @MaxLength(300) note?: string;
}
class AttachDto { @IsOptional() @Type(() => Number) @IsInt() itemId?: number; }
class CancelDto { @IsOptional() @IsString() @MaxLength(300) reason?: string; }

const esc = (v: unknown) => { let s = v == null ? '' : String(v); if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`; return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
const csv = (cols: string[], rows: any[]) => [cols.join(','), ...rows.map((r) => cols.map((c) => esc(r[c])).join(','))].join('\n');

@Controller()
export class ExpensesController {
  constructor(private db: DbService, private audit: AuditService, private files: FilesService, private ctx: WorkContextService, private notify: NotificationsService) {}

  // ================= categories =================
  @Get('expenses/categories') categories() {
    return this.db.query(`SELECT c.*, t.name AS allowance_name, t.calc_method, t.default_rate AS allowance_rate, t.monthly_cap AS allowance_cap FROM expense_categories c LEFT JOIN allowance_types t ON t.id=c.allowance_type_id ORDER BY c.name`);
  }
  @Post('expenses/categories') @Requires('expenses.config') async addCategory(@CurrentUser() u: AuthUser, @Body() d: CategoryDto) {
    if (d.unit !== 'amount' && !d.rate && !d.allowanceTypeId) throw new BadRequestException('Per-km / per-trip categories need a rate (or a linked allowance)');
    const r = await this.db.one(`INSERT INTO expense_categories (code, name, unit, rate, per_claim_limit, requires_receipt, allowance_type_id, is_active) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
      [d.code, d.name, d.unit, d.rate ?? null, d.perClaimLimit ?? null, d.requiresReceipt ?? true, d.allowanceTypeId ?? null, d.isActive ?? true]).catch((e) => { if (e.code === '23505') throw new BadRequestException('Code already used'); throw e; });
    await this.audit.log(null, u, 'expense_category_created', 'expense_category', r!.id, undefined, d); return r;
  }
  @Put('expenses/categories/:id') @Requires('expenses.config') async editCategory(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() d: CategoryDto) {
    const r = await this.db.one(`UPDATE expense_categories SET code=$1, name=$2, unit=$3, rate=$4, per_claim_limit=$5, requires_receipt=$6, allowance_type_id=$7, is_active=$8 WHERE id=$9 RETURNING *`,
      [d.code, d.name, d.unit, d.rate ?? null, d.perClaimLimit ?? null, d.requiresReceipt ?? true, d.allowanceTypeId ?? null, d.isActive ?? true, id]);
    if (!r) throw new NotFoundException(); await this.audit.log(null, u, 'expense_category_updated', 'expense_category', id, undefined, d); return r;
  }

  // ================= work logs =================
  @Get('work-logs') async workLogs(@CurrentUser() u: AuthUser, @Query() q: Record<string, string>) {
    const p: unknown[] = []; const w: string[] = [];
    const add = (sql: string, v: unknown) => { p.push(v); w.push(sql.replace('?', `$${p.length}`)); };
    if (q.mine === 'true' || u.role === 'employee') add('l.employee_id = ?', u.employeeId);
    else { const team = await this.ctx.teamIds(u); if (team) add('(l.employee_id = ANY(?) OR l.employee_id = ' + (Number(u.employeeId) || 0) + ')', team); }
    if (q.employeeId) add('l.employee_id = ?', Number(q.employeeId));
    if (q.projectId) add('l.project_id = ?', Number(q.projectId));
    if (q.from) add('l.log_date >= ?', q.from); if (q.to) add('l.log_date <= ?', q.to);
    return this.db.query(`SELECT l.*, e.full_name, e.code, pr.name AS project_name, s.name AS site_name, t.task_no FROM work_logs l JOIN employees e ON e.id=l.employee_id
      LEFT JOIN projects pr ON pr.id=l.project_id LEFT JOIN sites s ON s.id=l.site_id LEFT JOIN tasks t ON t.id=l.task_id
      ${w.length ? `WHERE ${w.join(' AND ')}` : ''} ORDER BY l.log_date DESC, l.id DESC LIMIT 1000`, p);
  }
  @Post('work-logs') async addWorkLog(@CurrentUser() u: AuthUser, @Body() d: WorkLogDto) {
    if (!u.employeeId) throw new BadRequestException('Your login is not linked to an employee');
    if (d.logDate > localDate()) throw new BadRequestException('A work log cannot be for a future date');
    if (d.startTime && d.endTime && d.endTime <= d.startTime) throw new BadRequestException('End time must be after start time');
    if (d.taskId && !(await this.db.one('SELECT 1 FROM tasks WHERE id=$1 AND assigned_to=$2', [d.taskId, u.employeeId]))) throw new BadRequestException('Task is not assigned to you');
    const r = await this.db.one(`INSERT INTO work_logs (employee_id, log_date, activity, project_id, site_id, start_time, end_time, from_place, to_place, distance_km, description, outcome, task_id)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING *`, [u.employeeId, d.logDate, d.activity, d.projectId ?? null, d.siteId ?? null, d.startTime ?? null, d.endTime ?? null,
      d.fromPlace ?? null, d.toPlace ?? null, d.distanceKm ?? null, d.description, d.outcome ?? null, d.taskId ?? null]);
    return r;
  }
  @Delete('work-logs/:id') async deleteWorkLog(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    const l = await this.db.one('SELECT * FROM work_logs WHERE id=$1', [id]); if (!l) throw new NotFoundException();
    if (l.employee_id !== u.employeeId) throw new ForbiddenException('You can delete only your own work log');
    if (await this.db.one('SELECT 1 FROM expense_items WHERE work_log_id=$1', [id])) throw new BadRequestException('This log is linked to an expense claim');
    await this.db.query('DELETE FROM work_logs WHERE id=$1', [id]); return { ok: true };
  }

  // ================= claims =================
  private async canView(u: AuthUser, claim: any) {
    if (claim.employee_id === u.employeeId || can(u.role, 'expenses.review')) return true;
    if (!can(u.role, 'expenses.team')) return false;
    const team = await this.ctx.teamIds(u); return !team || team.includes(claim.employee_id);
  }
  private async prepareItems(c: Db, items: ItemDto[], employeeId: number) {
    const cats = new Map((await c.query('SELECT c.*, t.default_rate AS allowance_rate FROM expense_categories c LEFT JOIN allowance_types t ON t.id=c.allowance_type_id')).rows.map((x: any) => [x.id, x]));
    const today = localDate();
    return Promise.all(items.map(async (it) => {
      const cat: any = cats.get(it.categoryId);
      if (!cat || !cat.is_active) throw new BadRequestException(`Expense category #${it.categoryId} is not available`);
      if (it.expenseDate > today) throw new BadRequestException('Expense date cannot be in the future');
      if (it.workLogId && !(await c.query('SELECT 1 FROM work_logs WHERE id=$1 AND employee_id=$2', [it.workLogId, employeeId])).rows.length) throw new BadRequestException('Work log is not yours');
      if (cat.unit === 'amount') {
        if (!it.amount) throw new BadRequestException(`${cat.name}: enter the amount`);
        return { ...it, quantity: null, rate: null, amount: round2(it.amount) };
      }
      if (!it.quantity) throw new BadRequestException(`${cat.name}: enter the number of ${cat.unit === 'km' ? 'kilometres' : 'trips'}`);
      const rate = Number(cat.rate ?? cat.allowance_rate ?? 0); if (!rate) throw new BadRequestException(`${cat.name}: no rate configured`);
      return { ...it, rate, amount: round2(it.quantity * rate) };
    }));
  }
  private async writeItems(c: Db, claimId: number, claim: ClaimDto, items: any[]) {
    await c.query('DELETE FROM expense_items WHERE claim_id=$1', [claimId]);
    for (const it of items) await c.query(`INSERT INTO expense_items (claim_id, expense_date, category_id, description, purpose, quantity, rate, amount, project_id, site_id, work_log_id)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`, [claimId, it.expenseDate, it.categoryId, it.description, it.purpose ?? null, it.quantity, it.rate, it.amount, it.projectId ?? claim.projectId ?? null, it.siteId ?? claim.siteId ?? null, it.workLogId ?? null]);
    const total = round2(items.reduce((s, x) => s + x.amount, 0));
    await c.query('UPDATE expense_claims SET submitted_amount=$1, title=$2, project_id=$3, site_id=$4, updated_at=now() WHERE id=$5', [total, claim.title, claim.projectId ?? null, claim.siteId ?? null, claimId]);
  }
  private event(c: Db, claimId: number, action: string, u: AuthUser, from: string | null, to: string | null, comment?: string | null) {
    return c.query('INSERT INTO expense_events (claim_id, action, from_status, to_status, comment, by_user) VALUES ($1,$2,$3,$4,$5,$6)', [claimId, action, from, to, comment ?? null, u.id]);
  }
  private async lockClaim(c: Db, id: number) {
    const r = (await c.query(`SELECT cl.*, u.id AS owner_user FROM expense_claims cl LEFT JOIN users u ON u.employee_id=cl.employee_id AND u.is_active WHERE cl.id=$1 FOR UPDATE OF cl`, [id])).rows[0];
    if (!r) throw new NotFoundException('Claim not found'); return r;
  }

  @Post('expenses/claims') async create(@CurrentUser() u: AuthUser, @Body() d: ClaimDto) {
    if (!u.employeeId) throw new BadRequestException('Your login is not linked to an employee');
    return this.db.tx(async (c) => {
      const items = await this.prepareItems(c, d.items, u.employeeId!);
      const cl = (await c.query(`INSERT INTO expense_claims (employee_id, title, project_id, site_id) VALUES ($1,$2,$3,$4) RETURNING *`, [u.employeeId, d.title, d.projectId ?? null, d.siteId ?? null])).rows[0];
      await this.writeItems(c, cl.id, d, items); await this.event(c, cl.id, 'draft_saved', u, null, 'draft');
      return this.load(c, cl.id);
    });
  }
  @Put('expenses/claims/:id') async edit(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() d: ClaimDto) {
    return this.db.tx(async (c) => {
      const cl = await this.lockClaim(c, Number(id));
      if (cl.employee_id !== u.employeeId) throw new ForbiddenException('Only the employee who made the claim can edit it');
      if (!['draft', 'info_requested'].includes(cl.status)) throw new BadRequestException(`A ${cl.status.replace('_', ' ')} claim cannot be edited`);
      const items = await this.prepareItems(c, d.items, u.employeeId!);
      await c.query('UPDATE expense_attachments SET item_id=NULL WHERE claim_id=$1', [cl.id]);
      await this.writeItems(c, cl.id, d, items); await this.event(c, cl.id, 'edited', u, cl.status, cl.status);
      return this.load(c, cl.id);
    });
  }
  @Post('expenses/claims/:id/attachments') @UseInterceptors(FilesInterceptor('files', 10, { limits: { fileSize: config.maxUploadBytes } }))
  async attach(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() d: AttachDto, @UploadedFiles() files: any[] = []) {
    if (!files?.length) throw new BadRequestException('Choose at least one bill / receipt (JPG, PNG, WEBP or PDF)');
    return this.db.tx(async (c) => {
      const cl = await this.lockClaim(c, Number(id));
      const reviewer = can(u.role, 'expenses.review') && cl.employee_id !== u.employeeId;
      if (cl.employee_id !== u.employeeId && !reviewer) throw new ForbiddenException('Not allowed');
      if (!reviewer && !['draft', 'info_requested'].includes(cl.status)) throw new BadRequestException('Receipts can be added only while the claim is a draft or when more information is requested');
      if (d.itemId && !(await c.query('SELECT 1 FROM expense_items WHERE id=$1 AND claim_id=$2', [d.itemId, cl.id])).rows.length) throw new BadRequestException('Item does not belong to this claim');
      for (const f of files) {
        const fid = await this.files.save(c, 'bill', f, u.id);
        await c.query('INSERT INTO expense_attachments (claim_id, item_id, file_id, uploaded_by) VALUES ($1,$2,$3,$4)', [cl.id, d.itemId ?? null, fid, u.id]);
      }
      await this.event(c, cl.id, 'receipt_uploaded', u, cl.status, cl.status, `${files.length} file(s)`);
      return this.load(c, cl.id);
    });
  }
  /** Originals are never deleted – removal is recorded and the file stays available to reviewers */
  @Delete('expenses/attachments/:aid') async removeAttachment(@CurrentUser() u: AuthUser, @Param('aid') aid: string) {
    return this.db.tx(async (c) => {
      const a = (await c.query('SELECT a.*, cl.employee_id, cl.status FROM expense_attachments a JOIN expense_claims cl ON cl.id=a.claim_id WHERE a.id=$1 FOR UPDATE OF a', [aid])).rows[0];
      if (!a) throw new NotFoundException(); if (a.employee_id !== u.employeeId) throw new ForbiddenException('Not allowed');
      if (!['draft', 'info_requested'].includes(a.status)) throw new BadRequestException('Receipts of a submitted claim cannot be removed');
      await c.query('UPDATE expense_attachments SET removed_at=now(), removed_by=$1 WHERE id=$2', [u.id, aid]);
      await this.event(c, a.claim_id, 'receipt_removed', u, a.status, a.status, `attachment #${aid}`); return { ok: true };
    });
  }
  @Get('expenses/attachments/:aid') async download(@CurrentUser() u: AuthUser, @Param('aid') aid: string, @Res() res: any) {
    const a = await this.db.one('SELECT f.*, a.claim_id, cl.employee_id FROM expense_attachments a JOIN files f ON f.id=a.file_id JOIN expense_claims cl ON cl.id=a.claim_id WHERE a.id=$1', [aid]);
    if (!a) throw new NotFoundException(); if (!(await this.canView(u, a))) throw new ForbiddenException('Not allowed');
    await this.audit.log(null, u, 'receipt_downloaded', 'expense_claim', a.claim_id, undefined, { attachmentId: Number(aid) });
    sendStoredFile(res, a);
  }

  @Post('expenses/claims/:id/submit') @HttpCode(200) async submit(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.db.tx(async (c) => {
      const cl = await this.lockClaim(c, Number(id));
      if (cl.employee_id !== u.employeeId) throw new ForbiddenException('Only the employee who made the claim can submit it');
      if (!['draft', 'info_requested'].includes(cl.status)) throw new BadRequestException(`Claim is ${cl.status}`);
      const items = (await c.query('SELECT i.*, c.name, c.requires_receipt FROM expense_items i JOIN expense_categories c ON c.id=i.category_id WHERE i.claim_id=$1', [cl.id])).rows;
      if (!items.length) throw new BadRequestException('Add at least one expense');
      const att = (await c.query('SELECT item_id FROM expense_attachments WHERE claim_id=$1 AND removed_at IS NULL', [cl.id])).rows;
      const general = att.some((a: any) => a.item_id == null);
      const missing = items.filter((i: any) => i.requires_receipt && !general && !att.some((a: any) => a.item_id === i.id));
      if (missing.length) throw new BadRequestException(`Bill / receipt required for: ${missing.map((m: any) => m.description).join(', ')}`);
      const no = cl.claim_no || (await c.query(`SELECT 'EXP-' || to_char(now() AT TIME ZONE 'Asia/Kolkata','YYMM') || '-' || lpad(nextval('expense_claim_seq')::text, 5, '0') AS n`)).rows[0].n;
      const r = (await c.query(`UPDATE expense_claims SET status='submitted', claim_no=$1, submitted_at=now(), updated_at=now() WHERE id=$2 RETURNING *`, [no, cl.id])).rows[0];
      await this.event(c, cl.id, cl.status === 'info_requested' ? 'resubmitted' : 'submitted', u, cl.status, 'submitted');
      const reviewers = (await c.query(`SELECT id FROM users WHERE is_active AND role IN ('accountant','hr_manager','super_admin') AND id<>$1`, [u.id])).rows.map((x: any) => x.id);
      const emp = (await c.query('SELECT full_name FROM employees WHERE id=$1', [cl.employee_id])).rows[0];
      await this.notify.send(c, reviewers, { title: `Expense claim ${no}`, body: `${emp.full_name} – ₹${r.submitted_amount} · ${r.title}`, module: 'expenses', refId: cl.id, approvalFor: reviewers });
      return this.load(c, cl.id);
    });
  }
  @Post('expenses/claims/:id/cancel') @HttpCode(200) async cancel(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() d: CancelDto) {
    return this.db.tx(async (c) => {
      const cl = await this.lockClaim(c, Number(id));
      if (cl.employee_id !== u.employeeId) throw new ForbiddenException('Only the employee who made the claim can cancel it');
      if (!['draft', 'submitted', 'info_requested'].includes(cl.status)) throw new BadRequestException(`A ${cl.status} claim cannot be cancelled`);
      await c.query(`UPDATE expense_claims SET status='cancelled', updated_at=now() WHERE id=$1`, [cl.id]);
      await this.event(c, cl.id, 'cancelled', u, cl.status, 'cancelled', d.reason); return this.load(c, cl.id);
    });
  }

  @Post('expenses/claims/:id/review') @HttpCode(200) @Requires('expenses.review') async review(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() d: ReviewDto) {
    return this.db.tx(async (c) => {
      const cl = await this.lockClaim(c, Number(id));
      if (cl.employee_id === u.employeeId) throw new ForbiddenException('You cannot review your own claim');
      if (!['submitted', 'under_review'].includes(cl.status)) throw new BadRequestException(`Claim is ${cl.status.replace('_', ' ')} – nothing to review`);
      const notifyOwner = (title: string, body: string) => this.notify.send(c, [cl.owner_user], { title: `${cl.claim_no}: ${title}`, body, module: 'expenses', refId: cl.id });
      if (d.action === 'start') {
        await c.query(`UPDATE expense_claims SET status='under_review', reviewer_id=$1, updated_at=now() WHERE id=$2`, [u.id, cl.id]);
        await this.event(c, cl.id, 'review_started', u, cl.status, 'under_review');
      } else if (d.action === 'request_info') {
        if (!d.comment) throw new BadRequestException('Say what information is needed');
        await c.query(`UPDATE expense_claims SET status='info_requested', reviewer_id=$1, updated_at=now() WHERE id=$2`, [u.id, cl.id]);
        await this.event(c, cl.id, 'info_requested', u, cl.status, 'info_requested', d.comment);
        await notifyOwner('more information needed', d.comment);
      } else if (d.action === 'reject') {
        if (!d.comment) throw new BadRequestException('Give a reason for rejection');
        await c.query(`UPDATE expense_claims SET status='rejected', approved_amount=0, decided_by=$1, decided_at=now(), decision_comment=$2, updated_at=now() WHERE id=$3`, [u.id, d.comment, cl.id]);
        await this.event(c, cl.id, 'rejected', u, cl.status, 'rejected', d.comment);
        await notifyOwner('REJECTED', d.comment);
      } else {
        const items = (await c.query('SELECT * FROM expense_items WHERE claim_id=$1', [cl.id])).rows;
        const given = new Map((d.items || []).map((x) => [x.id, x]));
        let total = 0;
        for (const it of items) {
          const g = given.get(it.id); const amt = round2(g ? g.approvedAmount : Number(it.amount));
          if (amt > Number(it.amount)) throw new BadRequestException(`Approved amount for “${it.description}” is more than claimed`);
          if (amt < Number(it.amount) && !g?.adjustReason) throw new BadRequestException(`Give a reason for reducing “${it.description}”`);
          await c.query('UPDATE expense_items SET approved_amount=$1, adjust_reason=$2 WHERE id=$3', [amt, g?.adjustReason ?? null, it.id]); total += amt;
        }
        total = round2(total); if (total <= 0) throw new BadRequestException('Approved amount is zero – reject the claim instead');
        await c.query(`UPDATE expense_claims SET status='approved', approved_amount=$1, decided_by=$2, decided_at=now(), decision_comment=$3, reviewer_id=COALESCE(reviewer_id,$2), updated_at=now() WHERE id=$4`, [total, u.id, d.comment ?? null, cl.id]);
        await this.event(c, cl.id, 'approved', u, cl.status, 'approved', `₹${total} of ₹${cl.submitted_amount}${d.comment ? ` – ${d.comment}` : ''}`);
        await notifyOwner('APPROVED', `₹${total} approved of ₹${cl.submitted_amount} claimed${d.comment ? ` – ${d.comment}` : ''}. Accounts will arrange payment.`);
      }
      await this.audit.log(c, u, `expense_${d.action}`, 'expense_claim', cl.id, { status: cl.status }, d);
      return this.load(c, cl.id);
    });
  }
  /** Accounts decides how an approved claim is paid – directly, or with a payroll month (never both) */
  @Post('expenses/claims/:id/schedule') @HttpCode(200) @Requires('expenses.pay') async schedule(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() d: ScheduleDto) {
    return this.db.tx(async (c) => {
      const cl = await this.lockClaim(c, Number(id));
      if (!['approved', 'payment_processing'].includes(cl.status)) throw new BadRequestException(`Claim is ${cl.status}`);
      if (Number(cl.paid_amount) > 0 && d.payVia !== cl.pay_via) throw new BadRequestException('Part of this claim is already paid – the payment method cannot change');
      if (d.payVia === 'payroll') {
        if (!d.payrollPeriod) throw new BadRequestException('Choose the payroll month');
        const run = (await c.query('SELECT status FROM payroll_runs WHERE period=$1', [d.payrollPeriod])).rows[0];
        if (run?.status === 'locked') throw new BadRequestException(`Payroll ${d.payrollPeriod} is already locked`);
      }
      await c.query(`UPDATE expense_claims SET status='payment_processing', pay_via=$1, payroll_period=$2, updated_at=now() WHERE id=$3`, [d.payVia, d.payVia === 'payroll' ? d.payrollPeriod : null, cl.id]);
      await this.event(c, cl.id, 'payment_scheduled', u, cl.status, 'payment_processing', d.payVia === 'payroll' ? `With salary of ${d.payrollPeriod} (recalculate that payroll)` : 'Direct payment');
      await this.audit.log(c, u, 'expense_payment_scheduled', 'expense_claim', cl.id, undefined, d);
      return this.load(c, cl.id);
    });
  }
  @Post('expenses/claims/:id/payments') @HttpCode(200) @Requires('expenses.pay') async pay(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() d: PaymentDto) {
    if (d.method !== 'cash' && !d.reference) throw new BadRequestException('Enter the transaction / UTR / cheque number');
    if (d.paidOn > localDate()) throw new BadRequestException('Payment date cannot be in the future');
    return this.db.tx(async (c) => {
      const cl = await this.lockClaim(c, Number(id));
      if (cl.employee_id === u.employeeId) throw new ForbiddenException('You cannot pay your own claim');
      if (!['approved', 'payment_processing'].includes(cl.status)) throw new BadRequestException(cl.status === 'paid' ? 'This claim is already fully paid' : `Claim is ${cl.status}`);
      if (cl.pay_via === 'payroll') throw new BadRequestException(`This claim will be paid with payroll ${cl.payroll_period} – change it to direct payment first`);
      const due = round2(Number(cl.approved_amount) - Number(cl.paid_amount));
      if (round2(d.amount) > due) throw new BadRequestException(`Only ₹${due} is payable on this claim`);
      const p = (await c.query(`INSERT INTO expense_payments (payment_no, claim_id, amount, paid_on, method, reference, paid_by, note) VALUES ('PAY-' || lpad(nextval('payment_no_seq')::text, 5, '0'), $1,$2,$3,$4,$5,$6,$7) RETURNING *`,
        [cl.id, round2(d.amount), d.paidOn, d.method, d.reference?.trim() || null, u.id, d.note ?? null]).catch((e) => { if (e.code === '23505') throw new BadRequestException(`Reference ${d.reference} is already recorded for another payment – possible duplicate`); throw e; })).rows[0];
      const paid = round2(Number(cl.paid_amount) + d.amount); const full = paid >= Number(cl.approved_amount);
      await c.query(`UPDATE expense_claims SET paid_amount=$1, pay_via='direct', status=$2, updated_at=now() WHERE id=$3`, [paid, full ? 'paid' : 'payment_processing', cl.id]);
      await this.event(c, cl.id, full ? 'paid' : 'part_paid', u, cl.status, full ? 'paid' : 'payment_processing', `${p.payment_no} ₹${p.amount} by ${d.method}${d.reference ? ` (${d.reference})` : ''}`);
      await this.notify.send(c, [cl.owner_user], { title: `${cl.claim_no}: ₹${p.amount} paid`, body: `${d.method.replace('_', ' ')} on ${d.paidOn}${d.reference ? `, ref ${d.reference}` : ''}${full ? ' – claim fully paid' : ` – ₹${round2(Number(cl.approved_amount) - paid)} still payable`}`, module: 'expenses', refId: cl.id });
      await this.audit.log(c, u, 'expense_paid', 'expense_claim', cl.id, undefined, { payment: p.payment_no, amount: p.amount, method: d.method, reference: d.reference ?? null });
      return this.load(c, cl.id);
    });
  }

  @Get('expenses/claims') async list(@CurrentUser() u: AuthUser, @Query() q: Record<string, string>) {
    const p: unknown[] = []; const w: string[] = [];
    const add = (sql: string, v: unknown) => { p.push(v); w.push(sql.replace('?', `$${p.length}`)); };
    if (q.mine === 'true' || !can(u.role, 'expenses.team')) add('cl.employee_id = ?', u.employeeId ?? 0);
    else if (!can(u.role, 'expenses.review')) { const team = (await this.ctx.teamIds(u)) || []; add(`(cl.employee_id = ANY(?) OR cl.employee_id = ${Number(u.employeeId) || 0})`, team); w.push(`cl.status <> 'draft'`); }
    else w.push(`(cl.status <> 'draft' OR cl.employee_id = ${Number(u.employeeId) || 0})`);
    if (q.status === 'open') w.push(`cl.status IN ('submitted','under_review','info_requested')`);
    else if (q.status === 'payable') w.push(`cl.status IN ('approved','payment_processing')`);
    else if (q.status) add('cl.status = ?', q.status);
    if (q.employeeId) add('cl.employee_id = ?', Number(q.employeeId));
    if (q.projectId) add('cl.project_id = ?', Number(q.projectId));
    if (q.from) add('cl.created_at >= ?::date', q.from); if (q.to) add(`cl.created_at < ?::date + 1`, q.to);
    return this.db.query(`SELECT cl.*, e.full_name, e.code, pr.name AS project_name, (SELECT count(*)::int FROM expense_attachments a WHERE a.claim_id=cl.id AND a.removed_at IS NULL) AS receipts,
        cl.approved_amount - cl.paid_amount AS payable
      FROM expense_claims cl JOIN employees e ON e.id=cl.employee_id LEFT JOIN projects pr ON pr.id=cl.project_id
      ${w.length ? `WHERE ${w.join(' AND ')}` : ''} ORDER BY cl.updated_at DESC LIMIT 1000`, p);
  }
  @Get('expenses/claims/:id') async get(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    const r = await this.load(this.db.pool, Number(id)); if (!(await this.canView(u, r))) throw new ForbiddenException('Not allowed'); return r;
  }
  private async load(c: Db, id: number) {
    const cl = (await c.query(`SELECT cl.*, e.full_name, e.code, e.department_id, pr.name AS project_name, s.name AS site_name, du.login AS decided_by_login, ru.login AS reviewer_login
      FROM expense_claims cl JOIN employees e ON e.id=cl.employee_id LEFT JOIN projects pr ON pr.id=cl.project_id LEFT JOIN sites s ON s.id=cl.site_id
      LEFT JOIN users du ON du.id=cl.decided_by LEFT JOIN users ru ON ru.id=cl.reviewer_id WHERE cl.id=$1`, [id])).rows[0];
    if (!cl) throw new NotFoundException('Claim not found');
    const items = (await c.query(`SELECT i.*, c.name AS category, c.unit, c.per_claim_limit, c.requires_receipt, pr.name AS project_name, s.name AS site_name FROM expense_items i JOIN expense_categories c ON c.id=i.category_id
      LEFT JOIN projects pr ON pr.id=i.project_id LEFT JOIN sites s ON s.id=i.site_id WHERE i.claim_id=$1 ORDER BY i.expense_date, i.id`, [id])).rows;
    const attachments = (await c.query(`SELECT a.id, a.item_id, a.uploaded_at, a.removed_at, f.original_name, f.mime_type, f.size_bytes, u.login AS uploaded_by_login FROM expense_attachments a JOIN files f ON f.id=a.file_id
      LEFT JOIN users u ON u.id=a.uploaded_by WHERE a.claim_id=$1 ORDER BY a.id`, [id])).rows;
    const events = (await c.query('SELECT ev.*, u.login FROM expense_events ev LEFT JOIN users u ON u.id=ev.by_user WHERE claim_id=$1 ORDER BY ev.id', [id])).rows;
    const payments = (await c.query('SELECT p.*, u.login AS paid_by_login FROM expense_payments p LEFT JOIN users u ON u.id=p.paid_by WHERE claim_id=$1 ORDER BY p.id', [id])).rows;
    // policy checks shown to reviewers (they never block on their own)
    const warnings: string[] = [];
    const byCat = new Map<string, { sum: number; limit: number | null }>();
    items.forEach((i: any) => { const k = i.category; const v = byCat.get(k) || { sum: 0, limit: i.per_claim_limit }; v.sum += Number(i.amount); byCat.set(k, v); });
    byCat.forEach((v, k) => { if (v.limit != null && v.sum > Number(v.limit)) warnings.push(`${k}: ₹${round2(v.sum)} is above the per-claim limit of ₹${v.limit}`); });
    for (const i of items) {
      const dup = (await c.query(`SELECT cl.claim_no FROM expense_items x JOIN expense_claims cl ON cl.id=x.claim_id WHERE cl.employee_id=$1 AND x.claim_id<>$2 AND x.category_id=$3 AND x.expense_date=$4 AND x.amount=$5
        AND cl.status NOT IN ('draft','rejected','cancelled') LIMIT 1`, [cl.employee_id, id, i.category_id, i.expense_date, i.amount])).rows[0];
      if (dup) warnings.push(`“${i.description}” (${i.expense_date}, ₹${i.amount}) looks like a duplicate of ${dup.claim_no}`);
    }
    return { ...cl, payable: round2(Number(cl.approved_amount || 0) - Number(cl.paid_amount)), items, attachments, events, payments, warnings };
  }

  // ================= ledgers (Module 18) =================
  @Get('ledgers/employees') @Requires('ledgers.read') employeeLedger(@Query('from') from?: string, @Query('to') to?: string) {
    return this.db.query(`WITH cl AS (SELECT * FROM expense_claims WHERE status NOT IN ('draft','cancelled') AND ($1::date IS NULL OR submitted_at >= $1::date) AND ($2::date IS NULL OR submitted_at < $2::date + 1))
      SELECT e.id AS employee_id, e.code, e.full_name, d.name AS department,
        COALESCE(sum(cl.submitted_amount),0) AS submitted,
        COALESCE(sum(cl.approved_amount) FILTER (WHERE cl.status IN ('approved','payment_processing','paid')),0) AS approved,
        COALESCE(sum(cl.submitted_amount) FILTER (WHERE cl.status='rejected'),0) AS rejected,
        COALESCE(sum(cl.submitted_amount) FILTER (WHERE cl.status IN ('submitted','under_review','info_requested')),0) AS in_review,
        COALESCE(sum(cl.paid_amount),0) AS paid,
        COALESCE(sum(cl.approved_amount - cl.paid_amount) FILTER (WHERE cl.status IN ('approved','payment_processing')),0) AS payable,
        COALESCE((SELECT sum(a.amount) - COALESCE(sum((SELECT sum(r.amount) FROM advance_recoveries r WHERE r.advance_id=a.id)),0) FROM salary_advances a WHERE a.employee_id=e.id AND a.status='active'),0) AS advance_outstanding
      FROM employees e LEFT JOIN departments d ON d.id=e.department_id LEFT JOIN cl ON cl.employee_id=e.id
      GROUP BY e.id, d.name HAVING count(cl.id) > 0 OR EXISTS (SELECT 1 FROM salary_advances a WHERE a.employee_id=e.id AND a.status='active') ORDER BY e.code`, [from || null, to || null]);
  }
  @Get('ledgers/employees/:id') async employeeStatement(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    if (Number(id) !== u.employeeId && !can(u.role, 'ledgers.read')) throw new ForbiddenException('Not allowed');
    const rows = await this.db.query(`
      SELECT submitted_at AS at, 'claim_submitted' AS entry, claim_no AS ref, title AS detail, submitted_amount AS amount FROM expense_claims WHERE employee_id=$1 AND submitted_at IS NOT NULL
      UNION ALL SELECT decided_at, CASE WHEN status='rejected' THEN 'claim_rejected' ELSE 'claim_approved' END, claim_no, decision_comment, approved_amount FROM expense_claims WHERE employee_id=$1 AND decided_at IS NOT NULL
      UNION ALL SELECT p.created_at, 'payment', p.payment_no || ' · ' || cl.claim_no, p.method || COALESCE(' ' || p.reference,''), p.amount FROM expense_payments p JOIN expense_claims cl ON cl.id=p.claim_id WHERE cl.employee_id=$1
      UNION ALL SELECT approved_at, kind || '_given', kind || ' #' || id, reason, amount FROM salary_advances WHERE employee_id=$1 AND status IN ('active','closed')
      UNION ALL SELECT r.created_at, 'recovery', 'advance #' || r.advance_id, r.source || COALESCE(' ' || r.period,''), r.amount FROM advance_recoveries r JOIN salary_advances a ON a.id=r.advance_id WHERE a.employee_id=$1
      ORDER BY 1`, [id]);
    let payable = 0; let advance = 0;
    const entries = rows.map((r: any) => {
      const amt = Number(r.amount || 0);
      if (r.entry === 'claim_approved') payable += amt; if (r.entry === 'payment') payable -= amt;
      if (r.entry.endsWith('_given')) advance += amt; if (r.entry === 'recovery') advance -= amt;
      return { ...r, companyOwesEmployee: round2(payable), employeeOwesCompany: round2(advance) };
    });
    return { entries, companyOwesEmployee: round2(payable), employeeOwesCompany: round2(advance) };
  }
  @Get('ledgers/projects') @Requires('ledgers.read') projectLedger(@Query('from') from?: string, @Query('to') to?: string) {
    return this.db.query(`SELECT pr.id AS project_id, pr.code, pr.name, c.name AS category,
        count(i.id)::int AS items, COALESCE(sum(i.amount),0) AS claimed, COALESCE(sum(i.approved_amount) FILTER (WHERE cl.status IN ('approved','payment_processing','paid')),0) AS approved,
        COALESCE(sum(i.approved_amount) FILTER (WHERE cl.status='paid'),0) AS paid_claims
      FROM expense_items i JOIN expense_claims cl ON cl.id=i.claim_id JOIN expense_categories c ON c.id=i.category_id LEFT JOIN projects pr ON pr.id=i.project_id
      WHERE cl.status NOT IN ('draft','cancelled','rejected') AND ($1::date IS NULL OR i.expense_date >= $1::date) AND ($2::date IS NULL OR i.expense_date <= $2::date)
      GROUP BY pr.id, pr.code, pr.name, c.name ORDER BY pr.name NULLS LAST, c.name`, [from || null, to || null]);
  }
  @Get('ledgers/export.csv') @Requires('ledgers.read') @Header('Content-Type', 'text/csv; charset=utf-8')
  async exportCsv(@CurrentUser() u: AuthUser, @Query('type') type = 'employees', @Query('from') from?: string, @Query('to') to?: string) {
    await this.audit.log(null, u, 'ledger_exported', 'ledger', type);
    if (type === 'projects') return csv(['code', 'name', 'category', 'items', 'claimed', 'approved', 'paid_claims'], await this.projectLedger(from, to));
    return csv(['code', 'full_name', 'department', 'submitted', 'in_review', 'approved', 'rejected', 'paid', 'payable', 'advance_outstanding'], await this.employeeLedger(from, to));
  }
}

@Module({ controllers: [ExpensesController] })
export class ExpensesModule {}
