import { BadRequestException, Body, Controller, Get, Post, Put } from '@nestjs/common';
import { Db } from '../core/db';
import { Audit } from '../core/audit';
import { Notify } from '../core/notify';
import { AuthUser, Perm, User, requireEmployee, scopeFilter } from '../core/auth';
import { pick } from '../core/validate';

/** What a complete employee profile needs (for insurance, salary and emergencies). Labels are shown in the app in Hindi / English. */
const ITEMS: { key: string; en: string; hi: string; col?: string; enc?: boolean }[] = [
  { key: 'phone', en: 'Mobile number', hi: 'मोबाइल नंबर', col: 'phone' },
  { key: 'date_of_birth', en: 'Date of birth', hi: 'जन्म तिथि', col: 'date_of_birth' },
  { key: 'address', en: 'Address', hi: 'पता', col: 'address' },
  { key: 'emergency_contact', en: 'Emergency contact', hi: 'इमरजेंसी संपर्क', col: 'emergency_contact_phone' },
  { key: 'photo', en: 'Photo', hi: 'फ़ोटो', col: 'photo_file_id' },
  { key: 'aadhaar', en: 'Aadhaar', hi: 'आधार', col: 'aadhaar_enc', enc: true },
  { key: 'pan', en: 'PAN', hi: 'PAN', col: 'pan_enc', enc: true },
  { key: 'bank', en: 'Bank account & IFSC', hi: 'बैंक खाता और IFSC', col: 'bank_account_enc', enc: true },
  { key: 'family', en: 'Family members', hi: 'परिवार के सदस्य' },
];
const PENDING_MAP: Record<string, string> = { bank_account: 'bank', ifsc: 'bank', pan: 'pan', aadhaar: 'aadhaar', date_of_birth: 'date_of_birth', address: 'address' };

/** Profile completeness for some employees (also used by the complete employee file, #37). */
export async function profileCompleteness(db: Db, eids: number[]) {
  if (!eids.length) return new Map<number, any>();
  const emps = await db.q(`SELECT e.*, (SELECT count(*)::int FROM employee_family f WHERE f.employee_id=e.id) fam,
      COALESCE((SELECT array_agg(DISTINCT x) FROM employee_profile_change_requests r, unnest(r.changed_fields) x WHERE r.employee_id=e.id AND r.status='pending'), '{}') pending
    FROM employees e WHERE e.id = ANY($1)`, [eids]);
  const out = new Map<number, any>();
  for (const e of emps) {
    const pend = new Set((e.pending as string[]).map(f => PENDING_MAP[f]).filter(Boolean));
    const items = ITEMS.map(it => {
      let done = it.key === 'family' ? e.fam > 0 : it.key === 'bank' ? !!e.bank_account_enc && !!e.ifsc : it.key === 'emergency_contact' ? !!e.emergency_contact_phone && !!e.emergency_contact_name : !!(e[it.col!] && String(e[it.col!]).trim());
      const status = done ? 'done' : pend.has(it.key) ? 'pending' : 'missing';
      return { key: it.key, en: it.en, hi: it.hi, status };
    });
    const percent = Math.round(100 * items.filter(i => i.status !== 'missing').length / items.length);
    out.set(e.id, { percent, items, missing: items.filter(i => i.status === 'missing').map(i => i.key) });
  }
  return out;
}
@Controller()
export class InsuranceSelfController {
  constructor(private db: Db, private audit: Audit, private notify: Notify) {}

  private completeness(eids: number[]) { return profileCompleteness(this.db, eids); }


  // ---------------- employee
  @Get('me/profile-completeness') async mine(@User() u: AuthUser) {
    const eid = requireEmployee(u); return (await this.completeness([eid])).get(eid) ?? { percent: 0, items: [], missing: [] };
  }
  @Get('insurance/guide') async guide() {
    const r = await this.db.one(`SELECT value FROM system_settings WHERE key='insurance_guide'`);
    return r?.value ?? { hr_name: null, hr_phone: null, steps_hi: [], steps_en: [] };
  }
  @Post('me/insurance/correction') async correction(@Body() b: any, @User() u: AuthUser) {
    const eid = requireEmployee(u);
    const d = pick(b, { policy_id: 'int', message: { type: 'text', required: true, maxLen: 1500 } });
    if (!String(d.message).trim()) throw new BadRequestException('Please write what is wrong');
    let pol: any = null;
    if (d.policy_id) { pol = await this.db.one('SELECT id, policy_no FROM insurance_policies WHERE id=$1 AND employee_id=$2', [d.policy_id, eid]); if (!pol) throw new BadRequestException('This policy is not yours'); }
    const e = await this.db.one('SELECT first_name, last_name, employee_code FROM employees WHERE id=$1', [eid]);
    const subject = `Insurance correction${pol ? ` – policy ${pol.policy_no}` : ''}`;
    const r = await this.db.one(`INSERT INTO complaints(employee_id, category, subject, body) VALUES ($1,'insurance',$2,$3) RETURNING id, status, created_at`, [eid, subject, String(d.message).trim()]);
    const hr = (await this.db.q(`SELECT u.id FROM users u JOIN roles r ON r.id=u.role_id WHERE u.is_active AND (r.key IN ('super_admin','hr_manager') OR 'hr.lifecycle' = ANY(r.permissions))`)).map((x: any) => x.id);
    await this.notify.send(hr, '🩺 Insurance सुधार request', `${e.first_name} ${e.last_name ?? ''} (${e.employee_code}): ${String(d.message).trim().slice(0, 140)}`, 'insurance', { type: 'complaints', id: r.id });
    await this.audit.log(u, 'insurance.correction', 'complaints', r.id, null, { policy_id: pol?.id ?? null });
    return r;
  }
  @Get('me/insurance/corrections') async myCorrections(@User() u: AuthUser) {
    return this.db.q(`SELECT id, subject, body, status, reply, replied_at, created_at FROM complaints WHERE employee_id=$1 AND category='insurance' ORDER BY id DESC LIMIT 50`, [requireEmployee(u)]);
  }

  // ---------------- HR
  @Perm('employees.write') @Put('insurance/guide') async putGuide(@Body() b: any, @User() u: AuthUser) {
    const d = pick(b, { hr_name: 'string', hr_phone: 'string', steps_hi: 'string[]', steps_en: 'string[]' });
    if (d.hr_phone && String(d.hr_phone).replace(/\D/g, '').length < 10) throw new BadRequestException('HR phone must have 10 digits');
    for (const k of ['steps_hi', 'steps_en']) if (d[k]) d[k] = (d[k] as string[]).map(x => String(x).trim()).filter(Boolean).slice(0, 15);
    await this.db.q(`INSERT INTO system_settings(key, value) VALUES ('insurance_guide',$1) ON CONFLICT (key) DO UPDATE SET value=system_settings.value || $1`, [d]);
    await this.audit.log(u, 'update', 'system_settings', 'insurance_guide', null, d); return this.guide();
  }
  @Perm('employees.read') @Get('insurance/incomplete') async incomplete(@User() u: AuthUser) {
    const p: any[] = []; const rows = await this.db.q(`SELECT e.id, e.employee_code, e.first_name || ' ' || COALESCE(e.last_name,'') name, d.name department, s.name site,
        (SELECT id FROM users x WHERE x.employee_id=e.id AND x.is_active LIMIT 1) user_id
      FROM employees e LEFT JOIN departments d ON d.id=e.department_id LEFT JOIN sites s ON s.id=e.site_id WHERE e.status='active' AND ${scopeFilter(u, 'e', p)} ORDER BY e.first_name`, p);
    const c = await this.completeness(rows.map((r: any) => r.id));
    return rows.map((r: any) => ({ ...r, ...(c.get(r.id) ?? { percent: 0, missing: [] }), items: undefined, has_login: !!r.user_id, user_id: undefined }))
      .filter((r: any) => r.percent < 100).sort((a: any, b: any) => a.percent - b.percent);
  }
  @Perm('employees.write') @Post('insurance/incomplete/remind') async remind(@Body() b: any, @User() u: AuthUser) {
    const d = pick(b, { employee_ids: 'int[]' });
    const list = (await this.incomplete(u)).filter((r: any) => !d.employee_ids?.length || d.employee_ids.includes(r.id));
    const users = await this.db.q(`SELECT id, employee_id FROM users WHERE is_active AND employee_id = ANY($1)`, [list.map((r: any) => r.id)]);
    for (const x of users) {
      const r = list.find((l: any) => l.id === x.employee_id);
      await this.notify.send([x.id], '📝 अपनी details पूरी करें', `आपकी profile ${r.percent}% पूरी है। App में "Meri Insurance" खोलकर बाकी details भरें – insurance और salary के लिए ज़रूरी है।`, 'profile', { type: 'employees', id: x.employee_id });
    }
    await this.audit.log(u, 'insurance.remind_incomplete', 'employees', 'bulk', null, { count: users.length });
    return { sent: users.length, without_login: list.length - users.length };
  }
}
