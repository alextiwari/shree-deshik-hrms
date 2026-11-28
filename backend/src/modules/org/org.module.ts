import { BadRequestException, Body, Controller, Get, Module, NotFoundException, Param, Patch, Post, Put } from '@nestjs/common';
import { IsBoolean, IsIn, IsInt, IsLatitude, IsLongitude, IsNumber, IsOptional, IsString, Max, MaxLength, Min, MinLength } from 'class-validator';
import { DbService } from '../../common/db.service';
import { AuditService } from '../../common/audit.service';
import { AuthUser, CurrentUser, Requires } from '../../common/auth';

class CompanyDto { @IsString() @MinLength(2) @MaxLength(120) name: string; @IsOptional() @IsString() @MaxLength(200) tagline?: string; @IsOptional() @IsInt() headEmployeeId?: number | null; }
class DepartmentDto {
  @IsString() @MinLength(2) @MaxLength(80) name: string; @IsOptional() @IsInt() parentId?: number | null;
  @IsOptional() @IsInt() headEmployeeId?: number | null; @IsOptional() @IsBoolean() isActive?: boolean;
}
class DesignationDto { @IsString() @MinLength(2) @MaxLength(80) name: string; @IsOptional() @IsInt() level?: number; @IsOptional() @IsBoolean() isActive?: boolean; }
class ProjectDto {
  @IsString() @MinLength(2) @MaxLength(20) code: string; @IsString() @MinLength(2) @MaxLength(120) name: string;
  @IsOptional() @IsString() location?: string; @IsOptional() @IsIn(['Residential', 'Commercial', 'Industrial', 'Infrastructure']) projectType?: string;
  @IsOptional() @IsIn(['Planning', 'Active', 'On hold', 'Completed']) status?: string; @IsOptional() @IsNumber() @Min(0) budget?: number;
  @IsOptional() @IsInt() managerEmployeeId?: number | null;
}
class SiteDto {
  @IsOptional() @IsInt() projectId?: number | null; @IsString() @MinLength(2) @MaxLength(120) name: string; @IsOptional() @IsString() address?: string;
  @IsLatitude() latitude: number; @IsLongitude() longitude: number; @IsInt() @Min(10) @Max(5000) radiusM: number; @IsOptional() @IsBoolean() isActive?: boolean;
}

function dbError(e: any): never {
  if (e.code === '23505') throw new BadRequestException('A record with this name/code already exists');
  if (e.code === '23503') throw new BadRequestException('Referenced record does not exist');
  throw e;
}

@Controller()
export class OrgController {
  constructor(private db: DbService, private audit: AuditService) {}

  @Get('company') company() { return this.db.one('SELECT c.name, c.tagline, c.timezone, c.head_employee_id, e.full_name AS head_name FROM company c LEFT JOIN employees e ON e.id=c.head_employee_id WHERE c.id=1'); }
  @Put('company') @Requires('org.write') async setCompany(@CurrentUser() u: AuthUser, @Body() d: CompanyDto) {
    const before = await this.db.one('SELECT name, tagline, head_employee_id FROM company WHERE id=1');
    const r = await this.db.one(`INSERT INTO company (id, name, tagline, head_employee_id) VALUES (1,$1,$2,$3) ON CONFLICT (id) DO UPDATE SET name=$1, tagline=$2, head_employee_id=$3, updated_at=now() RETURNING name, tagline, head_employee_id`, [d.name, d.tagline ?? null, d.headEmployeeId ?? null]).catch(dbError);
    await this.audit.log(null, u, 'company_updated', 'company', 1, before, r);
    return r;
  }

  @Get('departments') @Requires('org.read') departments() {
    return this.db.query(`SELECT d.*, h.full_name AS head_name, (SELECT count(*) FROM employees e WHERE e.department_id=d.id AND e.status<>'Exited')::int AS employees
      FROM departments d LEFT JOIN employees h ON h.id=d.head_employee_id ORDER BY d.name`);
  }
  @Post('departments') @Requires('org.write') async addDept(@CurrentUser() u: AuthUser, @Body() d: DepartmentDto) {
    const r = await this.db.one(`INSERT INTO departments (name, parent_id, head_employee_id) VALUES ($1,$2,$3) RETURNING *`, [d.name.trim(), d.parentId ?? null, d.headEmployeeId ?? null]).catch(dbError);
    await this.audit.log(null, u, 'department_created', 'department', r!.id, undefined, r); return r;
  }
  @Patch('departments/:id') @Requires('org.write') async editDept(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() d: DepartmentDto) {
    const before = await this.db.one('SELECT * FROM departments WHERE id=$1', [id]); if (!before) throw new NotFoundException();
    if (d.parentId && Number(d.parentId) === Number(id)) throw new BadRequestException('A department cannot be its own parent');
    const r = await this.db.one(`UPDATE departments SET name=$1, parent_id=$2, head_employee_id=$3, is_active=COALESCE($4,is_active) WHERE id=$5 RETURNING *`,
      [d.name.trim(), d.parentId ?? null, d.headEmployeeId ?? null, d.isActive ?? null, id]).catch(dbError);
    await this.audit.log(null, u, 'department_updated', 'department', id, before, r); return r;
  }

  @Get('designations') @Requires('org.read') designations() { return this.db.query('SELECT * FROM designations ORDER BY level DESC, name'); }
  @Post('designations') @Requires('org.write') async addDesig(@CurrentUser() u: AuthUser, @Body() d: DesignationDto) {
    const r = await this.db.one('INSERT INTO designations (name, level) VALUES ($1,$2) RETURNING *', [d.name.trim(), d.level ?? 0]).catch(dbError);
    await this.audit.log(null, u, 'designation_created', 'designation', r!.id, undefined, r); return r;
  }
  @Patch('designations/:id') @Requires('org.write') async editDesig(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() d: DesignationDto) {
    const before = await this.db.one('SELECT * FROM designations WHERE id=$1', [id]); if (!before) throw new NotFoundException();
    const r = await this.db.one('UPDATE designations SET name=$1, level=$2, is_active=COALESCE($3,is_active) WHERE id=$4 RETURNING *', [d.name.trim(), d.level ?? 0, d.isActive ?? null, id]).catch(dbError);
    await this.audit.log(null, u, 'designation_updated', 'designation', id, before, r); return r;
  }

  @Get('projects') @Requires('org.read') projects() {
    return this.db.query(`SELECT p.*, m.full_name AS manager_name,
      (SELECT count(*) FROM employees e WHERE e.project_id=p.id AND e.status<>'Exited')::int AS deployed,
      (SELECT json_agg(s ORDER BY s.id) FROM sites s WHERE s.project_id=p.id) AS sites
      FROM projects p LEFT JOIN employees m ON m.id=p.manager_employee_id ORDER BY p.name`);
  }
  @Post('projects') @Requires('org.write') async addProject(@CurrentUser() u: AuthUser, @Body() d: ProjectDto) {
    const r = await this.db.one(`INSERT INTO projects (code, name, location, project_type, status, budget, manager_employee_id) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
      [d.code.trim().toUpperCase(), d.name.trim(), d.location ?? null, d.projectType ?? 'Residential', d.status ?? 'Active', d.budget ?? null, d.managerEmployeeId ?? null]).catch(dbError);
    await this.audit.log(null, u, 'project_created', 'project', r!.id, undefined, r); return r;
  }
  @Patch('projects/:id') @Requires('org.write') async editProject(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() d: ProjectDto) {
    const before = await this.db.one('SELECT * FROM projects WHERE id=$1', [id]); if (!before) throw new NotFoundException();
    const r = await this.db.one(`UPDATE projects SET code=$1, name=$2, location=$3, project_type=$4, status=$5, budget=$6, manager_employee_id=$7 WHERE id=$8 RETURNING *`,
      [d.code.trim().toUpperCase(), d.name.trim(), d.location ?? null, d.projectType ?? before.project_type, d.status ?? before.status, d.budget ?? null, d.managerEmployeeId ?? null, id]).catch(dbError);
    await this.audit.log(null, u, 'project_updated', 'project', id, before, r); return r;
  }

  @Get('sites') @Requires('org.read') sites() { return this.db.query('SELECT s.*, p.name AS project_name FROM sites s LEFT JOIN projects p ON p.id=s.project_id ORDER BY s.name'); }
  @Post('sites') @Requires('org.write') async addSite(@CurrentUser() u: AuthUser, @Body() d: SiteDto) {
    const r = await this.db.one(`INSERT INTO sites (project_id, name, address, latitude, longitude, radius_m) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`,
      [d.projectId ?? null, d.name.trim(), d.address ?? null, d.latitude, d.longitude, d.radiusM]).catch(dbError);
    await this.audit.log(null, u, 'site_created', 'site', r!.id, undefined, r); return r;
  }
  @Patch('sites/:id') @Requires('org.write') async editSite(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() d: SiteDto) {
    const before = await this.db.one('SELECT * FROM sites WHERE id=$1', [id]); if (!before) throw new NotFoundException();
    const r = await this.db.one(`UPDATE sites SET project_id=$1, name=$2, address=$3, latitude=$4, longitude=$5, radius_m=$6, is_active=COALESCE($7,is_active) WHERE id=$8 RETURNING *`,
      [d.projectId ?? null, d.name.trim(), d.address ?? null, d.latitude, d.longitude, d.radiusM, d.isActive ?? null, id]).catch(dbError);
    await this.audit.log(null, u, 'site_updated', 'site', id, before, r); return r;
  }

  /** Reporting hierarchy as a tree */
  @Get('hierarchy') @Requires('org.read') async hierarchy() {
    const rows = await this.db.query(`SELECT e.id, e.code, e.full_name, e.reporting_manager_id, g.name AS designation FROM employees e LEFT JOIN designations g ON g.id=e.designation_id WHERE e.status<>'Exited' ORDER BY e.code`);
    const byMgr = new Map<number | null, any[]>();
    rows.forEach((r) => { const k = r.reporting_manager_id ?? null; byMgr.set(k, [...(byMgr.get(k) || []), r]); });
    const build = (id: number | null, depth = 0): any[] => (depth > 20 ? [] : (byMgr.get(id) || []).map((r) => ({ ...r, reports: build(r.id, depth + 1) })));
    return build(null);
  }
}

@Module({ controllers: [OrgController] })
export class OrgModule {}
