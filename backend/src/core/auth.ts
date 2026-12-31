import { CanActivate, ExecutionContext, ForbiddenException, Injectable, SetMetadata, UnauthorizedException, createParamDecorator } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import jwt from 'jsonwebtoken';
import { config } from './config';
import { Db } from './db';
import { hasPermission, effectivePermissions } from '@sdi/shared';

export interface AuthUser { userId: number; email: string; role: string; extraRoles?: string[]; permissions: string[]; employeeId: number | null; departmentId: number | null; siteId: number | null }
export const PUBLIC = 'public'; export const PERMS = 'perms';
export const Public = () => SetMetadata(PUBLIC, true);
/** Requires ANY of the listed permissions. */
export const Perm = (...p: string[]) => SetMetadata(PERMS, p);
export const User = createParamDecorator((_: unknown, ctx: ExecutionContext) => ctx.switchToHttp().getRequest().user as AuthUser);

export function signToken(userId: number) { return jwt.sign({ sub: userId }, config.jwtSecret, { expiresIn: config.jwtTtl as any, issuer: 'sdi-hrms' }); }

@Injectable()
export class AuthGuard implements CanActivate {
  constructor(private reflector: Reflector, private db: Db) {}
  async canActivate(ctx: ExecutionContext) {
    const isPublic = this.reflector.getAllAndOverride<boolean>(PUBLIC, [ctx.getHandler(), ctx.getClass()]);
    const req = ctx.switchToHttp().getRequest();
    if (isPublic) return true;
    const h: string = req.headers.authorization || '';
    const token = h.startsWith('Bearer ') ? h.slice(7) : (req.query?.access_token as string | undefined);
    if (!token) throw new UnauthorizedException('Login required');
    let sub: number;
    try { sub = Number((jwt.verify(token, config.jwtSecret, { issuer: 'sdi-hrms' }) as any).sub); } catch { throw new UnauthorizedException('Session expired, please log in again'); }
    const u = await loadUser(this.db, sub);
    if (!u) throw new UnauthorizedException('Account disabled');
    // Remember which app version / phone each person uses (Settings → Updates shows it). Written at most every 10 minutes.
    const build = Number(req.headers['x-app-build']) || null; const dname = (req.headers['x-device-name'] as string | undefined)?.slice(0, 80) ?? null;
    if (build) this.db.q(`UPDATE users SET last_app_build=$2, last_device_name=COALESCE($3, last_device_name), last_seen_at=now() WHERE id=$1 AND (last_app_build IS DISTINCT FROM $2 OR last_seen_at IS NULL OR last_seen_at < now() - interval '10 minutes')`, [u.userId, build, dname]).catch(() => {});
    req.user = u;
    const need = this.reflector.getAllAndOverride<string[]>(PERMS, [ctx.getHandler(), ctx.getClass()]);
    if (need?.length && !need.some(p => hasPermission(u.permissions, p))) throw new ForbiddenException('You do not have permission for this action');
    return true;
  }
}
/** The active user with all rights (roles, extra roles, personal grants); null when missing or switched off. */
export async function loadUser(db: Db, sub: number): Promise<AuthUser | null> {
  const u = await db.one(`SELECT u.id, u.email, u.is_active, u.employee_id, r.key role, e.department_id, e.site_id,
    r.permissions || COALESCE((SELECT array_agg(DISTINCT x) FROM user_extra_roles ur JOIN roles r2 ON r2.id=ur.role_id, unnest(r2.permissions) x WHERE ur.user_id=u.id), '{}') permissions,
    COALESCE((SELECT array_agg(r2.key ORDER BY r2.key) FROM user_extra_roles ur JOIN roles r2 ON r2.id=ur.role_id WHERE ur.user_id=u.id), '{}') extra_roles,
    COALESCE((SELECT array_agg(p.permission) FROM user_permissions p WHERE p.user_id=u.id AND p.mode='grant' AND (p.expires_at IS NULL OR p.expires_at > now()) AND (p.starts_at IS NULL OR p.starts_at <= now())), '{}') grants,
    COALESCE((SELECT array_agg(p.permission) FROM user_permissions p WHERE p.user_id=u.id AND p.mode='revoke' AND (p.expires_at IS NULL OR p.expires_at > now()) AND (p.starts_at IS NULL OR p.starts_at <= now())), '{}') revokes
    FROM users u JOIN roles r ON r.id=u.role_id LEFT JOIN employees e ON e.id=u.employee_id WHERE u.id=$1`, [sub]);
  if (!u || !u.is_active) return null;
  u.permissions = effectivePermissions(u.permissions, u.grants, u.revokes);
  return { userId: u.id, email: u.email, role: u.role, extraRoles: u.extra_roles, permissions: u.permissions, employeeId: u.employee_id, departmentId: u.department_id, siteId: u.site_id } as AuthUser;
}
/** For public routes that answer a little more when somebody is logged in. A wrong or old login is simply nobody. */
export async function optionalUser(db: Db, req: any): Promise<AuthUser | null> {
  const h: string = req?.headers?.authorization || ''; if (!h.startsWith('Bearer ')) return null;
  try { return await loadUser(db, Number((jwt.verify(h.slice(7), config.jwtSecret, { issuer: 'sdi-hrms' }) as any).sub)); } catch { return null; }
}
export function can(u: AuthUser, p: string) { return hasPermission(u.permissions, p); }
export function requireEmployee(u: AuthUser): number { if (!u.employeeId) throw new ForbiddenException('This account is not linked to an employee profile'); return u.employeeId; }

/** SQL fragment limiting employee visibility for scoped roles (Site Manager → own site; Department Head → own department). alias = employees table alias */
export function scopeFilter(u: AuthUser, alias: string, params: any[]): string {
  if (u.permissions.includes('*') || !['site_manager', 'department_head'].includes(u.role)) return 'TRUE';
  if (u.role === 'site_manager') { params.push(u.siteId, u.employeeId); return `(${alias}.site_id = $${params.length - 1} OR ${alias}.reporting_manager_id = $${params.length})`; }
  params.push(u.departmentId, u.employeeId); return `(${alias}.department_id = $${params.length - 1} OR ${alias}.reporting_manager_id = $${params.length})`;
}

/** Phone identity sent by the employee app on every request. */
export function deviceOf(h: Record<string, any>) {
  return { id: (h['x-device-id'] as string | undefined)?.slice(0, 80) || null, name: (h['x-device-name'] as string | undefined)?.slice(0, 80) || null, build: Number(h['x-app-build']) || null, ua: (h['user-agent'] as string | undefined)?.slice(0, 200) || null };
}
