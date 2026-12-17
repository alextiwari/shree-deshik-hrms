import { BadRequestException, Body, Controller, Delete, ForbiddenException, Get, Injectable, NotFoundException, Param, Post, Query, Req } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { Db } from '../core/db';
import { Audit } from '../core/audit';
import { AuthUser, User } from '../core/auth';
import { config } from '../core/config';
import { idParam, pick } from '../core/validate';

/**
 * Central approval for everything Shree wants to CHANGE.
 *  1. Shree prepares the change (method + path + body) and shows a preview; it is stored here as a pending request,
 *     bound to the logged-in person, with a hash of the exact body, valid for 10 minutes.
 *  2. Only that person can approve it, only once (pending → executing is one atomic UPDATE), never after it expired.
 *  3. On approval the server calls its own normal API with the SAME person's login, so every right, rule and
 *     approval chain of that API is checked again at the moment of execution. Shree cannot do more than the person could.
 *  4. Result (or error) is stored and written to the audit log. Shree never writes to the database by itself.
 */
const TTL_MIN = 10;
// Shree may only prepare calls to these API areas (extra guard on top of the normal rights of each API).
const ALLOWED = [/^\/me\/[a-z0-9-]+(\/\d+\/cancel)?$/, /^\/approvals\/\d+\/decide$/, /^\/tasks$/, /^\/meetings$/, /^\/material-requests$/];
const BLOCKED = [/^\/(auth|roles|users|permission|settings|system|backups|sales-reset|assistant)/, /\.\./];
// key order independent (the database stores JSON with its own key order)
const canon = (v: any): any => Array.isArray(v) ? v.map(canon) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).filter(k => v[k] !== undefined).sort().map(k => [k, canon(v[k])])) : v;
const hash = (m: string, p: string, b: any) => createHash('sha256').update(`${m} ${p} ${JSON.stringify(canon(b ?? {}))}`).digest('hex');

@Injectable()
export class ShreeApprovals {
  constructor(private db: Db, private audit: Audit) {}
  allowed(path: string) { return !BLOCKED.some(r => r.test(path)) && ALLOWED.some(r => r.test(path)); }
  /** Store a prepared change; returns the id the client approves with. */
  async prepare(u: AuthUser, conversationId: number | null, intent: string, summary: string, c: { method: string; path: string; body?: any; success?: string }) {
    const method = String(c.method || 'POST').toUpperCase(); if (!['POST', 'PATCH', 'PUT'].includes(method) || !this.allowed(c.path)) return null;
    const r = await this.db.one(`INSERT INTO ai_action_requests(user_id, conversation_id, intent, method, path, body, body_hash, summary, success_text, expires_at)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9, now() + interval '${TTL_MIN} minutes') RETURNING id, expires_at`, [u.userId, conversationId, intent, method, c.path, c.body ?? {}, hash(method, c.path, c.body), summary.slice(0, 2000), c.success ?? null]);
    return { action_id: r.id as string, expires_at: r.expires_at };
  }
  async approve(id: string, u: AuthUser, authHeader: string) {
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw new BadRequestException('Invalid id');
    const a = await this.db.one('SELECT * FROM ai_action_requests WHERE id=$1', [id]);
    if (!a) throw new NotFoundException('Request not found');
    if (a.user_id !== u.userId) throw new ForbiddenException('Only the person who asked Shree can approve this');
    if (a.status !== 'pending') throw new BadRequestException(a.status === 'done' ? 'Already done – not repeated' : `This request is ${a.status}`);
    if (new Date(a.expires_at).getTime() < Date.now()) { await this.db.q(`UPDATE ai_action_requests SET status='expired' WHERE id=$1 AND status='pending'`, [id]); throw new BadRequestException('This request has expired – please ask Shree again'); }
    if (hash(a.method, a.path, a.body) !== a.body_hash || !this.allowed(a.path)) throw new ForbiddenException('Request was changed – not executed');
    // one execution only (also against double clicks / replays)
    const lock = await this.db.one(`UPDATE ai_action_requests SET status='executing', decided_at=now() WHERE id=$1 AND status='pending' AND expires_at > now() RETURNING id`, [id]);
    if (!lock) throw new BadRequestException('Already being done');
    let status = 'done', result: any = null, error: string | null = null;
    try {
      const r = await fetch(`http://127.0.0.1:${config.port}/api${a.path}`, { method: a.method, headers: { 'Content-Type': 'application/json', Authorization: authHeader, 'X-Via': 'shree' }, body: JSON.stringify(a.body ?? {}) });
      result = await r.json().catch(() => null);
      if (!r.ok) { status = 'failed'; const m = result?.message; error = (Array.isArray(m) ? m.join(', ') : m) || `Error ${r.status}`; if (Array.isArray(result?.errors)) error += ': ' + result.errors.join(', '); }
    } catch (e: any) { status = 'failed'; error = e?.message ?? String(e); }
    await this.db.q(`UPDATE ai_action_requests SET status=$2, result=$3, error=$4, finished_at=now() WHERE id=$1`, [id, status, result, error]);
    await this.audit.log(u, status === 'done' ? 'shree.action.done' : 'shree.action.failed', 'ai_action_requests', id, null, { intent: a.intent, method: a.method, path: a.path, body: a.body, error });
    return { ok: status === 'done', status, error, result, success: a.success_text };
  }
  async cancel(id: string, u: AuthUser) {
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw new BadRequestException('Invalid id');
    const r = await this.db.one(`UPDATE ai_action_requests SET status='cancelled', decided_at=now() WHERE id=$1 AND user_id=$2 AND status='pending' RETURNING id`, [id, u.userId]);
    if (!r) throw new BadRequestException('Nothing to cancel');
    await this.audit.log(u, 'shree.action.cancelled', 'ai_action_requests', id);
    return { ok: true };
  }
}

/** Saved Shree chats – each person sees only their own. */
@Injectable()
export class ShreeChats {
  constructor(private db: Db) {}
  async open(u: AuthUser, id: number | null | undefined, firstText: string) {
    if (id) { const c = await this.db.one('SELECT * FROM ai_conversations WHERE id=$1 AND user_id=$2', [id, u.userId]); if (c) return c; }
    return this.db.one(`INSERT INTO ai_conversations(user_id, title) VALUES ($1,$2) RETURNING *`, [u.userId, firstText.replace(/\s+/g, ' ').slice(0, 60) || 'New chat']);
  }
  async add(convId: number, role: 'user' | 'shree', text: string, intent?: string | null, meta?: any) {
    await this.db.q('INSERT INTO ai_messages(conversation_id, role, text, intent, meta) VALUES ($1,$2,$3,$4,$5)', [convId, role, text.slice(0, 4000), intent ?? null, meta ?? null]);
    await this.db.q('UPDATE ai_conversations SET updated_at=now() WHERE id=$1', [convId]);
  }
  async setContext(convId: number, ctx: any) { await this.db.q(`UPDATE ai_conversations SET context = context || $2::jsonb WHERE id=$1`, [convId, JSON.stringify(ctx)]); }
}

@Controller()
export class ShreeCoreController {
  constructor(private db: Db, private ap: ShreeApprovals) {}
  @Post('assistant/actions/:id/approve') approve(@Param('id') id: string, @User() u: AuthUser, @Req() req: any) { return this.ap.approve(id, u, String(req.headers.authorization ?? '')); }
  @Post('assistant/actions/:id/cancel') cancel(@Param('id') id: string, @User() u: AuthUser) { return this.ap.cancel(id, u); }
  @Get('assistant/actions') actions(@User() u: AuthUser) {
    return this.db.q(`SELECT id, intent, summary, status, error, created_at, decided_at, finished_at, CASE WHEN status='pending' AND expires_at < now() THEN true ELSE false END expired FROM ai_action_requests WHERE user_id=$1 ORDER BY created_at DESC LIMIT 100`, [u.userId]);
  }
  @Get('assistant/conversations') list(@User() u: AuthUser, @Query('q') q?: string, @Query('archived') arch?: string) {
    const s = String(q ?? '').trim().slice(0, 80);
    return this.db.q(`SELECT c.id, c.title, c.archived, c.updated_at, (SELECT text FROM ai_messages m WHERE m.conversation_id=c.id ORDER BY id DESC LIMIT 1) last
      FROM ai_conversations c WHERE c.user_id=$1 AND c.archived=$2 ${s ? `AND (c.title ILIKE $3 OR EXISTS (SELECT 1 FROM ai_messages m WHERE m.conversation_id=c.id AND m.text ILIKE $3))` : ''} ORDER BY c.updated_at DESC LIMIT 100`,
      s ? [u.userId, arch === 'true', `%${s.replace(/[%_]/g, '')}%`] : [u.userId, arch === 'true']);
  }
  @Get('assistant/conversations/:id') async get(@Param('id') id: string, @User() u: AuthUser) {
    const c = await this.db.one('SELECT id, title, archived, context, updated_at FROM ai_conversations WHERE id=$1 AND user_id=$2', [idParam(id), u.userId]); if (!c) throw new NotFoundException('Chat not found');
    const msgs = await this.db.q('SELECT id, role, text, intent, meta, at FROM ai_messages WHERE conversation_id=$1 ORDER BY id LIMIT 500', [c.id]);
    return { ...c, messages: msgs };
  }
  @Post('assistant/conversations/:id/archive') async archive(@Param('id') id: string, @Body() b: any, @User() u: AuthUser) {
    const d = pick(b ?? {}, { archived: 'bool' }); const r = await this.db.one('UPDATE ai_conversations SET archived=$3 WHERE id=$1 AND user_id=$2 RETURNING id', [idParam(id), u.userId, d.archived ?? true]); if (!r) throw new NotFoundException('Chat not found'); return { ok: true };
  }
  @Delete('assistant/conversations/:id') async del(@Param('id') id: string, @User() u: AuthUser) {
    const r = await this.db.one('DELETE FROM ai_conversations WHERE id=$1 AND user_id=$2 RETURNING id', [idParam(id), u.userId]); if (!r) throw new NotFoundException('Chat not found'); return { ok: true };
  }
}
