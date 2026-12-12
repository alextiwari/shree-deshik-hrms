import { BadRequestException, Body, ConflictException, Controller, ForbiddenException, Get, NotFoundException, Param, Patch, Post, Query, Res, StreamableFile, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import ExcelJS from 'exceljs';
import { Db } from '../core/db';
import { Audit } from '../core/audit';
import { Files } from '../core/files';
import { Notify } from '../core/notify';
import { AuthUser, Perm, User, can } from '../core/auth';
import { idParam, pick } from '../core/validate';
import { LoanCore, STAGES, customersOf } from './loan';
import { phone10 } from './crm-lib';

/** Application fields an agent / team member may only ask to change (a Loan Manager approves). */
const APP_MATERIAL: Record<string, string> = { app_no: 'string', applied_amount: 'money', sanctioned_amount: 'money', sanction_date: 'date', rate: 'number', tenure_months: 'int', emi: 'money', status: 'string' };
const FILE_MAPPING: Record<string, string> = { booking_id: 'int', unit_id: 'int', project_id: 'int', loan_required: 'money', customer_name: 'string', phone: 'string', partner_id: 'int' };
const CUSTOMER_FIELDS: Record<string, string> = { co_applicant: 'string', co_applicant_type: 'string' };
const label = (k: string) => STAGES.find(s => s[0] === k)?.[1] ?? k;
const iso = (v: any) => v == null ? null : String(v instanceof Date ? v.toISOString() : v).slice(0, 10);

/** #42 — one connected loan line: partner referral → booking → loan file → agent → bank applications → sanction (verified) → disbursement (reconciled) → commission. */
@Controller()
export class LoanConnectController {
  constructor(private db: Db, private audit: Audit, private files: Files, private notify: Notify, private core: LoanCore) {}
  private team(u: AuthUser) { return can(u, 'loan.manage') || can(u, 'loan.work'); }
  private async managers(except?: number) {
    return (await this.db.q(`SELECT DISTINCT u.id FROM users u JOIN roles r ON r.id=u.role_id WHERE u.is_active AND ($1::int IS NULL OR u.id<>$1) AND ('loan.manage' = ANY(r.permissions) OR '*' = ANY(r.permissions))`, [except ?? null])).map((x: any) => x.id);
  }
  private async agentUser(fileId: number) { return (await this.db.one('SELECT a.user_id FROM loan_files f JOIN loan_agents a ON a.id=f.agent_id WHERE f.id=$1', [fileId]))?.user_id ?? null; }

  // ================================================================ change requests (approval of material changes)
  private clean(spec: Record<string, string>, changes: any) {
    if (!changes || typeof changes !== 'object' || Array.isArray(changes)) throw new BadRequestException('changes must be an object');
    const out: Record<string, any> = {};
    for (const [k, v] of Object.entries(changes)) {
      const t = spec[k]; if (!t) throw new BadRequestException(`"${k}" cannot be changed this way`);
      if (v === null || v === '') { out[k] = null; continue; }
      if (t === 'int') { const n = Number(v); if (!Number.isInteger(n) || n <= 0) throw new BadRequestException(`${k} must be a number`); out[k] = n; }
      else if (t === 'money' || t === 'number') { const n = Number(v); if (!isFinite(n) || n < 0) throw new BadRequestException(`${k} must be a positive amount`); out[k] = n; }
      else if (t === 'date') { const s = String(v).slice(0, 10); if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) throw new BadRequestException(`${k} must be a date`); out[k] = s; }
      else out[k] = String(v).trim().slice(0, 200);
    }
    if (!Object.keys(out).length) throw new BadRequestException('Nothing to change');
    if ('status' in out && !['applied', 'processing', 'query', 'sanctioned', 'rejected', 'withdrawn'].includes(out.status)) throw new BadRequestException('Unknown status');
    if ('phone' in out && out.phone && phone10(out.phone).length !== 10) throw new BadRequestException('Mobile must have 10 digits');
    if ('co_applicant_type' in out && out.co_applicant_type && !['salaried', 'self_employed'].includes(out.co_applicant_type)) throw new BadRequestException('Unknown co-applicant type');
    return out;
  }
  /** Agent, loan team or customer asks; a Loan Manager (not the same person) decides. Nothing changes until then. */
  @Post('loan/files/:id/change-requests') async request(@Param('id') id: string, @Body() b: any, @User() u: AuthUser) {
    const d = pick(b, { kind: { type: 'string', required: true, enum: ['mapping', 'application', 'customer'] }, app_id: 'int', reason: { type: 'text', required: true, maxLen: 500 } });
    let f: any;
    if (d.kind === 'customer') { f = await this.ownFile(u, idParam(id)); }
    else { f = await this.core.file(u, idParam(id), true); }
    const spec = d.kind === 'mapping' ? FILE_MAPPING : d.kind === 'application' ? APP_MATERIAL : CUSTOMER_FIELDS; const changes = this.clean(spec, b?.changes);
    let old: Record<string, any> = {};
    if (d.kind === 'application') {
      const a = d.app_id ? await this.db.one('SELECT * FROM loan_apps WHERE id=$1 AND file_id=$2', [d.app_id, f.id]) : null; if (!a) throw new BadRequestException('Choose the bank application');
      if (changes.status === 'sanctioned' && !(changes.sanctioned_amount ?? a.sanctioned_amount)) throw new BadRequestException('Give the sanctioned amount');
      old = Object.fromEntries(Object.keys(changes).map(k => [k, a[k] instanceof Date ? iso(a[k]) : a[k] ?? null]));
    } else old = Object.fromEntries(Object.keys(changes).map(k => [k, f[k] ?? null]));
    if (await this.db.one(`SELECT 1 FROM loan_change_requests WHERE file_id=$1 AND status='pending' AND kind=$2 AND COALESCE(app_id,0)=COALESCE($3,0) AND changes ?| $4::text[]`, [f.id, d.kind, d.app_id ?? null, Object.keys(changes)]))
      throw new ConflictException('A change of the same item is already waiting for approval');
    const r = await this.db.one(`INSERT INTO loan_change_requests(file_id, app_id, kind, changes, old_values, reason, requested_by) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`, [f.id, d.kind === 'application' ? d.app_id : null, d.kind, changes, old, d.reason, u.userId]);
    await this.db.q('INSERT INTO loan_stage_log(file_id, stage, status, remarks, by_user) VALUES ($1,$2,$3,$4,$5)', [f.id, f.stage, 'started', `Change asked (${d.kind}): ${Object.keys(changes).join(', ')} – ${d.reason}`, u.userId]);
    await this.notify.send(await this.managers(u.userId), '📝 Loan change waiting for approval', `File #${f.id} ${f.customer_name}: ${Object.keys(changes).join(', ')}`, 'loan').catch(() => {});
    await this.audit.log(u, 'loan.change.request', 'loan_file', f.id, old, changes); return r;
  }
  @Get('loan/change-requests') async requests(@Query('status') st: string, @Query('file_id') fileId: string, @User() u: AuthUser) {
    const p: any[] = [['pending', 'approved', 'rejected'].includes(st) ? st : 'pending']; const w = ['cr.status=$1'];
    if (fileId) { const f = await this.core.file(u, idParam(fileId)); p.push(f.id); w.push(`cr.file_id=$${p.length}`); }
    else if (!this.team(u) && !can(u, 'loan.view')) { p.push(u.userId); w.push(`cr.requested_by=$${p.length}`); }
    return this.db.q(`SELECT cr.*, lf.customer_name, pr.name project, x.label unit, ap.bank, ru.email requested_by_email, du.email decided_by_email FROM loan_change_requests cr JOIN loan_files lf ON lf.id=cr.file_id JOIN projects pr ON pr.id=lf.project_id
      LEFT JOIN crm_units x ON x.id=lf.unit_id LEFT JOIN loan_apps ap ON ap.id=cr.app_id LEFT JOIN users ru ON ru.id=cr.requested_by LEFT JOIN users du ON du.id=cr.decided_by WHERE ${w.join(' AND ')} ORDER BY cr.id DESC LIMIT 300`, p);
  }
  @Perm('loan.manage') @Post('loan/change-requests/:id/decide') async decide(@Param('id') id: string, @Body() b: any, @User() u: AuthUser) {
    const d = pick(b, { decision: { type: 'string', required: true, enum: ['approve', 'reject'] }, note: { type: 'string', maxLen: 300 } });
    const cr = await this.db.one('SELECT * FROM loan_change_requests WHERE id=$1', [idParam(id)]); if (!cr) throw new NotFoundException();
    if (cr.status !== 'pending') throw new ConflictException('Already decided'); if (cr.requested_by === u.userId) throw new ForbiddenException('You asked for this change – another manager must approve it');
    if (d.decision === 'reject' && !d.note) throw new BadRequestException('Write why it is rejected');
    await this.db.tx(async c => {
      if (d.decision === 'approve') {
        const ch = cr.changes as Record<string, any>; const keys = Object.keys(ch);
        if (cr.kind === 'application') {
          if (ch.status === 'sanctioned' || ['sanctioned_amount', 'sanction_date', 'rate', 'tenure_months', 'emi'].some(k => k in ch)) { ch.sanction_recorded_by = cr.requested_by; }
          const ks = Object.keys(ch);
          // approved by a manager = verified sanction
          await c.query(`UPDATE loan_apps SET ${ks.map((k, i) => `"${k}"=$${i + 2}`).join(', ')}${'sanction_recorded_by' in ch ? `, sanction_verified_by=${Number(u.userId)}, sanction_verified_at=now()` : ''}, updated_at=now() WHERE id=$1`, [cr.app_id, ...ks.map(k => ch[k])]);
          if (ch.status === 'sanctioned') { await c.query(`UPDATE loan_files SET stage='sanctioned', updated_at=now() WHERE id=$1 AND stage NOT IN ('pre_disbursement','disbursement_requested','partly_disbursed','fully_disbursed')`, [cr.file_id]); }
        } else {
          if ('booking_id' in ch && ch.booking_id) {
            const bk = (await c.query('SELECT b.id, b.unit_id, b.partner_id, x.project_id FROM crm_bookings b JOIN crm_units x ON x.id=b.unit_id WHERE b.id=$1', [ch.booking_id])).rows[0]; if (!bk) throw new BadRequestException('Booking not found');
            if ((await c.query('SELECT 1 FROM loan_files WHERE booking_id=$1 AND id<>$2 AND closed_at IS NULL', [bk.id, cr.file_id])).rowCount) throw new ConflictException('That booking already has an open loan file');
            ch.unit_id = ch.unit_id ?? bk.unit_id; ch.project_id = ch.project_id ?? bk.project_id; if (!('partner_id' in ch)) ch.partner_id = bk.partner_id;
          }
          if (ch.unit_id) { const x = (await c.query('SELECT project_id FROM crm_units WHERE id=$1', [ch.unit_id])).rows[0]; if (!x) throw new BadRequestException('Unit not found'); const cur = (await c.query('SELECT project_id FROM loan_files WHERE id=$1', [cr.file_id])).rows[0]; if (x.project_id !== (ch.project_id ?? cur.project_id)) throw new BadRequestException('The unit is not in that project'); }
          if (ch.phone) ch.phone = phone10(ch.phone);
          const ks = Object.keys(ch);
          await c.query(`UPDATE loan_files SET ${ks.map((k, i) => `"${k}"=$${i + 2}`).join(', ')}, updated_at=now() WHERE id=$1`, [cr.file_id, ...ks.map(k => ch[k])]);
        }
        void keys;
      }
      await c.query('UPDATE loan_change_requests SET status=$2, decided_by=$3, decided_at=now(), decision_note=$4 WHERE id=$1', [cr.id, d.decision === 'approve' ? 'approved' : 'rejected', u.userId, d.note ?? null]);
      await c.query('INSERT INTO loan_stage_log(file_id, stage, status, remarks, by_user) SELECT id, stage, $2, $3, $4 FROM loan_files WHERE id=$1', [cr.file_id, 'completed', `Change ${d.decision === 'approve' ? 'approved' : 'rejected'}: ${Object.keys(cr.changes).join(', ')}${d.note ? ' – ' + d.note : ''}`, u.userId]);
    });
    if (cr.requested_by) await this.notify.send([cr.requested_by], d.decision === 'approve' ? '✅ Loan change approved' : '↩️ Loan change rejected', `File #${cr.file_id}: ${Object.keys(cr.changes).join(', ')}${d.note ? ' – ' + d.note : ''}`, 'loan').catch(() => {});
    await this.audit.log(u, `loan.change.${d.decision}`, 'loan_file', cr.file_id, cr.old_values, cr.changes); return { ok: true };
  }

  /** A sanction entered by one person is checked by a Loan Manager (another person) before it counts as final. */
  @Perm('loan.manage') @Post('loan/apps/:id/verify-sanction') async verify(@Param('id') id: string, @User() u: AuthUser) {
    const a = await this.db.one('SELECT * FROM loan_apps WHERE id=$1', [idParam(id)]); if (!a) throw new NotFoundException();
    if (a.status !== 'sanctioned') throw new ConflictException('This application is not sanctioned'); if (a.sanction_verified_at) throw new ConflictException('Already verified');
    if (a.sanction_recorded_by === u.userId) throw new ForbiddenException('You entered this sanction – another manager must verify it');
    await this.db.q('UPDATE loan_apps SET sanction_verified_by=$2, sanction_verified_at=now() WHERE id=$1', [a.id, u.userId]);
    await this.db.q('INSERT INTO loan_stage_log(file_id, stage, status, remarks, by_user) SELECT id, stage, $2, $3, $4 FROM loan_files WHERE id=$1', [a.file_id, 'completed', `Sanction verified: ${a.bank} ₹${Number(a.sanctioned_amount).toLocaleString('en-IN')}`, u.userId]);
    const ag = await this.agentUser(a.file_id); await this.notify.send([...(await customersOf(this.db, a.file_id)), ...(ag ? [ag] : [])], '🎉 Home loan sanctioned', `${a.bank} – ₹${Number(a.sanctioned_amount).toLocaleString('en-IN')}`, 'loan').catch(() => {});
    await this.audit.log(u, 'loan.sanction.verify', 'loan_app', a.id); return { ok: true };
  }

  // ================================================================ customer (own loan only)
  private async phoneOf(u: AuthUser) { const r = await this.db.one('SELECT login_phone FROM users WHERE id=$1', [u.userId]); if (!r?.login_phone) throw new ForbiddenException('This login has no mobile number'); return r.login_phone; }
  private async ownFile(u: AuthUser, id: number) {
    if (!can(u, 'customer.portal')) throw new ForbiddenException();
    const f = await this.db.one(`SELECT * FROM loan_files WHERE id=$1 AND right(regexp_replace(phone,'\\D','','g'),10)=$2`, [id, await this.phoneOf(u)]);
    if (!f) throw new ForbiddenException('Not your loan file'); return f;
  }
  @Perm('customer.portal') @Get('customer/loans') async myLoans(@User() u: AuthUser) {
    const ph = await this.phoneOf(u);
    const files = await this.db.q(`SELECT lf.id, lf.stage, lf.customer_name, lf.email, lf.customer_type, lf.co_applicant, lf.co_applicant_type, lf.loan_required::float, lf.consent_at, lf.next_action, pr.name project, x.label unit, a.name agent, a.phone agent_phone
      FROM loan_files lf JOIN projects pr ON pr.id=lf.project_id LEFT JOIN crm_units x ON x.id=lf.unit_id LEFT JOIN loan_agents a ON a.id=lf.agent_id WHERE right(regexp_replace(lf.phone,'\\D','','g'),10)=$1 ORDER BY lf.id DESC`, [ph]);
    for (const f of files) {
      f.stage_label = label(f.stage);
      f.docs = await this.db.q(`SELECT d.id, d.applicant, d.name, d.status, CASE WHEN d.status IN ('rejected','reupload') THEN d.note END note, d.version FROM loan_docs d WHERE d.file_id=$1 AND d.applicant<>'project' ORDER BY d.applicant, d.id`, [f.id]);
      f.banks = await this.db.q(`SELECT ap.id, ap.bank, ap.status, CASE WHEN ap.sanction_verified_at IS NOT NULL THEN ap.sanctioned_amount::float END sanctioned_amount, ap.applied_on FROM loan_apps ap WHERE ap.file_id=$1 AND ap.status<>'withdrawn' ORDER BY ap.id`, [f.id]);
      f.queries = await this.db.q(`SELECT q.id, ap.bank, q.query, q.raised_on, q.resolved_on FROM loan_queries q JOIN loan_apps ap ON ap.id=q.app_id WHERE ap.file_id=$1 ORDER BY q.resolved_on NULLS FIRST, q.id DESC`, [f.id]);
      f.pending = f.docs.filter((d: any) => !['approved', 'na', 'uploaded', 'under_verification'].includes(d.status)).length;
      f.changes = await this.db.q(`SELECT id, changes, status, decision_note, requested_at FROM loan_change_requests WHERE file_id=$1 AND kind='customer' ORDER BY id DESC LIMIT 10`, [f.id]);
    }
    return { files };
  }
  /** Customer uploads / re-uploads a document of his own file (new version; the loan team verifies it). */
  @Perm('customer.portal') @Post('customer/loans/docs/:id/upload') @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 15 << 20 } }))
  async myUpload(@Param('id') id: string, @UploadedFile() file: any, @User() u: AuthUser) {
    const doc = await this.db.one('SELECT * FROM loan_docs WHERE id=$1', [idParam(id)]); if (!doc) throw new NotFoundException('Document not found');
    const f = await this.ownFile(u, doc.file_id); if (doc.applicant === 'project') throw new ForbiddenException('Project documents are added by the company');
    if (['approved', 'na'].includes(doc.status)) throw new ConflictException('This document is already approved');
    const saved = await this.files.save(file, 'loan', null, u);
    const r = await this.db.tx(async c => {
      const v = doc.version + 1; await c.query('INSERT INTO loan_doc_versions(doc_id, file, version, uploaded_by, by_customer) VALUES ($1,$2,$3,$4,true)', [doc.id, saved.id, v, u.userId]);
      return (await c.query(`UPDATE loan_docs SET current_file=$2, version=$3, status='uploaded', updated_by=$4, updated_at=now() WHERE id=$1 RETURNING id, name, status, version`, [doc.id, saved.id, v, u.userId])).rows[0];
    });
    const ag = await this.agentUser(f.id);
    await this.notify.send([...(ag ? [ag] : []), ...(await this.db.q(`SELECT DISTINCT u.id FROM users u JOIN roles r ON r.id=u.role_id WHERE u.is_active AND ('loan.work' = ANY(r.permissions) OR 'loan.manage' = ANY(r.permissions))`)).map((x: any) => x.id)],
      '📎 Customer uploaded a loan document', `File #${f.id} ${f.customer_name}: ${doc.name}`, 'loan').catch(() => {});
    await this.audit.log(u, 'loan.doc.customer_upload', 'loan_doc', doc.id, null, { version: r.version, name: doc.name }); return r;
  }
  /** Customer: email directly; co-applicant details go to the loan team for approval. */
  @Perm('customer.portal') @Patch('customer/loans/:id') async myDetails(@Param('id') id: string, @Body() b: any, @User() u: AuthUser) {
    const f = await this.ownFile(u, idParam(id)); const d = pick(b, { email: 'email', consent: 'bool' }, true);
    if (!Object.keys(d).length) throw new BadRequestException('Nothing to change');
    if (d.email !== undefined) await this.db.q('UPDATE loan_files SET email=$2, updated_at=now() WHERE id=$1', [f.id, d.email || null]);
    if (d.consent) await this.db.q('UPDATE loan_files SET consent_at=COALESCE(consent_at, now()), updated_at=now() WHERE id=$1', [f.id]);
    await this.audit.log(u, 'loan.customer.update', 'loan_file', f.id, null, d); return { ok: true };
  }

  // ================================================================ channel partner (own referrals only, limited view)
  @Perm('partner.portal') @Get('partner/loans') async partnerLoans(@User() u: AuthUser) {
    const p = await this.db.one('SELECT p.* FROM crm_partners p JOIN users us ON us.crm_partner_id=p.id WHERE us.id=$1', [u.userId]); if (!p) throw new ForbiddenException('No channel partner profile');
    const rows = await this.db.q(`SELECT lf.id, lf.stage, lf.customer_name, pr.name project, x.label unit, a.name agent, a.phone agent_phone,
        (SELECT count(*)::int FROM loan_apps ap WHERE ap.file_id=lf.id AND ap.status<>'withdrawn') banks,
        EXISTS (SELECT 1 FROM loan_apps ap WHERE ap.file_id=lf.id AND ap.status='sanctioned' AND ap.sanction_verified_at IS NOT NULL) sanctioned,
        (SELECT count(*)::int FROM loan_docs d WHERE d.file_id=lf.id AND d.applicant<>'project' AND d.status NOT IN ('approved','na')) docs_pending
      FROM loan_files lf JOIN projects pr ON pr.id=lf.project_id LEFT JOIN crm_units x ON x.id=lf.unit_id LEFT JOIN loan_agents a ON a.id=lf.agent_id
      WHERE lf.partner_id=$1 OR lf.booking_id IN (SELECT id FROM crm_bookings WHERE partner_id=$1) ORDER BY lf.id DESC`, [p.id]);
    for (const r of rows) r.stage_label = label(r.stage);
    return { files: rows };
  }

  // ================================================================ reports (bank-wise, pending docs, queries, follow-ups, agents, disbursements, partner commission)
  private async reportData(q: any) {
    const p: any[] = []; const w: string[] = ['TRUE'];
    if (q.project_id) { p.push(idParam(q.project_id)); w.push(`lf.project_id=$${p.length}`); }
    if (q.agent_id) { p.push(idParam(q.agent_id)); w.push(`lf.agent_id=$${p.length}`); }
    if (q.partner_id) { p.push(idParam(q.partner_id)); w.push(`lf.partner_id=$${p.length}`); }
    const W = w.join(' AND ');
    const banks = await this.db.q(`SELECT ap.bank, count(*)::int applications, count(*) FILTER (WHERE ap.status='sanctioned')::int sanctioned, count(*) FILTER (WHERE ap.status='sanctioned' AND ap.sanction_verified_at IS NULL)::int unverified,
        count(*) FILTER (WHERE ap.status='rejected')::int rejected, count(*) FILTER (WHERE ap.status='query')::int open_query, COALESCE(sum(ap.applied_amount),0)::float applied, COALESCE(sum(ap.sanctioned_amount) FILTER (WHERE ap.status='sanctioned'),0)::float sanctioned_amount,
        COALESCE((SELECT sum(d.disbursed_amount) FROM loan_disbursements d JOIN loan_apps a2 ON a2.id=d.app_id JOIN loan_files f2 ON f2.id=a2.file_id WHERE a2.bank=ap.bank AND d.reconciled AND ${W.replace(/lf\./g, 'f2.')}),0)::float disbursed
      FROM loan_apps ap JOIN loan_files lf ON lf.id=ap.file_id WHERE ${W} GROUP BY ap.bank ORDER BY applications DESC`, p);
    const pendingDocs = await this.db.q(`SELECT lf.id file_id, lf.customer_name, pr.name project, x.label unit, a.name agent, d.applicant, d.name document, d.status FROM loan_docs d JOIN loan_files lf ON lf.id=d.file_id JOIN projects pr ON pr.id=lf.project_id
      LEFT JOIN crm_units x ON x.id=lf.unit_id LEFT JOIN loan_agents a ON a.id=lf.agent_id WHERE ${W} AND lf.closed_at IS NULL AND d.applicant<>'project' AND d.status NOT IN ('approved','na') ORDER BY pr.name, x.label, d.id`, p);
    const queries = await this.db.q(`SELECT q.id, lf.id file_id, lf.customer_name, ap.bank, q.query, q.raised_on, (now() AT TIME ZONE 'Asia/Kolkata')::date - q.raised_on days_open, a.name agent FROM loan_queries q JOIN loan_apps ap ON ap.id=q.app_id JOIN loan_files lf ON lf.id=ap.file_id
      LEFT JOIN loan_agents a ON a.id=lf.agent_id WHERE ${W} AND q.resolved_on IS NULL ORDER BY q.raised_on`, p);
    const followups = await this.db.q(`SELECT lf.id file_id, lf.customer_name, pr.name project, x.label unit, a.name agent, lf.next_action, lf.next_followup_at FROM loan_files lf JOIN projects pr ON pr.id=lf.project_id LEFT JOIN crm_units x ON x.id=lf.unit_id
      LEFT JOIN loan_agents a ON a.id=lf.agent_id WHERE ${W} AND lf.closed_at IS NULL AND lf.next_followup_at < now() ORDER BY lf.next_followup_at`, p);
    const agents = await this.db.q(`SELECT a.id, a.name, a.kind, count(lf.id) FILTER (WHERE lf.closed_at IS NULL)::int open_files, count(lf.id) FILTER (WHERE lf.stage='fully_disbursed')::int disbursed,
        count(lf.id) FILTER (WHERE lf.closed_at IS NULL AND lf.next_followup_at < now())::int overdue, (SELECT count(*)::int FROM loan_docs d JOIN loan_files f3 ON f3.id=d.file_id WHERE f3.agent_id=a.id AND f3.closed_at IS NULL AND d.applicant<>'project' AND d.status NOT IN ('approved','na')) docs_pending
      FROM loan_agents a LEFT JOIN loan_files lf ON lf.agent_id=a.id AND ${W} WHERE a.is_active GROUP BY a.id ORDER BY open_files DESC`, p);
    const pipeline = await this.db.q(`SELECT lf.stage, count(*)::int files, COALESCE(sum(lf.loan_required),0)::float required FROM loan_files lf WHERE ${W} GROUP BY lf.stage`, p);
    for (const r of pipeline) r.label = label(r.stage);
    pipeline.sort((a: any, b: any) => STAGES.findIndex(s => s[0] === a.stage) - STAGES.findIndex(s => s[0] === b.stage));
    const disbursements = await this.db.q(`SELECT d.id, lf.id file_id, lf.customer_name, ap.bank, d.disbursed_amount::float amount, d.disbursed_on, d.utr, d.reconciled, d.reconciled_at, ru.email reconciled_by FROM loan_disbursements d JOIN loan_apps ap ON ap.id=d.app_id JOIN loan_files lf ON lf.id=ap.file_id
      LEFT JOIN users ru ON ru.id=d.reconciled_by WHERE ${W} ORDER BY d.disbursed_on DESC NULLS LAST, d.id DESC LIMIT 1000`, p);
    const partners = await this.db.q(`SELECT * FROM (SELECT cp.id, cp.name, cp.commission_pct::float,
        (SELECT count(*)::int FROM crm_bookings b WHERE b.partner_id=cp.id AND b.status='active') bookings,
        (SELECT count(*)::int FROM loan_files lf WHERE lf.partner_id=cp.id) loan_files,
        (SELECT COALESCE(sum(b.price-b.discount),0)::float FROM crm_bookings b WHERE b.partner_id=cp.id AND b.status='active') sale_value,
        (SELECT COALESCE(sum(o.amount),0)::float FROM crm_partner_payouts o WHERE o.partner_id=cp.id) commission_paid
      FROM crm_partners cp ${q.partner_id ? 'WHERE cp.id=$1' : ''}) t WHERE t.bookings > 0 OR t.loan_files > 0 ORDER BY t.sale_value DESC`, q.partner_id ? [idParam(q.partner_id)] : []);
    for (const r of partners) r.commission_earned = Math.round(r.sale_value * (r.commission_pct ?? 0) / 100);
    for (const r of partners) r.commission_pending = Math.max(0, r.commission_earned - r.commission_paid);
    return { banks, pending_docs: pendingDocs, queries, followups, agents, pipeline, disbursements, partners };
  }
  @Perm('loan.manage', 'loan.work', 'loan.view', 'payments.record') @Get('loan/pipeline-report') async pipeline(@Query() q: any, @User() u: AuthUser, @Res({ passthrough: true }) res: any) {
    const data = await this.reportData(q);
    if (q.format !== 'xlsx') return data;
    const wb = new ExcelJS.Workbook();
    const sheet = (name: string, head: [string, string][], rows: any[]) => { const ws = wb.addWorksheet(name); const h = ws.addRow(head.map(x => x[1])); h.font = { bold: true, color: { argb: 'FFFFFFFF' } }; h.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF14264B' } };
      for (const r of rows) ws.addRow(head.map(([k]) => { const v = r[k]; return v instanceof Date ? v.toISOString().slice(0, 10) : v ?? ''; })); ws.columns.forEach(c => { c.width = 18; }); ws.views = [{ state: 'frozen', ySplit: 1 }]; };
    sheet('Bank-wise', [['bank', 'Bank'], ['applications', 'Applications'], ['sanctioned', 'Sanctioned'], ['unverified', 'Sanction not verified'], ['rejected', 'Rejected'], ['open_query', 'Open query'], ['applied', 'Applied ₹'], ['sanctioned_amount', 'Sanctioned ₹'], ['disbursed', 'Disbursed (reconciled) ₹']], data.banks);
    sheet('Pipeline', [['label', 'Stage'], ['files', 'Files'], ['required', 'Loan required ₹']], data.pipeline);
    sheet('Pending documents', [['file_id', 'File'], ['customer_name', 'Customer'], ['project', 'Project'], ['unit', 'Unit'], ['agent', 'Agent'], ['applicant', 'Applicant'], ['document', 'Document'], ['status', 'Status']], data.pending_docs);
    sheet('Open queries', [['file_id', 'File'], ['customer_name', 'Customer'], ['bank', 'Bank'], ['query', 'Query'], ['raised_on', 'Raised on'], ['days_open', 'Days open'], ['agent', 'Agent']], data.queries);
    sheet('Overdue follow-ups', [['file_id', 'File'], ['customer_name', 'Customer'], ['project', 'Project'], ['unit', 'Unit'], ['agent', 'Agent'], ['next_action', 'Next action'], ['next_followup_at', 'Follow-up was due']], data.followups);
    sheet('Agent workload', [['name', 'Agent'], ['kind', 'Type'], ['open_files', 'Open files'], ['docs_pending', 'Documents pending'], ['overdue', 'Overdue follow-ups'], ['disbursed', 'Fully disbursed']], data.agents);
    sheet('Disbursements', [['file_id', 'File'], ['customer_name', 'Customer'], ['bank', 'Bank'], ['amount', 'Amount ₹'], ['disbursed_on', 'Date'], ['utr', 'UTR'], ['reconciled', 'Reconciled'], ['reconciled_by', 'Reconciled by']], data.disbursements);
    sheet('Partner commission', [['name', 'Channel partner'], ['bookings', 'Bookings'], ['loan_files', 'Loan files'], ['sale_value', 'Sale value ₹'], ['commission_pct', 'Commission %'], ['commission_earned', 'Earned ₹'], ['commission_paid', 'Paid ₹'], ['commission_pending', 'Pending ₹']], data.partners);
    await this.audit.log(u, 'loan.pipeline.export', 'loan_files', null, null, q);
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'); res.setHeader('Content-Disposition', 'attachment; filename="loan-pipeline-report.xlsx"');
    return new StreamableFile(Buffer.from(await wb.xlsx.writeBuffer()));
  }
}
