import { BadRequestException, Body, Controller, ForbiddenException, Get, Header, Module, NotFoundException, Param, Patch, Post, Query } from '@nestjs/common';
import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsDateString, IsEmail, IsIn, IsInt, IsNumber, IsOptional, IsString, Matches, MaxLength, Min, MinLength, ValidateNested } from 'class-validator';
import { GpsService } from '../gps/gps.module';
import { DbService, Db } from '../../common/db.service';
import { AuditService } from '../../common/audit.service';
import { AuthUser, CurrentUser, Requires, can } from '../../common/auth';
import { decrypt, encrypt, mask } from '../../common/crypto';
import { localDate } from '../../common/time';

const TYPES = ['Permanent', 'Contract', 'Part-time', 'Probation', 'Daily wage', 'Intern'];
const STATUSES = ['Active', 'Notice period', 'Inactive', 'Exited'];
export class EmployeeDto {
  @IsString() @MinLength(2) @MaxLength(120) fullName: string;
  @Matches(/^[0-9+\- ]{10,15}$/, { message: 'mobile must be 10–15 digits' }) mobile: string;
  @IsOptional() @IsEmail() email?: string;
  @IsDateString() joiningDate: string;
  @IsOptional() @IsIn(TYPES) employmentType?: string;
  @IsOptional() @IsIn(STATUSES) status?: string;
  @IsOptional() @IsInt() departmentId?: number | null;
  @IsOptional() @IsInt() designationId?: number | null;
  @IsOptional() @IsInt() reportingManagerId?: number | null;
  @IsOptional() @IsInt() projectId?: number | null;
  @IsOptional() @IsInt() siteId?: number | null;
  @IsOptional() @IsNumber() @Min(0) grossSalary?: number;
  @IsOptional() @IsString() @MaxLength(80) bankName?: string;
  @IsOptional() @Matches(/^\d{6,20}$/, { message: 'bank account must be 6–20 digits' }) bankAccount?: string;
  @IsOptional() @Matches(/^[A-Z]{4}0[A-Z0-9]{6}$/, { message: 'IFSC format invalid' }) ifsc?: string;
  @IsOptional() @Matches(/^[A-Z]{5}\d{4}[A-Z]$/, { message: 'PAN format invalid' }) pan?: string;
  @IsOptional() @IsString() @MaxLength(80) emergencyContact?: string;
  @IsOptional() @IsString() @MaxLength(300) address?: string;
  @IsOptional() @IsDateString() dateOfBirth?: string;
  @IsOptional() @IsString() transferReason?: string;
}
class ImportDto { @IsArray() @ArrayMaxSize(2000) @ValidateNested({ each: true }) @Type(() => EmployeeDto) rows: EmployeeDto[]; }
class SelfDto {
  @IsOptional() @Matches(/^[0-9+\- ]{10,15}$/) mobile?: string; @IsOptional() @IsEmail() email?: string;
  @IsOptional() @IsString() @MaxLength(300) address?: string; @IsOptional() @IsString() @MaxLength(80) emergencyContact?: string;
}
class ConsentDto { @IsBoolean() consent: boolean; }

const ORG_FIELDS: [keyof EmployeeDto, string][] = [['departmentId', 'department_id'], ['designationId', 'designation_id'], ['reportingManagerId', 'reporting_manager_id'], ['projectId', 'project_id'], ['siteId', 'site_id'], ['status', 'status']];

export function present(row: any, user: AuthUser) {
  const salary = can(user.role, 'employees.salary.read');
  const { bank_account_enc, pan_enc, ...rest } = row;
  return {
    ...rest,
    gross_salary: salary || row.id === user.employeeId ? row.gross_salary : undefined,
    bank_account: salary || row.id === user.employeeId ? mask(row.bank_account_last4 ? `XXXXXX${row.bank_account_last4}` : null) : undefined,
    pan: salary ? mask(decrypt(pan_enc), 4) : undefined,
  };
}

@Controller()
export class EmployeesController {
  constructor(private db: DbService, private audit: AuditService, private gps: GpsService) {}

  private async assertRefs(c: Db, d: EmployeeDto, selfId?: number) {
    if (selfId && d.reportingManagerId === selfId) throw new BadRequestException('An employee cannot report to themselves');
    if (selfId && d.reportingManagerId) {
      const loop = await c.query(`WITH RECURSIVE up AS (SELECT id, reporting_manager_id FROM employees WHERE id=$1
        UNION SELECT e.id, e.reporting_manager_id FROM employees e JOIN up ON e.id = up.reporting_manager_id) SELECT 1 FROM up WHERE id=$2`, [d.reportingManagerId, selfId]);
      if (loop.rows.length) throw new BadRequestException('This manager reports (directly or indirectly) to the employee – circular hierarchy');
    }
    if (d.siteId && d.projectId) {
      const s = await c.query('SELECT project_id FROM sites WHERE id=$1', [d.siteId]);
      if (s.rows[0] && s.rows[0].project_id && s.rows[0].project_id !== d.projectId) throw new BadRequestException('Site does not belong to the selected project');
    }
  }

  private async insert(c: Db, u: AuthUser, d: EmployeeDto) {
    await this.assertRefs(c, d);
    const acct = d.bankAccount || null;
    const r = await c.query(`INSERT INTO employees (code, full_name, mobile, email, joining_date, employment_type, status, department_id, designation_id, reporting_manager_id,
        project_id, site_id, gross_salary, bank_name, bank_account_enc, bank_account_last4, ifsc, pan_enc, emergency_contact, address, date_of_birth)
      VALUES ('SDI-' || lpad(nextval('employee_code_seq')::text, 4, '0'), $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20) RETURNING *`,
    [d.fullName.trim(), d.mobile, d.email ?? null, d.joiningDate, d.employmentType ?? 'Permanent', d.status ?? 'Active', d.departmentId ?? null, d.designationId ?? null,
      d.reportingManagerId ?? null, d.projectId ?? null, d.siteId ?? null, d.grossSalary ?? 0, d.bankName ?? null, encrypt(acct), acct ? acct.slice(-4) : null,
      d.ifsc ?? null, encrypt(d.pan), d.emergencyContact ?? null, d.address ?? null, d.dateOfBirth ?? null]);
    await this.audit.log(c, u, 'employee_created', 'employee', r.rows[0].id, undefined, { code: r.rows[0].code, name: d.fullName, salary: d.grossSalary ?? 0 });
    return r.rows[0];
  }

  @Get('employees') @Requires('employees.read')
  async list(@CurrentUser() u: AuthUser, @Query('q') q?: string, @Query('departmentId') dept?: string, @Query('status') status?: string, @Query('projectId') project?: string,
    @Query('page') page = '1', @Query('pageSize') size = '50') {
    const p: unknown[] = []; const w: string[] = [];
    const add = (sql: string, v: unknown) => { p.push(v); w.push(sql.replace('?', `$${p.length}`)); };
    if (q) add(`(e.full_name ILIKE '%' || ? || '%' OR e.code ILIKE '%' || $${p.length + 1} || '%' OR e.mobile LIKE '%' || $${p.length + 1} || '%')`, q);
    if (dept) add('e.department_id = ?', Number(dept));
    if (status) add('e.status = ?', status);
    if (project) add('e.project_id = ?', Number(project));
    const lim = Math.min(200, Math.max(1, Number(size) || 50)); const off = (Math.max(1, Number(page) || 1) - 1) * lim;
    const where = w.length ? `WHERE ${w.join(' AND ')}` : '';
    const rows = await this.db.query(`SELECT e.*, d.name AS department, g.name AS designation, m.full_name AS manager_name, pr.name AS project_name, s.name AS site_name
      FROM employees e LEFT JOIN departments d ON d.id=e.department_id LEFT JOIN designations g ON g.id=e.designation_id LEFT JOIN employees m ON m.id=e.reporting_manager_id
      LEFT JOIN projects pr ON pr.id=e.project_id LEFT JOIN sites s ON s.id=e.site_id ${where} ORDER BY e.code LIMIT ${lim} OFFSET ${off}`, p);
    const total = await this.db.one(`SELECT count(*)::int AS n FROM employees e ${where}`, p);
    return { total: total!.n, page: Number(page) || 1, pageSize: lim, rows: rows.map((r) => present(r, u)) };
  }

  @Get('employees/export.csv') @Requires('employees.read') @Header('Content-Type', 'text/csv; charset=utf-8')
  async exportCsv(@CurrentUser() u: AuthUser) {
    const rows = await this.db.query(`SELECT e.code, e.full_name, e.mobile, e.email, d.name AS department, g.name AS designation, e.employment_type, e.status, e.joining_date, e.gross_salary
      FROM employees e LEFT JOIN departments d ON d.id=e.department_id LEFT JOIN designations g ON g.id=e.designation_id ORDER BY e.code`);
    const cols = ['code', 'full_name', 'mobile', 'email', 'department', 'designation', 'employment_type', 'status', 'joining_date', ...(can(u.role, 'employees.salary.read') ? ['gross_salary'] : [])];
    const esc = (v: unknown) => { let s = v == null ? '' : String(v); if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`; return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
    await this.audit.log(null, u, 'employees_exported', 'employee', null);
    return [cols.join(','), ...rows.map((r) => cols.map((c) => esc((r as any)[c])).join(','))].join('\n');
  }

  @Get('employees/:id') @Requires('employees.read') async get(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    const r = await this.db.one('SELECT * FROM employees WHERE id=$1', [id]); if (!r) throw new NotFoundException('Employee not found');
    const transfers = await this.db.query('SELECT * FROM employee_transfers WHERE employee_id=$1 ORDER BY id DESC', [id]);
    return { ...present(r, u), transfers };
  }

  @Post('employees') @Requires('employees.write') async create(@CurrentUser() u: AuthUser, @Body() d: EmployeeDto) {
    return present(await this.db.tx((c) => this.insert(c, u, d)), u);
  }

  /** Bulk import: all rows validated, saved in one transaction (all or nothing). */
  @Post('employees/import') @Requires('employees.write') async import(@CurrentUser() u: AuthUser, @Body() d: ImportDto) {
    const seen = new Set<string>();
    d.rows.forEach((r, i) => { if (seen.has(r.mobile)) throw new BadRequestException(`Row ${i + 1}: duplicate mobile ${r.mobile} in file`); seen.add(r.mobile); });
    const created = await this.db.tx(async (c) => {
      const out = [];
      for (const [i, r] of d.rows.entries()) {
        try { out.push(await this.insert(c, u, r)); } catch (e: any) { throw new BadRequestException(`Row ${i + 1}: ${e.message}`); }
      }
      return out;
    });
    return { imported: created.length, codes: created.map((r) => r.code) };
  }

  @Patch('employees/:id') @Requires('employees.write') async update(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() d: EmployeeDto) {
    return this.db.tx(async (c) => {
      const before = (await c.query('SELECT * FROM employees WHERE id=$1 FOR UPDATE', [id])).rows[0];
      if (!before) throw new NotFoundException('Employee not found');
      if (d.grossSalary !== undefined && Number(d.grossSalary) !== Number(before.gross_salary) && !can(u.role, 'employees.salary.write')) throw new ForbiddenException('Not allowed to change salary');
      await this.assertRefs(c, d, before.id);
      const acct = d.bankAccount;
      const r = (await c.query(`UPDATE employees SET full_name=$1, mobile=$2, email=$3, joining_date=$4, employment_type=$5, status=$6, department_id=$7, designation_id=$8,
          reporting_manager_id=$9, project_id=$10, site_id=$11, gross_salary=$12, bank_name=$13, bank_account_enc=COALESCE($14, bank_account_enc),
          bank_account_last4=COALESCE($15, bank_account_last4), ifsc=$16, pan_enc=COALESCE($17, pan_enc), emergency_contact=$18, address=$19, date_of_birth=$20, updated_at=now()
        WHERE id=$21 RETURNING *`,
      [d.fullName.trim(), d.mobile, d.email ?? null, d.joiningDate, d.employmentType ?? before.employment_type, d.status ?? before.status, d.departmentId ?? null,
        d.designationId ?? null, d.reportingManagerId ?? null, d.projectId ?? null, d.siteId ?? null, d.grossSalary ?? before.gross_salary, d.bankName ?? null,
        acct ? encrypt(acct) : null, acct ? acct.slice(-4) : null, d.ifsc ?? null, d.pan ? encrypt(d.pan) : null, d.emergencyContact ?? null, d.address ?? null, d.dateOfBirth ?? null, id])).rows[0];
      const changes: Record<string, unknown[]> = {};
      for (const [k, col] of ORG_FIELDS) if (String(before[col] ?? '') !== String(r[col] ?? '')) changes[k] = [before[col], r[col]];
      if (Object.keys(changes).length) {
        await c.query('INSERT INTO employee_transfers (employee_id, effective_date, changes, reason, created_by) VALUES ($1,$2,$3,$4,$5)', [id, localDate(), JSON.stringify(changes), d.transferReason ?? null, u.id]);
      }
      const strip = (x: any) => { const { bank_account_enc, pan_enc, ...y } = x; return y; };
      await this.audit.log(c, u, 'employee_updated', 'employee', id, strip(before), strip(r));
      return present(r, u);
    });
  }

  // ---- employee self-service ----
  @Get('me/profile') async me(@CurrentUser() u: AuthUser) {
    if (!u.employeeId) throw new NotFoundException('No employee profile linked');
    const r = await this.db.one(`SELECT e.*, d.name AS department, g.name AS designation, m.full_name AS manager_name, pr.name AS project_name, s.name AS site_name
      FROM employees e LEFT JOIN departments d ON d.id=e.department_id LEFT JOIN designations g ON g.id=e.designation_id LEFT JOIN employees m ON m.id=e.reporting_manager_id
      LEFT JOIN projects pr ON pr.id=e.project_id LEFT JOIN sites s ON s.id=e.site_id WHERE e.id=$1`, [u.employeeId]);
    return present(r, u);
  }
  @Patch('me/profile') async updateMe(@CurrentUser() u: AuthUser, @Body() d: SelfDto) {
    if (!u.employeeId) throw new NotFoundException('No employee profile linked');
    const before = await this.db.one('SELECT mobile, email, address, emergency_contact FROM employees WHERE id=$1', [u.employeeId]);
    const r = await this.db.one(`UPDATE employees SET mobile=COALESCE($1,mobile), email=COALESCE($2,email), address=COALESCE($3,address), emergency_contact=COALESCE($4,emergency_contact), updated_at=now()
      WHERE id=$5 RETURNING mobile, email, address, emergency_contact`, [d.mobile ?? null, d.email ?? null, d.address ?? null, d.emergencyContact ?? null, u.employeeId]);
    await this.audit.log(null, u, 'profile_self_updated', 'employee', u.employeeId, before, r);
    return r;
  }
  @Post('me/gps-consent') async consent(@CurrentUser() u: AuthUser, @Body() d: ConsentDto) {
    if (!u.employeeId) throw new NotFoundException('No employee profile linked');
    return this.db.tx(async (c) => {
      const r = (await c.query(`UPDATE employees SET gps_consent=$1, gps_consent_at=now() WHERE id=$2 RETURNING gps_consent, gps_consent_at`, [d.consent, u.employeeId])).rows[0];
      const stopped = d.consent ? 0 : await this.gps.endSession(c, u.employeeId!, 'consent_withdrawn'); // tracking stops immediately
      await this.audit.log(c, u, d.consent ? 'gps_consent_given' : 'gps_consent_withdrawn', 'employee', u.employeeId, undefined, { trackingStopped: !!stopped });
      return { ...r, trackingActive: false };
    });
  }
}

@Module({ controllers: [EmployeesController] })
export class EmployeesModule {}
