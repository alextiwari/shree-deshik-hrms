import { BadRequestException, Body, Controller, Get, Injectable, Logger, NotFoundException, OnModuleDestroy, OnModuleInit, Param, Post, Put, Query, Res } from '@nestjs/common';
import PDFDocument from 'pdfkit';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Db } from '../core/db';
import { Audit } from '../core/audit';
import { config } from '../core/config';
import { encrypt, decrypt } from '../core/crypto';
import { AuthUser, Perm, Public, User } from '../core/auth';
import { pick } from '../core/validate';
import { Calc, istDate } from './calc';
import { dailyRegister } from './attendance';

/**
 * Daily attendance report on WhatsApp (Super Admin → System Settings → WhatsApp report).
 * At each configured time the server builds a PDF (photo, name, ID, phone, punch time, site for Present / Absent / Leave / Late)
 * and sends it to every configured number through the official WhatsApp Business Cloud API (Meta), using an approved
 * template with a DOCUMENT header. Without API credentials the admin screen still offers one-tap manual sharing.
 */
const KEY = 'whatsapp_report';
const DEFAULTS = { enabled: false, recipients: [] as { name: string; phone: string }[], times: ['10:30', '19:00'], template_name: 'daily_attendance_report', template_lang: 'en', phone_number_id: '', api_version: 'v23.0', include_photos: true, has_token: false };

const sign = (date: string, exp: number) => crypto.createHmac('sha256', config.jwtSecret).update(`wa-report:${date}:${exp}`).digest('base64url').slice(0, 32);
const fmtT = (d: any) => d ? new Date(d).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kolkata' }) : '—';
const normPhone = (p: string) => { const d = String(p).replace(/\D/g, ''); return d.length === 10 ? '91' + d : d; };

@Injectable()
export class WhatsAppReport implements OnModuleInit, OnModuleDestroy {
  private timer: NodeJS.Timeout | null = null; private log = new Logger('WhatsAppReport');
  constructor(private db: Db, private calc: Calc) {}

  onModuleInit() { if (process.env.NODE_ENV !== 'test') this.timer = setInterval(() => this.tick().catch(e => this.log.warn(String(e))), 60_000); }
  onModuleDestroy() { if (this.timer) clearInterval(this.timer); }

  async config() {
    const row = await this.db.one('SELECT value FROM system_settings WHERE key=$1', [KEY]);
    const v = { ...DEFAULTS, ...(row?.value ?? {}) };
    return { ...v, has_token: !!v.access_token_enc, access_token_enc: undefined };
  }
  private async token() { const row = await this.db.one('SELECT value FROM system_settings WHERE key=$1', [KEY]); return row?.value?.access_token_enc ? decrypt(row.value.access_token_enc) : null; }

  /** Runs every minute: sends the report at each configured IST time, once per day per time. */
  async tick(now = new Date()) {
    const c = await this.config(); if (!c.enabled || !c.recipients?.length) return;
    const ist = new Date(now.getTime() + 330 * 60000); const hhmm = ist.toISOString().slice(11, 16); const date = ist.toISOString().slice(0, 10);
    if (!(c.times ?? []).includes(hhmm)) return;
    const done = await this.db.one(`SELECT 1 FROM whatsapp_report_log WHERE report_date=$1 AND slot=$2 LIMIT 1`, [date, hhmm]); if (done) return;
    await this.send(date, hhmm);
  }

  async summary(date: string) {
    const rows = await dailyRegister(this.db, this.calc, date);
    const present = rows.filter((r: any) => r.punch_in_at && !['on_leave', 'holiday', 'weekly_off'].includes(r.status));
    const absent = rows.filter((r: any) => !r.punch_in_at && !['on_leave', 'holiday', 'weekly_off', 'upcoming'].includes(r.status));
    const leave = rows.filter((r: any) => r.status === 'on_leave'); const off = rows.filter((r: any) => ['holiday', 'weekly_off'].includes(r.status));
    const late = rows.filter((r: any) => r.late_minutes > 0 && !r.late_waived);
    return { date, total: rows.length, present, absent, leave, off, late, rows };
  }

  /** Plain-text version (for manual WhatsApp sharing and the message body). */
  text(s: any, company = 'Shree Deshik Infra') {
    const line = (r: any, extra = '') => `• ${r.name.trim()} (${r.employee_code})${r.phone ? ' ' + r.phone : ''}${extra}`;
    const d = new Date(s.date + 'T00:00:00').toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
    return [`*${company} – Attendance ${d}*`, `Total ${s.total} · ✅ Present ${s.present.length} · ❌ Absent ${s.absent.length} · 🌴 Leave ${s.leave.length} · ⏰ Late ${s.late.length}`, '',
      `*✅ Present (${s.present.length})*`, ...s.present.map((r: any) => line(r, ` – in ${fmtT(r.punch_in_at)}${r.in_site_name || r.site ? ' @ ' + (r.in_site_name || r.site) : ''}${r.late_minutes > 0 ? ` (late ${r.late_minutes}m)` : ''}`)), '',
      `*❌ Absent (${s.absent.length})*`, ...s.absent.map((r: any) => line(r)), '',
      ...(s.leave.length ? [`*🌴 On leave (${s.leave.length})*`, ...s.leave.map((r: any) => line(r)), ''] : [])].join('\n').slice(0, 4000);
  }

  async pdf(date: string): Promise<Buffer> {
    const s = await this.summary(date); const c = await this.config();
    const brand = await this.db.one('SELECT b.*, f.stored_name, f.mime_type FROM branding b LEFT JOIN files f ON f.id=b.logo_file_id WHERE b.id=1');
    const files = new Map((await this.db.q(`SELECT id, stored_name, mime_type FROM files WHERE id = ANY($1::uuid[])`, [s.rows.flatMap((r: any) => [r.in_selfie_file_id, r.photo_file_id]).filter(Boolean)])).map((f: any) => [f.id, f]));
    const img = (id: string | null) => { const f: any = id && files.get(id); if (!f || !/image\/(png|jpeg)/.test(f.mime_type)) return null; const p = path.join(config.storageDir, f.stored_name); return fs.existsSync(p) ? p : null; };
    return new Promise((resolve, reject) => {
      const doc = new PDFDocument({ size: 'A4', margin: 36 }); const chunks: Buffer[] = [];
      doc.on('data', x => chunks.push(x)); doc.on('end', () => resolve(Buffer.concat(chunks))); doc.on('error', reject);
      const font = path.join(__dirname, '../../assets/DejaVuSans.ttf'), bold = path.join(__dirname, '../../assets/DejaVuSans-Bold.ttf');
      const hasFont = fs.existsSync(font); if (hasFont) { doc.registerFont('R', font); doc.registerFont('B', fs.existsSync(bold) ? bold : font); }
      const R = hasFont ? 'R' : 'Helvetica', B = hasFont ? 'B' : 'Helvetica-Bold'; const navy = '#14264B', orange = '#E06A37', W = doc.page.width;
      doc.rect(0, 0, W, 84).fill(navy);
      if (brand?.stored_name && /image\/(png|jpeg)/.test(brand.mime_type)) { try { doc.save(); doc.roundedRect(36, 14, 56, 56, 8).fill('#FFFFFF'); doc.restore(); doc.image(path.join(config.storageDir, brand.stored_name), 40, 18, { fit: [48, 48] }); } catch { /* logo optional */ } }
      doc.fillColor('#FFFFFF').font(B).fontSize(17).text(brand?.company_name ?? 'Shree Deshik Infra', 104, 22);
      doc.font(R).fontSize(10).fillColor('#F2C9B5').text(`Daily attendance report · ${new Date(date + 'T00:00:00').toLocaleDateString('en-IN', { weekday: 'long', day: '2-digit', month: 'long', year: 'numeric' })}`, 104, 46);
      let y = 100;
      const boxes: [string, number, string][] = [['Total', s.total, navy], ['Present', s.present.length, '#12A150'], ['Absent', s.absent.length, '#DC2626'], ['On leave', s.leave.length, '#2563EB'], ['Late', s.late.length, '#D97706']];
      const bw = (W - 72 - 4 * 8) / 5;
      boxes.forEach(([l, n, col], i) => { const x = 36 + i * (bw + 8); doc.roundedRect(x, y, bw, 52, 8).fill(col); doc.fillColor('#FFFFFF').font(B).fontSize(20).text(String(n), x, y + 7, { width: bw, align: 'center' }); doc.font(R).fontSize(9).text(l, x, y + 33, { width: bw, align: 'center' }); });
      y += 70;
      const section = (title: string, list: any[], col: string, detail: (r: any) => string) => {
        if (y > 760) { doc.addPage(); y = 40; }
        doc.fillColor(col).font(B).fontSize(12).text(`${title} (${list.length})`, 36, y); y += 18;
        if (!list.length) { doc.fillColor('#6B7689').font(R).fontSize(9.5).text('—', 36, y); y += 16; return; }
        for (const r of list) {
          if (y > 780) { doc.addPage(); y = 40; }
          const ph = c.include_photos ? img(r.in_selfie_file_id) ?? img(r.photo_file_id) : null;
          doc.save(); doc.roundedRect(36, y, 30, 30, 6).clip();
          if (ph) { try { doc.image(ph, 36, y, { cover: [30, 30] }); } catch { doc.rect(36, y, 30, 30).fill('#E6E9F0'); } } else { doc.rect(36, y, 30, 30).fill('#E6E9F0'); doc.fillColor(navy).font(B).fontSize(10).text(r.name.split(' ').filter(Boolean).map((w: string) => w[0]).slice(0, 2).join('').toUpperCase(), 36, y + 9, { width: 30, align: 'center' }); }
          doc.restore();
          doc.fillColor('#0F1A2E').font(B).fontSize(10).text(r.name.trim(), 74, y + 2, { width: 230 });
          doc.fillColor('#6B7689').font(R).fontSize(8.5).text(`${r.employee_code}${r.designation ? ' · ' + r.designation : ''}${r.phone ? ' · ' + r.phone : ''}`, 74, y + 16, { width: 250 });
          doc.fillColor('#0F1A2E').font(R).fontSize(9).text(detail(r), 330, y + 8, { width: W - 366, align: 'right' });
          y += 36; doc.moveTo(36, y - 3).lineTo(W - 36, y - 3).strokeColor('#EEF0F5').lineWidth(0.6).stroke();
        }
        y += 8;
      };
      section('Present', s.present, '#12A150', r => `In ${fmtT(r.punch_in_at)}${r.punch_out_at ? ' · Out ' + fmtT(r.punch_out_at) : ' · working'}${r.late_minutes > 0 ? ` · late ${r.late_minutes}m` : ''}${(r.in_site_name || r.site) ? '\n' + (r.in_site_name || r.site) : ''}${r.in_within_geofence === false ? ' (outside site)' : ''}`);
      section('Absent', s.absent, '#DC2626', r => `${r.department ?? ''}${r.site ? ' · ' + r.site : ''}`);
      section('On leave', s.leave, '#2563EB', r => `${r.department ?? ''}`);
      doc.fillColor('#6B7689').font(R).fontSize(8).text(`Generated ${new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })} IST · Shree Deshik Infra HRMS`, 36, 812, { width: W - 72, align: 'center' });
      doc.end();
    });
  }

  publicLink(date: string) { const exp = Math.floor(Date.now() / 1000) + 7 * 86400; const base = process.env.PUBLIC_BASE_URL || ''; return `${base}/api/public/attendance-report/${date}.pdf?exp=${exp}&sig=${sign(date, exp)}`; }
  verify(date: string, exp: number, sig: string) { return exp > Date.now() / 1000 && sig === sign(date, exp); }

  /** Send now to all recipients (or one). Returns per-number results; every attempt is logged. */
  async send(date: string, slot = 'manual', only?: string) {
    const c = await this.config(); const token = await this.token(); const s = await this.summary(date);
    const recips = (c.recipients ?? []).filter((r: any) => !only || normPhone(r.phone) === normPhone(only));
    const results: any[] = [];
    for (const r of recips) {
      let status = 'skipped', error: string | null = null, msgId: string | null = null;
      if (!token || !c.phone_number_id) { error = 'WhatsApp API not connected (add Phone number ID and access token)'; }
      else {
        try {
          const dLabel = new Date(date + 'T00:00:00').toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
          const body = { messaging_product: 'whatsapp', to: normPhone(r.phone), type: 'template', template: { name: c.template_name, language: { code: c.template_lang },
            components: [{ type: 'header', parameters: [{ type: 'document', document: { link: this.publicLink(date), filename: `Attendance-${date}.pdf` } }] },
              { type: 'body', parameters: [dLabel, s.present.length, s.absent.length, s.leave.length].map(v => ({ type: 'text', text: String(v) })) }] } };
          const res = await fetch(`https://graph.facebook.com/${c.api_version || 'v23.0'}/${c.phone_number_id}/messages`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
          const j: any = await res.json().catch(() => ({}));
          if (res.ok) { status = 'sent'; msgId = j?.messages?.[0]?.id ?? null; } else { status = 'failed'; error = j?.error?.message ?? `HTTP ${res.status}`; }
        } catch (e: any) { status = 'failed'; error = e.message; }
      }
      await this.db.q(`INSERT INTO whatsapp_report_log(report_date, slot, phone, recipient_name, status, error, message_id, present, absent, on_leave) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
        [date, slot, normPhone(r.phone), r.name ?? null, status, error, msgId, s.present.length, s.absent.length, s.leave.length]);
      results.push({ phone: normPhone(r.phone), name: r.name, status, error });
    }
    return { date, slot, results, present: s.present.length, absent: s.absent.length, on_leave: s.leave.length };
  }
}

@Controller()
export class WhatsAppController {
  constructor(private wa: WhatsAppReport, private db: Db, private audit: Audit) {}

  @Perm('settings.manage') @Get('whatsapp-report/settings') get() { return this.wa.config(); }

  @Perm('settings.manage') @Put('whatsapp-report/settings') async put(@Body() b: any, @User() me: AuthUser) {
    const d = pick(b, { enabled: 'bool', template_name: 'string', template_lang: 'string', phone_number_id: 'string', api_version: 'string', include_photos: 'bool', access_token: 'string' }, true);
    const recips = Array.isArray(b.recipients) ? b.recipients : undefined; const times = Array.isArray(b.times) ? b.times : undefined;
    if (recips) { if (recips.length > 10) throw new BadRequestException('Up to 10 numbers'); for (const r of recips) if (!/^\+?\d[\d\s-]{8,15}$/.test(String(r.phone ?? ''))) throw new BadRequestException(`Invalid WhatsApp number: ${r.phone}`); }
    if (times) for (const t of times) if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(String(t))) throw new BadRequestException(`Time must be HH:MM (24-hour): ${t}`);
    const row = await this.db.one('SELECT value FROM system_settings WHERE key=$1', ['whatsapp_report']); const cur = row?.value ?? {};
    const next: any = { ...cur };
    for (const k of ['enabled', 'template_name', 'template_lang', 'phone_number_id', 'api_version', 'include_photos'] as const) if (d[k] !== undefined) next[k] = d[k];
    if (recips) next.recipients = recips.map((r: any) => ({ name: String(r.name ?? '').slice(0, 60), phone: String(r.phone).trim() }));
    if (times) next.times = [...new Set(times.map(String))].sort();
    if (typeof b.access_token === 'string' && b.access_token.trim()) next.access_token_enc = encrypt(b.access_token.trim());
    if (b.access_token === null) delete next.access_token_enc;
    await this.db.q(`INSERT INTO system_settings(key, value, updated_by) VALUES ('whatsapp_report', $1, $2) ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value, updated_by=EXCLUDED.updated_by, updated_at=now()`, [JSON.stringify(next), me.userId]);
    await this.audit.log(me, 'update', 'system_settings', 'whatsapp_report', null, { ...next, access_token_enc: next.access_token_enc ? '***' : undefined });
    return this.wa.config();
  }

  @Perm('settings.manage') @Post('whatsapp-report/send-now') async sendNow(@Body() b: any, @User() me: AuthUser) {
    const date = typeof b?.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(b.date) ? b.date : istDate();
    const r = await this.wa.send(date, 'manual', b?.phone); await this.audit.log(me, 'whatsapp_report.send', 'system_settings', 'whatsapp_report', null, { date, results: r.results }); return r;
  }
  /** Text + per-number wa.me links, for one-tap manual sending when the API is not connected. */
  @Perm('attendance.read') @Get('whatsapp-report/preview') async preview(@Query('date') date: string) {
    date = /^\d{4}-\d{2}-\d{2}$/.test(date || '') ? date : istDate();
    const s = await this.wa.summary(date); const c = await this.wa.config(); const text = this.wa.text(s);
    return { date, text, pdf_link: this.wa.publicLink(date), counts: { total: s.total, present: s.present.length, absent: s.absent.length, on_leave: s.leave.length, late: s.late.length },
      share: (c.recipients ?? []).map((r: any) => ({ ...r, url: `https://wa.me/${normPhone(r.phone)}?text=${encodeURIComponent(text + '\n\nPDF with photos: ' + this.wa.publicLink(date))}` })) };
  }
  @Perm('settings.manage') @Get('whatsapp-report/log') log() { return this.db.q('SELECT * FROM whatsapp_report_log ORDER BY id DESC LIMIT 100'); }

  /** Signed, expiring link used by WhatsApp to fetch the PDF (no login possible on Meta's side). */
  @Public() @Get('public/attendance-report/:file') async publicPdf(@Param('file') file: string, @Query('exp') exp: string, @Query('sig') sig: string, @Res() res: any) {
    const m = /^(\d{4}-\d{2}-\d{2})\.pdf$/.exec(file || ''); if (!m || !this.wa.verify(m[1], Number(exp), String(sig || ''))) throw new NotFoundException();
    const buf = await this.wa.pdf(m[1]);
    res.setHeader('Content-Type', 'application/pdf'); res.setHeader('Content-Disposition', `inline; filename="Attendance-${m[1]}.pdf"`); res.setHeader('Cache-Control', 'private, max-age=300'); res.end(buf);
  }
  @Perm('attendance.read') @Get('whatsapp-report/pdf') async pdf(@Query('date') date: string, @Res() res: any) {
    date = /^\d{4}-\d{2}-\d{2}$/.test(date || '') ? date : istDate(); const buf = await this.wa.pdf(date);
    res.setHeader('Content-Type', 'application/pdf'); res.setHeader('Content-Disposition', `attachment; filename="Attendance-${date}.pdf"`); res.end(buf);
  }
}
