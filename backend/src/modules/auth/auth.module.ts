import { BadRequestException, Body, Controller, ForbiddenException, Get, HttpCode, Injectable, Module, NotFoundException, Param, Patch, Post, Req, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { hash, verify } from '@node-rs/argon2';
import { IsBoolean, IsIn, IsInt, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';
import { DbService } from '../../common/db.service';
import { AuditService } from '../../common/audit.service';
import { AuthUser, CurrentUser, Public, Requires } from '../../common/auth';
import { ROLES } from '../../../../shared/src/permissions';

export const PASSWORD_RULE = /^(?=.*[A-Za-z])(?=.*\d).{10,128}$/;
export const hashPassword = (p: string) => hash(p, { memoryCost: 19456, timeCost: 2, parallelism: 1 });

class LoginDto { @IsString() @MaxLength(100) login: string; @IsString() @MaxLength(200) password: string; }
class ChangePasswordDto { @IsString() current: string; @IsString() @MinLength(10) @MaxLength(128) next: string; }
class CreateUserDto {
  @IsInt() employeeId: number; @IsString() @MaxLength(100) login: string;
  @IsIn(ROLES as unknown as string[]) role: (typeof ROLES)[number]; @IsString() @MinLength(10) initialPassword: string;
}
class UpdateUserDto { @IsOptional() @IsIn(ROLES as unknown as string[]) role?: (typeof ROLES)[number]; @IsOptional() @IsBoolean() isActive?: boolean; }

@Injectable()
export class AuthService {
  constructor(private db: DbService, private jwt: JwtService, private audit: AuditService) {}
  async login(dto: LoginDto, ip?: string) {
    const u = await this.db.one(`SELECT u.*, e.full_name, e.code FROM users u LEFT JOIN employees e ON e.id = u.employee_id
      WHERE lower(u.login) = lower($1) OR lower(e.code) = lower($1)`, [dto.login.trim()]);
    if (!u || !u.is_active) throw new UnauthorizedException('Invalid login or password');
    if (u.locked_until && new Date(u.locked_until) > new Date()) throw new UnauthorizedException('Account temporarily locked after failed attempts – try again later');
    if (!(await verify(u.password_hash, dto.password))) {
      const fails = u.failed_attempts + 1;
      const lock = fails >= 5;
      await this.db.query(`UPDATE users SET failed_attempts=$1, locked_until=CASE WHEN $2 THEN now() + interval '15 minutes' ELSE NULL END WHERE id=$3`, [lock ? 0 : fails, lock, u.id]);
      await this.audit.log(null, null, 'login_failed', 'user', u.id, undefined, undefined, ip);
      throw new UnauthorizedException('Invalid login or password');
    }
    await this.db.query('UPDATE users SET failed_attempts=0, locked_until=NULL, last_login_at=now() WHERE id=$1', [u.id]);
    await this.audit.log(null, { id: u.id, role: u.role, employeeId: u.employee_id, login: u.login }, 'login', 'user', u.id, undefined, undefined, ip);
    const token = this.jwt.sign({ sub: u.id, eid: u.employee_id, role: u.role, login: u.login, typ: 'access' });
    return { accessToken: token, mustChangePassword: u.must_change_password, user: { id: u.id, role: u.role, employeeId: u.employee_id, name: u.full_name, code: u.code } };
  }
  async changePassword(user: AuthUser, dto: ChangePasswordDto) {
    if (!PASSWORD_RULE.test(dto.next)) throw new BadRequestException('Password must be at least 10 characters with letters and numbers');
    const u = await this.db.one('SELECT password_hash FROM users WHERE id=$1', [user.id]);
    if (!u || !(await verify(u.password_hash, dto.current))) throw new BadRequestException('Current password is wrong');
    if (dto.current === dto.next) throw new BadRequestException('New password must be different');
    await this.db.query('UPDATE users SET password_hash=$1, must_change_password=false WHERE id=$2', [await hashPassword(dto.next), user.id]);
    await this.audit.log(null, user, 'password_changed', 'user', user.id);
    return { ok: true };
  }
}

@Controller('auth')
export class AuthController {
  constructor(private s: AuthService, private db: DbService) {}
  @Public() @Post('login') @HttpCode(200) login(@Body() dto: LoginDto, @Req() req: any) { return this.s.login(dto, req.ip); }
  @Post('change-password') @HttpCode(200) change(@CurrentUser() u: AuthUser, @Body() dto: ChangePasswordDto) { return this.s.changePassword(u, dto); }
  @Get('me') async me(@CurrentUser() u: AuthUser) {
    return this.db.one(`SELECT u.id, u.login, u.role, u.must_change_password, e.id AS employee_id, e.code, e.full_name FROM users u LEFT JOIN employees e ON e.id=u.employee_id WHERE u.id=$1`, [u.id]);
  }
}

@Controller('users')
export class UsersController {
  constructor(private db: DbService, private audit: AuditService) {}
  @Get() @Requires('users.manage') list() {
    return this.db.query(`SELECT u.id, u.login, u.role, u.is_active, u.must_change_password, u.last_login_at, e.code, e.full_name FROM users u LEFT JOIN employees e ON e.id=u.employee_id ORDER BY u.id`);
  }
  @Post() @Requires('users.manage') async create(@CurrentUser() me: AuthUser, @Body() dto: CreateUserDto) {
    if (!PASSWORD_RULE.test(dto.initialPassword)) throw new BadRequestException('Initial password must be at least 10 characters with letters and numbers');
    if (!(await this.db.one('SELECT 1 FROM employees WHERE id=$1', [dto.employeeId]))) throw new NotFoundException('Employee not found');
    try {
      const r = await this.db.one(`INSERT INTO users (employee_id, login, password_hash, role, must_change_password) VALUES ($1,$2,$3,$4,true) RETURNING id, login, role`,
        [dto.employeeId, dto.login.trim(), await hashPassword(dto.initialPassword), dto.role]);
      await this.audit.log(null, me, 'user_created', 'user', r!.id, undefined, { login: r!.login, role: r!.role });
      return r;
    } catch (e: any) {
      if (e.code === '23505') throw new BadRequestException('Login or employee already has an account');
      throw e;
    }
  }
  @Patch(':id') @Requires('users.manage') async update(@CurrentUser() me: AuthUser, @Param('id') id: string, @Body() dto: UpdateUserDto) {
    if (Number(id) === me.id && (dto.role && dto.role !== 'super_admin' || dto.isActive === false)) throw new ForbiddenException('You cannot remove your own Super Admin access');
    const before = await this.db.one('SELECT id, role, is_active FROM users WHERE id=$1', [id]);
    if (!before) throw new NotFoundException('User not found');
    const r = await this.db.one('UPDATE users SET role=COALESCE($1, role), is_active=COALESCE($2, is_active) WHERE id=$3 RETURNING id, role, is_active', [dto.role ?? null, dto.isActive ?? null, id]);
    await this.audit.log(null, me, 'user_updated', 'user', id, before, r);
    return r;
  }
}

@Module({ providers: [AuthService], controllers: [AuthController, UsersController] })
export class AuthModule {}
