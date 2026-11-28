import { BadRequestException, Body, Controller, ForbiddenException, Get, Param, Patch, Post, Query, UnauthorizedException } from '@nestjs/common';
import bcrypt from 'bcryptjs';
import crypto from 'node:crypto';
import { Db } from '../core/db';
import { Audit } from '../core/audit';
import { AuthUser, Perm, Public, User, signToken } from '../core/auth';
import { idParam, pick } from '../core/validate';
import { PERMISSIONS, SYSTEM_ROLES } from '@sdi/shared';

export function validatePassword(p: string) {
  if (typeof p !== 'string' || p.length < 10 || !/[A-Za-z]/.test(p) || !/\d/.test(p)) throw new BadRequestException('Password must be at least 10 characters and include letters and numbers');
}
export function tempPassword() { return 'Sdi-' + crypto.randomBytes(6).toString('base64url') + '9a'; }

@Controller()
export class AuthController {
  constructor(private db: Db, private audit: Audit) {}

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

  @Public() @Post('auth/login') async login(@Body() b: any) {
    const d = pick(b, { email: { type: 'string', required: true }, password: { type: 'string', required: true } });
    const ident = d.email.toLowerCase();
    const u = await this.db.one(`SELECT u.* FROM users u LEFT JOIN employees e ON e.id=u.employee_id WHERE lower(u.email)=$1 OR upper(e.employee_code)=upper($1)`, [ident]);
    if (u?.locked_until && new Date(u.locked_until) > new Date()) throw new UnauthorizedException('Account temporarily locked after failed attempts. Try again later.');
    const ok = u && u.is_active && await bcrypt.compare(d.password, u.password_hash);
    if (!ok) {
      if (u) await this.db.q(`UPDATE users SET failed_logins=failed_logins+1, locked_until = CASE WHEN failed_logins+1 >= 5 THEN now() + interval '15 minutes' ELSE NULL END WHERE id=$1`, [u.id]);
      throw new UnauthorizedException('Invalid email / employee ID or password');
    }
    await this.db.q('UPDATE users SET failed_logins=0, locked_until=NULL, last_login_at=now() WHERE id=$1', [u.id]);
    await this.audit.log({ userId: u.id } as any, 'auth.login', 'users', u.id);
    return { token: signToken(u.id), must_change_password: u.must_change_password };
  }

  @Get('auth/me') async me(@User() u: AuthUser) {
    const emp = u.employeeId ? await this.db.one(`SELECT e.id, e.employee_code, e.first_name, e.last_name, e.photo_file_id, e.gps_consent_at, e.gps_consent_revoked_at, d.name department, g.name designation, s.name site FROM employees e LEFT JOIN departments d ON d.id=e.department_id LEFT JOIN designations g ON g.id=e.designation_id LEFT JOIN sites s ON s.id=e.site_id WHERE e.id=$1`, [u.employeeId]) : null;
    const row = await this.db.one('SELECT must_change_password FROM users WHERE id=$1', [u.userId]);
    return { user_id: u.userId, email: u.email, role: u.role, permissions: u.permissions, employee: emp, must_change_password: row.must_change_password };
  }

  @Post('auth/change-password') async change(@Body() b: any, @User() u: AuthUser) {
    const d = pick(b, { current_password: { type: 'string', required: true }, new_password: { type: 'string', required: true } });
    validatePassword(d.new_password);
    const row = await this.db.one('SELECT password_hash FROM users WHERE id=$1', [u.userId]);
    if (!(await bcrypt.compare(d.current_password, row.password_hash))) throw new BadRequestException('Current password is incorrect');
    await this.db.q('UPDATE users SET password_hash=$1, must_change_password=false WHERE id=$2', [await bcrypt.hash(d.new_password, 12), u.userId]);
    await this.audit.log(u, 'auth.change_password', 'users', u.userId); return { ok: true };
  }

  // ---- Users & roles (Module 24)
  @Perm('roles.manage') @Get('users') users() {
    return this.db.q(`SELECT u.id, u.email, u.is_active, u.last_login_at, u.must_change_password, r.key role, r.name role_name, e.employee_code, e.first_name || ' ' || COALESCE(e.last_name,'') employee_name FROM users u JOIN roles r ON r.id=u.role_id LEFT JOIN employees e ON e.id=u.employee_id ORDER BY u.id`);
  }
  @Perm('roles.manage') @Post('users') async createUser(@Body() b: any, @User() me: AuthUser) {
    const d = pick(b, { email: { type: 'email', required: true }, role_key: { type: 'string', required: true }, employee_id: 'int' });
    const role = await this.db.one('SELECT id FROM roles WHERE key=$1', [d.role_key]); if (!role) throw new BadRequestException('Unknown role');
    const pw = tempPassword();
    const u = (await this.db.q(`INSERT INTO users(email, password_hash, role_id, employee_id, must_change_password) VALUES ($1,$2,$3,$4,true) RETURNING id, email`, [d.email, await bcrypt.hash(pw, 12), role.id, d.employee_id ?? null]))[0];
    await this.audit.log(me, 'create', 'users', u.id, null, { email: d.email, role: d.role_key });
    return { ...u, temporary_password: pw, note: 'Share this one-time password securely. The user must change it at first login.' };
  }
  @Perm('roles.manage') @Patch('users/:id') async updateUser(@Param('id') id: string, @Body() b: any, @User() me: AuthUser) {
    const d = pick(b, { role_key: 'string', is_active: 'bool' }, true); const uid = idParam(id);
    if (uid === me.userId && (d.is_active === false || (d.role_key && d.role_key !== me.role))) throw new BadRequestException('You cannot deactivate or demote your own account');
    if (d.role_key) { const r = await this.db.one('SELECT id FROM roles WHERE key=$1', [d.role_key]); if (!r) throw new BadRequestException('Unknown role'); await this.db.q('UPDATE users SET role_id=$1 WHERE id=$2', [r.id, uid]); }
    if (d.is_active != null) await this.db.q('UPDATE users SET is_active=$1 WHERE id=$2', [d.is_active, uid]);
    await this.audit.log(me, 'update', 'users', uid, null, d); return { ok: true };
  }
  @Perm('roles.manage') @Post('users/:id/reset-password') async reset(@Param('id') id: string, @User() me: AuthUser) {
    const pw = tempPassword(); await this.db.q('UPDATE users SET password_hash=$1, must_change_password=true, failed_logins=0, locked_until=NULL WHERE id=$2', [await bcrypt.hash(pw, 12), idParam(id)]);
    await this.audit.log(me, 'reset_password', 'users', id); return { temporary_password: pw };
  }
  @Perm('roles.manage') @Get('roles') roles() { return this.db.q('SELECT r.*, (SELECT count(*) FROM users u WHERE u.role_id=r.id) user_count FROM roles r ORDER BY r.id'); }
  @Perm('roles.manage') @Get('permissions') perms() { return PERMISSIONS; }
  @Perm('roles.manage') @Post('roles') async createRole(@Body() b: any, @User() me: AuthUser) {
    const d = pick(b, { key: { type: 'string', required: true }, name: { type: 'string', required: true }, permissions: { type: 'string[]', required: true } });
    if (!/^[a-z_]{3,40}$/.test(d.key)) throw new BadRequestException('Role key must be lowercase letters/underscore');
    d.permissions = d.permissions.filter((p: string) => p in PERMISSIONS);
    const r = (await this.db.q('INSERT INTO roles(key, name, permissions) VALUES ($1,$2,$3) RETURNING *', [d.key, d.name, d.permissions]))[0];
    await this.audit.log(me, 'create', 'roles', r.id, null, r); return r;
  }
  @Perm('roles.manage') @Patch('roles/:id') async updateRole(@Param('id') id: string, @Body() b: any, @User() me: AuthUser) {
    const d = pick(b, { name: 'string', permissions: 'string[]' }, true); const before = await this.db.one('SELECT * FROM roles WHERE id=$1', [idParam(id)]);
    if (!before) throw new BadRequestException('Unknown role'); if (before.key === 'super_admin') throw new BadRequestException('Super Admin always has full access');
    const perms = d.permissions ? d.permissions.filter((p: string) => p in PERMISSIONS) : before.permissions;
    const r = (await this.db.q('UPDATE roles SET name=COALESCE($1,name), permissions=$2 WHERE id=$3 RETURNING *', [d.name ?? null, perms, before.id]))[0];
    await this.audit.log(me, 'update', 'roles', r.id, before, r); return r;
  }

  // ---- Settings & audit
  @Perm('settings.manage') @Get('settings') settings() { return this.db.q('SELECT * FROM system_settings ORDER BY key'); }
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
}
