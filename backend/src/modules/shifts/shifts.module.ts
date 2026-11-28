import { BadRequestException, Body, Controller, Delete, Get, Module, NotFoundException, Param, Patch, Post, Query } from '@nestjs/common';
import { ArrayMaxSize, IsArray, IsBoolean, IsDateString, IsIn, IsInt, IsOptional, IsString, Matches, Max, MaxLength, Min, MinLength } from 'class-validator';
import { DbService } from '../../common/db.service';
import { AuditService } from '../../common/audit.service';
import { AuthUser, CurrentUser, Requires } from '../../common/auth';
import { WorkContextService } from '../../common/work-context.service';
import { addDays, localDate } from '../../common/time';
import { toMin } from '../../../../payroll-engine/src';

const T = /^([01]\d|2[0-3]):[0-5]\d$/;
class ShiftDto {
  @IsString() @MinLength(2) @MaxLength(60) name: string;
  @IsIn(['General', 'Morning', 'Evening', 'Night', 'Site duty', 'Field duty', 'Custom']) shiftType: string;
  @Matches(T, { message: 'startTime must be HH:MM' }) startTime: string; @Matches(T, { message: 'endTime must be HH:MM' }) endTime: string;
  @IsInt() @Min(0) @Max(240) breakMinutes: number; @IsInt() @Min(0) @Max(120) graceMinutes: number;
  @IsArray() @ArrayMaxSize(7) @IsInt({ each: true }) @Min(0, { each: true }) @Max(6, { each: true }) weeklyOffs: number[];
  @IsOptional() @IsBoolean() isActive?: boolean;
}
class AssignDto {
  @IsArray() @IsInt({ each: true }) employeeIds: number[]; @IsInt() shiftId: number; @IsDateString() effectiveFrom: string;
  @IsOptional() @IsArray() @IsInt({ each: true }) @Min(0, { each: true }) @Max(6, { each: true }) weeklyOffs?: number[] | null;
}
class HolidayDto {
  @IsDateString() holidayDate: string; @IsString() @MinLength(2) @MaxLength(80) name: string;
  @IsIn(['company', 'department', 'project', 'site']) scopeType: string; @IsOptional() @IsInt() scopeId?: number | null; @IsOptional() @IsBoolean() isOptional?: boolean;
}

@Controller()
export class ShiftsController {
  constructor(private db: DbService, private audit: AuditService, private ctx: WorkContextService) {}

  @Get('shifts') shifts() {
    return this.db.query(`SELECT s.*, (SELECT count(DISTINCT es.employee_id) FROM employee_shifts es WHERE es.shift_id=s.id AND (es.effective_to IS NULL OR es.effective_to >= CURRENT_DATE))::int AS employees FROM shifts s ORDER BY s.name`);
  }
  @Post('shifts') @Requires('shifts.write') async create(@CurrentUser() u: AuthUser, @Body() d: ShiftDto) {
    this.check(d);
    const r = await this.db.one(`INSERT INTO shifts (name, shift_type, start_time, end_time, break_minutes, grace_minutes, weekly_offs) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
      [d.name.trim(), d.shiftType, d.startTime, d.endTime, d.breakMinutes, d.graceMinutes, d.weeklyOffs]).catch((e) => { if (e.code === '23505') throw new BadRequestException('Shift name exists'); throw e; });
    await this.audit.log(null, u, 'shift_created', 'shift', r!.id, undefined, r); return r;
  }
  @Patch('shifts/:id') @Requires('shifts.write') async update(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() d: ShiftDto) {
    this.check(d);
    const before = await this.db.one('SELECT * FROM shifts WHERE id=$1', [id]); if (!before) throw new NotFoundException();
    const r = await this.db.one(`UPDATE shifts SET name=$1, shift_type=$2, start_time=$3, end_time=$4, break_minutes=$5, grace_minutes=$6, weekly_offs=$7, is_active=COALESCE($8,is_active) WHERE id=$9 RETURNING *`,
      [d.name.trim(), d.shiftType, d.startTime, d.endTime, d.breakMinutes, d.graceMinutes, d.weeklyOffs, d.isActive ?? null, id]);
    await this.audit.log(null, u, 'shift_updated', 'shift', id, before, r); return r;
  }
  private check(d: ShiftDto) {
    const span = (toMin(d.endTime) - toMin(d.startTime) + 1440) % 1440;
    if (span === 0) throw new BadRequestException('Start and end time cannot be equal');
    if (d.breakMinutes >= span) throw new BadRequestException('Break must be shorter than the shift');
  }

  /** Assign a shift from a date; the previous assignment ends the day before. */
  @Post('shifts/assign') @Requires('shifts.write') async assign(@CurrentUser() u: AuthUser, @Body() d: AssignDto) {
    if (!d.employeeIds.length) throw new BadRequestException('Choose employees');
    return this.db.tx(async (c) => {
      if (!(await c.query('SELECT 1 FROM shifts WHERE id=$1 AND is_active', [d.shiftId])).rows.length) throw new BadRequestException('Shift not found or inactive');
      for (const eid of d.employeeIds) {
        await c.query(`DELETE FROM employee_shifts WHERE employee_id=$1 AND effective_from >= $2`, [eid, d.effectiveFrom]);
        await c.query(`UPDATE employee_shifts SET effective_to=$2 WHERE employee_id=$1 AND (effective_to IS NULL OR effective_to >= $3)`, [eid, addDays(d.effectiveFrom, -1), d.effectiveFrom]);
        await c.query(`INSERT INTO employee_shifts (employee_id, shift_id, effective_from, weekly_offs, created_by) VALUES ($1,$2,$3,$4,$5)`, [eid, d.shiftId, d.effectiveFrom, d.weeklyOffs ?? null, u.id]);
      }
      await this.audit.log(c, u, 'shift_assigned', 'employee_shift', d.shiftId, undefined, d);
      return { assigned: d.employeeIds.length };
    });
  }

  /** Duty roster: each employee's shift per day */
  @Get('roster') @Requires('attendance.team') async roster(@CurrentUser() u: AuthUser, @Query('from') from?: string, @Query('days') days = '7') {
    const start = from || localDate(); const n = Math.min(31, Math.max(1, Number(days) || 7));
    const team = await this.ctx.teamIds(u);
    const emps = await this.db.query(`SELECT id, code, full_name FROM employees WHERE status IN ('Active','Notice period') ${team ? 'AND id = ANY($1)' : ''} ORDER BY code`, team ? [team] : []);
    const out = [];
    for (const e of emps) {
      const cells = [];
      const hol = await this.ctx.holidays(e.id, start, addDays(start, n - 1));
      for (let i = 0; i < n; i++) {
        const date = addDays(start, i); const s = await this.ctx.shiftFor(e.id, date);
        const wd = new Date(`${date}T00:00:00Z`).getUTCDay();
        cells.push({ date, holiday: hol.get(date) || null, off: s ? s.weeklyOffs.includes(wd) : null, shift: s ? { id: s.id, name: s.name, start: s.start, end: s.end } : null });
      }
      out.push({ employee: e, days: cells });
    }
    return out;
  }

  @Get('holidays') holidays(@Query('year') year?: string) {
    return this.db.query(`SELECT * FROM holidays WHERE ($1::int IS NULL OR EXTRACT(YEAR FROM holiday_date)=$1) ORDER BY holiday_date`, [year ? Number(year) : null]);
  }
  @Post('holidays') @Requires('shifts.write') async addHoliday(@CurrentUser() u: AuthUser, @Body() d: HolidayDto) {
    if ((d.scopeType === 'company') !== (d.scopeId == null)) throw new BadRequestException('scopeId is required for department/project/site holidays and not allowed for company');
    const r = await this.db.one(`INSERT INTO holidays (holiday_date, name, scope_type, scope_id, is_optional) VALUES ($1,$2,$3,$4,$5) RETURNING *`,
      [d.holidayDate, d.name.trim(), d.scopeType, d.scopeId ?? null, !!d.isOptional]).catch((e) => { if (e.code === '23505') throw new BadRequestException('Holiday already exists for this date and scope'); throw e; });
    await this.audit.log(null, u, 'holiday_created', 'holiday', r!.id, undefined, r); return r;
  }
  @Delete('holidays/:id') @Requires('shifts.write') async delHoliday(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    const before = await this.db.one('DELETE FROM holidays WHERE id=$1 RETURNING *', [id]); if (!before) throw new NotFoundException();
    await this.audit.log(null, u, 'holiday_deleted', 'holiday', id, before); return { ok: true };
  }
}

@Module({ controllers: [ShiftsController] })
export class ShiftsModule {}
