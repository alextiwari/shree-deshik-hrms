import { Body, Controller, Get, Param, Post } from '@nestjs/common';
import { Db } from '../core/db';
import { Audit } from '../core/audit';
import { Notify } from '../core/notify';
import { AuthUser, Perm, User } from '../core/auth';
import { idParam, pick } from '../core/validate';
import { PORTAL_PERMS, effectivePermissions } from '@sdi/shared';
import { changeUserPermission } from './permission-center';

const RIGHT = 'vastu.compass';
/**
 * Vastu Compass (mobile app). The compass itself works on the phone; the server only decides who sees it.
 * It is an ordinary right (vastu.compass) in the same engine as every other right, so the Permission Center shows it too.
 * Default: Super Admin and Admin. They switch it on for anybody else from the compass screen.
 */
@Controller('vastu')
export class VastuController {
  constructor(private db: Db, private audit: Audit, private notify: Notify) {}

  private async people(uid?: number) {
    const rows = await this.db.q(`SELECT u.id, r.key role, r.name role_name, TRIM(COALESCE(e.first_name || ' ' || COALESCE(e.last_name,''), u.email)) name, e.employee_code, e.photo_file_id,
        r.permissions || COALESCE((SELECT array_agg(DISTINCT x) FROM user_extra_roles ur JOIN roles r2 ON r2.id=ur.role_id, unnest(r2.permissions) x WHERE ur.user_id=u.id), '{}') role_permissions,
        (SELECT p.mode FROM user_permissions p WHERE p.user_id=u.id AND p.permission=$1 AND (p.expires_at IS NULL OR p.expires_at > now()) AND (p.starts_at IS NULL OR p.starts_at <= now())) mode
      FROM users u JOIN roles r ON r.id=u.role_id LEFT JOIN employees e ON e.id=u.employee_id
      WHERE u.is_active AND NOT (r.permissions && $2::text[]) ${uid ? 'AND u.id=$3' : ''} ORDER BY 4`, uid ? [RIGHT, PORTAL_PERMS, uid] : [RIGHT, PORTAL_PERMS]);
    return rows.map((u: any) => {
      const eff = effectivePermissions(u.role_permissions, u.mode === 'grant' ? [RIGHT] : [], u.mode === 'revoke' ? [RIGHT] : []);
      return { user_id: u.id, name: u.name, employee_code: u.employee_code, photo_file_id: u.photo_file_id, role: u.role_name, by_role: u.role_permissions.includes(RIGHT) || u.role_permissions.includes('*'),
        allowed: eff.includes('*') || eff.includes(RIGHT), locked: u.role === 'super_admin' };
    });
  }

  @Perm('roles.manage') @Get('access') access() { return this.people(); }

  /** Switch the compass on / off for one person. Uses the shared rights engine (no escalation, Super Admin protected, audit log). */
  @Perm('roles.manage') @Post('access/:id') async setAccess(@Param('id') id: string, @Body() b: any, @User() me: AuthUser) {
    const d = pick(b, { allowed: { type: 'bool', required: true } }); const uid = idParam(id);
    const before = (await this.people(uid))[0];
    // nothing personal is stored when the role already gives the wanted answer
    const mode = before && before.by_role === d.allowed ? 'inherit' : d.allowed ? 'grant' : 'revoke';
    await changeUserPermission(this.db, this.audit, this.notify, me, uid, { permission: RIGHT, mode });
    if (d.allowed && before && !before.allowed) await this.notify.send([uid], 'Vastu Compass', 'आपके मोबाइल ऐप में Vastu Compass चालू हो गया है। Home पर इसका icon दबाएँ।', 'general').catch(() => {});
    return (await this.people(uid))[0];
  }
}
