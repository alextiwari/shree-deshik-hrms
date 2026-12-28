import { BadRequestException, Body, Controller, ForbiddenException, Get, Injectable, Logger, NotFoundException, OnModuleDestroy, OnModuleInit, Param, ParseIntPipe, Post, Put, Query } from '@nestjs/common';
import { Db } from '../core/db';
import { Audit } from '../core/audit';
import { Notify } from '../core/notify';
import { AuthUser, User, can } from '../core/auth';
import { istDate } from './calc';

/** Department agents (owner, Dec 2026). Every day each department's agent looks for empty details and asks for them one by one:
 *  website pop-up (components/AgentAsk.tsx), Shree chat on website and app ("जवाब …"), page Administration → Department agents.
 *  Only the fields listed in RULES can be written, only while they are still empty, and every answer goes to the audit log.
 *  Aadhaar, PAN and bank numbers are never asked here – they belong in the encrypted employee form only. */
type Kind = 'text' | 'phone' | 'email' | 'date' | 'number' | 'select';
type Rule = { key: string; agent: string; label: string; hi: string; kind: Kind; options?: string[]; find: string; apply: string };
export const AGENTS: { key: string; label: string; hi: string }[] = [
  { key: 'hr', label: 'HR agent', hi: 'HR एजेंट' },
  { key: 'projects', label: 'Projects agent', hi: 'प्रोजेक्ट एजेंट' },
  { key: 'sales', label: 'Sales agent', hi: 'सेल्स एजेंट' },
  { key: 'postsales', label: 'Post-sales agent', hi: 'पोस्ट-सेल्स एजेंट' },
  { key: 'accounts', label: 'Accounts agent', hi: 'अकाउंट्स एजेंट' },
  { key: 'society', label: 'Society agent', hi: 'सोसायटी एजेंट' },
];
const EMP = (col: string) => `SELECT e.id, trim(e.first_name || ' ' || COALESCE(e.last_name,'')) || ' (' || e.employee_code || ')' who FROM employees e WHERE e.status <> 'exited' AND COALESCE(e.${col}::text,'') = '' ORDER BY e.first_name`;
const EMPSET = (col: string, cast = '') => `UPDATE employees SET ${col}=$1${cast}, updated_at=now() WHERE id=$2 AND COALESCE(${col}::text,'')='' RETURNING id`;
const PROJ = (col: string) => `SELECT p.id, p.name who FROM projects p WHERE p.archived_at IS NULL AND COALESCE(p.${col}::text,'') = '' AND (p.for_sale OR EXISTS (SELECT 1 FROM crm_units u WHERE u.project_id=p.id)) ORDER BY p.name`;
const PROJSET = (col: string, cast = '') => `UPDATE projects SET ${col}=$1${cast} WHERE id=$2 AND COALESCE(${col}::text,'')='' RETURNING id`;
const BOOK = (col: string) => `SELECT b.id, b.buyer_name || ' – ' || p.name || ' ' || u.label who FROM crm_bookings b JOIN crm_units u ON u.id=b.unit_id JOIN projects p ON p.id=u.project_id WHERE b.status='active' AND COALESCE(b.${col}::text,'')='' ORDER BY p.name, length(u.label), u.label`;
const BOOKSET = (col: string, cast = '') => `UPDATE crm_bookings SET ${col}=$1${cast} WHERE id=$2 AND status='active' AND COALESCE(${col}::text,'')='' RETURNING id`;
const SOC = (col: string) => `SELECT p.id, p.name who FROM projects p LEFT JOIN project_society s ON s.project_id=p.id
  WHERE p.archived_at IS NULL AND COALESCE(s.${col},'')='' AND (SELECT count(*) FROM crm_bookings b JOIN crm_units u ON u.id=b.unit_id WHERE u.project_id=p.id AND b.status='active') >= 8 ORDER BY p.name`;
const SOCSET = (col: string) => `INSERT INTO project_society(project_id, ${col}) VALUES ($2,$1) ON CONFLICT (project_id) DO UPDATE SET ${col}=$1, updated_at=now() WHERE COALESCE(project_society.${col},'')='' RETURNING project_id id`;

export const RULES: Rule[] = [
  { key: 'hr.phone', agent: 'hr', label: 'Mobile number', hi: 'मोबाइल नंबर', kind: 'phone', find: EMP('phone'), apply: EMPSET('phone') },
  { key: 'hr.joining', agent: 'hr', label: 'Joining date', hi: 'जॉइनिंग की तारीख', kind: 'date', find: EMP('joining_date'), apply: EMPSET('joining_date', '::date') },
  { key: 'hr.dob', agent: 'hr', label: 'Date of birth', hi: 'जन्म तारीख', kind: 'date', find: EMP('date_of_birth'), apply: EMPSET('date_of_birth', '::date') },
  { key: 'hr.address', agent: 'hr', label: 'Home address', hi: 'घर का पता', kind: 'text', find: EMP('address'), apply: EMPSET('address') },
  { key: 'hr.emname', agent: 'hr', label: 'Emergency contact – name', hi: 'इमरजेंसी में किसे फ़ोन करें – नाम', kind: 'text', find: EMP('emergency_contact_name'), apply: EMPSET('emergency_contact_name') },
  { key: 'hr.emphone', agent: 'hr', label: 'Emergency contact – mobile', hi: 'इमरजेंसी वाले व्यक्ति का मोबाइल', kind: 'phone', find: EMP('emergency_contact_phone'), apply: EMPSET('emergency_contact_phone') },
  { key: 'projects.location', agent: 'projects', label: 'Project location / address', hi: 'प्रोजेक्ट की जगह / पता', kind: 'text', find: PROJ('location'), apply: PROJSET('location') },
  { key: 'projects.rera', agent: 'projects', label: 'RERA number', hi: 'RERA नंबर', kind: 'text', find: PROJ('rera_no'), apply: PROJSET('rera_no') },
  { key: 'projects.units', agent: 'projects', label: 'Total units planned', hi: 'कुल कितने यूनिट', kind: 'number', find: PROJ('total_units_planned'), apply: PROJSET('total_units_planned', '::numeric::int') },
  { key: 'units.area', agent: 'projects', label: 'Unit area (sq ft)', hi: 'यूनिट का एरिया (sq ft)', kind: 'number',
    find: `SELECT u.id, p.name || ' – ' || u.label who FROM crm_units u JOIN projects p ON p.id=u.project_id WHERE p.archived_at IS NULL AND COALESCE(u.area_sqft, u.saleable_sqft, u.carpet_sqft, u.construction_sqft) IS NULL ORDER BY p.name, length(u.label), u.label`,
    apply: `UPDATE crm_units SET area_sqft=$1::numeric, updated_at=now() WHERE id=$2 AND area_sqft IS NULL RETURNING id` },
  { key: 'units.facing', agent: 'projects', label: 'Unit facing', hi: 'यूनिट किस दिशा में है', kind: 'select', options: ['East', 'West', 'North', 'South', 'North-East', 'North-West', 'South-East', 'South-West'],
    find: `SELECT u.id, p.name || ' – ' || u.label who FROM crm_units u JOIN projects p ON p.id=u.project_id WHERE p.archived_at IS NULL AND COALESCE(u.facing,'')='' ORDER BY p.name, length(u.label), u.label`,
    apply: `UPDATE crm_units SET facing=$1, updated_at=now() WHERE id=$2 AND COALESCE(facing,'')='' RETURNING id` },
  { key: 'sales.address', agent: 'sales', label: 'Buyer address', hi: 'खरीदार का पता', kind: 'text', find: BOOK('buyer_address'), apply: BOOKSET('buyer_address') },
  { key: 'sales.email', agent: 'sales', label: 'Buyer email', hi: 'खरीदार का ईमेल', kind: 'email', find: BOOK('buyer_email'), apply: BOOKSET('buyer_email') },
  { key: 'sales.dob', agent: 'sales', label: 'Buyer date of birth', hi: 'खरीदार की जन्म तारीख', kind: 'date', find: BOOK('buyer_dob'), apply: BOOKSET('buyer_dob', '::date') },
  { key: 'postsales.agreement', agent: 'postsales', label: 'Agreement date', hi: 'एग्रीमेंट की तारीख', kind: 'date', find: BOOK('agreement_date'), apply: BOOKSET('agreement_date', '::date') },
  { key: 'accounts.ref', agent: 'accounts', label: 'Payment reference (UTR / cheque no.)', hi: 'पेमेंट का UTR / चेक नंबर', kind: 'text',
    find: `SELECT r.id, COALESCE(r.receipt_no, 'Receipt ' || r.id) || ' – ' || b.buyer_name || ' – ₹' || to_char(r.amount, 'FM99,99,99,99,990') || ' (' || r.mode || ')' who FROM crm_receipts r JOIN crm_bookings b ON b.id=r.booking_id
      WHERE b.status='active' AND r.amount > 0 AND r.mode NOT ILIKE '%cash%' AND r.mode NOT ILIKE 'transfer' AND COALESCE(r.reference,'')='' AND COALESCE(r.instrument_no,'')='' ORDER BY r.id DESC`,
    apply: `UPDATE crm_receipts SET reference=$1 WHERE id=$2 AND COALESCE(reference,'')='' RETURNING id` },
  { key: 'society.name', agent: 'society', label: 'Name of the society', hi: 'सोसायटी का नाम', kind: 'text', find: SOC('name'), apply: SOCSET('name') },
  { key: 'society.chief', agent: 'society', label: 'Chief promoter', hi: 'चीफ़ प्रमोटर का नाम', kind: 'text', find: SOC('chief_promoter'), apply: SOCSET('chief_promoter') },
];
const RULE = new Map(RULES.map(r => [r.key, r]));
const DEFAULT_ROLES = ['super_admin', 'admin'];

type Settings = { roles: Record<string, string[]>; off: string[] };
export async function agentSettings(db: Db): Promise<Settings> {
  const v = (await db.one(`SELECT value FROM system_settings WHERE key='data_agents'`))?.value ?? {};
  const roles: Record<string, string[]> = {}; for (const a of AGENTS) roles[a.key] = Array.isArray(v.roles?.[a.key]) ? v.roles[a.key] : DEFAULT_ROLES;
  return { roles, off: Array.isArray(v.off) ? v.off : [] };
}
/** Agents whose questions this person is asked. Super Admin always sees every agent. */
export async function myAgents(db: Db, u: AuthUser, s?: Settings) {
  s ??= await agentSettings(db); const mine = [u.role, ...(u.extraRoles ?? [])];
  return AGENTS.filter(a => !s!.off.includes(a.key) && (u.role === 'super_admin' || s!.roles[a.key].some(r => mine.includes(r)))).map(a => a.key);
}

/** Looks for empty details. Runs at most every 6 hours unless forced (a new question appears within hours of a new record). */
export async function agentScan(db: Db, force = false) {
  const last = (await db.one(`SELECT value FROM system_settings WHERE key='data_agents_scan'`))?.value?.at;
  if (!force && last && Date.now() - Date.parse(last) < 6 * 3600e3) return { ran: false };
  await db.q(`INSERT INTO system_settings(key, value) VALUES ('data_agents_scan', $1::jsonb) ON CONFLICT (key) DO UPDATE SET value=$1::jsonb`, [JSON.stringify({ at: new Date().toISOString() })]);
  let added = 0, filled = 0;
  for (const r of RULES) {
    const rows = await db.q(`SELECT * FROM (${r.find}) x LIMIT 5000`);
    const ids = rows.map((x: any) => Number(x.id));
    if (rows.length) added += (await db.q(`INSERT INTO agent_questions(agent, rule, entity_id, who)
      SELECT $1, $2, x.id, x.who FROM unnest($3::bigint[], $4::text[]) AS x(id, who) ON CONFLICT (rule, entity_id) WHERE status IN ('open','skipped') DO NOTHING RETURNING id`, [r.agent, r.key, ids, rows.map((x: any) => String(x.who ?? ''))])).length;
    filled += (await db.q(`UPDATE agent_questions SET status='filled' WHERE rule=$1 AND status IN ('open','skipped') AND NOT (entity_id = ANY($2::bigint[])) RETURNING id`, [r.key, ids])).length;
  }
  return { ran: true, added, filled };
}

function clean(r: Rule, raw: any): string {
  const v = String(raw ?? '').trim(); if (!v) throw new BadRequestException('Please give an answer (or press Skip)');
  if (r.kind === 'phone') { const d = v.replace(/\D/g, '').replace(/^(91|0)(?=\d{10}$)/, ''); if (!/^[6-9]\d{9}$/.test(d)) throw new BadRequestException('Enter a 10-digit mobile number'); return d; }
  if (r.kind === 'email') { if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v) || v.length > 200) throw new BadRequestException('Enter a correct email address'); return v.toLowerCase(); }
  if (r.kind === 'number') { const n = Number(v.replace(/[,\s]|sq\.?\s*ft\.?/gi, '')); if (!Number.isFinite(n) || n <= 0 || n > 1e8) throw new BadRequestException('Enter a number greater than 0'); return String(n); }
  if (r.kind === 'select') { const o = r.options!.find(x => x.toLowerCase().replace(/[^a-z]/g, '') === v.toLowerCase().replace(/[^a-z]/g, '')); if (!o) throw new BadRequestException(`Choose one of: ${r.options!.join(', ')}`); return o; }
  if (r.kind === 'date') {
    let m = v.match(/^(\d{4})-(\d{2})-(\d{2})$/); let iso = m ? v : '';
    if (!iso) { m = v.match(/^(\d{1,2})[\/\-. ](\d{1,2})[\/\-. ](\d{4})$/); if (m) iso = `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`; }
    const t = iso ? new Date(iso + 'T00:00:00Z') : null; if (!t || isNaN(t.getTime()) || t.toISOString().slice(0, 10) !== iso) throw new BadRequestException('Enter the date as DD/MM/YYYY');
    if (/dob|birth/.test(r.key) && iso >= istDate()) throw new BadRequestException('A date of birth must be in the past'); return iso;
  }
  if (/\b\d{4}\s?\d{4}\s?\d{4}\b/.test(v) || /\b[A-Z]{5}\d{4}[A-Z]\b/i.test(v)) throw new BadRequestException('Please do not send Aadhaar or PAN numbers here');
  if (v.length > 300) throw new BadRequestException('Keep the answer under 300 letters'); return v;
}

const shape = (q: any) => { const r = RULE.get(q.rule)!; const a = AGENTS.find(x => x.key === q.agent)!; return { id: Number(q.id), agent: q.agent, agent_label: a.label, agent_label_hi: a.hi, who: q.who, label: r.label, label_hi: r.hi, kind: r.kind, options: r.options ?? null, status: q.status, answer: q.answer, answered_at: q.answered_at }; };
const OPEN = `(status='open' OR (status='skipped' AND skip_until <= $1::date))`;
/** The next question for this person (and how many are left). Remembers it, so "जवाब …" in Shree answers this one. */
export async function agentNext(db: Db, u: AuthUser, agent?: string) {
  await agentScan(db); const mine = await myAgents(db, u); const list = agent ? mine.filter(a => a === agent) : mine; if (!list.length) return { left: 0, question: null };
  const today = istDate();
  const left = Number((await db.one(`SELECT count(*) n FROM agent_questions WHERE ${OPEN} AND agent = ANY($2)`, [today, list])).n);
  const q = left ? await db.one(`SELECT * FROM agent_questions WHERE ${OPEN} AND agent = ANY($2) ORDER BY array_position($2::text[], agent), array_position($3::text[], rule), id LIMIT 1`, [today, list, RULES.map(r => r.key)]) : null;
  if (q) await db.q('UPDATE agent_questions SET last_asked_by=$2, last_asked_at=now() WHERE id=$1', [q.id, u.userId]);
  return { left, question: q ? shape(q) : null };
}
async function own(db: Db, u: AuthUser, id: number) {
  const q = await db.one('SELECT * FROM agent_questions WHERE id=$1', [id]); if (!q) throw new NotFoundException('Question not found');
  if (!(await myAgents(db, u)).includes(q.agent)) throw new ForbiddenException('This agent does not ask you'); return q;
}
export async function agentAnswer(db: Db, audit: Audit, u: AuthUser, id: number, value: any) {
  const q = await own(db, u, id); if (!['open', 'skipped'].includes(q.status)) throw new BadRequestException('This was already answered');
  const r = RULE.get(q.rule); if (!r) throw new BadRequestException('This question is no longer used');
  const v = clean(r, value);
  const done = await db.tx(async c => {
    const ok = (await c.query(r.apply, [v, q.entity_id])).rows[0];
    await c.query(`UPDATE agent_questions SET status=$2, answer=$3, answered_by=$4, answered_at=now() WHERE id=$1`, [id, ok ? 'answered' : 'filled', ok ? v : null, u.userId]);
    return !!ok;
  });
  if (done) await audit.log(u, 'agent_fill', q.rule, q.entity_id, null, { field: r.label, value: v, record: q.who, question: id });
  return { saved: done, message: done ? `${r.label} saved for ${q.who}` : 'Someone already filled this' };
}
export async function agentSkip(db: Db, u: AuthUser, id: number, days = 7) {
  await own(db, u, id); const d = Math.min(Math.max(Number(days) || 7, 1), 90);
  await db.q(`UPDATE agent_questions SET status='skipped', skip_until=($2::date + $3::int) WHERE id=$1 AND status IN ('open','skipped')`, [id, istDate(), d]); return { ok: true, again_in_days: d };
}
/** Last question this person was asked (answers from chat go to it). */
export async function agentLast(db: Db, u: AuthUser) { return db.one(`SELECT id FROM agent_questions WHERE last_asked_by=$1 AND status IN ('open','skipped') AND last_asked_at > now() - interval '12 hours' ORDER BY last_asked_at DESC LIMIT 1`, [u.userId]); }

/** Shree chat: "agent ke sawal" asks the next question, "jawab …" answers the last one, "sawal chhodo" skips it. null = not about agents. */
export async function agentChat(db: Db, audit: Audit, u: AuthUser, text: string, en: boolean): Promise<{ intent: string; reply: string } | null> {
  const T = (h: string, e: string) => en ? e : h; const t = text.trim();
  const ans = t.match(/^(?:जवाब|જવાબ|jawab|jawaab|answer)\s*[:：\-–]?\s+(.+)$/i);
  const skip = /^(?:यह\s+)?(?:सवाल छोड़ो|सवाल छोड़ दो|sawal chh?odo|sawaal chh?odo|skip question|skip this question)[.।!]?$/i.test(t);
  const ask = /(?:एजेंट|agent)\S*\s+(?:के |का |ke |ka )?(?:सवाल|sawaal|sawal|question)|(?:क्या|कौन सी) जानकारी (?:चाहिए|बाकी)|k(?:ya|aun si) jaa?nkari (?:chahiye|baa?ki)|(?:अगला|agla) (?:सवाल|sawaal|sawal)|next question|missing details/i.test(t);
  if (!ans && !skip && !ask) return null;
  const next = async (pre = '') => {
    const { question: q, left } = await agentNext(db, u);
    if (!q) return { intent: 'agent.ask', reply: pre + ((await myAgents(db, u)).length ? T('अभी कोई जानकारी बाकी नहीं है। सब भरा हुआ है।', 'Nothing is missing right now. Everything is filled.') : T('आपके लिए किसी एजेंट का सवाल नहीं है।', 'No agent has questions for you.')) };
    const how = q.kind === 'date' ? T('जैसे: जवाब 15/08/1990', 'e.g. answer 15/08/1990') : q.kind === 'select' ? T(`इनमें से एक: ${q.options!.join(', ')}। जैसे: जवाब ${q.options![0]}`, `One of: ${q.options!.join(', ')}. e.g. answer ${q.options![0]}`) : T('ऐसे लिखिए: जवाब …', 'Write: answer …');
    return { intent: 'agent.ask', reply: pre + T(`${q.agent_label_hi} (${left} बाकी)\n${q.who}\n${q.label_hi} क्या है?\n${how}\nछोड़ना हो तो: सवाल छोड़ो`, `${q.agent_label} (${left} left)\n${q.who}\n${q.label}?\n${how}\nTo skip: skip question`) };
  };
  if (ask) return next();
  const last = await agentLast(db, u); if (!last) return ans ? null : next();
  if (skip) { await agentSkip(db, u, Number(last.id)); return next(T('ठीक है, 7 दिन बाद पूछूँगी।\n\n', 'OK, I will ask again in 7 days.\n\n')); }
  const before = shape(await db.one('SELECT * FROM agent_questions WHERE id=$1', [last.id]));
  try { const r = await agentAnswer(db, audit, u, Number(last.id), ans![1]); return next(r.saved ? T(`भर दिया: ${before.who} – ${before.label_hi}: ${ans![1].trim()}\n\n`, `Saved: ${before.who} – ${before.label}: ${ans![1].trim()}\n\n`) : T('यह पहले ही भरा जा चुका है।\n\n', 'This was already filled.\n\n')); }
  catch (e: any) { return { intent: 'agent.ask', reply: T('यह जवाब सही नहीं लगा: ', 'That answer does not look right: ') + (e?.response?.message ?? e?.message) }; }
}

/** Every morning after 9:30 IST: look for empty details, then one notification per person with the counts of their agents. */
@Injectable()
export class DataAgentsDaily implements OnModuleInit, OnModuleDestroy {
  private timer: any; private log = new Logger('DataAgentsDaily');
  constructor(private db: Db, private notify: Notify) {}
  onModuleInit() { if (process.env.NODE_ENV !== 'test') this.timer = setInterval(() => this.tick().catch(e => this.log.warn(String(e))), 15 * 60_000); }
  onModuleDestroy() { if (this.timer) clearInterval(this.timer); }
  async tick() {
    const now = new Date(Date.now() + 330 * 60000); if (now.getUTCHours() * 60 + now.getUTCMinutes() < 570) return; const day = now.toISOString().slice(0, 10);
    const last = await this.db.one(`SELECT value->>'day' d FROM system_settings WHERE key='job_data_agents'`); if (last?.d === day) return;
    await this.db.q(`INSERT INTO system_settings(key, value) VALUES ('job_data_agents', $1::jsonb) ON CONFLICT (key) DO UPDATE SET value=$1::jsonb`, [JSON.stringify({ day })]);
    await this.run();
  }
  async run() {
    await agentScan(this.db, true); const s = await agentSettings(this.db);
    const n = await this.db.q(`SELECT agent, count(*)::int open FROM agent_questions WHERE ${OPEN} GROUP BY agent`, [istDate()]);
    const users = await this.db.q(`SELECT u.id, r.key role, ARRAY(SELECT r2.key FROM user_extra_roles x JOIN roles r2 ON r2.id=x.role_id WHERE x.user_id=u.id) extra FROM users u JOIN roles r ON r.id=u.role_id WHERE u.is_active`);
    let sent = 0;
    for (const u of users) {
      const mine = await myAgents(this.db, { role: u.role, extraRoles: u.extra } as any, s); const list = n.filter((x: any) => mine.includes(x.agent)); if (!list.length) continue;
      const total = list.reduce((t: number, x: any) => t + x.open, 0);
      await this.notify.send([u.id], `${total} details are missing`, list.map((x: any) => `${AGENTS.find(a => a.key === x.agent)!.label}: ${x.open}`).join('\n') + '\nOpen Department agents, or ask Shree: "agent ke sawal"', 'general').then(() => sent++).catch(() => {});
    }
    return { sent };
  }
}

@Controller()
export class DataAgentsController {
  constructor(private db: Db, private audit: Audit) {}
  private admin(u: AuthUser) { if (!can(u, 'settings.manage') && !can(u, 'roles.manage')) throw new ForbiddenException('Only Admin can change the agents'); }

  @Get('agents/summary') async summary(@User() u: AuthUser) {
    const s = await agentSettings(this.db); const mine = await myAgents(this.db, u, s); if (!mine.length) return { agents: [], open: 0 };
    await agentScan(this.db); const today = istDate();
    const n = await this.db.q(`SELECT agent, count(*) FILTER (WHERE ${OPEN}) open, count(*) FILTER (WHERE status='skipped' AND skip_until > $1::date) later,
      count(*) FILTER (WHERE status='answered') answered, count(*) FILTER (WHERE status='answered' AND (answered_at AT TIME ZONE 'Asia/Kolkata')::date = $1::date) today FROM agent_questions GROUP BY agent`, [today]);
    const agents = AGENTS.filter(a => mine.includes(a.key)).map(a => { const x = n.find((y: any) => y.agent === a.key) ?? {}; return { ...a, open: Number(x.open ?? 0), later: Number(x.later ?? 0), answered: Number(x.answered ?? 0), today: Number(x.today ?? 0) }; });
    return { agents, open: agents.reduce((t, a) => t + a.open, 0), can_manage: can(u, 'settings.manage') || can(u, 'roles.manage') };
  }
  @Get('agents/next') async next(@User() u: AuthUser, @Query('agent') agent?: string) { return agentNext(this.db, u, agent); }
  @Get('agents/questions') async list(@User() u: AuthUser, @Query('agent') agent: string, @Query('status') status = 'open') {
    if (!(await myAgents(this.db, u)).includes(agent)) throw new ForbiddenException('This agent does not ask you');
    const w = status === 'answered' ? `status='answered'` : status === 'later' ? `status='skipped' AND skip_until > $1::date` : OPEN;
    return (await this.db.q(`SELECT * FROM agent_questions WHERE ${w} AND agent=$2 AND $1::date IS NOT NULL ORDER BY ${status === 'answered' ? 'answered_at DESC' : `array_position($3::text[], rule), id`} LIMIT 300`, status === 'answered' ? [istDate(), agent] : [istDate(), agent, RULES.map(r => r.key)])).map(shape);
  }
  @Post('agents/questions/:id/answer') async answer(@Param('id', ParseIntPipe) id: number, @Body() b: any, @User() u: AuthUser) { return agentAnswer(this.db, this.audit, u, id, b?.value); }
  @Post('agents/questions/:id/skip') async skip(@Param('id', ParseIntPipe) id: number, @Body() b: any, @User() u: AuthUser) { return agentSkip(this.db, u, id, b?.days); }
  @Post('agents/scan') async scan(@User() u: AuthUser) { if (!(await myAgents(this.db, u)).length) throw new ForbiddenException('No agent asks you'); return agentScan(this.db, true); }

  @Get('agents/settings') async settings(@User() u: AuthUser) {
    this.admin(u); return { ...(await agentSettings(this.db)), agents: AGENTS, roles_list: await this.db.q(`SELECT key, name FROM roles WHERE key NOT IN ('channel_partner','customer','loan_agent','vendor') ORDER BY id`),
      fields: RULES.map(r => ({ agent: r.agent, label: r.label, label_hi: r.hi })) };
  }
  @Put('agents/settings') async setSettings(@Body() b: any, @User() u: AuthUser) {
    this.admin(u); const known = new Set((await this.db.q('SELECT key FROM roles')).map((r: any) => r.key)); const before = await agentSettings(this.db);
    const roles: Record<string, string[]> = {};
    for (const a of AGENTS) { const v = b?.roles?.[a.key] ?? before.roles[a.key]; if (!Array.isArray(v) || v.some((x: any) => !known.has(x))) throw new BadRequestException(`Unknown role for ${a.label}`); roles[a.key] = [...new Set(['super_admin', ...v])]; }
    const off = (b?.off ?? before.off); if (!Array.isArray(off) || off.some((x: any) => !AGENTS.some(a => a.key === x))) throw new BadRequestException('Unknown agent');
    const val = { roles, off }; await this.db.q(`INSERT INTO system_settings(key, value) VALUES ('data_agents', $1::jsonb) ON CONFLICT (key) DO UPDATE SET value=$1::jsonb`, [JSON.stringify(val)]);
    await this.audit.log(u, 'agents_settings', 'system_settings', 'data_agents', before, val); return this.settings(u);
  }
}
