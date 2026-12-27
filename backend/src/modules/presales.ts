import { BadRequestException, Body, Controller, ForbiddenException, Get, Injectable, Logger, NotFoundException, OnModuleDestroy, OnModuleInit, Param, Post, Put, Query, Req } from '@nestjs/common';
import { Db, Q } from '../core/db';
import { Audit } from '../core/audit';
import { Notify } from '../core/notify';
import { config } from '../core/config';
import { encrypt, decrypt } from '../core/crypto';
import { AuthUser, Perm, User, can } from '../core/auth';
import { fieldRights, guardRows } from '../core/fields';
import { idParam, pick } from '../core/validate';
import { phone10 } from './crm-lib';
import { shareBase, shortToken, waItems } from './crm-plan';

/** Pre-sales AI (owner, 28 Dec 2026):
 *  1. AI pre-calling – a new enquiry is called by an outside voice service (Bolna API: POST /call, GET /executions/:id). The answers become
 *     lead details, a call entry and, when the customer gives a day and time, a site visit. The result is read back by polling, so no public
 *     webhook is open on our server.
 *  2. Customer messages on WhatsApp – visit fixed, day-before and two-hour reminder, thank-you after the visit: automatic.
 *     Brochure: NEVER automatic – it waits in "needs_ok" until a person has seen who asked for what and pressed OK.
 *  Nothing is called until the owner enters the service details, confirms the telecom registration and switches calling on.
 *  Without the WhatsApp Business connection the messages wait in the list and go out with one tap (wa.me). */
const KEY = 'crm_presales_ai';
export type MsgKind = 'brochure' | 'visit_fixed' | 'visit_day' | 'visit_soon' | 'thanks';
const KINDS: MsgKind[] = ['brochure', 'visit_fixed', 'visit_day', 'visit_soon', 'thanks'];
/** Message texts with the template places {{1}} … – the same text must be approved as a template in WhatsApp Manager. */
export const TEXTS: Record<'hi' | 'en', Record<MsgKind, string>> = {
  hi: {
    brochure: 'नमस्ते {{1}} जी 🙏 आपने {{2}} का ब्रोशर मांगा था। यहाँ देखिए: {{3}} कोई भी सवाल हो तो इसी नंबर पर बताइए। – श्री देशिक इन्फ्रा',
    visit_fixed: 'नमस्ते {{1}} जी 🙏 {{2}} देखने के लिए आपकी विज़िट तय हो गई है। समय: {{3}}। पता: {{4}} समय बदलना हो तो इसी नंबर पर बता दीजिए। – श्री देशिक इन्फ्रा',
    visit_day: 'नमस्ते {{1}} जी 🙏 याद दिला दें, {{2}} पर आपकी विज़िट {{3}} को है। पता: {{4}} हम आपका इंतज़ार करेंगे। – श्री देशिक इन्फ्रा',
    visit_soon: 'नमस्ते {{1}} जी 🙏 {{2}} पर आपकी विज़िट थोड़ी देर में, {{3}} पर है। पता: {{4}} रास्ते में कोई मदद चाहिए तो इसी नंबर पर बताइए। – श्री देशिक इन्फ्रा',
    thanks: 'नमस्ते {{1}} जी 🙏 {{2}} देखने आने के लिए दिल से धन्यवाद। आपने अपना कीमती समय दिया, हमें आपसे मिलकर बहुत अच्छा लगा। कोई सवाल हो या परिवार के साथ दोबारा देखना हो, तो बेझिझक बताइए। – श्री देशिक इन्फ्रा',
  },
  en: {
    brochure: 'Namaste {{1}} ji 🙏 You asked for the brochure of {{2}}. Please see it here: {{3}} For any question, reply on this number. – Shree Deshik Infra',
    visit_fixed: 'Namaste {{1}} ji 🙏 Your visit to {{2}} is fixed. Time: {{3}}. Address: {{4}} To change the time, reply on this number. – Shree Deshik Infra',
    visit_day: 'Namaste {{1}} ji 🙏 A reminder: your visit to {{2}} is on {{3}}. Address: {{4}} We look forward to meeting you. – Shree Deshik Infra',
    visit_soon: 'Namaste {{1}} ji 🙏 Your visit to {{2}} is soon, at {{3}}. Address: {{4}} If you need help on the way, reply on this number. – Shree Deshik Infra',
    thanks: 'Namaste {{1}} ji 🙏 Thank you for visiting {{2}}. You gave us your valuable time and it was a pleasure to meet you. If you have a question or want to see it again with your family, just tell us. – Shree Deshik Infra',
  },
};
const PLACES: Record<MsgKind, number> = { brochure: 3, visit_fixed: 4, visit_day: 4, visit_soon: 4, thanks: 2 };
export const SCRIPT = `आप "श्री देशिक इन्फ्रा" की AI असिस्टेंट हैं और फ़ोन पर विनम्रता से, छोटे वाक्यों में, हिंदी में बात करती हैं। ग्राहक गुजराती या अंग्रेज़ी में बोले तो उसी भाषा में बात कीजिए। एक बार में एक ही सवाल पूछिए।

शुरुआत: "नमस्ते {customer_name} जी, मैं श्री देशिक इन्फ्रा की AI असिस्टेंट बोल रही हूँ। यह कॉल रिकॉर्ड हो सकती है। आपने {project} के बारे में पूछताछ की थी, क्या अभी दो मिनट बात कर सकते हैं?"

पूछना है:
1. क्या चाहिए – फ्लैट, विला, प्लॉट, दुकान या इंडस्ट्रियल जगह, और साइज़ / BHK
2. बजट
3. रहने के लिए या निवेश के लिए
4. कब तक लेना है
5. क्या होम लोन चाहिए
6. क्या साइट देखने आ सकते हैं – तारीख और समय (सुबह 9 से शाम 7 के बीच)
7. क्या WhatsApp पर ब्रोशर चाहिए

नियम:
- दाम, छूट, कब्ज़े की तारीख या कोई वादा खुद से मत बताइए। कहिए "हमारी सेल्स टीम आपको सही जानकारी देगी"।
- ब्रोशर मांगने पर कहिए "मैं टीम को बता देती हूँ, वे आपको WhatsApp पर भेजेंगे"।
- आधार, PAN, बैंक या कार्ड की जानकारी कभी मत पूछिए।
- पूछने पर साफ़ बताइए कि आप AI हैं। इंसान से बात करनी हो तो कहिए कि टीम वापस कॉल करेगी (नतीजा: callback)।
- ग्राहक मना करे या कहे कि दोबारा कॉल मत करो, तो माफ़ी मांगकर कॉल खत्म कीजिए।`;
/** What the voice service must return after the call (Bolna → Extractions). */
export const FIELDS: { name: string; ask: string }[] = [
  { name: 'outcome', ask: 'One of: interested, callback, not_interested, wrong_number' },
  { name: 'requirement', ask: 'What the customer wants, in one or two lines (type, size, BHK, place)' },
  { name: 'budget', ask: 'Budget, for example 45 lakh or 1.2 crore. Empty if not told' },
  { name: 'purpose', ask: 'Own use or investment' },
  { name: 'timeline', ask: 'When the customer wants to buy' },
  { name: 'loan', ask: 'yes or no – does the customer need a home loan' },
  { name: 'visit_date', ask: 'Site visit date as DD/MM/YYYY. Empty if no visit was agreed' },
  { name: 'visit_time', ask: 'Site visit time as HH:MM in 24 hours. Empty if no visit was agreed' },
  { name: 'brochure', ask: 'yes only if the customer asked for the brochure' },
  { name: 'do_not_call', ask: 'yes only if the customer said not to call again' },
];
const DEF = { calling: false, registered: false, calling_since: null as string | null, agent_id: '', from_number: '', key_enc: null as string | null, start: '10:00', end: '19:00', max_per_day: 50, attempts: 3, retry_hours: 4, consent_days: 7,
  sources: ['Facebook', 'Instagram', 'WhatsApp', 'Website', 'Google Ads', '99acres', 'MagicBricks', 'Housing.com'], messages: true, wa_auto: false, owner_ok: false, lang: 'hi' as 'hi' | 'en',
  templates: {} as Record<string, string>, texts: {} as Record<string, string>, last_error: null as string | null, last_error_at: null as string | null };
type Cfg = typeof DEF;
export async function presalesCfg(db: Db): Promise<Cfg> { return { ...DEF, ...((await db.one('SELECT value FROM system_settings WHERE key=$1', [KEY]))?.value ?? {}) }; }
// outside production the calls and messages go to a local test server, so a test or developer copy can never reach a real customer
const VOICE = () => process.env.BOLNA_BASE || (config.isProd ? 'https://api.bolna.ai' : 'http://127.0.0.1:54398/voice');
const GRAPH = () => process.env.GRAPH_BASE || (config.isProd ? 'https://graph.facebook.com' : 'http://127.0.0.1:54398/graph');
const ist = (d = new Date()) => new Date(d.getTime() + 330 * 60000);
const hm = (d = new Date()) => ist(d).toISOString().slice(11, 16);
export const visitWhen = (d: any, lang = 'hi') => new Date(d).toLocaleString(lang === 'hi' ? 'hi-IN' : 'en-IN', { timeZone: 'Asia/Kolkata', weekday: 'long', day: 'numeric', month: 'long', hour: 'numeric', minute: '2-digit', hour12: true });
const yes = (v: any) => /^\s*(yes|true|y|1|हाँ|हां|ha|haan)\b|^\s*(हाँ|हां)/i.test(String(v ?? ''));

/** "45 lakh", "1.2 crore", "45 लाख", "4500000" → rupees; null when it is not a clear amount. */
export function parseBudget(v: any): number | null {
  const s = String(v ?? '').toLowerCase().replace(/,/g, ''); const n = s.match(/\d+(\.\d+)?/g)?.map(Number); if (!n?.length) return null;
  const f = /crore|\bcr\b|करोड़|करोड/.test(s) ? 1e7 : /lakh|lac|\bl\b|लाख/.test(s) ? 1e5 : 1; const x = Math.max(...n.slice(0, 2)) * f;
  return x >= 1e5 && x <= 1e10 ? Math.round(x) : null;
}
/** Agreed visit day + time in IST; null unless both are clear, in the future, within 60 days and between 8 am and 8 pm. */
export function parseVisit(date: any, time: any, now = new Date()): Date | null {
  const d = String(date ?? '').trim(); const t = String(time ?? '').trim().match(/^(\d{1,2}):(\d{2})/); if (!t) return null;
  const a = d.match(/^(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{4})$/), b = d.match(/^(\d{4})-(\d{2})-(\d{2})/); const p = a ? [a[3], a[2], a[1]] : b ? [b[1], b[2], b[3]] : null; if (!p) return null;
  const iso = `${p[0]}-${p[1].padStart(2, '0')}-${p[2].padStart(2, '0')}`; const at = new Date(`${iso}T${t[1].padStart(2, '0')}:${t[2]}:00+05:30`);
  if (isNaN(at.getTime()) || ist(at).toISOString().slice(0, 10) !== iso || Number(t[1]) < 8 || Number(t[1]) > 19) return null;
  return at > now && at.getTime() < now.getTime() + 60 * 864e5 ? at : null;
}
/** Bolna gives { category: { name: { objective, subjective } } }; older agents a flat list. Both become { name: value }. */
export function flatResult(x: any): Record<string, string> {
  const o: Record<string, string> = {}; const names = new Set(FIELDS.map(f => f.name));
  const walk = (v: any, depth: number) => { if (!v || typeof v !== 'object' || depth > 2) return;
    for (const [k, y] of Object.entries<any>(v)) { const key = k.trim().toLowerCase().replace(/[\s-]+/g, '_');
      if (names.has(key)) { const val = y && typeof y === 'object' ? (y.objective ?? y.subjective) : y; if (val != null && String(val).trim() && !/^(null|none|n\/a|not mentioned)$/i.test(String(val).trim())) o[key] = String(val).trim().slice(0, 500); }
      else walk(y, depth + 1); } };
  walk(x, 0); return o;
}

const ASK = /brochure|broucher|broshar|catalog|ब्रोशर|ब्रॉशर|बरोशर|બ્રોશર/i; const STOP = /^\s*(stop|unsubscribe|बंद|बंद करो|बंद करें|બંધ|બંધ કરો)\s*[.!]?\s*$/i;
/** A customer asked for the brochure → one open request per customer, seen by the people who may say OK. */
export async function askBrochure(c: Q, notify: Notify, lead: { id: number; name: string; project_id: number | null }, via: string, words: string) {
  if ((await c.query(`SELECT 1 FROM crm_outbox WHERE lead_id=$1 AND kind='brochure' AND status IN ('needs_ok','queued','manual','sending')`, [lead.id])).rows[0]) return false;
  await c.query(`INSERT INTO crm_outbox(lead_id, project_id, kind, dedupe, asked_via, body, status) VALUES ($1,$2,'brochure',$3,$4,$5,'needs_ok')`, [lead.id, lead.project_id, `brochure:${lead.id}:${Date.now()}`, via, words.slice(0, 500)]);
  const s = (await c.query('SELECT value FROM system_settings WHERE key=$1', [KEY])).rows[0]?.value ?? {};
  const to = (await c.query(`SELECT DISTINCT u.id FROM users u JOIN roles r ON r.id=u.role_id LEFT JOIN crm_leads l ON l.id=$1 WHERE u.is_active AND (r.permissions && ARRAY['crm.leads.all','*'] OR ($2 AND u.id=l.owner_user_id))`, [lead.id, !!s.owner_ok])).rows.map((x: any) => x.id);
  await notify.send(to, 'Brochure request – your OK is needed', `${lead.name} asked for the brochure (${via}). Open Pre-sales → AI calling & messages.`, 'crm', { type: 'crm_lead', id: lead.id }, c as any);
  return true;
}
/** Called for every enquiry that a customer sends himself (website form, Facebook, WhatsApp): brochure wish or STOP. */
export async function customerWrote(c: Q, notify: Notify, lead: any, via: string, text: string | null | undefined) {
  if (!text) return;
  if (STOP.test(text)) { await c.query('UPDATE crm_leads SET do_not_call=true WHERE id=$1', [lead.id]); await c.query(`INSERT INTO crm_activities(lead_id, kind, text) VALUES ($1,'note','Customer asked us to stop – no automatic calls or messages any more')`, [lead.id]); return; }
  if (ASK.test(text)) await askBrochure(c, notify, lead, via, text);
}

@Injectable()
export class PresalesCore implements OnModuleInit, OnModuleDestroy {
  private timer: any; private log = new Logger('Presales'); private busy = false;
  constructor(private db: Db, private notify: Notify) {}
  onModuleInit() { if (process.env.NODE_ENV !== 'test') this.timer = setInterval(() => this.tick().catch(e => this.log.warn(String(e))), 60_000); }
  onModuleDestroy() { if (this.timer) clearInterval(this.timer); }
  async patch(v: Partial<Cfg>) { await this.db.q(`INSERT INTO system_settings(key, value) VALUES ($1,$2::jsonb) ON CONFLICT (key) DO UPDATE SET value=system_settings.value || $2::jsonb`, [KEY, JSON.stringify(v)]); }
  async wa() { const v = (await this.db.one(`SELECT value FROM system_settings WHERE key='whatsapp_report'`))?.value ?? {}; return { id: String(v.phone_number_id ?? ''), ver: v.api_version || 'v23.0', token: v.access_token_enc ? decrypt(v.access_token_enc) : null }; }
  callReady(s: Cfg) { return !!(s.calling && s.registered && s.agent_id && s.key_enc); }

  /** Every minute. `now` only for tests. */
  async tick(now = new Date()) {
    if (this.busy) return { skipped: true }; this.busy = true;
    try { const s = await presalesCfg(this.db); const r: any = {};
      r.results = await this.collect(s);
      if (this.callReady(s)) { r.queued = await this.enqueue(s); r.called = await this.dial(s, now); }
      if (s.messages) r.messages = await this.visitMessages(s, now);
      r.sent = await this.deliver(s, now); return r;
    } finally { this.busy = false; }
  }

  // ------------------------------------------------------------------ calls
  /** New enquiries since calling was switched on, from the chosen sources, which no person has called yet. */
  private async enqueue(s: Cfg) {
    const r = await this.db.q(`INSERT INTO crm_ai_calls(lead_id) SELECT l.id FROM crm_leads l WHERE l.status='new' AND NOT l.do_not_call AND l.source = ANY($1::text[]) AND l.created_at >= $2 AND length(l.phone10)=10
      AND NOT EXISTS (SELECT 1 FROM crm_ai_calls a WHERE a.lead_id=l.id) AND NOT EXISTS (SELECT 1 FROM crm_calls c WHERE c.lead_id=l.id) ORDER BY l.id LIMIT 100 ON CONFLICT DO NOTHING RETURNING id`, [s.sources, s.calling_since ?? new Date().toISOString()]);
    return r.length;
  }
  private async dial(s: Cfg, now: Date) {
    const t = hm(now); if (t < s.start || t >= s.end) return 0;
    // the lead changed while the call was waiting: a person already spoke to him, he said stop, or the enquiry is too old for a call
    await this.db.q(`UPDATE crm_ai_calls a SET status='cancelled', error=CASE WHEN l.do_not_call THEN 'Customer does not want calls' WHEN l.status IN ('booked','lost') THEN 'Lead is closed' WHEN a.requested_by IS NULL AND l.status<>'new' THEN 'Already in work' ELSE 'Enquiry is too old for an AI call' END
      FROM crm_leads l WHERE l.id=a.lead_id AND a.status='queued' AND (l.do_not_call OR l.status IN ('booked','lost') OR (a.requested_by IS NULL AND l.status<>'new') OR ${this.oldSql('l', '$1')})`, [s.consent_days]);
    const n = await this.db.one(`SELECT count(*) FILTER (WHERE status='calling')::int live, count(*) FILTER (WHERE (started_at AT TIME ZONE 'Asia/Kolkata')::date=(now() AT TIME ZONE 'Asia/Kolkata')::date)::int today FROM crm_ai_calls`);
    const room = Math.min(3 - n.live, s.max_per_day - n.today); if (room <= 0) return 0;
    const due = await this.db.q(`SELECT a.id FROM crm_ai_calls a WHERE a.status='queued' AND a.due_at <= $2 ORDER BY a.requested_by IS NULL, a.due_at LIMIT $1`, [room, now]); let called = 0;
    for (const d of due) {
      if (!(await this.db.one(`UPDATE crm_ai_calls SET status='calling', started_at=now(), error=NULL WHERE id=$1 AND status='queued' RETURNING id`, [d.id]))) continue;
      const l = await this.db.one(`SELECT l.*, p.name project FROM crm_ai_calls a JOIN crm_leads l ON l.id=a.lead_id LEFT JOIN projects p ON p.id=l.project_id WHERE a.id=$1`, [d.id]);
      let r: Response; let j: any;
      try {
        r = await fetch(`${VOICE()}/call`, { method: 'POST', signal: AbortSignal.timeout(20000), headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${decrypt(s.key_enc)}` },
          body: JSON.stringify({ agent_id: s.agent_id, recipient_phone_number: '+91' + l.phone10, ...(s.from_number ? { from_phone_number: s.from_number } : {}), user_data: { customer_name: /^Enquiry \d+$/.test(l.name) ? '' : String(l.name).split(' ')[0], project: l.project ?? 'हमारे प्रोजेक्ट', source: l.source } }) });
        j = await r.json().catch(() => ({}));
      } catch (e: any) { // no answer from the service: the call may already be on its way, so it is not placed a second time
        await this.db.q(`UPDATE crm_ai_calls SET status='failed', ended_at=now(), error='The calling service did not answer' WHERE id=$1`, [d.id]); await this.patch({ last_error: 'The calling service did not answer', last_error_at: new Date().toISOString() }); break;
      }
      const ref = j?.execution_id ?? j?.id;
      if (!r.ok || !ref) { // refused (wrong key, no balance …): keep the call and try again in 30 minutes, stop this round
        const why = String(typeof j?.message === 'string' ? j.message : typeof j?.detail === 'string' ? j.detail : `Error ${r.status}`).slice(0, 200);
        await this.db.q(`UPDATE crm_ai_calls SET status='queued', started_at=NULL, due_at=now() + interval '30 minutes', error=$2 WHERE id=$1`, [d.id, why]); await this.patch({ last_error: why, last_error_at: new Date().toISOString() }); break;
      }
      await this.db.q('UPDATE crm_ai_calls SET provider_ref=$2 WHERE id=$1', [d.id, String(ref)]); called++;
    }
    if (called && s.last_error) await this.patch({ last_error: null, last_error_at: null });
    return called;
  }
  /** The customer must have asked us himself within the last N days (last enquiry, or the day the lead was made). */
  oldSql(l: string, days: string) { return `GREATEST(${l}.created_at, COALESCE((SELECT max(t.at) FROM crm_lead_touches t WHERE t.lead_id=${l}.id), ${l}.created_at)) < now() - make_interval(days => ${days}::int)`; }

  /** Read the result of calls that are running. */
  private async collect(s: Cfg) {
    await this.db.q(`UPDATE crm_ai_calls SET status='failed', ended_at=now(), error='No result from the calling service' WHERE status='calling' AND (started_at < now() - interval '3 hours' OR (provider_ref IS NULL AND started_at < now() - interval '10 minutes'))`);
    if (!s.key_enc) return 0; let n = 0;
    for (const a of await this.db.q(`SELECT * FROM crm_ai_calls WHERE status='calling' AND provider_ref IS NOT NULL ORDER BY id LIMIT 10`)) {
      let x: any; try { const r = await fetch(`${VOICE()}/executions/${encodeURIComponent(a.provider_ref)}`, { signal: AbortSignal.timeout(15000), headers: { Authorization: `Bearer ${decrypt(s.key_enc)}` } }); if (!r.ok) continue; x = await r.json(); } catch { continue; }
      const st = String(x?.status ?? '');
      if (st === 'completed') { await this.finish(a, x); n++; }
      else if (['no-answer', 'busy'].includes(st)) { await this.noAnswer(s, a, st); n++; }
      else if (['failed', 'canceled', 'stopped', 'error', 'balance-low'].includes(st)) {
        await this.db.q(`UPDATE crm_ai_calls SET status='failed', ended_at=now(), error=$2 WHERE id=$1`, [a.id, st === 'balance-low' ? 'No balance left at the calling service' : `Call ${st}`]);
        if (st === 'balance-low') await this.patch({ last_error: 'No balance left at the calling service', last_error_at: new Date().toISOString() }); n++;
      }
    }
    return n;
  }
  private async owners(c: Q, lead: any) { return lead.owner_user_id ? [lead.owner_user_id] : (await c.query(`SELECT u.id FROM users u JOIN roles r ON r.id=u.role_id WHERE u.is_active AND 'crm.leads.all' = ANY(r.permissions)`)).rows.map((x: any) => x.id); }
  private async noAnswer(s: Cfg, a: any, why: string) {
    await this.db.tx(async c => {
      if (!(await c.query(`UPDATE crm_ai_calls SET status='no_answer', ended_at=now(), error=$2 WHERE id=$1 AND status='calling' RETURNING id`, [a.id, why === 'busy' ? 'Line was busy' : 'Not picked up'])).rows[0]) return;
      await c.query(`INSERT INTO crm_calls(lead_id, outcome, note) VALUES ($1,'not_reachable','AI call')`, [a.lead_id]);
      await c.query(`INSERT INTO crm_activities(lead_id, kind, text) VALUES ($1,'call',$2)`, [a.lead_id, `AI call ${a.attempt} – ${why === 'busy' ? 'line busy' : 'not picked up'}`]);
      const l = (await c.query('SELECT * FROM crm_leads WHERE id=$1', [a.lead_id])).rows[0];
      if (a.attempt < s.attempts) await c.query(`INSERT INTO crm_ai_calls(lead_id, attempt, due_at, requested_by) VALUES ($1,$2, now() + make_interval(hours => $3::int), $4) ON CONFLICT DO NOTHING`, [a.lead_id, a.attempt + 1, s.retry_hours, a.requested_by]);
      else await this.notify.send(await this.owners(c, l), 'AI could not reach the customer', `${l.name} (${l.phone}) did not pick up ${a.attempt} times. Please try yourself.`, 'crm', { type: 'crm_lead', id: l.id }, c as any);
    });
  }
  /** Write what the customer said into the CRM. AI never closes a lead: "not interested" goes to a person to check. */
  private async finish(a: any, x: any) {
    const r = flatResult(x.extracted_data); const sec = Math.max(0, Math.round(Number(x.conversation_duration ?? 0)) || 0); const stop = yes(r.do_not_call);
    const at = stop ? null : parseVisit(r.visit_date, r.visit_time); const budget = parseBudget(r.budget);
    const said = /wrong/i.test(r.outcome ?? '') ? 'wrong_number' : stop || /not[_ ]?interested/i.test(r.outcome ?? '') ? 'not_interested' : /call ?_?back/i.test(r.outcome ?? '') ? 'callback' : at || /interested/i.test(r.outcome ?? '') ? 'interested' : 'connected';
    const parts = [r.requirement, r.budget && `Budget ${r.budget}`, r.purpose, r.timeline && `When: ${r.timeline}`, r.loan && `Loan: ${r.loan}`, !at && r.visit_date && `Visit wish: ${r.visit_date} ${r.visit_time ?? ''}`.trim()].filter(Boolean) as string[];
    const note = parts.join(' · ').slice(0, 900);
    await this.db.tx(async c => {
      if (!(await c.query(`UPDATE crm_ai_calls SET status='done', ended_at=now(), duration_sec=$2, transcript=$3, recording_url=$4, result=$5::jsonb WHERE id=$1 AND status='calling' RETURNING id`,
        [a.id, sec, String(x.transcript ?? '').slice(0, 20000) || null, /^https:\/\//.test(x.telephony_data?.recording_url ?? '') ? x.telephony_data.recording_url : null, JSON.stringify(r)])).rows[0]) return;
      const l = (await c.query('SELECT * FROM crm_leads WHERE id=$1 FOR UPDATE', [a.lead_id])).rows[0]; const open = ['new', 'very_interested', 'warm', 'cold', 'in_followup'].includes(l.status);
      await c.query('INSERT INTO crm_calls(lead_id, duration_sec, outcome, note) VALUES ($1,$2,$3,$4)', [l.id, sec, said, `AI call${note ? ': ' + note : ''}`]);
      let visit = false;
      if (at && open && !(await c.query(`SELECT 1 FROM crm_visits WHERE lead_id=$1 AND status='scheduled' AND visit_at > now()`, [l.id])).rows[0]) { visit = true; await c.query(`INSERT INTO crm_visits(lead_id, project_id, visit_at, by_user, remark) VALUES ($1,$2,$3,$4,'Fixed by AI call')`, [l.id, l.project_id, at, l.owner_user_id]); }
      const status = !open ? l.status : visit ? 'ready_to_visit' : said === 'interested' ? 'very_interested' : said === 'not_interested' || said === 'wrong_number' ? 'cold' : l.status === 'new' ? 'in_followup' : l.status;
      const next = visit ? at : stop ? null : new Date(Date.now() + (said === 'interested' || said === 'callback' ? 2 : 24) * 3600e3); const details = { ...(r.purpose ? { purpose: r.purpose } : {}), ...(r.timeline ? { possession: r.timeline } : {}), ...(r.loan ? { loan: r.loan } : {}) };
      await c.query(`UPDATE crm_leads SET status=$2, next_followup_at=CASE WHEN $3 THEN $4::timestamptz ELSE next_followup_at END, budget=COALESCE(budget,$5), interest=COALESCE(NULLIF(interest,''),$6), details=$7::jsonb || COALESCE(details,'{}'::jsonb), do_not_call=do_not_call OR $8, last_activity_at=now(), updated_at=now() WHERE id=$1`,
        [l.id, status, open, next, budget, r.requirement?.slice(0, 200) ?? null, JSON.stringify(details), stop]);
      await c.query(`INSERT INTO crm_activities(lead_id, kind, text) VALUES ($1,'call',$2)`, [l.id, `AI call – ${said.replace(/_/g, ' ')}${sec ? ` (${Math.max(1, Math.round(sec / 60))} min)` : ''}${note ? ': ' + note : ''}${visit ? ' · site visit fixed' : ''}${stop ? ' · does not want calls' : ''}`]);
      if (yes(r.brochure) && !stop) await askBrochure(c, this.notify, l, 'AI call', note || 'Asked on the AI call');
      await this.notify.send(await this.owners(c, l), visit ? 'AI fixed a site visit' : `AI call – ${said.replace(/_/g, ' ')}`, `${l.name} (${l.phone})${visit ? ' – ' + visitWhen(at, 'en') : ''}${note ? ' · ' + note.slice(0, 160) : ''}`, 'crm', { type: 'crm_lead', id: l.id }, c as any);
    });
  }

  // ------------------------------------------------------------------ messages
  body(s: Cfg, kind: MsgKind, params: string[]) { return (s.texts[kind] || TEXTS[s.lang][kind]).replace(/\{\{(\d)\}\}/g, (_, i) => params[Number(i) - 1] ?? ''); }
  private async visitMessages(s: Cfg, now: Date) {
    const since = (await this.db.one(`SELECT value->>'at' AS since FROM system_settings WHERE key='crm_presales_since'`))?.since ?? now.toISOString(); let n = 0;
    const rows = await this.db.q(`SELECT v.*, l.name, l.project_id lead_project FROM crm_visits v JOIN crm_leads l ON l.id=v.lead_id WHERE v.created_at >= $1 AND NOT l.do_not_call AND (
      (v.status='scheduled' AND v.checkin_at IS NULL AND v.visit_at > $2) OR (v.visit_at BETWEEN $2::timestamptz - interval '3 days' AND $2::timestamptz + interval '1 day' AND (v.status IN ('done_good','warm','cold') OR (v.status='not_interested' AND v.checkin_at IS NOT NULL))))`, [since, now]);
    for (const v of rows) {
      const at = new Date(v.visit_at); const h = (at.getTime() - now.getTime()) / 3600e3; const made = (at.getTime() - new Date(v.created_at).getTime()) / 3600e3; const k = `${v.id}:${Math.floor(at.getTime() / 60000)}`;
      const due: [MsgKind, string][] = [];
      if (v.status !== 'scheduled') due.push(['thanks', `thanks:${v.id}`]);
      else { due.push(['visit_fixed', `fixed:${k}`]); if (h <= 24 && h > 4 && made > 30) due.push(['visit_day', `day:${k}`]); if (h <= 2 && made > 3) due.push(['visit_soon', `soon:${k}`]); }
      for (const [kind, dedupe] of due) {
        if (await this.db.one('SELECT 1 FROM crm_outbox WHERE dedupe=$1', [dedupe])) continue;
        const pid = v.project_id ?? v.lead_project; const p = pid ? await this.db.one('SELECT name, location FROM projects WHERE id=$1', [pid]) : null;
        const loc = pid ? (await waItems(this.db, pid, null)).items.find(i => i.key === 'location')?.text.replace(/^[^:]*:\s*/, '') : null;
        const params = [String(v.name).split(' ')[0], p?.name ?? 'Shree Deshik Infra', visitWhen(at, s.lang), loc || p?.location || (s.lang === 'hi' ? 'हमारी टीम बताएगी' : 'our team will tell you')].slice(0, PLACES[kind]);
        const r = await this.db.q(`INSERT INTO crm_outbox(lead_id, visit_id, project_id, kind, dedupe, params, body) VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7) ON CONFLICT (dedupe) DO NOTHING RETURNING id`, [v.lead_id, v.id, pid, kind, dedupe, JSON.stringify(params), this.body(s, kind, params)]); n += r.length;
      }
    }
    return n;
  }
  /** Send what is waiting. Not connected → "manual": the staff send it with one tap. Between 9 pm and 8 am nothing goes out. */
  async deliver(s: Cfg, now = new Date(), only?: number) {
    // a visit that was moved, cancelled or is over needs no reminder any more
    await this.db.q(`UPDATE crm_outbox o SET status='skipped', error='The visit was changed or is over' FROM crm_visits v WHERE v.id=o.visit_id AND o.kind LIKE 'visit_%' AND o.status IN ('queued','manual','failed') AND (v.status<>'scheduled' OR v.visit_at < $1 OR o.dedupe NOT LIKE '%:' || floor(extract(epoch FROM v.visit_at)/60)::bigint)`, [now]);
    await this.db.q(`UPDATE crm_outbox o SET status='skipped', error='Customer does not want messages' FROM crm_leads l WHERE l.id=o.lead_id AND l.do_not_call AND o.status IN ('queued','manual')`);
    await this.db.q(`UPDATE crm_outbox SET status='failed', error='Interrupted while sending – check WhatsApp before sending again' WHERE status='sending' AND decided_at < now() - interval '10 minutes'`);
    const w = await this.wa(); const auto = s.wa_auto && !!w.token && !!w.id;
    if (!auto) { await this.db.q(`UPDATE crm_outbox SET status='manual' WHERE status='queued'`); return 0; }
    const t = hm(now); if (!only && (t < '08:00' || t >= '21:00')) return 0; let sent = 0;
    for (const o of await this.db.q(`SELECT o.*, l.phone, l.details FROM crm_outbox o JOIN crm_leads l ON l.id=o.lead_id WHERE o.status='queued' AND ($1::int IS NULL OR o.id=$1) ORDER BY o.id LIMIT 20`, [only ?? null])) {
      if (!s.templates[o.kind]) { await this.db.q(`UPDATE crm_outbox SET status='manual', error='No approved WhatsApp template is set for this message' WHERE id=$1`, [o.id]); continue; }
      if (!(await this.db.one(`UPDATE crm_outbox SET status='sending', decided_at=COALESCE(decided_at, now()) WHERE id=$1 AND status='queued' RETURNING id`, [o.id]))) continue;
      try {
        const r = await fetch(`${GRAPH()}/${w.ver}/${w.id}/messages`, { method: 'POST', signal: AbortSignal.timeout(20000), headers: { Authorization: `Bearer ${w.token}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ messaging_product: 'whatsapp', to: '91' + waPhone(o), type: 'template', template: { name: s.templates[o.kind], language: { code: s.lang }, components: [{ type: 'body', parameters: o.params.map((x: string) => ({ type: 'text', text: String(x).replace(/\s+/g, ' ') })) }] } }) });
        const j: any = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j?.error?.message ?? `WhatsApp error ${r.status}`);
        await this.db.q(`UPDATE crm_outbox SET status='sent', sent_at=now(), message_id=$2, error=NULL WHERE id=$1`, [o.id, j?.messages?.[0]?.id ?? null]); await this.logSent(o, null); sent++;
      } catch (e: any) { await this.db.q(`UPDATE crm_outbox SET status='failed', error=$2 WHERE id=$1`, [o.id, String(e?.message ?? e).slice(0, 300)]); }
    }
    return sent;
  }
  async logSent(o: any, by: number | null) { await this.db.q(`INSERT INTO crm_activities(lead_id, kind, text, by_user) VALUES ($1,'note',$2,$3)`, [o.lead_id, `WhatsApp sent – ${LABEL[o.kind as MsgKind]}`, by]); }
}
const LABEL: Record<MsgKind, string> = { brochure: 'brochure', visit_fixed: 'visit fixed', visit_day: 'visit reminder (day before)', visit_soon: 'visit reminder (2 hours before)', thanks: 'thank you for the visit' };
const waPhone = (o: any) => { const w = phone10(o.details?.whatsapp); return w.length === 10 ? w : phone10(o.phone); };

@Controller()
export class PresalesController {
  constructor(private db: Db, private audit: Audit, private core: PresalesCore) {}
  private all(u: AuthUser) { return can(u, 'crm.leads.all'); }
  private scope(u: AuthUser, p: any[]) { if (this.all(u) || can(u, 'crm.telecall')) return 'TRUE'; p.push(u.userId); return `l.owner_user_id=$${p.length}`; }
  private async item(id: string, u: AuthUser) {
    const o = await this.db.one(`SELECT o.*, l.phone, l.details, l.name, l.owner_user_id, l.project_id lead_project FROM crm_outbox o JOIN crm_leads l ON l.id=o.lead_id WHERE o.id=$1`, [idParam(id)]); if (!o) throw new NotFoundException('Message not found');
    if (!this.all(u) && o.owner_user_id !== u.userId) throw new ForbiddenException('This lead is assigned to someone else'); return o;
  }
  private async mayOk(u: AuthUser) { return this.all(u) || (await presalesCfg(this.db)).owner_ok; }

  @Perm('crm.leads.own', 'crm.leads.all', 'crm.telecall') @Get('crm/presales') async home(@User() u: AuthUser) {
    const s = await presalesCfg(this.db); const w = await this.core.wa(); const p: any[] = []; const sc = this.scope(u, p);
    const m = await this.db.one(`SELECT count(*) FILTER (WHERE o.status='needs_ok')::int needs_ok, count(*) FILTER (WHERE o.status IN ('manual','failed'))::int to_send, count(*) FILTER (WHERE o.status='sent' AND o.sent_at > now() - interval '7 days')::int sent7 FROM crm_outbox o JOIN crm_leads l ON l.id=o.lead_id WHERE ${sc}`, p);
    const c = await this.db.one(`SELECT count(*) FILTER (WHERE a.status IN ('queued','calling'))::int waiting, count(*) FILTER (WHERE a.status='done' AND a.ended_at > now() - interval '7 days')::int talked7, (SELECT count(*)::int FROM crm_visits v JOIN crm_leads l ON l.id=v.lead_id WHERE v.remark='Fixed by AI call' AND v.created_at > now() - interval '7 days' AND ${sc}) visits7 FROM crm_ai_calls a JOIN crm_leads l ON l.id=a.lead_id WHERE ${sc}`, p);
    return { ...m, ...c, calling_ready: this.core.callReady(s), wa_ready: s.wa_auto && !!w.token && !!w.id, last_error: this.all(u) ? s.last_error : null, can_ok: this.all(u) || s.owner_ok, can_manage: can(u, 'settings.manage') };
  }
  @Perm('crm.leads.own', 'crm.leads.all') @Get('crm/presales/messages') async list(@Query('tab') tab: string, @User() u: AuthUser) {
    const st = ({ ok: ['needs_ok'], send: ['manual', 'queued', 'failed', 'sending'], done: ['sent', 'skipped'] } as any)[tab] ?? ['needs_ok']; const p: any[] = [st]; let sc = 'TRUE'; if (!this.all(u)) { p.push(u.userId); sc = 'l.owner_user_id=$2'; }
    const rows = await this.db.q(`SELECT o.id, o.lead_id, o.kind, o.asked_via, o.body, o.status, o.error, o.created_at, o.sent_at, l.name lead_name, l.phone, l.source, l.details->>'whatsapp' whatsapp, COALESCE(o.project_id, l.project_id) project_id, p.name project, v.visit_at,
      COALESCE(NULLIF(trim(e.first_name || ' ' || COALESCE(e.last_name,'')),''), ow.email) owner_name FROM crm_outbox o JOIN crm_leads l ON l.id=o.lead_id LEFT JOIN projects p ON p.id=COALESCE(o.project_id, l.project_id) LEFT JOIN crm_visits v ON v.id=o.visit_id LEFT JOIN users ow ON ow.id=l.owner_user_id LEFT JOIN employees e ON e.id=ow.employee_id
      WHERE o.status = ANY($1::text[]) AND ${sc} ORDER BY ${tab === 'done' ? 'COALESCE(o.sent_at, o.created_at) DESC' : 'o.created_at'} LIMIT 200`, p);
    const contact = fieldRights(u).contact; return guardRows(u, rows).map((r: any) => ({ ...r, whatsapp: contact ? phone10(r.whatsapp || r.phone) : null }));
  }
  /** OK for a brochure: the text gets the real link and goes out (or waits for one tap when WhatsApp is not connected). */
  @Perm('crm.leads.own', 'crm.leads.all') @Post('crm/presales/messages/:id/ok') async ok(@Param('id') id: string, @Body() b: any, @User() u: AuthUser, @Req() req: any) {
    const o = await this.item(id, u); if (!(await this.mayOk(u))) throw new ForbiddenException('Only a manager can say OK'); const d = pick(b ?? {}, { project_id: 'int' });
    const pid = d.project_id ?? o.project_id ?? o.lead_project; const p = pid ? await this.db.one('SELECT id, name, brochure_file_id FROM projects WHERE id=$1', [pid]) : null;
    if (!p) throw new BadRequestException('Choose the project first'); if (!p.brochure_file_id) throw new BadRequestException(`${p.name} has no brochure yet. Upload it in Projects → ${p.name} → Documents.`);
    const s = await presalesCfg(this.db); const params = [String(o.name).split(' ')[0], p.name, `${shareBase(req)}/api/public/f/${shortToken(p.brochure_file_id)}`];
    const r = await this.db.one(`UPDATE crm_outbox SET status='queued', project_id=$2, params=$3::jsonb, body=$4, decided_by=$5, decided_at=now() WHERE id=$1 AND status='needs_ok' RETURNING id`, [o.id, p.id, JSON.stringify(params), this.core.body(s, 'brochure', params), u.userId]);
    if (!r) throw new BadRequestException('This request was already answered');
    await this.audit.log(u, 'crm.brochure.ok', 'crm_lead', o.lead_id, null, { project: p.name }); await this.core.deliver(s, new Date(), o.id);
    return this.db.one('SELECT id, status, body, error FROM crm_outbox WHERE id=$1', [o.id]);
  }
  @Perm('crm.leads.own', 'crm.leads.all') @Post('crm/presales/messages/:id/no') async no(@Param('id') id: string, @User() u: AuthUser) {
    const o = await this.item(id, u); if (o.status === 'needs_ok' && !(await this.mayOk(u))) throw new ForbiddenException('Only a manager can decide');
    if (!(await this.db.one(`UPDATE crm_outbox SET status='skipped', error='Not sent – decided by staff', decided_by=$2, decided_at=now() WHERE id=$1 AND status IN ('needs_ok','manual','failed') RETURNING id`, [o.id, u.userId]))) throw new BadRequestException('This message is already finished');
    await this.audit.log(u, 'crm.message.skip', 'crm_lead', o.lead_id, null, { kind: o.kind }); return { ok: true };
  }
  /** The staff sent it by hand from WhatsApp. */
  @Perm('crm.leads.own', 'crm.leads.all') @Post('crm/presales/messages/:id/sent') async sent(@Param('id') id: string, @User() u: AuthUser) {
    const o = await this.item(id, u); if (!(await this.db.one(`UPDATE crm_outbox SET status='sent', sent_by=$2, sent_at=now(), error=NULL WHERE id=$1 AND status IN ('manual','failed') RETURNING id`, [o.id, u.userId]))) throw new BadRequestException('This message is already finished');
    await this.core.logSent(o, u.userId); return { ok: true };
  }
  @Perm('crm.leads.own', 'crm.leads.all') @Post('crm/presales/messages/:id/retry') async retry(@Param('id') id: string, @User() u: AuthUser) {
    const o = await this.item(id, u); if (!(await this.db.one(`UPDATE crm_outbox SET status='queued', decided_at=now() WHERE id=$1 AND status='failed' RETURNING id`, [o.id]))) throw new BadRequestException('Only a failed message can be sent again');
    await this.core.deliver(await presalesCfg(this.db), new Date(), o.id); return this.db.one('SELECT id, status, error FROM crm_outbox WHERE id=$1', [o.id]);
  }

  @Perm('crm.leads.own', 'crm.leads.all', 'crm.telecall') @Get('crm/presales/calls') async calls(@User() u: AuthUser) {
    const p: any[] = []; const sc = this.scope(u, p);
    return guardRows(u, await this.db.q(`SELECT a.*, l.name lead_name, l.phone, l.source, l.status lead_status, p.name project FROM crm_ai_calls a JOIN crm_leads l ON l.id=a.lead_id LEFT JOIN projects p ON p.id=l.project_id WHERE ${sc} ORDER BY (a.status IN ('queued','calling')) DESC, COALESCE(a.ended_at, a.due_at) DESC LIMIT 200`, p));
  }
  private async callLead(id: string, u: AuthUser) { const l = await this.db.one('SELECT * FROM crm_leads WHERE id=$1', [idParam(id)]); if (!l) throw new NotFoundException('Lead not found'); if (!this.all(u) && !can(u, 'crm.telecall') && l.owner_user_id !== u.userId) throw new ForbiddenException('This lead is assigned to someone else'); return l; }
  @Perm('crm.leads.own', 'crm.leads.all', 'crm.telecall') @Post('crm/leads/:id/ai-call') async ask(@Param('id') id: string, @User() u: AuthUser) {
    const l = await this.callLead(id, u); const s = await presalesCfg(this.db);
    if (!this.core.callReady(s)) throw new BadRequestException('AI calling is not switched on yet. Pre-sales → AI calling & messages → Settings.');
    if (l.do_not_call) throw new BadRequestException('This customer does not want calls'); if (['booked', 'lost'].includes(l.status)) throw new BadRequestException('This lead is closed');
    if ((await this.db.one(`SELECT ${this.core.oldSql('l', '$2')} old FROM crm_leads l WHERE l.id=$1`, [l.id, s.consent_days])).old) throw new BadRequestException(`The last enquiry is older than ${s.consent_days} days. Please call yourself.`);
    const r = await this.db.one(`INSERT INTO crm_ai_calls(lead_id, requested_by) VALUES ($1,$2) ON CONFLICT DO NOTHING RETURNING id`, [l.id, u.userId]); if (!r) throw new BadRequestException('An AI call is already waiting for this customer');
    await this.audit.log(u, 'crm.ai_call.request', 'crm_lead', l.id); return { ok: true, id: r.id };
  }
  @Perm('crm.leads.own', 'crm.leads.all', 'crm.telecall') @Post('crm/presales/calls/:id/cancel') async cancel(@Param('id') id: string, @User() u: AuthUser) {
    const a = await this.db.one('SELECT * FROM crm_ai_calls WHERE id=$1', [idParam(id)]); if (!a) throw new NotFoundException('Call not found'); await this.callLead(String(a.lead_id), u);
    if (!(await this.db.one(`UPDATE crm_ai_calls SET status='cancelled', error='Stopped by staff' WHERE id=$1 AND status='queued' RETURNING id`, [a.id]))) throw new BadRequestException('Only a waiting call can be stopped'); return { ok: true };
  }
  @Perm('crm.leads.own', 'crm.leads.all', 'crm.telecall') @Put('crm/leads/:id/do-not-call') async dnc(@Param('id') id: string, @Body() b: any, @User() u: AuthUser) {
    const l = await this.callLead(id, u); const on = b?.on === true; await this.db.q('UPDATE crm_leads SET do_not_call=$2 WHERE id=$1', [l.id, on]);
    await this.db.q(`INSERT INTO crm_activities(lead_id, kind, text, by_user) VALUES ($1,'note',$2,$3)`, [l.id, on ? 'No automatic calls or messages for this customer' : 'Automatic calls and messages allowed again', u.userId]); await this.audit.log(u, 'crm.do_not_call', 'crm_lead', l.id, { on: l.do_not_call }, { on }); return { ok: true, on };
  }

  // ------------------------------------------------------------------ settings
  @Perm('settings.manage') @Get('crm/presales/settings') async settings() {
    const s = await presalesCfg(this.db); const w = await this.core.wa();
    return { ...s, key_enc: undefined, has_key: !!s.key_enc, wa_connected: !!w.token && !!w.id, defaults: TEXTS, script: SCRIPT, fields: FIELDS, all_sources: (await this.db.q('SELECT name FROM crm_lead_sources WHERE is_active ORDER BY is_system DESC, id')).map((x: any) => x.name) };
  }
  @Perm('settings.manage') @Put('crm/presales/settings') async save(@Body() b: any, @User() u: AuthUser) {
    const old = await presalesCfg(this.db); 
    const d: any = pick(b, { calling: 'bool', registered: 'bool', agent_id: { type: 'string', maxLen: 80 }, from_number: { type: 'string', maxLen: 20 }, api_key: { type: 'string', maxLen: 400 }, start: 'time', end: 'time', max_per_day: { type: 'int', min: 1, max: 1000 }, attempts: { type: 'int', min: 1, max: 5 }, retry_hours: { type: 'int', min: 1, max: 48 }, consent_days: { type: 'int', min: 1, max: 30 },
      messages: 'bool', wa_auto: 'bool', owner_ok: 'bool', lang: { type: 'string', enum: ['hi', 'en'] } });
    if (d.api_key) d.key_enc = encrypt(d.api_key.trim()); delete d.api_key; for (const k of Object.keys(d)) if (d[k] === undefined || (d[k] === null && k !== 'from_number')) delete d[k];
    if (Array.isArray(b?.sources)) d.sources = b.sources.filter((x: any) => typeof x === 'string').slice(0, 60).map((x: string) => x.slice(0, 60));
    if (b?.templates && typeof b.templates === 'object') { d.templates = {}; for (const k of KINDS) { const v = String(b.templates[k] ?? '').trim(); if (v && !/^[a-z0-9_]{1,200}$/.test(v)) throw new BadRequestException(`Template name "${v}" – only small letters, numbers and _`); if (v) d.templates[k] = v; } }
    if (b?.texts && typeof b.texts === 'object') { d.texts = {}; for (const k of KINDS) { const v = String(b.texts[k] ?? '').trim().slice(0, 1000); if (!v || v === TEXTS[(d.lang ?? old.lang) as 'hi'][k]) continue; for (let i = 1; i <= PLACES[k]; i++) if (!v.includes(`{{${i}}}`)) throw new BadRequestException(`The text must keep {{${i}}} (${LABEL[k]})`); d.texts[k] = v; } }
    const s = { ...old, ...d } as Cfg; if (s.start >= s.end) throw new BadRequestException('Calling must end later than it starts'); if (s.start < '09:00' || s.end > '21:00') throw new BadRequestException('Calls are allowed only between 9 am and 9 pm');
    if (s.from_number && !/^\+?\d{8,15}$/.test(s.from_number)) throw new BadRequestException('Caller number: only digits, with country code');
    if (s.calling) { if (!s.key_enc || !s.agent_id) throw new BadRequestException('Enter the agent ID and the key of the calling service first'); if (!s.registered) throw new BadRequestException('Confirm the telecom (DLT) registration first – calls without it can get your numbers blocked'); if (!old.calling) d.calling_since = new Date().toISOString(); }
    await this.core.patch(d); await this.audit.log(u, 'crm.presales.settings', 'settings', null, null, { ...d, key_enc: d.key_enc ? 'changed' : undefined }); return this.settings();
  }
  /** Run now (admin): the same work the server does every minute. `now` works only outside production (tests). */
  @Perm('settings.manage') @Post('crm/presales/run') async run(@Body() b: any) { return this.core.tick(!config.isProd && b?.now ? new Date(b.now) : new Date()); }
}
