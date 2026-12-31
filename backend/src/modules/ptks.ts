import { BadGatewayException, BadRequestException, Body, ConflictException, Controller, ForbiddenException, Get, Post, Query, ServiceUnavailableException } from '@nestjs/common';
import { Db } from '../core/db';
import { Audit } from '../core/audit';
import { AuthUser, User } from '../core/auth';
import { pick } from '../core/validate';
import { encrypt, decrypt } from '../core/crypto';

const KEY = 'ptks';
const LINK = /^https:\/\/script\.google\.com\/(?:a\/macros\/[\w.-]+|macros)\/s\/[\w-]{20,200}\/exec$/;
type Row = { date: string; side: 'IN' | 'OUT'; name: string; amount: number; type: string; remarks: string };
type Book = { rows: Row[]; names_in: string[]; names_out: string[]; types: string[] };

const adminOnly = (u: AuthUser) => { if (![u.role, ...(u.extraRoles ?? [])].some(r => r === 'admin' || r === 'super_admin')) throw new ForbiddenException('PTKS is only for Admin and Super Admin'); };
/**
 * PTKS – petty cash book (mobile app). The Google Sheet is the only book: the app reads it and adds lines to it through the
 * Apps Script inside that sheet, so an entry made in the sheet and one made in the app are always the same data.
 * Only Admin and Super Admin: it goes by the role, not by a right, so it cannot be given to anybody else.
 * The script link and its key are stored here (key encrypted); phones never get them.
 */
@Controller('ptks')
export class PtksController {
  private cache: { at: number; book: Book } | null = null;
  constructor(private db: Db, private audit: Audit) {}

  private async settings() { return (await this.db.one('SELECT value FROM system_settings WHERE key=$1', [KEY]))?.value ?? {}; }

  private async call(body: any, link?: { url: string; key: string }): Promise<any> {
    if (!link) { const s = await this.settings(); const key = decrypt(s.key_enc); if (!s.url || !key) throw new ServiceUnavailableException('PTKS is not connected to the Google Sheet yet'); link = { url: s.url, key }; }
    // Tests replace Google with a local server; the path stays the same.
    const url = process.env.PTKS_SCRIPT_BASE ? process.env.PTKS_SCRIPT_BASE + new URL(link.url).pathname : link.url;
    let txt = '';
    try { const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...body, key: link.key }), signal: AbortSignal.timeout(25000) }); txt = await r.text(); }
    catch { throw new BadGatewayException('The Google Sheet did not answer. Check in the list before adding the entry again'); }
    try { return JSON.parse(txt); }
    catch { throw new BadGatewayException('The Google Sheet link did not give a proper answer. In Deploy, "Who has access" must be "Anyone"'); }
  }

  private async book(fresh = false): Promise<Book> {
    if (!fresh && this.cache && Date.now() - this.cache.at < 30000) return this.cache.book;
    const r = await this.call({ action: 'list' });
    if (!r?.ok || !Array.isArray(r.rows)) throw new BadGatewayException(r?.message || 'The Google Sheet could not be read');
    this.cache = { at: Date.now(), book: { rows: r.rows, names_in: r.names_in ?? [], names_out: r.names_out ?? [], types: r.types ?? [] } };
    return this.cache.book;
  }

  @Get('settings') async getSettings(@User() me: AuthUser) { adminOnly(me); const s = await this.settings(); return { connected: !!(s.url && s.key_enc), url: s.url ?? null, sheet: s.sheet ?? null }; }

  /** Saved only after the sheet has answered with this link and key. */
  @Post('settings') async saveSettings(@Body() b: any, @User() me: AuthUser) {
    adminOnly(me);
    const d = pick(b, { url: { type: 'string', required: true }, key: { type: 'string', required: true, maxLen: 200 } });
    if (!LINK.test(d.url)) throw new BadRequestException('Paste the Web app link. It starts with https://script.google.com/macros/s/ and ends with /exec');
    const r = await this.call({ action: 'ping' }, { url: d.url, key: d.key });
    if (!r?.ok) throw new BadRequestException(r?.message || 'The Google Sheet did not accept this key');
    const before = await this.settings();
    await this.db.q('INSERT INTO system_settings(key, value) VALUES ($1,$2) ON CONFLICT (key) DO UPDATE SET value=$2', [KEY, { url: d.url, key_enc: encrypt(d.key), sheet: r.name ?? null }]);
    await this.audit.log(me, 'update', 'ptks_settings', null, { url: before.url }, { url: d.url }); this.cache = null;
    return this.getSettings(me);
  }

  /** Whole book, newest first, with the totals. balance < 0 = more was spent than received. */
  @Get() async list(@User() me: AuthUser, @Query('fresh') fresh?: string) {
    adminOnly(me);
    const b = await this.book(fresh === '1'); let tin = 0, tout = 0;
    for (const r of b.rows) { if (r.side === 'IN') tin += r.amount; else tout += r.amount; }
    const rows = b.rows.map((r, i) => ({ r, i })).sort((x, y) => (x.r.date < y.r.date ? 1 : x.r.date > y.r.date ? -1 : y.i - x.i)).map(x => x.r);
    const round = (n: number) => Math.round(n * 100) / 100;
    return { total_in: round(tin), total_out: round(tout), balance: round(tin - tout), rows, names_in: b.names_in, names_out: b.names_out, types: b.types };
  }

  @Post('entry') async add(@Body() b: any, @User() me: AuthUser) {
    adminOnly(me);
    const d = pick(b, { id: { type: 'uuid', required: true }, side: { type: 'string', required: true, enum: ['IN', 'OUT'] }, date: { type: 'date', required: true }, name: { type: 'string', required: true, maxLen: 120 },
      amount: { type: 'money', required: true, min: 0.01, max: 1e9 }, type: { type: 'string', maxLen: 60 }, remarks: { type: 'string', maxLen: 300 }, allow_duplicate: 'bool' });
    // a text that starts like a formula would run inside the sheet
    for (const k of ['name', 'type', 'remarks']) if (d[k] && /^[=+\-@']/.test(d[k])) throw new BadRequestException(`${k} cannot start with ${d[k][0]}`);
    const r = await this.call({ action: 'add', ...d });
    if (r?.code === 'DUPLICATE') throw new ConflictException({ message: `DUPLICATE: ${r.message}`, code: 'DUPLICATE' });
    if (!r?.ok) throw new BadRequestException(r?.message || 'The entry was not added');
    this.cache = null;
    await this.audit.log(me, 'create', 'ptks_entry', d.id, null, { side: d.side, date: d.date, name: d.name, amount: d.amount, type: d.type, remarks: d.remarks, tab: r.tab, line: r.line });
    return { tab: r.tab, line: r.line };
  }
}
