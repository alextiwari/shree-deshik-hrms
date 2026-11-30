import { BadRequestException, Body, Controller, ForbiddenException, Get, NotFoundException, OnModuleDestroy, OnModuleInit, Param, Patch, Post, Query } from '@nestjs/common';
import crypto from 'node:crypto';
import { Db } from '../core/db';
import { Audit } from '../core/audit';
import { Notify } from '../core/notify';
import { AuthUser, Perm, User, can, requireEmployee, scopeFilter } from '../core/auth';
import { idParam, pick } from '../core/validate';
import { haversineMeters } from '@sdi/gps-services';
import { istDate } from './calc';
import { managerAlert } from './team';

/**
 * Task system (points 34, 44–65): hierarchy-based assignment, follow-up person, checklist, sub-tasks, dependency,
 * group tasks, transfer, chat (comment / photo / voice), start only at the site, before/after photo, timer,
 * Kanban / calendar / dashboard, rating, budget & spend, WhatsApp links, private tasks, reopen, recurring tasks,
 * templates and automatic escalation of overdue work.
 */
const OPEN = ['open', 'in_progress', 'paused', 'reopened'];
const FIELDS = {
  title: { type: 'string', required: true, maxLen: 200 }, description: 'text', priority: { type: 'string', enum: ['low', 'medium', 'high', 'urgent'] },
  due_date: 'date', due_time: 'time', project_id: 'int', site_id: 'int', follow_up_by: 'int', parent_id: 'int', depends_on: 'int', is_private: 'bool',
  require_photo: 'bool', require_at_site: 'bool', budget: { type: 'money', min: 0 }, template_id: 'int', attachment_file_id: 'uuid',
} as const;

@Controller()
export class TasksController implements OnModuleInit, OnModuleDestroy {
  private timer?: NodeJS.Timeout;
  constructor(private db: Db, private audit: Audit, private notify: Notify) {}

  onModuleInit() { if (process.env.NODE_ENV !== 'test') this.timer = setInterval(() => this.tick().catch(e => console.warn('task tick', e.message)), 10 * 60_000); setTimeout(() => this.tick().catch(() => {}), 20_000); }
  onModuleDestroy() { if (this.timer) clearInterval(this.timer); }

  // ---------------- helpers
  private async level(eid: number | null | undefined): Promise<number> {
    if (!eid) return 99; return Number((await this.db.one('SELECT COALESCE(g.level, 9) l FROM employees e LEFT JOIN designations g ON g.id=e.designation_id WHERE e.id=$1', [eid]))?.l ?? 9);
  }
  /** (44) Senior gives work to junior: anyone with tasks.manage, or anyone whose designation level is above the assignee's. */
  private async assertCanAssign(u: AuthUser, assignee: number) {
    if (can(u, '*') || can(u, 'tasks.manage')) return;
    if (u.employeeId && u.employeeId === assignee) return; // a personal to-do
    const [me, them] = [await this.level(u.employeeId), await this.level(assignee)];
    if (me < them) return;
    throw new ForbiddenException('आप सिर्फ़ अपने से नीचे वाले पद के लोगों को task दे सकते हैं');
  }
  private visibleSql(u: AuthUser, p: any[]) {
    p.push(u.userId); const uid = `$${p.length}`; p.push(u.employeeId ?? -1); const eid = `$${p.length}`;
    const mine = `(t.assigned_by=${uid} OR t.assigned_to=${eid} OR t.follow_up_by=${eid})`;
    if (can(u, '*')) return 'true';
    if (can(u, 'tasks.manage')) { const sc = scopeFilter(u, 'e', p); return `(${mine} OR (NOT t.is_private AND ${sc}))`; }
    return mine;
  }
  private async load(id: number, u: AuthUser) {
    const p: any[] = [id]; const vis = this.visibleSql(u, p);
    const t = await this.db.one(`SELECT t.*, e.first_name || ' ' || COALESCE(e.last_name,'') assignee, e.employee_code, e.phone assignee_phone, e.photo_file_id assignee_photo,
        fu.first_name || ' ' || COALESCE(fu.last_name,'') follow_up_name, ab.email assigned_by_email, abe.first_name || ' ' || COALESCE(abe.last_name,'') assigned_by_name,
        pr.name project, s.name site, dep.title depends_title, dep.status depends_status, par.title parent_title
      FROM tasks t JOIN employees e ON e.id=t.assigned_to LEFT JOIN employees fu ON fu.id=t.follow_up_by LEFT JOIN users ab ON ab.id=t.assigned_by LEFT JOIN employees abe ON abe.id=ab.employee_id
      LEFT JOIN projects pr ON pr.id=t.project_id LEFT JOIN sites s ON s.id=t.site_id LEFT JOIN tasks dep ON dep.id=t.depends_on LEFT JOIN tasks par ON par.id=t.parent_id
      WHERE t.id=$1 AND ${vis}`, p);
    if (!t) throw new NotFoundException('Task not found');
    return t;
  }
  private isManagerOf(t: any, u: AuthUser) { return can(u, '*') || t.assigned_by === u.userId || (u.employeeId != null && t.follow_up_by === u.employeeId) || (can(u, 'tasks.manage') && !t.is_private); }
  private async people(t: any, exceptUser?: number) {
    const ids = [t.assigned_by, await this.notify.userOfEmployee(t.assigned_to), await this.notify.userOfEmployee(t.follow_up_by)].filter((x: any) => x && x !== exceptUser);
    return [...new Set(ids)] as number[];
  }
  private async sys(taskId: number, userId: number | null, body: string) { await this.db.q(`INSERT INTO task_comments(task_id, user_id, kind, body) VALUES ($1,$2,'system',$3)`, [taskId, userId, body]); }
  private nextRun(rec: any, from: string): string {
    const d = new Date(from + 'T00:00:00Z');
    if (rec.every === 'daily') d.setUTCDate(d.getUTCDate() + 1);
    else if (rec.every === 'weekly') { d.setUTCDate(d.getUTCDate() + 1); const wd = Number(rec.weekday ?? d.getUTCDay()); while (d.getUTCDay() !== wd) d.setUTCDate(d.getUTCDate() + 1); }
    else { d.setUTCMonth(d.getUTCMonth() + 1); if (rec.day) d.setUTCDate(Math.min(Number(rec.day), 28)); }
    return d.toISOString().slice(0, 10);
  }

  // ---------------- create (34, 44, 45, 46, 47, 48, 50, 51, 53, 64)
  @Post('tasks') async create(@Body() b: any, @User() u: AuthUser) {
    const d = pick(b, { ...FIELDS, assigned_to: 'int', assignees: 'int[]', checklist: 'string[]', recurrence: 'json' } as any);
    if (typeof d.recurrence === 'string') d.recurrence = JSON.parse(d.recurrence);
    const assignees: number[] = [...new Set([...(d.assignees ?? []), ...(d.assigned_to ? [d.assigned_to] : [])])];
    if (!assignees.length) throw new BadRequestException('Choose who will do the task');
    if (assignees.length > 50) throw new BadRequestException('At most 50 people per group task');
    for (const a of assignees) await this.assertCanAssign(u, a);
    let tpl: any = null; if (d.template_id) tpl = await this.db.one('SELECT * FROM task_templates WHERE id=$1 AND is_active', [d.template_id]);
    const checklist: string[] = (d.checklist?.length ? d.checklist : (tpl?.checklist ?? [])).map((x: string) => String(x).trim()).filter(Boolean).slice(0, 50);
    if (d.recurrence && !['daily', 'weekly', 'monthly'].includes(d.recurrence.every)) throw new BadRequestException('recurrence.every must be daily, weekly or monthly');
    if (d.depends_on && !(await this.db.one('SELECT 1 FROM tasks WHERE id=$1', [d.depends_on]))) throw new BadRequestException('The "first finish" task does not exist');
    const groupKey = assignees.length > 1 ? crypto.randomUUID().slice(0, 8) : null;
    const today = istDate(); const out: any[] = [];
    await this.db.tx(async c => {
      for (const a of assignees) {
        const t = (await c.query(`INSERT INTO tasks(title, description, assigned_to, assigned_by, project_id, site_id, priority, due_date, due_time, attachment_file_id, follow_up_by, parent_id, depends_on, is_private,
            group_key, recurrence, next_run, template_id, require_photo, require_at_site, budget) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21) RETURNING *`,
          [d.title, d.description ?? tpl?.description ?? null, a, u.userId, d.project_id ?? null, d.site_id ?? null, d.priority ?? tpl?.priority ?? 'medium', d.due_date ?? (d.recurrence ? today : null), d.due_time ?? null,
           d.attachment_file_id ?? null, d.follow_up_by ?? null, d.parent_id ?? null, d.depends_on ?? null, d.is_private ?? false, groupKey, d.recurrence ?? null,
           d.recurrence ? (d.due_date ?? today) : null, d.template_id ?? null, d.require_photo ?? tpl?.require_photo ?? false, d.require_at_site ?? tpl?.require_at_site ?? false, d.budget ?? null])).rows[0];
        for (const [i, text] of checklist.entries()) await c.query('INSERT INTO task_checklist(task_id, text, position) VALUES ($1,$2,$3)', [t.id, text, i]);
        out.push(t);
      }
    });
    for (const t of out) {
      await this.sys(t.id, u.userId, d.recurrence ? `Recurring task (${d.recurrence.every}) created` : 'Task created');
      if (d.recurrence) continue;   // each day's copy is announced when it is created
      const eu = await this.notify.userOfEmployee(t.assigned_to);
      if (eu && eu !== u.userId) await this.notify.send([eu], `नया task: ${t.title}`, `${t.due_date ? `Due ${t.due_date}${t.due_time ? ' ' + String(t.due_time).slice(0, 5) : ''}` : ''}${t.priority === 'urgent' ? ' · URGENT' : ''}`, 'task', { type: 'task', id: t.id });
      const fu = await this.notify.userOfEmployee(t.follow_up_by); if (fu && fu !== u.userId) await this.notify.send([fu], `Follow-up आपको: ${t.title}`, 'इस task का follow-up आपको लेना है', 'task', { type: 'task', id: t.id });
    }
    await this.audit.log(u, 'create', 'tasks', out[0].id, null, { count: out.length, title: d.title });
    if (d.recurrence) await this.tick().catch(() => {});   // create today's instance right away
    return assignees.length > 1 ? { group_key: groupKey, tasks: out } : out[0];
  }

  // ---------------- lists: all / given by me / my follow-ups / mine; Kanban & calendar use the same list (58, 59)
  @Get('tasks') async list(@Query() q: any, @User() u: AuthUser) {
    const p: any[] = []; const w = [this.visibleSql(u, p)];
    if (q.recurring !== '1') w.push('(t.recurrence IS NULL OR t.recurring_from IS NOT NULL)');   // recurring "masters" only in the Recurring view
    if (q.status) { p.push(String(q.status).split(',')); w.push(`t.status = ANY($${p.length}::text[])`); }
    if (q.view === 'given') { p.push(u.userId); w.push(`t.assigned_by=$${p.length}`); }
    if (q.view === 'follow') { p.push(u.employeeId ?? -1); w.push(`t.follow_up_by=$${p.length}`); }
    if (q.view === 'mine') { p.push(u.employeeId ?? -1); w.push(`t.assigned_to=$${p.length}`); }
    if (q.recurring === '1') w.push('t.recurrence IS NOT NULL AND t.recurring_from IS NULL');
    if (q.view === 'overdue') w.push(`t.status = ANY('{open,in_progress,paused,reopened}') AND t.due_date < (now() AT TIME ZONE 'Asia/Kolkata')::date`);
    if (q.assigned_to) { p.push(Number(q.assigned_to)); w.push(`t.assigned_to=$${p.length}`); }
    if (q.site_id) { p.push(Number(q.site_id)); w.push(`t.site_id=$${p.length}`); }
    if (q.from) { p.push(q.from); w.push(`t.due_date >= $${p.length}`); } if (q.to) { p.push(q.to); w.push(`t.due_date <= $${p.length}`); }
    if (q.search) { p.push(`%${String(q.search).slice(0, 80)}%`); w.push(`(t.title ILIKE $${p.length} OR t.description ILIKE $${p.length})`); }
    return this.db.q(`SELECT t.*, e.first_name || ' ' || COALESCE(e.last_name,'') assignee, e.employee_code, e.photo_file_id assignee_photo, e.phone assignee_phone,
        fu.first_name || ' ' || COALESCE(fu.last_name,'') follow_up_name, abe.first_name || ' ' || COALESCE(abe.last_name,'') assigned_by_name, pr.name project, s.name site,
        (SELECT count(*) FROM task_checklist k WHERE k.task_id=t.id)::int check_total, (SELECT count(*) FROM task_checklist k WHERE k.task_id=t.id AND k.done)::int check_done,
        (SELECT count(*) FROM task_comments m WHERE m.task_id=t.id AND m.kind<>'system')::int comments, (SELECT count(*) FROM tasks st WHERE st.parent_id=t.id)::int subtasks,
        (t.status = ANY('{open,in_progress,paused,reopened}') AND t.due_date < (now() AT TIME ZONE 'Asia/Kolkata')::date) overdue
      FROM tasks t JOIN employees e ON e.id=t.assigned_to LEFT JOIN employees fu ON fu.id=t.follow_up_by LEFT JOIN users ab ON ab.id=t.assigned_by LEFT JOIN employees abe ON abe.id=ab.employee_id
      LEFT JOIN projects pr ON pr.id=t.project_id LEFT JOIN sites s ON s.id=t.site_id
      WHERE ${w.join(' AND ')} ORDER BY (t.status IN ('completed','cancelled')), t.due_date NULLS LAST, t.id DESC LIMIT 1000`, p);
  }
  @Get('me/tasks') myTasks(@User() u: AuthUser) { requireEmployee(u); return this.list({ view: 'mine' }, u); }

  // ---------------- dashboard (60)
  @Get('tasks/dashboard') async dashboard(@User() u: AuthUser) {
    const p: any[] = []; const vis = this.visibleSql(u, p);
    const base = `FROM tasks t JOIN employees e ON e.id=t.assigned_to WHERE ${vis} AND (t.recurrence IS NULL OR t.recurring_from IS NOT NULL)`;
    const totals = await this.db.one(`SELECT count(*) FILTER (WHERE t.status = ANY('{open,reopened}'))::int open, count(*) FILTER (WHERE t.status IN ('in_progress','paused'))::int in_progress,
        count(*) FILTER (WHERE t.status='submitted')::int submitted, count(*) FILTER (WHERE t.status='completed' AND t.completed_at >= date_trunc('month', now()))::int completed_month,
        count(*) FILTER (WHERE t.status = ANY('{open,in_progress,paused,reopened}') AND t.due_date < (now() AT TIME ZONE 'Asia/Kolkata')::date)::int overdue,
        count(*) FILTER (WHERE t.status = ANY('{open,in_progress,paused,reopened}') AND t.due_date = (now() AT TIME ZONE 'Asia/Kolkata')::date)::int due_today,
        COALESCE(sum(t.budget),0) budget, COALESCE(sum(t.spent),0) spent, round(avg(t.rating)::numeric,1) avg_rating ${base}`, p);
    const people = await this.db.q(`SELECT e.id, e.first_name || ' ' || COALESCE(e.last_name,'') name, e.photo_file_id,
        count(*) FILTER (WHERE t.status = ANY('{open,in_progress,paused,reopened,submitted}'))::int pending, count(*) FILTER (WHERE t.status='completed')::int done,
        count(*) FILTER (WHERE t.status = ANY('{open,in_progress,paused,reopened}') AND t.due_date < (now() AT TIME ZONE 'Asia/Kolkata')::date)::int overdue,
        count(*) FILTER (WHERE t.status='completed' AND (t.due_date IS NULL OR t.completed_at::date <= t.due_date))::int on_time, round(avg(t.rating)::numeric,1) rating, sum(t.time_spent_minutes)::int minutes
      ${base} GROUP BY e.id ORDER BY overdue DESC, pending DESC LIMIT 100`, p);
    return { ...totals, people };
  }

  @Get('tasks/:id') async detail(@Param('id') id: string, @User() u: AuthUser) {
    const t = await this.load(idParam(id), u);
    const checklist = await this.db.q('SELECT * FROM task_checklist WHERE task_id=$1 ORDER BY position, id', [t.id]);
    const comments = await this.db.q(`SELECT m.*, COALESCE(e.first_name || ' ' || COALESCE(e.last_name,''), us.email) author, e.photo_file_id author_photo FROM task_comments m LEFT JOIN users us ON us.id=m.user_id LEFT JOIN employees e ON e.id=us.employee_id WHERE m.task_id=$1 ORDER BY m.id`, [t.id]);
    const subtasks = await this.db.q(`SELECT t.id, t.title, t.status, t.due_date, e.first_name || ' ' || COALESCE(e.last_name,'') assignee FROM tasks t JOIN employees e ON e.id=t.assigned_to WHERE t.parent_id=$1 ORDER BY t.id`, [t.id]);
    const group = t.group_key ? await this.db.q(`SELECT t.id, t.status, e.first_name || ' ' || COALESCE(e.last_name,'') assignee FROM tasks t JOIN employees e ON e.id=t.assigned_to WHERE t.group_key=$1 ORDER BY t.id`, [t.group_key]) : [];
    const running = t.timer_started_at ? Math.round((Date.now() - new Date(t.timer_started_at).getTime()) / 60000) : 0;
    const wa = t.assignee_phone ? `https://wa.me/${String(t.assignee_phone).replace(/\D/g, '').replace(/^(\d{10})$/, '91$1')}?text=${encodeURIComponent(`Task: ${t.title}${t.due_date ? `\nDue: ${t.due_date}` : ''}\nSDI HRMS app में देखें।`)}` : null;
    return { ...t, checklist, comments, subtasks, group, time_spent_total: t.time_spent_minutes + running, whatsapp_url: wa, can_manage: this.isManagerOf(t, u), is_assignee: t.assigned_to === u.employeeId };
  }

  @Patch('tasks/:id') async edit(@Param('id') id: string, @Body() b: any, @User() u: AuthUser) {
    const t = await this.load(idParam(id), u); if (!this.isManagerOf(t, u)) throw new ForbiddenException('Only the person who gave the task can edit it');
    const d = pick(b, { ...FIELDS, recurrence: 'json' } as any, true); if (typeof d.recurrence === 'string') d.recurrence = JSON.parse(d.recurrence); const keys = Object.keys(d).filter(k => d[k] !== undefined); if (!keys.length) return t;
    const r = await this.db.one(`UPDATE tasks SET ${keys.map((k, i) => `${k}=$${i + 2}`).join(', ')}, updated_at=now() WHERE id=$1 RETURNING *`, [t.id, ...keys.map(k => d[k])]);
    await this.sys(t.id, u.userId, `Changed: ${keys.join(', ')}`); await this.audit.log(u, 'update', 'tasks', t.id, null, d); return r;
  }

  // ---------------- checklist (48)
  @Post('tasks/:id/checklist') async addItem(@Body() b: any, @Param('id') id: string, @User() u: AuthUser) {
    const t = await this.load(idParam(id), u); const d = pick(b, { text: { type: 'string', required: true, maxLen: 300 } });
    return this.db.one('INSERT INTO task_checklist(task_id, text, position) VALUES ($1,$2,(SELECT COALESCE(max(position),0)+1 FROM task_checklist WHERE task_id=$1)) RETURNING *', [t.id, d.text]);
  }
  @Post('tasks/:id/checklist/:item') async toggle(@Param('id') id: string, @Param('item') item: string, @Body() b: any, @User() u: AuthUser) {
    const t = await this.load(idParam(id), u); const d = pick(b, { done: { type: 'bool', required: true } });
    const r = await this.db.one('UPDATE task_checklist SET done=$3, done_at=CASE WHEN $3 THEN now() END, done_by=CASE WHEN $3 THEN $4::int END WHERE id=$2 AND task_id=$1 RETURNING *', [t.id, idParam(item), d.done, u.userId]);
    if (!r) throw new NotFoundException(); return r;
  }

  // ---------------- chat: comment, photo, voice, file (54) and expense (62)
  @Post('tasks/:id/comments') async comment(@Param('id') id: string, @Body() b: any, @User() u: AuthUser) {
    const t = await this.load(idParam(id), u);
    const d = pick(b, { body: 'text', file_id: 'uuid', kind: { type: 'string', enum: ['comment', 'photo', 'voice', 'file', 'expense'] }, amount: { type: 'money', min: 0 } });
    if (!d.body && !d.file_id) throw new BadRequestException('Write something or attach a photo / voice note');
    if (d.kind === 'expense' && !d.amount) throw new BadRequestException('Amount is required for an expense');
    const r = await this.db.one('INSERT INTO task_comments(task_id, user_id, kind, body, file_id, amount) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *', [t.id, u.userId, d.kind ?? (d.file_id ? 'photo' : 'comment'), d.body ?? null, d.file_id ?? null, d.amount ?? null]);
    if (d.kind === 'expense') {
      const nt = await this.db.one('UPDATE tasks SET spent=spent+$2, updated_at=now() WHERE id=$1 RETURNING spent, budget', [t.id, d.amount]);
      if (nt.budget && Number(nt.spent) > Number(nt.budget)) await this.notify.send(await this.people(t, u.userId), `Budget पार: ${t.title}`, `ख़र्च ₹${Number(nt.spent).toLocaleString('en-IN')} / budget ₹${Number(nt.budget).toLocaleString('en-IN')}`, 'task', { type: 'task', id: t.id });
    }
    await this.notify.send(await this.people(t, u.userId), `💬 ${t.title}`, d.kind === 'expense' ? `ख़र्च ₹${d.amount}: ${d.body ?? ''}` : (d.body ?? (d.kind === 'voice' ? 'Voice note' : 'Photo')), 'task', { type: 'task', id: t.id });
    return r;
  }

  // ---------------- assignee actions: start (51 dependency, 55 at site, 57 timer), pause, submit (34, 56)
  @Post('me/tasks/:id/start') async start(@Param('id') id: string, @Body() b: any, @User() u: AuthUser) {
    const eid = requireEmployee(u); const t = await this.load(idParam(id), u); if (t.assigned_to !== eid) throw new ForbiddenException('This task is not yours');
    if (!['open', 'paused', 'reopened'].includes(t.status)) throw new BadRequestException(`Task is ${t.status}`);
    if (t.depends_on && t.depends_status !== 'completed') throw new BadRequestException(`पहले "${t.depends_title}" पूरा होना चाहिए`);
    const d = pick(b ?? {}, { latitude: 'number', longitude: 'number', accuracy_m: 'number' });
    if (t.require_at_site && t.site_id && t.status !== 'paused') {
      const s = await this.db.one('SELECT name, latitude, longitude, geofence_radius_m FROM sites WHERE id=$1', [t.site_id]);
      if (s?.latitude != null) {
        if (d.latitude == null) throw new BadRequestException('यह task site पर पहुँचकर ही शुरू होगा। Location चालू करें।');
        const m = haversineMeters({ lat: d.latitude, lng: d.longitude }, { lat: Number(s.latitude), lng: Number(s.longitude) });
        if (m > Number(s.geofence_radius_m) + Math.min(Number(d.accuracy_m ?? 0), 100)) throw new BadRequestException(`आप ${s.name} से ${Math.round(m)} m दूर हैं। Site पर पहुँचकर शुरू करें।`);
      }
    }
    const r = await this.db.one(`UPDATE tasks SET status='in_progress', started_at=COALESCE(started_at, now()), timer_started_at=now(), start_lat=COALESCE(start_lat,$2), start_lng=COALESCE(start_lng,$3), updated_at=now() WHERE id=$1 RETURNING *`, [t.id, d.latitude ?? null, d.longitude ?? null]);
    await this.sys(t.id, u.userId, t.status === 'paused' ? 'Resumed' : 'Started'); return r;
  }
  @Post('me/tasks/:id/pause') async pause(@Param('id') id: string, @User() u: AuthUser) {
    const eid = requireEmployee(u); const t = await this.load(idParam(id), u); if (t.assigned_to !== eid || t.status !== 'in_progress') throw new BadRequestException('Task is not running');
    const r = await this.db.one(`UPDATE tasks SET status='paused', time_spent_minutes=time_spent_minutes + GREATEST(0, round(extract(epoch FROM now()-timer_started_at)/60))::int, timer_started_at=NULL, updated_at=now() WHERE id=$1 RETURNING *`, [t.id]);
    await this.sys(t.id, u.userId, 'Paused'); return r;
  }
  @Post('me/tasks/:id/status') async submit(@Param('id') id: string, @Body() b: any, @User() u: AuthUser) {
    const eid = requireEmployee(u); const d = pick(b, { status: { type: 'string', required: true, enum: ['in_progress', 'submitted'] }, completion_note: 'text', attachment_file_id: 'uuid', before_file_id: 'uuid', after_file_id: 'uuid', latitude: 'number', longitude: 'number', accuracy_m: 'number' });
    if (d.status === 'in_progress') return this.start(id, d, u);
    const t = await this.load(idParam(id), u); if (t.assigned_to !== eid) throw new ForbiddenException('This task is not yours');
    if (!OPEN.includes(t.status)) throw new BadRequestException('Task cannot be updated');
    if (t.depends_on && t.depends_status !== 'completed') throw new BadRequestException(`पहले "${t.depends_title}" पूरा होना चाहिए`);
    const after = d.after_file_id ?? d.attachment_file_id ?? t.after_file_id ?? t.attachment_file_id;
    if (t.require_photo && !after) throw new BadRequestException('इस task के लिए काम पूरा होने की photo ज़रूरी है');
    const open = await this.db.one('SELECT count(*)::int n FROM task_checklist WHERE task_id=$1 AND NOT done', [t.id]);
    if (open.n > 0) throw new BadRequestException(`Checklist के ${open.n} steps अभी बाकी हैं`);
    const r = await this.db.one(`UPDATE tasks SET status='submitted', completion_note=COALESCE($2,completion_note), attachment_file_id=COALESCE($3,attachment_file_id), before_file_id=COALESCE($4,before_file_id), after_file_id=COALESCE($5,after_file_id),
        time_spent_minutes=time_spent_minutes + CASE WHEN timer_started_at IS NULL THEN 0 ELSE GREATEST(0, round(extract(epoch FROM now()-timer_started_at)/60))::int END, timer_started_at=NULL, updated_at=now() WHERE id=$1 RETURNING *`,
      [t.id, d.completion_note ?? null, d.attachment_file_id ?? null, d.before_file_id ?? null, after ?? null]);
    await this.sys(t.id, u.userId, `Submitted${d.completion_note ? ': ' + d.completion_note : ''}`);
    await this.notify.send(await this.people(t, u.userId), `Task पूरा किया: ${t.title}`, `${t.assignee} ने task submit किया – check करके approve करें`, 'task', { type: 'task', id: t.id });
    return r;
  }

  // ---------------- giver / follow-up actions: approve with rating (61), reopen (65), cancel, transfer (52)
  @Post('tasks/:id/decide') async decide(@Param('id') id: string, @Body() b: any, @User() u: AuthUser) {
    const t = await this.load(idParam(id), u); if (!this.isManagerOf(t, u)) throw new ForbiddenException('Only the person who gave the task or the follow-up person can decide');
    const d = pick(b, { decision: { type: 'string', required: true, enum: ['complete', 'reopen', 'cancel'] }, comment: 'text', rating: { type: 'int', min: 1, max: 5 } });
    if (d.decision === 'reopen' && !d.comment) throw new BadRequestException('Reopen का कारण लिखें');
    const st = { complete: 'completed', reopen: 'reopened', cancel: 'cancelled' }[d.decision as 'complete'];
    const r = await this.db.one(`UPDATE tasks SET status=$2, approved_by=CASE WHEN $2='completed' THEN $3::int ELSE approved_by END, completed_at=CASE WHEN $2='completed' THEN now() WHEN $2='reopened' THEN NULL ELSE completed_at END,
        rating=CASE WHEN $2='completed' THEN COALESCE($4, rating) ELSE rating END, rating_note=CASE WHEN $2='completed' THEN COALESCE($5, rating_note) ELSE rating_note END, timer_started_at=NULL, updated_at=now() WHERE id=$1 RETURNING *`,
      [t.id, st, u.userId, d.rating ?? null, d.comment ?? null]);
    await this.sys(t.id, u.userId, `${st === 'completed' ? 'Approved ✓' : st === 'reopened' ? 'Reopened' : 'Cancelled'}${d.rating ? ' ' + '★'.repeat(d.rating) : ''}${d.comment ? ': ' + d.comment : ''}`);
    await this.notify.send(await this.people(t, u.userId), `Task ${st === 'completed' ? 'approved ✓' : st === 'reopened' ? 'फिर से खोला गया' : 'cancelled'}: ${t.title}`, `${d.rating ? '★'.repeat(d.rating) + ' ' : ''}${d.comment ?? ''}`, 'task', { type: 'task', id: t.id });
    if (st === 'completed') {   // unblock tasks waiting for this one
      for (const w of await this.db.q(`SELECT id, title, assigned_to FROM tasks WHERE depends_on=$1 AND status = ANY('{open,reopened}')`, [t.id])) {
        const eu = await this.notify.userOfEmployee(w.assigned_to); if (eu) await this.notify.send([eu], `अब शुरू कर सकते हैं: ${w.title}`, `"${t.title}" पूरा हो गया`, 'task', { type: 'task', id: w.id });
      }
    }
    await this.audit.log(u, d.decision, 'tasks', t.id); return r;
  }
  @Post('tasks/:id/transfer') async transfer(@Param('id') id: string, @Body() b: any, @User() u: AuthUser) {
    const t = await this.load(idParam(id), u); const d = pick(b, { to: { type: 'int', required: true }, note: 'text' });
    if (!this.isManagerOf(t, u) && t.assigned_to !== u.employeeId) throw new ForbiddenException('You cannot transfer this task');
    if (!this.isManagerOf(t, u)) await this.assertCanAssign(u, d.to);
    const to = await this.db.one(`SELECT id, first_name || ' ' || COALESCE(last_name,'') name FROM employees WHERE id=$1 AND status <> 'exited'`, [d.to]); if (!to) throw new BadRequestException('Employee not found');
    const r = await this.db.one(`UPDATE tasks SET assigned_to=$2, status=CASE WHEN status IN ('in_progress','paused') THEN 'open' ELSE status END, timer_started_at=NULL, updated_at=now() WHERE id=$1 RETURNING *`, [t.id, d.to]);
    await this.sys(t.id, u.userId, `Transferred from ${t.assignee} to ${to.name}${d.note ? ': ' + d.note : ''}`);
    const eu = await this.notify.userOfEmployee(d.to); if (eu) await this.notify.send([eu], `Task आपको सौंपा गया: ${t.title}`, d.note ?? '', 'task', { type: 'task', id: t.id });
    await this.audit.log(u, 'transfer', 'tasks', t.id, { assigned_to: t.assigned_to }, { assigned_to: d.to }); return r;
  }

  // ---------------- templates (47)
  @Get('task-templates') templates() { return this.db.q('SELECT * FROM task_templates WHERE is_active ORDER BY title'); }
  @Perm('tasks.manage') @Post('task-templates') async addTemplate(@Body() b: any, @User() u: AuthUser) {
    const d = pick(b, { title: { type: 'string', required: true }, description: 'text', priority: { type: 'string', enum: ['low', 'medium', 'high', 'urgent'] }, checklist: 'string[]', require_photo: 'bool', require_at_site: 'bool' });
    return this.db.one('INSERT INTO task_templates(title, description, priority, checklist, require_photo, require_at_site, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *',
      [d.title, d.description ?? null, d.priority ?? 'medium', JSON.stringify(d.checklist ?? []), d.require_photo ?? false, d.require_at_site ?? false, u.userId]);
  }
  @Perm('tasks.manage') @Post('task-templates/:id/delete') async delTemplate(@Param('id') id: string) { await this.db.q('UPDATE task_templates SET is_active=false WHERE id=$1', [idParam(id)]); return { ok: true }; }

  /** Who can I give tasks to? (44) */
  @Get('tasks-assignable') async assignable(@User() u: AuthUser) {
    const all = can(u, '*') || can(u, 'tasks.manage'); const lvl = await this.level(u.employeeId); const p: any[] = [];
    const where = all ? scopeFilter(u, 'e', p) : (p.push(lvl, u.employeeId ?? -1), `(COALESCE(g.level, 9) > $1 OR e.id=$2)`);
    return this.db.q(`SELECT e.id, e.employee_code, e.first_name || ' ' || COALESCE(e.last_name,'') name, e.photo_file_id, g.name designation, s.name site FROM employees e LEFT JOIN designations g ON g.id=e.designation_id LEFT JOIN sites s ON s.id=e.site_id
      WHERE e.status IN ('active','on_notice','onboarding') AND ${where} ORDER BY COALESCE(g.level, 9), e.first_name`, p);
  }

  // ---------------- background: recurring tasks (46), reminders and escalation of overdue tasks
  async tick() {
    const today = istDate();
    for (const m of await this.db.q(`SELECT * FROM tasks WHERE recurrence IS NOT NULL AND recurring_from IS NULL AND status <> 'cancelled' AND next_run IS NOT NULL AND next_run <= $1`, [today])) {
      await this.db.tx(async c => {
        const lock = (await c.query('SELECT next_run FROM tasks WHERE id=$1 FOR UPDATE', [m.id])).rows[0]; if (!lock?.next_run || String(lock.next_run) > today) return;
        const n = (await c.query(`INSERT INTO tasks(title, description, assigned_to, assigned_by, project_id, site_id, priority, due_date, due_time, follow_up_by, is_private, recurring_from, template_id, require_photo, require_at_site, budget)
            SELECT title, description, assigned_to, assigned_by, project_id, site_id, priority, $2, due_time, follow_up_by, is_private, id, template_id, require_photo, require_at_site, budget FROM tasks WHERE id=$1 RETURNING *`, [m.id, today])).rows[0];
        await c.query(`INSERT INTO task_checklist(task_id, text, position) SELECT $2, text, position FROM task_checklist WHERE task_id=$1`, [m.id, n.id]);
        await c.query('UPDATE tasks SET next_run=$2 WHERE id=$1', [m.id, this.nextRun(m.recurrence, today)]);
        const eu = await this.notify.userOfEmployee(n.assigned_to); if (eu) await this.notify.send([eu], `आज का task: ${n.title}`, 'बार-बार आने वाला task', 'task', { type: 'task', id: n.id }, c);
      });
    }
    const hour = Number(new Date().toLocaleString('en-US', { hour: 'numeric', hour12: false, timeZone: 'Asia/Kolkata' }));
    // (40) 8 PM: tell managers who is still punched in (once a day)
    if (hour >= 20) {
      const done = await this.db.one(`SELECT 1 FROM system_settings WHERE key='manager_alert_not_out' AND value->>'date'=$1`, [today]);
      if (!done) {
        await this.db.q(`INSERT INTO system_settings(key, value) VALUES ('manager_alert_not_out', $1) ON CONFLICT (key) DO UPDATE SET value=$1`, [{ date: today }]);
        for (const a of await this.db.q(`SELECT a.employee_id, e.first_name FROM attendance a JOIN employees e ON e.id=a.employee_id WHERE a.work_date=$1 AND a.punch_in_at IS NOT NULL AND a.punch_out_at IS NULL`, [today]))
          await managerAlert(this.db, this.notify, a.employee_id, 'not_punched_out', `🔔 ${a.first_name} ने अभी तक punch out नहीं किया`, 'रात 8 बजे तक punch out नहीं हुआ');
      }
    }
    const cfg = (await this.db.one(`SELECT value FROM system_settings WHERE key='task_settings'`))?.value ?? {};
    if (cfg.escalate_overdue === false) return;
    if (hour < 10 || hour > 19) return;   // escalate during office hours only
    for (const t of await this.db.q(`SELECT t.*, e.first_name || ' ' || COALESCE(e.last_name,'') assignee, e.reporting_manager_id FROM tasks t JOIN employees e ON e.id=t.assigned_to
        WHERE t.status = ANY('{open,in_progress,paused,reopened}') AND t.due_date < $1 AND (t.recurrence IS NULL OR t.recurring_from IS NOT NULL) AND (t.escalated_on IS NULL OR t.escalated_on < $1) LIMIT 200`, [today])) {
      const late = Math.round((Date.parse(today) - Date.parse(String(t.due_date))) / 86400000);
      const to = [...await this.people(t), ...(late >= 3 ? [await this.notify.userOfEmployee(t.reporting_manager_id)] : [])].filter(Boolean) as number[];
      await this.notify.send([...new Set(to)], `⏰ Task ${late} दिन देर से: ${t.title}`, `${t.assignee} · due ${t.due_date}`, 'task', { type: 'task', id: t.id });
      await this.db.q('UPDATE tasks SET escalated_on=$2 WHERE id=$1', [t.id, today]);
    }
  }
}
