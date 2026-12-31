import { BadRequestException, Body, Controller, ForbiddenException, Get, Param, Patch, Post, Put, Query, UnauthorizedException, Headers, Ip } from '@nestjs/common';
import bcrypt from 'bcryptjs';
import { decrypt } from '../core/crypto';
import { totpOk } from './extras';
import crypto from 'node:crypto';
import { Db } from '../core/db';
import { Audit } from '../core/audit';
import { Notify } from '../core/notify';
import { AuthUser, Perm, Public, User, signToken, deviceOf } from '../core/auth';
import { idParam, pick } from '../core/validate';
import { PERMISSIONS, SYSTEM_ROLES, effectivePermissions } from '@sdi/shared';
import { mailReady, sendMail } from '../core/mail';
import { assertWithin, changeUserPermission, rolePerms } from './permission-center';

export function validatePassword(p: string) {
  if (typeof p !== 'string' || p.length < 10 || !/[A-Za-z]/.test(p) || !/\d/.test(p)) throw new BadRequestException('Password must be at least 10 characters and include letters and numbers');
}
export function tempPassword() { return 'Sdi-' + crypto.randomBytes(6).toString('base64url') + '9a'; }

/** Login with email, employee ID, mobile number, nickname or full / first name. Names must belong to one person only. */
export async function findLoginUser(db: Db, ident: string): Promise<any> {
  const raw = ident.trim(); const digits = raw.replace(/\D/g, '');
  const rows = await db.q(`SELECT u.*, e.email emp_email, e.first_name, e.last_name, e.employee_code FROM users u LEFT JOIN employees e ON e.id=u.employee_id
    WHERE lower(u.email)=lower($1) OR upper(e.employee_code)=upper($1) OR lower(u.nickname)=lower($1) OR (length($2) >= 10 AND right(regexp_replace(COALESCE(e.phone,''),'\\D','','g'),10)=right($2,10)) OR (length($2) >= 10 AND u.login_phone=right($2,10))
      OR lower(regexp_replace(trim(e.first_name || ' ' || COALESCE(e.last_name,'')),'\\s+',' ','g'))=lower(regexp_replace($1,'\\s+',' ','g'))
      OR (lower(e.first_name)=lower($1) AND position(' ' in trim($1))=0)`, [raw, digits]);
  const exact = rows.filter((r: any) => (r.email ?? '').toLowerCase() === raw.toLowerCase() || (r.employee_code ?? '').toUpperCase() === raw.toUpperCase() || (r.nickname ?? '').toLowerCase() === raw.toLowerCase());
  const pick1 = exact.length === 1 ? exact : rows;
  const uniq = [...new Map(pick1.map((r: any) => [r.id, r])).values()];
  if (uniq.length > 1) throw new UnauthorizedException('This name belongs to more than one person – please use your Employee ID or mobile number');
  return uniq[0] ?? null;
}
const maskEmail = (e: string) => e.replace(/^(.{2}).*(@.*)$/, (_, a, b) => a + '•••' + b);

@Controller()
export class AuthController {
  constructor(private db: Db, private audit: Audit, private notify: Notify) {}

  @Public() @Get('setup/status') async status() { const n = await this.db.one('SELECT count(*)::int n FROM users'); return { needs_setup: n.n === 0 }; }

  /** First-run only: creates the Super Admin with a password chosen by the owner. There is no default admin password. */
  @Public() @Post('setup/initial-admin') async initial(@Body() b: any) {
    const d = pick(b, { email: { type: 'email', required: true }, password: { type: 'string', required: true }, first_name: { type: 'string', required: true }, last_name: 'string' });
    validatePassword(d.password);
    return this.db.tx(async c => {
      await c.query('LOCK TABLE users IN EXCLUSIVE MODE');
      if ((await c.query('SELECT 1 FROM users LIMIT 1')).rowCount) throw new ForbiddenException('Setup already completed');
      const emp = (await c.query(`INSERT INTO employees(employee_code, first_name, last_name, email, joining_date, company_id) VALUES ('SDI-' || lpad(nextval('employee_code_seq')::text,4,'0'), $1,$2,$3, CURRENT_DATE, 1) RETURNING id`, [d.first_name, d.last_name ?? null, d.email])).rows[0];
      const u = (await c.query(`INSERT INTO users(email, password_hash, role_id, employee_id) VALUES ($1,$2,(SELECT id FROM roles WHERE key='super_admin'),$3) RETURNING id`, [d.email, await bcrypt.hash(d.password, 12), emp.id])).rows[0];
      await this.audit.log(null, 'setup.initial_admin', 'users', u.id, null, { email: d.email }, c);
      return { token: signToken(u.id) };
    });
  }

  private async loginLog(userId: number | null, ident: string | null, method: string, success: boolean, h: any, ip?: string) {
    // #6: first successful login from a phone / browser this account never used → tell the person (only if the account has logged in before)
    if (success && userId) { try { const d = deviceOf(h ?? {}); const key = d.id || (d.ua ? d.ua.replace(/[0-9._]+/g, '') : null); // browsers: ignore version numbers, so a browser update is not a "new device"
      if (key) { const seen = await this.db.one(`SELECT count(*)::int n, count(*) FILTER (WHERE COALESCE(device_id, regexp_replace(user_agent, '[0-9._]+', '', 'g')) = $2)::int same FROM login_history WHERE user_id=$1 AND success`, [userId, key]);
        if (seen && seen.n > 0 && seen.same === 0) {
          const when = new Date(Date.now() + 330 * 60000).toISOString().slice(0, 16).replace('T', ' ');
          await this.notify.send([userId], '🔐 New device login', `Your account was opened on a new device: ${d.name || (d.ua ?? '').slice(0, 60) || 'unknown'} at ${when} IST. If this was not you, change your password now and tell Admin.`, 'security');
          await this.db.q(`INSERT INTO security_events(user_id, kind, details) VALUES ($1,'new_device',$2)`, [userId, { device: d.name ?? null, ua: (d.ua ?? '').slice(0, 200) }]).catch(() => {});
        } } } catch { /* never block a login */ } }
    try { const d = deviceOf(h ?? {}); const realIp = (h?.['x-forwarded-for'] as string | undefined)?.split(',')[0]?.trim() || ip; await this.db.q(`INSERT INTO login_history(user_id, identifier, method, success, ip, device_id, device_name, app_build, user_agent) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`, [userId, ident, method, success, realIp ?? null, d.id, d.name, d.build, d.ua]); } catch { /* never block login */ }
  }

  @Public() @Post('auth/login') async login(@Body() b: any, @Headers() h: any = {}, @Ip() ip?: string) {
    const d = pick(b, { email: { type: 'string', required: true }, password: { type: 'string', required: true }, otp: 'string' });
    const ident = d.email.trim().toLowerCase();
    const u = await findLoginUser(this.db, d.email);
    if (u?.locked_until && new Date(u.locked_until) > new Date()) throw new UnauthorizedException('Account temporarily locked after failed attempts. Try again later.');
    const ok = u && u.is_active && await bcrypt.compare(d.password, u.password_hash);
    if (!ok) {
      await this.loginLog(u?.id ?? null, ident, 'password', false, h, ip);
      if (u) await this.db.q(`UPDATE users SET failed_logins=failed_logins+1, locked_until = CASE WHEN failed_logins+1 >= 5 THEN now() + interval '15 minutes' ELSE NULL END WHERE id=$1`, [u.id]);
      throw new UnauthorizedException('Wrong login or password (use email, mobile, employee ID, name or nickname)');
    }
    // Two-step login (authenticator app) when the person switched it on
    if (u.totp_enabled) {
      if (!d.otp) throw new UnauthorizedException('Enter the 6-digit code from your authenticator app');
      const sec = decrypt(u.totp_secret);
      if (!sec || !totpOk(sec, d.otp)) { await this.loginLog(u.id, ident, 'otp', false, h, ip); await this.db.q(`UPDATE users SET failed_logins=failed_logins+1, locked_until = CASE WHEN failed_logins+1 >= 5 THEN now() + interval '15 minutes' ELSE NULL END WHERE id=$1`, [u.id]); throw new UnauthorizedException('Wrong code from the authenticator app'); }
    }
    // Answer at once; bookkeeping runs in the background (faster login)
    const pw = d.password;
    void (async () => {
      try {
        await this.db.q('UPDATE users SET failed_logins=0, locked_until=NULL, last_login_at=now() WHERE id=$1', [u.id]);
        await this.audit.log({ userId: u.id } as any, 'auth.login', 'users', u.id);
        await this.loginLog(u.id, ident, 'password', true, h, ip);
        // older passwords were stored with a slower hash (cost 12) → re-save with cost 10: same safety level used widely, ~4× faster login
        if (/^\$2[aby]\$1[2-9]\$/.test(u.password_hash)) await this.db.q('UPDATE users SET password_hash=$2 WHERE id=$1 AND password_hash=$3', [u.id, await bcrypt.hash(pw, 10), u.password_hash]); // $3: never over a password changed meanwhile
      } catch { /* ignore */ }
    })();
    return { token: signToken(u.id), must_change_password: u.must_change_password };
  }

  @Get('auth/me') async me(@User() u: AuthUser) {
    const emp = u.employeeId ? await this.db.one(`SELECT e.id, e.employee_code, e.first_name, e.last_name, e.photo_file_id, e.gps_consent_at, e.gps_consent_revoked_at, d.name department, g.name designation, s.name site FROM employees e LEFT JOIN departments d ON d.id=e.department_id LEFT JOIN designations g ON g.id=e.designation_id LEFT JOIN sites s ON s.id=e.site_id WHERE e.id=$1`, [u.employeeId]) : null;
    const row = await this.db.one(`SELECT must_change_password, nickname, login_phone, menu_hidden, COALESCE((SELECT COALESCE(p.contact_person, p.name) FROM crm_partners p WHERE p.id=users.crm_partner_id),
      (SELECT b.buyer_name FROM crm_bookings b WHERE b.phone=users.login_phone AND users.login_phone IS NOT NULL ORDER BY b.id DESC LIMIT 1)) outside_name FROM users WHERE id=$1`, [u.userId]);
    return { user_id: u.userId, email: u.email, role: u.role, extra_roles: u.extraRoles ?? [], permissions: u.permissions, employee: emp, must_change_password: row.must_change_password, menu_hidden: row.menu_hidden ?? [], nickname: row.nickname, login_phone: row.login_phone, display_name: emp ? `${emp.first_name} ${emp.last_name ?? ''}`.trim() : (row.outside_name ?? row.login_phone ?? u.email) };
  }

  @Post('auth/change-password') async change(@Body() b: any, @User() u: AuthUser) {
    const d = pick(b, { current_password: { type: 'string', required: true }, new_password: { type: 'string', required: true } });
    validatePassword(d.new_password);
    const row = await this.db.one('SELECT password_hash FROM users WHERE id=$1', [u.userId]);
    if (!(await bcrypt.compare(d.current_password, row.password_hash))) throw new BadRequestException('Current password is incorrect');
    await this.db.q('UPDATE users SET password_hash=$1, must_change_password=false WHERE id=$2', [await bcrypt.hash(d.new_password, 10), u.userId]);
    await this.audit.log(u, 'auth.change_password', 'users', u.userId); return { ok: true };
  }

  // ---- Fingerprint login (trusted device). The secret lives only in the phone's biometric-protected storage; the server keeps a hash.
  @Post('auth/devices') async addDevice(@Body() b: any, @User() u: AuthUser) {
    const d = pick(b, { password: { type: 'string', required: true }, device_name: 'string' });
    const row = await this.db.one('SELECT password_hash FROM users WHERE id=$1', [u.userId]);
    if (!(await bcrypt.compare(d.password, row.password_hash))) throw new BadRequestException('Password is incorrect');
    const secret = crypto.randomBytes(32).toString('base64url');
    const r = (await this.db.q('INSERT INTO trusted_devices(user_id, secret_hash, device_name) VALUES ($1,$2,$3) RETURNING id', [u.userId, crypto.createHash('sha256').update(secret).digest('hex'), d.device_name ?? null]))[0];
    await this.audit.log(u, 'auth.device_added', 'users', u.userId, null, { device_id: r.id, device_name: d.device_name });
    return { device_id: r.id, device_secret: secret };
  }
  private async device(b: any) {
    const d = pick(b, { device_id: { type: 'int', required: true }, device_secret: { type: 'string', required: true } });
    const dev = await this.db.one(`SELECT t.*, u.is_active, u.locked_until FROM trusted_devices t JOIN users u ON u.id=t.user_id WHERE t.id=$1 AND t.revoked_at IS NULL`, [d.device_id]);
    const ok = dev && dev.is_active && crypto.timingSafeEqual(Buffer.from(dev.secret_hash), Buffer.from(crypto.createHash('sha256').update(d.device_secret).digest('hex')));
    if (!ok) throw new UnauthorizedException('Fingerprint login is no longer valid on this phone. Login with your password.');
    await this.db.q('UPDATE trusted_devices SET last_used_at=now() WHERE id=$1', [dev.id]);
    return dev;
  }
  @Public() @Post('auth/device-login') async deviceLogin(@Body() b: any, @Headers() h: any = {}, @Ip() ip?: string) {
    const dev = await this.device(b);
    void (async () => { try {
      await this.db.q('UPDATE users SET last_login_at=now(), failed_logins=0, locked_until=NULL WHERE id=$1', [dev.user_id]);
      await this.audit.log(null, 'auth.login_fingerprint', 'users', dev.user_id);
      await this.loginLog(dev.user_id, null, 'fingerprint', true, h, ip);
    } catch { /* ignore */ } })();
    return { token: signToken(dev.user_id) };
  }
  /** Forgot password but fingerprint works: set a new password without the old one (proved by the biometric-protected device secret). */
  @Public() @Post('auth/device-set-password') async deviceSetPassword(@Body() b: any) {
    const dev = await this.device(b); const d = pick(b, { new_password: { type: 'string', required: true } });
    validatePassword(d.new_password);
    await this.db.q('UPDATE users SET password_hash=$1, must_change_password=false, failed_logins=0, locked_until=NULL WHERE id=$2', [await bcrypt.hash(d.new_password, 10), dev.user_id]);
    await this.db.q(`UPDATE password_reset_requests SET status='resolved', resolved_at=now() WHERE user_id=$1 AND status='pending'`, [dev.user_id]);
    await this.audit.log(null, 'auth.password_set_fingerprint', 'users', dev.user_id); return { ok: true, token: signToken(dev.user_id) };
  }
  @Get('auth/devices') myDevices(@User() u: AuthUser) { return this.db.q('SELECT id, device_name, created_at, last_used_at FROM trusted_devices WHERE user_id=$1 AND revoked_at IS NULL ORDER BY id DESC', [u.userId]); }
  @Post('auth/devices/:id/revoke') async revokeDevice(@Param('id') id: string, @User() u: AuthUser) { await this.db.q('UPDATE trusted_devices SET revoked_at=now() WHERE id=$1 AND user_id=$2', [idParam(id), u.userId]); return { ok: true }; }

  /** Forgot password from the login screen: HR/Admin get a notification and reset with one click. Always answers the same way (no account probing). */
  /** Forgot password: a 6-digit code goes to the registered email (if email is set up); otherwise HR gets a reset request. */
  @Public() @Post('auth/forgot-password') async forgot(@Body() b: any) {
    const d = pick(b, { login: { type: 'string', required: true } });
    let u: any = null; try { u = await findLoginUser(this.db, d.login); } catch { u = null; }
    if (u && u.is_active) {
      const to = u.emp_email || (/@/.test(u.email ?? '') && !/\.demo$/.test(u.email) ? u.email : null);
      if (to && await mailReady(this.db)) {
        const recent = await this.db.one(`SELECT count(*)::int n FROM password_reset_codes WHERE user_id=$1 AND created_at > now() - interval '15 minutes'`, [u.id]);
        if (recent.n >= 3) throw new BadRequestException('Too many codes requested. Please wait 15 minutes.');
        const code = String(crypto.randomInt(100000, 1000000));
        await this.db.q(`INSERT INTO password_reset_codes(user_id, code_hash, sent_to, expires_at) VALUES ($1,$2,$3, now() + interval '10 minutes')`, [u.id, await bcrypt.hash(code, 10), to]);
        try {
          await sendMail(this.db, to, `SDI HRMS password code: ${code}`, `Namaste ${u.first_name ?? ''},\n\nYour SDI HRMS password reset code is ${code}. It is valid for 10 minutes.\nआपका SDI HRMS password बदलने का code ${code} है (10 मिनट तक valid)।\n\nIf you did not ask for this, ignore this email.`,
            `<div style="font-family:Arial,sans-serif;font-size:15px">Namaste ${u.first_name ?? ''},<br><br>Your SDI HRMS password reset code / आपका code:<div style="font-size:30px;font-weight:bold;letter-spacing:6px;margin:14px 0;color:#B8441A">${code}</div>Valid for 10 minutes / 10 मिनट तक valid.<br><br><small>If you did not ask for this, ignore this email.</small></div>`);
          await this.audit.log(null, 'auth.reset_code_sent', 'users', u.id);
          return { ok: true, channel: 'email', sent_to: maskEmail(to), message: `Code sent to ${maskEmail(to)}` };
        } catch (e: any) { await this.audit.log(null, 'auth.reset_code_failed', 'users', u.id, null, { error: String(e?.message ?? e).slice(0, 200) }); }
      }
      const r = await this.db.q(`INSERT INTO password_reset_requests(user_id) VALUES ($1) ON CONFLICT DO NOTHING RETURNING id`, [u.id]);
      if (r.length) {
        const admins = (await this.db.q(`SELECT u.id FROM users u JOIN roles r ON r.id=u.role_id WHERE u.is_active AND ('*' = ANY(r.permissions) OR 'roles.manage' = ANY(r.permissions))`)).map((x: any) => x.id);
        await this.notify.send(admins, 'Password reset request', `${[u.first_name, u.last_name].filter(Boolean).join(' ') || u.email} (${u.employee_code ?? u.email}) forgot the password. Open Users, Roles & Permissions → Reset.`, 'password_reset', { type: 'users', id: u.id });
        await this.audit.log(null, 'auth.forgot_password', 'users', u.id);
      }
    }
    return { ok: true, channel: 'hr', message: 'Request sent to HR. You will get a new temporary password from HR.' };
  }
  @Public() @Post('auth/reset-with-code') async resetWithCode(@Body() b: any) {
    const d = pick(b, { login: { type: 'string', required: true }, code: { type: 'string', required: true }, new_password: { type: 'string', required: true } });
    validatePassword(d.new_password);
    const u = await findLoginUser(this.db, d.login).catch(() => null); const bad = () => new BadRequestException('Wrong or expired code');
    if (!u) throw bad();
    const c = await this.db.one(`SELECT * FROM password_reset_codes WHERE user_id=$1 AND used_at IS NULL AND expires_at > now() ORDER BY id DESC LIMIT 1`, [u.id]);
    if (!c || c.attempts >= 5) throw bad();
    if (!(await bcrypt.compare(d.code.trim(), c.code_hash))) { await this.db.q('UPDATE password_reset_codes SET attempts=attempts+1 WHERE id=$1', [c.id]); throw bad(); }
    await this.db.q('UPDATE password_reset_codes SET used_at=now() WHERE id=$1', [c.id]);
    await this.db.q('UPDATE users SET password_hash=$1, must_change_password=false, failed_logins=0, locked_until=NULL WHERE id=$2', [await bcrypt.hash(d.new_password, 10), u.id]);
    await this.db.q(`UPDATE password_reset_requests SET status='resolved', resolved_at=now() WHERE user_id=$1 AND status='pending'`, [u.id]).catch(() => {});
    await this.audit.log(null, 'auth.reset_with_code', 'users', u.id); return { ok: true };
  }
  /** Nickname for login (must be unique). */
  @Post('me/nickname') async nickname(@Body() b: any, @User() u: AuthUser) {
    const d = pick(b, { nickname: { type: 'string', maxLen: 40 } }); const n = (d.nickname ?? '').trim();
    if (n && !/^[\p{L}\p{N}._ -]{2,40}$/u.test(n)) throw new BadRequestException('Nickname: 2–40 letters / numbers');
    if (n && /^\d+$/.test(n)) throw new BadRequestException('Nickname cannot be only numbers');
    try { await this.db.q('UPDATE users SET nickname=$2 WHERE id=$1', [u.userId, n || null]); } catch { throw new BadRequestException('This nickname is already taken'); }
    return { nickname: n || null };
  }
  @Perm('roles.manage') @Get('password-reset-requests') resetRequests() {
    return this.db.q(`SELECT p.*, u.email, e.employee_code, e.first_name || ' ' || COALESCE(e.last_name,'') name FROM password_reset_requests p JOIN users u ON u.id=p.user_id LEFT JOIN employees e ON e.id=u.employee_id WHERE p.status='pending' ORDER BY p.id`);
  }

  // ---- (86) Per-person rights: switch single permissions ON/OFF for one user, optionally until a date
  @Perm('roles.manage', 'audit.read') @Get('users/:id/permissions') async userPerms(@Param('id') id: string) {
    const u = await this.db.one(`SELECT u.id, u.email, r.key role, r.name role_name, r.permissions || COALESCE((SELECT array_agg(DISTINCT x) FROM user_extra_roles ur JOIN roles r2 ON r2.id=ur.role_id, unnest(r2.permissions) x WHERE ur.user_id=u.id), '{}') role_permissions, e.first_name || ' ' || COALESCE(e.last_name,'') name, e.employee_code FROM users u JOIN roles r ON r.id=u.role_id LEFT JOIN employees e ON e.id=u.employee_id WHERE u.id=$1`, [idParam(id)]);
    if (!u) throw new BadRequestException('Unknown user');
    const ov = await this.db.q(`SELECT p.permission, p.mode, p.expires_at, p.created_at, g.email granted_by_email FROM user_permissions p LEFT JOIN users g ON g.id=p.granted_by WHERE p.user_id=$1 AND (p.expires_at IS NULL OR p.expires_at > now()) AND (p.starts_at IS NULL OR p.starts_at <= now()) ORDER BY p.permission`, [u.id]);
    const eff = effectivePermissions(u.role_permissions, ov.filter((o: any) => o.mode === 'grant').map((o: any) => o.permission), ov.filter((o: any) => o.mode === 'revoke').map((o: any) => o.permission));
    return { ...u, overrides: ov, effective: eff, all: PERMISSIONS, locked: u.role === 'super_admin' };
  }
  @Perm('roles.manage') @Post('users/:id/permissions') async setUserPerm(@Param('id') id: string, @Body() b: any, @User() me: AuthUser) {
    const d = pick(b, { permission: { type: 'string', required: true }, mode: { type: 'string', required: true, enum: ['grant', 'revoke', 'inherit'] }, expires_at: 'string', starts_at: 'string', reason: 'text' });
    const status = await changeUserPermission(this.db, this.audit, this.notify, me, idParam(id), d as any);
    return { ...(await this.userPerms(String(idParam(id)))), status };
  }

  // ---- Users & roles (Module 24)
  /** One person, many roles: main role (users.role_id) + extra roles whose rights are added (e.g. HR + Accountant, Sales Executive + Telecaller). */
  @Perm('roles.manage') @Put('users/:id/extra-roles') async setExtraRoles(@Param('id') id: string, @Body() b: any, @User() me: AuthUser) {
    const d = pick(b, { role_keys: { type: 'string[]', required: true } }); const uid = idParam(id);
    const t = await this.db.one('SELECT r.key role FROM users u JOIN roles r ON r.id=u.role_id WHERE u.id=$1', [uid]); if (!t) throw new BadRequestException('Unknown user');
    if (t.role === 'super_admin') throw new BadRequestException('A Super Admin already has every right');
    const keys = [...new Set(d.role_keys as string[])].filter(k => k !== t.role);
    if (keys.includes('super_admin')) throw new ForbiddenException('Super Admin cannot be given as an extra role');
    if (keys.includes('admin') && !me.permissions.includes('*')) throw new ForbiddenException('Only the Super Admin can give the Admin role');
    const roles = await this.db.q('SELECT id, key FROM roles WHERE key = ANY($1)', [keys]); if (roles.length !== keys.length) throw new BadRequestException('Unknown role');
    if (uid === me.userId && !me.permissions.includes('*')) throw new ForbiddenException('You cannot change your own roles');
    { const cur = (await this.db.q('SELECT r.key FROM user_extra_roles x JOIN roles r ON r.id=x.role_id WHERE x.user_id=$1', [uid])).map((x: any) => x.key);
      const added = keys.filter(k => !cur.includes(k)); assertWithin(me, await rolePerms(this.db, added), 'give'); }
    await this.db.tx(async c => { await c.query('DELETE FROM user_extra_roles WHERE user_id=$1', [uid]); for (const r of roles) await c.query('INSERT INTO user_extra_roles(user_id, role_id) VALUES ($1,$2)', [uid, r.id]); });
    await this.audit.log(me, 'user.extra_roles', 'users', uid, null, { roles: keys });
    return { user_id: uid, main_role: t.role, extra_roles: keys };
  }
  @Perm('roles.manage', 'audit.read') @Get('users') users() {
    return this.db.q(`SELECT u.id, u.email, u.is_active, u.last_login_at, u.must_change_password, r.key role, r.name role_name, e.employee_code, e.photo_file_id, e.phone, u.employee_id, (SELECT count(*)::int FROM user_permissions p WHERE p.user_id=u.id AND (p.expires_at IS NULL OR p.expires_at > now()) AND (p.starts_at IS NULL OR p.starts_at <= now())) custom_rights, COALESCE((SELECT json_agg(json_build_object('key', r2.key, 'name', r2.name) ORDER BY r2.name) FROM user_extra_roles ur JOIN roles r2 ON r2.id=ur.role_id WHERE ur.user_id=u.id), '[]') extra_roles, e.first_name || ' ' || COALESCE(e.last_name,'') employee_name FROM users u JOIN roles r ON r.id=u.role_id LEFT JOIN employees e ON e.id=u.employee_id ORDER BY u.id`);
  }
  /** (12) Logins for many employees at once. Employees without email log in with their Employee ID. Passwords are shown once. */
  @Perm('roles.manage') @Post('users/bulk-create') async bulkCreate(@Body() b: any, @User() me: AuthUser) {
    const ids: number[] | null = Array.isArray(b?.employee_ids) ? b.employee_ids.map((x: any) => idParam(String(x))) : null;
    const roleKey = typeof b?.role_key === 'string' ? b.role_key : 'employee';
    if (roleKey === 'super_admin') throw new ForbiddenException('Super Admin cannot be given in bulk');
    const role = await this.db.one('SELECT id FROM roles WHERE key=$1', [roleKey]); if (!role) throw new BadRequestException('Unknown role');
    assertWithin(me, await rolePerms(this.db, [roleKey]), 'give');
    const emps = await this.db.q(`SELECT e.id, e.employee_code, e.first_name || ' ' || COALESCE(e.last_name,'') name, e.email, e.phone FROM employees e
      WHERE e.status IN ('active','onboarding','on_notice') AND NOT EXISTS (SELECT 1 FROM users u WHERE u.employee_id=e.id) ${ids ? 'AND e.id = ANY($1::int[])' : ''} ORDER BY e.id`, ids ? [ids] : []);
    const out: any[] = [];
    for (const e of emps) {
      const email = (e.email && !(await this.db.one('SELECT 1 FROM users WHERE lower(email)=lower($1)', [e.email]))) ? e.email : `${String(e.employee_code).toLowerCase()}@sdihrms.local`;
      const pw = tempPassword();
      await this.db.q('INSERT INTO users(email, password_hash, role_id, employee_id, must_change_password) VALUES ($1,$2,$3,$4,true)', [email, await bcrypt.hash(pw, 12), role.id, e.id]);
      out.push({ employee_id: e.id, name: e.name.trim(), employee_code: e.employee_code, phone: e.phone, login: e.employee_code, temporary_password: pw });
    }
    await this.audit.log(me, 'users.bulk_create', 'users', null, null, { count: out.length, role: roleKey });
    return { created: out.length, users: out, note: 'Login with Employee ID + temporary password. Each employee sets a new password at first login.' };
  }
  @Perm('roles.manage') @Post('users') async createUser(@Body() b: any, @User() me: AuthUser) {
    const d = pick(b, { email: { type: 'email', required: true }, role_key: { type: 'string', required: true }, employee_id: 'int' });
    const role = await this.db.one('SELECT id FROM roles WHERE key=$1', [d.role_key]); if (!role) throw new BadRequestException('Unknown role');
    if (d.role_key === 'super_admin' && me.role !== 'super_admin') throw new ForbiddenException('Only the Super Admin can make someone Super Admin');
    assertWithin(me, await rolePerms(this.db, [d.role_key]), 'give');
    const pw = tempPassword();
    const u = (await this.db.q(`INSERT INTO users(email, password_hash, role_id, employee_id, must_change_password) VALUES ($1,$2,$3,$4,true) RETURNING id, email`, [d.email, await bcrypt.hash(pw, 12), role.id, d.employee_id ?? null]))[0];
    await this.audit.log(me, 'create', 'users', u.id, null, { email: d.email, role: d.role_key });
    return { ...u, temporary_password: pw, note: 'Share this one-time password securely. The user must change it at first login.' };
  }
  @Perm('roles.manage') @Patch('users/:id') async updateUser(@Param('id') id: string, @Body() b: any, @User() me: AuthUser) {
    const d = pick(b, { role_key: 'string', is_active: 'bool' }, true); const uid = idParam(id);
    if (uid === me.userId && (d.is_active === false || (d.role_key && d.role_key !== me.role))) throw new BadRequestException('You cannot deactivate or demote your own account');
    const target = await this.db.one('SELECT r.key FROM users u JOIN roles r ON r.id=u.role_id WHERE u.id=$1', [uid]); if (!target) throw new BadRequestException('Unknown user');
    if (target.key === 'super_admin' && me.role !== 'super_admin') throw new ForbiddenException('Only the Super Admin can change a Super Admin account');
    if (d.role_key) { const r = await this.db.one('SELECT id FROM roles WHERE key=$1', [d.role_key]); if (!r) throw new BadRequestException('Unknown role');
      if (d.role_key === 'super_admin' && me.role !== 'super_admin') throw new ForbiddenException('Only the Super Admin can make someone Super Admin');
      assertWithin(me, await rolePerms(this.db, [d.role_key]), 'give');
      if (target.key === 'super_admin' && d.role_key !== 'super_admin' && (await this.db.one(`SELECT count(*)::int n FROM users u JOIN roles r ON r.id=u.role_id WHERE r.key='super_admin' AND u.is_active`)).n <= 1) throw new BadRequestException('At least one active Super Admin is required');
      await this.db.q('UPDATE users SET role_id=$1 WHERE id=$2', [r.id, uid]); }
    if (d.is_active != null) await this.db.q('UPDATE users SET is_active=$1 WHERE id=$2', [d.is_active, uid]);
    await this.audit.log(me, 'update', 'users', uid, null, d); return { ok: true };
  }
  @Perm('roles.manage') @Post('users/:id/reset-password') async reset(@Param('id') id: string, @User() me: AuthUser) {
    const pw = tempPassword(); await this.db.q('UPDATE users SET password_hash=$1, must_change_password=true, failed_logins=0, locked_until=NULL WHERE id=$2', [await bcrypt.hash(pw, 12), idParam(id)]);
    await this.db.q(`UPDATE password_reset_requests SET status='resolved', resolved_at=now(), resolved_by=$2 WHERE user_id=$1 AND status='pending'`, [idParam(id), me.userId]);
    await this.audit.log(me, 'reset_password', 'users', id); return { temporary_password: pw };
  }
  @Perm('roles.manage') @Get('roles') roles() { return this.db.q('SELECT r.*, (SELECT count(*) FROM users u WHERE u.role_id=r.id) user_count FROM roles r ORDER BY r.id'); }
  @Perm('roles.manage') @Get('permissions') perms() { return PERMISSIONS; }
  @Perm('roles.manage') @Post('roles') async createRole(@Body() b: any, @User() me: AuthUser) {
    const d = pick(b, { key: { type: 'string', required: true }, name: { type: 'string', required: true }, permissions: { type: 'string[]', required: true } });
    if (!/^[a-z_]{3,40}$/.test(d.key)) throw new BadRequestException('Role key must be lowercase letters/underscore');
    d.permissions = d.permissions.filter((p: string) => p in PERMISSIONS); assertWithin(me, d.permissions, 'give');
    const r = (await this.db.q('INSERT INTO roles(key, name, permissions) VALUES ($1,$2,$3) RETURNING *', [d.key, d.name, d.permissions]))[0];
    await this.audit.log(me, 'create', 'roles', r.id, null, r); return r;
  }
  @Perm('roles.manage') @Patch('roles/:id') async updateRole(@Param('id') id: string, @Body() b: any, @User() me: AuthUser) {
    const d = pick(b, { name: 'string', permissions: 'string[]' }, true); const before = await this.db.one('SELECT * FROM roles WHERE id=$1', [idParam(id)]);
    if (!before) throw new BadRequestException('Unknown role'); if (before.key === 'super_admin') throw new BadRequestException('Super Admin always has full access');
    const perms = d.permissions ? d.permissions.filter((p: string) => p in PERMISSIONS) : before.permissions;
    if ([me.role, ...(me.extraRoles ?? [])].includes(before.key) && !me.permissions.includes('*')) throw new ForbiddenException('You cannot change a role you have yourself');
    assertWithin(me, [...perms.filter((p: string) => !before.permissions.includes(p)), ...before.permissions.filter((p: string) => !perms.includes(p))], 'change');
    const r = (await this.db.q('UPDATE roles SET name=COALESCE($1,name), permissions=$2 WHERE id=$3 RETURNING *', [d.name ?? null, perms, before.id]))[0];
    await this.audit.log(me, 'update', 'roles', r.id, before, r); return r;
  }

  // ---- Settings & audit
  @Perm('settings.manage') @Get('settings') settings() { return this.db.q(`SELECT * FROM system_settings WHERE key <> 'whatsapp_report' ORDER BY key`); }
  @Perm('settings.manage') @Patch('settings/:key') async setSetting(@Param('key') key: string, @Body() b: any, @User() me: AuthUser) {
    if (!b || !('value' in b)) throw new BadRequestException('value required');
    const before = await this.db.one('SELECT * FROM system_settings WHERE key=$1', [key]); if (!before) throw new BadRequestException('Unknown setting');
    await this.db.q('UPDATE system_settings SET value=$1, updated_by=$2, updated_at=now() WHERE key=$3', [JSON.stringify(b.value), me.userId, key]);
    await this.audit.log(me, 'update', 'system_settings', key, before.value, b.value); return { ok: true };
  }
  @Perm('audit.read') @Get('audit-logs') auditLogs(@Query() q: any) {
    const p: any[] = []; const w: string[] = [];
    if (q.entity) { p.push(q.entity); w.push(`a.entity=$${p.length}`); }
    if (q.user_id) { p.push(Number(q.user_id)); w.push(`a.user_id=$${p.length}`); }
    if (q.search) { p.push(`%${q.search}%`); w.push(`(a.action ILIKE $${p.length} OR a.entity ILIKE $${p.length})`); }
    return this.db.q(`SELECT a.*, u.email FROM audit_logs a LEFT JOIN users u ON u.id=a.user_id ${w.length ? 'WHERE ' + w.join(' AND ') : ''} ORDER BY a.id DESC LIMIT 500`, p);
  }

  // ---- Notifications
  @Get('me/notifications') notifications(@User() u: AuthUser) { return this.db.q('SELECT * FROM notifications WHERE user_id=$1 ORDER BY id DESC LIMIT 100', [u.userId]); }
  @Post('me/notifications/read') async markRead(@Body() b: any, @User() u: AuthUser) {
    if (Array.isArray(b?.ids)) await this.db.q('UPDATE notifications SET is_read=true WHERE user_id=$1 AND id = ANY($2)', [u.userId, b.ids.map(Number)]);
    else await this.db.q('UPDATE notifications SET is_read=true WHERE user_id=$1', [u.userId]);
    return { ok: true };
  }
  @Post('me/device-token') async token(@Body() b: any, @User() u: AuthUser) {
    const d = pick(b, { platform: { type: 'string', required: true, enum: ['android', 'ios', 'web', 'windows'] }, token: { type: 'string', required: true } });
    await this.db.q('INSERT INTO device_tokens(user_id, platform, token) VALUES ($1,$2,$3) ON CONFLICT (token) DO UPDATE SET user_id=EXCLUDED.user_id', [u.userId, d.platform, d.token]); return { ok: true };
  }
}

export async function syncSystemRoles(db: Db) {
  for (const [key, r] of Object.entries(SYSTEM_ROLES)) await db.q('UPDATE roles SET permissions=$1 WHERE key=$2 AND is_system AND permissions = \'{}\'', [r.permissions, key]);
  // "All except …" roles always follow the code, so new features reach them automatically
  for (const key of ['admin', 'founder', 'director']) if (SYSTEM_ROLES[key]) await db.q('UPDATE roles SET permissions=$1 WHERE key=$2 AND is_system', [SYSTEM_ROLES[key].permissions, key]);
}
