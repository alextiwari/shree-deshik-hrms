import { BadRequestException, Body, Controller, ForbiddenException, Get, NotFoundException, Param, Post, Query } from '@nestjs/common';
import { Db } from '../core/db';
import { Audit } from '../core/audit';
import { Notify } from '../core/notify';
import { AuthUser, Perm, User, can, requireEmployee } from '../core/auth';
import { idParam, pick } from '../core/validate';
import { istDate } from './calc';

const roleUsers = (db: Db, roles: string[]) => db.q(`SELECT u.id FROM users u JOIN roles r ON r.id=u.role_id WHERE u.is_active AND r.key = ANY($1::text[])`, [roles]).then(r => r.map((x: any) => x.id as number));

/** Employee self-service extras: advance / loan request (3), help & complaint box (6), rules & training "I have read" (21), urgent messages (96). */
@Controller()
export class SelfServiceController {
  constructor(private db: Db, private audit: Audit, private notify: Notify) {}

  // ---------- (3) advance / loan request → Accountant / Admin approve → becomes a salary advance (recovered from salary)
  @Get('me/advance-requests') myAdv(@User() u: AuthUser) { return this.db.q('SELECT * FROM advance_requests WHERE employee_id=$1 ORDER BY id DESC', [requireEmployee(u)]); }
  @Post('me/advance-requests') async reqAdv(@Body() b: any, @User() u: AuthUser) {
    const eid = requireEmployee(u); const d = pick(b, { kind: { type: 'string', enum: ['advance', 'loan'] }, amount: { type: 'money', required: true, min: 1, max: 1000000 }, installments: { type: 'int', min: 1, max: 36 }, reason: { type: 'text', required: true } });
    if (await this.db.one(`SELECT 1 FROM advance_requests WHERE employee_id=$1 AND status='pending'`, [eid])) throw new BadRequestException('आपकी एक request पहले से pending है');
    const r = await this.db.one('INSERT INTO advance_requests(employee_id, kind, amount, installments, reason) VALUES ($1,$2,$3,$4,$5) RETURNING *', [eid, d.kind ?? 'advance', d.amount, d.installments ?? 1, d.reason]);
    const e = await this.db.one(`SELECT first_name || ' ' || COALESCE(last_name,'') n FROM employees WHERE id=$1`, [eid]);
    await this.notify.send(await roleUsers(this.db, ['accountant', 'admin', 'super_admin']), `${d.kind === 'loan' ? 'Loan' : 'Advance'} request: ${e.n}`, `₹${Number(d.amount).toLocaleString('en-IN')} · ${d.installments ?? 1} किस्त · ${d.reason}`, 'advance', { type: 'advance_requests', id: r.id });
    return r;
  }
  @Perm('payroll.run') @Get('advance-requests') listAdv(@Query('status') s: string) {
    return this.db.q(`SELECT r.*, e.employee_code, e.first_name || ' ' || COALESCE(e.last_name,'') name, e.monthly_salary,
        (SELECT COALESCE(sum(principal - recovered),0) FROM salary_advances a WHERE a.employee_id=r.employee_id AND a.status='active') outstanding
      FROM advance_requests r JOIN employees e ON e.id=r.employee_id ${s ? 'WHERE r.status=$1' : ''} ORDER BY r.id DESC LIMIT 300`, s ? [s] : []);
  }
  @Perm('payroll.run') @Post('advance-requests/:id/decide') async decideAdv(@Param('id') id: string, @Body() b: any, @User() u: AuthUser) {
    const d = pick(b, { decision: { type: 'string', required: true, enum: ['approve', 'reject'] }, amount: { type: 'money', min: 1 }, installments: { type: 'int', min: 1, max: 36 }, note: 'text' });
    return this.db.tx(async c => {
      const r = (await c.query(`SELECT * FROM advance_requests WHERE id=$1 FOR UPDATE`, [idParam(id)])).rows[0]; if (!r) throw new NotFoundException(); if (r.status !== 'pending') throw new BadRequestException(`Already ${r.status}`);
      if (d.decision === 'reject' && !d.note) throw new BadRequestException('Reject का कारण लिखें');
      let advId = null; const amt = d.amount ?? Number(r.amount); const inst = d.installments ?? r.installments;
      if (d.decision === 'approve') advId = (await c.query(`INSERT INTO salary_advances(employee_id, kind, principal, monthly_installment, issued_on, approved_by) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`, [r.employee_id, r.kind, amt, Math.ceil(amt / inst), istDate(), u.userId])).rows[0].id;
      const out = (await c.query(`UPDATE advance_requests SET status=$2, decided_by=$3, decided_at=now(), decision_note=$4, approved_amount=$5, advance_id=$6 WHERE id=$1 RETURNING *`, [r.id, d.decision === 'approve' ? 'approved' : 'rejected', u.userId, d.note ?? null, d.decision === 'approve' ? amt : null, advId])).rows[0];
      const eu = await this.notify.userOfEmployee(r.employee_id, c); if (eu) await this.notify.send([eu], d.decision === 'approve' ? `${r.kind === 'loan' ? 'Loan' : 'Advance'} approved ✓ ₹${amt.toLocaleString('en-IN')}` : 'Advance request मना हुई', d.decision === 'approve' ? `${inst} किस्त में salary से कटेगा (₹${Math.ceil(amt / inst).toLocaleString('en-IN')} / महीना)` : (d.note ?? ''), 'advance', undefined, c);
      await this.audit.log(u, d.decision, 'advance_requests', r.id, r, out, c); return out;
    });
  }

  // ---------- (6) help / complaint / suggestion box (can be anonymous)
  @Get('me/complaints') myComplaints(@User() u: AuthUser) { return this.db.q('SELECT * FROM complaints WHERE employee_id=$1 ORDER BY id DESC', [requireEmployee(u)]); }
  @Post('me/complaints') async complain(@Body() b: any, @User() u: AuthUser) {
    const eid = requireEmployee(u); const d = pick(b, { category: { type: 'string', enum: ['salary', 'attendance', 'safety', 'behaviour', 'facility', 'app', 'suggestion', 'other'] }, subject: { type: 'string', required: true, maxLen: 160 }, body: { type: 'text', required: true }, anonymous: 'bool', photo_file_id: 'uuid' });
    const r = await this.db.one('INSERT INTO complaints(employee_id, anonymous, category, subject, body, photo_file_id) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *', [eid, d.anonymous ?? false, d.category ?? 'other', d.subject, d.body, d.photo_file_id ?? null]);
    await this.notify.send(await roleUsers(this.db, ['admin', 'super_admin', 'hr_manager']), `${d.category === 'suggestion' ? '💡 सुझाव' : '📮 शिकायत'}: ${d.subject}`, d.anonymous ? '(बिना नाम)' : '', 'complaint', { type: 'complaints', id: r.id });
    return r;
  }
  @Perm('hr.lifecycle') @Get('complaints') complaints(@Query('status') s: string) {
    return this.db.q(`SELECT c.id, c.category, c.subject, c.body, c.photo_file_id, c.status, c.reply, c.replied_at, c.created_at, c.anonymous,
        CASE WHEN c.anonymous THEN NULL ELSE e.first_name || ' ' || COALESCE(e.last_name,'') END name, CASE WHEN c.anonymous THEN NULL ELSE e.employee_code END employee_code
      FROM complaints c LEFT JOIN employees e ON e.id=c.employee_id ${s ? 'WHERE c.status=$1' : ''} ORDER BY (c.status IN ('resolved','closed')), c.id DESC LIMIT 300`, s ? [s] : []);
  }
  @Perm('hr.lifecycle') @Post('complaints/:id/reply') async reply(@Param('id') id: string, @Body() b: any, @User() u: AuthUser) {
    const d = pick(b, { reply: { type: 'text', required: true }, status: { type: 'string', enum: ['in_progress', 'resolved', 'closed'] } });
    const r = await this.db.one(`UPDATE complaints SET reply=$2, status=COALESCE($3,'resolved'), replied_by=$4, replied_at=now() WHERE id=$1 RETURNING *`, [idParam(id), d.reply, d.status ?? null, u.userId]); if (!r) throw new NotFoundException();
    const eu = await this.notify.userOfEmployee(r.employee_id); if (eu) await this.notify.send([eu], `आपकी बात का जवाब: ${r.subject}`, d.reply, 'complaint');
    await this.audit.log(u, 'reply', 'complaints', r.id); return { ...r, employee_id: undefined };
  }

  // ---------- (21) company rules & training: read and press "मैंने पढ़ लिया"
  @Get('me/policies') async myPolicies(@User() u: AuthUser) {
    return this.db.q(`SELECT p.*, (SELECT acked_at FROM policy_acks a WHERE a.policy_id=p.id AND a.employee_id=$1 AND a.version=p.version) acked_at FROM company_policies p WHERE p.is_active ORDER BY (SELECT acked_at FROM policy_acks a WHERE a.policy_id=p.id AND a.employee_id=$1 AND a.version=p.version) NULLS FIRST, p.id`, [u.employeeId ?? -1]);
  }
  @Post('me/policies/:id/ack') async ack(@Param('id') id: string, @User() u: AuthUser) {
    const eid = requireEmployee(u); const p = await this.db.one('SELECT * FROM company_policies WHERE id=$1 AND is_active', [idParam(id)]); if (!p) throw new NotFoundException();
    await this.db.q('INSERT INTO policy_acks(policy_id, employee_id, version) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING', [p.id, eid, p.version]); return { ok: true };
  }
  @Perm('hr.lifecycle') @Get('company-policies') policies() {
    return this.db.q(`SELECT p.*, (SELECT count(*) FROM policy_acks a WHERE a.policy_id=p.id AND a.version=p.version)::int acked, (SELECT count(*) FROM employees e WHERE e.status IN ('active','on_notice','onboarding'))::int total FROM company_policies p ORDER BY p.is_active DESC, p.id`);
  }
  @Perm('hr.lifecycle') @Get('company-policies/:id/acks') acks(@Param('id') id: string) {
    return this.db.q(`SELECT e.id, e.employee_code, e.first_name || ' ' || COALESCE(e.last_name,'') name, a.acked_at FROM employees e LEFT JOIN company_policies p ON p.id=$1
      LEFT JOIN policy_acks a ON a.policy_id=p.id AND a.employee_id=e.id AND a.version=p.version WHERE e.status IN ('active','on_notice','onboarding') ORDER BY a.acked_at NULLS FIRST, e.first_name`, [idParam(id)]);
  }
  @Perm('hr.lifecycle') @Post('company-policies') async savePolicy(@Body() b: any, @User() u: AuthUser) {
    const d = pick(b, { id: 'int', title: { type: 'string', required: true }, body: { type: 'text', required: true }, kind: { type: 'string', enum: ['rule', 'training', 'safety'] }, require_ack: 'bool', is_active: 'bool', file_id: 'uuid' });
    const r = d.id ? await this.db.one(`UPDATE company_policies SET title=$2, body=$3, kind=COALESCE($4,kind), require_ack=COALESCE($5,require_ack), is_active=COALESCE($6,is_active), file_id=COALESCE($7,file_id), version=version + CASE WHEN body <> $3 THEN 1 ELSE 0 END, updated_at=now() WHERE id=$1 RETURNING *`,
        [d.id, d.title, d.body, d.kind ?? null, d.require_ack ?? null, d.is_active ?? null, d.file_id ?? null])
      : await this.db.one('INSERT INTO company_policies(title, body, kind, require_ack, file_id, created_by) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *', [d.title, d.body, d.kind ?? 'rule', d.require_ack ?? true, d.file_id ?? null, u.userId]);
    if (r.is_active && r.require_ack) { const all = (await this.db.q(`SELECT u.id FROM users u JOIN employees e ON e.id=u.employee_id WHERE u.is_active AND e.status IN ('active','on_notice','onboarding')`)).map((x: any) => x.id); await this.notify.send(all, `📘 नया / बदला नियम: ${r.title}`, 'App में पढ़कर "मैंने पढ़ लिया" दबाएँ', 'policy'); }
    await this.audit.log(u, d.id ? 'update' : 'create', 'company_policies', r.id); return r;
  }

  // ---------- (96) urgent message: rings on the phone until read
  @Perm('hr.lifecycle') @Post('announcements/urgent') async urgent(@Body() b: any, @User() u: AuthUser) {
    const d = pick(b, { title: { type: 'string', required: true, maxLen: 160 }, body: { type: 'text', required: true }, audience: { type: 'string', enum: ['all', 'site', 'department'] }, site_id: 'int', department_id: 'int' });
    const a = await this.db.one(`INSERT INTO announcements(title, body, audience, site_id, department_id, created_by, urgent, expires_at) VALUES ($1,$2,$3,$4,$5,$6,true, now() + interval '3 days') RETURNING *`, [d.title, d.body, d.audience ?? 'all', d.site_id ?? null, d.department_id ?? null, u.userId]);
    const users = (await this.db.q(`SELECT u.id FROM users u JOIN employees e ON e.id=u.employee_id WHERE u.is_active AND e.status IN ('active','on_notice','onboarding') AND ($1='all' OR ($1='site' AND e.site_id=$2) OR ($1='department' AND e.department_id=$3))`, [a.audience, a.site_id, a.department_id])).map((x: any) => x.id);
    await this.notify.send(users, `🚨 ज़रूरी: ${d.title}`, d.body, 'urgent', { type: 'announcements', id: a.id });
    await this.audit.log(u, 'create', 'announcements', a.id, null, { urgent: true }); return { ...a, sent_to: users.length };
  }
  @Get('me/urgent') async myUrgent(@User() u: AuthUser) {
    const e = u.employeeId ? await this.db.one('SELECT department_id, site_id FROM employees WHERE id=$1', [u.employeeId]) : {};
    return this.db.q(`SELECT a.id, a.title, a.body, a.created_at FROM announcements a WHERE a.urgent AND a.publish_at <= now() AND (a.expires_at IS NULL OR a.expires_at > now())
      AND (a.audience='all' OR (a.audience='department' AND a.department_id=$1) OR (a.audience='site' AND a.site_id=$2)) AND NOT EXISTS (SELECT 1 FROM announcement_reads r WHERE r.announcement_id=a.id AND r.user_id=$3) ORDER BY a.id`, [e?.department_id ?? null, e?.site_id ?? null, u.userId]);
  }
  @Post('me/urgent/:id/read') async read(@Param('id') id: string, @User() u: AuthUser) { await this.db.q('INSERT INTO announcement_reads(announcement_id, user_id) VALUES ($1,$2) ON CONFLICT DO NOTHING', [idParam(id), u.userId]); return { ok: true }; }
  @Perm('hr.lifecycle') @Get('announcements/:id/reads') reads(@Param('id') id: string) {
    return this.db.q(`SELECT e.first_name || ' ' || COALESCE(e.last_name,'') name, r.read_at FROM users u JOIN employees e ON e.id=u.employee_id LEFT JOIN announcement_reads r ON r.user_id=u.id AND r.announcement_id=$1 WHERE u.is_active ORDER BY r.read_at NULLS FIRST, name`, [idParam(id)]);
  }
}
