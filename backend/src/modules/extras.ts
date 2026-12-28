import { BadRequestException, Body, Controller, ForbiddenException, Get, Injectable, Logger, NotFoundException, OnModuleDestroy, OnModuleInit, Param, Post, Query, Res } from '@nestjs/common';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import bcrypt from 'bcryptjs';
import { Db } from '../core/db';
import { Audit } from '../core/audit';
import { Notify } from '../core/notify';
import { config } from '../core/config';
import { encrypt, decrypt } from '../core/crypto';
import { AuthUser, Perm, Public, User, can } from '../core/auth';
import { idParam, pick } from '../core/validate';
import { istDate } from './calc';
import { CrmCore } from './crm';
import { phone10 } from './crm-lib';

/**
 * Free extras:
 *  • Site-visit QR: a poster at the site; the visitor scans, types name + mobile → lead found or created, visit marked "arrived", sales person alerted.
 *  • Daily jobs: owner's 7 pm summary, materials below minimum → purchase request, 1st of month site photos to buyers.
 *  • Two-step login with an authenticator app (Google Authenticator, Microsoft Authenticator …) – no SMS needed.
 *  • Backups: list / download the nightly backups (Super Admin) and their check result.
 */
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const b32enc = (b: Buffer) => { let bits = 0, v = 0, out = ''; for (const x of b) { v = (v << 8) | x; bits += 8; while (bits >= 5) { out += B32[(v >>> (bits - 5)) & 31]; bits -= 5; } } if (bits > 0) out += B32[(v << (5 - bits)) & 31]; return out; };
const b32dec = (s: string) => { let bits = 0, v = 0; const out: number[] = []; for (const ch of s.replace(/=+$/, '').toUpperCase()) { const i = B32.indexOf(ch); if (i < 0) continue; v = (v << 5) | i; bits += 5; if (bits >= 8) { out.push((v >>> (bits - 8)) & 255); bits -= 8; } } return Buffer.from(out); };
function totp(secret: string, step: number) {
  const msg = Buffer.alloc(8); msg.writeBigUInt64BE(BigInt(step)); const h = crypto.createHmac('sha1', b32dec(secret)).update(msg).digest();
  const o = h[h.length - 1] & 15; return String(((h.readUInt32BE(o) & 0x7fffffff) % 1_000_000)).padStart(6, '0');
}
export function totpOk(secret: string, code: string) { const c = String(code ?? '').replace(/\D/g, ''); if (c.length !== 6) return false; const s = Math.floor(Date.now() / 30000); return [-1, 0, 1].some(d => crypto.timingSafeEqual(Buffer.from(totp(secret, s + d)), Buffer.from(c))); }
const bosses = (db: Db) => db.q(`SELECT u.id FROM users u JOIN roles r ON r.id=u.role_id WHERE u.is_active AND r.key = ANY('{super_admin,admin,founder,director}'::text[])`).then(r => r.map((x: any) => x.id as number));
const L = (v: number) => v >= 1e7 ? `₹${(v / 1e7).toFixed(2)} Cr` : v >= 1e5 ? `₹${(v / 1e5).toFixed(1)} L` : `₹${Math.round(v).toLocaleString('en-IN')}`;

@Injectable()
export class ExtrasDaily implements OnModuleInit, OnModuleDestroy {
  private log = new Logger('Extras'); private timer: any;
  constructor(private db: Db, private notify: Notify) {}
  onModuleInit() { if (process.env.NODE_ENV !== 'test') this.timer = setInterval(() => this.tick().catch(e => this.log.warn(String(e))), 5 * 60000); }
  onModuleDestroy() { clearInterval(this.timer); }
  private async once(key: string, fn: () => Promise<any>) {
    const d = istDate(); const r = await this.db.one(`INSERT INTO job_runs(key, last_run) VALUES ($1,$2) ON CONFLICT (key) DO UPDATE SET last_run=EXCLUDED.last_run WHERE job_runs.last_run IS DISTINCT FROM EXCLUDED.last_run RETURNING key`, [key, d]);
    if (r) { const info = await fn(); await this.db.q('UPDATE job_runs SET info=$2 WHERE key=$1', [key, JSON.stringify(info ?? {})]); return info; } return null;
  }
  async tick() {
    const now = new Date(Date.now() + 330 * 60000); const hh = now.getUTCHours(), day = now.getUTCDate();
    if (hh >= 19) await this.once('owner_summary', () => this.ownerSummary());
    if (hh >= 9) await this.once('material_reorder', () => this.materialReorder());
    if (day === 1 && hh >= 11) await this.once('buyer_photos', () => this.buyerPhotos());
  }
  /** 7 pm: today's numbers to the owners (in the app; WhatsApp too once a WhatsApp number is connected). */
  async ownerSummary() {
    const d = istDate();
    const s = await this.db.one(`SELECT
      (SELECT count(*)::int FROM crm_bookings WHERE booked_on=$1 AND status='active') bookings, (SELECT COALESCE(sum(price-discount),0)::float FROM crm_bookings WHERE booked_on=$1 AND status='active') value,
      (SELECT COALESCE(sum(amount),0)::float FROM crm_receipts WHERE paid_on=$1 AND verified_at IS NOT NULL) collected, (SELECT count(*)::int FROM crm_leads WHERE (created_at AT TIME ZONE 'Asia/Kolkata')::date=$1) leads,
      (SELECT count(*)::int FROM crm_visits WHERE (visit_at AT TIME ZONE 'Asia/Kolkata')::date=$1 AND status <> 'scheduled') visits,
      (SELECT count(*)::int FROM employees WHERE status='active') staff, (SELECT count(DISTINCT employee_id)::int FROM attendance WHERE work_date=$1 AND punch_in_at IS NOT NULL) present,
      (SELECT count(*)::int FROM attendance WHERE work_date=$1 AND late_minutes > 0) late, (SELECT count(*)::int FROM approval_tasks WHERE status='pending') approvals,
      (SELECT COALESCE(sum(amount + gst_amount),0)::float FROM supplier_bills WHERE bill_date=$1) purchases`, [d]);
    const cl = await this.db.one(`SELECT count(*)::int total, count(*) FILTER (WHERE status IN ('submitted','approved'))::int done, count(*) FILTER (WHERE status='open')::int open, count(*) FILTER (WHERE status='returned')::int returned, COALESCE(sum(issues),0)::int issues FROM checklist_runs WHERE run_date=$1`, [d]);
    const text = `Booking ${s.bookings} (${L(s.value)}) · वसूली ${L(s.collected)} · नए lead ${s.leads} · site visit ${s.visits} · हाज़िर ${s.present}/${s.staff} (late ${s.late}) · खरीद ${L(s.purchases)} · pending approvals ${s.approvals}` + (cl.total ? ` · checklist ${cl.done}/${cl.total} (issue ${cl.issues}, baaki ${cl.open + cl.returned})` : '');
    await this.notify.send(await bosses(this.db), `📊 आज का हिसाब – ${d}`, text, 'summary'); return { ...s, checklists: cl };
  }
  /** Stock below the minimum at a site → a material request for the purchase team (one per site + material, not repeated within 3 days). */
  async materialReorder() {
    const low = await this.db.q(`SELECT ms.site_id, ms.material_id, ms.qty::float qty, m.min_stock::float min, m.name, m.unit, s.name site FROM material_stock ms JOIN materials m ON m.id=ms.material_id JOIN sites s ON s.id=ms.site_id
      WHERE m.is_active AND m.min_stock > 0 AND ms.qty < m.min_stock AND s.is_active`);
    let made = 0; const lines: string[] = [];
    for (const x of low) {
      const recent = await this.db.one(`SELECT 1 FROM material_requests WHERE site_id=$1 AND status IN ('pending','approved','ordered','sent') AND created_at > now() - interval '3 days' AND items @> $2::jsonb`, [x.site_id, JSON.stringify([{ material_id: x.material_id }])]);
      if (recent) continue;
      const qty = Math.max(1, Math.round((x.min * 2 - Math.max(0, x.qty)) * 100) / 100);
      const n = (await this.db.one('SELECT count(*)::int + 1 n FROM material_requests')).n;
      await this.db.q(`INSERT INTO material_requests(req_no, site_id, requested_by, items, note) VALUES ($1,$2,NULL,$3,$4)`, [`MR-${String(n).padStart(4, '0')}-A`, x.site_id, JSON.stringify([{ material_id: x.material_id, qty }]), `Auto: stock ${x.qty} ${x.unit} is below minimum ${x.min}`]);
      made++; lines.push(`${x.site}: ${x.name} ${qty} ${x.unit}`);
    }
    if (made) { const pur = (await this.db.q(`SELECT u.id FROM users u JOIN roles r ON r.id=u.role_id WHERE u.is_active AND ('purchase.manage' = ANY(r.permissions) OR 'materials.manage' = ANY(r.permissions) OR r.key IN ('super_admin','admin'))`)).map((r: any) => r.id);
      await this.notify.send(pur, `📦 ${made} material माँग (stock कम)`, lines.slice(0, 8).join(' · '), 'material'); }
    return { made };
  }
  /** 1st of the month: latest site photo + progress to every buyer of each project (shown in the buyer app). */
  async buyerPhotos() {
    const ps = await this.db.q(`SELECT p.id, p.name, p.progress_pct, (SELECT d.photo_ids[1] FROM con_dpr d WHERE d.project_id=p.id AND cardinality(d.photo_ids) > 0 AND d.report_date > CURRENT_DATE - 31 ORDER BY d.report_date DESC, d.id DESC LIMIT 1) photo
      FROM projects p WHERE p.archived_at IS NULL AND p.for_sale`);
    let sent = 0;
    for (const p of ps.filter((x: any) => x.photo)) {
      const month = new Date(Date.now() + 330 * 60000 - 2 * 864e5).toLocaleString('en-IN', { month: 'long', year: 'numeric' });
      await this.db.q('INSERT INTO crm_project_updates(project_id, text, photo_file_id) VALUES ($1,$2,$3)', [p.id, `${month} – construction ${p.progress_pct}% complete. Latest site photo.`, p.photo]);
      const buyers = (await this.db.q(`SELECT DISTINCT u.id FROM users u JOIN roles r ON r.id=u.role_id AND r.key='customer' JOIN crm_bookings b ON right(regexp_replace(b.phone,'\\D','','g'),10)=u.login_phone JOIN crm_units x ON x.id=b.unit_id WHERE u.is_active AND b.status='active' AND x.project_id=$1`, [p.id])).map((r: any) => r.id);
      if (buyers.length) await this.notify.send(buyers, `🏗️ ${p.name}: ${p.progress_pct}% काम पूरा`, 'आपके घर की नई photo app में देखें।', 'crm'); sent += buyers.length;
    }
    return { projects: ps.length, sent };
  }
}

@Controller()
export class ExtrasController {
  constructor(private db: Db, private audit: Audit, private notify: Notify, private core: CrmCore, private daily: ExtrasDaily) {}

  // ---------------------------------------------------------------- site visit QR
  @Post('crm/projects/:id/visit-qr') async qr(@Param('id') id: string, @Body() b: any, @User() u: AuthUser) {
    if (!can(u, 'crm.leads.all') && !can(u, 'crm.inventory.manage')) throw new ForbiddenException();
    const p = await this.db.one('SELECT id, name, visit_qr_token FROM projects WHERE id=$1', [idParam(id)]); if (!p) throw new NotFoundException('Project not found');
    let t = p.visit_qr_token; if (!t || b?.renew) { t = crypto.randomBytes(9).toString('base64url'); await this.db.q('UPDATE projects SET visit_qr_token=$2 WHERE id=$1', [p.id, t]); }
    return { project: p.name, url: `${config.publicBaseUrl || ''}/visit/?p=${p.id}&t=${t}` };
  }
  private async qrProject(id: any, t: any) { const p = await this.db.one('SELECT id, name, location, logo_file_id, visit_qr_token FROM projects WHERE id=$1', [Number(id)]); if (!p || !p.visit_qr_token || String(t) !== p.visit_qr_token) throw new NotFoundException('This QR is not valid any more'); return p; }
  @Public() @Get('public/visit/:id') async qrInfo(@Param('id') id: string, @Query('t') t: string) { const p = await this.qrProject(id, t); return { name: p.name, location: p.location, logo_file_id: p.logo_file_id }; }
  @Public() @Post('public/visit/:id') async qrCheckin(@Param('id') id: string, @Body() b: any) {
    const d = pick(b, { t: { type: 'string', required: true }, name: { type: 'string', required: true, max: 80 }, phone: { type: 'string', required: true }, people: { type: 'int', min: 1, max: 30 }, note: { type: 'text', max: 300 } });
    const p = await this.qrProject(id, d.t); const p10 = phone10(d.phone); if (p10.length !== 10) throw new BadRequestException('Enter a 10-digit mobile number');
    if (await this.db.one(`SELECT 1 FROM crm_qr_checkins WHERE project_id=$1 AND phone=$2 AND created_at > now() - interval '2 hours'`, [p.id, p10])) return { ok: true, again: true, message: 'Welcome! Our team already knows you are here.' };
    const { lead } = await this.core.capture({ name: d.name, phone: p10, source: 'Walk-in', project_id: p.id, note: 'Scanned the site QR', quiet_duplicate: true } as any);
    const v = await this.db.one(`INSERT INTO crm_visits(lead_id, project_id, by_user, visit_at, status, remark, checkin_at) VALUES ($1,$2,$3,now(),'scheduled',$4,now()) RETURNING id`, [lead.id, p.id, lead.owner_user_id ?? null, `Arrived at site (QR)${d.people ? ` · ${d.people} people` : ''}${d.note ? ` · ${d.note}` : ''}`]);
    await this.db.q(`INSERT INTO crm_activities(lead_id, kind, text) VALUES ($1,'visit',$2)`, [lead.id, `Arrived at ${p.name} – scanned the site QR`]).catch(() => null);
    await this.db.q('INSERT INTO crm_qr_checkins(project_id, name, phone, lead_id, visit_id, people, note) VALUES ($1,$2,$3,$4,$5,$6,$7)', [p.id, d.name, p10, lead.id, v.id, d.people ?? null, d.note ?? null]);
    const to = [lead.owner_user_id, ...(await this.core.managers())].filter(Boolean) as number[];
    await this.notify.send([...new Set(to)], `🚶 ${d.name} site पर पहुँचे`, `${p.name} · ${p10}${d.people ? ` · ${d.people} लोग` : ''} – अभी मिलें`, 'crm', { type: 'crm_lead', id: lead.id });
    return { ok: true, message: `Welcome to ${p.name}! Our sales team is coming to meet you.` };
  }

  // ---------------------------------------------------------------- daily jobs (manual run for admins / tests)
  @Perm('settings.manage') @Post('admin/jobs/:key') async runJob(@Param('key') key: string) {
    if (key === 'owner_summary') return this.daily.ownerSummary(); if (key === 'material_reorder') return this.daily.materialReorder(); if (key === 'buyer_photos') return this.daily.buyerPhotos();
    throw new NotFoundException('Unknown job');
  }

  // ---------------------------------------------------------------- two-step login (authenticator app)
  @Get('auth/2fa') async tfa(@User() u: AuthUser) { const r = await this.db.one('SELECT totp_enabled FROM users WHERE id=$1', [u.userId]); return { enabled: !!r?.totp_enabled }; }
  @Post('auth/2fa/setup') async tfaSetup(@User() u: AuthUser) {
    const r = await this.db.one('SELECT email, totp_enabled FROM users WHERE id=$1', [u.userId]); if (r?.totp_enabled) throw new BadRequestException('Two-step login is already on');
    const secret = b32enc(crypto.randomBytes(20)); await this.db.q('UPDATE users SET totp_secret=$2 WHERE id=$1', [u.userId, encrypt(secret)]);
    return { secret, otpauth: `otpauth://totp/${encodeURIComponent('SDI HRMS:' + r.email)}?secret=${secret}&issuer=${encodeURIComponent('SDI HRMS')}&digits=6&period=30` };
  }
  @Post('auth/2fa/enable') async tfaEnable(@Body() b: any, @User() u: AuthUser) {
    const d = pick(b, { code: { type: 'string', required: true } }); const r = await this.db.one('SELECT totp_secret FROM users WHERE id=$1', [u.userId]); const sec = decrypt(r?.totp_secret);
    if (!sec) throw new BadRequestException('Start the setup first'); if (!totpOk(sec, d.code)) throw new BadRequestException('Code is wrong – check the phone time is correct and try the new code');
    await this.db.q('UPDATE users SET totp_enabled=true WHERE id=$1', [u.userId]); await this.audit.log(u, 'auth.2fa.on', 'users', u.userId); return { enabled: true };
  }
  @Post('auth/2fa/disable') async tfaDisable(@Body() b: any, @User() u: AuthUser) {
    const d = pick(b, { code: { type: 'string', required: true }, password: { type: 'string', required: true } }); const r = await this.db.one('SELECT totp_secret, password_hash FROM users WHERE id=$1', [u.userId]);
    if (!(await bcrypt.compare(d.password, r.password_hash))) throw new BadRequestException('Password is wrong'); const sec = decrypt(r.totp_secret); if (!sec || !totpOk(sec, d.code)) throw new BadRequestException('Code is wrong');
    await this.db.q('UPDATE users SET totp_enabled=false, totp_secret=NULL WHERE id=$1', [u.userId]); await this.audit.log(u, 'auth.2fa.off', 'users', u.userId); return { enabled: false };
  }
  /** Phone lost: an admin switches the person's two-step login off (they set it up again). */
  @Perm('roles.manage') @Post('users/:id/2fa/reset') async tfaReset(@Param('id') id: string, @User() u: AuthUser) {
    await this.db.q('UPDATE users SET totp_enabled=false, totp_secret=NULL WHERE id=$1', [idParam(id)]); await this.audit.log(u, 'auth.2fa.reset', 'users', idParam(id)); return { ok: true };
  }

  // ---------------------------------------------------------------- backups (nightly dumps written by the backup container)
  private dir() { return process.env.BACKUP_DIR || '/backups'; }
  private async superAdmin(u: AuthUser) { const r = await this.db.one('SELECT r.key FROM users us JOIN roles r ON r.id=us.role_id WHERE us.id=$1', [u.userId]); if (!['super_admin', 'admin'].includes(r?.key)) throw new ForbiddenException('Only the Super Admin or Admin can see backups'); }
  @Get('admin/backups') async backups(@User() u: AuthUser) {
    await this.superAdmin(u); const dir = this.dir(); if (!fs.existsSync(dir)) return { available: false, files: [], status: null };
    const files = fs.readdirSync(dir).filter(f => /^(hrms|storage)-\d{8}-\d{6}\.(dump|tar\.gz)$/.test(f)).map(f => { const st = fs.statSync(path.join(dir, f)); return { name: f, size: st.size, at: st.mtime }; }).sort((a, b) => +b.at - +a.at);
    let status: any = null; try { status = JSON.parse(fs.readFileSync(path.join(dir, 'status.json'), 'utf8')); } catch { /* none yet */ }
    let offsite: any = null; try { offsite = JSON.parse(fs.readFileSync(path.join(dir, 'offsite.json'), 'utf8')); } catch { /* off-site copy not set up */ }
    return { available: true, files, status, offsite };
  }
  @Get('admin/backups/:name') async backupFile(@Param('name') name: string, @User() u: AuthUser, @Res() res: any) {
    await this.superAdmin(u); if (!/^(hrms|storage)-\d{8}-\d{6}\.(dump|tar\.gz)$/.test(name)) throw new BadRequestException('Bad name');
    const f = path.join(this.dir(), name); if (!fs.existsSync(f)) throw new NotFoundException('Backup not found');
    await this.audit.log(u, 'backup.download', 'backups', null, null, { name });
    res.setHeader('Content-Type', 'application/octet-stream'); res.setHeader('Content-Disposition', `attachment; filename="${name}"`); fs.createReadStream(f).pipe(res);
  }
}
