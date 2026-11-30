import { BadRequestException, Body, ConflictException, Controller, ForbiddenException, Get, NotFoundException, OnModuleDestroy, OnModuleInit, Param, Post, Query } from '@nestjs/common';
import { Db } from '../core/db';
import { Audit } from '../core/audit';
import { Notify } from '../core/notify';
import { AuthUser, Perm, User, can } from '../core/auth';
import { idParam, pick } from '../core/validate';
import { Calc, istDate } from './calc';

const PURPOSES = ['client', 'supplier', 'contractor', 'bank', 'government', 'interview', 'personal', 'payment', 'internal', 'other'];
const PURPOSE_HI: Record<string, string> = { client: 'Client', supplier: 'Supplier', contractor: 'Contractor', bank: 'Bank', government: 'Government', interview: 'Job interview', personal: 'Personal', payment: 'Payment', internal: 'Internal meeting', other: 'Other' };
const istTime = (d: any) => new Date(d).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kolkata' });
const istHM = () => new Date().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kolkata' });

/**
 * Reception / visitor register (87), meeting requests & approval with no double booking (88),
 * and the Founder / Director "today at a glance" screen + daily digests (86).
 */
@Controller()
export class FrontDeskController implements OnModuleInit, OnModuleDestroy {
  private timer?: NodeJS.Timeout; private sent = new Set<string>();
  constructor(private db: Db, private audit: Audit, private notify: Notify, private calc: Calc) {}
  onModuleInit() { if (process.env.NODE_ENV !== 'test') this.timer = setInterval(() => this.tick().catch(e => console.warn('frontdesk tick', e.message)), 60_000); }
  onModuleDestroy() { if (this.timer) clearInterval(this.timer); }

  private async settings() { return (await this.db.one(`SELECT value FROM system_settings WHERE key='meeting_settings'`))?.value ?? { gap_minutes: 10 }; }
  private async hosts() {
    return this.db.q(`SELECT u.id, u.email, e.first_name || ' ' || COALESCE(e.last_name,'') name, e.photo_file_id, g.name designation FROM users u JOIN roles r ON r.id=u.role_id LEFT JOIN employees e ON e.id=u.employee_id LEFT JOIN designations g ON g.id=e.designation_id
      WHERE u.is_active AND (r.key IN ('founder','director') OR 'meetings.host' = ANY(COALESCE((SELECT array_agg(p.permission) FROM user_permissions p WHERE p.user_id=u.id AND p.mode='grant'), '{}')))
      ORDER BY CASE r.key WHEN 'founder' THEN 1 WHEN 'director' THEN 2 ELSE 3 END, name`);
  }
  @Get('meetings/hosts') listHosts() { return this.hosts(); }
  private async isHost(u: AuthUser) { return (await this.hosts()).some((h: any) => h.id === u.userId); }
  private async nameOf(userId: number) { const r = await this.db.one(`SELECT COALESCE(e.first_name || ' ' || COALESCE(e.last_name,''), u.email) n FROM users u LEFT JOIN employees e ON e.id=u.employee_id WHERE u.id=$1`, [userId]); return (r?.n ?? '').trim(); }

  // ================= (88) Meetings: free slots, no double booking
  /** Busy periods of a host on a day + suggested free slots. */
  @Get('meetings/slots') async slots(@Query('host') hostQ: string, @Query('date') date: string, @Query('minutes') minQ: string) {
    const host = idParam(hostQ); const day = /^\d{4}-\d{2}-\d{2}$/.test(date ?? '') ? date : istDate(); const minutes = Math.min(Math.max(Number(minQ) || 30, 10), 240);
    const cfg = await this.settings(); const gap = Number(cfg.gap_minutes ?? 10);
    const busy = await this.db.q(`SELECT id, kind, title, start_at, end_at, status FROM meetings WHERE host_user_id=$1 AND status IN ('requested','approved') AND (start_at AT TIME ZONE 'Asia/Kolkata')::date=$2 ORDER BY start_at`, [host, day]);
    const [sh, sm] = String(cfg.day_start ?? '09:00').split(':').map(Number); const [eh, em] = String(cfg.day_end ?? '20:00').split(':').map(Number);
    const free: string[] = []; const now = Date.now();
    for (let t = sh * 60 + sm; t + minutes <= eh * 60 + em; t += 30) {
      const s = new Date(`${day}T${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}:00+05:30`); const e = new Date(s.getTime() + minutes * 60000);
      if (s.getTime() < now) continue;
      if (busy.some((b: any) => s.getTime() < new Date(b.end_at).getTime() + gap * 60000 && e.getTime() + gap * 60000 > new Date(b.start_at).getTime())) continue;
      free.push(s.toISOString());
    }
    return { date: day, minutes, gap_minutes: gap, busy, free };
  }
  private async assertFree(host: number, start: Date, end: Date, exceptId?: number) {
    const gap = Number((await this.settings()).gap_minutes ?? 10);
    const clash = await this.db.one(`SELECT id, kind, title, start_at, end_at FROM meetings WHERE host_user_id=$1 AND status IN ('requested','approved') AND id <> $4
        AND start_at < $3::timestamptz + make_interval(mins => $5) AND end_at + make_interval(mins => $5) > $2::timestamptz ORDER BY start_at LIMIT 1`, [host, start.toISOString(), end.toISOString(), exceptId ?? -1, gap]);
    if (clash) {
      const s = await this.slots(String(host), istDate(start), String(Math.round((end.getTime() - start.getTime()) / 60000)));
      throw new ConflictException({ message: `⚠️ यह समय पहले से book है: ${istTime(clash.start_at)} – ${istTime(clash.end_at)}, ${clash.kind === 'busy' ? 'Busy' : clash.title}`, clash, free: s.free.slice(0, 6) });
    }
  }

  @Post('meetings') async create(@Body() b: any, @User() u: AuthUser) {
    const d = pick(b, { kind: { type: 'string', enum: ['meeting', 'busy'] }, host_user_id: 'int', title: { type: 'string', maxLen: 200 }, visitor_name: 'string', visitor_phone: 'string', visitor_company: 'string',
      purpose: { type: 'string', enum: PURPOSES }, project_id: 'int', priority: { type: 'string', enum: ['normal', 'important', 'very_important'] }, start_at: { type: 'string', required: true }, minutes: { type: 'int', min: 5, max: 600 }, note: 'text' });
    const host = d.host_user_id ?? u.userId; const own = host === u.userId;
    if (!own && !can(u, 'meetings.request') && !can(u, '*')) throw new ForbiddenException('आपको meeting request भेजने का access नहीं है');
    if (own && !(await this.isHost(u)) && !can(u, '*')) throw new BadRequestException('Choose whom to meet');
    if (d.kind === 'busy' && !own) throw new ForbiddenException('Busy time only for yourself');
    const start = new Date(d.start_at); if (isNaN(start.getTime())) throw new BadRequestException('start_at must be a date-time');
    if (start.getTime() < Date.now() - 5 * 60000) throw new BadRequestException('बीता हुआ समय नहीं चुन सकते');
    const end = new Date(start.getTime() + (d.minutes ?? 30) * 60000);
    await this.assertFree(host, start, end);
    const status = own ? 'approved' : 'requested';
    const title = d.title ?? (d.kind === 'busy' ? 'Busy' : `${d.visitor_name ?? 'Meeting'}${d.purpose ? ` (${PURPOSE_HI[d.purpose]})` : ''}`);
    const m = await this.db.one(`INSERT INTO meetings(kind, host_user_id, title, visitor_name, visitor_phone, visitor_company, purpose, project_id, priority, start_at, end_at, status, requested_by, decision_note, decided_by, decided_at)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16) RETURNING *`,
      [d.kind ?? 'meeting', host, title, d.visitor_name ?? null, d.visitor_phone ?? null, d.visitor_company ?? null, d.purpose ?? null, d.project_id ?? null, d.priority ?? 'normal', start, end, status, u.userId, d.note ?? null, own ? u.userId : null, own ? new Date() : null]);
    if (!own) await this.notify.send([host], `📅 Meeting request: ${await this.nameOf(u.userId)}`, `${istDate(start) === istDate() ? 'आज' : istDate(start)} ${istTime(start)} – ${title} · ${d.minutes ?? 30} मिनट${d.priority === 'very_important' ? ' · बहुत ज़रूरी' : d.priority === 'important' ? ' · ज़रूरी' : ''}${d.note ? `\n${d.note}` : ''}`, 'meeting', { type: 'meetings', id: m.id });
    await this.audit.log(u, 'create', 'meetings', m.id, null, m); return m;
  }

  @Get('meetings') async list(@Query() q: any, @User() u: AuthUser) {
    const p: any[] = []; const w: string[] = [];
    const host = await this.isHost(u);
    if (q.view === 'mine' || (!host && !can(u, '*') && !can(u, 'visitors.manage'))) { p.push(u.userId); w.push(`(m.requested_by=$${p.length} OR m.host_user_id=$${p.length})`); }
    else if (q.host) { p.push(Number(q.host)); w.push(`m.host_user_id=$${p.length}`); }
    else if (host && !can(u, '*') && q.view !== 'all') { p.push(u.userId); w.push(`m.host_user_id=$${p.length}`); }
    if (q.date) { p.push(q.date); w.push(`(m.start_at AT TIME ZONE 'Asia/Kolkata')::date=$${p.length}`); }
    if (q.from) { p.push(q.from); w.push(`(m.start_at AT TIME ZONE 'Asia/Kolkata')::date >= $${p.length}`); }
    if (q.status) { p.push(String(q.status).split(',')); w.push(`m.status = ANY($${p.length}::text[])`); }
    if (can(u, 'visitors.manage') && !host && !can(u, '*') && q.view !== 'mine') w.push(`m.kind='meeting'`);   // reception: visitor list, not Sir's private busy blocks
    return this.db.q(`SELECT m.*, COALESCE(he.first_name || ' ' || COALESCE(he.last_name,''), hu.email) host_name, COALESCE(re.first_name || ' ' || COALESCE(re.last_name,''), ru.email) requested_by_name,
        COALESCE(de.first_name || ' ' || COALESCE(de.last_name,''), du.email) redirect_name, pr.name project, (SELECT v.id FROM visits v WHERE v.meeting_id=m.id ORDER BY v.id DESC LIMIT 1) visit_id,
        (SELECT v.status FROM visits v WHERE v.meeting_id=m.id ORDER BY v.id DESC LIMIT 1) visit_status
      FROM meetings m JOIN users hu ON hu.id=m.host_user_id LEFT JOIN employees he ON he.id=hu.employee_id LEFT JOIN users ru ON ru.id=m.requested_by LEFT JOIN employees re ON re.id=ru.employee_id
      LEFT JOIN users du ON du.id=m.redirect_to_user LEFT JOIN employees de ON de.id=du.employee_id LEFT JOIN projects pr ON pr.id=m.project_id
      ${w.length ? 'WHERE ' + w.join(' AND ') : ''} ORDER BY m.start_at LIMIT 500`, p);
  }

  /** Host decides: approve / another time / give to someone else / decline. */
  @Post('meetings/:id/decide') async decide(@Param('id') id: string, @Body() b: any, @User() u: AuthUser) {
    const m = await this.db.one('SELECT * FROM meetings WHERE id=$1', [idParam(id)]); if (!m) throw new NotFoundException();
    if (m.host_user_id !== u.userId && !can(u, '*')) throw new ForbiddenException('यह request आपके लिए नहीं है');
    const d = pick(b, { decision: { type: 'string', required: true, enum: ['approve', 'reschedule', 'redirect', 'decline', 'cancel', 'done'] }, start_at: 'string', minutes: { type: 'int', min: 5, max: 600 }, redirect_to_user: 'int', note: 'text', outcome_note: 'text' });
    let r: any;
    if (d.decision === 'approve') {
      if (m.status !== 'requested') throw new BadRequestException(`Already ${m.status}`);
      await this.assertFree(m.host_user_id, new Date(m.start_at), new Date(m.end_at), m.id);
      r = await this.db.one(`UPDATE meetings SET status='approved', decided_by=$2, decided_at=now(), decision_note=$3 WHERE id=$1 RETURNING *`, [m.id, u.userId, d.note ?? null]);
    } else if (d.decision === 'reschedule') {
      if (!d.start_at) throw new BadRequestException('नया समय चुनें');
      const s = new Date(d.start_at); const e = new Date(s.getTime() + (d.minutes ?? Math.round((new Date(m.end_at).getTime() - new Date(m.start_at).getTime()) / 60000)) * 60000);
      await this.assertFree(m.host_user_id, s, e, m.id);
      r = await this.db.one(`UPDATE meetings SET status='approved', start_at=$2, end_at=$3, decided_by=$4, decided_at=now(), decision_note=$5, reminded_15=false WHERE id=$1 RETURNING *`, [m.id, s, e, u.userId, d.note ?? null]);
    } else if (d.decision === 'redirect') {
      if (!d.redirect_to_user) throw new BadRequestException('किसे सौंपना है, चुनें');
      r = await this.db.one(`UPDATE meetings SET status='declined', redirect_to_user=$2, decided_by=$3, decided_at=now(), decision_note=$4 WHERE id=$1 RETURNING *`, [m.id, d.redirect_to_user, u.userId, d.note ?? null]);
      await this.notify.send([d.redirect_to_user], `Meeting आपको सौंपी गई: ${m.title}`, `${istDate(m.start_at)} ${istTime(m.start_at)}${d.note ? ' · ' + d.note : ''}`, 'meeting', { type: 'meetings', id: m.id });
    } else if (d.decision === 'decline' || d.decision === 'cancel') {
      r = await this.db.one(`UPDATE meetings SET status=$2, decided_by=$3, decided_at=now(), decision_note=$4 WHERE id=$1 RETURNING *`, [m.id, d.decision === 'decline' ? 'declined' : 'cancelled', u.userId, d.note ?? null]);
    } else {
      r = await this.db.one(`UPDATE meetings SET status='done', outcome_note=COALESCE($2, outcome_note) WHERE id=$1 RETURNING *`, [m.id, d.outcome_note ?? d.note ?? null]);
    }
    const text: Record<string, string> = { approve: `✅ Sir ने ${istDate(r.start_at)} ${istTime(r.start_at)} approve किया`, reschedule: `🕐 नया समय: ${istDate(r.start_at)} ${istTime(r.start_at)}`, redirect: `👤 ${await this.nameOf(d.redirect_to_user ?? 0)} मिलेंगे`, decline: '❌ आज नहीं', cancel: 'Meeting cancel', done: 'Meeting पूरी' };
    if (m.requested_by && m.requested_by !== u.userId && d.decision !== 'done') await this.notify.send([m.requested_by], `${m.title}: ${text[d.decision]}`, d.note ?? '', 'meeting', { type: 'meetings', id: m.id });
    // tell reception
    if (['approve', 'reschedule', 'redirect', 'decline'].includes(d.decision) && r.kind === 'meeting') {
      const rec = (await this.db.q(`SELECT u.id FROM users u JOIN roles r ON r.id=u.role_id WHERE u.is_active AND r.key='reception'`)).map((x: any) => x.id).filter((x: number) => x !== m.requested_by);
      if (rec.length) await this.notify.send(rec, `Reception: ${m.title}`, text[d.decision], 'meeting', { type: 'meetings', id: m.id });
    }
    const wa = r.visitor_phone && ['approve', 'reschedule'].includes(d.decision) ? `https://wa.me/${String(r.visitor_phone).replace(/\D/g, '').replace(/^(\d{10})$/, '91$1')}?text=${encodeURIComponent(`नमस्ते ${r.visitor_name ?? ''}, आपकी मुलाक़ात ${await this.nameOf(r.host_user_id)} जी से ${istDate(r.start_at)} को ${istTime(r.start_at)} बजे fix है। – Shree Deshik Infra`)}` : null;
    await this.audit.log(u, d.decision, 'meetings', m.id, m, r); return { ...r, whatsapp_url: wa };
  }

  // ================= (87) Reception: visitors & visits
  @Get('visitors/lookup') async lookup(@Query('phone') phone: string, @User() u: AuthUser) {
    if (!can(u, 'visitors.manage') && !(await this.isHost(u))) throw new ForbiddenException();
    const ph = String(phone ?? '').replace(/\D/g, '').slice(-10); if (ph.length < 10) return null;
    const v = await this.db.one(`SELECT * FROM visitors WHERE right(regexp_replace(phone,'\\D','','g'),10)=$1`, [ph]); if (!v) return null;
    const history = await this.db.q(`SELECT v.created_at, v.purpose, v.status, v.outcome_note, COALESCE(e.first_name, us.email) host FROM visits v LEFT JOIN users us ON us.id=v.host_user_id LEFT JOIN employees e ON e.id=us.employee_id WHERE v.visitor_id=$1 ORDER BY v.id DESC LIMIT 10`, [v.id]);
    return { ...v, history };
  }
  @Perm('visitors.manage') @Post('visits') async checkIn(@Body() b: any, @User() u: AuthUser) {
    const d = pick(b, { name: { type: 'string', required: true, maxLen: 120 }, phone: 'string', company: 'string', photo_file_id: 'uuid', host_user_id: { type: 'int', required: true }, purpose: { type: 'string', enum: PURPOSES },
      project_id: 'int', people_count: { type: 'int', min: 1, max: 50 }, vehicle_no: 'string', meeting_id: 'int' });
    const ph = d.phone ? String(d.phone).replace(/\D/g, '').slice(-10) : null;
    let v = ph ? await this.db.one(`SELECT * FROM visitors WHERE right(regexp_replace(phone,'\\D','','g'),10)=$1`, [ph]) : null;
    if (v) v = await this.db.one('UPDATE visitors SET name=$2, company=COALESCE($3,company), photo_file_id=COALESCE($4,photo_file_id), visits_count=visits_count+1, last_visit_at=now() WHERE id=$1 RETURNING *', [v.id, d.name, d.company ?? null, d.photo_file_id ?? null]);
    else v = await this.db.one('INSERT INTO visitors(name, phone, company, photo_file_id, visits_count, last_visit_at) VALUES ($1,$2,$3,$4,1,now()) RETURNING *', [d.name, ph, d.company ?? null, d.photo_file_id ?? null]);
    // a pre-booked meeting for this person today?
    let meetingId = d.meeting_id ?? null;
    if (!meetingId && ph) meetingId = (await this.db.one(`SELECT id FROM meetings WHERE host_user_id=$1 AND status='approved' AND right(regexp_replace(COALESCE(visitor_phone,''),'\\D','','g'),10)=$2 AND (start_at AT TIME ZONE 'Asia/Kolkata')::date=$3 ORDER BY start_at LIMIT 1`, [d.host_user_id, ph, istDate()]))?.id ?? null;
    const visit = await this.db.one(`INSERT INTO visits(visitor_id, host_user_id, meeting_id, purpose, project_id, people_count, vehicle_no, photo_file_id, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
      [v.id, d.host_user_id, meetingId, d.purpose ?? null, d.project_id ?? null, d.people_count ?? 1, d.vehicle_no ?? null, d.photo_file_id ?? v.photo_file_id ?? null, u.userId]);
    const head = v.blacklisted ? `⛔ BLACKLIST: ${v.name}` : `🛎️ ${v.name}${v.company ? ` (${v.company})` : ''} आपसे मिलने आए हैं`;
    await this.notify.send([d.host_user_id], head, `${d.purpose ? PURPOSE_HI[d.purpose] : ''}${d.people_count && d.people_count > 1 ? ` · ${d.people_count} लोग` : ''}${meetingId ? ' · पहले से appointment ✓' : ''}${v.visits_count > 1 ? ` · ${v.visits_count}वीं बार` : ''}`, 'visitor', { type: 'visits', id: visit.id });
    await this.audit.log(u, 'create', 'visits', visit.id, null, { visitor: v.name, host: d.host_user_id });
    return { ...visit, visitor: v, blacklisted: v.blacklisted, blacklist_reason: v.blacklist_reason };
  }
  /** Sir's answer from the phone: send in / wait 10 min / someone else meets / not today. Reception sees it at once. */
  @Post('visits/:id/respond') async respond(@Param('id') id: string, @Body() b: any, @User() u: AuthUser) {
    const v = await this.db.one('SELECT * FROM visits WHERE id=$1', [idParam(id)]); if (!v) throw new NotFoundException();
    if (v.host_user_id !== u.userId && !can(u, '*') && !can(u, 'visitors.manage')) throw new ForbiddenException();
    const d = pick(b, { action: { type: 'string', required: true, enum: ['send_in', 'wait', 'redirected', 'declined', 'in_meeting', 'left'] }, note: 'text', redirect_to_user: 'int', outcome_note: 'text' });
    if (d.action === 'redirected' && !d.redirect_to_user) throw new BadRequestException('किससे मिलवाना है, चुनें');
    const r = await this.db.one(`UPDATE visits SET status=$2, response_note=COALESCE($3,response_note), redirect_to_user=COALESCE($4,redirect_to_user), responded_at=CASE WHEN $2 IN ('send_in','wait','redirected','declined') THEN now() ELSE responded_at END,
        called_in_at=CASE WHEN $2 IN ('send_in','in_meeting') THEN COALESCE(called_in_at, now()) ELSE called_in_at END, checkout_at=CASE WHEN $2='left' THEN now() ELSE checkout_at END, outcome_note=COALESCE($5,outcome_note) WHERE id=$1 RETURNING *`,
      [v.id, d.action, d.note ?? null, d.redirect_to_user ?? null, d.outcome_note ?? null]);
    if (d.action === 'left' && v.meeting_id) await this.db.q(`UPDATE meetings SET status='done', outcome_note=COALESCE($2,outcome_note) WHERE id=$1 AND status='approved'`, [v.meeting_id, d.outcome_note ?? null]);
    const vis = await this.db.one('SELECT name FROM visitors WHERE id=$1', [v.visitor_id]);
    const say: Record<string, string> = { send_in: '✅ अंदर भेजो', wait: '⏳ 10 मिनट रुकवाओ', redirected: `👤 ${await this.nameOf(d.redirect_to_user ?? 0)} से मिलवा दो`, declined: '❌ आज नहीं, कल बुलाओ', in_meeting: 'Meeting में', left: 'चले गए' };
    if (['send_in', 'wait', 'redirected', 'declined'].includes(d.action) && v.created_by && v.created_by !== u.userId) await this.notify.send([v.created_by], `${vis?.name}: ${say[d.action]}`, d.note ?? '', 'visitor', { type: 'visits', id: v.id });
    if (d.action === 'redirected') await this.notify.send([d.redirect_to_user!], `🛎️ ${vis?.name} को आपसे मिलना है`, 'Sir ने आपको भेजा है', 'visitor', { type: 'visits', id: v.id });
    return r;
  }
  @Get('visits') async visits(@Query() q: any, @User() u: AuthUser) {
    const host = await this.isHost(u); if (!host && !can(u, 'visitors.manage') && !can(u, '*')) throw new ForbiddenException();
    const p: any[] = []; const w: string[] = [];
    const from = /^\d{4}-\d{2}-\d{2}$/.test(q.from ?? '') ? q.from : (q.date ?? istDate()); const to = /^\d{4}-\d{2}-\d{2}$/.test(q.to ?? '') ? q.to : from;
    p.push(from, to); w.push(`(v.created_at AT TIME ZONE 'Asia/Kolkata')::date BETWEEN $1 AND $2`);
    if (host && !can(u, '*') && !can(u, 'visitors.manage') && q.all !== '1') { p.push(u.userId); w.push(`(v.host_user_id=$${p.length} OR v.redirect_to_user=$${p.length})`); }
    return this.db.q(`SELECT v.*, x.name, x.phone, x.company, x.visits_count, x.blacklisted, COALESCE(v.photo_file_id, x.photo_file_id) photo, COALESCE(he.first_name || ' ' || COALESCE(he.last_name,''), hu.email) host_name,
        COALESCE(re.first_name || ' ' || COALESCE(re.last_name,''), ru.email) redirect_name, pr.name project, m.start_at meeting_at,
        round(extract(epoch FROM (COALESCE(v.called_in_at, v.checkout_at, now()) - v.created_at))/60)::int wait_minutes
      FROM visits v JOIN visitors x ON x.id=v.visitor_id LEFT JOIN users hu ON hu.id=v.host_user_id LEFT JOIN employees he ON he.id=hu.employee_id LEFT JOIN users ru ON ru.id=v.redirect_to_user LEFT JOIN employees re ON re.id=ru.employee_id
      LEFT JOIN projects pr ON pr.id=v.project_id LEFT JOIN meetings m ON m.id=v.meeting_id WHERE ${w.join(' AND ')} ORDER BY v.id DESC LIMIT 500`, p);
  }
  @Perm('visitors.manage') @Post('visitors/:id/blacklist') async blacklist(@Param('id') id: string, @Body() b: any, @User() u: AuthUser) {
    if (!(await this.isHost(u)) && !can(u, '*') && !can(u, 'roles.manage')) throw new ForbiddenException('सिर्फ़ Sir / Admin blacklist कर सकते हैं');
    const d = pick(b, { blacklisted: { type: 'bool', required: true }, reason: 'text' });
    const r = await this.db.one('UPDATE visitors SET blacklisted=$2, blacklist_reason=$3 WHERE id=$1 RETURNING *', [idParam(id), d.blacklisted, d.reason ?? null]); if (!r) throw new NotFoundException();
    await this.audit.log(u, 'update', 'visitors', r.id, null, d); return r;
  }
  @Get('visitors/report') async visitorReport(@Query('month') month: string, @User() u: AuthUser) {
    if (!(await this.isHost(u)) && !can(u, 'visitors.manage') && !can(u, '*')) throw new ForbiddenException();
    const m = /^\d{4}-\d{2}$/.test(month ?? '') ? month : istDate().slice(0, 7);
    const by = await this.db.q(`SELECT COALESCE(purpose,'other') purpose, count(*)::int n FROM visits WHERE to_char(created_at AT TIME ZONE 'Asia/Kolkata','YYYY-MM')=$1 GROUP BY 1 ORDER BY 2 DESC`, [m]);
    const top = await this.db.q(`SELECT x.name, x.company, count(*)::int n FROM visits v JOIN visitors x ON x.id=v.visitor_id WHERE to_char(v.created_at AT TIME ZONE 'Asia/Kolkata','YYYY-MM')=$1 GROUP BY x.id ORDER BY 3 DESC LIMIT 10`, [m]);
    const tot = await this.db.one(`SELECT count(*)::int visits, count(DISTINCT visitor_id)::int people, round(avg(extract(epoch FROM (called_in_at - created_at))/60))::int avg_wait FROM visits WHERE to_char(created_at AT TIME ZONE 'Asia/Kolkata','YYYY-MM')=$1`, [m]);
    return { month: m, ...tot, by_purpose: by, top };
  }

  // ================= (86) Founder / Director: today at a glance
  @Get('owner/today') async ownerToday(@User() u: AuthUser) {
    if (!can(u, 'attendance.read') && !(await this.isHost(u))) throw new ForbiddenException();
    const today = istDate();
    const me = await this.db.one(`SELECT e.first_name, e.last_name, e.photo_file_id, g.name designation FROM users us LEFT JOIN employees e ON e.id=us.employee_id LEFT JOIN designations g ON g.id=e.designation_id WHERE us.id=$1`, [u.userId]);
    const att = await this.db.one(`SELECT count(*) FILTER (WHERE a.punch_in_at IS NOT NULL)::int present, count(*) FILTER (WHERE a.punch_in_at IS NOT NULL AND a.punch_out_at IS NULL)::int working,
        (SELECT count(*) FROM employees e WHERE e.status IN ('active','on_notice','onboarding') AND NOT e.attendance_exempt)::int total,
        (SELECT count(DISTINCT l.employee_id) FROM leave_requests l WHERE l.status='approved' AND $1::date BETWEEN l.from_date AND l.to_date)::int on_leave,
        count(*) FILTER (WHERE a.late_minutes > 0)::int late FROM attendance a WHERE a.work_date=$1`, [today]);
    const sites = await this.db.q(`SELECT COALESCE(s.name, es.name, 'Head Office') site, count(*)::int n FROM attendance a JOIN employees e ON e.id=a.employee_id LEFT JOIN sites s ON s.id=a.in_site_id LEFT JOIN sites es ON es.id=e.site_id
      WHERE a.work_date=$1 AND a.punch_in_at IS NOT NULL GROUP BY 1 ORDER BY 2 DESC`, [today]);
    const tasks = await this.db.one(`SELECT count(*) FILTER (WHERE status='completed' AND (completed_at AT TIME ZONE 'Asia/Kolkata')::date=$1)::int done_today,
        count(*) FILTER (WHERE status = ANY('{open,in_progress,paused,reopened}') AND due_date < $1 AND (recurrence IS NULL OR recurring_from IS NOT NULL))::int overdue,
        count(*) FILTER (WHERE status='submitted')::int to_check, count(*) FILTER (WHERE status = ANY('{open,in_progress,paused,reopened}') AND due_date=$1)::int due_today FROM tasks`, [today]);
    const material = await this.db.q(`SELECT mm.kind, m.name material, m.unit, sum(mm.quantity) qty, s.name site FROM material_movements mm JOIN materials m ON m.id=mm.material_id LEFT JOIN sites s ON s.id=COALESCE(mm.site_id, mm.to_site_id)
      WHERE (mm.created_at AT TIME ZONE 'Asia/Kolkata')::date=$1 AND mm.status <> 'cancelled' GROUP BY mm.kind, m.name, m.unit, s.name ORDER BY m.name LIMIT 20`, [today]);
    const low = await this.db.q(`SELECT m.name material, m.unit, s.name site, st.qty, m.min_stock FROM material_stock st JOIN materials m ON m.id=st.material_id JOIN sites s ON s.id=st.site_id WHERE m.min_stock > 0 AND st.qty < m.min_stock ORDER BY st.qty LIMIT 10`).catch(() => []);
    const money = await this.db.one(`SELECT COALESCE(sum(submitted_amount) FILTER (WHERE expense_date=$1),0) expense_today, COALESCE(sum(submitted_amount) FILTER (WHERE expense_date >= date_trunc('month', $1::date)),0) expense_month,
        (SELECT COALESCE(sum(amount),0) FROM material_movements WHERE kind='in' AND status <> 'cancelled' AND (created_at AT TIME ZONE 'Asia/Kolkata')::date >= date_trunc('month', $1::date)) material_month
      FROM expense_claims WHERE status NOT IN ('draft','rejected')`, [today]);
    const visitors = await this.db.one(`SELECT count(*)::int n, count(*) FILTER (WHERE status IN ('waiting','wait'))::int waiting FROM visits WHERE (created_at AT TIME ZONE 'Asia/Kolkata')::date=$1 AND (host_user_id=$2 OR $3)`, [today, u.userId, can(u, '*')]);
    const meetings = await this.db.q(`SELECT id, title, start_at, end_at, status, kind, priority FROM meetings WHERE host_user_id=$1 AND (start_at AT TIME ZONE 'Asia/Kolkata')::date=$2 AND status IN ('requested','approved','done') ORDER BY start_at`, [u.userId, today]);
    const pendingMeetings = await this.db.one(`SELECT count(*)::int n FROM meetings WHERE host_user_id=$1 AND status='requested' AND start_at > now()`, [u.userId]);
    const approvals = await this.db.one(`SELECT count(*)::int n FROM approval_tasks WHERE approver_user_id=$1 AND status='pending'`, [u.userId]);
    const stopped = await this.db.q(`SELECT s.name site, r.stop_reason FROM site_daily_reports r JOIN sites s ON s.id=r.site_id WHERE r.report_date=$1 AND r.work_stopped`, [today]);
    const photos = await this.db.q(`SELECT DISTINCT ON (r.site_id) s.name site, r.report_date, r.photo_ids, r.work_done FROM site_daily_reports r JOIN sites s ON s.id=r.site_id WHERE cardinality(r.photo_ids) > 0 AND r.report_date >= $1::date - 7 ORDER BY r.site_id, r.report_date DESC`, [today]);
    const bdays = await this.db.q(`SELECT e.id, e.first_name || ' ' || COALESCE(e.last_name,'') name, e.phone, e.photo_file_id, CASE WHEN to_char(e.date_of_birth,'MM-DD')=to_char($1::date,'MM-DD') THEN 'birthday' ELSE 'anniversary' END kind
      FROM employees e WHERE e.status <> 'exited' AND (to_char(e.date_of_birth,'MM-DD')=to_char($1::date,'MM-DD') OR to_char(e.anniversary_date,'MM-DD')=to_char($1::date,'MM-DD') OR (to_char(e.joining_date,'MM-DD')=to_char($1::date,'MM-DD') AND e.joining_date < $1::date))`, [today]);
    // "Only what matters" box
    const important: { icon: string; text: string; text_en: string; link: string }[] = [];
    if (approvals.n) important.push({ icon: 'approval', text: `${approvals.n} approval आपके पास बाकी`, text_en: `${approvals.n} approvals waiting for you`, link: '/approvals/' });
    if (pendingMeetings.n) important.push({ icon: 'meeting', text: `${pendingMeetings.n} meeting request का जवाब बाकी`, text_en: `${pendingMeetings.n} meeting requests to answer`, link: '/meetings/' });
    if (visitors.waiting) important.push({ icon: 'visitor', text: `${visitors.waiting} visitor आपका इंतज़ार कर रहे हैं`, text_en: `${visitors.waiting} visitors waiting for you`, link: '/reception/' });
    for (const l of low.slice(0, 2)) important.push({ icon: 'stock', text: `${l.site} पर ${l.material} सिर्फ़ ${Number(l.qty)} ${l.unit} बचा है`, text_en: `Only ${Number(l.qty)} ${l.unit} ${l.material} left at ${l.site}`, link: '/materials/' });
    if (tasks.overdue) important.push({ icon: 'task', text: `${tasks.overdue} task देर से चल रहे हैं`, text_en: `${tasks.overdue} tasks running late`, link: '/tasks/' });
    for (const s of stopped) important.push({ icon: 'site', text: `${s.site}: आज काम बंद – ${s.stop_reason ?? ''}`, text_en: `${s.site}: work stopped today – ${s.stop_reason ?? ''}`, link: '/team/' });
    const absent = Math.max(0, att.total - att.present - att.on_leave);
    const h = Number(new Date().toLocaleString('en-US', { hour: 'numeric', hour12: false, timeZone: 'Asia/Kolkata' }));
    return { date: today, greeting: h < 12 ? 'सुप्रभात' : h < 17 ? 'नमस्ते' : 'शुभ संध्या', me, attendance: { ...att, absent }, sites, tasks, material, low_stock: low, money, visitors, meetings, pending_meetings: pendingMeetings.n, approvals: approvals.n, important: important.slice(0, 5), site_photos: photos, celebrations: bdays };
  }

  // ================= reminders & digests (every minute)
  async tick() {
    const today = istDate(); const hm = istHM(); const once = (k: string) => { if (this.sent.has(k)) return false; this.sent.add(k); if (this.sent.size > 5000) this.sent.clear(); return true; };
    const cfg = (await this.db.one(`SELECT value FROM system_settings WHERE key='owner_digest'`))?.value ?? {};
    const rem = Number((await this.settings()).reminder_minutes ?? 15);
    // 15 minutes before each approved meeting
    for (const m of await this.db.q(`SELECT * FROM meetings WHERE status='approved' AND kind='meeting' AND NOT reminded_15 AND start_at BETWEEN now() AND now() + make_interval(mins => $1)`, [rem])) {
      await this.db.q('UPDATE meetings SET reminded_15=true WHERE id=$1', [m.id]);
      await this.notify.send([m.host_user_id], `⏰ ${istTime(m.start_at)}: ${m.title}`, `${Math.round((new Date(m.end_at).getTime() - new Date(m.start_at).getTime()) / 60000)} मिनट${m.purpose ? ' · ' + PURPOSE_HI[m.purpose] : ''}`, 'meeting', { type: 'meetings', id: m.id });
    }
    const hosts = (await this.hosts()).map((x: any) => x.id);
    if (hm === (cfg.morning_time ?? '09:00') && once(`am-${today}`)) for (const h of hosts) {
      const ms = await this.db.q(`SELECT title, start_at FROM meetings WHERE host_user_id=$1 AND status='approved' AND kind='meeting' AND (start_at AT TIME ZONE 'Asia/Kolkata')::date=$2 ORDER BY start_at`, [h, today]);
      if (ms.length) await this.notify.send([h], `📅 आज की ${ms.length} meetings`, ms.map((m: any) => `${istTime(m.start_at)} – ${m.title}`).join('\n'), 'meeting');
    }
    if (hm === (cfg.night_time ?? '20:00') && once(`pm-${today}`)) {
      const tomorrow = new Date(Date.parse(today) + 86400000).toISOString().slice(0, 10);
      for (const h of hosts) {
        const ms = await this.db.q(`SELECT title, start_at FROM meetings WHERE host_user_id=$1 AND status='approved' AND kind='meeting' AND (start_at AT TIME ZONE 'Asia/Kolkata')::date=$2 ORDER BY start_at`, [h, tomorrow]);
        if (ms.length) await this.notify.send([h], `📅 कल की ${ms.length} meetings`, ms.map((m: any) => `${istTime(m.start_at)} – ${m.title}`).join('\n'), 'meeting');
      }
    }
    if (hm === (cfg.evening_time ?? '19:00') && once(`eve-${today}`)) {
      const owners = (await this.db.q(`SELECT u.id FROM users u JOIN roles r ON r.id=u.role_id WHERE u.is_active AND r.key IN ('founder','director','super_admin')`)).map((x: any) => x.id);
      for (const id of owners) {
        const s = await this.ownerToday({ userId: id, permissions: ['*'], role: 'founder', email: '' } as any).catch(() => null); if (!s) continue;
        await this.notify.send([id], '🌇 आज का दिन', `हाज़िरी ${s.attendance.present}/${s.attendance.total} · छुट्टी ${s.attendance.on_leave} · late ${s.attendance.late}\nTasks: ${s.tasks.done_today} पूरे, ${s.tasks.overdue} देर से\nVisitors: ${s.visitors.n} · Meetings: ${s.meetings.length}\nख़र्च आज ₹${Number(s.money.expense_today).toLocaleString('en-IN')}`, 'digest');
      }
    }
    // birthdays: remind owners at 9 AM
    if (hm === '09:00' && once(`bday-${today}`)) {
      const b = await this.db.q(`SELECT e.first_name || ' ' || COALESCE(e.last_name,'') name, CASE WHEN to_char(e.date_of_birth,'MM-DD')=to_char($1::date,'MM-DD') THEN 'जन्मदिन 🎂' ELSE 'work anniversary 🎉' END k FROM employees e
        WHERE e.status <> 'exited' AND (to_char(e.date_of_birth,'MM-DD')=to_char($1::date,'MM-DD') OR (to_char(e.joining_date,'MM-DD')=to_char($1::date,'MM-DD') AND e.joining_date < $1::date))`, [today]);
      if (b.length) {
        const owners = (await this.db.q(`SELECT u.id FROM users u JOIN roles r ON r.id=u.role_id WHERE u.is_active AND r.key IN ('founder','director','admin','super_admin')`)).map((x: any) => x.id);
        await this.notify.send(owners, '🎉 आज के ख़ास दिन', b.map((x: any) => `${x.name} का ${x.k}`).join('\n'), 'celebration');
      }
    }
  }
}
