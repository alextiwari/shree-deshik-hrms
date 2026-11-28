/**
 * Module 23: recruitment → hire → onboarding checklist; employee documents (role-restricted); warnings; announcements;
 * resignation / termination → exit clearance (linked to assets, expense claims, advances, leave) → Full & Final settlement
 * (prepare → approve by a different person → pay) – after which the employee is marked Exited and the login disabled.
 */
import { BadRequestException, Body, Controller, Delete, ForbiddenException, Get, HttpCode, Module, NotFoundException, Param, Post, Put, Query, Res, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsDateString, IsEmail, IsIn, IsInt, IsNumber, IsOptional, IsString, Matches, MaxLength, Min, MinLength, ValidateNested } from 'class-validator';
import { DbService, Db } from '../../common/db.service';
import { AuditService } from '../../common/audit.service';
import { AuthUser, CurrentUser, Requires, can } from '../../common/auth';
import { FilesService, sendStoredFile } from '../../common/files.service';
import { MonthService } from '../../common/month.service';
import { WorkContextService } from '../../common/work-context.service';
import { config } from '../../common/config';
import { addDays, localDate } from '../../common/time';
import { round2 } from '../../../../payroll-engine/src';
import { NotificationsService } from '../notifications/notifications.module';
import { LeaveModule } from '../leave/leave.module';
import { LeaveService } from '../leave/leave.service';

const STAGES = ['applied', 'screening', 'interview', 'offered', 'rejected', 'withdrawn'];
const DOC_TYPES = ['id_proof', 'address_proof', 'pan_card', 'photo', 'offer_letter', 'appointment_letter', 'education', 'experience', 'bank_proof', 'contract', 'relieving_letter', 'other'];
const ONBOARDING = ['Offer & appointment letter signed', 'ID & address proof collected', 'PAN & bank details recorded', 'Photo collected', 'Login created', 'Shift & attendance rule assigned', 'Assets issued (ID card, phone, tools)', 'Induction & safety briefing'];

class OpeningDto {
  @IsString() @MinLength(3) @MaxLength(120) title: string; @IsOptional() @IsInt() departmentId?: number; @IsOptional() @IsInt() designationId?: number; @IsOptional() @IsInt() projectId?: number;
  @IsInt() @Min(1) positions: number; @IsOptional() @IsIn(['open', 'on_hold', 'closed']) status?: string; @IsOptional() @IsString() @MaxLength(3000) description?: string;
}
class CandidateDto {
  @Type(() => Number) @IsInt() openingId: number; @IsString() @MinLength(2) @MaxLength(120) fullName: string; @Matches(/^[0-9+\- ]{10,15}$/, { message: 'mobile must be 10–15 digits' }) mobile: string;
  @IsOptional() @IsEmail() email?: string; @IsOptional() @IsString() @MaxLength(60) source?: string; @IsOptional() @Type(() => Number) @IsNumber() @Min(0) expectedSalary?: number; @IsOptional() @IsString() @MaxLength(1000) notes?: string;
}
class StageDto { @IsIn(STAGES) stage: string; @IsOptional() @IsString() @MaxLength(500) note?: string; @IsOptional() @IsDateString() interviewAt?: string; @IsOptional() @IsNumber() @Min(0) offeredSalary?: number; }
class HireDto {
  @IsDateString() joiningDate: string; @IsOptional() @IsInt() departmentId?: number; @IsOptional() @IsInt() designationId?: number; @IsOptional() @IsInt() reportingManagerId?: number;
  @IsOptional() @IsInt() projectId?: number; @IsOptional() @IsInt() siteId?: number; @IsNumber() @Min(0) grossSalary: number;
  @IsOptional() @IsIn(['Permanent', 'Contract', 'Part-time', 'Probation', 'Daily wage', 'Intern']) employmentType?: string;
}
class ItemDto { @IsString() @MinLength(3) @MaxLength(120) item: string; }
class ToggleDto { @IsBoolean() done: boolean; @IsOptional() @IsString() @MaxLength(300) note?: string; }
class DocDto { @IsIn(DOC_TYPES) docType: string; @IsString() @MinLength(2) @MaxLength(120) title: string; @IsOptional() @IsDateString() expiresOn?: string; }
class WarningDto { @IsInt() employeeId: number; @IsIn(['verbal', 'written', 'final']) level: string; @IsString() @MinLength(3) @MaxLength(160) subject: string; @IsString() @MinLength(10) @MaxLength(3000) details: string; @IsOptional() @IsDateString() issuedOn?: string; }
class ResponseDto { @IsOptional() @IsString() @MaxLength(2000) response?: string; }
class AnnouncementDto {
  @IsString() @MinLength(3) @MaxLength(160) title: string; @IsString() @MinLength(3) @MaxLength(5000) body: string; @IsIn(['all', 'department', 'project', 'site']) audience: string;
  @IsOptional() @IsInt() audienceId?: number; @IsOptional() @IsBoolean() pinned?: boolean; @IsOptional() @IsDateString() expiresOn?: string;
}
class ExitDto {
  @IsOptional() @IsInt() employeeId?: number; @IsIn(['resignation', 'termination', 'retirement', 'contract_end', 'absconding']) exitType: string;
  @IsString() @MinLength(5) @MaxLength(2000) reason: string; @IsOptional() @IsInt() @Min(0) noticeDays?: number; @IsDateString() requestedLastDay: string;
}
class ExitDecideDto { @IsIn(['accept', 'reject']) decision: string; @IsOptional() @IsDateString() approvedLastDay?: string; @IsOptional() @IsString() @MaxLength(1000) comment?: string; }
class ClearDto { @IsIn(['cleared', 'waived']) status: string; @IsOptional() @IsString() @MaxLength(500) note?: string; }
class AdjustmentDto { @IsIn(['earning', 'deduction']) kind: string; @IsString() @MinLength(3) @MaxLength(100) label: string; @IsNumber() @Min(0.01) amount: number; @IsString() @MinLength(5) @MaxLength(300) reason: string; }
class FnfDto { @IsOptional() @IsArray() @ArrayMaxSize(20) @ValidateNested({ each: true }) @Type(() => AdjustmentDto) adjustments?: AdjustmentDto[]; }
class FnfPayDto { @IsDateString() paidOn: string; @IsIn(['bank_transfer', 'upi', 'cash', 'cheque']) method: string; @IsOptional() @IsString() @MaxLength(80) reference?: string; }

@Controller()
export class LifecycleController {
  constructor(private db: DbService, private audit: AuditService, private files: FilesService, private month: MonthService, private ctx: WorkContextService, private notify: NotificationsService, private leave: LeaveService) {}

  private async hrUsers(c: Db, except?: number) { return (await c.query(`SELECT id FROM users WHERE is_active AND role IN ('hr_manager','super_admin') AND id<>$1`, [except ?? 0])).rows.map((r: any) => r.id); }

  // ================= recruitment =================
  @Get('recruitment/openings') @Requires('recruitment.manage') openings() {
    return this.db.query(`SELECT o.*, d.name AS department, g.name AS designation, pr.name AS project_name,
        (SELECT count(*)::int FROM candidates c WHERE c.opening_id=o.id) AS candidates, (SELECT count(*)::int FROM candidates c WHERE c.opening_id=o.id AND c.stage='hired') AS hired
      FROM job_openings o LEFT JOIN departments d ON d.id=o.department_id LEFT JOIN designations g ON g.id=o.designation_id LEFT JOIN projects pr ON pr.id=o.project_id ORDER BY o.status='open' DESC, o.id DESC`);
  }
  @Post('recruitment/openings') @Requires('recruitment.manage') async addOpening(@CurrentUser() u: AuthUser, @Body() d: OpeningDto) {
    const r = await this.db.one(`INSERT INTO job_openings (title, department_id, designation_id, project_id, positions, status, description, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
      [d.title, d.departmentId ?? null, d.designationId ?? null, d.projectId ?? null, d.positions, d.status ?? 'open', d.description ?? null, u.id]);
    await this.audit.log(null, u, 'opening_created', 'job_opening', r!.id); return r;
  }
  @Put('recruitment/openings/:id') @Requires('recruitment.manage') async editOpening(@Param('id') id: string, @Body() d: OpeningDto) {
    const r = await this.db.one(`UPDATE job_openings SET title=$1, department_id=$2, designation_id=$3, project_id=$4, positions=$5, status=COALESCE($6,status), description=$7 WHERE id=$8 RETURNING *`,
      [d.title, d.departmentId ?? null, d.designationId ?? null, d.projectId ?? null, d.positions, d.status ?? null, d.description ?? null, id]); if (!r) throw new NotFoundException(); return r;
  }
  @Get('recruitment/candidates') @Requires('recruitment.manage') candidates(@Query('openingId') oid?: string) {
    return this.db.query(`SELECT c.*, o.title AS opening_title, f.original_name AS resume_name, e.code AS employee_code FROM candidates c JOIN job_openings o ON o.id=c.opening_id
      LEFT JOIN files f ON f.id=c.resume_file_id LEFT JOIN employees e ON e.id=c.hired_employee_id WHERE ($1::bigint IS NULL OR c.opening_id=$1) ORDER BY c.updated_at DESC`, [oid || null]);
  }
  @Get('recruitment/candidates/:id') @Requires('recruitment.manage') async candidate(@Param('id') id: string) {
    const c = await this.db.one('SELECT c.*, o.title AS opening_title FROM candidates c JOIN job_openings o ON o.id=c.opening_id WHERE c.id=$1', [id]); if (!c) throw new NotFoundException();
    return { ...c, events: await this.db.query('SELECT ev.*, u.login FROM candidate_events ev LEFT JOIN users u ON u.id=ev.by_user WHERE candidate_id=$1 ORDER BY ev.id', [id]) };
  }
  @Post('recruitment/candidates') @Requires('recruitment.manage') @UseInterceptors(FileInterceptor('resume', { limits: { fileSize: config.maxUploadBytes } }))
  async addCandidate(@CurrentUser() u: AuthUser, @Body() d: CandidateDto, @UploadedFile() file?: any) {
    return this.db.tx(async (c) => {
      const o = (await c.query('SELECT * FROM job_openings WHERE id=$1', [d.openingId])).rows[0]; if (!o) throw new BadRequestException('Opening not found');
      if (o.status !== 'open') throw new BadRequestException(`Opening is ${o.status.replace('_', ' ')}`);
      if ((await c.query(`SELECT 1 FROM candidates WHERE opening_id=$1 AND mobile=$2 AND stage NOT IN ('rejected','withdrawn')`, [d.openingId, d.mobile])).rows.length) throw new BadRequestException('This candidate has already applied for this opening');
      const fid = file ? await this.files.save(c, 'document', file, u.id) : null;
      const r = (await c.query(`INSERT INTO candidates (opening_id, full_name, mobile, email, source, expected_salary, notes, resume_file_id) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
        [d.openingId, d.fullName, d.mobile, d.email ?? null, d.source ?? null, d.expectedSalary ?? null, d.notes ?? null, fid])).rows[0];
      await c.query(`INSERT INTO candidate_events (candidate_id, to_stage, note, by_user) VALUES ($1,'applied','Added',$2)`, [r.id, u.id]); return r;
    });
  }
  @Get('recruitment/candidates/:id/resume') @Requires('recruitment.manage') async resume(@Param('id') id: string, @Res() res: any) {
    const f = await this.db.one('SELECT f.* FROM candidates c JOIN files f ON f.id=c.resume_file_id WHERE c.id=$1', [id]); if (!f) throw new NotFoundException('No resume'); sendStoredFile(res, f);
  }
  @Post('recruitment/candidates/:id/stage') @HttpCode(200) @Requires('recruitment.manage') async stage(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() d: StageDto) {
    return this.db.tx(async (c) => {
      const cd = (await c.query('SELECT * FROM candidates WHERE id=$1 FOR UPDATE', [id])).rows[0]; if (!cd) throw new NotFoundException();
      if (['hired', 'rejected', 'withdrawn'].includes(cd.stage)) throw new BadRequestException(`Candidate is already ${cd.stage}`);
      if (d.stage === 'interview' && !d.interviewAt && !cd.interview_at) throw new BadRequestException('Set the interview date & time');
      if (d.stage === 'offered' && !d.offeredSalary && !cd.offered_salary) throw new BadRequestException('Enter the offered salary');
      if (d.stage === 'rejected' && !d.note) throw new BadRequestException('Give a reason');
      const r = (await c.query(`UPDATE candidates SET stage=$1, interview_at=COALESCE($2, interview_at), offered_salary=COALESCE($3, offered_salary), updated_at=now() WHERE id=$4 RETURNING *`,
        [d.stage, d.interviewAt ?? null, d.offeredSalary ?? null, id])).rows[0];
      await c.query('INSERT INTO candidate_events (candidate_id, from_stage, to_stage, note, by_user) VALUES ($1,$2,$3,$4,$5)', [id, cd.stage, d.stage, d.note ?? null, u.id]); return r;
    });
  }
  /** Hire = create the employee record (auto ID) + onboarding checklist. The candidate must have an accepted offer. */
  @Post('recruitment/candidates/:id/hire') @HttpCode(200) @Requires('recruitment.manage') async hire(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() d: HireDto) {
    if (!can(u.role, 'employees.write')) throw new ForbiddenException('Creating employees needs HR rights');
    return this.db.tx(async (c) => {
      const cd = (await c.query('SELECT c.*, o.department_id, o.designation_id, o.project_id, o.positions, o.id AS oid FROM candidates c JOIN job_openings o ON o.id=c.opening_id WHERE c.id=$1 FOR UPDATE OF c', [id])).rows[0];
      if (!cd) throw new NotFoundException(); if (cd.stage !== 'offered') throw new BadRequestException('Only a candidate with an offer can be hired');
      const e = (await c.query(`INSERT INTO employees (code, full_name, mobile, email, joining_date, employment_type, status, department_id, designation_id, reporting_manager_id, project_id, site_id, gross_salary)
        VALUES ('SDI-' || lpad(nextval('employee_code_seq')::text, 4, '0'), $1,$2,$3,$4,$5,'Active',$6,$7,$8,$9,$10,$11) RETURNING *`,
      [cd.full_name, cd.mobile, cd.email, d.joiningDate, d.employmentType ?? 'Probation', d.departmentId ?? cd.department_id, d.designationId ?? cd.designation_id, d.reportingManagerId ?? null,
        d.projectId ?? cd.project_id, d.siteId ?? null, d.grossSalary])).rows[0];
      await c.query(`UPDATE candidates SET stage='hired', hired_employee_id=$1, updated_at=now() WHERE id=$2`, [e.id, id]);
      await c.query(`INSERT INTO candidate_events (candidate_id, from_stage, to_stage, note, by_user) VALUES ($1,'offered','hired',$2,$3)`, [id, `Employee ${e.code} created`, u.id]);
      for (const [i, item] of ONBOARDING.entries()) await c.query('INSERT INTO onboarding_items (employee_id, item, sort) VALUES ($1,$2,$3)', [e.id, item, i]);
      const filled = (await c.query(`SELECT count(*)::int AS n FROM candidates WHERE opening_id=$1 AND stage='hired'`, [cd.oid])).rows[0].n;
      if (filled >= cd.positions) await c.query(`UPDATE job_openings SET status='closed' WHERE id=$1`, [cd.oid]);
      if (cd.resume_file_id) await c.query(`INSERT INTO employee_documents (employee_id, doc_type, title, file_id, uploaded_by) VALUES ($1,'other','Resume',$2,$3)`, [e.id, cd.resume_file_id, u.id]);
      await this.audit.log(c, u, 'candidate_hired', 'employee', e.id, undefined, { code: e.code, candidateId: Number(id), salary: d.grossSalary });
      return { employee: e, openingClosed: filled >= cd.positions };
    });
  }

  // ================= onboarding =================
  @Get('onboarding') @Requires('employees.write') onboarding() {
    return this.db.query(`SELECT e.id, e.code, e.full_name, e.joining_date, count(o.id)::int AS items, count(o.done_at)::int AS done FROM employees e JOIN onboarding_items o ON o.employee_id=e.id
      GROUP BY e.id HAVING count(o.done_at) < count(o.id) OR max(o.done_at) > now() - interval '30 days' ORDER BY e.joining_date DESC`);
  }
  @Get('onboarding/:employeeId') async onboardingFor(@CurrentUser() u: AuthUser, @Param('employeeId') eid: string) {
    if (Number(eid) !== u.employeeId && !can(u.role, 'employees.write')) throw new ForbiddenException('Not allowed');
    return this.db.query('SELECT o.*, us.login AS done_by_login FROM onboarding_items o LEFT JOIN users us ON us.id=o.done_by WHERE o.employee_id=$1 ORDER BY o.sort, o.id', [eid]);
  }
  @Post('onboarding/:employeeId/items') @Requires('employees.write') async addItem(@Param('employeeId') eid: string, @Body() d: ItemDto) {
    return this.db.one(`INSERT INTO onboarding_items (employee_id, item, sort) VALUES ($1,$2,(SELECT COALESCE(max(sort),0)+1 FROM onboarding_items WHERE employee_id=$1)) RETURNING *`, [eid, d.item])
      .catch((e) => { if (e.code === '23505') throw new BadRequestException('Item already in the checklist'); throw e; });
  }
  @Post('onboarding/items/:id') @HttpCode(200) @Requires('employees.write') async toggle(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() d: ToggleDto) {
    const r = await this.db.one('UPDATE onboarding_items SET done_at=$1, done_by=$2, note=$3 WHERE id=$4 RETURNING *', [d.done ? new Date() : null, d.done ? u.id : null, d.note ?? null, id]);
    if (!r) throw new NotFoundException(); return r;
  }

  // ================= documents =================
  private async docAccess(u: AuthUser, employeeId: number) { if (employeeId !== u.employeeId && !can(u.role, 'hr.documents')) throw new ForbiddenException('Employee documents are visible only to HR and the employee'); }
  @Get('employees/:id/documents') async documents(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    await this.docAccess(u, Number(id));
    return this.db.query(`SELECT d.id, d.doc_type, d.title, d.expires_on, d.uploaded_at, d.verified_at, d.removed_at, f.original_name, f.mime_type, f.size_bytes, uu.login AS uploaded_by_login, vu.login AS verified_by_login
      FROM employee_documents d JOIN files f ON f.id=d.file_id LEFT JOIN users uu ON uu.id=d.uploaded_by LEFT JOIN users vu ON vu.id=d.verified_by
      WHERE d.employee_id=$1 ${can(u.role, 'hr.documents') ? '' : 'AND d.removed_at IS NULL'} ORDER BY d.removed_at NULLS FIRST, d.doc_type, d.id DESC`, [id]);
  }
  @Post('employees/:id/documents') @UseInterceptors(FileInterceptor('file', { limits: { fileSize: config.maxUploadBytes } }))
  async upload(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() d: DocDto, @UploadedFile() file: any) {
    await this.docAccess(u, Number(id)); if (!file) throw new BadRequestException('Choose a file (PDF / JPG / PNG)');
    return this.db.tx(async (c) => {
      const fid = await this.files.save(c, 'document', file, u.id);
      const r = (await c.query('INSERT INTO employee_documents (employee_id, doc_type, title, file_id, expires_on, uploaded_by) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *', [id, d.docType, d.title, fid, d.expiresOn ?? null, u.id])).rows[0];
      if (Number(id) === u.employeeId) await this.notify.send(c, await this.hrUsers(c, u.id), { title: 'Document uploaded for verification', body: `${d.title} (${d.docType.replace(/_/g, ' ')})`, module: 'documents', refId: r.id });
      await this.audit.log(c, u, 'document_uploaded', 'employee', id, undefined, { docType: d.docType, title: d.title }); return r;
    });
  }
  @Post('documents/:id/verify') @HttpCode(200) @Requires('hr.documents') async verify(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    const r = await this.db.one('UPDATE employee_documents SET verified_by=$1, verified_at=now() WHERE id=$2 AND removed_at IS NULL RETURNING *', [u.id, id]); if (!r) throw new NotFoundException();
    await this.audit.log(null, u, 'document_verified', 'employee', r.employee_id, undefined, { documentId: Number(id) }); return r;
  }
  @Delete('documents/:id') @Requires('hr.documents') async removeDoc(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    const r = await this.db.one('UPDATE employee_documents SET removed_at=now(), removed_by=$1 WHERE id=$2 AND removed_at IS NULL RETURNING *', [u.id, id]); if (!r) throw new NotFoundException();
    await this.audit.log(null, u, 'document_removed', 'employee', r.employee_id, undefined, { documentId: Number(id) }); return { ok: true };
  }
  @Get('documents/:id/file') async docFile(@CurrentUser() u: AuthUser, @Param('id') id: string, @Res() res: any) {
    const f = await this.db.one('SELECT f.*, d.employee_id, d.removed_at FROM employee_documents d JOIN files f ON f.id=d.file_id WHERE d.id=$1', [id]); if (!f) throw new NotFoundException();
    await this.docAccess(u, f.employee_id); if (f.removed_at && !can(u.role, 'hr.documents')) throw new NotFoundException();
    await this.audit.log(null, u, 'document_downloaded', 'employee', f.employee_id, undefined, { documentId: Number(id) }); sendStoredFile(res, f);
  }
  @Get('documents/expiring') @Requires('hr.documents') expiring(@Query('days') days = '30') {
    return this.db.query(`SELECT d.id, d.title, d.doc_type, d.expires_on, e.id AS employee_id, e.code, e.full_name FROM employee_documents d JOIN employees e ON e.id=d.employee_id
      WHERE d.removed_at IS NULL AND d.expires_on <= CURRENT_DATE + $1::int AND e.status <> 'Exited' ORDER BY d.expires_on`, [Number(days) || 30]);
  }

  // ================= warnings =================
  @Get('hr/warnings') @Requires('hr.warnings') warnings(@Query('employeeId') eid?: string) {
    return this.db.query(`SELECT w.*, e.full_name, e.code, u.login AS issued_by_login FROM hr_warnings w JOIN employees e ON e.id=w.employee_id LEFT JOIN users u ON u.id=w.issued_by
      WHERE ($1::bigint IS NULL OR w.employee_id=$1) ORDER BY w.id DESC`, [eid || null]);
  }
  @Post('hr/warnings') @Requires('hr.warnings') async addWarning(@CurrentUser() u: AuthUser, @Body() d: WarningDto) {
    if (d.employeeId === u.employeeId) throw new ForbiddenException('You cannot issue a warning to yourself');
    return this.db.tx(async (c) => {
      const r = (await c.query('INSERT INTO hr_warnings (employee_id, level, subject, details, issued_on, issued_by) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *', [d.employeeId, d.level, d.subject, d.details, d.issuedOn ?? localDate(), u.id])).rows[0];
      const us = (await c.query('SELECT id FROM users WHERE employee_id=$1 AND is_active', [d.employeeId])).rows.map((x: any) => x.id);
      await this.notify.send(c, us, { title: `${d.level[0].toUpperCase()}${d.level.slice(1)} warning: ${d.subject}`, body: 'Please read it in My Self-Service and add your response.', module: 'warnings', refId: r.id });
      await this.audit.log(c, u, 'warning_issued', 'employee', d.employeeId, undefined, { level: d.level, subject: d.subject }); return r;
    });
  }
  @Get('me/warnings') myWarnings(@CurrentUser() u: AuthUser) { return this.db.query('SELECT w.*, u.login AS issued_by_login FROM hr_warnings w LEFT JOIN users u ON u.id=w.issued_by WHERE employee_id=$1 ORDER BY id DESC', [u.employeeId ?? 0]); }
  @Post('hr/warnings/:id/acknowledge') @HttpCode(200) async ackWarning(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() d: ResponseDto) {
    const w = await this.db.one('SELECT * FROM hr_warnings WHERE id=$1', [id]); if (!w) throw new NotFoundException();
    if (w.employee_id !== u.employeeId) throw new ForbiddenException('Not your warning'); if (w.acknowledged_at) throw new BadRequestException('Already acknowledged');
    return this.db.one('UPDATE hr_warnings SET acknowledged_at=now(), employee_response=$1 WHERE id=$2 RETURNING *', [d.response ?? null, id]);
  }

  // ================= announcements =================
  @Get('announcements') async announcements(@CurrentUser() u: AuthUser) {
    const e = u.employeeId ? await this.db.one('SELECT department_id, project_id, site_id FROM employees WHERE id=$1', [u.employeeId]) : null;
    const all = can(u.role, 'announcements.write');
    return this.db.query(`SELECT a.*, us.login AS created_by_login, (r.user_id IS NOT NULL) AS is_read,
        CASE a.audience WHEN 'department' THEN (SELECT name FROM departments WHERE id=a.audience_id) WHEN 'project' THEN (SELECT name FROM projects WHERE id=a.audience_id) WHEN 'site' THEN (SELECT name FROM sites WHERE id=a.audience_id) ELSE 'Everyone' END AS audience_name,
        (SELECT count(*)::int FROM announcement_reads x WHERE x.announcement_id=a.id) AS reads
      FROM announcements a LEFT JOIN users us ON us.id=a.created_by LEFT JOIN announcement_reads r ON r.announcement_id=a.id AND r.user_id=$1
      WHERE a.publish_at <= now() AND (a.expires_on IS NULL OR a.expires_on >= CURRENT_DATE)
        AND ($2 OR a.audience='all' OR (a.audience='department' AND a.audience_id=$3) OR (a.audience='project' AND a.audience_id=$4) OR (a.audience='site' AND a.audience_id=$5))
      ORDER BY a.pinned DESC, a.publish_at DESC LIMIT 200`, [u.id, all, e?.department_id ?? 0, e?.project_id ?? 0, e?.site_id ?? 0]);
  }
  @Post('announcements') @Requires('announcements.write') async announce(@CurrentUser() u: AuthUser, @Body() d: AnnouncementDto) {
    if (d.audience !== 'all' && !d.audienceId) throw new BadRequestException(`Choose the ${d.audience}`);
    return this.db.tx(async (c) => {
      const r = (await c.query('INSERT INTO announcements (title, body, audience, audience_id, pinned, expires_on, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *',
        [d.title, d.body, d.audience, d.audience === 'all' ? null : d.audienceId, !!d.pinned, d.expiresOn ?? null, u.id])).rows[0];
      const col = { department: 'department_id', project: 'project_id', site: 'site_id' }[d.audience as 'department'];
      const users = (await c.query(`SELECT us.id FROM users us JOIN employees e ON e.id=us.employee_id WHERE us.is_active AND e.status <> 'Exited' ${col ? `AND e.${col}=$1` : ''}`, col ? [d.audienceId] : [])).rows.map((x: any) => x.id);
      await this.notify.send(c, users.filter((x: number) => x !== u.id), { title: `📢 ${d.title}`, body: d.body.slice(0, 180), module: 'announcements', refId: r.id });
      await this.audit.log(c, u, 'announcement_published', 'announcement', r.id, undefined, { audience: d.audience, recipients: users.length });
      return { ...r, recipients: users.length };
    });
  }
  @Post('announcements/:id/read') @HttpCode(200) async read(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    await this.db.query('INSERT INTO announcement_reads (announcement_id, user_id) VALUES ($1,$2) ON CONFLICT DO NOTHING', [id, u.id]); return { ok: true };
  }

  // ================= exit, clearance, full & final =================
  @Post('exits') async startExit(@CurrentUser() u: AuthUser, @Body() d: ExitDto) {
    const eid = d.employeeId ?? u.employeeId;
    if (!eid) throw new BadRequestException('Choose the employee');
    const self = eid === u.employeeId;
    if (!self && !can(u.role, 'exits.manage')) throw new ForbiddenException('Only HR can start an exit for someone else');
    if (self && d.exitType !== 'resignation') throw new BadRequestException('Employees can only submit a resignation');
    return this.db.tx(async (c) => {
      const e = (await c.query('SELECT e.*, m.id AS mgr_emp, mu.id AS mgr_user FROM employees e LEFT JOIN employees m ON m.id=e.reporting_manager_id LEFT JOIN users mu ON mu.employee_id=m.id AND mu.is_active WHERE e.id=$1', [eid])).rows[0];
      if (!e) throw new NotFoundException('Employee not found'); if (e.status === 'Exited') throw new BadRequestException('Employee has already exited');
      if (d.requestedLastDay < localDate() && self) throw new BadRequestException('Last working day cannot be in the past');
      const r = (await c.query(`INSERT INTO employee_exits (employee_id, exit_type, reason, submitted_on, notice_days, requested_last_day, initiated_by) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
        [eid, d.exitType, d.reason, localDate(), d.noticeDays ?? 30, d.requestedLastDay, u.id]).catch((x) => { if (x.code === '23505') throw new BadRequestException('An exit is already in progress for this employee'); throw x; })).rows[0];
      const to = [...(await this.hrUsers(c, u.id)), e.mgr_user].filter(Boolean);
      await this.notify.send(c, to, { title: `${d.exitType === 'resignation' ? 'Resignation' : 'Exit'}: ${e.full_name}`, body: `Requested last day ${d.requestedLastDay} · ${d.reason.slice(0, 120)}`, module: 'exits', refId: r.id, approvalFor: await this.hrUsers(c, u.id) });
      await this.audit.log(c, u, 'exit_started', 'employee', eid, undefined, { exitId: r.id, type: d.exitType, lastDay: d.requestedLastDay }); return r;
    });
  }
  @Get('exits') @Requires('exits.clear') exits(@Query('status') status?: string) {
    return this.db.query(`SELECT x.*, e.code, e.full_name, d.name AS department, f.status AS fnf_status, f.net AS fnf_net,
        (SELECT count(*)::int FROM exit_clearance c WHERE c.exit_id=x.id AND c.status='pending') AS pending_items
      FROM employee_exits x JOIN employees e ON e.id=x.employee_id LEFT JOIN departments d ON d.id=e.department_id LEFT JOIN fnf_settlements f ON f.exit_id=x.id
      WHERE ($1::text IS NULL OR x.status=$1) ORDER BY x.status IN ('closed','rejected','withdrawn'), x.id DESC`, [status || null]);
  }
  @Get('me/exit') async myExit(@CurrentUser() u: AuthUser) {
    const x = await this.db.one(`SELECT id FROM employee_exits WHERE employee_id=$1 ORDER BY id DESC LIMIT 1`, [u.employeeId ?? 0]);
    return x ? this.loadExit(this.db.pool, x.id, true) : null;
  }
  @Get('exits/:id') @Requires('exits.clear') getExit(@Param('id') id: string) { return this.loadExit(this.db.pool, Number(id)); }

  private async outstanding(c: Db, eid: number) {
    const assets = (await c.query(`SELECT aa.id, a.asset_code, a.name, a.purchase_cost FROM asset_assignments aa JOIN assets a ON a.id=aa.asset_id WHERE aa.employee_id=$1 AND aa.returned_on IS NULL AND aa.closed_reason IS NULL`, [eid])).rows;
    const recoveries = (await c.query(`SELECT aa.id, a.asset_code, a.name, aa.recovery_amount, aa.recovery_status FROM asset_assignments aa JOIN assets a ON a.id=aa.asset_id WHERE aa.employee_id=$1 AND aa.recovery_status IN ('proposed','approved')`, [eid])).rows;
    const claimsOpen = (await c.query(`SELECT id, claim_no, status, submitted_amount FROM expense_claims WHERE employee_id=$1 AND status IN ('submitted','under_review','info_requested')`, [eid])).rows;
    const claimsPayable = (await c.query(`SELECT id, claim_no, status, pay_via, payroll_period, approved_amount - paid_amount AS payable FROM expense_claims WHERE employee_id=$1 AND status IN ('approved','payment_processing') AND approved_amount > paid_amount`, [eid])).rows;
    const advances = (await c.query(`SELECT a.id, a.kind, a.amount, a.amount - COALESCE((SELECT sum(amount) FROM advance_recoveries r WHERE r.advance_id=a.id),0) AS outstanding FROM salary_advances a WHERE a.employee_id=$1 AND a.status='active'`, [eid])).rows;
    const leavePending = (await c.query(`SELECT request_no FROM leave_requests WHERE employee_id=$1 AND status IN ('pending','in_review')`, [eid])).rows;
    return { assets, recoveries, claimsOpen, claimsPayable, advances, leavePending };
  }
  private async loadExit(c: Db, id: number, self = false) {
    const x = (await c.query(`SELECT x.*, e.code, e.full_name, e.gross_salary, e.joining_date, e.status AS employee_status, d.name AS department, du.login AS decided_by_login FROM employee_exits x JOIN employees e ON e.id=x.employee_id
      LEFT JOIN departments d ON d.id=e.department_id LEFT JOIN users du ON du.id=x.decided_by WHERE x.id=$1`, [id])).rows[0];
    if (!x) throw new NotFoundException('Exit not found');
    const clearance = (await c.query('SELECT cl.*, u.login AS by_login FROM exit_clearance cl LEFT JOIN users u ON u.id=cl.by_user WHERE exit_id=$1 ORDER BY cl.id', [id])).rows;
    const fnf = (await c.query('SELECT f.*, pu.login AS prepared_by_login, au.login AS approved_by_login FROM fnf_settlements f LEFT JOIN users pu ON pu.id=f.prepared_by LEFT JOIN users au ON au.id=f.approved_by WHERE exit_id=$1', [id])).rows[0] || null;
    const out = await this.outstanding(c, x.employee_id);
    return { ...x, gross_salary: self ? undefined : x.gross_salary, clearance, fnf: self && fnf && fnf.status === 'draft' ? null : fnf, outstanding: out };
  }
  /** Builds / refreshes the clearance checklist. Automatic items are cleared by the system when the underlying record is settled. */
  private async syncClearance(c: Db, exitId: number, eid: number) {
    const add = (key: string, label: string, owner: string, blocking = true) =>
      c.query('INSERT INTO exit_clearance (exit_id, item_key, label, owner_role, blocking) VALUES ($1,$2,$3,$4,$5) ON CONFLICT (exit_id, item_key) DO NOTHING', [exitId, key, label, owner, blocking]);
    const open = (await c.query(`SELECT aa.id, a.asset_code, a.name FROM asset_assignments aa JOIN assets a ON a.id=aa.asset_id WHERE aa.employee_id=$1 AND aa.returned_on IS NULL AND aa.closed_reason IS NULL`, [eid])).rows;
    for (const a of open) await add(`asset:${a.id}`, `Return ${a.asset_code} – ${a.name}`, 'assets');
    await add('claims', 'No expense claims waiting for review', 'accountant');
    await add('leave', 'No pending leave requests', 'hr_manager', false);
    await add('handover', 'Work & document handover to manager', 'manager');
    await add('access', 'System / site access removed, ID card collected', 'hr_manager');
    await add('accounts', 'Accounts clearance (advances, dues)', 'accountant');
    // auto-clear what is now settled
    const items = (await c.query(`SELECT * FROM exit_clearance WHERE exit_id=$1 AND status='pending'`, [exitId])).rows;
    for (const it of items) {
      let done = false;
      if (it.item_key.startsWith('asset:')) done = !(await c.query('SELECT 1 FROM asset_assignments WHERE id=$1 AND returned_on IS NULL AND closed_reason IS NULL', [it.item_key.slice(6)])).rows.length;
      if (it.item_key === 'claims') done = !(await c.query(`SELECT 1 FROM expense_claims WHERE employee_id=$1 AND status IN ('submitted','under_review','info_requested')`, [eid])).rows.length;
      if (it.item_key === 'leave') done = !(await c.query(`SELECT 1 FROM leave_requests WHERE employee_id=$1 AND status IN ('pending','in_review')`, [eid])).rows.length;
      if (done) await c.query(`UPDATE exit_clearance SET status='cleared', note='Cleared automatically – record settled', at=now() WHERE id=$1`, [it.id]);
    }
  }
  @Post('exits/:id/decide') @HttpCode(200) @Requires('exits.manage') async decideExit(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() d: ExitDecideDto) {
    return this.db.tx(async (c) => {
      const x = (await c.query('SELECT x.*, us.id AS emp_user FROM employee_exits x LEFT JOIN users us ON us.employee_id=x.employee_id AND us.is_active WHERE x.id=$1 FOR UPDATE OF x', [id])).rows[0];
      if (!x) throw new NotFoundException(); if (x.status !== 'submitted') throw new BadRequestException(`Exit is ${x.status}`);
      if (x.employee_id === u.employeeId) throw new ForbiddenException('You cannot decide your own exit');
      if (d.decision === 'reject') {
        if (!d.comment) throw new BadRequestException('Give a reason');
        await c.query(`UPDATE employee_exits SET status='rejected', decided_by=$1, decided_at=now(), decision_comment=$2 WHERE id=$3`, [u.id, d.comment, id]);
      } else {
        const last = d.approvedLastDay || x.requested_last_day;
        await c.query(`UPDATE employee_exits SET status='clearance', approved_last_day=$1, decided_by=$2, decided_at=now(), decision_comment=$3 WHERE id=$4`, [last, u.id, d.comment ?? null, id]);
        await c.query(`UPDATE employees SET status='Notice period', updated_at=now() WHERE id=$1 AND status <> 'Exited'`, [x.employee_id]);
        await this.syncClearance(c, Number(id), x.employee_id);
      }
      await this.notify.send(c, [x.emp_user], { title: d.decision === 'accept' ? 'Resignation accepted' : 'Resignation not accepted', body: d.decision === 'accept' ? `Last working day: ${d.approvedLastDay || x.requested_last_day}. Please return company assets and finish the handover.` : d.comment!, module: 'exits', refId: x.id });
      await this.audit.log(c, u, `exit_${d.decision}ed`, 'employee', x.employee_id, undefined, { exitId: Number(id), lastDay: d.approvedLastDay ?? x.requested_last_day, comment: d.comment ?? null });
      return this.loadExit(c, Number(id));
    });
  }
  @Post('exits/:id/withdraw') @HttpCode(200) async withdraw(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.db.tx(async (c) => {
      const x = (await c.query('SELECT * FROM employee_exits WHERE id=$1 FOR UPDATE', [id])).rows[0]; if (!x) throw new NotFoundException();
      const self = x.employee_id === u.employeeId;
      if (!self && !can(u.role, 'exits.manage')) throw new ForbiddenException('Not allowed');
      if (self && x.exit_type !== 'resignation') throw new ForbiddenException('Not allowed');
      if (!['submitted', 'clearance'].includes(x.status) || (await c.query('SELECT 1 FROM fnf_settlements WHERE exit_id=$1', [id])).rows.length) throw new BadRequestException('This exit can no longer be withdrawn');
      if (x.status === 'clearance' && !can(u.role, 'exits.manage')) throw new BadRequestException('Your resignation is accepted – ask HR to withdraw it');
      await c.query(`UPDATE employee_exits SET status='withdrawn' WHERE id=$1`, [id]);
      await c.query(`UPDATE employees SET status='Active', updated_at=now() WHERE id=$1 AND status='Notice period'`, [x.employee_id]);
      await this.audit.log(c, u, 'exit_withdrawn', 'employee', x.employee_id, undefined, { exitId: Number(id) }); return { ok: true };
    });
  }
  @Post('exits/:id/refresh') @HttpCode(200) @Requires('exits.clear') async refresh(@Param('id') id: string) {
    return this.db.tx(async (c) => {
      const x = (await c.query('SELECT * FROM employee_exits WHERE id=$1', [id])).rows[0]; if (!x) throw new NotFoundException();
      if (['clearance', 'settlement'].includes(x.status)) await this.syncClearance(c, Number(id), x.employee_id); return this.loadExit(c, Number(id));
    });
  }
  @Post('exits/:id/clearance/:itemId') @HttpCode(200) @Requires('exits.clear') async clear(@CurrentUser() u: AuthUser, @Param('id') id: string, @Param('itemId') itemId: string, @Body() d: ClearDto) {
    return this.db.tx(async (c) => {
      const it = (await c.query('SELECT cl.*, x.employee_id, x.status AS exit_status FROM exit_clearance cl JOIN employee_exits x ON x.id=cl.exit_id WHERE cl.id=$1 AND cl.exit_id=$2 FOR UPDATE OF cl', [itemId, id])).rows[0];
      if (!it) throw new NotFoundException(); if (!['clearance', 'settlement'].includes(it.exit_status)) throw new BadRequestException(`Exit is ${it.exit_status}`);
      if (it.employee_id === u.employeeId) throw new ForbiddenException('You cannot sign your own clearance');
      const admin = ['super_admin', 'hr_manager'].includes(u.role);
      const owner = it.owner_role === u.role || (it.owner_role === 'assets' && can(u.role, 'assets.write')) || (it.owner_role === 'manager' && ['site_manager', 'department_head'].includes(u.role));
      if (!admin && !owner) throw new ForbiddenException('This item is signed off by another department');
      if (it.item_key.startsWith('asset:') && d.status === 'cleared') throw new BadRequestException('Record the asset return in Assets – this item clears itself');
      if (it.item_key.startsWith('asset:') && d.status === 'waived' && u.role !== 'super_admin') throw new ForbiddenException('Only the Super Admin can waive an unreturned asset');
      if (d.status === 'waived' && !d.note) throw new BadRequestException('Give a reason for waiving');
      const r = (await c.query(`UPDATE exit_clearance SET status=$1, note=$2, by_user=$3, at=now() WHERE id=$4 RETURNING *`, [d.status, d.note ?? null, u.id, itemId])).rows[0];
      await this.audit.log(c, u, `clearance_${d.status}`, 'employee', it.employee_id, undefined, { exitId: Number(id), item: it.label, note: d.note ?? null }); return r;
    });
  }

  /** Prepare (or re-prepare) the settlement. Every line has a reason; manual adjustments need a reason too. */
  @Post('exits/:id/fnf/prepare') @HttpCode(200) @Requires('exits.manage') async prepare(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() d: FnfDto) {
    return this.db.tx(async (c) => {
      const x = (await c.query('SELECT x.*, e.gross_salary FROM employee_exits x JOIN employees e ON e.id=x.employee_id WHERE x.id=$1 FOR UPDATE OF x', [id])).rows[0];
      if (!x) throw new NotFoundException(); if (!['clearance', 'settlement'].includes(x.status)) throw new BadRequestException('Accept the exit first');
      if (x.employee_id === u.employeeId) throw new ForbiddenException('You cannot prepare your own settlement');
      const ex = (await c.query('SELECT status FROM fnf_settlements WHERE exit_id=$1', [id])).rows[0];
      if (ex && ex.status !== 'draft') throw new BadRequestException(`Settlement is ${ex.status} – it cannot be recalculated`);
      const last = x.approved_last_day; const period = last.slice(0, 7);
      const lines: any[] = [];
      const run = (await c.query('SELECT status FROM payroll_runs WHERE period=$1', [period])).rows[0];
      if (run?.status === 'locked' && (await c.query('SELECT 1 FROM payroll_lines l JOIN payroll_runs r ON r.id=l.run_id WHERE r.period=$1 AND l.employee_id=$2', [period, x.employee_id])).rows.length) {
        lines.push({ kind: 'info', code: 'salary', label: `Salary ${period}`, detail: 'Already paid in the locked payroll', amount: 0 });
      } else {
        const m = await this.month.build(x.employee_id, period, { today: addDays(last, 1) });
        if (!m.pay) throw new BadRequestException(m.warnings[0] || 'Salary cannot be calculated – check the rule assignment');
        const upTo = m.days.filter((dd) => dd.date <= last);
        const paidDays = round2(upTo.reduce((s, dd) => s + Math.max(0, Math.min(1, dd.pay)), 0));
        lines.push({ kind: 'earning', code: 'salary', label: `Salary ${period} (1st – ${last.slice(8)})`, detail: `${paidDays} payable day(s) × ₹${m.pay.perDay}/day (rule ${m.rule?.name})`, amount: round2(paidDays * m.pay.perDay) });
        const ot = m.pay.lines.filter((l) => l.kind === 'earning' && (!l.date || l.date <= last) && ['overtime', 'holiday_duty', 'allowance'].includes(l.code));
        for (const l of ot) lines.push({ kind: 'earning', code: l.code, label: l.label, detail: l.detail, amount: l.amount });
        const pen = m.pay.lines.filter((l) => l.kind === 'deduction' && !l.date && ['late_rule', 'early_rule', 'permission_rule', 'unpaid_hourly_leave'].includes(l.code));
        for (const l of pen) lines.push({ kind: 'deduction', code: l.code, label: l.label, detail: l.detail, amount: l.amount });
        if (m.warnings.length) lines.push({ kind: 'info', code: 'warnings', label: 'Attendance warnings', detail: m.warnings.slice(0, 3).join(' · '), amount: 0 });
        // leave encashment – only for leave types the company marked as encashable
        const enc = (await c.query(`SELECT t.id, t.name, t.annual_quota FROM leave_types t WHERE t.encashable_on_exit AND t.is_active`)).rows;
        for (const t of enc) {
          const bal = round2((await this.leave.balance(c, x.employee_id, t.id, Number(last.slice(0, 4)))).available);
          if (bal > 0) lines.push({ kind: 'earning', code: 'leave_encashment', label: `Leave encashment – ${t.name}`, detail: `${bal} day(s) × ₹${m.pay.perDay}`, amount: round2(bal * m.pay.perDay) });
        }
      }
      const out = await this.outstanding(c, x.employee_id);
      for (const cl of out.claimsPayable) lines.push({ kind: 'earning', code: 'reimbursement', label: `Reimbursement ${cl.claim_no}`, detail: 'Approved, not yet paid', amount: Number(cl.payable), refId: cl.id });
      for (const a of out.advances) if (Number(a.outstanding) > 0) lines.push({ kind: 'deduction', code: 'advance_recovery', label: `${a.kind === 'loan' ? 'Loan' : 'Advance'} #${a.id} outstanding`, detail: `of ₹${a.amount}`, amount: Number(a.outstanding), refId: a.id });
      for (const r of out.recoveries.filter((r: any) => r.recovery_status === 'approved')) lines.push({ kind: 'deduction', code: 'asset_recovery', label: `Asset recovery ${r.asset_code}`, detail: `${r.name} – approved by management`, amount: Number(r.recovery_amount), refId: r.id });
      if (out.recoveries.some((r: any) => r.recovery_status === 'proposed')) lines.push({ kind: 'info', code: 'recovery_pending', label: 'Asset recovery awaiting decision', detail: 'Not deducted until approved', amount: 0 });
      for (const a of d.adjustments || []) lines.push({ kind: a.kind, code: 'manual', label: a.label, detail: a.reason, amount: round2(a.amount), manual: true });
      const earnings = round2(lines.filter((l) => l.kind === 'earning').reduce((s, l) => s + l.amount, 0));
      const deductions = round2(lines.filter((l) => l.kind === 'deduction').reduce((s, l) => s + l.amount, 0));
      const net = round2(earnings - deductions);
      await c.query(`INSERT INTO fnf_settlements (exit_id, lines, earnings, deductions, net, prepared_by) VALUES ($1,$2,$3,$4,$5,$6)
        ON CONFLICT (exit_id) DO UPDATE SET lines=$2, earnings=$3, deductions=$4, net=$5, prepared_by=$6, prepared_at=now()`, [id, JSON.stringify(lines), earnings, deductions, net, u.id]);
      await c.query(`UPDATE employee_exits SET status='settlement' WHERE id=$1`, [id]);
      await this.audit.log(c, u, 'fnf_prepared', 'employee', x.employee_id, undefined, { exitId: Number(id), earnings, deductions, net, manual: d.adjustments?.length ?? 0 });
      return this.loadExit(c, Number(id));
    });
  }
  @Post('exits/:id/fnf/approve') @HttpCode(200) @Requires('fnf.approve') async approveFnf(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.db.tx(async (c) => {
      const f = (await c.query('SELECT f.*, x.employee_id FROM fnf_settlements f JOIN employee_exits x ON x.id=f.exit_id WHERE f.exit_id=$1 FOR UPDATE OF f', [id])).rows[0];
      if (!f) throw new NotFoundException('Prepare the settlement first'); if (f.status !== 'draft') throw new BadRequestException(`Settlement is ${f.status}`);
      if (f.prepared_by === u.id) throw new ForbiddenException('Maker-checker: the person who prepared the settlement cannot approve it');
      const pending = (await c.query(`SELECT label FROM exit_clearance WHERE exit_id=$1 AND blocking AND status='pending'`, [id])).rows;
      if (pending.length) throw new BadRequestException(`Clearance pending: ${pending.map((p: any) => p.label).join('; ')}`);
      if (f.net < 0) throw new BadRequestException(`Net is negative (₹${f.net}) – the employee owes the company. Record how it will be recovered as a manual adjustment before approving`);
      await c.query(`UPDATE fnf_settlements SET status='approved', approved_by=$1, approved_at=now() WHERE exit_id=$2`, [u.id, id]);
      await this.audit.log(c, u, 'fnf_approved', 'employee', f.employee_id, undefined, { exitId: Number(id), net: f.net }); return this.loadExit(c, Number(id));
    });
  }
  @Post('exits/:id/fnf/pay') @HttpCode(200) @Requires('fnf.pay') async payFnf(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() d: FnfPayDto) {
    if (d.method !== 'cash' && !d.reference) throw new BadRequestException('Enter the transaction / UTR / cheque number');
    return this.db.tx(async (c) => {
      const f = (await c.query('SELECT f.*, x.employee_id, x.approved_last_day FROM fnf_settlements f JOIN employee_exits x ON x.id=f.exit_id WHERE f.exit_id=$1 FOR UPDATE OF f', [id])).rows[0];
      if (!f) throw new NotFoundException(); if (f.status !== 'approved') throw new BadRequestException(f.status === 'paid' ? 'Already paid' : 'Settlement must be approved first');
      if (f.employee_id === u.employeeId) throw new ForbiddenException('You cannot pay your own settlement');
      if (d.paidOn < f.approved_last_day && f.net > 0) throw new BadRequestException('Settlement is paid on or after the last working day');
      for (const l of f.lines as any[]) {
        if (l.code === 'advance_recovery' && l.refId) {
          await c.query(`INSERT INTO advance_recoveries (advance_id, period, source, amount) VALUES ($1,$2,'fnf',$3)`, [l.refId, f.approved_last_day.slice(0, 7), l.amount]);
          await c.query(`UPDATE salary_advances SET status='closed' WHERE id=$1`, [l.refId]);
        }
        if (l.code === 'asset_recovery' && l.refId) await c.query(`UPDATE asset_assignments SET recovery_status='settled' WHERE id=$1 AND recovery_status='approved'`, [l.refId]);
        if (l.code === 'reimbursement' && l.refId) {
          const cl = (await c.query('SELECT * FROM expense_claims WHERE id=$1 FOR UPDATE', [l.refId])).rows[0];
          if (cl && ['approved', 'payment_processing'].includes(cl.status)) {
            await c.query(`INSERT INTO expense_payments (payment_no, claim_id, amount, paid_on, method, reference, paid_by, note) VALUES ('PAY-' || lpad(nextval('payment_no_seq')::text, 5, '0'), $1,$2,$3,$4,$5,$6,'Paid in Full & Final settlement')`,
              [cl.id, l.amount, d.paidOn, d.method, `FNF-${id}-${cl.claim_no}`, u.id]);
            await c.query(`UPDATE expense_claims SET paid_amount=paid_amount+$1, status='paid', pay_via='direct', updated_at=now() WHERE id=$2`, [l.amount, cl.id]);
            await c.query(`INSERT INTO expense_events (claim_id, action, from_status, to_status, comment, by_user) VALUES ($1,'paid',$2,'paid','Paid in Full & Final settlement',$3)`, [cl.id, cl.status, u.id]);
          }
        }
      }
      await c.query(`UPDATE fnf_settlements SET status='paid', paid_on=$1, payment_method=$2, payment_reference=$3, paid_by=$4 WHERE exit_id=$5`, [d.paidOn, d.method, d.reference ?? null, u.id, id]);
      await c.query(`UPDATE employee_exits SET status='closed' WHERE id=$1`, [id]);
      await c.query(`UPDATE employees SET status='Exited', updated_at=now() WHERE id=$1`, [f.employee_id]);
      await c.query(`UPDATE users SET is_active=false WHERE employee_id=$1`, [f.employee_id]);
      await this.audit.log(c, u, 'fnf_paid', 'employee', f.employee_id, undefined, { exitId: Number(id), net: f.net, method: d.method, reference: d.reference ?? null });
      return this.loadExit(c, Number(id));
    });
  }
}

@Module({ imports: [LeaveModule], controllers: [LifecycleController] })
export class LifecycleModule {}
