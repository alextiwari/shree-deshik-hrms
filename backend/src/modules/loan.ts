import { BadRequestException, Body, ConflictException, Controller, ForbiddenException, Get, Injectable, Logger, NotFoundException, OnModuleDestroy, OnModuleInit, Param, Patch, Post, Query, Res, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import ExcelJS from 'exceljs';
import { Db, Q } from '../core/db';
import { Audit } from '../core/audit';
import { Files } from '../core/files';
import { Notify } from '../core/notify';
import { AuthUser, Perm, User, can } from '../core/auth';
import { idParam, pick } from '../core/validate';
import { ensureOutsideLogin, phone10 } from './crm-lib';
import { validatePassword } from './auth';
import { config } from '../core/config';

/**
 * Home-loan agent monitoring & disbursement.
 *  • Loan manager / internal team / read-only (director, auditor, accounts) see every file; an external or internal AGENT sees only files assigned to him.
 *  • Each file = one customer + one unit (usually from a booking). Document checklist by customer type (+ co-applicant), versioned uploads.
 *  • 19 workflow stages with a history row for every change (date, who, remarks, evidence, next action).
 *  • Bank applications (many per file) with queries, legal / technical, sanction; disbursements (part / full) – a file is "fully disbursed" only after reconciliation.
 *  • Daily report per active file (or a reason for no activity) – reports cannot be changed, only corrected by a new report.
 */
export const STAGES: [string, string][] = [
  ['agent_assigned', 'Agent assigned'], ['customer_contacted', 'Customer contacted'], ['customer_visit', 'Customer visit'], ['docs_pending', 'Documents pending'], ['docs_collected', 'Documents collected'],
  ['doc_verification', 'Document verification'], ['file_ready', 'File ready'], ['bank_applied', 'Bank application submitted'], ['bank_processing', 'Bank processing'], ['bank_query', 'Bank query'],
  ['legal_verification', 'Legal verification'], ['technical_verification', 'Technical verification'], ['sanctioned', 'Loan sanctioned'], ['pre_disbursement', 'Pre-disbursement pending'],
  ['disbursement_requested', 'Disbursement requested'], ['partly_disbursed', 'Partially disbursed'], ['fully_disbursed', 'Fully disbursed'], ['rejected', 'Rejected / cancelled'], ['closed', 'Closed'],
];
const STAGE_KEYS = STAGES.map(s => s[0]);
/** Stages an agent may set himself (sanction / disbursement / closing are set by the loan team). */
const AGENT_STAGES = STAGE_KEYS.slice(0, STAGE_KEYS.indexOf('technical_verification') + 1);
export const DOCS: Record<string, string[]> = {
  salaried: ['Aadhaar', 'PAN', 'Photograph', 'Salary slips (3–6 months)', 'Bank statements (6 months)', 'Form 16', 'ITR (if applicable)', 'Employment proof', 'Existing loan details'],
  self_employed: ['Aadhaar', 'PAN', 'Photograph', 'Business proof', 'ITR (2–3 years)', 'Balance sheet', 'Profit & loss', 'Bank statements (12 months)', 'GST returns (if applicable)', 'Existing loan details'],
  project: ['Agreement for sale / allotment letter', 'Booking receipt / own contribution proof', 'Project legal documents (title, NA, approvals)', 'Technical documents (plan, valuation)'],
};
const DOC_ST = ['not_received', 'received', 'uploaded', 'under_verification', 'approved', 'rejected', 'reupload', 'na'];
const DONE_DOC = ['approved', 'na'];
const today = `(now() AT TIME ZONE 'Asia/Kolkata')::date`;
const r2 = (n: number) => Math.round(n * 100) / 100;
/** Buyer logins (by mobile) of a loan file – for notices only, never for access. */
export async function customersOf(db: Db, fileId: number): Promise<number[]> {
  return (await db.q(`SELECT u.id FROM loan_files lf JOIN users u ON u.login_phone=right(regexp_replace(lf.phone,'\\D','','g'),10) JOIN roles r ON r.id=u.role_id WHERE lf.id=$1 AND r.key='customer' AND u.is_active`, [fileId])).map((x: any) => x.id);
}

@Injectable()
export class LoanCore {
  constructor(private db: Db) {}
  staff(u: AuthUser) { return can(u, 'loan.manage') || can(u, 'loan.work') || can(u, 'loan.view'); }
  async agentOf(u: AuthUser) { return this.db.one('SELECT * FROM loan_agents WHERE user_id=$1 AND is_active', [u.userId]); }
  /** The file, if this person may see it. */
  async file(u: AuthUser, id: number, write = false) {
    const f = await this.db.one('SELECT * FROM loan_files WHERE id=$1', [id]); if (!f) throw new NotFoundException('Loan file not found');
    if (can(u, 'loan.manage') || can(u, 'loan.work')) return f;
    if (!write && can(u, 'loan.view')) return f;
    const a = await this.agentOf(u);
    if (a && f.agent_id === a.id && !f.closed_at && (!f.assigned_to || String(f.assigned_to instanceof Date ? f.assigned_to.toISOString() : f.assigned_to).slice(0, 10) >= new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10))) return f;
    throw new ForbiddenException('This loan file is not assigned to you');
  }
  async seedDocs(c: Q, fileId: number, type: string, coType: string | null) {
    const rows: [string, string][] = [...DOCS[type].map(n => ['main', n] as [string, string]), ...(coType ? DOCS[coType].map(n => ['co', n] as [string, string]) : []), ...DOCS.project.map(n => ['project', n] as [string, string])];
    for (const [ap, n] of rows) await c.query('INSERT INTO loan_docs(file_id, applicant, name) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING', [fileId, ap, n]);
  }
}

const FILE_LIST = `SELECT lf.*, lf.loan_required::float, p.name project, x.label unit, a.name agent, a.kind agent_kind, cp.name partner,
    (SELECT count(*)::int FROM loan_change_requests cr WHERE cr.file_id=lf.id AND cr.status='pending') changes_pending,
    (SELECT count(*)::int FROM loan_apps ap WHERE ap.file_id=lf.id AND ap.status='sanctioned' AND ap.sanction_verified_at IS NULL) sanctions_unverified,
    (SELECT count(*)::int FROM loan_docs d WHERE d.file_id=lf.id AND d.applicant<>'project' AND d.status NOT IN ('approved','na')) docs_pending,
    (SELECT count(*)::int FROM loan_docs d WHERE d.file_id=lf.id AND d.applicant<>'project') docs_total,
    (SELECT max(r.report_date) FROM loan_reports r WHERE r.file_id=lf.id) last_report,
    EXISTS (SELECT 1 FROM loan_reports r WHERE r.file_id=lf.id AND r.report_date=${today}) reported_today,
    (SELECT string_agg(DISTINCT ap.bank, ', ') FROM loan_apps ap WHERE ap.file_id=lf.id AND ap.status<>'withdrawn') banks,
    (SELECT COALESCE(sum(ap.sanctioned_amount),0)::float FROM loan_apps ap WHERE ap.file_id=lf.id AND ap.status='sanctioned') sanctioned,
    (SELECT COALESCE(sum(d.disbursed_amount),0)::float FROM loan_disbursements d JOIN loan_apps ap ON ap.id=d.app_id WHERE ap.file_id=lf.id) disbursed,
    (SELECT count(*)::int FROM loan_queries q JOIN loan_apps ap ON ap.id=q.app_id WHERE ap.file_id=lf.id AND q.resolved_on IS NULL) open_queries
  FROM loan_files lf JOIN projects p ON p.id=lf.project_id LEFT JOIN crm_units x ON x.id=lf.unit_id LEFT JOIN loan_agents a ON a.id=lf.agent_id LEFT JOIN crm_partners cp ON cp.id=lf.partner_id`;

@Controller()
export class LoanController {
  constructor(private db: Db, private audit: Audit, private files: Files, private notify: Notify, private core: LoanCore) {}

  @Get('loan/meta') meta(@User() u: AuthUser) {
    return { stages: STAGES, agent_stages: AGENT_STAGES, docs: DOCS, doc_status: DOC_ST, me: { manage: can(u, 'loan.manage'), work: can(u, 'loan.manage') || can(u, 'loan.work'), view: this.core.staff(u), agent: can(u, 'loan.agent') } };
  }

  /* ------------------------------------------------------------------ agents */
  @Perm('loan.manage', 'loan.view') @Get('loan/agents') async agents() {
    return this.db.q(`SELECT a.*, a.commission_value::float, u.last_login_at, u.is_active login_active, u.login_phone,
        (SELECT count(*)::int FROM loan_files f WHERE f.agent_id=a.id AND f.closed_at IS NULL) files,
        (SELECT count(*)::int FROM loan_files f WHERE f.agent_id=a.id AND f.closed_at IS NULL AND EXISTS (SELECT 1 FROM loan_reports r WHERE r.file_id=f.id AND r.report_date=${today})) reported_today,
        (SELECT count(*)::int FROM loan_files f WHERE f.agent_id=a.id AND f.stage IN ('sanctioned','pre_disbursement','disbursement_requested','partly_disbursed','fully_disbursed')) sanctioned,
        (SELECT count(*)::int FROM loan_files f WHERE f.agent_id=a.id AND f.stage='fully_disbursed') disbursed_files,
        (SELECT COALESCE(sum(d.disbursed_amount),0)::float FROM loan_disbursements d JOIN loan_apps ap ON ap.id=d.app_id JOIN loan_files f ON f.id=ap.file_id WHERE f.agent_id=a.id AND d.reconciled) disbursed_amount,
        (SELECT COALESCE(sum(amount),0)::float FROM loan_commission_payouts WHERE agent_id=a.id) paid
      FROM loan_agents a LEFT JOIN users u ON u.id=a.user_id ORDER BY a.is_active DESC, a.name`).then(rs => rs.map((a: any) => {
      const earned = a.commission_kind === 'pct' ? r2(a.disbursed_amount * a.commission_value / 100) : r2(a.disbursed_files * a.commission_value);
      return { ...a, commission_earned: earned, commission_due: r2(earned - a.paid) };
    }));
  }
  @Perm('loan.manage') @Post('loan/agents') async addAgent(@Body() b: any, @User() u: AuthUser) {
    const d = pick(b, { name: { type: 'string', required: true, maxLen: 100 }, phone: { type: 'string', required: true }, email: 'email', firm: { type: 'string', maxLen: 120 }, kind: { type: 'string', enum: ['external', 'internal'] },
      commission_kind: { type: 'string', enum: ['pct', 'fixed'] }, commission_value: { type: 'money', min: 0 }, report_by: 'time' });
    const p = phone10(d.phone); if (p.length !== 10) throw new BadRequestException('Mobile number must have 10 digits');
    if (await this.db.one(`SELECT 1 FROM loan_agents WHERE right(regexp_replace(phone, '\\D', '', 'g'), 10)=$1`, [p])) throw new ConflictException('An agent with this mobile already exists');
    if (d.commission_kind !== 'fixed' && (d.commission_value ?? 0) > 5) throw new BadRequestException('Commission % looks too high (max 5%)');
    let userId: number | null = null;
    if (d.kind === 'internal') { const e = await this.db.one(`SELECT u.id FROM users u JOIN employees e ON e.id=u.employee_id WHERE right(regexp_replace(COALESCE(e.phone,''),'\\D','','g'),10)=$1 AND u.is_active`, [p]); if (!e) throw new BadRequestException('No employee login with this mobile – add the employee first, or choose External'); userId = e.id; }
    const r = await this.db.one(`INSERT INTO loan_agents(name, phone, email, firm, kind, commission_kind, commission_value, report_by, user_id) VALUES ($1,$2,$3,$4,$5,$6,$7,COALESCE($8::time,'20:00'),$9) RETURNING *`,
      [d.name, p, d.email ?? null, d.firm ?? null, d.kind ?? 'external', d.commission_kind ?? 'pct', d.commission_value ?? 0, d.report_by ?? null, userId]);
    await this.audit.log(u, 'loan.agent.create', 'loan_agent', r.id, null, { name: d.name, kind: r.kind }); return r;
  }
  @Perm('loan.manage') @Patch('loan/agents/:id') async updAgent(@Param('id') id: string, @Body() b: any, @User() u: AuthUser) {
    const d = pick(b, { name: { type: 'string', maxLen: 100 }, email: 'email', firm: { type: 'string', maxLen: 120 }, commission_kind: { type: 'string', enum: ['pct', 'fixed'] }, commission_value: { type: 'money', min: 0 }, report_by: 'time', is_active: 'bool' }, true);
    const k = Object.keys(d); if (!k.length) throw new BadRequestException('Nothing to change');
    const r = await this.db.one(`UPDATE loan_agents SET ${k.map((x, i) => `${x}=$${i + 2}`).join(', ')} WHERE id=$1 RETURNING *`, [idParam(id), ...k.map(x => (d as any)[x])]); if (!r) throw new NotFoundException('Agent not found');
    if (d.is_active === false && r.user_id && r.kind === 'external') await this.db.q('UPDATE users SET is_active=false WHERE id=$1', [r.user_id]);
    await this.audit.log(u, 'loan.agent.update', 'loan_agent', r.id, null, d); return r;
  }
  /** Invitation: mobile-number login (temporary password, shown once) to send on the agent's own WhatsApp. */
  @Perm('loan.manage') @Post('loan/agents/:id/invite') async invite(@Param('id') id: string, @Body() b: any, @User() u: AuthUser) {
    const a = await this.db.one('SELECT * FROM loan_agents WHERE id=$1', [idParam(id)]); if (!a) throw new NotFoundException('Agent not found');
    if (a.kind === 'internal') throw new BadRequestException('Internal agents use their employee login');
    const pw = typeof b?.password === 'string' && b.password ? String(b.password) : undefined; if (pw) validatePassword(pw);
    const r = await this.db.tx(async c => { const lg = await ensureOutsideLogin(c, { phone: a.phone, role: 'loan_agent', reset: !!b?.reset, password: pw, mustChange: b?.must_change === true }); await c.query('UPDATE loan_agents SET user_id=$2, is_active=true WHERE id=$1', [a.id, lg.user_id]); await c.query('UPDATE users SET is_active=true WHERE id=$1', [lg.user_id]); return lg; });
    await this.audit.log(u, 'loan.agent.invite', 'loan_agent', a.id, null, { created: r.created, reset: !!r.temporary_password });
    const site = config.publicBaseUrl || 'https://sdihrms.com'; const link = `${site}/login/?u=${r.login}`;
    const text = r.temporary_password ? `Namaste ${String(a.name).split(' ')[0]} ji, Shree Deshik Infra – Home loan agent login\nLink: ${link}\nLogin (mobile): ${r.login}\nPassword: ${r.temporary_password}\nAfter login you can change the password (top right → Change password). Same login works in the SDI HRMS app.` : null;
    return { ...r, link, whatsapp_text: text };
  }
  @Perm('loan.manage') @Post('loan/agents/:id/revoke') async revoke(@Param('id') id: string, @User() u: AuthUser) {
    const a = await this.db.one('UPDATE loan_agents SET is_active=false WHERE id=$1 RETURNING *', [idParam(id)]); if (!a) throw new NotFoundException('Agent not found');
    if (a.user_id && a.kind === 'external') await this.db.q('UPDATE users SET is_active=false WHERE id=$1', [a.user_id]);
    await this.audit.log(u, 'loan.agent.revoke', 'loan_agent', a.id); return { ok: true };
  }
  @Perm('loan.manage') @Post('loan/agents/:id/payouts') async payout(@Param('id') id: string, @Body() b: any, @User() u: AuthUser) {
    const d = pick(b, { amount: { type: 'money', required: true, min: 1 }, paid_on: { type: 'date', required: true }, reference: 'string', note: 'text' });
    const a = await this.db.one('SELECT id FROM loan_agents WHERE id=$1', [idParam(id)]); if (!a) throw new NotFoundException('Agent not found');
    const r = await this.db.one('INSERT INTO loan_commission_payouts(agent_id, amount, paid_on, reference, note, by_user) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *', [a.id, d.amount, d.paid_on, d.reference ?? null, d.note ?? null, u.userId]);
    await this.audit.log(u, 'loan.commission.paid', 'loan_agent', a.id, null, { amount: d.amount }); return r;
  }

  /* ------------------------------------------------------------------ files */
  @Get('loan/files') async list(@Query() q: any, @User() u: AuthUser) {
    const p: any[] = []; const w: string[] = [];
    if (!this.core.staff(u)) { const a = await this.core.agentOf(u); if (!a || !can(u, 'loan.agent') && !a) throw new ForbiddenException('Not allowed'); if (!a) throw new ForbiddenException('No agent profile'); p.push(a.id); w.push(`lf.agent_id=$${p.length} AND lf.closed_at IS NULL AND (lf.assigned_to IS NULL OR lf.assigned_to >= ${today})`); }
    if (q.project_id) { p.push(idParam(q.project_id)); w.push(`lf.project_id=$${p.length}`); }
    if (q.agent_id) { p.push(q.agent_id === 'none' ? null : idParam(q.agent_id)); w.push(q.agent_id === 'none' ? 'lf.agent_id IS NULL' : `lf.agent_id=$${p.length}`); if (q.agent_id === 'none') p.pop(); }
    if (q.stage) { p.push(String(q.stage)); w.push(`lf.stage=$${p.length}`); }
    if (q.partner_id) { p.push(idParam(q.partner_id)); w.push(`lf.partner_id=$${p.length}`); }
    if (q.open !== 'all') w.push(`lf.closed_at IS NULL`);
    if (q.q) { p.push(`%${String(q.q).toLowerCase()}%`); w.push(`(lower(lf.customer_name) LIKE $${p.length} OR lf.phone LIKE $${p.length} OR lower(COALESCE(x.label,'')) LIKE $${p.length})`); }
    if (q.due === '1') w.push(`lf.next_followup_at < now()`);
    const rows = await this.db.q(`${FILE_LIST} ${w.length ? 'WHERE ' + w.join(' AND ') : ''} ORDER BY p.name, length(COALESCE(x.label,'')), x.label, lf.id`, p);
    return rows;
  }
  @Perm('loan.manage', 'loan.work') @Post('loan/files') async create(@Body() b: any, @User() u: AuthUser) {
    const d = pick(b, { project_id: { type: 'int', required: true }, unit_id: 'int', booking_id: 'int', customer_name: { type: 'string', required: true, maxLen: 120 }, phone: { type: 'string', required: true }, email: 'email',
      customer_type: { type: 'string', enum: ['salaried', 'self_employed'] }, co_applicant: { type: 'string', maxLen: 120 }, co_applicant_type: { type: 'string', enum: ['salaried', 'self_employed'] }, loan_required: { type: 'money', min: 0 },
      agent_id: 'int', assigned_from: 'date', assigned_to: 'date', consent: 'bool' });
    if (phone10(d.phone).length !== 10) throw new BadRequestException('Mobile number must have 10 digits');
    const r = await this.db.tx(async c => this.newFile(c, d, u));
    await this.audit.log(u, 'loan.file.create', 'loan_file', r.id, null, { project_id: d.project_id }); return r;
  }
  private async newFile(c: Q, d: any, u: AuthUser) {
    if (d.booking_id && (await c.query('SELECT 1 FROM loan_files WHERE booking_id=$1 AND closed_at IS NULL', [d.booking_id])).rowCount) throw new ConflictException('This booking already has an open loan file');
    if (d.agent_id && !(await c.query('SELECT 1 FROM loan_agents WHERE id=$1 AND is_active', [d.agent_id])).rowCount) throw new BadRequestException('Agent not found or not active');
    const partnerId = d.booking_id ? (await c.query('SELECT partner_id FROM crm_bookings WHERE id=$1', [d.booking_id])).rows[0]?.partner_id ?? null : null;
    const f = (await c.query(`INSERT INTO loan_files(booking_id, project_id, unit_id, customer_name, phone, email, customer_type, co_applicant, co_applicant_type, loan_required, agent_id, assigned_from, assigned_to, consent_at, stage, created_by)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,COALESCE($12::date, CASE WHEN $11::int IS NOT NULL THEN ${today} END),$13,CASE WHEN $14 THEN now() END,$15,$16) RETURNING *`,
      [d.booking_id ?? null, d.project_id, d.unit_id ?? null, d.customer_name, phone10(d.phone), d.email ?? null, d.customer_type ?? 'salaried', d.co_applicant ?? null, d.co_applicant ? d.co_applicant_type ?? 'salaried' : null, d.loan_required ?? null,
        d.agent_id ?? null, d.assigned_from ?? null, d.assigned_to ?? null, !!d.consent, 'agent_assigned', u.userId])).rows[0];
    if (partnerId) await c.query('UPDATE loan_files SET partner_id=$2 WHERE id=$1', [f.id, partnerId]);
    await this.core.seedDocs(c, f.id, f.customer_type, f.co_applicant_type);
    await c.query('INSERT INTO loan_stage_log(file_id, stage, status, remarks, by_user) VALUES ($1,$2,$3,$4,$5)', [f.id, 'agent_assigned', 'started', d.agent_id ? 'File opened and agent assigned' : 'File opened', u.userId]);
    return f;
  }
  /** Loan files from Excel: Unit no. | Customer name | Mobile | Customer type | Co-applicant | Co-applicant type | Loan required | Agent mobile. dry_run=true → preview. */
  @Perm('loan.manage', 'loan.work') @Post('loan/files/import') @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 5 << 20 } }))
  async importX(@UploadedFile() file: any, @Body() b: any, @User() u: AuthUser) {
    if (!file) throw new BadRequestException('Choose the Excel file'); const pid = idParam(b?.project_id); const dry = String(b?.dry_run ?? 'true') !== 'false';
    if (!(await this.db.one('SELECT 1 FROM projects WHERE id=$1', [pid]))) throw new NotFoundException('Project not found');
    const wb = new ExcelJS.Workbook(); try { await wb.xlsx.load(file.buffer); } catch { throw new BadRequestException('Could not read this Excel file'); }
    const ws = wb.worksheets[0]; let hr = 0; const h: Record<string, number> = {};
    for (let r = 1; r <= Math.min(ws.rowCount, 10) && !hr; r++) { const t: string[] = []; ws.getRow(r).eachCell((c, i) => { t[i] = String(c.text ?? '').trim().toUpperCase(); }); if (t.some(x => /CUSTOMER|BUYER/.test(x ?? '')) && t.some(x => /MOBILE|PHONE|CONTACT/.test(x ?? ''))) { hr = r; t.forEach((x, i) => { if (x) h[x] = i; }); } }
    if (!hr) throw new BadRequestException('Columns "Customer name" and "Mobile" are needed – use the sample file');
    const col = (re: RegExp, not?: RegExp) => { const k = Object.keys(h).find(x => re.test(x) && !(not && not.test(x))); return k ? h[k] : 0; };
    const C = { unit: col(/^(UNIT|FLAT|SHOP|PLOT)/), name: col(/CUSTOMER|BUYER/, /TYPE/), phone: col(/MOBILE|PHONE|CONTACT/, /AGENT/), type: col(/CUSTOMER TYPE|^TYPE|EMPLOY/), co: col(/CO-?APPLICANT/, /TYPE/), coType: col(/CO-?APPLICANT TYPE/), loan: col(/LOAN/), agent: col(/AGENT/) };
    const agents = await this.db.q('SELECT id, name, right(regexp_replace(phone, \'\\D\', \'\', \'g\'), 10) p FROM loan_agents WHERE is_active');
    const units = await this.db.q(`SELECT x.id, lower(x.label) l, (SELECT b.id FROM crm_bookings b WHERE b.unit_id=x.id AND b.status='active' LIMIT 1) booking_id FROM crm_units x WHERE x.project_id=$1`, [pid]);
    const ty = (s: string) => /self|business|busi/i.test(s) ? 'self_employed' : 'salaried';
    const out: any[] = []; let made = 0;
    const work = async (c: Q) => { for (let r = hr + 1; r <= ws.rowCount; r++) {
      const row = ws.getRow(r); const g = (i: number) => i ? String(row.getCell(i).text ?? '').trim() : '';
      const name = g(C.name); if (!name) continue; const ph = phone10(g(C.phone)); const ul = g(C.unit).toLowerCase(); const un = ul ? units.find((x: any) => x.l === ul) : null;
      const ag = g(C.agent) ? agents.find((a: any) => a.p === phone10(g(C.agent))) : null; const loan = Number(g(C.loan).replace(/[^\d.]/g, '')) || null;
      const base = { row: r, unit: g(C.unit), name, phone: ph, type: ty(g(C.type)), co: g(C.co) || null, loan, agent: ag?.name ?? (g(C.agent) ? '?' : null) };
      if (ph.length !== 10) { out.push({ ...base, action: 'skip', why: 'mobile number missing' }); continue; }
      if (ul && !un) { out.push({ ...base, action: 'skip', why: 'unit not in this project' }); continue; }
      if (g(C.agent) && !ag) { out.push({ ...base, action: 'skip', why: 'agent mobile not found – add the agent first' }); continue; }
      if (un?.booking_id && (await c.query('SELECT 1 FROM loan_files WHERE booking_id=$1 AND closed_at IS NULL', [un.booking_id])).rowCount) { out.push({ ...base, action: 'skip', why: 'already has a loan file' }); continue; }
      out.push({ ...base, action: 'add' }); if (dry) continue;
      await this.newFile(c, { project_id: pid, unit_id: un?.id ?? null, booking_id: un?.booking_id ?? null, customer_name: name, phone: ph, customer_type: base.type, co_applicant: base.co, co_applicant_type: base.co ? ty(g(C.coType)) : null, loan_required: loan, agent_id: ag?.id ?? null }, u); made++;
    } };
    if (dry) await work(this.db.pool as any); else await this.db.tx(work);
    if (!dry) await this.audit.log(u, 'loan.file.import', 'project', pid, null, { made });
    return { dry_run: dry, rows: out, will_add: out.filter(o => o.action === 'add').length, skipped: out.filter(o => o.action === 'skip').length, created: made };
  }
  /** One loan file for every active booking of a project that has none yet (optionally only bookings marked "home loan"). */
  @Perm('loan.manage', 'loan.work') @Post('loan/files/from-bookings') async fromBookings(@Body() b: any, @User() u: AuthUser) {
    const pid = idParam(b?.project_id); const onlyLoan = b?.only_loan !== false;
    const bs = await this.db.q(`SELECT b.id, b.buyer_name, b.phone, b.buyer_email, b.loan_amount::float, b.unit_id, x.project_id FROM crm_bookings b JOIN crm_units x ON x.id=b.unit_id
      WHERE b.status='active' AND x.project_id=$1 AND NOT EXISTS (SELECT 1 FROM loan_files lf WHERE lf.booking_id=b.id AND lf.closed_at IS NULL) ${onlyLoan ? `AND (b.loan_bank IS NOT NULL OR b.loan_amount IS NOT NULL OR b.loan_status IS NOT NULL)` : ''}`, [pid]);
    let made = 0;
    await this.db.tx(async c => { for (const x of bs) { if (phone10(x.phone).length !== 10) continue; await this.newFile(c, { project_id: x.project_id, unit_id: x.unit_id, booking_id: x.id, customer_name: x.buyer_name, phone: x.phone, email: x.buyer_email, loan_required: x.loan_amount, agent_id: b?.agent_id ? idParam(b.agent_id) : null }, u); made++; } });
    await this.audit.log(u, 'loan.file.from_bookings', 'project', pid, null, { made }); return { created: made };
  }
  /** Give 1 … 1000+ files to an agent (with assignment dates), or take them back (agent_id null). */
  @Perm('loan.manage') @Post('loan/files/assign') async assign(@Body() b: any, @User() u: AuthUser) {
    const d = pick(b, { file_ids: { type: 'int[]', required: true }, agent_id: 'int', assigned_from: 'date', assigned_to: 'date' });
    if (!d.file_ids.length || d.file_ids.length > 5000) throw new BadRequestException('Choose 1 to 5000 files');
    const a = d.agent_id ? await this.db.one('SELECT * FROM loan_agents WHERE id=$1 AND is_active', [d.agent_id]) : null; if (d.agent_id && !a) throw new BadRequestException('Agent not found or not active');
    if (d.assigned_from && d.assigned_to && d.assigned_to < d.assigned_from) throw new BadRequestException('End date is before the start date');
    const n = await this.db.tx(async c => {
      const r = await c.query(`UPDATE loan_files SET agent_id=$2, assigned_from=COALESCE($3::date, ${today}), assigned_to=$4, updated_at=now() WHERE id = ANY($1) AND closed_at IS NULL RETURNING id`, [d.file_ids, d.agent_id ?? null, d.assigned_from ?? null, d.assigned_to ?? null]);
      for (const x of r.rows) await c.query('INSERT INTO loan_stage_log(file_id, stage, status, remarks, by_user) SELECT id, stage, $2, $3, $4 FROM loan_files WHERE id=$1', [x.id, 'assignment', a ? `Assigned to ${a.name}${d.assigned_to ? ' till ' + d.assigned_to : ''}` : 'Agent removed', u.userId]);
      return r.rowCount ?? 0;
    });
    if (a?.user_id) await this.notify.send([a.user_id], 'New loan files for you', `${n} customer loan file(s) assigned. Submit a daily report for each.`, 'loan').catch(() => {});
    await this.audit.log(u, 'loan.file.assign', 'loan_agent', a?.id ?? null, null, { files: n }); return { assigned: n };
  }
  @Get('loan/files/:id') async one(@Param('id') id: string, @User() u: AuthUser) {
    const f0 = await this.core.file(u, idParam(id));
    const f = await this.db.one(`${FILE_LIST} WHERE lf.id=$1`, [f0.id]);
    const stages = await this.db.q(`SELECT g.*, COALESCE(e.first_name || ' ' || COALESCE(e.last_name,''), la.name, us.email) by_name FROM loan_stage_log g LEFT JOIN users us ON us.id=g.by_user LEFT JOIN employees e ON e.id=us.employee_id LEFT JOIN loan_agents la ON la.user_id=us.id WHERE g.file_id=$1 ORDER BY g.at, g.id`, [f.id]);
    const docs = await this.db.q(`SELECT d.*, f.original_name, f.mime_type, (SELECT json_agg(json_build_object('version', v.version, 'file', v.file, 'at', v.at) ORDER BY v.version DESC) FROM loan_doc_versions v WHERE v.doc_id=d.id) versions FROM loan_docs d LEFT JOIN files f ON f.id=d.current_file WHERE d.file_id=$1 ORDER BY CASE d.applicant WHEN 'main' THEN 0 WHEN 'co' THEN 1 ELSE 2 END, d.id`, [f.id]);
    const apps = await this.db.q('SELECT *, applied_amount::float, sanctioned_amount::float, rate::float, emi::float FROM loan_apps WHERE file_id=$1 ORDER BY id', [f.id]);
    for (const a of apps) {
      a.queries = await this.db.q('SELECT * FROM loan_queries WHERE app_id=$1 ORDER BY id', [a.id]);
      a.disbursements = await this.db.q('SELECT *, requested_amount::float, approved_amount::float, disbursed_amount::float FROM loan_disbursements WHERE app_id=$1 ORDER BY id', [a.id]);
    }
    const reports = await this.db.q(`SELECT r.*, COALESCE(la.name, us.email) by_name FROM loan_reports r LEFT JOIN users us ON us.id=r.by_user LEFT JOIN loan_agents la ON la.user_id=us.id WHERE r.file_id=$1 ORDER BY r.created_at DESC LIMIT 200`, [f.id]);
    const booking = f.booking_id && this.core.staff(u) ? await this.db.one(`SELECT b.id, (b.price-b.discount)::float net, COALESCE((SELECT sum(amount) FROM crm_receipts r WHERE r.booking_id=b.id AND r.verified_at IS NOT NULL),0)::float received FROM crm_bookings b WHERE b.id=$1`, [f.booking_id]) : null;
    return { ...f, stage_label: STAGES.find(s => s[0] === f.stage)?.[1], stages, docs, apps, reports, booking };
  }
  @Patch('loan/files/:id') async upd(@Param('id') id: string, @Body() b: any, @User() u: AuthUser) {
    const f = await this.core.file(u, idParam(id), true); const staff = can(u, 'loan.manage') || can(u, 'loan.work');
    const d = pick(b, { customer_type: { type: 'string', enum: ['salaried', 'self_employed'] }, co_applicant: { type: 'string', maxLen: 120 }, co_applicant_type: { type: 'string', enum: ['salaried', 'self_employed'] }, loan_required: { type: 'money', min: 0 },
      next_action: { type: 'text', maxLen: 500 }, next_followup_at: 'string', email: 'email', consent: 'bool' }, true);
    if (!staff) for (const k of ['customer_type', 'loan_required']) delete (d as any)[k];
    const sets: string[] = []; const vals: any[] = [f.id];
    for (const [k, v] of Object.entries(d)) { if (k === 'consent') { sets.push(`consent_at=${v ? 'COALESCE(consent_at, now())' : 'NULL'}`); continue; } if (k === 'next_followup_at') { const t = v ? new Date(String(v)) : null; if (t && isNaN(t.getTime())) throw new BadRequestException('Wrong follow-up date'); vals.push(t); sets.push(`next_followup_at=$${vals.length}`); continue; } vals.push(v); sets.push(`${k}=$${vals.length}`); }
    if (!sets.length) throw new BadRequestException('Nothing to change');
    await this.db.tx(async c => { await c.query(`UPDATE loan_files SET ${sets.join(', ')}, updated_at=now() WHERE id=$1`, vals); const nf = (await c.query('SELECT * FROM loan_files WHERE id=$1', [f.id])).rows[0]; if (d.customer_type || d.co_applicant_type) await this.core.seedDocs(c, f.id, nf.customer_type, nf.co_applicant_type); });
    await this.audit.log(u, 'loan.file.update', 'loan_file', f.id, null, Object.keys(d)); return { ok: true };
  }
  @Post('loan/files/:id/stage') async stage(@Param('id') id: string, @Body() b: any, @User() u: AuthUser) {
    const f = await this.core.file(u, idParam(id), true); const staff = can(u, 'loan.manage') || can(u, 'loan.work');
    const d = pick(b, { stage: { type: 'string', required: true, enum: STAGE_KEYS }, remarks: { type: 'text', maxLen: 1000 }, next_action: { type: 'text', maxLen: 500 }, evidence_file_id: 'uuid', status: { type: 'string', enum: ['started', 'completed'] } });
    if (!staff && !AGENT_STAGES.includes(d.stage)) throw new ForbiddenException('The loan team sets this stage');
    if (d.stage === 'fully_disbursed') {
      const s = await this.db.one(`SELECT COALESCE(sum(ap.sanctioned_amount) FILTER (WHERE ap.status='sanctioned'),0)::float sanc, COALESCE((SELECT sum(d.disbursed_amount) FROM loan_disbursements d JOIN loan_apps a2 ON a2.id=d.app_id WHERE a2.file_id=$1 AND d.reconciled),0)::float rec,
        (SELECT count(*)::int FROM loan_disbursements d JOIN loan_apps a2 ON a2.id=d.app_id WHERE a2.file_id=$1 AND NOT d.reconciled) unrec FROM loan_apps ap WHERE ap.file_id=$1`, [f.id]);
      if (!s || s.rec <= 0 || s.unrec > 0 || s.rec + 1 < s.sanc) throw new BadRequestException('Fully disbursed only after every disbursement is reconciled with the payment received and the full sanctioned amount has come');
    }
    if (d.evidence_file_id) await this.ownUpload(d.evidence_file_id, u);
    await this.db.tx(async c => {
      await c.query(`UPDATE loan_files SET stage=$2, next_action=COALESCE($3, next_action), updated_at=now(), closed_at=CASE WHEN $2 IN ('closed','rejected') THEN now() ELSE NULL END WHERE id=$1`, [f.id, d.stage, d.next_action ?? null]);
      await c.query('INSERT INTO loan_stage_log(file_id, stage, status, remarks, next_action, evidence_file_id, by_user) VALUES ($1,$2,$3,$4,$5,$6,$7)', [f.id, d.stage, d.status ?? 'started', d.remarks ?? null, d.next_action ?? null, d.evidence_file_id ?? null, u.userId]);
    });
    if (['sanctioned', 'fully_disbursed', 'rejected'].includes(d.stage)) await this.notify.send(await this.managers(), `Loan ${STAGES.find(s => s[0] === d.stage)![1].toLowerCase()}`, `${f.customer_name} – file #${f.id}`, 'loan').catch(() => {});
    await this.audit.log(u, 'loan.file.stage', 'loan_file', f.id, { stage: f.stage }, { stage: d.stage }); return { ok: true };
  }
  private async managers() { return (await this.db.q(`SELECT DISTINCT u.id FROM users u JOIN roles r ON r.id=u.role_id WHERE u.is_active AND ('loan.manage' = ANY(r.permissions) OR '*' = ANY(r.permissions))`)).map((x: any) => x.id); }
  private async ownUpload(fileId: string, u: AuthUser) { const x = await this.db.one(`SELECT 1 FROM files WHERE id=$1 AND purpose='loan' AND uploaded_by=$2`, [fileId, u.userId]); if (!x) throw new BadRequestException('Upload the evidence first'); }

  /* ------------------------------------------------------------------ uploads & documents */
  @Post('loan/upload') @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 15 << 20 } }))
  async upload(@UploadedFile() file: any, @User() u: AuthUser) {
    if (!this.core.staff(u) && !(await this.core.agentOf(u))) throw new ForbiddenException('Not allowed');
    const r = await this.files.save(file, 'loan', null, u); await this.audit.log(u, 'loan.upload', 'files', null, null, { file_id: r.id }); return { file_id: r.id, name: r.original_name, mime_type: r.mime_type };
  }
  @Post('loan/files/:id/docs') async addDoc(@Param('id') id: string, @Body() b: any, @User() u: AuthUser) {
    const f = await this.core.file(u, idParam(id), true);
    const d = pick(b, { name: { type: 'string', required: true, maxLen: 120 }, applicant: { type: 'string', enum: ['main', 'co', 'project'] } });
    const r = await this.db.one('INSERT INTO loan_docs(file_id, applicant, name, updated_by) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING RETURNING *', [f.id, d.applicant ?? 'main', d.name, u.userId]);
    if (!r) throw new ConflictException('This document is already in the list'); return r;
  }
  /** Attach a file to a checklist document (new version; earlier versions are kept). */
  @Post('loan/docs/:id/file') async docFile(@Param('id') id: string, @Body() b: any, @User() u: AuthUser) {
    const doc = await this.db.one('SELECT * FROM loan_docs WHERE id=$1', [idParam(id)]); if (!doc) throw new NotFoundException('Document not found');
    await this.core.file(u, doc.file_id, true); const fid = String(b?.file_id ?? ''); await this.ownUpload(fid, u);
    const r = await this.db.tx(async c => {
      const v = doc.version + 1; await c.query('INSERT INTO loan_doc_versions(doc_id, file, version, uploaded_by) VALUES ($1,$2,$3,$4)', [doc.id, fid, v, u.userId]);
      return (await c.query(`UPDATE loan_docs SET current_file=$2, version=$3, status='uploaded', updated_by=$4, updated_at=now() WHERE id=$1 RETURNING *`, [doc.id, fid, v, u.userId])).rows[0];
    });
    await this.audit.log(u, 'loan.doc.upload', 'loan_doc', doc.id, null, { version: r.version, name: doc.name }); return r;
  }
  @Patch('loan/docs/:id') async docStatus(@Param('id') id: string, @Body() b: any, @User() u: AuthUser) {
    const doc = await this.db.one('SELECT * FROM loan_docs WHERE id=$1', [idParam(id)]); if (!doc) throw new NotFoundException('Document not found');
    await this.core.file(u, doc.file_id, true); const staff = can(u, 'loan.manage') || can(u, 'loan.work');
    const d = pick(b, { status: { type: 'string', required: true, enum: DOC_ST }, note: { type: 'text', maxLen: 500 } });
    if (!staff && ['approved', 'rejected', 'reupload', 'under_verification'].includes(d.status)) throw new ForbiddenException('Only the loan team verifies documents');
    if (['rejected', 'reupload'].includes(d.status) && !d.note) throw new BadRequestException('Write what is wrong with the document');
    const r = await this.db.one('UPDATE loan_docs SET status=$2, note=COALESCE($3, note), updated_by=$4, updated_at=now() WHERE id=$1 RETURNING *', [doc.id, d.status, d.note ?? null, u.userId]);
    if (['rejected', 'reupload'].includes(d.status)) { const a = await this.db.one('SELECT a.user_id FROM loan_files f JOIN loan_agents a ON a.id=f.agent_id WHERE f.id=$1', [doc.file_id]); if (a?.user_id) await this.notify.send([a.user_id], 'Document needs re-upload', `${doc.name}: ${d.note}`, 'loan').catch(() => {}); }
    if (['rejected', 'reupload'].includes(d.status)) await this.notify.send(await customersOf(this.db, doc.file_id), 'Loan document needed again', `${doc.name}: ${d.note}. Upload it in the app → Home loan.`, 'loan').catch(() => {});
    await this.audit.log(u, 'loan.doc.status', 'loan_doc', doc.id, { status: doc.status }, { status: d.status }); return r;
  }

  /* ------------------------------------------------------------------ banks, queries, sanction, disbursement */
  @Perm('loan.manage', 'loan.work', 'loan.agent') @Post('loan/files/:id/apps') async addApp(@Param('id') id: string, @Body() b: any, @User() u: AuthUser) {
    const f = await this.core.file(u, idParam(id), true);
    const d = pick(b, { bank: { type: 'string', required: true, maxLen: 80 }, branch: { type: 'string', maxLen: 80 }, officer: { type: 'string', maxLen: 80 }, officer_phone: 'string', app_no: { type: 'string', maxLen: 60 }, applied_amount: { type: 'money', min: 0 }, applied_on: 'date' });
    const r = await this.db.one(`INSERT INTO loan_apps(file_id, bank, branch, officer, officer_phone, app_no, applied_amount, applied_on, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,COALESCE($8::date, ${today}),$9) RETURNING *`,
      [f.id, d.bank, d.branch ?? null, d.officer ?? null, d.officer_phone ?? null, d.app_no ?? null, d.applied_amount ?? f.loan_required ?? null, d.applied_on ?? null, u.userId]);
    if (STAGE_KEYS.indexOf(f.stage) < STAGE_KEYS.indexOf('bank_applied')) { await this.db.q(`UPDATE loan_files SET stage='bank_applied', updated_at=now() WHERE id=$1`, [f.id]); await this.db.q('INSERT INTO loan_stage_log(file_id, stage, status, remarks, by_user) VALUES ($1,$2,$3,$4,$5)', [f.id, 'bank_applied', 'started', `Applied in ${d.bank}${d.app_no ? ' – ' + d.app_no : ''}`, u.userId]); }
    await this.audit.log(u, 'loan.app.create', 'loan_file', f.id, null, { bank: d.bank }); return r;
  }
  @Patch('loan/apps/:id') async updApp(@Param('id') id: string, @Body() b: any, @User() u: AuthUser) {
    const a = await this.db.one('SELECT * FROM loan_apps WHERE id=$1', [idParam(id)]); if (!a) throw new NotFoundException('Application not found');
    await this.core.file(u, a.file_id, true); const staff = can(u, 'loan.manage') || can(u, 'loan.work');
    const d = pick(b, { branch: 'string', officer: 'string', officer_phone: 'string', app_no: 'string', applied_amount: { type: 'money', min: 0 }, status: { type: 'string', enum: ['applied', 'processing', 'query', 'sanctioned', 'rejected', 'withdrawn'] },
      legal_status: { type: 'string', enum: ['pending', 'in_progress', 'cleared', 'issue'] }, technical_status: { type: 'string', enum: ['pending', 'in_progress', 'cleared', 'issue'] },
      sanctioned_amount: { type: 'money', min: 0 }, rate: { type: 'number', min: 0, max: 30 }, tenure_months: { type: 'int', min: 1, max: 480 }, emi: { type: 'money', min: 0 }, sanction_date: 'date', sanction_conditions: { type: 'text', maxLen: 2000 }, sanction_file: 'uuid' }, true);
    if (!staff && (d.status === 'sanctioned' || d.sanctioned_amount !== undefined)) throw new ForbiddenException('The loan team records the sanction');
    if (d.status === 'sanctioned' && !(d.sanctioned_amount ?? a.sanctioned_amount)) throw new BadRequestException('Enter the sanctioned amount');
    if (d.sanction_file) await this.ownUpload(d.sanction_file, u);
    const k = Object.keys(d); if (!k.length) throw new BadRequestException('Nothing to change');
    const sanctionTouched = d.status === 'sanctioned' || ['sanctioned_amount', 'sanction_date', 'rate', 'tenure_months', 'emi'].some(x => x in d);
    const r = await this.db.one(`UPDATE loan_apps SET ${k.map((x, i) => `${x}=$${i + 2}`).join(', ')}${sanctionTouched ? `, sanction_recorded_by=${Number(u.userId)}, sanction_verified_by=NULL, sanction_verified_at=NULL` : ''}, updated_at=now() WHERE id=$1 RETURNING *`, [a.id, ...k.map(x => (d as any)[x])]);
    const next = d.status === 'sanctioned' ? 'sanctioned' : d.status === 'query' ? 'bank_query' : d.status === 'processing' ? 'bank_processing' : d.legal_status === 'in_progress' ? 'legal_verification' : d.technical_status === 'in_progress' ? 'technical_verification' : null;
    if (next) { const f = await this.db.one('SELECT stage FROM loan_files WHERE id=$1', [a.file_id]); if (STAGE_KEYS.indexOf(f.stage) < STAGE_KEYS.indexOf(next) || next === 'bank_query') { await this.db.q('UPDATE loan_files SET stage=$2, updated_at=now() WHERE id=$1', [a.file_id, next]); await this.db.q('INSERT INTO loan_stage_log(file_id, stage, status, remarks, by_user) VALUES ($1,$2,$3,$4,$5)', [a.file_id, next, 'started', `${a.bank}: ${next.replace(/_/g, ' ')}${d.sanctioned_amount ? ' ₹' + Number(d.sanctioned_amount).toLocaleString('en-IN') : ''}`, u.userId]); } }
    if (d.status === 'sanctioned') await this.notify.send(await this.managers(), 'Loan sanctioned 🎉', `File #${a.file_id} – ${a.bank} ₹${Number(r.sanctioned_amount).toLocaleString('en-IN')}`, 'loan').catch(() => {});
    await this.audit.log(u, 'loan.app.update', 'loan_app', a.id, null, d); return r;
  }
  @Post('loan/apps/:id/queries') async addQuery(@Param('id') id: string, @Body() b: any, @User() u: AuthUser) {
    const a = await this.db.one('SELECT * FROM loan_apps WHERE id=$1', [idParam(id)]); if (!a) throw new NotFoundException('Application not found'); await this.core.file(u, a.file_id, true);
    const d = pick(b, { query: { type: 'text', required: true, maxLen: 1000 }, raised_on: 'date' });
    const r = await this.db.one(`INSERT INTO loan_queries(app_id, query, raised_on, by_user) VALUES ($1,$2,COALESCE($3::date, ${today}),$4) RETURNING *`, [a.id, d.query, d.raised_on ?? null, u.userId]);
    await this.db.q(`UPDATE loan_apps SET status='query', updated_at=now() WHERE id=$1 AND status IN ('applied','processing')`, [a.id]);
    await this.notify.send(await customersOf(this.db, a.file_id), `Bank question – ${a.bank}`, String(d.query).slice(0, 200), 'loan').catch(() => {});
    await this.db.q(`UPDATE loan_files SET stage='bank_query', updated_at=now() WHERE id=$1`, [a.file_id]); await this.db.q('INSERT INTO loan_stage_log(file_id, stage, status, remarks, by_user) VALUES ($1,$2,$3,$4,$5)', [a.file_id, 'bank_query', 'started', `${a.bank}: ${d.query}`, u.userId]);
    return r;
  }
  @Patch('loan/queries/:id') async resolve(@Param('id') id: string, @Body() b: any, @User() u: AuthUser) {
    const q = await this.db.one('SELECT q.*, a.file_id, a.id app FROM loan_queries q JOIN loan_apps a ON a.id=q.app_id WHERE q.id=$1', [idParam(id)]); if (!q) throw new NotFoundException('Query not found'); await this.core.file(u, q.file_id, true);
    const d = pick(b, { resolution: { type: 'text', required: true, maxLen: 1000 } });
    const r = await this.db.one(`UPDATE loan_queries SET resolution=$2, resolved_on=${today} WHERE id=$1 RETURNING *`, [q.id, d.resolution]);
    if (!(await this.db.one('SELECT 1 FROM loan_queries WHERE app_id=$1 AND resolved_on IS NULL', [q.app]))) await this.db.q(`UPDATE loan_apps SET status='processing', updated_at=now() WHERE id=$1 AND status='query'`, [q.app]);
    return r;
  }
  @Perm('loan.manage', 'loan.work') @Post('loan/apps/:id/disbursements') async disb(@Param('id') id: string, @Body() b: any, @User() u: AuthUser) {
    const a = await this.db.one('SELECT * FROM loan_apps WHERE id=$1', [idParam(id)]); if (!a) throw new NotFoundException('Application not found');
    if (a.status !== 'sanctioned') throw new BadRequestException('Record the sanction first');
    const d = pick(b, { requested_amount: { type: 'money', min: 0 }, approved_amount: { type: 'money', min: 0 }, disbursed_amount: { type: 'money', min: 0 }, disbursed_on: 'date', utr: { type: 'string', maxLen: 60 }, account: { type: 'string', maxLen: 80 }, receipt_file: 'uuid', note: 'text' });
    const sum = await this.db.one('SELECT COALESCE(sum(disbursed_amount),0)::float s FROM loan_disbursements WHERE app_id=$1', [a.id]);
    if ((d.disbursed_amount ?? 0) + sum.s > Number(a.sanctioned_amount) + 1) throw new BadRequestException('More than the sanctioned amount');
    if (d.disbursed_amount && !d.disbursed_on) throw new BadRequestException('Enter the disbursement date');
    if (d.receipt_file) await this.ownUpload(d.receipt_file, u);
    const r = await this.db.one(`INSERT INTO loan_disbursements(app_id, requested_amount, approved_amount, disbursed_amount, disbursed_on, utr, account, receipt_file, note, by_user) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`,
      [a.id, d.requested_amount ?? null, d.approved_amount ?? null, d.disbursed_amount ?? null, d.disbursed_on ?? null, d.utr ?? null, d.account ?? null, d.receipt_file ?? null, d.note ?? null, u.userId]);
    const st = d.disbursed_amount ? 'partly_disbursed' : 'disbursement_requested';
    await this.db.q('UPDATE loan_files SET stage=$2, updated_at=now() WHERE id=$1 AND stage<>$2', [a.file_id, st]); await this.db.q('INSERT INTO loan_stage_log(file_id, stage, status, remarks, by_user) VALUES ($1,$2,$3,$4,$5)', [a.file_id, st, 'started', d.disbursed_amount ? `₹${Number(d.disbursed_amount).toLocaleString('en-IN')} disbursed${d.utr ? ' – UTR ' + d.utr : ''} (to be reconciled)` : `Disbursement of ₹${Number(d.requested_amount ?? 0).toLocaleString('en-IN')} requested`, u.userId]);
    await this.audit.log(u, 'loan.disbursement.create', 'loan_app', a.id, null, d); return r;
  }
  /** Reconcile: the money has really come. Puts a "Home loan" receipt on the buyer's booking (unit ledger); when every rupee of the sanction is in → fully disbursed. */
  @Perm('loan.manage', 'payments.record') @Post('loan/disbursements/:id/reconcile') async reconcile(@Param('id') id: string, @User() u: AuthUser) {
    const x = await this.db.one('SELECT d.*, a.file_id, a.bank, a.sanctioned_amount::float sanc FROM loan_disbursements d JOIN loan_apps a ON a.id=d.app_id WHERE d.id=$1', [idParam(id)]); if (!x) throw new NotFoundException('Disbursement not found');
    if (x.reconciled) throw new BadRequestException('Already reconciled'); if (!x.disbursed_amount || !x.disbursed_on) throw new BadRequestException('Enter the disbursed amount and date first');
    const f = await this.db.one('SELECT * FROM loan_files WHERE id=$1', [x.file_id]);
    const out = await this.db.tx(async c => {
      let rid: number | null = null;
      if (f.booking_id) { const rc = (await c.query(`INSERT INTO crm_receipts(booking_id, paid_on, amount, mode, reference, note, created_by, verified_by, verified_at) VALUES ($1,$2,$3,'Home loan',$4,$5,$6,$7,CASE WHEN $7::int IS NULL THEN NULL ELSE now() END) RETURNING id`, [f.booking_id, x.disbursed_on, x.disbursed_amount, x.utr ?? null, `Loan disbursement – ${x.bank}`, u.userId, can(u, 'crm.receipts') ? u.userId : null])).rows[0];
        await c.query(`UPDATE crm_receipts SET receipt_no='SDI-R-' || lpad(id::text, 5, '0') WHERE id=$1`, [rc.id]); rid = rc.id; }
      await c.query('UPDATE loan_disbursements SET reconciled=true, crm_receipt_id=$2, reconciled_by=$3, reconciled_at=now() WHERE id=$1', [x.id, rid, u.userId]);
      const s = (await c.query(`SELECT COALESCE(sum(d.disbursed_amount) FILTER (WHERE d.reconciled),0)::float rec, (SELECT COALESCE(sum(sanctioned_amount),0)::float FROM loan_apps WHERE file_id=$1 AND status='sanctioned') sanc,
        count(*) FILTER (WHERE NOT d.reconciled)::int unrec FROM loan_disbursements d JOIN loan_apps a ON a.id=d.app_id WHERE a.file_id=$1`, [x.file_id])).rows[0];
      const full = s.unrec === 0 && s.rec + 1 >= s.sanc; const st = full ? 'fully_disbursed' : 'partly_disbursed';
      await c.query('UPDATE loan_files SET stage=$2, updated_at=now() WHERE id=$1', [x.file_id, st]);
      await c.query('INSERT INTO loan_stage_log(file_id, stage, status, remarks, by_user) VALUES ($1,$2,$3,$4,$5)', [x.file_id, st, full ? 'completed' : 'started', `Reconciled ₹${Number(x.disbursed_amount).toLocaleString('en-IN')} (${x.bank}${x.utr ? ', UTR ' + x.utr : ''})${rid ? ' – receipt added to the buyer ledger' : ''}`, u.userId]);
      return { full, receipt_id: rid };
    });
    if (out.full) await this.notify.send(await this.managers(), 'Loan fully disbursed ✅', `${f.customer_name} – file #${f.id}`, 'loan').catch(() => {});
    await this.audit.log(u, 'loan.disbursement.reconcile', 'loan_disbursement', x.id, null, out); return out;
  }

  /* ------------------------------------------------------------------ daily reports */
  @Post('loan/files/:id/reports') async report(@Param('id') id: string, @Body() b: any, @User() u: AuthUser) {
    const f = await this.core.file(u, idParam(id), true); const ag = await this.core.agentOf(u);
    const d = pick(b, { activity: { type: 'string', required: true, enum: ['customer_visit', 'phone_call', 'bank_visit', 'document_collection', 'bank_follow_up', 'office_work', 'no_activity'] },
      customer_visit: { type: 'text', maxLen: 1000 }, phone_call: { type: 'text', maxLen: 1000 }, bank_visit: { type: 'text', maxLen: 1000 }, docs_collected: { type: 'text', maxLen: 1000 }, docs_pending: { type: 'text', maxLen: 1000 },
      bank_update: { type: 'text', maxLen: 1000 }, bank_query: { type: 'text', maxLen: 1000 }, work: { type: 'text', maxLen: 2000 }, next_action: { type: 'text', maxLen: 500 }, next_followup: 'date', remarks: { type: 'text', maxLen: 1000 },
      no_activity_reason: { type: 'text', maxLen: 500 }, evidence: 'string[]', latitude: { type: 'number', min: -90, max: 90 }, longitude: { type: 'number', min: -180, max: 180 }, accuracy_m: { type: 'number', min: 0 }, correction_of: 'int' });
    if (d.activity === 'no_activity' && !d.no_activity_reason) throw new BadRequestException('Write why there was no work on this file today');
    if (d.activity !== 'no_activity' && !d.work) throw new BadRequestException("Write today's work");
    if (d.activity === 'customer_visit' && !d.customer_visit) throw new BadRequestException('Write the visit details');
    const ev = (d.evidence ?? []).slice(0, 8); for (const e of ev) { if (!/^[0-9a-f-]{36}$/i.test(e)) throw new BadRequestException('Wrong evidence'); await this.ownUpload(e, u); }
    if (d.correction_of && !(await this.db.one('SELECT 1 FROM loan_reports WHERE id=$1 AND file_id=$2', [d.correction_of, f.id]))) throw new BadRequestException('Report to correct not found');
    const r = await this.db.one(`INSERT INTO loan_reports(file_id, agent_id, by_user, activity, customer_visit, phone_call, bank_visit, docs_collected, docs_pending, bank_update, bank_query, work, next_action, next_followup, remarks, no_activity_reason, evidence, lat, lng, accuracy_m, correction_of)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21) RETURNING *`,
      [f.id, ag?.id ?? f.agent_id ?? null, u.userId, d.activity, d.customer_visit ?? null, d.phone_call ?? null, d.bank_visit ?? null, d.docs_collected ?? null, d.docs_pending ?? null, d.bank_update ?? null, d.bank_query ?? null, d.work ?? null, d.next_action ?? null, d.next_followup ?? null, d.remarks ?? null, d.no_activity_reason ?? null, ev,
        d.latitude ?? null, d.longitude ?? null, d.accuracy_m ?? null, d.correction_of ?? null]);
    const sets: string[] = []; const vals: any[] = [f.id];
    if (d.next_action) { vals.push(d.next_action); sets.push(`next_action=$${vals.length}`); }
    if (d.next_followup) { vals.push(d.next_followup); sets.push(`next_followup_at=($${vals.length}::date + time '10:30') AT TIME ZONE 'Asia/Kolkata'`); }
    if (d.activity === 'phone_call' && f.stage === 'agent_assigned') sets.push(`stage='customer_contacted'`); if (d.activity === 'customer_visit' && STAGE_KEYS.indexOf(f.stage) < 2) sets.push(`stage='customer_visit'`);
    if (sets.length) await this.db.q(`UPDATE loan_files SET ${sets.join(', ')}, updated_at=now() WHERE id=$1`, vals);
    await this.audit.log(u, 'loan.report.create', 'loan_file', f.id, null, { report_id: r.id, activity: d.activity }); return r;
  }
  private async reportRows(q: any, u: AuthUser) {
    const p: any[] = []; const w: string[] = [];
    const from = /^\d{4}-\d{2}-\d{2}$/.test(q.from ?? q.date ?? '') ? (q.from ?? q.date) : new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10); const to = /^\d{4}-\d{2}-\d{2}$/.test(q.to ?? '') ? q.to : from;
    p.push(from, to); w.push('r.report_date BETWEEN $1 AND $2');
    if (!this.core.staff(u)) { const a = await this.core.agentOf(u); if (!a) throw new ForbiddenException('Not allowed'); p.push(a.id); w.push(`r.agent_id=$${p.length}`); }
    if (q.project_id) { p.push(idParam(q.project_id)); w.push(`lf.project_id=$${p.length}`); }
    if (q.agent_id) { p.push(idParam(q.agent_id)); w.push(`r.agent_id=$${p.length}`); }
    return this.db.q(`SELECT r.*, lf.customer_name, lf.stage, p.name project, x.label unit, COALESCE(a.name, us.email) agent,
        (SELECT string_agg(d.name, ', ') FROM loan_docs d WHERE d.file_id=lf.id AND d.applicant<>'project' AND d.status NOT IN ('approved','na')) docs_open,
        (SELECT string_agg(ap.bank || ': ' || ap.status, ', ') FROM loan_apps ap WHERE ap.file_id=lf.id) bank_status
      FROM loan_reports r JOIN loan_files lf ON lf.id=r.file_id JOIN projects p ON p.id=lf.project_id LEFT JOIN crm_units x ON x.id=lf.unit_id LEFT JOIN loan_agents a ON a.id=r.agent_id LEFT JOIN users us ON us.id=r.by_user
      WHERE ${w.join(' AND ')} ORDER BY r.created_at DESC LIMIT 5000`, p);
  }
  @Get('loan/reports') async reports(@Query() q: any, @User() u: AuthUser) {
    const rows = await this.reportRows(q, u);
    const missing = this.core.staff(u) ? await this.db.q(`SELECT lf.id, lf.customer_name, p.name project, x.label unit, a.name agent FROM loan_files lf JOIN projects p ON p.id=lf.project_id LEFT JOIN crm_units x ON x.id=lf.unit_id JOIN loan_agents a ON a.id=lf.agent_id
        WHERE lf.closed_at IS NULL AND a.is_active AND (lf.assigned_to IS NULL OR lf.assigned_to >= ${today}) AND NOT EXISTS (SELECT 1 FROM loan_reports r WHERE r.file_id=lf.id AND r.report_date=${today}) ORDER BY a.name, p.name, x.label`) : [];
    return { rows, missing_today: missing };
  }
  /** Daily report sheet: Date | Project | Unit | Customer | Agent | Activity | Documents collected | Documents pending | Bank status | Next action | Follow-up | Remarks | Evidence. */
  @Get('loan/reports/export') async exportX(@Query() q: any, @User() u: AuthUser, @Res() res: any) {
    if (!this.core.staff(u)) throw new ForbiddenException('Not allowed');
    const rows = await this.reportRows(q, u); const wb = new ExcelJS.Workbook(); const ws = wb.addWorksheet('Daily report');
    const H = ['Date', 'Time', 'Project', 'Unit', 'Customer', 'Agent', "Today's activity", 'Work done', 'Documents collected', 'Documents pending', 'Bank status', 'Bank query', 'Next action', 'Follow-up date', 'Remarks', 'Evidence files', 'GPS'];
    ws.addRow(H); ws.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } }; ws.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF14264B' } };
    for (const r of rows) ws.addRow([String(r.report_date instanceof Date ? r.report_date.toISOString() : r.report_date).slice(0, 10), new Date(r.created_at).toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit' }), r.project, r.unit ?? '', r.customer_name, r.agent,
      r.activity.replace(/_/g, ' ') + (r.correction_of ? ' (correction)' : ''), r.work ?? r.no_activity_reason ?? '', r.docs_collected ?? '', r.docs_pending ?? r.docs_open ?? '', r.bank_update ?? r.bank_status ?? '', r.bank_query ?? '', r.next_action ?? '',
      r.next_followup ? String(r.next_followup instanceof Date ? r.next_followup.toISOString() : r.next_followup).slice(0, 10) : '', r.remarks ?? '', (r.evidence ?? []).length, r.lat ? `${r.lat},${r.lng}` : '']);
    ws.columns.forEach((c, i) => { c.width = [11, 8, 18, 8, 22, 18, 18, 40, 28, 28, 26, 26, 28, 12, 28, 9, 22][i]; c.alignment = { wrapText: true, vertical: 'top' }; }); ws.views = [{ state: 'frozen', ySplit: 1 }];
    await this.audit.log(u, 'loan.report.export', 'loan_reports', null, null, { rows: rows.length, ...q });
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'); res.setHeader('Content-Disposition', `attachment; filename="loan-daily-report-${q.from ?? q.date ?? 'today'}.xlsx"`);
    res.send(Buffer.from(await wb.xlsx.writeBuffer()));
  }

  /* ------------------------------------------------------------------ dashboards */
  @Perm('loan.manage', 'loan.work', 'loan.view') @Get('loan/dashboard') async dash(@Query() q: any) {
    const p: any[] = []; let w = 'TRUE'; if (q.project_id) { p.push(idParam(q.project_id)); w = `lf.project_id=$1`; }
    const k = await this.db.one(`SELECT count(*) FILTER (WHERE lf.closed_at IS NULL)::int open, count(*)::int total, count(*) FILTER (WHERE lf.agent_id IS NULL AND lf.closed_at IS NULL)::int unassigned,
        count(*) FILTER (WHERE lf.stage IN ('docs_pending','agent_assigned','customer_contacted','customer_visit'))::int docs_stage, count(*) FILTER (WHERE lf.stage='bank_query')::int queries,
        count(*) FILTER (WHERE lf.stage IN ('sanctioned','pre_disbursement','disbursement_requested','partly_disbursed','fully_disbursed'))::int sanctioned_files, count(*) FILTER (WHERE lf.stage='fully_disbursed')::int disbursed_files,
        count(*) FILTER (WHERE lf.stage='rejected')::int rejected, count(*) FILTER (WHERE lf.closed_at IS NULL AND lf.next_followup_at < now())::int overdue,
        count(*) FILTER (WHERE lf.closed_at IS NULL AND lf.agent_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM loan_reports r WHERE r.file_id=lf.id AND r.report_date=${today}))::int not_reported_today,
        (SELECT count(*)::int FROM loan_docs d JOIN loan_files f2 ON f2.id=d.file_id WHERE f2.closed_at IS NULL AND d.applicant<>'project' AND d.status NOT IN ('approved','na') ${q.project_id ? 'AND f2.project_id=$1' : ''}) docs_pending
      FROM loan_files lf WHERE ${w}`, p);
    const money = await this.db.one(`SELECT COALESCE(sum(ap.sanctioned_amount) FILTER (WHERE ap.status='sanctioned'),0)::float sanctioned, COALESCE(sum(ap.applied_amount) FILTER (WHERE ap.status NOT IN ('withdrawn','rejected')),0)::float applied,
        (SELECT COALESCE(sum(d.disbursed_amount) FILTER (WHERE d.reconciled),0)::float FROM loan_disbursements d JOIN loan_apps a2 ON a2.id=d.app_id JOIN loan_files f2 ON f2.id=a2.file_id WHERE ${w.replace('lf.', 'f2.')}) disbursed
      FROM loan_apps ap JOIN loan_files lf ON lf.id=ap.file_id WHERE ${w}`, p);
    const stages = await this.db.q(`SELECT lf.stage, count(*)::int n FROM loan_files lf WHERE ${w} GROUP BY lf.stage`, p);
    const projects = await this.db.q(`SELECT p.id, p.name, count(lf.id)::int files, count(lf.id) FILTER (WHERE lf.stage IN ('sanctioned','pre_disbursement','disbursement_requested','partly_disbursed','fully_disbursed'))::int sanctioned, count(lf.id) FILTER (WHERE lf.stage='fully_disbursed')::int disbursed,
        (SELECT count(*)::int FROM crm_units x WHERE x.project_id=p.id) units FROM loan_files lf JOIN projects p ON p.id=lf.project_id GROUP BY p.id ORDER BY p.name`);
    const banks = await this.db.q(`SELECT ap.bank, count(*)::int apps, count(*) FILTER (WHERE ap.status='sanctioned')::int sanctioned, count(*) FILTER (WHERE ap.status='query')::int queries, count(*) FILTER (WHERE ap.status='rejected')::int rejected, COALESCE(sum(ap.sanctioned_amount),0)::float amount
      FROM loan_apps ap JOIN loan_files lf ON lf.id=ap.file_id WHERE ${w} GROUP BY ap.bank ORDER BY apps DESC`, p);
    return { kpi: { ...k, ...money }, stages, projects, banks, agents: await this.agents() };
  }
  /** Agent's own home screen. */
  @Get('loan/me') async me(@User() u: AuthUser) {
    const a = await this.core.agentOf(u); if (!a) throw new ForbiddenException('No loan agent profile for this login');
    const k = await this.db.one(`SELECT count(*)::int files, count(*) FILTER (WHERE lf.stage IN ('bank_applied','bank_processing','bank_query','legal_verification','technical_verification'))::int at_bank, count(*) FILTER (WHERE lf.stage='bank_query')::int queries,
        count(*) FILTER (WHERE lf.stage IN ('sanctioned','pre_disbursement','disbursement_requested','partly_disbursed'))::int sanctioned, count(*) FILTER (WHERE lf.stage='fully_disbursed')::int disbursed, count(*) FILTER (WHERE lf.next_followup_at < now())::int overdue,
        count(*) FILTER (WHERE NOT EXISTS (SELECT 1 FROM loan_reports r WHERE r.file_id=lf.id AND r.report_date=${today}))::int report_pending,
        (SELECT count(*)::int FROM loan_docs d JOIN loan_files f2 ON f2.id=d.file_id WHERE f2.agent_id=$1 AND f2.closed_at IS NULL AND d.applicant<>'project' AND d.status NOT IN ('approved','na','uploaded','under_verification')) docs_pending,
        (SELECT count(*)::int FROM loan_docs d JOIN loan_files f2 ON f2.id=d.file_id WHERE f2.agent_id=$1 AND f2.closed_at IS NULL AND d.applicant<>'project' AND d.status IN ('approved','uploaded','under_verification')) docs_done
      FROM loan_files lf WHERE lf.agent_id=$1 AND lf.closed_at IS NULL AND (lf.assigned_to IS NULL OR lf.assigned_to >= ${today})`, [a.id]);
    return { agent: { id: a.id, name: a.name, firm: a.firm, report_by: a.report_by }, kpi: k };
  }
}

/** Alerts once a day after each agent's report deadline: missing daily reports, overdue follow-ups, expired assignments, open bank queries. */
@Injectable()
export class LoanDaily implements OnModuleInit, OnModuleDestroy {
  private timer: any; private log = new Logger('LoanDaily');
  constructor(private db: Db, private notify: Notify) {}
  onModuleInit() { if (process.env.NODE_ENV !== 'test') this.timer = setInterval(() => this.tick().catch(e => this.log.warn(String(e))), 10 * 60_000); }
  onModuleDestroy() { if (this.timer) clearInterval(this.timer); }
  async tick() {
    const now = new Date(Date.now() + 330 * 60000); if (now.getUTCHours() < 20) return; const day = now.toISOString().slice(0, 10);
    const last = await this.db.one(`SELECT value->>'day' d FROM system_settings WHERE key='job_loan_daily'`); if (last?.d === day) return;
    await this.db.q(`INSERT INTO system_settings(key, value) VALUES ('job_loan_daily', $1) ON CONFLICT (key) DO UPDATE SET value=$1`, [{ day }]);
    await this.run();
  }
  async run() {
    const miss = await this.db.q(`SELECT a.id, a.user_id, a.name, count(lf.id)::int n FROM loan_agents a JOIN loan_files lf ON lf.agent_id=a.id AND lf.closed_at IS NULL AND (lf.assigned_to IS NULL OR lf.assigned_to >= ${today})
      WHERE a.is_active AND NOT EXISTS (SELECT 1 FROM loan_reports r WHERE r.file_id=lf.id AND r.report_date=${today}) GROUP BY a.id`);
    for (const m of miss) if (m.user_id) await this.notify.send([m.user_id], 'Daily loan report pending', `${m.n} file(s) without today's report. Submit work done or the reason for no activity.`, 'loan').catch(() => {});
    const mgr = (await this.db.q(`SELECT DISTINCT u.id FROM users u JOIN roles r ON r.id=u.role_id WHERE u.is_active AND ('loan.manage' = ANY(r.permissions) OR '*' = ANY(r.permissions))`)).map((x: any) => x.id);
    const overdue = (await this.db.one(`SELECT count(*)::int n FROM loan_files WHERE closed_at IS NULL AND next_followup_at < now()`)).n;
    const expired = await this.db.q(`SELECT a.name, count(*)::int n FROM loan_files lf JOIN loan_agents a ON a.id=lf.agent_id WHERE lf.closed_at IS NULL AND lf.assigned_to = ${today} - 1 GROUP BY a.name`);
    const queries = (await this.db.one(`SELECT count(*)::int n FROM loan_queries WHERE resolved_on IS NULL AND raised_on < ${today} - 2`)).n;
    const parts = [miss.length ? `${miss.reduce((s: number, m: any) => s + m.n, 0)} files without today's report (${miss.map((m: any) => m.name).join(', ')})` : null, overdue ? `${overdue} follow-ups overdue` : null,
      expired.length ? `assignment ended: ${expired.map((e: any) => `${e.name} (${e.n})`).join(', ')}` : null, queries ? `${queries} bank queries open > 2 days` : null].filter(Boolean);
    if (parts.length && mgr.length) await this.notify.send(mgr, 'Home loans – today', parts.join(' · '), 'loan').catch(() => {});
    return { agents_reminded: miss.length, overdue, expired: expired.length, queries };
  }
}
