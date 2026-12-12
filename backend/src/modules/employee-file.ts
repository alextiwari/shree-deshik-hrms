import { BadRequestException, Body, ConflictException, Controller, ForbiddenException, Get, NotFoundException, Param, Put, Query, Res } from '@nestjs/common';
import fs from 'node:fs';
import path from 'node:path';
import PDFDocument from 'pdfkit';
import { PDFDocument as PdfLib, StandardFonts, rgb } from 'pdf-lib';
import { Db } from '../core/db';
import { Audit } from '../core/audit';
import { config } from '../core/config';
import { decrypt, mask } from '../core/crypto';
import { AuthUser, Perm, User, can, requireEmployee } from '../core/auth';
import { idParam, pick } from '../core/validate';
import { profileCompleteness } from './insurance-self';

/** Document kinds the employee file knows. `key` matches what the app uploads; HR-typed names are matched by the words in `match`. */
export const DOC_KINDS: { key: string; label: string; section: string; match: RegExp }[] = [
  { key: 'aadhaar', label: 'Aadhaar card', section: 'Identity', match: /^aadh?aa?r/ },
  { key: 'pan', label: 'PAN card', section: 'Identity', match: /^pan(_|$)/ },
  { key: 'photo_id', label: 'Driving licence / Voter ID / Passport', section: 'Identity', match: /photo_id|licen[cs]e|voter|passport/ },
  { key: 'bank_passbook', label: 'Bank passbook / cancelled cheque', section: 'Bank', match: /bank|passbook|cheque/ },
  { key: 'education', label: 'Education certificates', section: 'Education', match: /educat|degree|diploma|marksheet|ssc|hsc|10th|12th/ },
  { key: 'experience', label: 'Experience / relieving letters', section: 'Experience', match: /experience|relieving|previous/ },
  { key: 'resume', label: 'Resume / CV', section: 'Experience', match: /resume|^cv/ },
  { key: 'offer', label: 'Offer / appointment letter', section: 'Joining', match: /offer|appointment/ },
  { key: 'joining', label: 'Joining forms', section: 'Joining', match: /joining|nomination|declaration/ },
  { key: 'insurance', label: 'Health insurance policy', section: 'Insurance', match: /insurance/ },
];
const SECTIONS = ['Identity', 'Bank', 'Education', 'Experience', 'Joining', 'Insurance', 'Other documents'];
export const kindOf = (docType: string) => { const n = String(docType).toLowerCase().trim().replace(/[^a-z0-9]+/g, '_'); return DOC_KINDS.find(k => n === k.key || k.match.test(n)) ?? null; };
const docName = (t: string) => DOC_KINDS.find(k => k.key === t)?.label ?? t.replace(/_/g, ' ');
const DEFAULT_REQUIRED = ['aadhaar', 'pan', 'bank_passbook'];

/** #37 — complete employee file: one print-ready PDF (summary + verified originals), only when the profile is complete and required documents are verified. */
@Controller()
export class EmployeeFileController {
  constructor(private db: Db, private audit: Audit) {}

  private async required(): Promise<string[]> {
    const v = (await this.db.one(`SELECT value FROM system_settings WHERE key='employee_file'`))?.value;
    return Array.isArray(v?.required_docs) ? v.required_docs : DEFAULT_REQUIRED;
  }

  async status(eid: number) {
    const emp = await this.db.one('SELECT id, status FROM employees WHERE id=$1', [eid]); if (!emp) throw new NotFoundException('Employee not found');
    const prof = (await profileCompleteness(this.db, [eid])).get(eid) ?? { percent: 0, items: [] };
    const docs = await this.db.q('SELECT d.id, d.doc_type, d.status, d.remarks, d.created_at FROM employee_documents d WHERE d.employee_id=$1 ORDER BY d.id DESC', [eid]);
    const req = await this.required();
    const required = req.map(key => {
      const k = DOC_KINDS.find(x => x.key === key); const mine = docs.filter((d: any) => kindOf(d.doc_type)?.key === key);
      const st = mine.some((d: any) => d.status === 'verified') ? 'verified' : mine.some((d: any) => d.status === 'pending') ? 'pending' : mine.some((d: any) => d.status === 'rejected') ? 'rejected' : 'missing';
      return { key, label: k?.label ?? key, status: st, remarks: st === 'rejected' ? mine.find((d: any) => d.status === 'rejected')?.remarks ?? null : null };
    });
    const profileMissing = prof.items.filter((i: any) => i.status !== 'done');
    const reasons = [
      ...profileMissing.map((i: any) => `Profile: ${i.en} ${i.status === 'pending' ? 'is waiting for HR approval' : 'is missing'}`),
      ...required.filter(r => r.status !== 'verified').map(r => `Document: ${r.label} is ${r.status === 'missing' ? 'not uploaded' : r.status === 'pending' ? 'waiting for verification' : 'rejected' + (r.remarks ? ` (${r.remarks})` : '')}`),
    ];
    const done = prof.items.filter((i: any) => i.status === 'done').length;
    return { employee_id: eid, profile_percent: prof.items.length ? Math.round(100 * done / prof.items.length) : 0, profile: prof.items, required,
      documents: docs.map((d: any) => ({ ...d, kind: kindOf(d.doc_type)?.label ?? 'Other' })), eligible: reasons.length === 0, reasons };
  }

  @Perm('hr.lifecycle', 'employees.write') @Get('employees/:id/file-status') st(@Param('id') id: string) { return this.status(idParam(id)); }
  @Get('me/file-status') async mine(@User() u: AuthUser) { const s = await this.status(requireEmployee(u)); return { profile_percent: s.profile_percent, profile: s.profile, required: s.required, eligible: s.eligible }; }

  @Perm('hr.lifecycle', 'employees.write') @Get('settings/employee-file') async settings() { return { required_docs: await this.required(), kinds: DOC_KINDS.map(k => ({ key: k.key, label: k.label, section: k.section })) }; }
  @Perm('hr.lifecycle', 'employees.write') @Put('settings/employee-file') async setSettings(@Body() b: any, @User() u: AuthUser) {
    const d = pick(b, { required_docs: { type: 'string[]', required: true } });
    const bad = (d.required_docs as string[]).filter(k => !DOC_KINDS.some(x => x.key === k)); if (bad.length) throw new BadRequestException(`Unknown document: ${bad.join(', ')}`);
    const before = await this.required(); const v = { required_docs: [...new Set(d.required_docs as string[])] };
    await this.db.q(`INSERT INTO system_settings(key, value, updated_by, updated_at) VALUES ('employee_file', $1, $2, now()) ON CONFLICT (key) DO UPDATE SET value=$1, updated_by=$2, updated_at=now()`, [v, u.userId]);
    await this.audit.log(u, 'update', 'system_settings', 'employee_file', { required_docs: before }, v); return v;
  }

  /** The combined PDF. `action=print` / `download` / `preview` is recorded in the audit log. HR roles only (checked here, not just in the screen). */
  @Get('employees/:id/file.pdf') async pdf(@Param('id') id: string, @Query('action') action: string, @User() u: AuthUser, @Res() res: any) {
    if (!can(u, 'hr.lifecycle') && !can(u, 'employees.write')) throw new ForbiddenException('Only HR can export the employee file');
    const eid = idParam(id); const s = await this.status(eid);
    if (!s.eligible) throw new ConflictException({ message: 'The employee file is not ready yet', errors: s.reasons });
    const e = await this.db.one(`SELECT e.*, d.name department, g.name designation, st.name site, m.first_name || ' ' || COALESCE(m.last_name,'') manager
      FROM employees e LEFT JOIN departments d ON d.id=e.department_id LEFT JOIN designations g ON g.id=e.designation_id LEFT JOIN sites st ON st.id=e.site_id LEFT JOIN employees m ON m.id=e.reporting_manager_id WHERE e.id=$1`, [eid]);
    const family = await this.db.q('SELECT name, relation, date_of_birth FROM employee_family WHERE employee_id=$1 ORDER BY id', [eid]).catch(() => []);
    const docs = await this.db.q(`SELECT d.id, d.doc_type, d.status, d.created_at, f.stored_name, f.mime_type, f.original_name FROM employee_documents d JOIN files f ON f.id=d.file_id
      WHERE d.employee_id=$1 AND d.status='verified' ORDER BY d.id`, [eid]);
    const brand = await this.db.one('SELECT b.company_name, b.tagline, f.stored_name logo, f.mime_type FROM branding b LEFT JOIN files f ON f.id=b.logo_file_id WHERE b.id=1');
    const ordered = SECTIONS.flatMap(sec => docs.filter((d: any) => (kindOf(d.doc_type)?.section ?? 'Other documents') === sec).map((d: any) => ({ ...d, section: sec })));
    const ph = e.photo_file_id ? await this.db.one('SELECT stored_name, mime_type FROM files WHERE id=$1', [e.photo_file_id]) : null;
    const summary = await this.summaryPdf(e, family, ordered, brand, u, ph && /image\/(png|jpeg)/.test(ph.mime_type) ? path.join(config.storageDir, ph.stored_name) : null);
    const out = await PdfLib.load(summary); const helv = await out.embedFont(StandardFonts.Helvetica); const bold = await out.embedFont(StandardFonts.HelveticaBold);
    const label = (p: any, text: string) => { const t = text.replace(/[^\x20-\x7E]/g, ''); p.drawRectangle({ x: 0, y: p.getHeight() - 26, width: p.getWidth(), height: 26, color: rgb(0.08, 0.15, 0.29) }); p.drawText(t, { x: 14, y: p.getHeight() - 18, size: 10, font: bold, color: rgb(1, 1, 1) }); };
    for (const d of ordered) {
      const full = path.join(config.storageDir, d.stored_name); const title = `${d.section} - ${docName(d.doc_type)} (${d.original_name ?? ''})`;
      try {
        const buf = fs.readFileSync(full);
        if (d.mime_type === 'application/pdf') {
          const src = await PdfLib.load(buf, { ignoreEncryption: true }); const pages = await out.copyPages(src, src.getPageIndices());
          pages.forEach((p, i) => { out.addPage(p); if (i === 0) label(p, title); });
        } else if (/image\/(png|jpe?g)/.test(d.mime_type)) {
          const img = d.mime_type === 'image/png' ? await out.embedPng(buf) : await out.embedJpg(buf);
          const p = out.addPage([595.28, 841.89]); label(p, title);
          const sc = Math.min((595.28 - 60) / img.width, (841.89 - 90) / img.height, 1.5); const w = img.width * sc, h = img.height * sc;
          p.drawImage(img, { x: (595.28 - w) / 2, y: (841.89 - 40 - h) / 2, width: w, height: h });
        } else throw new Error('not a PDF or image');
      } catch {
        const p = out.addPage([595.28, 841.89]); label(p, title);
        p.drawText('This file could not be added here (protected or unsupported). Please print it separately from the Documents tab.', { x: 40, y: 760, size: 10, font: helv, maxWidth: 515, lineHeight: 14 });
      }
    }
    out.setTitle(`Employee file - ${e.employee_code}`); out.setProducer('SDI HRMS');
    const bytes = Buffer.from(await out.save());
    const act = ['print', 'download', 'preview'].includes(action) ? action : 'download';
    await this.audit.log(u, `employee_file_${act}`, 'employees', eid, null, { documents: ordered.length });
    res.setHeader('Content-Type', 'application/pdf'); res.setHeader('Content-Disposition', `${act === 'download' ? 'attachment' : 'inline'}; filename="Employee-file-${e.employee_code}.pdf"`); res.send(bytes);
  }

  private summaryPdf(e: any, family: any[], docs: any[], brand: any, u: AuthUser, photo: string | null): Promise<Buffer> {
    return new Promise((resolve, reject) => {
      const doc = new PDFDocument({ size: 'A4', margin: 40 }); const chunks: Buffer[] = [];
      doc.on('data', c => chunks.push(c)); doc.on('end', () => resolve(Buffer.concat(chunks))); doc.on('error', reject);
      const dir = path.join(__dirname, '../../assets'); const R = fs.existsSync(path.join(dir, 'DejaVuSans.ttf')) ? 'R' : 'Helvetica', B = R === 'R' ? 'B' : 'Helvetica-Bold';
      if (R === 'R') { doc.registerFont('R', path.join(dir, 'DejaVuSans.ttf')); doc.registerFont('B', path.join(dir, 'DejaVuSans-Bold.ttf')); }
      const navy = '#14264B', orange = '#E06A37', grey = '#5B6680';
      doc.rect(0, 0, doc.page.width, 86).fill(navy);
      if (brand?.logo && /image\/(png|jpeg)/.test(brand.mime_type)) { try { doc.save(); doc.roundedRect(40, 13, 60, 60, 6).fill('#FFFFFF'); doc.restore(); doc.image(path.join(config.storageDir, brand.logo), 44, 17, { fit: [52, 52] }); } catch { /* no logo */ } }
      doc.fillColor('#FFFFFF').font(B).fontSize(17).text(brand?.company_name ?? 'Shree Deshik Infra', 115, 24); doc.font(R).fontSize(9).fillColor('#F2C9B5').text(brand?.tagline ?? '', 115, 48);
      doc.font(B).fontSize(12).fillColor('#FFFFFF').text('EMPLOYEE FILE', 380, 34, { width: 175, align: 'right' });
      let y = 104;
      if (photo) { try { doc.image(photo, 475, y, { fit: [80, 96] }); } catch { /* bad image */ } }
      const name = `${e.first_name} ${e.last_name ?? ''}`.trim();
      doc.fillColor(navy).font(B).fontSize(18).text(name, 40, y); y += 24;
      doc.font(R).fontSize(10).fillColor(grey).text(`${e.employee_code} · ${e.designation ?? '-'} · ${e.department ?? '-'}`, 40, y); y += 24;
      const dmy = (v: any) => v ? String(v instanceof Date ? v.toISOString() : v).slice(0, 10).split('-').reverse().join('-') : '-';
      const sens = (k: string) => mask(decrypt(e[`${k}_enc`])) ?? '-';
      const rows: [string, string][] = [
        ['Date of joining', dmy(e.joining_date)], ['Date of birth', dmy(e.date_of_birth)], ['Mobile', e.phone ?? '-'], ['Email', e.email ?? '-'],
        ['Site', e.site ?? '-'], ['Reporting manager', (e.manager ?? '').trim() || '-'], ['Address', e.address ?? '-'],
        ['Emergency contact', [e.emergency_contact_name, e.emergency_contact_phone].filter(Boolean).join(' · ') || '-'],
        ['Aadhaar', sens('aadhaar')], ['PAN', sens('pan')], ['Bank account', `${sens('bank_account')}${e.ifsc ? ' · ' + e.ifsc : ''}${e.bank_name ? ' · ' + e.bank_name : ''}`],
      ];
      doc.font(B).fontSize(11).fillColor(orange).text('Profile', 40, y); y += 18;
      for (const [k, v] of rows) { doc.font(R).fontSize(9.5).fillColor(grey).text(k, 40, y, { width: 140 }); doc.font(B).fillColor('#16213A').text(String(v), 185, y, { width: 280 }); y += Math.max(15, doc.heightOfString(String(v), { width: 280 }) + 4); }
      doc.font(R).fontSize(7.5).fillColor(grey).text('ID and bank numbers are masked here. The verified originals follow in this file.', 40, y + 2); y += 22;
      if (family.length) {
        doc.font(B).fontSize(11).fillColor(orange).text('Family members', 40, y); y += 18;
        for (const f of family) { doc.font(R).fontSize(9.5).fillColor('#16213A').text(`${f.name} · ${f.relation ?? ''}${f.date_of_birth ? ' · ' + dmy(f.date_of_birth) : ''}`, 40, y); y += 15; }
        y += 8;
      }
      doc.font(B).fontSize(11).fillColor(orange).text('Documents in this file', 40, y); y += 18;
      let n = 0; let sec = '';
      for (const d of docs) {
        if (y > 760) { doc.addPage(); y = 50; }
        if (d.section !== sec) { sec = d.section; doc.font(B).fontSize(9.5).fillColor(navy).text(sec, 40, y); y += 14; }
        n++; doc.font(R).fontSize(9.5).fillColor('#16213A').text(`${n}. ${docName(d.doc_type)}  (verified)`, 54, y); y += 14;
      }
      if (!docs.length) { doc.font(R).fontSize(9.5).fillColor(grey).text('No verified documents.', 40, y); }
      doc.font(R).fontSize(7.5).fillColor(grey).text(`Generated ${new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })} by ${u.email ?? 'HR'} · Confidential – for HR use only`, 40, 800, { width: 515, align: 'center' });
      doc.end();
    });
  }
}
