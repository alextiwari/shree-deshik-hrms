import { BadGatewayException, BadRequestException, Body, ConflictException, Controller, ForbiddenException, Get, Post, Query, Res, ServiceUnavailableException, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Files } from '../core/files';
import { Db } from '../core/db';
import { Audit } from '../core/audit';
import { AuthUser, User } from '../core/auth';
import { pick } from '../core/validate';
import { encrypt, decrypt } from '../core/crypto';
import { config } from '../core/config';
import { PtksRow, ptksMonths, ptksPdf } from '../core/ptks-pdf';

const KEY = 'ptks';
const LINK = /^https:\/\/script\.google\.com\/(?:a\/macros\/[\w.-]+|macros)\/s\/[\w-]{20,200}\/exec$/;
/** A sheet whose script has no BILL column keeps the bills as a short link at the end of the remarks (first 8 letters of each file id). */
const BILL_LINK = /\s*https?:\/\/\S*\/ptks-bill\/?\?f=([0-9a-f]{8}(?:,[0-9a-f]{8})*)(?![0-9a-f-])/;
type Row = PtksRow & { bills?: string[] };
type Book = { bill_column: boolean; rows: Row[]; zeros: string[]; names_in: string[]; names_out: string[]; types: string[] };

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
  constructor(private db: Db, private audit: Audit, private files: Files) {}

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
    const linked = r.rows.map((x: any) => ({ x, m: BILL_LINK.exec(String(x.remarks ?? '')) })).filter((y: any) => y.m);
    if (linked.length) { const ids = await this.billIds(linked.flatMap((y: any) => y.m[1].split(',')));
      for (const { x, m } of linked) { x.remarks = String(x.remarks).replace(m[0], '').trim(); if (!x.bills?.length) x.bills = m[1].split(',').map((s: string) => ids.get(s)).filter(Boolean); } }
    this.cache = { at: Date.now(), book: { bill_column: r.bill_photos === true, rows: r.rows, zeros: r.zeros ?? [], names_in: r.names_in ?? [], names_out: r.names_out ?? [], types: r.types ?? [] } };
    return this.cache.book;
  }

  private async billIds(short: string[]): Promise<Map<string, string>> {
    const rows = await this.db.q(`SELECT id::text id FROM files WHERE purpose='petty' AND left(id::text, 8) = ANY($1::text[])`, [[...new Set(short)]]);
    return new Map(rows.map((r: any) => [r.id.slice(0, 8), r.id]));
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
    return { total_in: round(tin), total_out: round(tout), balance: round(tin - tout), rows, names_in: b.names_in, names_out: b.names_out, types: b.types, bill_photos: true,
      months: ptksMonths(b.rows).reverse().map(({ rows: _, ...m }) => m) };
  }

  /** A4 PDF: one month, some months (2026-06,2026-07) or the whole book; every month on its own page. */
  @Get('print.pdf') async print(@User() me: AuthUser, @Res() res: any, @Query('months') months?: string) {
    adminOnly(me); const b = await this.book(true); const all = ptksMonths(b.rows); const want = !months || months === 'all' ? null : months.split(',');
    if (want?.some(m => !/^\d{4}-(0[1-9]|1[0-2])$/.test(m))) throw new BadRequestException('months must be all or YYYY-MM');
    const pick = want ? all.filter(m => want.includes(m.month)) : all; if (!pick.length) throw new BadRequestException('There is no entry in this month');
    const pdf = await ptksPdf('AYODHYA VILLA PETTY CASH', pick, b.zeros);
    res.setHeader('Content-Type', 'application/pdf'); res.setHeader('Content-Disposition', `inline; filename="Petty-Cash-${want ? want.join('_').slice(0, 60) : 'All'}.pdf"`); res.send(pdf);
  }

  /** Photo or PDF of a bill, before the entry is saved. The entry then carries its id; the sheet keeps the link in its BILL column or in the remarks. */
  @Post('bill') @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 10 << 20 } }))
  async bill(@UploadedFile() file: any, @User() me: AuthUser) { adminOnly(me); const f = await this.files.save(file, 'petty', null, me); return { id: f.id, mime_type: f.mime_type }; }

  /** The page behind the short link in the sheet asks which files these are. */
  @Get('bill/ids') async openBill(@User() me: AuthUser, @Query('f') f?: string) {
    adminOnly(me); const short = String(f ?? '').split(',').filter(x => /^[0-9a-f]{8}$/.test(x)).slice(0, 5); const ids = await this.billIds(short); return { ids: short.map(s => ids.get(s)).filter(Boolean) };
  }

  /** undefined = leave the bills as they are; [] = take them off. */
  private async bills(b: any, side: string): Promise<{ bills?: string[] }> {
    if (b?.bills === undefined || side !== 'OUT') return {};
    if (!Array.isArray(b.bills) || b.bills.length > 5 || b.bills.some((x: any) => typeof x !== 'string' || !/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(x))) throw new BadRequestException('bills: up to 5 uploaded bills');
    const n = await this.db.one(`SELECT count(*)::int n FROM files WHERE id = ANY($1::uuid[]) AND purpose='petty'`, [b.bills]);
    if (n.n !== new Set(b.bills).size) throw new BadRequestException('A bill photo is missing. Add it again');
    return { bills: b.bills };
  }

  private fields(b: any) {
    const d = pick(b, { id: { type: 'uuid', required: true }, side: { type: 'string', required: true, enum: ['IN', 'OUT'] }, date: { type: 'date', required: true }, name: { type: 'string', required: true, maxLen: 120 },
      amount: { type: 'money', required: true, min: 0.01, max: 1e9 }, type: { type: 'string', maxLen: 60 }, remarks: { type: 'string', maxLen: 300 }, allow_duplicate: 'bool' });
    // a text that starts like a formula would run inside the sheet
    for (const k of ['name', 'type', 'remarks']) if (d[k] && /^[=+\-@']/.test(d[k])) throw new BadRequestException(`${k} cannot start with ${d[k][0]}`);
    return d;
  }
  /** What the app showed: the sheet changes the line only when it still holds exactly this. */
  private old(b: any) { return pick(b?.old, { tab: { type: 'string', required: true, maxLen: 20 }, line: { type: 'int', required: true, min: 8 }, side: { type: 'string', required: true, enum: ['IN', 'OUT'] }, date: { type: 'date', required: true }, name: 'string', amount: { type: 'number', required: true } }); }
  /** No BILL column in the sheet: the bills travel in the remarks. */
  private async withBills<T extends { remarks?: string; bills?: string[] }>(d: T): Promise<T> {
    if (!d.bills?.length || (await this.book()).bill_column) return d;
    return { ...d, remarks: `${d.remarks ?? ''} ${(config.publicBaseUrl || 'https://sdihrms.com').replace(/\/+$/, '')}/ptks-bill/?f=${d.bills.map(x => x.slice(0, 8)).join(',')}`.trim() };
  }
  private async send(body: any) {
    const r = await this.call(body); this.cache = null;
    if (r?.code === 'DUPLICATE') throw new ConflictException({ message: `DUPLICATE: ${r.message}`, code: 'DUPLICATE' });
    if (!r?.ok) throw new BadRequestException(r?.message || 'The sheet was not changed');
    return { tab: r.tab, line: r.line };
  }

  @Post('entry') async add(@Body() b: any, @User() me: AuthUser) {
    adminOnly(me); const f = this.fields(b); const d = { ...f, ...(await this.bills(b, f.side)) }; const r = await this.send({ action: 'add', ...(await this.withBills(d)) });
    await this.audit.log(me, 'create', 'ptks_entry', f.id, null, { ...d, ...r }); return r;
  }
  @Post('entry/edit') async edit(@Body() b: any, @User() me: AuthUser) {
    adminOnly(me); const f = this.fields(b), old = this.old(b); const d: any = { ...f, ...(await this.bills(b, f.side)) };
    // bills not mentioned (an older app): they stay with the entry, also when its remarks are written again
    if (d.bills === undefined && f.side === 'OUT') { const now = (await this.book(true)).rows.find(x => x.tab === old.tab && x.line === old.line && x.side === old.side); if (now?.bills?.length) d.bills = now.bills; }
    const r = await this.send({ action: 'edit', ...(await this.withBills(d)), old });
    await this.audit.log(me, 'update', 'ptks_entry', f.id, old, { ...d, ...r }); return r;
  }
  @Post('entry/delete') async remove(@Body() b: any, @User() me: AuthUser) {
    adminOnly(me); const { id } = pick(b, { id: { type: 'uuid', required: true } }), old = this.old(b); const r = await this.send({ action: 'delete', id, old });
    await this.audit.log(me, 'delete', 'ptks_entry', id, old, null); return r;
  }
}
