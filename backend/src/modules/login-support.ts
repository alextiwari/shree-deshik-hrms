import { BadRequestException, Body, Controller, Get, Put } from '@nestjs/common';
import { Db } from '../core/db';
import { Audit } from '../core/audit';
import { AuthUser, Perm, Public, User } from '../core/auth';
import { pick } from '../core/validate';

/** Login page help line: "Login me dikkat? Call karein: <number>". Only this one value is public. */
@Controller()
export class LoginSupportController {
  constructor(private db: Db, private audit: Audit) {}
  private async value() {
    const phone = (await this.db.one(`SELECT value->>'phone' phone FROM system_settings WHERE key='login_support'`))?.phone ?? null;
    const p = phone && String(phone).trim() ? String(phone).trim() : null;
    return { phone: p, tel: p ? p.replace(/[^\d+]/g, '') : null };
  }
  @Public() @Get('public/login-support') get() { return this.value(); }
  @Perm('settings.manage') @Put('settings/login-support') async set(@Body() b: any, @User() u: AuthUser) {
    const d = pick(b, { phone: { type: 'string', maxLen: 30 } });
    const raw = String(d.phone ?? '').trim();
    let phone: string | null = null;
    if (raw) {
      if (!/^[+\d][\d\s-]*$/.test(raw)) throw new BadRequestException('Only digits, spaces, - and a leading + are allowed');
      const digits = raw.replace(/\D/g, ''); if (digits.length < 10 || digits.length > 13) throw new BadRequestException('Phone number must have 10 to 13 digits');
      phone = raw.replace(/\s+/g, ' ');
    }
    const before = await this.value();
    await this.db.q(`INSERT INTO system_settings(key, value, updated_by, updated_at) VALUES ('login_support', $1, $2, now()) ON CONFLICT (key) DO UPDATE SET value=$1, updated_by=$2, updated_at=now()`, [{ phone }, u.userId]);
    await this.audit.log(u, 'update', 'system_settings', 'login_support', before, { phone });
    return this.value();
  }
}
