import { BadRequestException, Body, Controller, ForbiddenException, Get, NotFoundException, Param, Patch, Post, Query, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import bcrypt from 'bcryptjs';
import { Db } from '../core/db';
import { Audit } from '../core/audit';
import { Files } from '../core/files';
import { Notify } from '../core/notify';
import { AuthUser, Perm, User, can, requireEmployee, scopeFilter } from '../core/auth';
import { idParam, pick } from '../core/validate';
import { istDate } from './calc';
import { LeaveEngine } from './leave-engine';

const WORKLOG = { log_date: { type: 'date', required: true }, activity_type: { type: 'string', required: true, enum: ['site_visit', 'client_meeting', 'vendor_meeting', 'purchase', 'travel', 'office_work', 'other'] }, project_id: 'int', site_id: 'int', title: { type: 'string', required: true }, description: 'text', hours: { type: 'number', min: 0, max: 24 }, km_travelled: { type: 'number', min: 0 }, achievements: 'text', status: { type: 'string', enum: ['draft', 'submitted'] } } as const;

@Controller()
export class WorkController {
  constructor(private db: Db, private audit: Audit, private files: Files, private notify: Notify, private leave: LeaveEngine) {}

  // ---- Work logs (Module 16, 22)
  @Post('me/worklogs') async addLog(@Body() b: any, @User() u: AuthUser) {
    const eid = requireEmployee(u); const d = pick(b, WORKLOG); if (d.log_date > istDate()) throw new BadRequestException('Date cannot be in the future');
    return (await this.db.q(`INSERT INTO work_logs(employee_id, log_date, activity_type, project_id, site_id, title, description, hours, km_travelled, achievements, status) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING *`,
      [eid, d.log_date, d.activity_type, d.project_id ?? null, d.site_id ?? null, d.title, d.description ?? null, d.hours ?? null, d.km_travelled ?? null, d.achievements ?? null, d.status ?? 'submitted']))[0];
  }
  @Get('me/worklogs') myLogs(@User() u: AuthUser) { return this.db.q(`SELECT w.*, p.name project, s.name site FROM work_logs w LEFT JOIN projects p ON p.id=w.project_id LEFT JOIN sites s ON s.id=w.site_id WHERE employee_id=$1 ORDER BY log_date DESC, id DESC LIMIT 200`, [requireEmployee(u)]); }
  @Perm('tasks.manage', 'employees.read') @Get('worklogs') logs(@Query() q: any, @User() u: AuthUser) {
    const p: any[] = []; const w = [scopeFilter(u, 'e', p)];
    if (q.employee_id) { p.push(Number(q.employee_id)); w.push(`w.employee_id=$${p.length}`); } if (q.date) { p.push(q.date); w.push(`w.log_date=$${p.length}`); }
    return this.db.q(`SELECT w.*, e.employee_code, e.first_name || ' ' || COALESCE(e.last_name,'') employee_name, p.name project, s.name site FROM work_logs w JOIN employees e ON e.id=w.employee_id LEFT JOIN projects p ON p.id=w.project_id LEFT JOIN sites s ON s.id=w.site_id WHERE ${w.join(' AND ')} ORDER BY w.log_date DESC, w.id DESC LIMIT 500`, p);
  }
  @Perm('tasks.manage') @Post('worklogs/:id/review') async review(@Param('id') id: string, @Body() b: any, @User() u: AuthUser) {
    const d = pick(b ?? {}, { review_note: 'text', rating: { type: 'int', min: 1, max: 5 } });
    const w = await this.db.one(`UPDATE work_logs SET status='reviewed', review_note=COALESCE($2, review_note), rating=COALESCE($3, rating) WHERE id=$1 RETURNING *`, [idParam(id), d.review_note ?? null, d.rating ?? null]);
    if (w) { const eu = await this.notify.userOfEmployee(w.employee_id); if (eu) await this.notify.send([eu], `Work log reviewed: ${w.title}`, `${d.rating ? '★'.repeat(d.rating) + ' ' : ''}${d.review_note ?? ''}`, 'task'); } await this.audit.log(u, 'review', 'work_logs', id); return { ok: true }; }

  // ---- Allowances self view (Module 15)
  @Get('me/allowances') myAllowances(@User() u: AuthUser) {
    const eid = requireEmployee(u);
    return this.db.q(`SELECT ea.id, t.name, t.code, t.calc_method, ea.amount, ea.monthly_limit, ea.effective_from, ea.effective_to, ea.status, ea.scope,
      (SELECT COALESCE(sum(quantity),0) FROM allowance_usage au WHERE au.employee_allowance_id=ea.id AND au.employee_id=$1 AND date_trunc('month', au.usage_date)=date_trunc('month', CURRENT_DATE)) used_this_month
      FROM employee_allowances ea JOIN allowance_types t ON t.id=ea.allowance_type_id JOIN employees e ON e.id=$1
      WHERE ea.status<>'discontinued' AND (ea.effective_to IS NULL OR ea.effective_to >= CURRENT_DATE)
      AND ((ea.scope='employee' AND ea.employee_id=e.id) OR (ea.scope='department' AND ea.department_id=e.department_id) OR (ea.scope='designation' AND ea.designation_id=e.designation_id) OR (ea.scope='project' AND ea.project_id=e.project_id)) ORDER BY t.name`, [eid]);
  }
  @Post('me/allowances/:id/usage') async usage(@Param('id') id: string, @Body() b: any, @User() u: AuthUser) {
    const eid = requireEmployee(u); const d = pick(b, { usage_date: { type: 'date', required: true }, quantity: { type: 'number', required: true, min: 0.1, max: 2000 }, note: 'text' });
    const a = (await this.myAllowances(u)).find((x: any) => x.id === idParam(id)); if (!a || !['per_km', 'per_trip'].includes(a.calc_method)) throw new BadRequestException('Usage entry applies to per-km / per-trip allowances only');
    return (await this.db.q(`INSERT INTO allowance_usage(employee_allowance_id, employee_id, usage_date, quantity, note, status) VALUES ($1,$2,$3,$4,$5,'pending') RETURNING *`, [a.id, eid, d.usage_date, d.quantity, d.note ?? null]))[0];
  }

  // ---- Announcements (Module 23)
  @Get('me/announcements') async announcements(@User() u: AuthUser) {
    const e = u.employeeId ? await this.db.one('SELECT department_id, site_id FROM employees WHERE id=$1', [u.employeeId]) : {};
    return this.db.q(`SELECT id, title, body, publish_at FROM announcements WHERE publish_at <= now() AND (expires_at IS NULL OR expires_at > now()) AND (audience='all' OR (audience='department' AND department_id=$1) OR (audience='site' AND site_id=$2)) ORDER BY publish_at DESC LIMIT 30`, [e?.department_id ?? null, e?.site_id ?? null]);
  }

  // ---- HR lifecycle: documents, onboarding, recruitment conversion, exits (Module 23)
  @Perm('hr.lifecycle', 'employees.write') @Post('employees/:id/documents') @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 10 << 20 } }))
  async addDoc(@Param('id') id: string, @UploadedFile() file: any, @Body() b: any, @User() u: AuthUser) {
    const eid = idParam(id); const d = pick(b, { doc_type: { type: 'string', required: true }, expiry_date: 'date' });
    const f = await this.files.save(file, 'document', eid, u);
    const r = (await this.db.q('INSERT INTO employee_documents(employee_id, doc_type, file_id, expiry_date, verified_by, verified_at, status) VALUES ($1,$2,$3,$4,$5,now(),$6) RETURNING *', [eid, d.doc_type, f.id, d.expiry_date ?? null, u.userId, 'verified']))[0];
    await this.audit.log(u, 'create', 'employee_documents', r.id, null, { employee_id: eid, doc_type: d.doc_type }); return r;
  }
  @Get('employees/:id/documents') async docs(@Param('id') id: string, @User() u: AuthUser) {
    const eid = idParam(id); if (eid !== u.employeeId && !can(u, 'hr.lifecycle') && !can(u, 'employees.write')) throw new ForbiddenException();
    return this.db.q('SELECT d.*, f.original_name, f.mime_type FROM employee_documents d JOIN files f ON f.id=d.file_id WHERE d.employee_id=$1 ORDER BY d.id DESC', [eid]);
  }
  @Get('me/documents') myDocs(@User() u: AuthUser) { return this.docs(String(requireEmployee(u)), u); }
  @Post('me/documents') async myDocUpload(@Body() b: any, @User() u: AuthUser) {
    const eid = requireEmployee(u); const d = pick(b, { doc_type: { type: 'string', required: true }, file_id: { type: 'uuid', required: true } });
    const f = await this.db.one(`SELECT id FROM files WHERE id=$1 AND owner_employee_id=$2 AND purpose='document'`, [d.file_id, eid]); if (!f) throw new BadRequestException('Upload the file first');
    return (await this.db.q('INSERT INTO employee_documents(employee_id, doc_type, file_id) VALUES ($1,$2,$3) RETURNING *', [eid, d.doc_type, d.file_id]))[0];
  }
  @Perm('hr.lifecycle') @Get('employees/:id/onboarding') onboarding(@Param('id') id: string) { return this.db.q('SELECT * FROM onboarding_items WHERE employee_id=$1 ORDER BY id', [idParam(id)]); }
  @Perm('hr.lifecycle') @Post('employees/:id/onboarding') async addOnb(@Param('id') id: string, @Body() b: any) { const d = pick(b, { item: { type: 'string', required: true } }); return (await this.db.q('INSERT INTO onboarding_items(employee_id, item) VALUES ($1,$2) RETURNING *', [idParam(id), d.item]))[0]; }
  @Perm('hr.lifecycle') @Post('onboarding/:id/toggle') async toggleOnb(@Param('id') id: string) { return this.db.one('UPDATE onboarding_items SET done=NOT done, done_at=CASE WHEN done THEN NULL ELSE now() END WHERE id=$1 RETURNING *', [idParam(id)]); }
  @Perm('hr.lifecycle') @Post('candidates/:id/convert') async convert(@Param('id') id: string, @Body() b: any, @User() u: AuthUser) {
    const d = pick(b, { joining_date: { type: 'date', required: true }, department_id: 'int', designation_id: 'int', site_id: 'int' });
    return this.db.tx(async c => {
      const cand = (await c.query('SELECT * FROM candidates WHERE id=$1 FOR UPDATE', [idParam(id)])).rows[0]; if (!cand) throw new NotFoundException();
      if (cand.converted_employee_id) throw new BadRequestException('Candidate already converted');
      const [first, ...rest] = cand.full_name.split(' ');
      const code = (await c.query(`SELECT 'SDI-' || lpad(nextval('employee_code_seq')::text,4,'0') code`)).rows[0].code;
      const e = (await c.query(`INSERT INTO employees(employee_code, first_name, last_name, email, phone, joining_date, status, department_id, designation_id, site_id, company_id) VALUES ($1,$2,$3,$4,$5,$6,'onboarding',$7,$8,$9,1) RETURNING id`, [code, first, rest.join(' ') || null, cand.email, cand.phone, d.joining_date, d.department_id ?? null, d.designation_id ?? null, d.site_id ?? null])).rows[0];
      await c.query(`UPDATE candidates SET stage='joined', converted_employee_id=$2 WHERE id=$1`, [cand.id, e.id]);
      for (const item of ['Collect ID & address proof', 'Bank details', 'Issue ID card', 'Assign shift & policies', 'Create app login', 'Induction / safety training']) await c.query('INSERT INTO onboarding_items(employee_id, item) VALUES ($1,$2)', [e.id, item]);
      await this.audit.log(u, 'convert', 'candidates', cand.id, null, { employee_id: e.id }, c); return { employee_id: e.id, employee_code: code };
    });
  }

  @Perm('hr.lifecycle') @Get('exits') exits() { return this.db.q(`SELECT x.*, e.employee_code, e.first_name || ' ' || COALESCE(e.last_name,'') employee_name FROM exit_requests x JOIN employees e ON e.id=x.employee_id ORDER BY x.id DESC`); }
  @Post('me/resignation') async resign(@Body() b: any, @User() u: AuthUser) {
    const eid = requireEmployee(u); const d = pick(b, { last_working_day: { type: 'date', required: true }, reason: { type: 'text', required: true } });
    if ((await this.db.one(`SELECT 1 FROM exit_requests WHERE employee_id=$1 AND status NOT IN ('withdrawn','settled')`, [eid]))) throw new BadRequestException('An exit request already exists');
    const r = (await this.db.q(`INSERT INTO exit_requests(employee_id, exit_type, submitted_on, last_working_day, reason) VALUES ($1,'resignation',CURRENT_DATE,$2,$3) RETURNING *`, [eid, d.last_working_day, d.reason]))[0];
    const hr = await this.db.q(`SELECT u.id FROM users u JOIN roles r ON r.id=u.role_id WHERE u.is_active AND ('*'=ANY(r.permissions) OR 'hr.lifecycle'=ANY(r.permissions))`);
    await this.notify.send(hr.map(h => h.id), 'Resignation submitted', `Employee #${eid}, last day ${d.last_working_day}`, 'hr', { type: 'exit', id: r.id }); return r;
  }
  @Perm('hr.lifecycle') @Post('exits') async initiate(@Body() b: any, @User() u: AuthUser) {
    const d = pick(b, { employee_id: { type: 'int', required: true }, exit_type: { type: 'string', required: true, enum: ['resignation', 'termination', 'retirement', 'contract_end', 'absconding'] }, last_working_day: { type: 'date', required: true }, reason: 'text' });
    const r = (await this.db.q(`INSERT INTO exit_requests(employee_id, exit_type, submitted_on, last_working_day, reason, status) VALUES ($1,$2,CURRENT_DATE,$3,$4,'approved') RETURNING *`, [d.employee_id, d.exit_type, d.last_working_day, d.reason ?? null]))[0];
    await this.db.q(`UPDATE employees SET status='on_notice' WHERE id=$1`, [d.employee_id]); await this.audit.log(u, 'create', 'exit_requests', r.id, null, r); return r;
  }
  /** Exit clearance checklist: links to assets, reimbursements, advances and payroll (Modules 14, 18, 23). */
  @Perm('hr.lifecycle') @Get('exits/:id/clearance') async clearance(@Param('id') id: string) {
    const x = await this.db.one('SELECT * FROM exit_requests WHERE id=$1', [idParam(id)]); if (!x) throw new NotFoundException();
    const assets = await this.db.q(`SELECT a.asset_code, a.name, aa.issued_at FROM asset_assignments aa JOIN assets a ON a.id=aa.asset_id WHERE aa.employee_id=$1 AND aa.returned_at IS NULL`, [x.employee_id]);
    const reimb = await this.db.one(`SELECT COALESCE(sum(approved_amount - paid_amount),0) payable, count(*) FILTER (WHERE status IN ('submitted','under_review','info_requested')) pending_claims FROM expense_claims WHERE employee_id=$1 AND status NOT IN ('draft','rejected')`, [x.employee_id]);
    const adv = await this.db.one(`SELECT COALESCE(sum(principal - recovered),0) outstanding FROM salary_advances WHERE employee_id=$1 AND status='active'`, [x.employee_id]);
    const leave = await this.db.q(`SELECT t.name, b.allocated - b.used - b.lapsed - b.encashed - b.carried_out available FROM leave_balances b JOIN leave_types t ON t.id=b.leave_type_id WHERE b.employee_id=$1 AND b.year=extract(year from now())`, [x.employee_id]);
    // Leave policy §13: EL encashment is part of Full & Final; CL / SL are not encashed
    const leaveEncashment = await this.leave.encashment(this.db.pool, x.employee_id, x.last_working_day);
    return { exit: x, unreturned_assets: assets, reimbursement_payable: Number(reimb.payable), pending_claims: Number(reimb.pending_claims), advance_outstanding: Number(adv.outstanding), leave_balances: leave, leave_encashment: leaveEncashment,
      can_settle: assets.length === 0 && Number(reimb.pending_claims) === 0, note: 'Any recovery from final settlement requires authorized review and lawful basis.' };
  }
  @Perm('hr.lifecycle') @Post('exits/:id/settle') async settle(@Param('id') id: string, @Body() b: any, @User() u: AuthUser) {
    const d = pick(b, { settlement: { type: 'json', required: true }, override_reason: 'text' });
    const cl = await this.clearance(id);
    if (!cl.can_settle && !d.override_reason) throw new BadRequestException('Clearance incomplete (unreturned assets or pending claims). Provide override_reason to proceed.');
    await this.db.tx(async c => {
      await c.query(`UPDATE exit_requests SET status='settled', settlement=COALESCE(settlement,'{}'::jsonb) || $2::jsonb, settled_by=$3, settled_at=now(), assets_cleared=$4, finance_cleared=true WHERE id=$1`, [cl.exit.id, d.settlement, u.userId, cl.unreturned_assets.length === 0]);
      // EL encashment posted to the leave ledger once (balance → 0); amount is included in the settlement record
      const enc = await this.leave.postEncashment(c, cl.exit.employee_id, 'exit', cl.exit.id, u, cl.exit.last_working_day);
      await c.query(`UPDATE exit_requests SET settlement = COALESCE(settlement,'{}'::jsonb) || jsonb_build_object('leave_encashment', $2::jsonb) WHERE id=$1`, [cl.exit.id, JSON.stringify({ days: enc.total_days, amount: enc.total_amount, per_day: enc.per_day, basis: enc.basis })]);
      await c.query(`UPDATE employees SET status='exited', exit_date=$2 WHERE id=$1`, [cl.exit.employee_id, cl.exit.last_working_day]);
      await c.query(`UPDATE users SET is_active=false WHERE employee_id=$1`, [cl.exit.employee_id]);
      await this.audit.log(u, 'settle', 'exit_requests', cl.exit.id, null, { ...d }, c);
    });
    return { ok: true };
  }
}
