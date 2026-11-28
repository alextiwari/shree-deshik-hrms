import { CanActivate, ExecutionContext, ForbiddenException, Injectable, SetMetadata, UnauthorizedException, createParamDecorator } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { Permission, Role, can } from '../../../shared/src/permissions';
import { DbService } from './db.service';

export interface AuthUser { id: number; employeeId: number | null; role: Role; login: string }

export const IS_PUBLIC = 'isPublic';
export const Public = () => SetMetadata(IS_PUBLIC, true);
export const PERM = 'permission';
/** Require one of the given permissions */
export const Requires = (...p: Permission[]) => SetMetadata(PERM, p);
export const CurrentUser = createParamDecorator((_d, ctx: ExecutionContext) => ctx.switchToHttp().getRequest().user as AuthUser);

@Injectable()
export class AuthGuard implements CanActivate {
  constructor(private jwt: JwtService, private reflector: Reflector, private db: DbService) {}
  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const targets = [ctx.getHandler(), ctx.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, targets)) return true;
    const req = ctx.switchToHttp().getRequest();
    const h: string = req.headers.authorization || '';
    if (!h.startsWith('Bearer ')) throw new UnauthorizedException('Login required');
    let p: any;
    try {
      p = this.jwt.verify(h.slice(7));
      if (p.typ !== 'access') throw new Error('wrong token type');
    } catch {
      throw new UnauthorizedException('Session expired – please log in again');
    }
    // a disabled account or a changed role takes effect immediately, not when the token expires
    const row = await this.db.one('SELECT role, is_active, employee_id FROM users WHERE id=$1', [p.sub]);
    if (!row || !row.is_active) throw new UnauthorizedException('This account is disabled');
    req.user = { id: p.sub, employeeId: row.employee_id ?? null, role: row.role, login: p.login } as AuthUser;
    const need = this.reflector.getAllAndOverride<Permission[]>(PERM, targets);
    if (need && !need.some((x) => can(req.user.role, x))) throw new ForbiddenException('You do not have permission for this action');
    return true;
  }
}
export { can };
