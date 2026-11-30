import { BadRequestException, Body, Controller, ForbiddenException, Get, Headers, NotFoundException, Param, Post, Put, Query, Res, StreamableFile } from '@nestjs/common';
import PDFDocument from 'pdfkit';
import fs from 'node:fs';
import path from 'node:path';
import { Db } from '../core/db';
import { Audit } from '../core/audit';
import { Notify } from '../core/notify';
import { config } from '../core/config';
import { AuthUser, Perm, User, can, deviceOf, requireEmployee, scopeFilter } from '../core/auth';
import { idParam, pick } from '../core/validate';
import { istDate } from './calc';

const ADMIN_ROLES = ['super_admin', 'admin', 'founder', 'director'];
async function adminUsers(db: Db): Promise<number[]> {
  return (await db.q(`SELECT u.id FROM users u JOIN roles r ON r.id=u.role_id WHERE u.is_active AND r.key = ANY($1::text[])`, [ADMIN_ROLES])).map((x: any) => x.id);
}
const nameOf = (e: any) => `${e.first_name} ${e.last_name ?? ''}`.trim();

/**
 * One phone per employee (setting device_lock). The first phone that punches is registered; another phone is refused
 * until an Admin resets it (Settings → Security). Old app versions that send no phone id are allowed.
 */
export async function checkPunchDevice(db: Db, notify: Notify, emp: any, headers: Record<string, any>) {
  const cfg = (await db.one(`SELECT value FROM system_settings WHERE key='device_lock'`))?.value ?? {};
  const d = deviceOf(headers ?? {}); if (!d.id) return;
  if (!emp.bound_device_id) {
    await db.q('UPDATE employees SET bound_device_id=$2, bound_device_name=$3, bound_at=now() WHERE id=$1', [emp.id, d.id, d.name]);
    return;
  }
  if (emp.bound_device_id === d.id) return;
  await db.q(`INSERT INTO security_events(employee_id, kind, details) VALUES ($1,'other_device_punch',$2)`, [emp.id, { device_id: d.id, device_name: d.name, registered: emp.bound_device_name, blocked: !!cfg.enabled }]);
  if (cfg.notify_new_device !== false) await notify.send(await adminUsers(db), `${nameOf(emp)} punched from another phone`, `${d.name ?? 'Unknown phone'} (registered: ${emp.bound_device_name ?? '—'})${cfg.enabled ? ' · BLOCKED' : ''}`, 'security');
  if (cfg.enabled) throw new ForbiddenException('यह phone आपके नाम पर registered नहीं है। अपने phone से punch करें, या Admin से phone बदलवाएँ (Settings → Security)।');
}

@Controller()
export class SecurityController {
  constructor(private db: Db, private audit: Audit, private notify: Notify) {}

  /** The app reports a fake-GPS (mock location) app; Admins are alerted. */
  @Post('me/security/mock-location') async mock(@Body() b: any, @Headers() h: any, @User() u: AuthUser) {
    const eid = requireEmployee(u); const emp = await this.db.one('SELECT * FROM employees WHERE id=$1', [eid]); const d = deviceOf(h);
    const recent = await this.db.one(`SELECT 1 FROM security_events WHERE employee_id=$1 AND kind='fake_gps' AND at > now() - interval '30 minutes'`, [eid]);
    await this.db.q(`INSERT INTO security_events(employee_id, user_id, kind, details) VALUES ($1,$2,'fake_gps',$3)`, [eid, u.userId, { device: d.name, action: typeof b?.action === 'string' ? b.action.slice(0, 30) : null }]);
    if (!recent) await this.notify.send(await adminUsers(this.db), `⚠ Fake GPS: ${nameOf(emp)}`, `A fake-location app was detected on ${d.name ?? 'the phone'} while trying to ${b?.action ?? 'mark attendance'}. Attendance was not marked.`, 'security');
    return { ok: true };
  }

  @Perm('roles.manage') @Get('security/overview') async overview() {
    const lock = (await this.db.one(`SELECT value FROM system_settings WHERE key='device_lock'`))?.value ?? {};
    const events = await this.db.q(`SELECT s.*, e.employee_code, e.first_name || ' ' || COALESCE(e.last_name,'') name FROM security_events s LEFT JOIN employees e ON e.id=s.employee_id ORDER BY s.id DESC LIMIT 100`);
    const logins = await this.db.q(`SELECT l.*, u.email, e.employee_code, e.first_name || ' ' || COALESCE(e.last_name,'') name FROM login_history l LEFT JOIN users u ON u.id=l.user_id LEFT JOIN employees e ON e.id=u.employee_id ORDER BY l.id DESC LIMIT 200`);
    const devices = await this.db.q(`SELECT e.id, e.employee_code, e.first_name || ' ' || COALESCE(e.last_name,'') name, e.bound_device_name, e.bound_at FROM employees e WHERE e.status <> 'exited' ORDER BY e.employee_code`);
    return { device_lock: lock, events, logins, devices };
  }
  @Perm('roles.manage') @Put('security/device-lock') async setLock(@Body() b: any, @User() u: AuthUser) {
    const d = pick(b, { enabled: 'bool', notify_new_device: 'bool' });
    const cur = (await this.db.one(`SELECT value FROM system_settings WHERE key='device_lock'`))?.value ?? {};
    const next = { ...cur, ...Object.fromEntries(Object.entries(d).filter(([, v]) => v !== undefined)) };
    await this.db.q(`INSERT INTO system_settings(key, value) VALUES ('device_lock',$1) ON CONFLICT (key) DO UPDATE SET value=$1`, [next]);
    await this.audit.log(u, 'update', 'system_settings', 'device_lock', cur, next); return next;
  }
  @Perm('roles.manage') @Post('employees/:id/reset-device') async resetDevice(@Param('id') id: string, @User() u: AuthUser) {
    const eid = idParam(id); const r = await this.db.one('UPDATE employees SET bound_device_id=NULL, bound_device_name=NULL, bound_at=NULL WHERE id=$1 RETURNING id', [eid]);
    if (!r) throw new NotFoundException(); await this.audit.log(u, 'update', 'employees', eid, null, { reset_device: true }); return { ok: true };
  }
  @Perm('roles.manage', 'audit.read') @Get('users/:id/logins') logins(@Param('id') id: string) {
    return this.db.q('SELECT * FROM login_history WHERE user_id=$1 ORDER BY id DESC LIMIT 100', [idParam(id)]);
  }
  /** Which app version each person's phone runs (sent by the app with every request). */
  @Perm('roles.manage') @Get('updates/phones') phones() {
    return this.db.q(`SELECT u.id, u.email, u.last_app_build, u.last_device_name, u.last_seen_at, e.employee_code, e.first_name || ' ' || COALESCE(e.last_name,'') name
      FROM users u LEFT JOIN employees e ON e.id=u.employee_id WHERE u.is_active ORDER BY u.last_app_build NULLS FIRST, e.employee_code`);
  }

  // ---------------- Documents: employee uploads, Admin verifies
  @Perm('hr.lifecycle', 'employees.write') @Post('employees/:id/documents/:docId/verify') async verify(@Param('id') id: string, @Param('docId') docId: string, @Body() b: any, @User() u: AuthUser) {
    const d = pick(b, { status: { type: 'string', required: true, enum: ['verified', 'rejected', 'pending'] }, remarks: 'string' });
    const r = await this.db.one(`UPDATE employee_documents SET status=$3, remarks=$4, verified_by=CASE WHEN $3='verified' THEN $5::int ELSE NULL END, verified_at=CASE WHEN $3='verified' THEN now() ELSE NULL END WHERE id=$2 AND employee_id=$1 RETURNING *`,
      [idParam(id), idParam(docId), d.status, d.remarks ?? null, u.userId]);
    if (!r) throw new NotFoundException();
    const uid = await this.notify.userOfEmployee(r.employee_id);
    if (uid && d.status !== 'pending') await this.notify.send([uid], `Document ${d.status === 'verified' ? 'verified ✓' : 'rejected'}: ${r.doc_type}`, d.remarks ?? (d.status === 'verified' ? 'Thank you.' : 'Please upload it again.'), 'document');
    await this.audit.log(u, 'update', 'employee_documents', r.id, null, d); return r;
  }

  // ---------------- Letters (PDF on company letterhead): offer, appointment, salary certificate, experience
  @Perm('employees.read') @Get('employees/:id/letter/:kind') async letter(@Param('id') id: string, @Param('kind') kind: string, @Query() q: any, @User() u: AuthUser) {
    const kinds: Record<string, string> = { offer: 'OFFER LETTER', appointment: 'APPOINTMENT LETTER', salary: 'SALARY CERTIFICATE', experience: 'EXPERIENCE CERTIFICATE', relieving: 'RELIEVING LETTER' };
    if (!kinds[kind]) throw new BadRequestException('kind must be offer, appointment, salary, experience or relieving');
    const p: any[] = [idParam(id)];
    const e = await this.db.one(`SELECT e.*, g.name designation, dp.name department, s.name site, pr.name project FROM employees e LEFT JOIN designations g ON g.id=e.designation_id LEFT JOIN departments dp ON dp.id=e.department_id
      LEFT JOIN sites s ON s.id=e.site_id LEFT JOIN projects pr ON pr.id=e.project_id WHERE e.id=$1 AND ${scopeFilter(u, 'e', p)}`, p);
    if (!e) throw new NotFoundException();
    const brand = (await this.db.one('SELECT * FROM branding WHERE id=1').catch(() => null)) ?? {};
    const ls = (await this.db.one(`SELECT value FROM system_settings WHERE key='letter_settings'`))?.value ?? {};
    const company = brand.company_name ?? 'Shree Deshik Infra';
    const doc = new PDFDocument({ size: 'A4', margin: 56 }); const chunks: Buffer[] = []; doc.on('data', c => chunks.push(c));
    const done = new Promise<Buffer>(r => doc.on('end', () => r(Buffer.concat(chunks))));
    // Letterhead
    const logo = [path.join(config.storageDir, 'public', 'logo.png'), path.resolve(__dirname, '../../../admin-web/public/sdi-mark.png'), path.resolve(process.cwd(), 'admin-web/public/sdi-mark.png')].find(f => fs.existsSync(f));
    if (logo) { try { doc.image(logo, 56, 40, { height: 46 }); } catch { /* ignore bad image */ } }
    doc.fillColor('#14264B').font('Helvetica-Bold').fontSize(18).text(company.toUpperCase(), 112, 44);
    doc.fillColor('#E06A37').font('Helvetica').fontSize(8.5).text(brand.tagline ?? 'YOUR FUTURE, OUR FOUNDATION', 112, 66);
    if (ls.address) doc.fillColor('#555').fontSize(8.5).text(ls.address, 112, 78);
    doc.moveTo(56, 100).lineTo(539, 100).lineWidth(2).strokeColor('#E06A37').stroke();
    const fmt = (x: any) => x ? new Date(x).toLocaleDateString('en-IN', { day: '2-digit', month: 'long', year: 'numeric', timeZone: 'Asia/Kolkata' }) : '—';
    const inr = (n: any) => `Rs. ${Number(n ?? 0).toLocaleString('en-IN')}`;
    doc.fillColor('#000').font('Helvetica').fontSize(10.5).text(`Date: ${fmt(new Date())}`, 56, 118, { align: 'right' });
    doc.text(`Ref: SDI/HR/${kind.toUpperCase().slice(0, 3)}/${e.employee_code}`, 56, 118);
    doc.moveDown(2).font('Helvetica-Bold').fontSize(14).fillColor('#14264B').text(kinds[kind], { align: 'center', underline: true }).moveDown(1.2);
    doc.font('Helvetica').fontSize(11).fillColor('#000');
    const name = nameOf(e); const desig = e.designation ?? 'Staff'; const place = e.site ?? e.project ?? 'Head Office';
    const ctc = e.monthly_salary ? Number(e.monthly_salary) : null; const gross = q.salary ? Number(q.salary) : ctc;
    const body: Record<string, string[]> = {
      offer: [`To,\n${name}\n${e.phone ?? ''}`, `Dear ${e.first_name},`, `We are pleased to offer you the position of ${desig} in the ${e.department ?? ''} department at ${company}. Your place of work will be ${place}.`,
        `Your expected date of joining is ${fmt(q.joining ?? e.joining_date)}.${gross ? ` Your monthly gross salary will be ${inr(gross)}.` : ''} Detailed terms will be shared in your appointment letter.`,
        `Please sign and return a copy of this letter as your acceptance. We look forward to working with you.`],
      appointment: [`To,\n${name} (${e.employee_code})`, `Dear ${e.first_name},`, `With reference to your application and subsequent interview, we are pleased to appoint you as ${desig} in the ${e.department ?? ''} department with effect from ${fmt(e.joining_date)}.`,
        `${gross ? `Your monthly gross salary will be ${inr(gross)}, subject to statutory deductions. ` : ''}Your place of posting is ${place}; you may be transferred to any project or site of the company as per business needs.`,
        `You will follow the company's attendance (mobile app punch-in / punch-out), leave and conduct policies as amended from time to time. Either party may end this employment with notice as per company policy.`,
        `Please sign the duplicate copy of this letter as a token of your acceptance.`],
      salary: [`TO WHOMSOEVER IT MAY CONCERN`, `This is to certify that ${name} (Employee ID ${e.employee_code}) is working with ${company} as ${desig} since ${fmt(e.joining_date)}.`,
        gross ? `His / her current monthly gross salary is ${inr(gross)}.` : `Salary details are available with the accounts department.`, `This certificate is issued on the request of the employee${q.purpose ? ` for ${q.purpose}` : ''}.`],
      experience: [`TO WHOMSOEVER IT MAY CONCERN`, `This is to certify that ${name} (Employee ID ${e.employee_code}) worked with ${company} as ${desig} from ${fmt(e.joining_date)} to ${fmt(e.exit_date ?? new Date())}.`,
        `During this period we found ${e.first_name} sincere and hard-working. We wish ${e.first_name} success in future.`],
      relieving: [`To,\n${name} (${e.employee_code})`, `Dear ${e.first_name},`, `This is to confirm that you have been relieved from your duties as ${desig} at ${company} with effect from ${fmt(e.exit_date ?? new Date())}, after completion of all formalities.`,
        `We thank you for your contribution and wish you the very best.`],
    };
    for (const para of body[kind]) doc.text(para, { align: 'justify', lineGap: 3 }).moveDown(0.9);
    doc.moveDown(2).font('Helvetica-Bold').text(`For ${company}`).moveDown(2.6).font('Helvetica').text(ls.signatory_name || '______________________').text(ls.signatory_title || 'Authorised Signatory');
    if (['offer', 'appointment'].includes(kind)) doc.moveDown(2).text('Accepted by: ______________________          Date: ____________', { align: 'left' });
    doc.end(); const buf = await done;
    await this.audit.log(u, 'export', 'employees', e.id, null, { letter: kind });
    return new StreamableFile(buf, { type: 'application/pdf', disposition: `inline; filename="${e.employee_code}-${kind}.pdf"` });
  }
  @Perm('roles.manage') @Put('settings/letters') async letterSettings(@Body() b: any, @User() u: AuthUser) {
    const d = pick(b, { signatory_name: 'string', signatory_title: 'string', address: 'string' });
    await this.db.q(`INSERT INTO system_settings(key, value) VALUES ('letter_settings',$1) ON CONFLICT (key) DO UPDATE SET value=system_settings.value || $1`, [d]);
    await this.audit.log(u, 'update', 'system_settings', 'letter_settings', null, d); return (await this.db.one(`SELECT value FROM system_settings WHERE key='letter_settings'`)).value;
  }
  @Perm('employees.read') @Get('settings/letters') async getLetterSettings() { return (await this.db.one(`SELECT value FROM system_settings WHERE key='letter_settings'`))?.value ?? {}; }

  // ---------------- Office TV board: who is in today, by site (read-only, refreshes every minute)
  @Perm('attendance.read') @Get('board/today') async board(@User() u: AuthUser) {
    const today = istDate(); const p: any[] = [today];
    const rows = await this.db.q(`SELECT e.id, e.employee_code, e.first_name || ' ' || COALESCE(e.last_name,'') name, e.photo_file_id, g.name designation, COALESCE(ps.name, s.name, 'Head Office') site,
        a.punch_in_at, a.punch_out_at, a.day_status status, (SELECT count(*) FROM leave_requests l WHERE l.employee_id=e.id AND l.status='approved' AND $1::date BETWEEN l.from_date AND l.to_date)::int on_leave
      FROM employees e LEFT JOIN designations g ON g.id=e.designation_id LEFT JOIN sites s ON s.id=e.site_id LEFT JOIN attendance a ON a.employee_id=e.id AND a.work_date=$1
      LEFT JOIN sites ps ON ps.id=a.in_site_id
      WHERE e.status IN ('active','on_notice','onboarding') AND NOT e.attendance_exempt AND ${scopeFilter(u, 'e', p)} ORDER BY a.punch_in_at NULLS LAST, e.first_name`, p);
    return { date: today, now: new Date().toISOString(), rows };
  }
}
