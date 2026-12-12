import { BadRequestException, Body, ConflictException, Controller, ForbiddenException, Get, NotFoundException, Param, Post, Put, Query } from '@nestjs/common';
import { Db } from '../core/db';
import { Audit } from '../core/audit';
import { Notify } from '../core/notify';
import { AuthUser, Perm, User, can } from '../core/auth';
import { idParam, pick } from '../core/validate';
import { FIELD_MATRIX, HIGH_RISK_PERMS, PERMISSIONS, PERMISSION_ACTIONS, PERMISSION_MATRIX, PORTAL_PERMS, SYSTEM_ROLES, effectivePermissions } from '@sdi/shared';

/**
 * Permission Center — one engine (main role + extra roles + per-person grants − revokes), now with:
 *  - no escalation: nobody can give a right they do not have themselves (Super Admin excepted), or change their own rights / roles
 *  - Super Admin protection, high-risk rights given by others wait for the Super Admin
 *  - temporary access (start + end), templates, bulk assignment, user preview with the source of every right, history, reset to default
 */
const isSuper = (u: AuthUser) => u.role === 'super_admin' || u.permissions.includes('*');
/** Roles that always follow the code (refreshed at every start) – restrict a person in them with per-person revokes instead. */
export const CODE_ROLES = ['super_admin', 'admin', 'founder', 'director'];

/** Rights in `perms` that `me` may not hand out (portal rights belong to outside logins and are not a staff power). */
export function beyondAuthority(me: AuthUser, perms: string[]): string[] {
  if (isSuper(me)) return [];
  return [...new Set(perms)].filter(p => p !== '*' ? !PORTAL_PERMS.includes(p) && !me.permissions.includes(p) : true);
}
export function assertWithin(me: AuthUser, perms: string[], what = 'give') {
  const x = beyondAuthority(me, perms);
  if (x.length) throw new ForbiddenException(`You cannot ${what} rights you do not have yourself: ${x.slice(0, 6).join(', ')}${x.length > 6 ? ' …' : ''}`);
}
export async function rolePerms(db: Db, keys: string[]) { return keys.length ? (await db.q('SELECT unnest(permissions) p FROM roles WHERE key = ANY($1)', [keys])).map((r: any) => r.p) : []; }

type PermChange = { permission: string; mode: 'grant' | 'revoke' | 'inherit'; starts_at?: string | null; expires_at?: string | null; reason?: string | null };
/** One per-person change, with every check. Returns 'applied' or 'requested' (waiting for the Super Admin). */
export async function changeUserPermission(db: Db, audit: Audit, notify: Notify | null, me: AuthUser, uid: number, d: PermChange): Promise<'applied' | 'requested'> {
  if (!(d.permission in PERMISSIONS)) throw new BadRequestException(`Unknown permission ${d.permission}`);
  for (const k of ['starts_at', 'expires_at'] as const) if (d[k] && isNaN(Date.parse(d[k]!))) throw new BadRequestException(`${k} must be a date/time`);
  if (d.expires_at && Date.parse(d.expires_at) < Date.now()) throw new BadRequestException('End date must be in the future');
  if (d.starts_at && d.expires_at && Date.parse(d.expires_at) <= Date.parse(d.starts_at)) throw new BadRequestException('End must be after start');
  const t = await db.one('SELECT r.key role FROM users u JOIN roles r ON r.id=u.role_id WHERE u.id=$1', [uid]); if (!t) throw new BadRequestException('Unknown user');
  if (t.role === 'super_admin') throw new ForbiddenException('Super Admin always has every right – nobody can reduce it');
  if (uid === me.userId && !isSuper(me)) throw new ForbiddenException('You cannot change your own rights');
  assertWithin(me, [d.permission], d.mode === 'grant' ? 'give' : 'change');
  if (d.mode === 'grant' && HIGH_RISK_PERMS.includes(d.permission) && !isSuper(me)) {
    const r = await db.one(`INSERT INTO permission_change_requests(kind, target_id, payload, reason, requested_by) VALUES ('user_permission',$1,$2,$3,$4) RETURNING id`, [uid, d, d.reason ?? null, me.userId]);
    await audit.log(me, 'permission.request', 'users', uid, null, { ...d, request_id: r.id });
    if (notify) { const sa = (await db.q(`SELECT u.id FROM users u JOIN roles r ON r.id=u.role_id WHERE r.key='super_admin' AND u.is_active`)).map((x: any) => x.id); await notify.send(sa, '🔐 Right waiting for your approval', `${me.email} wants to give "${d.permission}" to user #${uid}.`, 'security').catch(() => {}); }
    return 'requested';
  }
  const before = await db.one('SELECT permission, mode, starts_at, expires_at FROM user_permissions WHERE user_id=$1 AND permission=$2', [uid, d.permission]);
  if (d.mode === 'inherit') await db.q('DELETE FROM user_permissions WHERE user_id=$1 AND permission=$2', [uid, d.permission]);
  else await db.q(`INSERT INTO user_permissions(user_id, permission, mode, starts_at, expires_at, granted_by, note) VALUES ($1,$2,$3,$4,$5,$6,$7)
    ON CONFLICT (user_id, permission) DO UPDATE SET mode=EXCLUDED.mode, starts_at=EXCLUDED.starts_at, expires_at=EXCLUDED.expires_at, granted_by=EXCLUDED.granted_by, note=EXCLUDED.note, created_at=now()`,
    [uid, d.permission, d.mode, d.starts_at ?? null, d.expires_at ?? null, me.userId, d.reason ?? null]);
  await audit.log(me, `permission.${d.mode}`, 'users', uid, before ?? null, { permission: d.permission, mode: d.mode, starts_at: d.starts_at ?? null, expires_at: d.expires_at ?? null, reason: d.reason ?? null });
  return 'applied';
}

@Controller('permission-center')
export class PermissionCenterController {
  constructor(private db: Db, private audit: Audit, private notify: Notify) {}

  @Perm('roles.manage', 'audit.read') @Get('meta') async meta(@User() me: AuthUser) {
    const roles = await this.db.q(`SELECT r.id, r.key, r.name, r.is_system, r.permissions, (SELECT count(*)::int FROM users u WHERE u.role_id=r.id AND u.is_active) users,
      (SELECT count(*)::int FROM user_extra_roles x JOIN users u ON u.id=x.user_id WHERE x.role_id=r.id AND u.is_active) extra_users FROM roles r ORDER BY r.is_system DESC, r.name`);
    return { permissions: PERMISSIONS, matrix: PERMISSION_MATRIX, actions: PERMISSION_ACTIONS, fields: FIELD_MATRIX, high_risk: HIGH_RISK_PERMS, portal: PORTAL_PERMS,
      roles: roles.map((r: any) => ({ ...r, follows_code: CODE_ROLES.includes(r.key), has_default: !!SYSTEM_ROLES[r.key] && r.is_system })),
      me: { super: isSuper(me), permissions: me.permissions, can_manage: can(me, 'roles.manage') } };
  }

  // ------------------------------------------------------------------ roles
  @Perm('roles.manage') @Put('roles/:id') async setRole(@Param('id') id: string, @Body() b: any, @User() me: AuthUser) {
    const d = pick(b, { permissions: { type: 'string[]', required: true }, reason: { type: 'text', maxLen: 500 } });
    const r = await this.db.one('SELECT * FROM roles WHERE id=$1', [idParam(id)]); if (!r) throw new NotFoundException('Role not found');
    if (CODE_ROLES.includes(r.key)) throw new BadRequestException(`${r.name} always has its fixed rights. To limit one person, switch rights off for that person.`);
    const mine = [me.role, ...(me.extraRoles ?? [])]; if (mine.includes(r.key) && !isSuper(me)) throw new ForbiddenException('You cannot change a role you have yourself');
    const next = [...new Set((d.permissions as string[]).filter(p => p in PERMISSIONS))];
    const added = next.filter(p => !r.permissions.includes(p)), removed = (r.permissions as string[]).filter(p => !next.includes(p));
    assertWithin(me, [...added, ...removed], 'change');
    if (added.some(p => HIGH_RISK_PERMS.includes(p)) && !isSuper(me)) {
      const q = await this.db.one(`INSERT INTO permission_change_requests(kind, target_id, payload, reason, requested_by) VALUES ('role_permissions',$1,$2,$3,$4) RETURNING id`, [r.id, { permissions: next, added, removed }, d.reason ?? null, me.userId]);
      await this.audit.log(me, 'role.request', 'roles', r.id, null, { added, removed, request_id: q.id });
      return { status: 'requested', request_id: q.id };
    }
    const after = (await this.db.q('UPDATE roles SET permissions=$2 WHERE id=$1 RETURNING *', [r.id, next]))[0];
    await this.audit.log(me, 'role.permissions', 'roles', r.id, { permissions: r.permissions }, { permissions: next, added, removed, reason: d.reason ?? null });
    return { status: 'applied', role: after, added, removed };
  }
  @Perm('roles.manage') @Post('roles/:id/reset') async reset(@Param('id') id: string, @Body() b: any, @User() me: AuthUser) {
    if (b?.confirm !== true) throw new BadRequestException('Send confirm: true to reset this role to its default rights');
    const r = await this.db.one('SELECT * FROM roles WHERE id=$1', [idParam(id)]); if (!r) throw new NotFoundException('Role not found');
    const def = r.is_system ? SYSTEM_ROLES[r.key]?.permissions : null; if (!def) throw new BadRequestException('Only built-in roles have a default');
    if (CODE_ROLES.includes(r.key)) throw new BadRequestException('This role is always at its default');
    const mine = [me.role, ...(me.extraRoles ?? [])]; if (mine.includes(r.key) && !isSuper(me)) throw new ForbiddenException('You cannot change a role you have yourself');
    assertWithin(me, [...def.filter(p => !r.permissions.includes(p)), ...(r.permissions as string[]).filter(p => !def.includes(p))], 'change');
    await this.db.q('UPDATE roles SET permissions=$2 WHERE id=$1', [r.id, def]);
    await this.audit.log(me, 'role.reset', 'roles', r.id, { permissions: r.permissions }, { permissions: def }); return { ok: true, permissions: def };
  }

  // ------------------------------------------------------------------ users
  @Perm('roles.manage', 'audit.read') @Get('users/:id/preview') async preview(@Param('id') id: string) {
    const uid = idParam(id);
    const u = await this.db.one(`SELECT u.id, u.email, u.is_active, r.key role, r.name role_name, r.permissions role_perms, e.first_name || ' ' || COALESCE(e.last_name,'') name
      FROM users u JOIN roles r ON r.id=u.role_id LEFT JOIN employees e ON e.id=u.employee_id WHERE u.id=$1`, [uid]); if (!u) throw new NotFoundException('User not found');
    const extras = await this.db.q('SELECT r.key, r.name, r.permissions FROM user_extra_roles x JOIN roles r ON r.id=x.role_id WHERE x.user_id=$1', [uid]);
    const ov = await this.db.q(`SELECT p.permission, p.mode, p.starts_at, p.expires_at, p.note, p.created_at, g.email granted_by FROM user_permissions p LEFT JOIN users g ON g.id=p.granted_by WHERE p.user_id=$1 ORDER BY p.permission`, [uid]);
    const now = Date.now(); const live = (o: any) => (!o.starts_at || Date.parse(o.starts_at) <= now) && (!o.expires_at || Date.parse(o.expires_at) > now);
    const base = [...u.role_perms, ...extras.flatMap((x: any) => x.permissions)];
    const eff = effectivePermissions(base, ov.filter((o: any) => o.mode === 'grant' && live(o)).map((o: any) => o.permission), ov.filter((o: any) => o.mode === 'revoke' && live(o)).map((o: any) => o.permission));
    const has = (p: string) => eff.includes('*') || eff.includes(p);
    const source = (p: string) => { const o = ov.find((x: any) => x.permission === p && live(x)); if (o) return o.mode === 'grant' ? 'granted to this person' : 'switched off for this person';
      if (u.role_perms.includes('*') || u.role_perms.includes(p)) return `role: ${u.role_name}`; const ex = extras.find((x: any) => x.permissions.includes(p)); return ex ? `extra role: ${ex.name}` : null; };
    return { user: { id: u.id, email: u.email, name: String(u.name ?? '').trim(), role: u.role, role_name: u.role_name, is_active: u.is_active, super: u.role === 'super_admin' },
      extra_roles: extras.map((x: any) => ({ key: x.key, name: x.name })), overrides: ov.map((o: any) => ({ ...o, active: live(o), scheduled: !!o.starts_at && Date.parse(o.starts_at) > now })),
      effective: eff.includes('*') ? Object.keys(PERMISSIONS) : eff,
      rights: Object.keys(PERMISSIONS).map(p => ({ permission: p, label: (PERMISSIONS as any)[p], has: has(p), source: has(p) || ov.some((o: any) => o.permission === p) ? source(p) : null })),
      matrix: PERMISSION_MATRIX.map(m => ({ module: m.module, group: m.group, actions: Object.fromEntries(Object.entries(m.actions).map(([a, p]) => [a, has(p!)])) })),
      fields: FIELD_MATRIX.map(f => ({ field: f.field, view: f.view ? has(f.view) : null, edit: f.edit ? has(f.edit) : null })) };
  }
  @Perm('roles.manage') @Post('users/:id/permission') async userPermission(@Param('id') id: string, @Body() b: any, @User() me: AuthUser) {
    const d = pick(b, { permission: { type: 'string', required: true }, mode: { type: 'string', required: true, enum: ['grant', 'revoke', 'inherit'] }, starts_at: 'string', expires_at: 'string', reason: { type: 'text', maxLen: 500 } });
    const status = await changeUserPermission(this.db, this.audit, this.notify, me, idParam(id), d as PermChange); return { status };
  }
  /** Same change for many people at once (each person checked separately; one failure stops nothing else). */
  @Perm('roles.manage') @Post('bulk') async bulk(@Body() b: any, @User() me: AuthUser) {
    const d = pick(b, { user_ids: { type: 'int[]', required: true }, permissions: { type: 'string[]', required: true }, mode: { type: 'string', required: true, enum: ['grant', 'revoke', 'inherit'] }, starts_at: 'string', expires_at: 'string', reason: { type: 'text', maxLen: 500 } });
    if (!d.user_ids.length || d.user_ids.length > 200 || !d.permissions.length || d.permissions.length > 60) throw new BadRequestException('Choose 1–200 people and 1–60 rights');
    assertWithin(me, d.permissions, d.mode === 'grant' ? 'give' : 'change');
    const out = { applied: 0, requested: 0, failed: [] as { user_id: number; permission: string; error: string }[] };
    for (const uid of d.user_ids) for (const p of d.permissions) {
      try { const s = await changeUserPermission(this.db, this.audit, this.notify, me, uid, { permission: p, mode: d.mode, starts_at: d.starts_at, expires_at: d.expires_at, reason: d.reason }); out[s]++; }
      catch (e: any) { out.failed.push({ user_id: uid, permission: p, error: e.message }); }
    }
    return out;
  }

  // ------------------------------------------------------------------ templates
  @Perm('roles.manage') @Get('templates') templates() { return this.db.q(`SELECT t.*, u.email created_by_email FROM permission_templates t LEFT JOIN users u ON u.id=t.created_by ORDER BY t.name`); }
  @Perm('roles.manage') @Post('templates') async saveTemplate(@Body() b: any, @User() me: AuthUser) {
    const d = pick(b, { id: 'int', name: { type: 'string', required: true, maxLen: 80 }, description: { type: 'text', maxLen: 400 }, permissions: { type: 'string[]', required: true } });
    const perms = [...new Set((d.permissions as string[]).filter(p => p in PERMISSIONS))]; if (!perms.length) throw new BadRequestException('Choose at least one right');
    assertWithin(me, perms, 'put in a template');
    const r = d.id ? await this.db.one('UPDATE permission_templates SET name=$2, description=$3, permissions=$4, updated_at=now() WHERE id=$1 RETURNING *', [d.id, d.name, d.description ?? null, perms])
      : await this.db.one('INSERT INTO permission_templates(name, description, permissions, created_by) VALUES ($1,$2,$3,$4) RETURNING *', [d.name, d.description ?? null, perms, me.userId]);
    if (!r) throw new NotFoundException(); await this.audit.log(me, d.id ? 'update' : 'create', 'permission_templates', r.id, null, r); return r;
  }
  @Perm('roles.manage') @Post('templates/:id/delete') async delTemplate(@Param('id') id: string, @User() me: AuthUser) {
    const r = await this.db.one('DELETE FROM permission_templates WHERE id=$1 RETURNING *', [idParam(id)]); if (!r) throw new NotFoundException(); await this.audit.log(me, 'delete', 'permission_templates', r.id, r, null); return { ok: true };
  }
  /** Apply a template: as a role's full right list, or as grants for people (optionally for a time). */
  @Perm('roles.manage') @Post('templates/:id/apply') async apply(@Param('id') id: string, @Body() b: any, @User() me: AuthUser) {
    const t = await this.db.one('SELECT * FROM permission_templates WHERE id=$1', [idParam(id)]); if (!t) throw new NotFoundException('Template not found');
    const d = pick(b, { to: { type: 'string', required: true, enum: ['role', 'users'] }, role_id: 'int', user_ids: 'int[]', starts_at: 'string', expires_at: 'string' });
    if (d.to === 'role') { if (!d.role_id) throw new BadRequestException('Choose a role'); return this.setRole(String(d.role_id), { permissions: t.permissions, reason: `Template: ${t.name}` }, me); }
    if (!d.user_ids?.length) throw new BadRequestException('Choose people');
    return this.bulk({ user_ids: d.user_ids, permissions: t.permissions, mode: 'grant', starts_at: d.starts_at, expires_at: d.expires_at, reason: `Template: ${t.name}` }, me);
  }

  // ------------------------------------------------------------------ approvals (Super Admin)
  @Perm('roles.manage', 'audit.read') @Get('requests') requests(@Query('status') st: string) {
    return this.db.q(`SELECT q.*, ru.email requested_by_email, du.email decided_by_email, COALESCE(tu.email, ro.name) target FROM permission_change_requests q LEFT JOIN users ru ON ru.id=q.requested_by LEFT JOIN users du ON du.id=q.decided_by
      LEFT JOIN users tu ON q.kind='user_permission' AND tu.id=q.target_id LEFT JOIN roles ro ON q.kind='role_permissions' AND ro.id=q.target_id
      WHERE ${st === 'all' ? 'TRUE' : `q.status='pending'`} ORDER BY q.id DESC LIMIT 200`);
  }
  @Post('requests/:id/decide') async decide(@Param('id') id: string, @Body() b: any, @User() me: AuthUser) {
    if (!isSuper(me)) throw new ForbiddenException('Only the Super Admin approves high-risk rights');
    const d = pick(b, { decision: { type: 'string', required: true, enum: ['approved', 'rejected'] }, note: { type: 'text', maxLen: 500 } });
    const q = await this.db.one(`SELECT * FROM permission_change_requests WHERE id=$1 AND status='pending'`, [idParam(id)]); if (!q) throw new ConflictException('Not waiting for a decision');
    if (d.decision === 'approved') {
      if (q.kind === 'user_permission') await changeUserPermission(this.db, this.audit, null, me, q.target_id, q.payload);
      else { const r = await this.db.one('SELECT * FROM roles WHERE id=$1', [q.target_id]); if (r) { await this.db.q('UPDATE roles SET permissions=$2 WHERE id=$1', [r.id, q.payload.permissions]); await this.audit.log(me, 'role.permissions', 'roles', r.id, { permissions: r.permissions }, { ...q.payload, request_id: q.id }); } }
    }
    await this.db.q('UPDATE permission_change_requests SET status=$2, decided_by=$3, decided_at=now(), decision_note=$4 WHERE id=$1', [q.id, d.decision, me.userId, d.note ?? null]);
    await this.notify.send([q.requested_by], d.decision === 'approved' ? '✅ Right change approved' : '❌ Right change not approved', `Request #${q.id}${d.note ? ': ' + d.note : ''}`, 'security').catch(() => {});
    return { ok: true };
  }

  // ------------------------------------------------------------------ history
  @Perm('roles.manage', 'audit.read') @Get('history') history(@Query('user_id') userId: string) {
    const p: any[] = []; let w = `(a.action LIKE 'permission.%' OR a.action LIKE 'role.%' OR a.action IN ('user.extra_roles') OR (a.entity='roles') OR (a.entity='users' AND a.action='update') OR a.entity='permission_templates')`;
    if (userId) { p.push(String(idParam(userId))); w += ` AND a.entity='users' AND a.entity_id=$1`; }
    return this.db.q(`SELECT a.id, a.action, a.entity, a.entity_id, a.before old_value, a.after new_value, a.created_at, u.email actor FROM audit_logs a LEFT JOIN users u ON u.id=a.user_id WHERE ${w} ORDER BY a.id DESC LIMIT 300`, p);
  }
}
