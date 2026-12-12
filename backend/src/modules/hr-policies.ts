import { BadRequestException, Body, ConflictException, Controller, ForbiddenException, Get, NotFoundException, Param, Post, Put, Query, Res, StreamableFile, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Files } from '../core/files';
import ExcelJS from 'exceljs';
import { Db } from '../core/db';
import { Audit } from '../core/audit';
import { Notify } from '../core/notify';
import { AuthUser, Perm, User, can } from '../core/auth';
import { idParam, pick } from '../core/validate';
import { istDate } from './calc';

export const POLICY_CATEGORIES = ['general', 'conduct', 'attendance', 'leave', 'salary', 'hr', 'posh', 'safety', 'assets', 'expenses', 'insurance'];
const ACTIVE_EMP = `e.status IN ('active','on_notice','onboarding')`;
/** Employees a policy applies to (alias e; $1 = audience, $2 = department ids, $3 = site ids). */
const APPLIES = `($1 = 'all' OR ($1 = 'department' AND e.department_id = ANY($2::int[])) OR ($1 = 'site' AND e.site_id = ANY($3::int[])))`;

/** Makes approved versions live once their effective date has come (no scheduler needed: called before every read). */
export async function activateDuePolicies(db: Db, notify?: Notify) {
  const due = await db.q(`SELECT v.* FROM policy_versions v WHERE v.status='approved' AND (v.effective_date IS NULL OR v.effective_date <= $1::date) ORDER BY v.policy_id, v.version`, [istDate()]);
  for (const v of due) {
    await db.tx(async c => {
      await c.query(`UPDATE policy_versions SET status='superseded' WHERE policy_id=$1 AND status='active'`, [v.policy_id]);
      await c.query(`UPDATE policy_versions SET status='active', activated_at=now() WHERE id=$1`, [v.id]);
      await c.query(`UPDATE company_policies SET title=$2, body=$3, body_hi=$4, body_gu=$5, kind=$6, category=$7, audience=$8, department_ids=$9, site_ids=$10, restricted_perm=$11, require_ack=$12, file_id=$13,
          effective_date=$14, review_date=$15, version=$16, is_active=true, archived_at=NULL, updated_at=now() WHERE id=$1`,
        [v.policy_id, v.title, v.body, v.body_hi, v.body_gu, v.kind, v.category, v.audience, v.department_ids, v.site_ids, v.restricted_perm, v.require_ack, v.file_id, v.effective_date, v.review_date, v.version]);
    });
    if (notify && v.require_ack) {
      const users = (await db.q(`SELECT u.id FROM users u JOIN employees e ON e.id=u.employee_id WHERE u.is_active AND ${ACTIVE_EMP} AND ${APPLIES}`, [v.audience, v.department_ids, v.site_ids])).map((x: any) => x.id);
      await notify.send(users, `📘 New policy: ${v.title}`, `Version ${v.version} is now in force. Please read it in the app and press "I have read it".`, 'policy');
    }
  }
  return due.length;
}

/** #38 — HR policies with approval and version history (extends company_policies; the employee side stays /me/policies). */
@Controller()
export class HrPoliciesController {
  constructor(private db: Db, private audit: Audit, private notify: Notify, private files: Files) {}

  /** Policy PDF: readable by every logged-in user once the policy is active (files.ts). */
  @Perm('hr.lifecycle') @Post('hr-policies/upload') @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 10 << 20 } }))
  async upload(@UploadedFile() file: any, @User() u: AuthUser) { const f = await this.files.save(file, 'document', null, u); return { id: f.id }; }

  private canSee(u: AuthUser) { if (!can(u, 'hr.lifecycle') && !can(u, 'policies.approve')) throw new ForbiddenException(); }
  private async policy(id: number) { const p = await this.db.one('SELECT * FROM company_policies WHERE id=$1', [id]); if (!p) throw new NotFoundException('Policy not found'); return p; }
  private latest(id: number) { return this.db.one('SELECT * FROM policy_versions WHERE policy_id=$1 ORDER BY version DESC LIMIT 1', [id]); }
  private async applicableCount(p: any) { return (await this.db.one(`SELECT count(*)::int n FROM employees e WHERE ${ACTIVE_EMP} AND ${APPLIES}`, [p.audience, p.department_ids, p.site_ids])).n; }

  @Get('hr-policies') async list(@User() u: AuthUser) {
    this.canSee(u); await activateDuePolicies(this.db, this.notify);
    const rows = await this.db.q(`SELECT p.id, p.title, p.category, p.kind, p.is_active, p.version active_version, p.effective_date, p.review_date, p.require_ack, p.audience, p.department_ids, p.site_ids, p.restricted_perm, p.archived_at,
        l.version latest_version, l.status latest_status, l.reject_reason, l.submitted_by, (l.body = '' OR l.body IS NULL) latest_empty,
        (SELECT count(*)::int FROM policy_acks a JOIN employees e ON e.id=a.employee_id WHERE a.policy_id=p.id AND a.version=p.version AND ${ACTIVE_EMP}) acked
      FROM company_policies p LEFT JOIN LATERAL (SELECT * FROM policy_versions v WHERE v.policy_id=p.id ORDER BY v.version DESC LIMIT 1) l ON true ORDER BY p.archived_at NULLS FIRST, p.title`);
    for (const r of rows) r.applicable = r.is_active ? await this.applicableCount(r) : 0;
    return rows;
  }

  @Get('hr-policies/:id') async one(@Param('id') id: string, @User() u: AuthUser) {
    this.canSee(u); const p = await this.policy(idParam(id));
    const versions = await this.db.q(`SELECT v.*, cu.email created_by_email, su.email submitted_by_email, du.email decided_by_email,
        (SELECT count(*)::int FROM policy_acks a WHERE a.policy_id=v.policy_id AND a.version=v.version) acked
      FROM policy_versions v LEFT JOIN users cu ON cu.id=v.created_by LEFT JOIN users su ON su.id=v.submitted_by LEFT JOIN users du ON du.id=v.decided_by WHERE v.policy_id=$1 ORDER BY v.version DESC`, [p.id]);
    return { ...p, versions };
  }

  private fields(b: any) {
    const d = pick(b, {
      title: { type: 'string', maxLen: 200 }, body: { type: 'text', maxLen: 60000 }, body_hi: { type: 'text', maxLen: 60000 }, body_gu: { type: 'text', maxLen: 60000 },
      category: { type: 'string', enum: POLICY_CATEGORIES }, kind: { type: 'string', enum: ['rule', 'training', 'safety'] },
      audience: { type: 'string', enum: ['all', 'department', 'site'] }, department_ids: 'int[]', site_ids: 'int[]', restricted_perm: { type: 'string', maxLen: 60 },
      require_ack: 'bool', file_id: 'uuid', effective_date: 'date', review_date: 'date', change_note: { type: 'string', maxLen: 500 },
    });
    if (d.review_date && d.effective_date && d.review_date < d.effective_date) throw new BadRequestException('Review date must be after the effective date');
    return d;
  }

  @Perm('hr.lifecycle') @Post('hr-policies') async create(@Body() b: any, @User() u: AuthUser) {
    const d = this.fields(b); if (!d.title?.trim()) throw new BadRequestException('Title is required');
    if (d.audience === 'department' && !d.department_ids?.length) throw new BadRequestException('Choose at least one department');
    if (d.audience === 'site' && !d.site_ids?.length) throw new BadRequestException('Choose at least one site');
    const p = await this.db.one(`INSERT INTO company_policies(title, body, kind, category, require_ack, is_active, version, created_by) VALUES ($1,'',$2,$3,$4,false,0,$5) RETURNING *`,
      [d.title.trim(), d.kind ?? 'rule', d.category ?? 'general', d.require_ack ?? true, u.userId]);
    await this.saveDraft(p.id, d, u); await this.audit.log(u, 'create', 'company_policies', p.id); return this.one(String(p.id), u);
  }

  /** Edits the open draft, or starts a new draft from the latest version. The live version is never changed by this. */
  @Perm('hr.lifecycle') @Put('hr-policies/:id/draft') async draft(@Param('id') id: string, @Body() b: any, @User() u: AuthUser) {
    const p = await this.policy(idParam(id)); await this.saveDraft(p.id, this.fields(b), u); return this.one(String(p.id), u);
  }
  private async saveDraft(pid: number, d: any, u: AuthUser) {
    const l = await this.latest(pid);
    if (l?.status === 'submitted') throw new ConflictException('This version is waiting for approval. Ask the approver to approve or send it back first.');
    if (l?.status === 'approved') throw new ConflictException('An approved version is waiting for its effective date. Change it after it becomes active.');
    const base = l ?? {};
    const v = { title: d.title ?? base.title ?? 'Untitled', body: d.body ?? base.body ?? '', body_hi: d.body_hi ?? base.body_hi ?? null, body_gu: d.body_gu ?? base.body_gu ?? null,
      category: d.category ?? base.category ?? 'general', kind: d.kind ?? base.kind ?? 'rule', audience: d.audience ?? base.audience ?? 'all',
      department_ids: d.department_ids ?? base.department_ids ?? [], site_ids: d.site_ids ?? base.site_ids ?? [], restricted_perm: d.restricted_perm !== undefined ? (d.restricted_perm || null) : base.restricted_perm ?? null,
      require_ack: d.require_ack ?? base.require_ack ?? true, file_id: d.file_id ?? base.file_id ?? null, effective_date: d.effective_date ?? null, review_date: d.review_date ?? base.review_date ?? null, change_note: d.change_note ?? null };
    if (v.audience === 'department' && !v.department_ids.length) throw new BadRequestException('Choose at least one department');
    if (v.audience === 'site' && !v.site_ids.length) throw new BadRequestException('Choose at least one site');
    const cols = [v.title, v.body, v.body_hi, v.body_gu, v.category, v.kind, v.audience, v.department_ids, v.site_ids, v.restricted_perm, v.require_ack, v.file_id, v.effective_date, v.review_date, v.change_note];
    if (l && ['draft', 'rejected'].includes(l.status)) {
      await this.db.q(`UPDATE policy_versions SET title=$2, body=$3, body_hi=$4, body_gu=$5, category=$6, kind=$7, audience=$8, department_ids=$9, site_ids=$10, restricted_perm=$11, require_ack=$12, file_id=$13,
        effective_date=$14, review_date=$15, change_note=$16, status='draft', reject_reason=NULL WHERE id=$1`, [l.id, ...cols]);
      await this.audit.log(u, 'update', 'policy_versions', l.id);
    } else {
      const r = await this.db.one(`INSERT INTO policy_versions(policy_id, version, title, body, body_hi, body_gu, category, kind, audience, department_ids, site_ids, restricted_perm, require_ack, file_id, effective_date, review_date, change_note, created_by)
        VALUES ($1, COALESCE((SELECT max(version) FROM policy_versions WHERE policy_id=$1),0)+1, $2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17) RETURNING id`, [pid, ...cols, u.userId]);
      await this.audit.log(u, 'create', 'policy_versions', r.id);
    }
  }

  @Perm('hr.lifecycle') @Post('hr-policies/:id/submit') async submit(@Param('id') id: string, @User() u: AuthUser) {
    const p = await this.policy(idParam(id)); const l = await this.latest(p.id);
    if (!l || l.status !== 'draft') throw new ConflictException('There is no draft to send for approval');
    if (!String(l.body ?? '').trim()) throw new BadRequestException('Write the policy text first (English is required; Hindi / Gujarati are optional)');
    await this.db.q(`UPDATE policy_versions SET status='submitted', submitted_by=$2, submitted_at=now() WHERE id=$1`, [l.id, u.userId]);
    const approvers = (await this.db.q(`SELECT DISTINCT u.id FROM users u JOIN roles r ON r.id=u.role_id WHERE u.is_active AND u.id <> $1 AND ('*' = ANY(r.permissions) OR 'policies.approve' = ANY(r.permissions))`, [u.userId])).map((x: any) => x.id);
    await this.notify.send(approvers, `📘 Policy waiting for approval: ${l.title}`, `Version ${l.version}${l.change_note ? ` – ${l.change_note}` : ''}. Open HR → Policies to approve or send back.`, 'policy');
    await this.audit.log(u, 'submit', 'policy_versions', l.id); return this.one(String(p.id), u);
  }

  @Perm('policies.approve') @Post('hr-policies/:id/decide') async decide(@Param('id') id: string, @Body() b: any, @User() u: AuthUser) {
    const d = pick(b, { decision: { type: 'string', required: true, enum: ['approve', 'reject'] }, reason: { type: 'string', maxLen: 500 } });
    const p = await this.policy(idParam(id)); const l = await this.latest(p.id);
    if (!l || l.status !== 'submitted') throw new ConflictException('Nothing is waiting for approval');
    if (l.submitted_by === u.userId) throw new ForbiddenException('You sent this for approval – someone else must approve it');
    if (d.decision === 'reject' && !d.reason?.trim()) throw new BadRequestException('Write why it is sent back');
    await this.db.q(`UPDATE policy_versions SET status=$2, decided_by=$3, decided_at=now(), reject_reason=$4 WHERE id=$1`, [l.id, d.decision === 'approve' ? 'approved' : 'rejected', u.userId, d.reason ?? null]);
    if (l.submitted_by) await this.notify.send([l.submitted_by], d.decision === 'approve' ? `✅ Policy approved: ${l.title}` : `↩️ Policy sent back: ${l.title}`,
      d.decision === 'approve' ? (l.effective_date && l.effective_date > istDate() ? `It becomes active on ${l.effective_date}.` : 'It is now active.') : d.reason, 'policy');
    await this.audit.log(u, d.decision, 'policy_versions', l.id, null, { reason: d.reason ?? null });
    await activateDuePolicies(this.db, this.notify);
    return this.one(String(p.id), u);
  }

  @Post('hr-policies/:id/archive') async archive(@Param('id') id: string, @Body() b: any, @User() u: AuthUser) {
    if (!can(u, 'policies.approve')) throw new ForbiddenException('Only an approver can archive or bring back a policy');
    const d = pick(b, { archived: { type: 'bool', required: true } }); const p = await this.policy(idParam(id));
    if (!d.archived && !(await this.db.one(`SELECT 1 FROM policy_versions WHERE policy_id=$1 AND status IN ('active','superseded')`, [p.id]))) throw new ConflictException('This policy was never approved');
    await this.db.q('UPDATE company_policies SET is_active=$2, archived_at=CASE WHEN $2 THEN NULL ELSE now() END, updated_at=now() WHERE id=$1', [p.id, !d.archived]);
    await this.audit.log(u, d.archived ? 'archive' : 'restore', 'company_policies', p.id); return this.one(String(p.id), u);
  }

  /** Who has / has not read the live version. `format=xlsx` downloads it. */
  @Get('hr-policies/:id/acks') async acks(@Param('id') id: string, @Query('format') format: string, @User() u: AuthUser, @Res({ passthrough: true }) res: any) {
    this.canSee(u); const p = await this.policy(idParam(id));
    const rows = await this.db.q(`SELECT e.id, e.employee_code, e.first_name || ' ' || COALESCE(e.last_name,'') AS name, d.name department, s.name site, a.acked_at
      FROM employees e LEFT JOIN departments d ON d.id=e.department_id LEFT JOIN sites s ON s.id=e.site_id
      LEFT JOIN policy_acks a ON a.policy_id=$4 AND a.employee_id=e.id AND a.version=$5 WHERE ${ACTIVE_EMP} AND ${APPLIES} ORDER BY a.acked_at NULLS FIRST, e.first_name`, [p.audience, p.department_ids, p.site_ids, p.id, p.version]);
    if (format !== 'xlsx') return { policy: { id: p.id, title: p.title, version: p.version }, rows };
    const wb = new ExcelJS.Workbook(); const ws = wb.addWorksheet('Acknowledgements');
    ws.addRow([`${p.title} – version ${p.version}`]).font = { bold: true, size: 13 }; ws.addRow([]);
    const h = ws.addRow(['Code', 'Employee', 'Department', 'Site', 'Read on']); h.font = { bold: true };
    for (const r of rows) ws.addRow([r.employee_code, String(r.name).trim(), r.department ?? '', r.site ?? '', r.acked_at ? new Date(r.acked_at).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' }) : 'Pending']);
    [10, 26, 18, 18, 22].forEach((w, i) => { ws.getColumn(i + 1).width = w; });
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'); res.setHeader('Content-Disposition', `attachment; filename="policy-${p.id}-acknowledgements.xlsx"`);
    return new StreamableFile(Buffer.from(await wb.xlsx.writeBuffer()));
  }

  @Perm('hr.lifecycle') @Post('hr-policies/:id/remind') async remind(@Param('id') id: string, @User() u: AuthUser) {
    const p = await this.policy(idParam(id)); if (!p.is_active || !p.require_ack) throw new ConflictException('This policy is not active or does not need reading confirmation');
    const users = (await this.db.q(`SELECT u.id FROM users u JOIN employees e ON e.id=u.employee_id WHERE u.is_active AND ${ACTIVE_EMP} AND ${APPLIES}
      AND NOT EXISTS (SELECT 1 FROM policy_acks a WHERE a.policy_id=$4 AND a.employee_id=e.id AND a.version=$5)`, [p.audience, p.department_ids, p.site_ids, p.id, p.version])).map((x: any) => x.id);
    await this.notify.send(users, `📘 Please read: ${p.title}`, 'Open the app → Company rules, read it and press "I have read it".', 'policy');
    await this.audit.log(u, 'remind', 'company_policies', p.id, null, { sent_to: users.length }); return { sent_to: users.length };
  }
}
