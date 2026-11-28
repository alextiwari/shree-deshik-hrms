/**
 * Module 22: tasks for people / teams with deadlines, project & site, photos, status updates and completion approval;
 * performance summary from tasks + work logs; appraisals (draft → shared → acknowledged); training records.
 */
import { BadRequestException, Body, Controller, ForbiddenException, Get, HttpCode, Module, NotFoundException, Param, Post, Put, Query, Res, UploadedFiles, UseInterceptors } from '@nestjs/common';
import { FilesInterceptor } from '@nestjs/platform-express';
import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsDateString, IsIn, IsInt, IsNumber, IsObject, IsOptional, IsString, Max, MaxLength, Min, MinLength } from 'class-validator';
import { DbService, Db } from '../../common/db.service';
import { AuditService } from '../../common/audit.service';
import { AuthUser, CurrentUser, Requires, can } from '../../common/auth';
import { FilesService, sendStoredFile } from '../../common/files.service';
import { WorkContextService } from '../../common/work-context.service';
import { config } from '../../common/config';
import { localDate } from '../../common/time';
import { round2 } from '../../../../payroll-engine/src';
import { NotificationsService } from '../notifications/notifications.module';

class TaskDto {
  @IsString() @MinLength(3) @MaxLength(160) title: string; @IsOptional() @IsString() @MaxLength(2000) description?: string;
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(100) @IsInt({ each: true }) assigneeIds: number[];
  @IsOptional() @IsInt() projectId?: number; @IsOptional() @IsInt() siteId?: number; @IsOptional() @IsIn(['low', 'medium', 'high', 'urgent']) priority?: string;
  @IsOptional() @IsDateString() dueDate?: string; @IsOptional() @IsBoolean() requiresApproval?: boolean;
}
class UpdateDto {
  @IsOptional() @IsIn(['in_progress', 'submitted', 'completed']) status?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(100) progress?: number; @IsOptional() @IsString() @MaxLength(1000) note?: string;
}
class ReviewDto { @IsIn(['complete', 'reopen', 'cancel']) decision: string; @IsOptional() @IsString() @MaxLength(500) note?: string; }
class AppraisalDto {
  @IsInt() employeeId: number; @IsString() @MinLength(2) @MaxLength(60) periodLabel: string; @IsDateString() periodFrom: string; @IsDateString() periodTo: string;
  @IsObject() ratings: Record<string, number>; @IsOptional() @IsString() @MaxLength(2000) strengths?: string; @IsOptional() @IsString() @MaxLength(2000) improvements?: string; @IsOptional() @IsString() @MaxLength(2000) goals?: string;
}
class AckDto { @IsOptional() @IsString() @MaxLength(1000) comment?: string; }
class TrainingDto {
  @IsString() @MinLength(3) @MaxLength(120) title: string; @IsOptional() @IsString() @MaxLength(120) trainer?: string; @IsIn(['classroom', 'on_site', 'online']) mode: string;
  @IsDateString() startDate: string; @IsDateString() endDate: string; @IsOptional() @IsString() @MaxLength(1000) description?: string;
}
class NominateDto { @IsArray() @ArrayMinSize(1) @IsInt({ each: true }) employeeIds: number[]; }
class ParticipantDto { @IsIn(['nominated', 'attended', 'completed', 'absent']) status: string; @IsOptional() @IsNumber() @Min(0) @Max(100) score?: number; @IsOptional() @IsString() @MaxLength(500) feedback?: string; }

@Controller()
export class TasksController {
  constructor(private db: DbService, private audit: AuditService, private files: FilesService, private ctx: WorkContextService, private notify: NotificationsService) {}

  private async assertTeam(u: AuthUser, ids: number[]) {
    const team = await this.ctx.teamIds(u); if (!team) return;
    const out = ids.filter((i) => !team.includes(i) && i !== u.employeeId);
    if (out.length) throw new ForbiddenException('You can only assign or review work for your own team');
  }
  private async lockTask(c: Db, id: number) {
    const t = (await c.query(`SELECT t.*, au.id AS assignee_user FROM tasks t LEFT JOIN users au ON au.employee_id=t.assigned_to AND au.is_active WHERE t.id=$1 FOR UPDATE OF t`, [id])).rows[0];
    if (!t) throw new NotFoundException('Task not found'); return t;
  }
  private async isReviewer(u: AuthUser, t: any) {
    if (t.assigned_to === u.employeeId) return false;
    if (t.assigned_by === u.id || ['super_admin', 'hr_manager'].includes(u.role)) return true;
    if (!can(u.role, 'tasks.assign')) return false;
    const team = await this.ctx.teamIds(u); return !team || team.includes(t.assigned_to);
  }

  // ---- tasks ----
  @Post('tasks') @Requires('tasks.assign') async create(@CurrentUser() u: AuthUser, @Body() d: TaskDto) {
    const ids = [...new Set(d.assigneeIds)]; await this.assertTeam(u, ids);
    if (d.dueDate && d.dueDate < localDate()) throw new BadRequestException('Due date is in the past');
    const emps = await this.db.query(`SELECT e.id, e.status, u.id AS user_id FROM employees e LEFT JOIN users u ON u.employee_id=e.id AND u.is_active WHERE e.id = ANY($1)`, [ids]);
    if (emps.length !== ids.length || emps.some((e: any) => e.status === 'Exited')) throw new BadRequestException('One or more assignees are unknown or have exited');
    return this.db.tx(async (c) => {
      const out: any[] = []; let group: number | null = null;
      for (const eid of ids) {
        const t: any = (await c.query(`INSERT INTO tasks (task_no, group_id, title, description, project_id, site_id, assigned_to, assigned_by, priority, due_date, requires_approval)
          VALUES ('TSK-' || lpad(nextval('task_no_seq')::text, 5, '0'), $1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`,
        [group, d.title, d.description ?? null, d.projectId ?? null, d.siteId ?? null, eid, u.id, d.priority ?? 'medium', d.dueDate ?? null, d.requiresApproval ?? true])).rows[0];
        if (ids.length > 1 && group === null) { group = t.id; await c.query('UPDATE tasks SET group_id=$1 WHERE id=$1', [t.id]); t.group_id = t.id; }
        await c.query(`INSERT INTO task_updates (task_id, by_user, status, progress, note) VALUES ($1,$2,'open',0,'Task assigned')`, [t.id, u.id]);
        await this.notify.send(c, [emps.find((e: any) => e.id === eid)?.user_id], { title: `New task ${t.task_no}${d.priority === 'urgent' ? ' 🔴 URGENT' : ''}`, body: `${d.title}${d.dueDate ? ` – due ${d.dueDate}` : ''}`, module: 'tasks', refId: t.id });
        out.push(t);
      }
      await this.audit.log(c, u, 'task_assigned', 'task', out[0].id, undefined, { title: d.title, assignees: ids }); return out;
    });
  }
  @Get('tasks') async list(@CurrentUser() u: AuthUser, @Query() q: Record<string, string>) {
    const p: unknown[] = []; const w: string[] = [];
    const add = (sql: string, v: unknown) => { p.push(v); w.push(sql.replace('?', `$${p.length}`)); };
    if (q.view === 'mine' || !can(u.role, 'tasks.assign')) add('t.assigned_to = ?', u.employeeId ?? 0);
    else if (q.view === 'assigned_by_me') add('t.assigned_by = ?', u.id);
    else { const team = await this.ctx.teamIds(u); if (team) add(`(t.assigned_to = ANY(?) OR t.assigned_by = ${u.id} OR t.assigned_to = ${Number(u.employeeId) || 0})`, team); }
    if (q.status === 'open') w.push(`t.status IN ('open','in_progress','reopened')`);
    else if (q.status === 'review') w.push(`t.status = 'submitted'`);
    else if (q.status === 'overdue') w.push(`t.status NOT IN ('completed','cancelled') AND t.due_date < CURRENT_DATE`);
    else if (q.status) add('t.status = ?', q.status);
    if (q.employeeId) add('t.assigned_to = ?', Number(q.employeeId));
    if (q.projectId) add('t.project_id = ?', Number(q.projectId));
    return this.db.query(`SELECT t.*, e.full_name AS assignee_name, e.code AS assignee_code, ab.login AS assigned_by_login, pr.name AS project_name, s.name AS site_name,
        (t.status NOT IN ('completed','cancelled') AND t.due_date < CURRENT_DATE) AS overdue
      FROM tasks t JOIN employees e ON e.id=t.assigned_to LEFT JOIN users ab ON ab.id=t.assigned_by LEFT JOIN projects pr ON pr.id=t.project_id LEFT JOIN sites s ON s.id=t.site_id
      ${w.length ? `WHERE ${w.join(' AND ')}` : ''} ORDER BY CASE t.status WHEN 'submitted' THEN 0 WHEN 'reopened' THEN 1 WHEN 'open' THEN 2 WHEN 'in_progress' THEN 2 ELSE 3 END,
        CASE t.priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'medium' THEN 2 ELSE 3 END, t.due_date NULLS LAST, t.id DESC LIMIT 1000`, p);
  }
  @Get('tasks/:id') async get(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    const t = await this.db.one(`SELECT t.*, e.full_name AS assignee_name, e.code AS assignee_code, ab.login AS assigned_by_login, pr.name AS project_name, s.name AS site_name FROM tasks t
      JOIN employees e ON e.id=t.assigned_to LEFT JOIN users ab ON ab.id=t.assigned_by LEFT JOIN projects pr ON pr.id=t.project_id LEFT JOIN sites s ON s.id=t.site_id WHERE t.id=$1`, [id]);
    if (!t) throw new NotFoundException('Task not found');
    if (t.assigned_to !== u.employeeId && !(await this.isReviewer(u, t))) throw new ForbiddenException('Not allowed');
    const updates = await this.db.query('SELECT tu.*, us.login FROM task_updates tu LEFT JOIN users us ON us.id=tu.by_user WHERE tu.task_id=$1 ORDER BY tu.id', [id]);
    const attachments = await this.db.query('SELECT a.id, a.update_id, a.uploaded_at, f.original_name, f.mime_type, f.size_bytes FROM task_attachments a JOIN files f ON f.id=a.file_id WHERE a.task_id=$1 ORDER BY a.id', [id]);
    const logs = await this.db.query('SELECT * FROM work_logs WHERE task_id=$1 ORDER BY log_date', [id]);
    const team = t.group_id ? await this.db.query(`SELECT t.id, t.task_no, t.status, t.progress, e.full_name FROM tasks t JOIN employees e ON e.id=t.assigned_to WHERE t.group_id=$1 ORDER BY t.id`, [t.group_id]) : [];
    return { ...t, updates, attachments, workLogs: logs, team };
  }
  @Post('tasks/:id/update') @HttpCode(200) @UseInterceptors(FilesInterceptor('photos', 6, { limits: { fileSize: config.maxUploadBytes } }))
  async update(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() d: UpdateDto, @UploadedFiles() files: any[] = []) {
    await this.db.tx(async (c) => {
      const t = await this.lockTask(c, Number(id));
      if (t.assigned_to !== u.employeeId) throw new ForbiddenException('Only the assignee can post progress');
      if (['completed', 'cancelled'].includes(t.status)) throw new BadRequestException(`Task is ${t.status}`);
      if (t.status === 'submitted' && d.status !== undefined) throw new BadRequestException('Task is waiting for review');
      let next = d.status || (t.status === 'open' || t.status === 'reopened' ? 'in_progress' : t.status);
      if (next === 'completed' && t.requires_approval) next = 'submitted';
      if (!d.note && !files?.length && d.progress === undefined && !d.status) throw new BadRequestException('Add a note, progress or a photo');
      const progress = next === 'submitted' || next === 'completed' ? 100 : d.progress ?? t.progress;
      await c.query(`UPDATE tasks SET status=$1, progress=$2, completed_at=CASE WHEN $1='completed' THEN now() ELSE completed_at END, updated_at=now() WHERE id=$3`, [next, progress, t.id]);
      const up = (await c.query('INSERT INTO task_updates (task_id, by_user, status, progress, note) VALUES ($1,$2,$3,$4,$5) RETURNING id', [t.id, u.id, next, progress, d.note ?? null])).rows[0];
      for (const f of files || []) { const fid = await this.files.save(c, 'document', f, u.id); await c.query('INSERT INTO task_attachments (task_id, update_id, file_id, uploaded_by) VALUES ($1,$2,$3,$4)', [t.id, up.id, fid, u.id]); }
      if (next === 'submitted') await this.notify.send(c, [t.assigned_by], { title: `Task ${t.task_no} submitted for approval`, body: `${t.title}${d.note ? ` – ${d.note}` : ''}`, module: 'tasks', refId: t.id, approvalFor: [t.assigned_by] });
    });
    return this.get(u, id);
  }
  @Post('tasks/:id/review') @HttpCode(200) async review(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() d: ReviewDto) {
    await this.db.tx(async (c) => {
      const t = await this.lockTask(c, Number(id));
      if (!(await this.isReviewer(u, t))) throw new ForbiddenException('Only the person who assigned the task (or their HR / admin) can review it');
      if (d.decision === 'complete' && !['submitted', 'in_progress', 'open', 'reopened'].includes(t.status)) throw new BadRequestException(`Task is ${t.status}`);
      if (d.decision === 'reopen' && !['submitted', 'completed'].includes(t.status)) throw new BadRequestException('Only a submitted or completed task can be reopened');
      if (d.decision === 'reopen' && !d.note) throw new BadRequestException('Say what still needs to be done');
      if (d.decision === 'cancel' && ['completed', 'cancelled'].includes(t.status)) throw new BadRequestException(`Task is ${t.status}`);
      const next = { complete: 'completed', reopen: 'reopened', cancel: 'cancelled' }[d.decision]!;
      await c.query(`UPDATE tasks SET status=$1, progress=CASE WHEN $1='completed' THEN 100 WHEN $1='reopened' THEN LEAST(progress, 90) ELSE progress END,
          completed_at=CASE WHEN $1='completed' THEN now() WHEN $1='reopened' THEN NULL ELSE completed_at END, approved_by=CASE WHEN $1='completed' THEN $2::bigint ELSE approved_by END, updated_at=now() WHERE id=$3`, [next, u.id, t.id]);
      await c.query('INSERT INTO task_updates (task_id, by_user, status, note) VALUES ($1,$2,$3,$4)', [t.id, u.id, next, d.note ?? null]);
      await this.notify.send(c, [t.assignee_user], { title: `Task ${t.task_no} ${next}`, body: `${t.title}${d.note ? ` – ${d.note}` : ''}`, module: 'tasks', refId: t.id });
      await this.audit.log(c, u, `task_${next}`, 'task', t.id, { status: t.status }, { status: next, note: d.note ?? null });
    });
    return this.get(u, id);
  }
  @Get('tasks/files/:aid') async file(@CurrentUser() u: AuthUser, @Param('aid') aid: string, @Res() res: any) {
    const f = await this.db.one('SELECT f.*, a.task_id FROM task_attachments a JOIN files f ON f.id=a.file_id WHERE a.id=$1', [aid]); if (!f) throw new NotFoundException();
    await this.get(u, String(f.task_id)); sendStoredFile(res, f);
  }

  // ---- performance ----
  private async summary(eid: number, from: string, to: string) {
    const t = await this.db.one(`SELECT count(*)::int AS assigned,
        count(*) FILTER (WHERE status='completed')::int AS completed,
        count(*) FILTER (WHERE status='completed' AND (due_date IS NULL OR completed_at::date <= due_date))::int AS on_time,
        count(*) FILTER (WHERE status NOT IN ('completed','cancelled') AND due_date < CURRENT_DATE)::int AS overdue_open,
        count(*) FILTER (WHERE id IN (SELECT task_id FROM task_updates WHERE status='reopened'))::int AS reopened,
        COALESCE(avg(GREATEST(0, completed_at::date - due_date)) FILTER (WHERE status='completed' AND due_date IS NOT NULL), 0) AS avg_delay_days
      FROM tasks WHERE assigned_to=$1 AND status <> 'cancelled' AND created_at::date BETWEEN $2 AND $3`, [eid, from, to]);
    const logs = await this.db.one(`SELECT count(*)::int AS work_logs, count(DISTINCT log_date)::int AS days_logged, COALESCE(sum(distance_km),0) AS km FROM work_logs WHERE employee_id=$1 AND log_date BETWEEN $2 AND $3`, [eid, from, to]);
    const tr = await this.db.one(`SELECT count(*) FILTER (WHERE p.status='completed')::int AS trainings_completed FROM training_participants p JOIN trainings tr ON tr.id=p.training_id WHERE p.employee_id=$1 AND tr.start_date BETWEEN $2 AND $3`, [eid, from, to]);
    return { ...t, avg_delay_days: round2(Number(t!.avg_delay_days)), on_time_pct: t!.completed ? Math.round((t!.on_time / t!.completed) * 100) : null, ...logs, ...tr };
  }
  @Get('performance/summary') @Requires('performance.write') async perf(@CurrentUser() u: AuthUser, @Query('employeeId') eid: string, @Query('from') from: string, @Query('to') to: string) {
    await this.assertTeam(u, [Number(eid)]); return this.summary(Number(eid), from || `${localDate().slice(0, 4)}-01-01`, to || localDate());
  }
  @Get('performance/team') @Requires('performance.write') async team(@CurrentUser() u: AuthUser, @Query('from') from?: string, @Query('to') to?: string) {
    const f = from || `${localDate().slice(0, 7)}-01`; const tt = to || localDate();
    const team = await this.ctx.teamIds(u);
    return this.db.query(`SELECT e.id, e.code, e.full_name, count(t.id) FILTER (WHERE t.status<>'cancelled')::int AS assigned, count(t.id) FILTER (WHERE t.status='completed')::int AS completed,
        count(t.id) FILTER (WHERE t.status NOT IN ('completed','cancelled') AND t.due_date < CURRENT_DATE)::int AS overdue,
        (SELECT count(*)::int FROM work_logs l WHERE l.employee_id=e.id AND l.log_date BETWEEN $1 AND $2) AS work_logs
      FROM employees e LEFT JOIN tasks t ON t.assigned_to=e.id AND t.created_at::date BETWEEN $1 AND $2
      WHERE e.status <> 'Exited' ${team ? 'AND e.id = ANY($3)' : ''} GROUP BY e.id ORDER BY e.code`, team ? [f, tt, team] : [f, tt]);
  }

  // ---- appraisals ----
  private validRatings(r: Record<string, number>) {
    const v = Object.values(r); if (!v.length || v.length > 12) throw new BadRequestException('Give 1–12 rating areas');
    if (v.some((x) => typeof x !== 'number' || x < 1 || x > 5)) throw new BadRequestException('Ratings must be 1–5');
    return round2(v.reduce((a, b) => a + b, 0) / v.length);
  }
  @Post('appraisals') @Requires('performance.write') async addAppraisal(@CurrentUser() u: AuthUser, @Body() d: AppraisalDto) {
    if (d.employeeId === u.employeeId) throw new ForbiddenException('You cannot appraise yourself');
    if (d.periodTo < d.periodFrom) throw new BadRequestException('Period end is before the start');
    await this.assertTeam(u, [d.employeeId]);
    const r = await this.db.one(`INSERT INTO appraisals (employee_id, period_label, period_from, period_to, reviewer_id, ratings, overall, strengths, improvements, goals) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`,
      [d.employeeId, d.periodLabel, d.periodFrom, d.periodTo, u.id, JSON.stringify(d.ratings), this.validRatings(d.ratings), d.strengths ?? null, d.improvements ?? null, d.goals ?? null]);
    await this.audit.log(null, u, 'appraisal_created', 'appraisal', r!.id); return r;
  }
  @Put('appraisals/:id') @Requires('performance.write') async editAppraisal(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() d: AppraisalDto) {
    const a = await this.db.one('SELECT * FROM appraisals WHERE id=$1', [id]); if (!a) throw new NotFoundException();
    if (a.reviewer_id !== u.id) throw new ForbiddenException('Only the reviewer can edit'); if (a.status !== 'draft') throw new BadRequestException('A shared appraisal cannot be edited');
    return this.db.one(`UPDATE appraisals SET period_label=$1, period_from=$2, period_to=$3, ratings=$4, overall=$5, strengths=$6, improvements=$7, goals=$8 WHERE id=$9 RETURNING *`,
      [d.periodLabel, d.periodFrom, d.periodTo, JSON.stringify(d.ratings), this.validRatings(d.ratings), d.strengths ?? null, d.improvements ?? null, d.goals ?? null, id]);
  }
  @Post('appraisals/:id/share') @HttpCode(200) @Requires('performance.write') async share(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.db.tx(async (c) => {
      const a = (await c.query('SELECT a.*, us.id AS emp_user FROM appraisals a LEFT JOIN users us ON us.employee_id=a.employee_id WHERE a.id=$1 FOR UPDATE OF a', [id])).rows[0];
      if (!a) throw new NotFoundException(); if (a.reviewer_id !== u.id) throw new ForbiddenException('Only the reviewer can share'); if (a.status !== 'draft') throw new BadRequestException('Already shared');
      const snap = await this.summary(a.employee_id, a.period_from, a.period_to);
      const r = (await c.query(`UPDATE appraisals SET status='shared', shared_at=now(), task_summary=$1 WHERE id=$2 RETURNING *`, [JSON.stringify(snap), id])).rows[0];
      await this.notify.send(c, [a.emp_user], { title: `Your appraisal (${a.period_label}) is ready`, body: `Overall ${a.overall}/5 – read it and add your comments`, module: 'appraisals', refId: a.id });
      await this.audit.log(c, u, 'appraisal_shared', 'appraisal', id); return r;
    });
  }
  @Post('appraisals/:id/acknowledge') @HttpCode(200) async ackAppraisal(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() d: AckDto) {
    const a = await this.db.one('SELECT * FROM appraisals WHERE id=$1', [id]); if (!a) throw new NotFoundException();
    if (a.employee_id !== u.employeeId) throw new ForbiddenException('Not your appraisal'); if (a.status !== 'shared') throw new BadRequestException(`Appraisal is ${a.status}`);
    return this.db.one(`UPDATE appraisals SET status='acknowledged', acknowledged_at=now(), employee_comment=$1 WHERE id=$2 RETURNING *`, [d.comment ?? null, id]);
  }
  @Get('appraisals') @Requires('performance.write') async appraisals(@CurrentUser() u: AuthUser, @Query('employeeId') eid?: string) {
    const team = await this.ctx.teamIds(u);
    return this.db.query(`SELECT a.*, e.full_name, e.code, ru.login AS reviewer_login FROM appraisals a JOIN employees e ON e.id=a.employee_id LEFT JOIN users ru ON ru.id=a.reviewer_id
      WHERE ($1::bigint IS NULL OR a.employee_id=$1) AND ($2::bigint[] IS NULL OR a.employee_id = ANY($2) OR a.reviewer_id=$3) ORDER BY a.id DESC`, [eid || null, team, u.id]);
  }
  @Get('me/appraisals') myAppraisals(@CurrentUser() u: AuthUser) {
    return this.db.query(`SELECT a.*, ru.login AS reviewer_login FROM appraisals a LEFT JOIN users ru ON ru.id=a.reviewer_id WHERE a.employee_id=$1 AND a.status <> 'draft' ORDER BY a.id DESC`, [u.employeeId ?? 0]);
  }

  // ---- training ----
  @Get('trainings') async trainings(@CurrentUser() u: AuthUser) {
    return this.db.query(`SELECT t.*, (SELECT count(*)::int FROM training_participants p WHERE p.training_id=t.id) AS participants,
        (SELECT count(*)::int FROM training_participants p WHERE p.training_id=t.id AND p.status='completed') AS completed FROM trainings t ORDER BY t.start_date DESC`);
  }
  @Get('trainings/:id') async training(@Param('id') id: string) {
    const t = await this.db.one('SELECT * FROM trainings WHERE id=$1', [id]); if (!t) throw new NotFoundException();
    return { ...t, participants: await this.db.query('SELECT p.*, e.full_name, e.code FROM training_participants p JOIN employees e ON e.id=p.employee_id WHERE p.training_id=$1 ORDER BY e.full_name', [id]) };
  }
  @Post('trainings') @Requires('training.manage') async addTraining(@CurrentUser() u: AuthUser, @Body() d: TrainingDto) {
    if (d.endDate < d.startDate) throw new BadRequestException('End date is before the start');
    return this.db.one(`INSERT INTO trainings (title, trainer, mode, start_date, end_date, description, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`, [d.title, d.trainer ?? null, d.mode, d.startDate, d.endDate, d.description ?? null, u.id]);
  }
  @Post('trainings/:id/participants') @HttpCode(200) @Requires('training.manage') async nominate(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() d: NominateDto) {
    await this.db.tx(async (c) => {
      const t = (await c.query('SELECT * FROM trainings WHERE id=$1', [id])).rows[0]; if (!t) throw new NotFoundException();
      for (const e of d.employeeIds) await c.query('INSERT INTO training_participants (training_id, employee_id) VALUES ($1,$2) ON CONFLICT DO NOTHING', [id, e]);
      const users = (await c.query('SELECT id FROM users WHERE employee_id = ANY($1) AND is_active', [d.employeeIds])).rows.map((x: any) => x.id);
      await this.notify.send(c, users, { title: `Training: ${t.title}`, body: `${t.start_date}${t.end_date !== t.start_date ? ` to ${t.end_date}` : ''} · ${t.mode.replace('_', ' ')}`, module: 'training', refId: t.id });
    });
    return this.training(id);
  }
  @Put('trainings/:id/participants/:eid') @Requires('training.manage') async participant(@Param('id') id: string, @Param('eid') eid: string, @Body() d: ParticipantDto) {
    const r = await this.db.one('UPDATE training_participants SET status=$1, score=$2, feedback=$3 WHERE training_id=$4 AND employee_id=$5 RETURNING *', [d.status, d.score ?? null, d.feedback ?? null, id, eid]);
    if (!r) throw new NotFoundException('Not nominated'); return r;
  }
  @Get('me/trainings') myTrainings(@CurrentUser() u: AuthUser) {
    return this.db.query('SELECT t.*, p.status AS my_status, p.score FROM training_participants p JOIN trainings t ON t.id=p.training_id WHERE p.employee_id=$1 ORDER BY t.start_date DESC', [u.employeeId ?? 0]);
  }
}

@Module({ controllers: [TasksController] })
export class TasksModule {}
