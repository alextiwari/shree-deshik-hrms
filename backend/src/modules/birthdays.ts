import { BadRequestException, Body, Controller, Get, Put, Query } from '@nestjs/common';
import { Db } from '../core/db';
import { Audit } from '../core/audit';
import { AuthUser, Perm, User, can } from '../core/auth';
import { pick } from '../core/validate';
import { istDate } from './calc';

export type BirthdaySettings = { notify_roles: string[]; announce: boolean };
const DEFAULT: BirthdaySettings = { notify_roles: ['super_admin', 'admin', 'founder', 'director', 'hr_manager', 'accountant'], announce: true };

export async function birthdaySettings(db: Db): Promise<BirthdaySettings> {
  const v = (await db.one(`SELECT value FROM system_settings WHERE key='birthdays'`))?.value ?? {};
  return { notify_roles: Array.isArray(v.notify_roles) ? v.notify_roles : DEFAULT.notify_roles, announce: v.announce !== false };
}

/** Next birthday on or after `from` (29 Feb → 28 Feb in other years). */
function nextBirthday(dob: string, from: string): string {
  const md = dob.slice(5, 10); const y = Number(from.slice(0, 4));
  const fix = (yy: number) => { const leap = (yy % 4 === 0 && yy % 100 !== 0) || yy % 400 === 0; return `${yy}-${md === '02-29' && !leap ? '02-28' : md}`; };
  const t = fix(y); return t >= from ? t : fix(y + 1);
}

/** Birthday calendar, poster data and settings (#40). Birth YEAR is never shown – only day and month. */
@Controller()
export class BirthdaysController {
  constructor(private db: Db, private audit: Audit) {}

  private async people() {
    return this.db.q(`SELECT e.id, e.first_name, e.first_name || ' ' || COALESCE(e.last_name,'') AS name, g.name designation, d.name department, e.photo_file_id, to_char(e.date_of_birth,'YYYY-MM-DD') dob
      FROM employees e LEFT JOIN designations g ON g.id=e.designation_id LEFT JOIN departments d ON d.id=e.department_id
      WHERE e.status <> 'exited' AND e.date_of_birth IS NOT NULL`);
  }
  private shape(p: any, today: string) {
    const next = nextBirthday(p.dob, today);
    return { id: p.id, first_name: p.first_name, name: String(p.name).trim(), designation: p.designation, department: p.department, photo_file_id: p.photo_file_id,
      day: p.dob.slice(5, 10), next, days_left: Math.round((Date.parse(next) - Date.parse(today)) / 86400000) };
  }

  /** HR calendar: everyone's birthday (day + month), upcoming 30 days, today. */
  @Perm('employees.read') @Get('birthdays') async list(@Query('month') month?: string) {
    const today = istDate();
    if (month && !/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new BadRequestException('month must be YYYY-MM');
    const all = (await this.people()).map((p: any) => this.shape(p, today)).sort((a: any, b: any) => a.day.localeCompare(b.day) || a.name.localeCompare(b.name));
    const m = (month ?? today.slice(0, 7)).slice(5, 7);
    return { today, month: month ?? today.slice(0, 7), in_month: all.filter((x: any) => x.day.slice(0, 2) === m),
      upcoming: all.filter((x: any) => x.days_left <= 30).sort((a: any, b: any) => a.days_left - b.days_left), today_list: all.filter((x: any) => x.days_left === 0) };
  }

  /** Today's birthdays for the app / website popup. Your own always; others only when announcements are on. */
  @Get('birthdays/today') async today(@User() u: AuthUser) {
    const today = istDate(); const s = await birthdaySettings(this.db);
    const rows = (await this.people()).map((p: any) => this.shape(p, today)).filter((x: any) => x.days_left === 0);
    const list = rows.filter((x: any) => x.id === u.employeeId || s.announce).map((x: any) => ({ id: x.id, first_name: x.first_name, name: x.name, designation: x.designation, photo_file_id: x.photo_file_id, me: x.id === u.employeeId }));
    return { date: today, list };
  }

  @Perm('employees.read') @Get('settings/birthdays') async get() { return { ...(await birthdaySettings(this.db)), roles: await this.db.q('SELECT key, name FROM roles ORDER BY id') }; }
  @Put('settings/birthdays') async set(@Body() b: any, @User() u: AuthUser) {
    if (!can(u, 'settings.manage') && !can(u, 'employees.write')) throw new BadRequestException('Only Admin / HR can change birthday settings');
    const d = pick(b, { notify_roles: 'string[]', announce: 'bool' });
    const before = await birthdaySettings(this.db);
    const roles: string[] = d.notify_roles ?? before.notify_roles;
    const known = (await this.db.q('SELECT key FROM roles')).map((r: any) => r.key);
    const bad = roles.filter(r => !known.includes(r)); if (bad.length) throw new BadRequestException(`Unknown role: ${bad.join(', ')}`);
    const v = { notify_roles: [...new Set(roles)], announce: d.announce ?? before.announce };
    await this.db.q(`INSERT INTO system_settings(key, value, updated_by, updated_at) VALUES ('birthdays', $1, $2, now()) ON CONFLICT (key) DO UPDATE SET value=$1, updated_by=$2, updated_at=now()`, [v, u.userId]);
    await this.audit.log(u, 'update', 'system_settings', 'birthdays', before, v);
    return v;
  }
}
