import { Body, Controller, Delete, Get, NotFoundException, Param, Patch, Post, Query, ForbiddenException, Req } from '@nestjs/common';
import { Db } from '../core/db';
import { Audit } from '../core/audit';
import { AuthUser, User, can } from '../core/auth';
import { Schema, idParam, insertSql, pick, updateSql } from '../core/validate';

interface Resource { table: string; schema: Schema; read: string[]; write: string[]; readonly?: boolean; list?: string; search?: string[]; order?: string; deletable?: boolean; filters?: string[] }
const money = { type: 'money', min: 0 } as const;
/** Configuration-driven master data (Modules 2, 3, 6, 10, 13, 15, 19, 20, 22, 23, 24). Every write is validated and audited. */
export const RESOURCES: Record<string, Resource> = {
  companies: { table: 'companies', read: ['org.manage', 'employees.read'], write: ['org.manage'], schema: { name: { type: 'string', required: true }, legal_name: 'string', gstin: 'string', address: 'text' } },
  departments: { table: 'departments', read: ['employees.read', 'org.manage'], write: ['org.manage'], search: ['name'],
    list: `SELECT d.*, p.name parent_name, e.first_name || ' ' || COALESCE(e.last_name,'') head_name, (SELECT count(*) FROM employees x WHERE x.department_id=d.id AND x.status<>'exited') employee_count FROM departments d LEFT JOIN departments p ON p.id=d.parent_id LEFT JOIN employees e ON e.id=d.head_employee_id`,
    schema: { company_id: 'int', name: { type: 'string', required: true }, parent_id: 'int', head_employee_id: 'int', is_active: 'bool' } },
  selfie_rules: { table: 'selfie_rules', read: ['attendance.manage', 'settings.manage'], write: ['attendance.manage', 'settings.manage'], search: [], deletable: true,
    list: `SELECT r.*, g.name designation_name, d.name department_name, s.name site_name FROM selfie_rules r LEFT JOIN designations g ON g.id=r.designation_id LEFT JOIN departments d ON d.id=r.department_id LEFT JOIN sites s ON s.id=r.site_id`,
    schema: { scope: { type: 'string', required: true, enum: ['designation', 'department', 'site'] }, designation_id: 'int', department_id: 'int', site_id: 'int', mode: { type: 'string', required: true, enum: ['required', 'optional', 'off'] } } },
  materials: { table: 'materials', read: ['materials.read'], write: ['materials.manage'], search: ['name', 'category'], order: 'category, name',
    schema: { name: { type: 'string', required: true }, unit: { type: 'string', required: true }, category: 'string', min_stock: { type: 'number', min: 0 }, is_active: 'bool' } },
  designations: { table: 'designations', read: ['employees.read', 'org.manage'], write: ['org.manage'], search: ['name'], order: 'level, name', schema: { name: { type: 'string', required: true }, level: { type: 'int', min: 1 }, is_active: 'bool' } },
  projects: { table: 'projects', read: ['employees.read', 'org.manage', 'expenses.read_all'], write: ['org.manage'], search: ['name', 'code', 'client_name'],
    list: `SELECT p.*, (SELECT count(*) FROM sites s WHERE s.project_id=p.id) site_count, (SELECT count(*) FROM employees e WHERE e.project_id=p.id AND e.status='active') manpower FROM projects p`,
    schema: { company_id: 'int', code: 'string', name: { type: 'string', required: true }, client_name: 'string', start_date: 'date', end_date: 'date', status: { type: 'string', enum: ['planned', 'active', 'on_hold', 'completed'] }, budget: money, manager_employee_id: 'int', location: 'string', rera_no: 'string', land_details: 'text', total_units_planned: { type: 'int', min: 0, max: 100000 } } },
  sites: { table: 'sites', read: ['employees.read', 'org.manage', 'gps.view'], write: ['org.manage'], search: ['name', 'address'], filters: ['project_id'],
    list: `SELECT s.*, p.name project_name, (SELECT count(*) FROM employees e WHERE e.site_id=s.id AND e.status='active') manpower FROM sites s LEFT JOIN projects p ON p.id=s.project_id`,
    schema: { project_id: 'int', name: { type: 'string', required: true }, address: 'text', latitude: { type: 'number', min: -90, max: 90 }, longitude: { type: 'number', min: -180, max: 180 }, geofence_radius_m: { type: 'int', min: 10, max: 50000 }, is_active: 'bool', supervisor_employee_id: 'int' } },
  shifts: { table: 'shifts', read: ['employees.read', 'shifts.manage'], write: ['shifts.manage'], search: ['name'],
    schema: { name: { type: 'string', required: true }, shift_type: { type: 'string', enum: ['general', 'morning', 'evening', 'night', 'field', 'site', 'custom'] }, start_time: { type: 'time', required: true }, end_time: { type: 'time', required: true }, break_minutes: { type: 'int', min: 0 }, grace_minutes: { type: 'int', min: 0 }, is_active: 'bool' } },
  holidays: { table: 'holidays', read: [], write: ['leave.manage'], order: 'holiday_date', search: ['name'],
    schema: { holiday_date: { type: 'date', required: true }, name: { type: 'string', required: true }, scope: { type: 'string', enum: ['company', 'department', 'site', 'employee'] }, department_id: 'int', site_id: 'int', employee_id: 'int', is_paid: 'bool', holiday_type: { type: 'string', enum: ['national', 'festival', 'optional', 'site', 'other'] }, is_compulsory: 'bool' } },
  leave_types: { table: 'leave_types', read: [], write: ['leave.manage'], order: 'sort_order, id', schema: { code: { type: 'string', required: true, maxLen: 10 }, name: { type: 'string', required: true }, is_paid: 'bool', deducts_balance: 'bool', annual_quota: { type: 'number', min: 0, max: 366 }, allow_half_day: 'bool', allow_hourly: 'bool', requires_attachment: 'bool', is_active: 'bool',
    credit_mode: { type: 'string', enum: ['annual_fixed', 'el_accrual', 'comp_off', 'manual', 'none'] }, carry_forward: 'bool', max_accumulation: { type: 'number', min: 0, max: 400 }, min_notice_days: { type: 'int', min: 0, max: 90 }, allow_emergency: 'bool',
    max_backdated_days: { type: 'int', min: 0, max: 365 }, attachment_after_days: { type: 'number', min: 0, max: 365 }, encashable_on_exit: 'bool', counts_as_worked: 'bool', applicable_categories: 'string[]', applicable_gender: { type: 'string', enum: ['male', 'female'] },
    prorate_new_joiner: 'bool', sort_order: 'int', color: 'string', description: 'text' } },
  leave_balances: { table: 'leave_balances', read: ['leave.manage'], write: [], readonly: true, filters: ['employee_id', 'year'],
    list: `SELECT b.*, e.employee_code, e.first_name || ' ' || COALESCE(e.last_name,'') employee_name, t.name leave_type FROM leave_balances b JOIN employees e ON e.id=b.employee_id JOIN leave_types t ON t.id=b.leave_type_id`,
    schema: { employee_id: { type: 'int', required: true }, leave_type_id: { type: 'int', required: true }, year: { type: 'int', required: true }, allocated: { type: 'number', min: 0 }, used: { type: 'number', min: 0 } } },
  expense_categories: { table: 'expense_categories', read: [], write: ['expenses.review'], schema: { code: { type: 'string', required: true }, name: { type: 'string', required: true }, max_amount: money, requires_receipt: 'bool', is_active: 'bool' } },
  asset_categories: { table: 'asset_categories', read: ['assets.manage'], write: ['assets.manage'], schema: { code: { type: 'string', required: true }, name: { type: 'string', required: true }, is_active: 'bool' } },
  assets: { table: 'assets', read: ['assets.manage'], write: ['assets.manage'], search: ['asset_code', 'name', 'serial_no', 'imei', 'brand', 'model'], filters: ['category_id', 'status', 'current_employee_id'],
    list: `SELECT a.*, c.name category_name, e.employee_code, e.first_name || ' ' || COALESCE(e.last_name,'') custodian FROM assets a JOIN asset_categories c ON c.id=a.category_id LEFT JOIN employees e ON e.id=a.current_employee_id`,
    schema: { asset_code: { type: 'string', required: true }, category_id: { type: 'int', required: true }, name: { type: 'string', required: true }, brand: 'string', model: 'string', serial_no: 'string', imei: 'string', phone_number: 'string', registration_no: 'string', purchase_date: 'date', purchase_cost: money, warranty_until: 'date', invoice_file_id: 'uuid', condition: { type: 'string', enum: ['new', 'good', 'fair', 'damaged', 'lost', 'scrapped'] }, project_id: 'int', site_id: 'int', notes: 'text' } },
  allowance_types: { table: 'allowance_types', read: ['allowances.manage'], write: ['allowances.manage'], schema: { code: { type: 'string', required: true }, name: { type: 'string', required: true }, calc_method: { type: 'string', required: true, enum: ['fixed_monthly', 'per_day', 'per_km', 'per_trip', 'actual_claim', 'custom'] }, default_amount: money, is_taxable: 'bool', is_active: 'bool' } },
  employee_allowances: { table: 'employee_allowances', read: ['allowances.manage'], write: ['allowances.manage'], filters: ['employee_id', 'status'],
    list: `SELECT ea.*, t.name allowance_name, t.calc_method, e.employee_code, e.first_name || ' ' || COALESCE(e.last_name,'') employee_name, d.name department_name, g.name designation_name, p.name project_name FROM employee_allowances ea JOIN allowance_types t ON t.id=ea.allowance_type_id LEFT JOIN employees e ON e.id=ea.employee_id LEFT JOIN departments d ON d.id=ea.department_id LEFT JOIN designations g ON g.id=ea.designation_id LEFT JOIN projects p ON p.id=ea.project_id`,
    schema: { allowance_type_id: { type: 'int', required: true }, scope: { type: 'string', enum: ['employee', 'department', 'designation', 'project'] }, employee_id: 'int', department_id: 'int', designation_id: 'int', project_id: 'int', amount: { ...money, required: true }, monthly_limit: money, effective_from: { type: 'date', required: true }, effective_to: 'date', status: { type: 'string', enum: ['active', 'paused', 'discontinued'] }, notes: 'text' } },
  announcements: { table: 'announcements', read: [], write: ['hr.lifecycle'], order: 'publish_at DESC', schema: { title: { type: 'string', required: true }, body: { type: 'text', required: true }, audience: { type: 'string', enum: ['all', 'department', 'site'] }, department_id: 'int', site_id: 'int', publish_at: 'string', expires_at: 'string' } },
  job_openings: { table: 'job_openings', read: ['hr.lifecycle'], write: ['hr.lifecycle'], schema: { title: { type: 'string', required: true }, department_id: 'int', designation_id: 'int', site_id: 'int', positions: { type: 'int', min: 1 }, status: { type: 'string', enum: ['open', 'on_hold', 'closed'] }, description: 'text' } },
  candidates: { table: 'candidates', read: ['hr.lifecycle'], write: ['hr.lifecycle'], search: ['full_name', 'phone', 'email'], filters: ['opening_id', 'stage'],
    list: `SELECT c.*, j.title opening_title FROM candidates c LEFT JOIN job_openings j ON j.id=c.opening_id`,
    schema: { opening_id: 'int', full_name: { type: 'string', required: true }, phone: 'string', email: 'email', resume_file_id: 'uuid', stage: { type: 'string', enum: ['applied', 'screening', 'interview', 'offered', 'joined', 'rejected'] }, notes: 'text' } },
  trainings: { table: 'trainings', read: ['hr.lifecycle'], write: ['hr.lifecycle'], schema: { title: { type: 'string', required: true }, trainer: 'string', training_date: 'date', description: 'text' } },
  warnings: { table: 'warnings', read: ['hr.lifecycle'], write: ['hr.lifecycle'], filters: ['employee_id'], schema: { employee_id: { type: 'int', required: true }, issued_on: { type: 'date', required: true }, subject: { type: 'string', required: true }, details: 'text' } },
  appraisals: { table: 'appraisals', read: ['hr.lifecycle', 'tasks.manage'], write: ['hr.lifecycle', 'tasks.manage'], filters: ['employee_id'],
    list: `SELECT a.*, e.employee_code, e.first_name || ' ' || COALESCE(e.last_name,'') employee_name FROM appraisals a JOIN employees e ON e.id=a.employee_id`,
    schema: { employee_id: { type: 'int', required: true }, period: { type: 'string', required: true }, rating: { type: 'number', min: 0, max: 5 }, strengths: 'text', improvements: 'text', status: { type: 'string', enum: ['draft', 'shared', 'acknowledged'] } } },
  reminder_rules: { table: 'reminder_rules', read: ['audio.manage'], write: ['audio.manage'], schema: { event_key: { type: 'string', required: true }, name: { type: 'string', required: true }, anchor: { type: 'string', required: true, enum: ['shift_start', 'shift_end', 'fixed_time'] }, offset_minutes: 'int', fixed_time: 'time', repeat_count: { type: 'int', min: 0, max: 10 }, repeat_every_minutes: { type: 'int', min: 1 }, skip_if_punched: 'bool', skip_on_leave: 'bool', escalate_to_manager: 'bool', is_active: 'bool' } },
  approval_workflows: { table: 'approval_workflows', read: ['workflows.manage'], write: ['workflows.manage'], schema: { request_type: { type: 'string', required: true, enum: ['leave', 'comp_off', 'expense', 'attendance_correction', 'policy_change'] }, name: { type: 'string', required: true }, scope_department_id: 'int', scope_staff_category: { type: 'string', enum: ['office_staff', 'site_engineer', 'site_supervisor', 'site_labour', 'senior_management'] }, mode: { type: 'string', enum: ['single', 'sequential', 'parallel'] }, steps: { type: 'json', required: true }, notify: 'json', is_active: 'bool' } },
  org_approvers: { table: 'org_approvers', read: ['workflows.manage'], write: ['workflows.manage'], deletable: true,
    list: `SELECT oa.*, u.email FROM org_approvers oa JOIN users u ON u.id=oa.user_id`, schema: { approver_type: { type: 'string', required: true, enum: ['hr', 'company_head', 'super_admin', 'accountant', 'management', 'director', 'real_estate_manager'] }, user_id: { type: 'int', required: true } } },
  salary_advances: { table: 'salary_advances', read: ['payroll.run'], write: ['payroll.run'], filters: ['employee_id', 'status'],
    list: `SELECT s.*, e.employee_code, e.first_name || ' ' || COALESCE(e.last_name,'') employee_name FROM salary_advances s JOIN employees e ON e.id=s.employee_id`,
    schema: { employee_id: { type: 'int', required: true }, kind: { type: 'string', enum: ['advance', 'loan'] }, principal: { ...money, required: true }, monthly_installment: { ...money, required: true }, issued_on: { type: 'date', required: true }, status: { type: 'string', enum: ['active', 'closed'] } } },
  payroll_adjustments: { table: 'payroll_adjustments', read: ['payroll.run'], write: ['payroll.run'], filters: ['employee_id', 'period'], deletable: true,
    list: `SELECT a.*, e.employee_code, e.first_name || ' ' || COALESCE(e.last_name,'') employee_name FROM payroll_adjustments a JOIN employees e ON e.id=a.employee_id`,
    schema: { employee_id: { type: 'int', required: true }, period: { type: 'string', required: true }, kind: { type: 'string', required: true, enum: ['earning', 'deduction'] }, label: { type: 'string', required: true }, amount: { ...money, required: true }, reason: { type: 'text', required: true } } },
  allowance_usage: { table: 'allowance_usage', read: ['allowances.manage'], write: ['allowances.manage'], filters: ['employee_id'], schema: { employee_allowance_id: { type: 'int', required: true }, employee_id: { type: 'int', required: true }, usage_date: { type: 'date', required: true }, quantity: { type: 'number', required: true, min: 0 }, note: 'text', status: { type: 'string', enum: ['pending', 'approved', 'rejected'] } } },
};

@Controller('m')
export class MastersController {
  constructor(private db: Db, private audit: Audit) {}
  private res(name: string, u: AuthUser, mode: 'read' | 'write') {
    const r = RESOURCES[name]; if (!r) throw new NotFoundException('Unknown resource');
    if (mode === 'write' && r.readonly) throw new ForbiddenException(name === 'leave_balances' ? 'Leave balances change only through Leave → Adjust balance (recorded in the leave ledger with a reason)' : 'This list is read-only');
    const need = mode === 'read' ? [...r.read, ...r.write] : r.write;
    if (mode === 'read' && r.read.length === 0) return r; // readable by all logged-in users (e.g. holidays, leave types)
    if (!need.some(p => can(u, p))) throw new ForbiddenException('You do not have permission for this action');
    return r;
  }
  @Get(':res') async list(@Param('res') name: string, @Query() q: any, @User() u: AuthUser) {
    const r = this.res(name, u, 'read'); const params: any[] = []; const where: string[] = [];
    if (q.search && r.search) { params.push(`%${String(q.search).slice(0, 100)}%`); where.push('(' + r.search.map(c => `x.${c}::text ILIKE $${params.length}`).join(' OR ') + ')'); }
    for (const f of r.filters ?? []) if (q[f] != null && q[f] !== '') { params.push(q[f]); where.push(`x.${f}::text = $${params.length}`); }
    const base = r.list ?? `SELECT * FROM ${r.table}`;
    const limit = Math.min(Number(q.limit) || 500, 2000);
    return this.db.q(`SELECT * FROM (${base}) x ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY ${r.order ? r.order.split(',').map(s => 'x.' + s.trim()).join(',') : 'x.id DESC'} LIMIT ${limit}`, params);
  }
  @Get(':res/:id') async get(@Param('res') name: string, @Param('id') id: string, @User() u: AuthUser) {
    const r = this.res(name, u, 'read'); const row = await this.db.one(`SELECT * FROM (${r.list ?? `SELECT * FROM ${r.table}`}) x WHERE x.id=$1`, [idParam(id)]);
    if (!row) throw new NotFoundException(); return row;
  }
  @Post(':res') async create(@Param('res') name: string, @Body() b: any, @User() u: AuthUser) {
    const r = this.res(name, u, 'write'); const data = pick(b, r.schema);
    if ('created_by' in (await this.cols(r.table))) data.created_by = u.userId;
    const { sql, params } = insertSql(r.table, data); const row = (await this.db.q(sql, params))[0];
    await this.audit.log(u, 'create', r.table, row.id, null, row); return row;
  }
  @Patch(':res/:id') async update(@Param('res') name: string, @Param('id') id: string, @Body() b: any, @User() u: AuthUser) {
    const r = this.res(name, u, 'write'); const before = await this.db.one(`SELECT * FROM ${r.table} WHERE id=$1`, [idParam(id)]);
    if (!before) throw new NotFoundException();
    const { sql, params } = updateSql(r.table, before.id, pick(b, r.schema, true)); const row = (await this.db.q(sql, params))[0];
    await this.audit.log(u, 'update', r.table, row.id, before, row); return row;
  }
  @Delete(':res/:id') async remove(@Param('res') name: string, @Param('id') id: string, @User() u: AuthUser) {
    const r = this.res(name, u, 'write'); const before = await this.db.one(`SELECT * FROM ${r.table} WHERE id=$1`, [idParam(id)]);
    if (!before) throw new NotFoundException();
    const cols = await this.cols(r.table);
    if (!r.deletable && 'is_active' in cols) { await this.db.q(`UPDATE ${r.table} SET is_active=false WHERE id=$1`, [before.id]); await this.audit.log(u, 'deactivate', r.table, before.id, before, null); return { deactivated: true }; }
    await this.db.q(`DELETE FROM ${r.table} WHERE id=$1`, [before.id]); // FK errors surface as 400 "in use"
    await this.audit.log(u, 'delete', r.table, before.id, before, null); return { deleted: true };
  }
  private colCache = new Map<string, Record<string, true>>();
  private async cols(t: string) {
    if (!this.colCache.has(t)) this.colCache.set(t, Object.fromEntries((await this.db.q(`SELECT column_name FROM information_schema.columns WHERE table_name=$1`, [t])).map(r => [r.column_name, true])));
    return this.colCache.get(t)!;
  }
}
