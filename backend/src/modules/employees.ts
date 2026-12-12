import { BadRequestException, Body, Controller, ForbiddenException, Get, NotFoundException, Param, Patch, Post, Query, Res, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import ExcelJS from 'exceljs';
import bcrypt from 'bcryptjs';
import { Db } from '../core/db';
import { Audit } from '../core/audit';
import { Notify } from '../core/notify';
import { Files } from '../core/files';
import { AuthUser, Perm, User, can, requireEmployee, scopeFilter } from '../core/auth';
import { decrypt, encrypt, mask } from '../core/crypto';
import { Schema, idParam, insertSql, pick, updateSql } from '../core/validate';
import { tempPassword } from './auth';
import { LeaveEngine } from './leave-engine';

const PROFILE: Schema = {
  staff_category: { type: 'string', enum: ['office_staff', 'site_engineer', 'site_supervisor', 'site_labour', 'senior_management'] }, leave_eligible: 'bool',
  first_name: { type: 'string', required: true }, last_name: 'string', email: 'email', phone: 'string', date_of_birth: 'date', gender: 'string', address: 'text',
  joining_date: { type: 'date', required: true }, exit_date: 'date',
  employment_type: { type: 'string', enum: ['full_time', 'part_time', 'contract', 'intern', 'consultant', 'daily_wage'] },
  status: { type: 'string', enum: ['onboarding', 'active', 'on_notice', 'exited', 'suspended'] },
  company_id: 'int', department_id: 'int', designation_id: 'int', project_id: 'int', site_id: 'int', shift_id: 'int', reporting_manager_id: 'int', senior_id: 'int',
  attendance_policy_key: 'string', daily_hours: { type: 'number', min: 0.5, max: 24 }, weekly_hours: { type: 'number', min: 1, max: 168 }, monthly_hours: { type: 'number', min: 1, max: 744 },
  attendance_exempt: 'bool', selfie_mode: { type: 'string', enum: ['required', 'optional', 'off'] },
  weekly_off_days: 'int[]', ifsc: 'string', bank_name: 'string', emergency_contact_name: 'string', emergency_contact_phone: 'string', photo_file_id: 'uuid', self_editable_fields: 'string[]', uan: { type: 'string', maxLen: 20 }, esic_ip: { type: 'string', maxLen: 20 },
};
const SALARY: Schema = { monthly_salary: { type: 'money', min: 0 }, salary_basis: { type: 'string', enum: ['monthly', 'daily', 'hourly'] }, daily_rate: { type: 'money', min: 0 }, hourly_rate: { type: 'money', min: 0 }, salary_policy_key: 'string' };
const SENSITIVE: Schema = { bank_account: 'string', pan: 'string', aadhaar: 'string' };
const SELF_ALLOWED = ['phone', 'email', 'address', 'emergency_contact_name', 'emergency_contact_phone', 'photo_file_id', 'bank_name', 'ifsc', 'bank_account', 'pan', 'aadhaar', 'date_of_birth'];
const SELF_SENSITIVE = ['bank_account', 'pan', 'aadhaar'];
const SELF_APPROVAL_FIELDS = ['bank_name', 'ifsc', 'bank_account', 'pan', 'aadhaar', 'date_of_birth', 'address'];

const LIST = `SELECT e.id, e.employee_code, e.first_name, e.last_name, e.first_name || ' ' || COALESCE(e.last_name,'') full_name, e.email, e.phone, e.status, e.employment_type, e.joining_date,
  e.department_id, d.name department, e.designation_id, g.name designation, e.project_id, p.name project, e.site_id, s.name site, e.shift_id, sh.name shift, e.reporting_manager_id,
  m.first_name || ' ' || COALESCE(m.last_name,'') manager_name, e.photo_file_id, e.attendance_exempt, e.selfie_mode, e.gps_consent_at, e.gps_consent_revoked_at,
  (SELECT r.key FROM users u JOIN roles r ON r.id=u.role_id WHERE u.employee_id=e.id) role
  FROM employees e LEFT JOIN departments d ON d.id=e.department_id LEFT JOIN designations g ON g.id=e.designation_id LEFT JOIN projects p ON p.id=e.project_id
  LEFT JOIN sites s ON s.id=e.site_id LEFT JOIN shifts sh ON sh.id=e.shift_id LEFT JOIN employees m ON m.id=e.reporting_manager_id`;

@Controller()
export class EmployeesController {
  constructor(private db: Db, private audit: Audit, private files: Files, private notify: Notify, private leave: LeaveEngine) {}

  @Perm('employees.read') @Get('employees') list(@Query() q: any, @User() u: AuthUser) {
    const p: any[] = []; const w = [scopeFilter(u, 'e', p)];
    if (q.search) { p.push(`%${q.search}%`); w.push(`(e.first_name || ' ' || COALESCE(e.last_name,'') ILIKE $${p.length} OR e.employee_code ILIKE $${p.length} OR e.phone ILIKE $${p.length} OR e.email ILIKE $${p.length})`); }
    for (const f of ['department_id', 'designation_id', 'project_id', 'site_id', 'status']) if (q[f]) { p.push(q[f]); w.push(`e.${f}::text=$${p.length}`); }
    return this.db.q(`${LIST} WHERE ${w.join(' AND ')} ORDER BY e.id LIMIT 2000`, p);
  }

  @Perm('employees.read') @Get('employees/:id') async get(@Param('id') id: string, @User() u: AuthUser) {
    const p: any[] = [idParam(id)]; const row = await this.db.one(`SELECT e.*, x.department, x.designation, x.project, x.site, x.shift, x.manager_name, x.role FROM employees e JOIN (${LIST}) x ON x.id=e.id WHERE e.id=$1 AND ${scopeFilter(u, 'e', p)}`, p);
    if (!row) throw new NotFoundException('Employee not found or outside your scope');
    return this.present(row, u);
  }
  private present(row: any, u: AuthUser) {
    const show = can(u, 'employees.sensitive'); const out = { ...row };
    for (const k of ['bank_account', 'pan', 'aadhaar']) { const v = decrypt(row[`${k}_enc`]); out[k] = show ? v : mask(v); delete out[`${k}_enc`]; }
    if (!can(u, 'salary.edit') && !can(u, 'payroll.run')) { delete out.monthly_salary; delete out.daily_rate; delete out.hourly_rate; }
    return out;
  }

  @Perm('employees.write') @Post('employees') async create(@Body() b: any, @User() u: AuthUser) {
    const data = pick(b, PROFILE);
    if (Object.keys(SALARY).some(k => b?.[k] != null)) { if (!can(u, 'salary.edit')) throw new ForbiddenException('Salary fields require salary.edit permission'); Object.assign(data, pick(b, SALARY, true)); }
    const sens = pick(b, SENSITIVE, true);
    for (const k of Object.keys(sens)) data[`${k}_enc`] = encrypt(sens[k]);
    const login = pick(b, { create_login: 'bool', role_key: 'string' }, true);
    return this.db.tx(async c => {
      data.employee_code = (await c.query(`SELECT 'SDI-' || lpad(nextval('employee_code_seq')::text,4,'0') code`)).rows[0].code;
      data.company_id ??= 1;
      const { sql, params } = insertSql('employees', data); const e = (await c.query(sql, params)).rows[0];
      let account: any = null;
      if (login.create_login) {
        if (!data.email) throw new BadRequestException('Email is required to create a login');
        const roleKey = login.role_key || 'employee';
        if (roleKey !== 'employee' && !can(u, 'roles.manage')) throw new ForbiddenException('Only role managers can grant admin roles');
        if (roleKey === 'super_admin' && u.role !== 'super_admin') throw new ForbiddenException('Only the Super Admin can make someone Super Admin');
        const pw = tempPassword();
        await c.query(`INSERT INTO users(email, password_hash, role_id, employee_id, must_change_password) VALUES ($1,$2,(SELECT id FROM roles WHERE key=$3),$4,true)`, [data.email, await bcrypt.hash(pw, 12), roleKey, e.id]);
        account = { login: data.email, employee_id_login: e.employee_code, temporary_password: pw };
      }
      // leave balances for current year from leave-type quotas
      // CL / SL for the joining year through the leave ledger (pro-rated per Leave policy settings)
      await this.leave.creditNewJoiner(c, e.id, u);
      await this.audit.log(u, 'create', 'employees', e.id, null, e, c);
      return { id: e.id, employee_code: e.employee_code, account };
    });
  }

  @Perm('employees.write') @Patch('employees/:id') async update(@Param('id') id: string, @Body() b: any, @User() u: AuthUser) {
    const eid = idParam(id); const before = await this.db.one('SELECT * FROM employees WHERE id=$1', [eid]); if (!before) throw new NotFoundException();
    const data = pick(b, PROFILE, true);
    const salaryChange = pick(b, SALARY, true);
    if (Object.keys(salaryChange).length) {
      if (!can(u, 'salary.edit')) throw new ForbiddenException('No authorization to change salary');
      if (!b.salary_change_reason) throw new BadRequestException('salary_change_reason is required for salary changes');
      Object.assign(data, salaryChange);
    }
    const sens = pick(b, SENSITIVE, true); for (const k of Object.keys(sens)) data[`${k}_enc`] = encrypt(sens[k]);
    if (data.reporting_manager_id === eid) throw new BadRequestException('Employee cannot report to themselves');
    const { sql, params } = updateSql('employees', eid, data, 'updated_at=now()'); const after = (await this.db.q(sql, params))[0];
    await this.audit.log(u, Object.keys(salaryChange).length ? 'update.salary' : 'update', 'employees', eid, before, { ...after, salary_change_reason: b.salary_change_reason });
    return this.present(after, u);
  }

  @Perm('employees.write') @Post('employees/:id/transfer') async transfer(@Param('id') id: string, @Body() b: any, @User() u: AuthUser) {
    const d = pick(b, { to_department_id: 'int', to_site_id: 'int', to_project_id: 'int', effective_date: { type: 'date', required: true }, reason: 'text' });
    const eid = idParam(id);
    return this.db.tx(async c => {
      const e = (await c.query('SELECT * FROM employees WHERE id=$1 FOR UPDATE', [eid])).rows[0]; if (!e) throw new NotFoundException();
      await c.query(`INSERT INTO employee_transfers(employee_id, from_department_id, to_department_id, from_site_id, to_site_id, from_project_id, to_project_id, effective_date, reason, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
        [eid, e.department_id, d.to_department_id ?? e.department_id, e.site_id, d.to_site_id ?? e.site_id, e.project_id, d.to_project_id ?? e.project_id, d.effective_date, d.reason ?? null, u.userId]);
      await c.query('UPDATE employees SET department_id=$1, site_id=$2, project_id=$3, updated_at=now() WHERE id=$4', [d.to_department_id ?? e.department_id, d.to_site_id ?? e.site_id, d.to_project_id ?? e.project_id, eid]);
      await this.audit.log(u, 'transfer', 'employees', eid, e, d, c); return { ok: true };
    });
  }
  @Perm('employees.read') @Get('employees/:id/transfers') transfers(@Param('id') id: string) { return this.db.q('SELECT * FROM employee_transfers WHERE employee_id=$1 ORDER BY effective_date DESC', [idParam(id)]); }

  // Bulk export / import (Module 1)
  @Perm('employees.read') @Get('employees-export.xlsx') async exportX(@Res() res: any, @User() u: AuthUser) {
    const p: any[] = []; const rows = await this.db.q(`${LIST} WHERE ${scopeFilter(u, 'e', p)} ORDER BY e.id`, p);
    const wb = new ExcelJS.Workbook(); const ws = wb.addWorksheet('Employees');
    ws.columns = ['employee_code', 'first_name', 'last_name', 'email', 'phone', 'department', 'designation', 'project', 'site', 'shift', 'status', 'employment_type', 'joining_date'].map(k => ({ header: k, key: k, width: 18 }));
    rows.forEach(r => ws.addRow(r)); ws.getRow(1).font = { bold: true };
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'); res.setHeader('Content-Disposition', 'attachment; filename="employees.xlsx"');
    await wb.xlsx.write(res); res.end();
  }
  @Perm('employees.write') @Post('employees-import') @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 5 << 20 } }))
  async importX(@UploadedFile() file: any, @User() u: AuthUser) {
    if (!file) throw new BadRequestException('Upload an .xlsx file');
    const wb = new ExcelJS.Workbook(); await wb.xlsx.load(file.buffer); const ws = wb.worksheets[0];
    const header = (ws.getRow(1).values as any[]).map(v => String(v ?? '').trim().toLowerCase());
    const lookup = async (t: string, name: any) => name ? (await this.db.one(`SELECT id FROM ${t} WHERE lower(name)=lower($1)`, [String(name)]))?.id ?? null : null;
    const results: any[] = [];
    for (let i = 2; i <= ws.rowCount; i++) {
      const vals = ws.getRow(i).values as any[]; if (!vals || vals.every(v => v == null)) continue;
      const rec: any = {}; header.forEach((h, idx) => { if (h) { let v = vals[idx]; if (v instanceof Date) v = v.toISOString().slice(0, 10); if (v && typeof v === 'object' && 'text' in v) v = v.text; rec[h] = v == null ? undefined : String(v); } });
      try {
        const data = pick({ ...rec, department_id: await lookup('departments', rec.department), designation_id: await lookup('designations', rec.designation), site_id: await lookup('sites', rec.site), project_id: await lookup('projects', rec.project), shift_id: await lookup('shifts', rec.shift) }, PROFILE);
        const r = await this.create({ ...data }, u); results.push({ row: i, ok: true, employee_code: r.employee_code });
      } catch (e: any) { results.push({ row: i, ok: false, error: e?.response?.errors?.join('; ') || e.message }); }
    }
    return { imported: results.filter(r => r.ok).length, failed: results.filter(r => !r.ok).length, results };
  }

  // Self-service (Module 1)
  @Get('me/profile') async myProfile(@User() u: AuthUser) {
    const eid = requireEmployee(u);
    const row = await this.db.one(`SELECT e.*, x.department, x.designation, x.project, x.site, x.shift, x.manager_name, sh.start_time shift_start, sh.end_time shift_end FROM employees e JOIN (${LIST}) x ON x.id=e.id LEFT JOIN shifts sh ON sh.id=e.shift_id WHERE e.id=$1`, [eid]);
    const out: any = { ...row }; for (const k of ['bank_account', 'pan', 'aadhaar']) { out[k] = mask(decrypt(row[`${k}_enc`])); delete out[`${k}_enc`]; }
    out.self_editable_fields = (row.self_editable_fields as string[]).filter(f => SELF_ALLOWED.includes(f));
    return out;
  }
  @Patch('me/profile') async updateMe(@Body() b: any, @User() u: AuthUser) {
    const eid = requireEmployee(u); const e = await this.db.one('SELECT * FROM employees WHERE id=$1', [eid]);
    const allowed = (e.self_editable_fields as string[]).filter(f => SELF_ALLOWED.includes(f));
    const schema: Schema = {}; for (const f of allowed) schema[f] = f === 'photo_file_id' ? 'uuid' : f === 'email' ? 'email' : f === 'date_of_birth' ? 'date' : 'string';
    // Bank / ID / DOB / address need HR approval. Forms often send every field back unchanged (masked IDs too): those are ignored, only real changes are refused.
    b = { ...(b ?? {}) }; const changedCtl: string[] = []; const hadCtl = SELF_APPROVAL_FIELDS.some(k => k in b);
    const ymdOf = (x: any) => x instanceof Date ? `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}` : String(x ?? '').slice(0, 10);
    for (const k of SELF_APPROVAL_FIELDS) {
      if (!(k in b)) continue;
      const v = String(b[k] ?? '').trim(); const sens = SELF_SENSITIVE.includes(k);
      const cur = sens ? (decrypt(e[`${k}_enc`]) ?? '') : k === 'date_of_birth' ? (e[k] ? ymdOf(e[k]) : '') : String(e[k] ?? '');
      const same = v === cur.trim() || (sens && cur && v === mask(cur)) || (k === 'date_of_birth' && v.slice(0, 10) === cur) || (sens && k !== 'bank_account' && v.replace(/\s/g, '').toUpperCase() === cur.replace(/\s/g, '').toUpperCase());
      if (!same) changedCtl.push(k); delete b[k];
    }
    if (changedCtl.length) throw new BadRequestException(`Bank, ID, date of birth and address changes need HR approval – send them with a reason as a profile change request (${changedCtl.join(', ')}).`);
    const data = pick(b, schema, true); if (!Object.keys(data).length) { if (hadCtl) return { ok: true, updated: [] }; throw new BadRequestException('No editable fields supplied'); }
    if (data.ifsc && !/^[A-Za-z]{4}0[A-Za-z0-9]{6}$/.test(data.ifsc)) throw new BadRequestException('IFSC looks wrong (example: SBIN0001234)');
    if (data.pan && !/^[A-Za-z]{5}\d{4}[A-Za-z]$/.test(data.pan)) throw new BadRequestException('PAN looks wrong (example: ABCDE1234F)');
    if (data.aadhaar && !/^\d{12}$/.test(String(data.aadhaar).replace(/\s/g, ''))) throw new BadRequestException('Aadhaar must be 12 digits');
    if (data.phone && String(data.phone).replace(/\D/g, '').length < 10) throw new BadRequestException('Mobile number must have 10 digits');
    if (data.ifsc) data.ifsc = String(data.ifsc).toUpperCase(); if (data.pan) data.pan = String(data.pan).toUpperCase(); if (data.aadhaar) data.aadhaar = String(data.aadhaar).replace(/\s/g, '');
    const changedSens = SELF_SENSITIVE.filter(k => k in data);
    for (const k of changedSens) { data[`${k}_enc`] = encrypt(data[k]); delete data[k]; }
    const { sql, params } = updateSql('employees', eid, data, 'updated_at=now()'); await this.db.q(sql, params);
    const logged: any = { ...data }; for (const k of changedSens) logged[`${k}_enc`] = '(changed)';
    await this.audit.log(u, 'self_update', 'employees', eid, null, logged);
    if (changedSens.length || 'bank_name' in data || 'ifsc' in data) {
      const to = (await this.db.q(`SELECT u.id FROM users u JOIN roles r ON r.id=u.role_id WHERE u.is_active AND r.key IN ('hr_manager','accountant','super_admin')`)).map((x: any) => x.id);
      const what = [...changedSens, ...(['bank_name', 'ifsc'].filter(k => k in data))].map(k => ({ bank_account: 'bank account', pan: 'PAN', aadhaar: 'Aadhaar', bank_name: 'bank name', ifsc: 'IFSC' } as any)[k]).join(', ');
      await this.notify.send(to, '🔐 Employee ने bank / ID details बदलीं', `${e.first_name} ${e.last_name ?? ''} (${e.employee_code}) ने ${what} बदला। कृपया check करें।`, 'profile_change', { type: 'employees', id: eid });
    }
    return { ok: true, updated: Object.keys(data).map(k => k.replace(/_enc$/, '')) };
  }
  @Post('me/photo') @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 3 << 20 } }))
  async photo(@UploadedFile() file: any, @User() u: AuthUser) {
    const eid = requireEmployee(u); const f = await this.files.save(file, 'photo', eid, u);
    await this.db.q('UPDATE employees SET photo_file_id=$1 WHERE id=$2', [f.id, eid]); return f;
  }
  /** GPS consent (Module 5) — required before any location is stored. */
  @Post('me/gps-consent') async consent(@Body() b: any, @User() u: AuthUser) {
    const eid = requireEmployee(u); const d = pick(b, { granted: { type: 'bool', required: true } });
    if (d.granted) await this.db.q('UPDATE employees SET gps_consent_at=now(), gps_consent_revoked_at=NULL WHERE id=$1', [eid]);
    else { await this.db.q('UPDATE employees SET gps_consent_revoked_at=now() WHERE id=$1', [eid]); await this.db.q(`UPDATE gps_sessions SET status='ended', ended_at=now() WHERE employee_id=$1 AND status='active'`, [eid]); }
    await this.audit.log(u, d.granted ? 'gps.consent_granted' : 'gps.consent_revoked', 'employees', eid); return { ok: true, granted: d.granted };
  }
}
