import { BadRequestException, Body, Controller, Get, Injectable, Logger, Post, Put } from '@nestjs/common';
import { Db } from '../core/db';
import { Audit } from '../core/audit';
import { encrypt, decrypt } from '../core/crypto';
import { AuthUser, Perm, User } from '../core/auth';
import { pick } from '../core/validate';
import { istDate } from './calc';

/**
 * Optional helper for Shree: Google Gemini (free plan by default).
 * Gemini only turns the spoken / typed sentence into one of Shree's own commands, or answers a general question
 * (date, day, general knowledge). Company figures always come from our own database with the asking person's rights.
 * Before anything leaves the server, numbers that could be Aadhaar / PAN / bank / phone / email are masked.
 */
const KEY = 'shree_ai';
import { AGENT_TOOL_NAMES } from './shree-agents';
const TOOL_NAMES_FN = () => AGENT_TOOL_NAMES().filter(n => n !== 'customer_search');
const MODELS = ['gemini-2.5-flash', 'gemini-flash-latest', 'gemini-2.5-flash-lite', 'gemini-2.0-flash'];
export type AiPlan =
  | { kind: 'answer'; text: string }
  | { kind: 'command'; text: string }
  | { kind: 'attendance'; date: string; to?: string; site?: string; person?: string; what: 'count' | 'who' | 'late' | 'absent' }
  | { kind: 'person_tasks'; person: string }
  | { kind: 'tool'; name: string; project?: string }
  | { kind: 'none' };

export { redact } from '../core/redact';
import { redact } from '../core/redact';

@Injectable()
export class ShreeAi {
  private log = new Logger('ShreeAi');
  constructor(private db: Db) {}
  async settings() { const r = await this.db.one('SELECT value FROM system_settings WHERE key=$1', [KEY]); return { enabled: false, model: MODELS[0], daily_limit: 800, key_enc: null as string | null, ...(r?.value ?? {}) }; }
  async usedToday() { const r = await this.db.one(`SELECT count(*)::int n FROM assistant_log WHERE intent LIKE 'ai.%' AND (at AT TIME ZONE 'Asia/Kolkata')::date = $1::date`, [istDate()]).catch(() => null); return r?.n ?? 0; }
  async ready() { const s = await this.settings(); if (!s.enabled || !s.key_enc) return null; if ((await this.usedToday()) >= Number(s.daily_limit || 800)) return null; const key = decrypt(s.key_enc); return key ? { key, model: s.model || MODELS[0] } : null; }

  /** Read a document (PDF / image) with Gemini and return JSON text. Used for project brochures (public marketing material – no personal data). */
  async callFile(key: string, model: string, system: string, prompt: string, data: Buffer, mime: string, timeoutMs = 120000): Promise<string> {
    const tryModels = [model, ...MODELS.filter(m => m !== model)]; let last = '';
    for (const m of tryModels) {
      const ac = new AbortController(); const t = setTimeout(() => ac.abort(), timeoutMs);
      try {
        const r = await fetch(`${process.env.GEMINI_BASE || 'https://generativelanguage.googleapis.com'}/v1beta/models/${encodeURIComponent(m)}:generateContent`, { method: 'POST', signal: ac.signal,
          headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
          body: JSON.stringify({ systemInstruction: { parts: [{ text: system }] }, contents: [{ role: 'user', parts: [{ inline_data: { mime_type: mime, data: data.toString('base64') } }, { text: prompt }] }], generationConfig: { temperature: 0.1, maxOutputTokens: 8000, responseMimeType: 'application/json' } }) });
        const j: any = await r.json().catch(() => ({}));
        if (r.status === 404) { last = `model ${m} not found`; continue; }
        if (!r.ok) throw new Error(r.status === 429 ? 'Google free limit reached for now – try again later' : r.status === 400 ? 'Google could not read this file (too big or not a PDF / image)' : r.status === 403 ? 'Google key not accepted' : `Google error ${r.status}`);
        return j?.candidates?.[0]?.content?.parts?.map((p: any) => p.text ?? '').join('') ?? '';
      } catch (e: any) { if (e?.name === 'AbortError') throw new Error('Google did not answer in time – try a smaller brochure'); throw e; }
      finally { clearTimeout(t); }
    }
    throw new Error(last || 'No Gemini model available');
  }

  /** Raw call. Returns the model's text, or throws with a short reason. */
  async call(key: string, model: string, system: string, user: string, timeoutMs = 9000): Promise<string> {
    const tryModels = [model, ...MODELS.filter(m => m !== model)];
    let last = '';
    for (const m of tryModels) {
      const ac = new AbortController(); const t = setTimeout(() => ac.abort(), timeoutMs);
      try {
        const r = await fetch(`${process.env.GEMINI_BASE || 'https://generativelanguage.googleapis.com'}/v1beta/models/${encodeURIComponent(m)}:generateContent`, { method: 'POST', signal: ac.signal,
          headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
          body: JSON.stringify({ systemInstruction: { parts: [{ text: system }] }, contents: [{ role: 'user', parts: [{ text: user }] }], generationConfig: { temperature: 0.2, maxOutputTokens: 400, responseMimeType: 'application/json' } }) });
        const j: any = await r.json().catch(() => ({}));
        if (r.status === 404) { last = `model ${m} not found`; continue; }
        if (!r.ok) throw new Error(r.status === 429 ? 'Google free limit reached for now' : r.status === 400 || r.status === 403 ? 'Google key not accepted' : `Google error ${r.status}`);
        return j?.candidates?.[0]?.content?.parts?.map((p: any) => p.text ?? '').join('') ?? '';
      } catch (e: any) { if (e?.name === 'AbortError') throw new Error('Google did not answer in time'); throw e; }
      finally { clearTimeout(t); }
    }
    throw new Error(last || 'No Gemini model available');
  }

  /** Understand one sentence. `examples` = commands Shree already knows. */
  async plan(text: string, en: boolean): Promise<AiPlan> {
    const c = await this.ready(); if (!c) return { kind: 'none' };
    const now = new Date(); const today = istDate();
    const day = now.toLocaleDateString('en-IN', { weekday: 'long', timeZone: 'Asia/Kolkata' }); const time = now.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kolkata' });
    const system = `You help "Shree", the office assistant inside the HR + sales software of Shree Deshik Infra, a real-estate developer in Vapi, Gujarat, India.
Today is ${day}, ${today} (Asia/Kolkata), time now ${time}. Users speak Hindi, Hinglish, Gujarati or English; speech-to-text may cut words or misspell names.
Reply ONLY with one JSON object, no other text. Choose exactly one:
1. {"kind":"command","text":"<the request rewritten as one short, simple command>"} – when the user wants something done or asks about their own work/company data that matches one of these known commands: "my tasks", "my leave balance", "my attendance this month", "<name> ko task do ki <work>", "leave from <date> to <date> because <reason>", "kal 11 baje <name> ke saath meeting lagao", "today's meetings", "pending approvals", "<material> stock at <site>", "expense today", "salary", "visitors today", "how many present today", "who is at <site>", "who came late today", "who is absent today". Keep names and dates exactly as given (convert relative dates to YYYY-MM-DD).
2. {"kind":"attendance","date":"YYYY-MM-DD","to":"YYYY-MM-DD or omit","site":"<site name or omit>","person":"<person first name or omit>","what":"count|who|late|absent"} – attendance questions about a specific day, range or person (e.g. "15 tarikh ko kitne aaye", "kal kaun late aaya", "pichhle hafte Ramesh kitne din aaya").
3. {"kind":"person_tasks","person":"<first name>"} – what work / tasks someone else has (e.g. "Ajay bhai ko kya kya kaam diya hai").
4. {"kind":"answer","text":"<short helpful answer, max 2 sentences, in ${en ? 'English' : 'simple Hindi (Devanagari)'}>"} – general questions not about company data: today's date/day/time, festivals, simple facts, how to use a phone. Never invent company numbers, names, money or attendance.
5. {"kind":"tool","name":"<one of: ${TOOL_NAMES_FN().join('|')}>","project":"<project name or omit>"} – company numbers and reports: today's business, daily_report = full business briefing, monthly_report = this vs last month, hr_summary, late_today, overtime_month, leads_today, followup_list, inactive_leads, conversion, collection_report, collection_forecast = expected money, expenses_project, project_status = construction progress / delays, low_stock, pending_payments, available_units, absent_today, pending_leave, sales_performance, app_health.
If the sentence is incomplete or unclear, use {"kind":"answer","text":"<one short polite question asking what they mean>"}.`;
    try {
      const out = await this.call(c.key, c.model, system, redact(text).slice(0, 400));
      const j = JSON.parse(out.replace(/^```(?:json)?|```$/g, '').trim());
      const iso = (x: any) => typeof x === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(x) ? x : undefined;
      if (j.kind === 'command' && typeof j.text === 'string' && j.text.trim()) return { kind: 'command', text: j.text.trim().slice(0, 300) };
      if (j.kind === 'attendance' && iso(j.date)) return { kind: 'attendance', date: iso(j.date)!, to: iso(j.to), site: typeof j.site === 'string' ? j.site.slice(0, 60) : undefined, person: typeof j.person === 'string' ? j.person.slice(0, 40) : undefined, what: ['count', 'who', 'late', 'absent'].includes(j.what) ? j.what : 'count' };
      if (j.kind === 'person_tasks' && typeof j.person === 'string' && j.person.trim()) return { kind: 'person_tasks', person: j.person.trim().slice(0, 40) };
      if (j.kind === 'tool' && TOOL_NAMES_FN().includes(j.name)) return { kind: 'tool', name: j.name, project: typeof j.project === 'string' ? j.project.slice(0, 60) : undefined };
      if (j.kind === 'answer' && typeof j.text === 'string' && j.text.trim()) return { kind: 'answer', text: j.text.trim().slice(0, 500) };
    } catch (e: any) { this.log.warn(`Gemini: ${e?.message ?? e}`); }
    return { kind: 'none' };
  }
}

@Controller()
export class ShreeAiController {
  constructor(private db: Db, private audit: Audit, private ai: ShreeAi) {}
  @Perm('settings.manage') @Get('assistant/ai-settings') async get() {
    const s = await this.ai.settings(); return { enabled: !!s.enabled, model: s.model, daily_limit: Number(s.daily_limit), has_key: !!s.key_enc, used_today: await this.ai.usedToday(), models: MODELS };
  }
  @Perm('settings.manage') @Put('assistant/ai-settings') async put(@Body() b: any, @User() u: AuthUser) {
    const d = pick(b, { enabled: 'bool', model: { type: 'string', enum: MODELS }, daily_limit: { type: 'int', min: 10, max: 100000 }, key: { type: 'string', maxLen: 200 } }, true);
    const s = await this.ai.settings(); const v: any = { enabled: d.enabled ?? !!s.enabled, model: d.model ?? s.model, daily_limit: d.daily_limit ?? s.daily_limit, key_enc: s.key_enc };
    if (d.key !== undefined) { if (d.key === null || d.key === '') v.key_enc = null; else { if (!/^[\w-]{20,200}$/.test(d.key)) throw new BadRequestException('This does not look like a Google API key'); v.key_enc = encrypt(d.key); } }
    if (v.enabled && !v.key_enc) throw new BadRequestException('Add the Google key first');
    await this.db.q(`INSERT INTO system_settings(key, value) VALUES ($1,$2) ON CONFLICT (key) DO UPDATE SET value=$2`, [KEY, v]);
    await this.audit.log(u, 'shree.ai.settings', 'system_settings', KEY, null, { enabled: v.enabled, model: v.model, daily_limit: v.daily_limit, key_changed: d.key !== undefined });
    return this.get();
  }
  @Perm('settings.manage') @Post('assistant/ai-test') async test() {
    const s = await this.ai.settings(); const key = decrypt(s.key_enc); if (!key) throw new BadRequestException('Add the Google key first');
    const t0 = Date.now();
    try { const out = await this.ai.call(key, s.model, 'Reply with the JSON {"ok":true} only.', 'ping'); return { ok: /true/.test(out), ms: Date.now() - t0, model: s.model }; }
    catch (e: any) { return { ok: false, error: e?.message ?? String(e) }; }
  }
}
