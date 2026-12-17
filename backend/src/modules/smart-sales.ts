import { BadRequestException, Body, Controller, ForbiddenException, Get, NotFoundException, Param, Post, Query, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Db } from '../core/db';
import { Files } from '../core/files';
import { Audit } from '../core/audit';
import { AuthUser, Perm, Public, User, can } from '../core/auth';
import { idParam, pick } from '../core/validate';
import { LEAD_STATUSES } from './crm';
import { NAME_SQL } from './crm-lib';

/**
 * Smart work for sales: pipeline board (leads by stage, drag to move), bulk actions (assign / stage / follow-up for many
 * leads at once – managers), and a photo at site-visit check-in.
 */
@Controller()
export class SmartSalesController {
  constructor(private db: Db, private audit: Audit, private files: Files) {}
  private all(u: AuthUser) { return can(u, 'crm.leads.all'); }

  @Perm('crm.leads.own', 'crm.leads.all') @Get('crm/pipeline') async pipeline(@Query() q: any, @User() u: AuthUser) {
    const p: any[] = []; const w: string[] = [`l.status <> 'lost'`, `(l.status <> 'booked' OR l.updated_at > now() - interval '30 days')`];
    if (!this.all(u)) { p.push(u.userId); w.push(`l.owner_user_id=$${p.length}`); }
    if (q.project_id && /^\d+$/.test(q.project_id)) { p.push(Number(q.project_id)); w.push(`l.project_id=$${p.length}`); }
    if (q.owner && /^\d+$/.test(q.owner) && this.all(u)) { p.push(Number(q.owner)); w.push(`l.owner_user_id=$${p.length}`); }
    if (q.source) { p.push(String(q.source).slice(0, 60)); w.push(`l.source=$${p.length}`); }
    if (q.q) { p.push(`%${String(q.q).slice(0, 60).replace(/[%_]/g, '')}%`); w.push(`(l.name ILIKE $${p.length} OR l.phone ILIKE $${p.length})`); }
    const rows = await this.db.q(`SELECT l.id, l.name, l.phone, l.status, l.score, l.source, l.budget::float, l.next_followup_at, pr.name project, ${NAME_SQL('')} owner,
        (l.next_followup_at < now()) late
      FROM crm_leads l LEFT JOIN projects pr ON pr.id=l.project_id LEFT JOIN users u ON u.id=l.owner_user_id LEFT JOIN employees e ON e.id=u.employee_id
      WHERE ${w.join(' AND ')} ORDER BY l.score DESC, l.id DESC LIMIT 600`, p);
    return { statuses: LEAD_STATUSES.filter(s => s !== 'lost'), rows };
  }

  /** Many leads at once (sales manager): give to a person, move to a stage, set the next follow-up. Each lead keeps a history line. */
  @Perm('crm.leads.all') @Post('crm/leads/bulk') async bulk(@Body() b: any, @User() u: AuthUser) {
    const d = pick(b, { owner_user_id: 'int', status: { type: 'string', enum: LEAD_STATUSES.filter(s => s !== 'booked') as any }, next_followup_at: { type: 'string', maxLen: 40 }, lost_reason: { type: 'text', maxLen: 300 } }, true);
    const ids = Array.isArray(b?.ids) ? [...new Set(b.ids.map(Number).filter((x: number) => Number.isInteger(x) && x > 0))].slice(0, 500) as number[] : [];
    if (!ids.length) throw new BadRequestException('Select leads first');
    if (d.owner_user_id === undefined && !d.status && !d.next_followup_at) throw new BadRequestException('Nothing to change');
    if (d.next_followup_at && isNaN(Date.parse(d.next_followup_at))) throw new BadRequestException('Follow-up date?');
    if (d.status === 'lost' && !d.lost_reason) throw new BadRequestException('Reason for "lost" is needed');
    if (d.owner_user_id && !(await this.db.one('SELECT 1 FROM users WHERE id=$1 AND is_active', [d.owner_user_id]))) throw new BadRequestException('Sales person not found');
    const sets: string[] = []; const v: any[] = [ids];
    if (d.owner_user_id !== undefined) { v.push(d.owner_user_id); sets.push(`owner_user_id=$${v.length}`); }
    if (d.status) { v.push(d.status); sets.push(`status=$${v.length}`); }
    if (d.next_followup_at) { v.push(d.next_followup_at); sets.push(`next_followup_at=$${v.length}`); }
    if (d.lost_reason) { v.push(d.lost_reason); sets.push(`lost_reason=$${v.length}`); }
    const changed = await this.db.q(`UPDATE crm_leads SET ${sets.join(', ')}, updated_at=now(), last_activity_at=now() WHERE id = ANY($1::int[]) AND status <> 'booked' RETURNING id`, v);
    const what = [d.owner_user_id !== undefined ? 'assigned' : '', d.status ? `stage → ${d.status}` : '', d.next_followup_at ? 'follow-up date set' : ''].filter(Boolean).join(', ');
    for (const r of changed) await this.db.q(`INSERT INTO crm_activities(lead_id, kind, text, by_user) VALUES ($1,'note',$2,$3)`, [r.id, `Bulk change: ${what}`, u.userId]);
    await this.audit.log(u, 'crm.leads.bulk', 'crm_leads', null, null, { ids: changed.map((r: any) => r.id), ...d });
    return { changed: changed.length, skipped: ids.length - changed.length };
  }

  @Perm('crm.leads.own', 'crm.leads.all') @Post('crm/visits/:id/photo') @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 12 << 20 } }))
  async visitPhoto(@Param('id') id: string, @UploadedFile() file: any, @User() u: AuthUser) {
    if (!file) throw new BadRequestException('Photo?'); if (!/^image\//.test(file.mimetype ?? '')) throw new BadRequestException('Only a photo');
    const v = await this.db.one(`SELECT v.*, l.owner_user_id FROM crm_visits v JOIN crm_leads l ON l.id=v.lead_id WHERE v.id=$1`, [idParam(id)]); if (!v) throw new NotFoundException('Visit not found');
    if (!this.all(u) && v.by_user !== u.userId && v.owner_user_id !== u.userId) throw new ForbiddenException('Not your visit');
    const f = await this.files.save(file, 'crm', null, u);
    await this.db.q('UPDATE crm_visits SET checkin_photo_id=$2, checkin_at=COALESCE(checkin_at, now()) WHERE id=$1', [v.id, f.id]);
    await this.db.q(`INSERT INTO crm_activities(lead_id, kind, text, by_user) VALUES ($1,'visit',$2,$3)`, [v.lead_id, 'Site visit photo added', u.userId]);
    return { ok: true, file_id: f.id };
  }
}

/** Live 3D link for clients: project name, units with label / floor / type / area and status only (no buyer, no price). */
@Controller()
export class Share3DController {
  constructor(private db: Db, private audit: Audit) {}
  @Perm('crm.inventory', 'crm.inventory.manage', 'crm.leads.own', 'crm.leads.all') @Post('crm/projects/:id/share3d') async share(@Param('id') id: string, @Body() b: any, @User() u: AuthUser) {
    const p = await this.db.one('SELECT id, share3d_token FROM projects WHERE id=$1', [idParam(id)]); if (!p) throw new NotFoundException('Project not found');
    if (b?.off === true) { if (!can(u, 'crm.inventory.manage') && !can(u, 'crm.leads.all')) throw new ForbiddenException('Only a manager can turn the link off'); await this.db.q('UPDATE projects SET share3d_token=NULL WHERE id=$1', [p.id]); await this.audit.log(u, 'crm.share3d.off', 'projects', p.id); return { ok: true }; }
    if (p.share3d_token) return { token: p.share3d_token };
    const r = await this.db.one(`UPDATE projects SET share3d_token=encode(gen_random_bytes(12),'hex') WHERE id=$1 RETURNING share3d_token`, [p.id]);
    await this.audit.log(u, 'crm.share3d.on', 'projects', p.id); return { token: r.share3d_token };
  }
}

@Controller()
export class Public3DController {
  constructor(private db: Db) {}
  @Public() @Get('public/3d/:token') async get(@Param('token') t: string) {
    if (!/^[0-9a-f]{24}$/.test(t)) throw new NotFoundException('Link not found');
    const p = await this.db.one('SELECT id, name, location, site_plan FROM projects WHERE share3d_token=$1', [t]); if (!p) throw new NotFoundException('This link is turned off');
    const units = await this.db.q(`SELECT id, label, CASE WHEN status='sold' THEN 'booked' ELSE status END status, config, category, block, floor, area_sqft::float, shape FROM crm_units WHERE project_id=$1 ORDER BY floor NULLS FIRST, length(label), label`, [p.id]);
    const plan = p.site_plan ? { aspect: p.site_plan.aspect, kind: p.site_plan.kind } : {};
    return { project: { name: p.name, location: p.location }, plan, units };
  }
}
