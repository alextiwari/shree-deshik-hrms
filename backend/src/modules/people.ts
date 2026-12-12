import { BadRequestException, ConflictException, Body, Controller, Delete, ForbiddenException, Get, NotFoundException, OnModuleDestroy, OnModuleInit, Param, Patch, Post, Put, Query, UploadedFile, UploadedFiles, UseInterceptors } from '@nestjs/common';
import { FileInterceptor, FilesInterceptor } from '@nestjs/platform-express';
import ExcelJS from 'exceljs';
import JSZip from 'jszip';
import { Db } from '../core/db';
import { Audit } from '../core/audit';
import { Notify } from '../core/notify';
import { Files } from '../core/files';
import { AuthUser, Perm, User, can, requireEmployee, scopeFilter } from '../core/auth';
import { decrypt, encrypt, mask } from '../core/crypto';
import { idParam, pick } from '../core/validate';
import { birthdaySettings } from './birthdays';
import { mailConfig, sendMail } from '../core/mail';
import { istDate } from './calc';

/**
 * Family members & health insurance per employee (with Excel import and policy-PDF matching),
 * email (SMTP) settings for password codes, birthday wishes and policy-renewal reminders.
 * Aadhaar is stored encrypted; full Aadhaar and medical declarations are shown only to people with
 * 'employees.sensitive' (Super Admin, Founder, Director, HR, Accountant) — and to the employee for their own record.
 */
const istHM = () => new Date().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kolkata' });
const REL: Record<string, string> = { self: 'Self', wife: 'Wife', husband: 'Husband', spouse: 'Spouse', son: 'Son', daughter: 'Daughter', child: 'Child', mother: 'Mother', father: 'Father', brother: 'Brother', sister: 'Sister' };
const relation = (r: any) => { const k = String(r ?? '').trim().toLowerCase(); return REL[k] ?? (k ? k[0].toUpperCase() + k.slice(1) : 'Other'); };
const title = (s: string) => s.toLowerCase().replace(/\s+/g, ' ').trim().replace(/(^|\s)\S/g, x => x.toUpperCase());
const tokens = (s: string) => String(s ?? '').toLowerCase().replace(/\(.*?\)/g, ' ').replace(/[^a-z\s]/g, ' ').split(/\s+/).filter(w => w.length >= 2 && !['bhai', 'ji', 'mr', 'mrs', 'shri'].includes(w));
const dateOf = (v: any): string | null => {
  if (!v) return null; if (v instanceof Date) return isNaN(+v) ? null : v.toISOString().slice(0, 10);
  const m = String(v).match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/); if (m) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  return /^\d{4}-\d{2}-\d{2}/.test(String(v)) ? String(v).slice(0, 10) : null;
};
const aadhaarOf = (v: any) => { const d = String(v ?? '').replace(/\D/g, ''); return d.length === 12 ? d : null; };
const money = (v: any) => { const n = Number(String(v ?? '').replace(/[^\d.]/g, '')); return Number.isFinite(n) && n > 0 ? n : null; };
const cellText = (v: any): any => v && typeof v === 'object' && !(v instanceof Date) ? (v.result ?? v.text ?? (v.richText ? v.richText.map((x: any) => x.text).join('') : v.hyperlink ?? '')) : v;

/** Loads .xlsx; files made by some tools have Excel "tables" ExcelJS cannot read — those table parts are removed and the file is read again. */
async function loadXlsx(buf: Buffer) {
  const wb = new ExcelJS.Workbook();
  try { await wb.xlsx.load(buf as any); return wb; } catch { /* retry without tables */ }
  try {
    const zip = await JSZip.loadAsync(buf);
    for (const n of Object.keys(zip.files)) if (/^xl\/tables\//.test(n)) zip.remove(n);
    for (const n of Object.keys(zip.files).filter(n => /^xl\/worksheets\/_rels\/.*\.rels$/.test(n))) {
      const x = await zip.file(n)!.async('string'); zip.file(n, x.replace(/<Relationship [^>]*\/table"?[^>]*\/>/g, '').replace(/<Relationship [^>]*tables\/[^>]*\/>/g, ''));
    }
    for (const n of Object.keys(zip.files).filter(n => /^xl\/worksheets\/sheet\d+\.xml$/.test(n))) {
      const x = await zip.file(n)!.async('string'); zip.file(n, x.replace(/<tableParts[\s\S]*?<\/tableParts>/g, '').replace(/<tableParts[^>]*\/>/g, ''));
    }
    const ct = await zip.file('[Content_Types].xml')?.async('string'); if (ct) zip.file('[Content_Types].xml', ct.replace(/<Override [^>]*\/xl\/tables\/[^>]*\/>/g, ''));
    const wb2 = new ExcelJS.Workbook(); await wb2.xlsx.load(await zip.generateAsync({ type: 'nodebuffer' }) as any); return wb2;
  } catch { throw new BadRequestException('This is not a valid .xlsx file'); }
}

type Person = { name: string; relation: string; dob: string | null; aadhaar: string | null; marital?: string | null };
type Holder = { excel_name: string; self: Person | null; family: Person[] };
type Policy = { holder: string; insurer?: string; policy_no: string; plan?: string; cover_type?: string; start_date?: string | null; end_date?: string | null; premium?: number | null; payment_mode?: string; premium_due_date?: string | null; premium_paid_at?: string | null; premium_status?: string; insurer_contact_name?: string; insurer_contact_phone?: string; insurer_email?: string; sum_insured?: string; nominee?: string; nominee_share?: string; medical_notes?: string | null; source_pdf?: string; members: Person[] & { medical?: string }[] };

@Controller()
export class PeopleController implements OnModuleInit, OnModuleDestroy {
  private timer?: NodeJS.Timeout; private sent = new Set<string>();
  constructor(private db: Db, private audit: Audit, private notify: Notify, private files: Files) {}
  onModuleInit() { if (process.env.NODE_ENV !== 'test') this.timer = setInterval(() => this.tick().catch(e => console.warn('people tick', e.message)), 60_000); }
  onModuleDestroy() { if (this.timer) clearInterval(this.timer); }

  // ================= Email (SMTP) settings — used for password codes
  @Perm('settings.manage') @Get('settings/mail') async getMail() { const c = await mailConfig(this.db); return { ...c, pass: undefined, has_pass: !!c.pass }; }
  @Perm('settings.manage') @Put('settings/mail') async putMail(@Body() b: any, @User() u: AuthUser) {
    const d = pick(b, { host: 'string', port: { type: 'int', min: 1, max: 65535 }, secure: 'bool', user: 'string', from_name: 'string', pass: 'string' }, true);
    const { pass, ...rest } = d;
    await this.db.q(`INSERT INTO system_settings(key, value) VALUES ('mail',$1) ON CONFLICT (key) DO UPDATE SET value=system_settings.value || $1`, [rest]);
    if (pass) await this.db.q(`INSERT INTO system_settings(key, value) VALUES ('mail_secret',$1) ON CONFLICT (key) DO UPDATE SET value=$1`, [{ pass: encrypt(pass) }]);
    await this.audit.log(u, 'update', 'system_settings', 'mail', null, { ...rest, pass: pass ? '(changed)' : undefined }); return this.getMail();
  }
  @Perm('settings.manage') @Post('settings/mail/test') async testMail(@Body() b: any) {
    const d = pick(b, { to: { type: 'email', required: true } });
    try { await sendMail(this.db, d.to, 'SDI HRMS – test email ✓', 'Email is working. Password codes will be sent from this mailbox.\nEmail ठीक चल रहा है ✓'); return { ok: true }; }
    catch (e: any) { throw new BadRequestException(`Email not sent: ${e?.message ?? e}`); }
  }

  // ================= Family & insurance — read
  private async bundle(eid: number, full: boolean, self: boolean) {
    const fam = await this.db.q('SELECT * FROM employee_family WHERE employee_id=$1 ORDER BY CASE relation WHEN \'Wife\' THEN 1 WHEN \'Husband\' THEN 1 WHEN \'Spouse\' THEN 1 WHEN \'Son\' THEN 2 WHEN \'Daughter\' THEN 2 WHEN \'Child\' THEN 2 WHEN \'Mother\' THEN 3 WHEN \'Father\' THEN 3 ELSE 4 END, date_of_birth', [eid]);
    const pol = await this.db.q('SELECT * FROM insurance_policies WHERE employee_id=$1 ORDER BY end_date DESC NULLS LAST', [eid]);
    const mem = pol.length ? await this.db.q('SELECT * FROM insurance_members WHERE policy_id = ANY($1) ORDER BY id', [pol.map((p: any) => p.id)]) : [];
    const today = istDate();
    return {
      family: fam.map((f: any) => { const a = decrypt(f.aadhaar_enc); const { aadhaar_enc, ...r } = f; return { ...r, aadhaar: full ? a : mask(a), has_aadhaar: !!a }; }),
      policies: pol.map((p: any) => ({ ...p, medical_notes: full || self ? p.medical_notes : (p.medical_notes ? '(restricted)' : null),
        status: !p.end_date ? 'active' : p.end_date < today ? 'expired' : (Date.parse(p.end_date) - Date.parse(today)) / 86400000 <= 30 ? 'renew_soon' : 'active',
        members: mem.filter((m: any) => m.policy_id === p.id).map((m: any) => ({ ...m, medical_note: full || self ? m.medical_note : (m.medical_note ? '(restricted)' : null) })) })),
    };
  }
  @Perm('employees.read') @Get('employees/:id/family-insurance') async getFor(@Param('id') id: string, @User() u: AuthUser) {
    const p: any[] = [idParam(id)]; const e = await this.db.one(`SELECT e.id FROM employees e WHERE e.id=$1 AND ${scopeFilter(u, 'e', p)}`, p);
    if (!e) throw new NotFoundException('Employee not found or outside your scope');
    return this.bundle(e.id, can(u, 'employees.sensitive'), u.employeeId === e.id);
  }
  @Get('me/family-insurance') async mine(@User() u: AuthUser) { return this.bundle(requireEmployee(u), false, true); }

  // ================= Family — write (HR, or the employee for their own family)
  private famSchema = { name: { type: 'string', required: true, maxLen: 120 }, relation: { type: 'string', required: true, maxLen: 30 }, date_of_birth: 'date', aadhaar: 'string', phone: 'string', notes: 'text' } as const;
  private async saveFamily(eid: number, b: any, u: AuthUser, id?: number) {
    const d = pick(b, this.famSchema as any, !!id);
    if (d.aadhaar !== undefined) { const a = d.aadhaar ? aadhaarOf(d.aadhaar) : null; if (d.aadhaar && !a) throw new BadRequestException('Aadhaar must be 12 digits'); d.aadhaar_enc = encrypt(a); delete d.aadhaar; }
    if (d.relation) d.relation = relation(d.relation); if (d.name) d.name = d.name.trim();
    let row;
    if (id) {
      const keys = Object.keys(d); if (!keys.length) throw new BadRequestException('Nothing to change');
      row = await this.db.one(`UPDATE employee_family SET ${keys.map((k, i) => `${k}=$${i + 3}`).join(', ')}, updated_at=now() WHERE id=$1 AND employee_id=$2 RETURNING id`, [id, eid, ...keys.map(k => d[k])]);
      if (!row) throw new NotFoundException();
    } else {
      try { row = await this.db.one(`INSERT INTO employee_family(employee_id, name, relation, date_of_birth, aadhaar_enc, phone, notes) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`, [eid, d.name, d.relation, d.date_of_birth ?? null, d.aadhaar_enc ?? null, d.phone ?? null, d.notes ?? null]); }
      catch { throw new BadRequestException('This family member is already added'); }
    }
    await this.audit.log(u, id ? 'update' : 'create', 'employee_family', row.id, null, { ...d, aadhaar_enc: d.aadhaar_enc ? '(set)' : undefined });
    return { id: row.id };
  }
  @Perm('employees.write') @Post('employees/:id/family') addFor(@Param('id') id: string, @Body() b: any, @User() u: AuthUser) { return this.saveFamily(idParam(id), b, u); }
  @Perm('employees.write') @Patch('employees/:id/family/:fid') editFor(@Param('id') id: string, @Param('fid') fid: string, @Body() b: any, @User() u: AuthUser) { return this.saveFamily(idParam(id), b, u, idParam(fid)); }
  @Perm('employees.write') @Delete('employees/:id/family/:fid') async delFor(@Param('id') id: string, @Param('fid') fid: string, @User() u: AuthUser) {
    await this.db.q('DELETE FROM employee_family WHERE id=$1 AND employee_id=$2', [idParam(fid), idParam(id)]); await this.audit.log(u, 'delete', 'employee_family', idParam(fid)); return { ok: true };
  }
  @Post('me/family') addMine(@Body() b: any, @User() u: AuthUser) { return this.saveFamily(requireEmployee(u), b, u); }
  @Patch('me/family/:fid') editMine(@Param('fid') fid: string, @Body() b: any, @User() u: AuthUser) { return this.saveFamily(requireEmployee(u), b, u, idParam(fid)); }
  @Delete('me/family/:fid') async delMine(@Param('fid') fid: string, @User() u: AuthUser) {
    await this.db.q('DELETE FROM employee_family WHERE id=$1 AND employee_id=$2', [idParam(fid), requireEmployee(u)]); await this.audit.log(u, 'delete', 'employee_family', idParam(fid)); return { ok: true };
  }

  // ================= Insurance — write (HR / Admin)
  @Perm('employees.write') @Post('employees/:id/insurance') async addPolicy(@Param('id') id: string, @Body() b: any, @User() u: AuthUser) {
    const eid = idParam(id);
    const d = pick(b, { insurer: 'string', plan: 'string', policy_no: { type: 'string', required: true }, cover_type: 'string', start_date: 'date', end_date: 'date', premium: { type: 'money', min: 0 }, payment_mode: 'string', sum_insured: 'string', nominee: 'string', nominee_share: 'string', medical_notes: 'text', premium_due_date: 'date', premium_paid_at: 'date', premium_status: 'string', insurer_contact_name: 'string', insurer_contact_phone: 'string', insurer_email: 'email', tpa_name: 'string', tpa_phone: 'string', members: 'json' });
    if (d.premium_status && !['pending','paid','not_applicable'].includes(d.premium_status)) throw new BadRequestException('Premium status must be pending, paid or not applicable');
    if (typeof d.members === 'string') { try { d.members = JSON.parse(d.members); } catch { d.members = []; } }
    const other = await this.db.one(`SELECT p.id, e.first_name || ' ' || COALESCE(e.last_name,'') name, e.employee_code FROM insurance_policies p JOIN employees e ON e.id=p.employee_id WHERE p.policy_no=$1 AND p.employee_id<>$2`, [d.policy_no.trim().toUpperCase(), eid]);
    if (other) throw new ConflictException(`Policy ${d.policy_no.trim().toUpperCase()} is already with ${other.name.trim()} (${other.employee_code}). To move it, use Edit → Employee on the Health Insurance page.`);
    const p = await this.upsertPolicy(eid, { ...d, policy_no: d.policy_no.trim().toUpperCase() }, (Array.isArray(d.members) ? d.members : []).map((m: any) => ({ name: String(m.name ?? ''), relation: relation(m.relation), dob: dateOf(m.date_of_birth), aadhaar: null, medical: m.medical_note ?? null })).filter((m: any) => m.name));
    if (d.tpa_name !== undefined || d.tpa_phone !== undefined) await this.db.q('UPDATE insurance_policies SET tpa_name=COALESCE($2, tpa_name), tpa_phone=COALESCE($3, tpa_phone) WHERE id=$1', [p, d.tpa_name ?? null, d.tpa_phone ?? null]);
    await this.audit.log(u, 'upsert', 'insurance_policies', p); return { id: p };
  }
  /** Edit a policy from the Health Insurance register – any field, the covered members, or move it to the right employee (wrong person by mistake). */
  @Perm('employees.write') @Patch('insurance/:id') async editPolicy(@Param('id') id: string, @Body() b: any, @User() u: AuthUser) {
    const pid = idParam(id); const before = await this.db.one('SELECT * FROM insurance_policies WHERE id=$1', [pid]); if (!before) throw new NotFoundException('Policy not found');
    const d = pick(b, { employee_id: 'int', insurer: 'string', plan: 'string', policy_no: 'string', cover_type: 'string', start_date: 'date', end_date: 'date', premium: { type: 'money', min: 0 }, payment_mode: 'string', sum_insured: 'string', nominee: 'string', nominee_share: 'string',
      premium_due_date: 'date', premium_paid_at: 'date', premium_status: 'string', insurer_contact_name: 'string', insurer_contact_phone: 'string', insurer_email: 'email', tpa_name: 'string', tpa_phone: 'string', members: 'json', move_reason: 'text' }, true);
    if (d.premium_status && !['pending', 'paid', 'not_applicable'].includes(d.premium_status)) throw new BadRequestException('Premium status must be pending, paid or not applicable');
    if (d.policy_no !== undefined) { d.policy_no = String(d.policy_no ?? '').trim().toUpperCase(); if (!d.policy_no) throw new BadRequestException('Policy number is required');
      if (await this.db.one('SELECT 1 FROM insurance_policies WHERE policy_no=$1 AND id<>$2', [d.policy_no, pid])) throw new ConflictException('Another policy already has this number'); }
    if (d.start_date && d.end_date && d.end_date < d.start_date) throw new BadRequestException('Valid until must be after valid from');
    const moving = d.employee_id && d.employee_id !== before.employee_id;
    if (moving) { const e = await this.db.one('SELECT id FROM employees WHERE id=$1', [d.employee_id]); if (!e) throw new BadRequestException('Employee not found'); }
    let members = d.members; delete d.members; const reason = d.move_reason; delete d.move_reason;
    if (typeof members === 'string') { try { members = JSON.parse(members); } catch { members = undefined; } }
    await this.db.tx(async c => {
      const keys = Object.keys(d).filter(k => d[k] !== undefined);
      if (keys.length) await c.query(`UPDATE insurance_policies SET ${keys.map((k, i) => `${k}=$${i + 2}`).join(', ')}, updated_at=now() WHERE id=$1`, [pid, ...keys.map(k => d[k] === '' ? null : d[k])]);
      if (Array.isArray(members)) {
        await c.query('DELETE FROM insurance_members WHERE policy_id=$1', [pid]);
        for (const m of members) { const n = String(m?.name ?? '').trim(); if (!n) continue; await c.query('INSERT INTO insurance_members(policy_id, name, relation, date_of_birth) VALUES ($1,$2,$3,$4)', [pid, title(n), relation(m.relation), dateOf(m.date_of_birth)]); }
      }
      if (moving) {
        // the policy PDF and its document entry follow the policy to the right employee
        if (before.file_id) await c.query('UPDATE files SET owner_employee_id=$2 WHERE id=$1', [before.file_id, d.employee_id]);
        await c.query(`UPDATE employee_documents SET employee_id=$2 WHERE employee_id=$1 AND doc_type=$3`, [before.employee_id, d.employee_id, `Health insurance policy ${before.policy_no}`]);
      }
      if (d.policy_no && d.policy_no !== before.policy_no) await c.query(`UPDATE employee_documents SET doc_type=$3 WHERE employee_id=$1 AND doc_type=$2`, [d.employee_id ?? before.employee_id, `Health insurance policy ${before.policy_no}`, `Health insurance policy ${d.policy_no}`]);
    });
    await this.audit.log(u, moving ? 'move' : 'update', 'insurance_policies', pid, { employee_id: before.employee_id, policy_no: before.policy_no }, { ...d, members: Array.isArray(members) ? members.length : undefined, reason: reason ?? undefined });
    return { id: pid, moved: !!moving };
  }
  @Perm('employees.write') @Delete('insurance/:id') async delPolicy(@Param('id') id: string, @User() u: AuthUser) { await this.db.q('DELETE FROM insurance_policies WHERE id=$1', [idParam(id)]); await this.audit.log(u, 'delete', 'insurance_policies', idParam(id)); return { ok: true }; }
  @Perm('employees.write') @Post('insurance/:id/file') @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 15 << 20 } }))
  async policyFile(@Param('id') id: string, @UploadedFile() file: any, @User() u: AuthUser) {
    const p = await this.db.one('SELECT * FROM insurance_policies WHERE id=$1', [idParam(id)]); if (!p) throw new NotFoundException();
    return this.attachPdf(p, file, u);
  }
  private async attachPdf(p: any, file: any, u: AuthUser) {
    const f = await this.files.save(file, 'document', p.employee_id, u);
    await this.db.q('UPDATE insurance_policies SET file_id=$2, updated_at=now() WHERE id=$1', [p.id, f.id]);
    await this.db.q(`DELETE FROM employee_documents WHERE employee_id=$1 AND doc_type=$2`, [p.employee_id, `Health insurance policy ${p.policy_no}`]);
    await this.db.q(`INSERT INTO employee_documents(employee_id, doc_type, file_id, expiry_date, status, verified_by, verified_at) VALUES ($1,$2,$3,$4,'verified',$5,now())`, [p.employee_id, `Health insurance policy ${p.policy_no}`, f.id, p.end_date, u.userId]);
    await this.audit.log(u, 'attach_pdf', 'insurance_policies', p.id, null, { file: f.id });
    return { policy_id: p.id, policy_no: p.policy_no, file_id: f.id };
  }
  private async upsertPolicy(eid: number, d: any, members: any[]) {
    const r = await this.db.one(`INSERT INTO insurance_policies(employee_id, insurer, plan, policy_no, cover_type, start_date, end_date, premium, payment_mode, sum_insured, nominee, nominee_share, medical_notes, source_pdf, premium_due_date, premium_paid_at, premium_status, insurer_contact_name, insurer_contact_phone, insurer_email)
      VALUES ($1,COALESCE($2,'Care Health Insurance'),$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,COALESCE($17,'pending'),$18,$19,$20)
      ON CONFLICT (policy_no) DO UPDATE SET employee_id=EXCLUDED.employee_id, insurer=EXCLUDED.insurer, plan=COALESCE(EXCLUDED.plan, insurance_policies.plan), cover_type=COALESCE(EXCLUDED.cover_type, insurance_policies.cover_type),
        start_date=COALESCE(EXCLUDED.start_date, insurance_policies.start_date), end_date=COALESCE(EXCLUDED.end_date, insurance_policies.end_date), premium=COALESCE(EXCLUDED.premium, insurance_policies.premium),
        payment_mode=COALESCE(EXCLUDED.payment_mode, insurance_policies.payment_mode), sum_insured=COALESCE(EXCLUDED.sum_insured, insurance_policies.sum_insured), nominee=COALESCE(EXCLUDED.nominee, insurance_policies.nominee),
        nominee_share=COALESCE(EXCLUDED.nominee_share, insurance_policies.nominee_share), medical_notes=COALESCE(EXCLUDED.medical_notes, insurance_policies.medical_notes), source_pdf=COALESCE(EXCLUDED.source_pdf, insurance_policies.source_pdf),
        premium_due_date=COALESCE(EXCLUDED.premium_due_date, insurance_policies.premium_due_date), premium_paid_at=COALESCE(EXCLUDED.premium_paid_at, insurance_policies.premium_paid_at),
        premium_status=CASE WHEN $17 IS NOT NULL THEN EXCLUDED.premium_status ELSE insurance_policies.premium_status END, insurer_contact_name=COALESCE(EXCLUDED.insurer_contact_name, insurance_policies.insurer_contact_name),
        insurer_contact_phone=COALESCE(EXCLUDED.insurer_contact_phone, insurance_policies.insurer_contact_phone), insurer_email=COALESCE(EXCLUDED.insurer_email, insurance_policies.insurer_email), updated_at=now()
      RETURNING id`, [eid, d.insurer ?? null, d.plan ?? null, d.policy_no, d.cover_type ?? null, d.start_date ?? null, d.end_date ?? null, d.premium ?? null, d.payment_mode ?? null, d.sum_insured ?? null, d.nominee ?? null, d.nominee_share ?? null, d.medical_notes ?? null, d.source_pdf ?? null, d.premium_due_date ?? null, d.premium_paid_at ?? null, d.premium_status ?? null, d.insurer_contact_name ?? null, d.insurer_contact_phone ?? null, d.insurer_email ?? null]);
    if (members.length) {
      await this.db.q('DELETE FROM insurance_members WHERE policy_id=$1', [r.id]);
      for (const m of members) await this.db.q('INSERT INTO insurance_members(policy_id, name, relation, date_of_birth, medical_note) VALUES ($1,$2,$3,$4,$5)', [r.id, title(m.name), m.relation, m.dob, m.medical && !/^none/i.test(m.medical) ? m.medical : null]);
    }
    return r.id as number;
  }

  // ================= Excel import (Insurance workbook or Employee Records workbook): preview first, then apply
  @Perm('employees.write') @Post('insurance-import') @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 10 << 20 } }))
  async importX(@UploadedFile() file: any, @Body() b: any, @User() u: AuthUser) {
    if (!file?.buffer?.length) throw new BadRequestException('Choose the Excel file');
    const wb = await loadXlsx(file.buffer);
    const { holders, policies } = this.parse(wb);
    if (!holders.length && !policies.length) throw new BadRequestException('No employee / family rows found in this Excel');
    const emps = await this.db.q(`SELECT e.id, e.first_name, e.last_name, e.employee_code FROM employees e WHERE e.status <> 'exited'`);
    let mapping: Record<string, number | null> = {}; try { mapping = typeof b.mapping === 'string' ? JSON.parse(b.mapping) : (b.mapping ?? {}); } catch { mapping = {}; }
    // policy holder names are often written differently ("Ahir Jaykumar Kalpeshbhai" vs "JAYKUMAR KALPESHBHAI AHI") → attach each policy to the closest register name
    for (const p of policies) { const c = holders.map(h => ({ h, s: this.score(p.holder, h.excel_name) })).sort((a, b) => b.s - a.s)[0]; if (c && c.s >= 2) p.holder = c.h.excel_name; }
    const names: string[] = []; for (const n of [...holders.map(h => h.excel_name), ...policies.map(p => p.holder)]) if (!names.some(x => x.toLowerCase() === n.toLowerCase())) names.push(n);
    const match: Record<string, any> = {};
    for (const n of names) match[n] = n in mapping ? emps.find((e: any) => e.id === Number(mapping[n])) ?? null : this.best(n, emps, holders);
    const preview = names.map(n => {
      const h = holders.find(x => x.excel_name === n);
      return { excel_name: title(n), key: n, employee_id: match[n]?.id ?? null, employee: match[n] ? `${match[n].first_name} ${match[n].last_name ?? ''}`.trim() + ` (${match[n].employee_code})` : null,
        self_aadhaar: !!h?.self?.aadhaar, dob: h?.self?.dob ?? null, family: h?.family.map(f => `${title(f.name)} (${f.relation})`) ?? [], policies: policies.filter(p => p.holder === n).map(p => p.policy_no) };
    });
    if (String(b.apply) !== '1' && String(b.apply) !== 'true') return { preview, employees: emps.map((e: any) => ({ id: e.id, name: `${e.first_name} ${e.last_name ?? ''}`.trim(), code: e.employee_code })), policies: policies.length };
    let fam = 0, pol = 0, selfUpd = 0;
    for (const h of holders) {
      const e = match[h.excel_name]; if (!e) continue;
      if (h.self) {
        const set: string[] = []; const p: any[] = [e.id];
        if (h.self.aadhaar) { p.push(encrypt(h.self.aadhaar)); set.push(`aadhaar_enc=$${p.length}`); }
        if (h.self.dob) { p.push(h.self.dob); set.push(`date_of_birth=$${p.length}`); }
        if (set.length) { await this.db.q(`UPDATE employees SET ${set.join(', ')}, updated_at=now() WHERE id=$1`, p); selfUpd++; }
      }
      for (const f of h.family) {
        await this.db.q(`INSERT INTO employee_family(employee_id, name, relation, date_of_birth, aadhaar_enc) VALUES ($1,$2,$3,$4,$5)
          ON CONFLICT (employee_id, lower(name)) DO UPDATE SET relation=EXCLUDED.relation, date_of_birth=COALESCE(EXCLUDED.date_of_birth, employee_family.date_of_birth), aadhaar_enc=COALESCE(EXCLUDED.aadhaar_enc, employee_family.aadhaar_enc), updated_at=now()`,
          [e.id, title(f.name), f.relation, f.dob, encrypt(f.aadhaar)]); fam++;
      }
    }
    for (const p of policies) { const e = match[p.holder]; if (!e) continue; await this.upsertPolicy(e.id, p, p.members); pol++; }
    await this.audit.log(u, 'insurance_import', 'employees', null, null, { employees: selfUpd, family: fam, policies: pol });
    return { ok: true, employees_updated: selfUpd, family_saved: fam, policies_saved: pol, skipped: preview.filter(p => !p.employee_id).map(p => p.excel_name) };
  }
  private score(a: string, b: string) {
    const x = tokens(a), y = tokens(b); let s = 0;
    for (const t of x) if (y.some(w => w === t || (Math.min(w.length, t.length) >= 3 && (w.startsWith(t) || t.startsWith(w))))) s++;
    return s;
  }
  private best(n: string, emps: any[], _h: Holder[]) {
    const scored = emps.map((e: any) => ({ e, s: this.score(n, `${e.first_name} ${e.last_name ?? ''}`), first: tokens(n).includes(tokens(e.first_name)[0] ?? '#') })).filter(x => x.s > 0).sort((a, b) => b.s - a.s);
    if (!scored.length) return null;
    if (scored[0].s >= 2 && (scored.length === 1 || scored[1].s < scored[0].s)) return scored[0].e;
    const firsts = scored.filter(x => x.first); if (firsts.length === 1) return firsts[0].e;
    return scored.length === 1 && scored[0].s >= 1 ? scored[0].e : null;
  }
  private rowsOf(ws: ExcelJS.Worksheet, must: string[]) {
    let hdr = -1; let cols: Record<string, number> = {};
    ws.eachRow({ includeEmpty: false }, (row, i) => {
      if (hdr > 0) return; const vals = (row.values as any[]).map(v => String(cellText(v) ?? '').trim().toLowerCase());
      if (must.every(m => vals.some(v => v === m))) { hdr = i; cols = {}; vals.forEach((v, j) => { if (v && !(v in cols)) cols[v] = j; }); }
    });
    if (hdr < 0) return null;
    const out: Record<string, any>[] = [];
    ws.eachRow({ includeEmpty: false }, (row, i) => { if (i <= hdr) return; const o: Record<string, any> = {}; for (const [k, j] of Object.entries(cols)) o[k] = cellText(row.getCell(j).value); out.push(o); });
    return out;
  }
  private parse(wb: ExcelJS.Workbook): { holders: Holder[]; policies: Policy[] } {
    const holders: Holder[] = []; const policies: Policy[] = [];
    const H = (n: string) => { const k = String(n).trim().replace(/\s+/g, ' '); let h = holders.find(x => x.excel_name.toLowerCase() === k.toLowerCase()); if (!h) { h = { excel_name: k, self: null, family: [] }; holders.push(h); } return h; };
    const add = (h: Holder, p: Person) => { if (p.relation === 'Self') h.self = h.self ?? p; else if (!h.family.some(f => f.name.toLowerCase() === p.name.toLowerCase())) h.family.push(p); };
    for (const ws of wb.worksheets) {
      // (1) consolidated KYC sheet
      const kyc = this.rowsOf(ws, ['employee / policyholder', 'member name', 'relation']);
      if (kyc) {
        for (const r of kyc) {
          const holder = String(r['employee / policyholder'] ?? '').trim(); const name = String(r['member name'] ?? '').trim();
          if (!holder || !name || /^(employee name|important)/i.test(name) || /^important/i.test(holder) || /:$/.test(holder)) continue;
          add(H(holder), { name, relation: relation(r['relation']), dob: dateOf(r['date of birth']), aadhaar: aadhaarOf(r['aadhaar number']), marital: r['marital status'] ?? null });
        }
        continue;
      }
      // (2) Policy register
      const reg = this.rowsOf(ws, ['policyholder', 'policy no.']);
      if (reg) {
        for (const r of reg) {
          const no = String(r['policy no.'] ?? '').trim().toUpperCase(); if (!/^[A-Z0-9-]{5,}$/.test(no)) continue;
          const med = [r['pre-existing / medical declaration'], r['other medical history']].map(x => String(x ?? '').trim()).filter(x => x && !/^none/i.test(x)).join('; ');
          policies.push({ holder: String(r['policyholder']).trim(), insurer: r['insurer'] ?? r['insurance company'] ?? undefined, policy_no: no, plan: r['plan'] ?? undefined, cover_type: r['cover type'] ?? undefined, start_date: dateOf(r['start date']), end_date: dateOf(r['end date']),
            premium: money(r['premium (₹)']), payment_mode: r['payment mode'] ?? undefined, premium_due_date: dateOf(r['premium due date']), premium_paid_at: dateOf(r['premium paid date']), premium_status: r['premium status'] ? (['paid','pending','not_applicable'].includes(String(r['premium status']).toLowerCase()) ? String(r['premium status']).toLowerCase() : 'pending') : undefined, insurer_contact_name: r['insurance contact name'] ?? undefined, insurer_contact_phone: r['insurance contact phone'] ?? undefined, insurer_email: r['insurance email'] ?? undefined, sum_insured: r['sum insured'] != null ? (typeof r['sum insured'] === 'number' ? `₹${Number(r['sum insured']).toLocaleString('en-IN')}` : String(r['sum insured'])) : undefined,
            nominee: r['nominee'] ?? undefined, nominee_share: r['nominee share'] ?? undefined, medical_notes: med || null, source_pdf: r['source pdf'] ?? undefined, members: [] as any });
        }
        continue;
      }
      // (3) Insured members
      const ins = this.rowsOf(ws, ['policy no.', 'insured member']);
      if (ins) { (ws as any).__members = ins; continue; }
      // (4) Employee Records register (SR NO | RELATION | EMPLOYEE NAME | DOB | AGE | AADHAR NO | MARTIAL STATUS) — a SELF row starts a new employee
      const recs = this.rowsOf(ws, ['relation', 'employee name']);
      if (recs) {
        let cur: Holder | null = null;
        for (const r of recs) {
          const name = String(r['employee name'] ?? '').trim(); const rel = relation(r['relation']); if (!name || /^employee name$/i.test(name)) continue;
          if (rel === 'Self') cur = H(name); if (!cur) continue;
          add(cur, { name, relation: rel, dob: dateOf(r['dob']), aadhaar: aadhaarOf(r['aadhar no'] ?? r['aadhaar no']), marital: r['martial status'] ?? r['marital status'] ?? null });
        }
      }
    }
    for (const ws of wb.worksheets) for (const r of ((ws as any).__members ?? []) as any[]) {
      const p = policies.find(x => x.policy_no === String(r['policy no.'] ?? '').trim().toUpperCase()); if (!p) continue;
      (p.members as any[]).push({ name: String(r['insured member']).trim(), relation: relation(r['relationship']), dob: dateOf(r['dob']), aadhaar: null, medical: r['medical declaration'] ?? null });
    }
    return { holders, policies };
  }

  // ================= Policy PDFs: upload many at once — matched by policy number in the file name or by the "Source PDF" name in the Excel
  @Perm('employees.write') @Post('insurance-pdfs') @UseInterceptors(FilesInterceptor('files', 30, { limits: { fileSize: 15 << 20 } }))
  async pdfs(@UploadedFiles() files: any[], @User() u: AuthUser) {
    if (!files?.length) throw new BadRequestException('Choose the policy PDF files');
    const pols = await this.db.q('SELECT * FROM insurance_policies');
    const out: any[] = [];
    for (const f of files) {
      const n = String(f.originalname ?? '').toLowerCase();
      const p = pols.find((x: any) => n.includes(String(x.policy_no).toLowerCase())) ?? pols.find((x: any) => x.source_pdf && (n === String(x.source_pdf).toLowerCase() || n.endsWith('-' + String(x.source_pdf).toLowerCase()) || String(x.source_pdf).toLowerCase().replace(/\.pdf$/, '') === n.replace(/\.pdf$/, '').replace(/\s*\(\d+\)$/, '')));
      if (!p) { out.push({ file: f.originalname, ok: false, reason: 'No policy matched – import the Excel first, or upload it from the employee\'s Family & Insurance tab' }); continue; }
      try { const r = await this.attachPdf(p, f, u); const e = await this.db.one('SELECT first_name, last_name FROM employees WHERE id=$1', [p.employee_id]); out.push({ file: f.originalname, ok: true, policy_no: r.policy_no, employee: `${e.first_name} ${e.last_name ?? ''}`.trim() }); }
      catch (e: any) { out.push({ file: f.originalname, ok: false, reason: e?.message ?? String(e) }); }
    }
    return out;
  }

  @Perm('employees.read') @Get('insurance') async all() {
    return this.db.q(`SELECT p.id, p.employee_id, e.first_name || ' ' || COALESCE(e.last_name,'') employee, e.employee_code, p.insurer, p.plan, p.policy_no, p.cover_type, p.start_date, p.end_date, p.premium, p.sum_insured, p.file_id,
        p.premium_due_date, p.premium_paid_at, p.premium_status, p.insurer_contact_name, p.insurer_contact_phone, p.insurer_email, p.payment_mode, p.nominee, p.nominee_share, p.tpa_name, p.tpa_phone,
        (SELECT count(*)::int FROM insurance_members m WHERE m.policy_id=p.id) members,
        COALESCE((SELECT json_agg(json_build_object('name',m.name,'relation',m.relation,'date_of_birth',m.date_of_birth) ORDER BY m.id) FROM insurance_members m WHERE m.policy_id=p.id),'[]'::json) covered_members
        FROM insurance_policies p JOIN employees e ON e.id=p.employee_id ORDER BY p.end_date NULLS LAST`);
  }
  @Perm('employees.read') @Get('insurance/missing') async missing() {
    return this.db.q(`SELECT e.id, e.employee_code, e.first_name || ' ' || COALESCE(e.last_name,'') name FROM employees e WHERE e.status <> 'exited' AND NOT EXISTS (SELECT 1 FROM insurance_policies p WHERE p.employee_id=e.id AND (p.end_date IS NULL OR p.end_date >= CURRENT_DATE)) ORDER BY e.first_name`);
  }

  // ================= Birthday: card on the employee's own phone that day
  @Get('me/celebration') async celebration(@User() u: AuthUser) {
    if (!u.employeeId) return { birthday: false };
    const e = await this.db.one(`SELECT first_name, date_of_birth, joining_date FROM employees WHERE id=$1`, [u.employeeId]);
    const today = istDate(); const md = today.slice(5);
    const bday = !!e?.date_of_birth && String(e.date_of_birth).slice(5, 10) === md;
    const anniv = !!e?.joining_date && String(e.joining_date).slice(5, 10) === md && String(e.joining_date) < today;
    const wishes = bday ? await this.db.one(`SELECT count(*)::int n FROM notifications WHERE category='birthday_wish' AND ref_id=$1 AND created_at > now() - interval '1 day'`, [u.employeeId]).then(r => r.n).catch(() => 0) : 0;
    return { birthday: bday, anniversary: anniv, name: e?.first_name ?? '', years: anniv ? Number(today.slice(0, 4)) - Number(String(e.joining_date).slice(0, 4)) : null, wishes };
  }

  // ================= Daily jobs: birthdays (day before + on the day) and policy renewals
  private async sendLang(ids: number[], hi: [string, string], en: [string, string], category: string, ref?: { type: string; id: number }) {
    if (!ids.length) return;
    const langs = await this.db.q('SELECT id, language FROM users WHERE id = ANY($1)', [ids]);
    const enIds = langs.filter((x: any) => x.language === 'en').map((x: any) => x.id); const hiIds = ids.filter(i => !enIds.includes(i));
    if (hiIds.length) await this.notify.send(hiIds, hi[0], hi[1], category, ref); if (enIds.length) await this.notify.send(enIds, en[0], en[1], category, ref);
  }
  async birthdays(day: string) {
    const tomorrow = new Date(Date.parse(day) + 86400000).toISOString().slice(0, 10);
    const q = (d: string) => this.db.q(`SELECT e.id, e.first_name, e.first_name || ' ' || COALESCE(e.last_name,'') name, g.name designation, (SELECT u.id FROM users u WHERE u.employee_id=e.id AND u.is_active) user_id
      FROM employees e LEFT JOIN designations g ON g.id=e.designation_id WHERE e.status <> 'exited' AND to_char(e.date_of_birth,'MM-DD')=to_char($1::date,'MM-DD')`, [d]);
    const bs = await birthdaySettings(this.db);
    const leaders = (await this.db.q(`SELECT u.id FROM users u JOIN roles r ON r.id=u.role_id WHERE u.is_active AND r.key = ANY($1)`, [bs.notify_roles])).map((x: any) => x.id);
    const everyone = (await this.db.q(`SELECT u.id FROM users u WHERE u.is_active`)).map((x: any) => x.id);
    const tom = await q(tomorrow);
    if (tom.length) await this.sendLang(leaders, ['🎂 कल जन्मदिन है', tom.map((b: any) => `कल ${b.name.trim()}${b.designation ? ` (${b.designation})` : ''} का जन्मदिन है`).join('\n') + '\nचाहें तो wish / छोटा celebration plan कर लें।'],
      ['🎂 Birthday tomorrow', tom.map((b: any) => `Tomorrow is ${b.name.trim()}'s birthday${b.designation ? ` (${b.designation})` : ''}`).join('\n') + '\nYou may plan a wish / small celebration.'], 'birthday');
    const tod = await q(day);
    for (const b of tod) {
      const n = b.name.trim();
      if (b.user_id) await this.sendLang([b.user_id], [`🎂 जन्मदिन मुबारक हो, ${b.first_name}!`, `Shree Deshik Infra परिवार की ओर से आपको जन्मदिन की हार्दिक शुभकामनाएँ 🎉\nआपका यह साल सेहत, ख़ुशी और सफलता से भरा हो। आपकी मेहनत से ही हमारी नींव मज़बूत है 🙏`],
        [`🎂 Happy Birthday, ${b.first_name}!`, `Warm wishes from the whole Shree Deshik Infra family 🎉\nMay this year bring you good health, happiness and success. Your hard work makes our foundation strong 🙏`], 'birthday_wish', { type: 'employees', id: b.id });
      const others = bs.announce ? everyone.filter((i: number) => i !== b.user_id) : [];
      await this.sendLang(others, ['🎉 आज जन्मदिन है', `आज ${n}${b.designation ? ` (${b.designation})` : ''} का जन्मदिन है 🎂 उन्हें wish ज़रूर करें!`], ['🎉 Birthday today', `Today is ${n}'s birthday${b.designation ? ` (${b.designation})` : ''} 🎂 Do wish them!`], 'birthday', { type: 'employees', id: b.id });
    }
    return { tomorrow: tom.length, today: tod.length };
  }
  async renewals(day: string) {
    const rows = await this.db.q(`SELECT p.*, e.first_name || ' ' || COALESCE(e.last_name,'') name, (SELECT u.id FROM users u WHERE u.employee_id=e.id AND u.is_active) user_id FROM insurance_policies p JOIN employees e ON e.id=p.employee_id
      WHERE p.end_date IN ($1::date + 30, $1::date + 7, $1::date + 1)`, [day]);
    const hr = (await this.db.q(`SELECT u.id FROM users u JOIN roles r ON r.id=u.role_id WHERE u.is_active AND r.key IN ('super_admin','admin','hr_manager','accountant')`)).map((x: any) => x.id);
    for (const p of rows) {
      const days = Math.round((Date.parse(String(p.end_date).slice(0, 10)) - Date.parse(day)) / 86400000);
      await this.sendLang(hr, ['🩺 Insurance renew करें', `${p.name.trim()} की health policy ${p.policy_no} ${days} दिन में ख़त्म होगी (${String(p.end_date).slice(0, 10)})।`], ['🩺 Renew insurance', `${p.name.trim()}'s health policy ${p.policy_no} ends in ${days} days (${String(p.end_date).slice(0, 10)}).`], 'insurance', { type: 'employees', id: p.employee_id });
      if (p.user_id) await this.sendLang([p.user_id], ['🩺 आपकी health policy', `आपकी policy ${p.policy_no} ${days} दिन में ख़त्म होगी। HR इसे renew करेगा।`], ['🩺 Your health policy', `Your policy ${p.policy_no} ends in ${days} days. HR will renew it.`], 'insurance');
    }
    const premiumRows = await this.db.q(`SELECT p.*, e.first_name || ' ' || COALESCE(e.last_name,'') name, (SELECT u.id FROM users u WHERE u.employee_id=e.id AND u.is_active) user_id
      FROM insurance_policies p JOIN employees e ON e.id=p.employee_id
      WHERE p.premium_status='pending' AND p.premium_due_date IN ($1::date + 30, $1::date + 7, $1::date + 1)`, [day]);
    const hrUsers = (await this.db.q(`SELECT u.id FROM users u JOIN roles r ON r.id=u.role_id WHERE u.is_active AND r.key IN ('super_admin','admin','hr_manager','accountant')`)).map((x: any) => x.id);
    for (const p of premiumRows) {
      const days = Math.round((Date.parse(String(p.premium_due_date).slice(0, 10)) - Date.parse(day)) / 86400000);
      await this.sendLang(hrUsers, ['💳 Insurance premium जमा करें', `${p.name.trim()} की policy ${p.policy_no} का premium ${days} दिन में due है (${String(p.premium_due_date).slice(0, 10)})। Amount: ₹${p.premium ?? '—'}`],
        ['💳 Insurance premium due', `${p.name.trim()}'s policy ${p.policy_no} premium is due in ${days} days (${String(p.premium_due_date).slice(0, 10)}). Amount: ₹${p.premium ?? '—'}`], 'insurance', { type: 'employees', id: p.employee_id });
    }
    return rows.length + premiumRows.length;
  }
  @Perm('settings.manage') @Post('jobs/birthdays/run') runBirthdays(@Body() b: any) { const d = pick(b, { date: 'date' }); return this.birthdays(d.date ?? istDate()); }
  private async tick() {
    const today = istDate(); const hm = istHM(); const once = (k: string) => { if (this.sent.has(k)) return false; this.sent.add(k); if (this.sent.size > 2000) this.sent.clear(); return true; };
    if (hm === '09:00' && once(`bd-${today}`)) {
      // also persisted, so a restart at 9:00 does not send twice
      const r = await this.db.q(`INSERT INTO system_settings(key, value) VALUES ($1, '{"done": true}') ON CONFLICT (key) DO NOTHING RETURNING key`, [`job_birthday_${today}`]);
      if (r.length) { await this.db.q(`DELETE FROM system_settings WHERE key LIKE 'job\\_%' AND key NOT LIKE $1`, [`%${today}`]).catch(() => {}); await this.birthdays(today); }
    }
    if (hm === '09:05' && once(`ins-${today}`)) {
      const r = await this.db.q(`INSERT INTO system_settings(key, value) VALUES ($1, '{"done": true}') ON CONFLICT (key) DO NOTHING RETURNING key`, [`job_insurance_${today}`]);
      if (r.length) await this.renewals(today);
    }
  }
}
