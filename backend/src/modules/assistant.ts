import { BadRequestException, Body, Controller, Get, Post, Query } from '@nestjs/common';
import { Db } from '../core/db';
import { Audit } from '../core/audit';
import { Notify } from '../core/notify';
import { AuthUser, Perm, User, can } from '../core/auth';
import { pick } from '../core/validate';
import { Calc, istDate } from './calc';
import { TasksController } from './tasks';
import { FrontDeskController } from './frontdesk';
import { Approvals } from '../core/approvals';
import { LeaveEngine } from './leave-engine';
import { shreeActions } from './shree-actions';
import { matchTool, findProject } from './shree-tools';
import { matchAgentTool, runAgentTool } from './shree-agents';
import { festivalAsked, festivalAnswer, festivalNow } from './festivals';
import { ShreeApprovals, ShreeChats } from './shree-core';
import { ShreeAi } from './shree-ai';
import { agentChat } from './data-agents';

/**
 * (90) Voice assistant "Shree" — understands short Hindi / Hinglish / English questions and commands.
 * Every answer is computed with the asking person's own rights: if they cannot see something in the app,
 * Shree does not tell it either. Every question is logged (Super Admin can see the log).
 */
type Ans = { reply: string; intent: string; action?: any; items?: any[]; confirm?: any };
const NO_HI = 'माफ़ कीजिए, यह जानकारी आपके access में नहीं है।'; const NO_EN = 'Sorry, this information is not in your access.';
const has = (t: string, ...w: string[]) => w.some(x => t.includes(x));
const istTime = (d: any) => new Date(d).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kolkata' });
const HI_NUM: Record<string, number> = { 'एक': 1, 'दो': 2, 'तीन': 3, 'चार': 4, 'पांच': 5, 'पाँच': 5, 'छह': 6, 'छः': 6, 'सात': 7, 'आठ': 8, 'नौ': 9, 'दस': 10, 'ग्यारह': 11, 'बारह': 12, 'one': 1, 'two': 2, 'three': 3, 'four': 4, 'five': 5, 'six': 6, 'seven': 7, 'eight': 8, 'nine': 9, 'ten': 10, 'eleven': 11, 'twelve': 12 };

@Controller()
export class AssistantController {
  private tasks: TasksController; private desk: FrontDeskController;
  constructor(private db: Db, private audit: Audit, private notify: Notify, private calc: Calc, private engine: LeaveEngine, private approvals: Approvals, private ai: ShreeAi, private ap: ShreeApprovals, private chats: ShreeChats) {
    this.tasks = new TasksController(db, audit, notify); this.desk = new FrontDeskController(db, audit, notify, calc);
  }

  @Post('assistant/ask') async ask(@Body() b: any, @User() u: AuthUser) {
    const d = pick(b, { text: { type: 'string', required: true, maxLen: 500 }, lang: { type: 'string', enum: ['hi', 'en', 'gu'] }, conversation_id: { type: 'int', min: 1 }, save: 'bool' });
    const ul = d.lang ?? (await this.db.one('SELECT language FROM users WHERE id=$1', [u.userId]).catch(() => null))?.language; const en = ul === 'en' || (!ul && !/[ऀ-ॿ]/.test(d.text));
    const me = u.employeeId ? await this.db.one('SELECT first_name FROM employees WHERE id=$1', [u.employeeId]) : null;
    let a: Ans;
    // saved chat (only when the client asks for it – older app versions keep working without)
    const conv = d.conversation_id || d.save ? await this.chats.open(u, d.conversation_id, d.text) : null;
    const cx: any = { project: conv?.context?.project ?? null };
    try { a = await this.answer(d.text.trim(), u, en, 0, cx); } catch (e: any) { a = { reply: e?.response?.message ?? e?.message ?? (en ? 'Something went wrong, please say it again.' : 'कुछ गड़बड़ हो गई, फिर से बोलिए।'), intent: 'error' }; if (typeof a.reply !== 'string') a.reply = String(a.reply); }
    await this.db.q('INSERT INTO assistant_log(user_id, question, intent, reply) VALUES ($1,$2,$3,$4)', [u.userId, d.text, a.intent, a.reply.slice(0, 1000)]).catch(() => {});
    // every change goes through the central approval: stored, bound to this person, approved once, then executed by the server
    if (a.confirm) { const p = await this.ap.prepare(u, conv?.id ?? null, a.intent, a.reply, a.confirm); if (p) a.confirm = { ...a.confirm, ...p }; else a = { intent: a.intent + '.blocked', reply: en ? 'Sorry, I am not allowed to do this change.' : 'माफ़ कीजिए, यह बदलाव मुझे करने की अनुमति नहीं है।' }; }
    if (conv) { await this.chats.add(conv.id, 'user', d.text); await this.chats.add(conv.id, 'shree', a.reply, a.intent, a.confirm ? { action_id: a.confirm.action_id } : null); if (cx.next) await this.chats.setContext(conv.id, cx.next); }
    return { ...a, name: me?.first_name ?? null, lang: en ? 'en' : 'hi', conversation_id: conv?.id ?? null };
  }
  @Perm('audit.read') @Get('assistant/log') log(@Query('limit') l: string) {
    return this.db.q(`SELECT l.*, COALESCE(e.first_name || ' ' || COALESCE(e.last_name,''), u.email) who FROM assistant_log l LEFT JOIN users u ON u.id=l.user_id LEFT JOIN employees e ON e.id=u.employee_id ORDER BY l.id DESC LIMIT $1`, [Math.min(Number(l) || 200, 1000)]);
  }

  @Post('me/language') async lang(@Body() b: any, @User() u: AuthUser) {
    const d = pick(b, { language: { type: 'string', required: true, enum: ['hi', 'en', 'gu'] } });
    await this.db.q('UPDATE users SET language=$2 WHERE id=$1', [u.userId, d.language]); return { language: d.language };
  }

  private async sites() { return this.db.q('SELECT id, name, project_id FROM sites WHERE is_active'); }
  private async findSite(t: string) {
    const all = await this.db.q(`SELECT s.id, s.name, p.name project FROM sites s LEFT JOIN projects p ON p.id=s.project_id WHERE s.is_active`);
    const norm = (x: string) => x.toLowerCase().replace(/[^a-zऀ-ॿ ]/g, ' ');
    const words = norm(t).split(/\s+/).filter(w => w.length >= 3);
    const alias: Record<string, string[]> = { ayodhya: ['अयोध्या', 'ayodhya', 'ayodya'], divine: ['डिवाइन', 'divine', 'sanjan', 'संजान', 'सांजन', 'devin'], industrial: ['industrial', 'इंडस्ट्रियल', 'kuchrva', 'कुचरवा'], rukmani: ['रुक्मणी', 'रुकमणी', 'rukmani', 'rukhmani', 'daman', 'दमन'], head: ['head office', 'ऑफिस', 'office', 'हेड'] };
    for (const s of all) {
      const n = norm(`${s.name} ${s.project ?? ''}`);
      if (words.some(w => n.includes(w))) return s;
      for (const [k, al] of Object.entries(alias)) if (n.includes(k) && al.some(x => t.toLowerCase().includes(x))) return s;
    }
    return null;
  }
  private async findPerson(t: string, u: AuthUser) {
    const people = await this.tasks.assignable(u);
    const low = t.toLowerCase();
    return people.find((p: any) => { const f = String(p.name).split(' ')[0].toLowerCase(); return f.length >= 3 && (low.includes(f) || this.translit(low).includes(f)); }) ?? null;
  }
  /** very small Devanagari → Latin helper for names (वंश → vansh, रमेश → ramesh) */
  private translit(s: string) {
    const m: Record<string, string> = { 'अ': 'a', 'आ': 'a', 'इ': 'i', 'ई': 'i', 'उ': 'u', 'ऊ': 'u', 'ए': 'e', 'ऐ': 'ai', 'ओ': 'o', 'औ': 'au', 'क': 'k', 'ख': 'kh', 'ग': 'g', 'घ': 'gh', 'च': 'ch', 'छ': 'chh', 'ज': 'j', 'झ': 'jh', 'ट': 't', 'ठ': 'th', 'ड': 'd', 'ढ': 'dh', 'ण': 'n', 'त': 't', 'थ': 'th', 'द': 'd', 'ध': 'dh', 'न': 'n', 'प': 'p', 'फ': 'ph', 'ब': 'b', 'भ': 'bh', 'म': 'm', 'य': 'y', 'र': 'r', 'ल': 'l', 'व': 'v', 'श': 'sh', 'ष': 'sh', 'स': 's', 'ह': 'h', 'ा': 'a', 'ि': 'i', 'ी': 'i', 'ु': 'u', 'ू': 'u', 'े': 'e', 'ै': 'ai', 'ो': 'o', 'ौ': 'au', 'ं': 'n', 'ँ': 'n', '्': '', 'ृ': 'ri', 'ज़': 'z', 'क्ष': 'ksh' };
    return [...s].map(c => m[c] ?? c).join('').replace(/vansa/g, 'vansh');
  }
  /** "कल 11 बजे", "आज 3:30 बजे", "tomorrow 4 pm" → ISO start */
  private when(t: string): Date | null {
    const low = t.toLowerCase(); let day = istDate();
    if (has(low, 'परसों', 'day after')) day = new Date(Date.parse(day) + 2 * 86400000).toISOString().slice(0, 10);
    else if (has(low, 'कल', 'tomorrow', 'kal')) day = new Date(Date.parse(day) + 86400000).toISOString().slice(0, 10);
    let m = low.match(/(\d{1,2})(?:[:.](\d{2}))?\s*(?:बजे|baje|am|pm|o'?clock)/) ?? low.match(/(\d{1,2})[:.](\d{2})/);
    let h: number | null = null, min = 0;
    if (m) { h = Number(m[1]); min = Number(m[2] ?? 0); }
    else { for (const [w, n] of Object.entries(HI_NUM)) if (low.includes(`${w} बजे`) || low.includes(`${w} baje`)) { h = n; break; } }
    if (h == null) return null;
    if (has(low, 'pm', 'शाम', 'दोपहर') && h < 12) h += 12; else if (!has(low, 'am', 'सुबह') && h >= 1 && h <= 7) h += 12;   // "3 बजे" in office hours = 3 PM
    if (has(low, 'साढ़े', 'sadhe')) min = 30;
    return new Date(`${day}T${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}:00+05:30`);
  }

  /** Master Shree: pick the agent tool for a sentence (exact agent tools first, then the general ones). */
  private pickTool(text: string): { name: string; args?: any } | null { const a = matchAgentTool(text); if (a) return a; const t = matchTool(text); return t ? { name: t } : null; }
  private async useTool(p: { name: string; args?: any }, text: string, u: AuthUser, en: boolean, cx: any): Promise<Ans> {
    const project = await findProject(this.db, text, cx.project);
    const r: any = await runAgentTool(p.name, { db: this.db, u, en, project }, p.args ?? {});
    cx.next = { project: project ?? cx.project ?? null, tool: p.name };
    return { intent: r.intent, reply: r.reply, items: r.items, agent: r.agent } as any;
  }
  private async answer(text: string, u: AuthUser, en = false, depth = 0, cx: any = {}): Promise<Ans> {
    const t = text.toLowerCase(); const today = istDate(); const T = (h: string, e: string) => en ? e : h; const NO = en ? NO_EN : NO_HI; const NOPROF = T('आपका employee profile नहीं जुड़ा है।', 'Your employee profile is not linked.');
    // ---------- department agents: "agent ke sawal", "jawab …" (fills one empty detail), "sawal chhodo"
    const ag = await agentChat(this.db, this.audit, u, text, en); if (ag) return ag;
    // ---------- work commands with a confirm step (leave, WFH, permission, approvals, expense, advance, material, language, screens)
    // "show / tell / how many" questions about company data go to the read tools first (so "pending leave requests dikhao" is not taken as a leave application)
    const asks = /(dikhao|dikha|batao|bata|show|list|kitne|kitni|kaun|कितने|कितनी|दिखाओ|बताओ|कौन|report|रिपोर्ट|summary)/i.test(t) && !/(mujhe|muje|meri|mera|मुझे|मेरी|मेरा|\bmy\b|\bi\b)/i.test(t);
    const early = asks ? this.pickTool(text) : null;
    if (early) return this.useTool(early, text, u, en, cx);
    // ---------- festivals: "Diwali kab hai", "agle tyohar", "is mahine ke tyohar" (not "Diwali par chutti chahiye")
    const fq = festivalAsked(text);
    if (fq && !/(chutti|chhutti|leave|छुट्टी|wfh)/i.test(t)) return { intent: 'festival', reply: await festivalAnswer(this.db, fq, text, en ? 'en' : 'hi') };
    const act = await shreeActions({ db: this.db, engine: this.engine, approvals: this.approvals, u, text, en });
    if (act) return act;
    // ---------- date / day / time
    if (has(t, 'date', 'तारीख', 'tarikh', 'tareekh', 'तारिख', 'कौन सा दिन', 'kaun sa din', 'kya din', 'क्या दिन', 'what day', 'time kya', 'समय क्या', 'टाइम क्या', 'kitne baje', 'कितने बजे हैं', 'what time') && !has(t, 'meeting', 'मीटिंग', 'leave', 'छुट्टी', 'chutti')) {
      const n = new Date(); const d = n.toLocaleDateString(en ? 'en-IN' : 'hi-IN', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Kolkata' }); const tm = istTime(n);
      return { intent: 'date', reply: T(`आज ${d} है, अभी ${tm} हुए हैं।`, `Today is ${d}, the time is ${tm}.`) };
    }
    // ---------- commands first
    if (has(t, 'task दो', 'task do', 'काम दो', 'task de', 'assign', 'give a task', 'give task', 'टास्क दो', 'task देना', 'ko task')) {
      const p = await this.findPerson(text, u); if (!p) return { intent: 'task.create', reply: T('किसको task देना है? नाम साफ़ बोलिए, जैसे "Vansh को task दो कि कल तक cement भेजे"।', 'Whom should I give the task? Say the name clearly, e.g. "Assign Vansh a task that cement is sent by tomorrow".') };
      const title = text.replace(/.*?(कि|ki|that)\s+/i, '').replace(/^(.*?)(को|ko)\s+(task|काम|टास्क)\s+(दो|do|de|देना)\s*/i, '').trim() || text;
      const due = has(t, 'कल', 'tomorrow', 'kal') ? new Date(Date.parse(today) + 86400000).toISOString().slice(0, 10) : has(t, 'आज', 'today', 'aaj') ? today : undefined;
      const pri = has(t, 'urgent', 'जल्दी', 'ज़रूरी') ? 'urgent' : has(t, 'high', 'important', 'zaroori', 'ज़रूरी') ? 'high' : 'medium';
      const dueTxt = due ? (due === today ? T('आज', 'today') : T('कल', 'tomorrow')) : T('कोई तारीख नहीं', 'no date');
      // a change → only after the person approves it (central approval, checked again on the server when executed)
      return { intent: 'task.create', reply: T(`यह task बनाऊँ?\n• किसको: ${p.name}\n• काम: ${title}\n• कब तक: ${dueTxt}\n• Priority: ${pri}`, `Create this task?\n• For: ${p.name}\n• Task: ${title}\n• Due: ${dueTxt}\n• Priority: ${pri}`),
        confirm: { method: 'POST', path: '/tasks', body: { title: title.slice(0, 200), assigned_to: p.id, due_date: due, priority: pri }, success: T(`${p.name} को task दे दिया ✓ उन्हें सूचना चली गई।`, `Task given to ${p.name} ✓ They have been notified.`), open: 'tasks' } };
    }
    if (has(t, 'meeting लगाओ', 'meeting lagao', 'meeting fix', 'meeting book', 'मीटिंग लगाओ', 'मीटिंग', 'meeting rakh', 'meeting रखो', 'appointment', 'book a meeting', 'schedule a meeting', 'schedule meeting', 'set a meeting', 'set up a meeting', 'fix a meeting')) {
      const when = this.when(text);
      if (has(t, 'आज की', 'aaj ki', 'today', 'कल की', 'meetings बताओ', 'मीटिंग बताओ') && !when) return this.meetingsOf(u, has(t, 'कल की', 'kal ki', 'tomorrow') ? new Date(Date.parse(today) + 86400000).toISOString().slice(0, 10) : today, en);
      if (!when) return { intent: 'meeting.create', reply: T('किस दिन और कितने बजे? जैसे "कल 11 बजे Mehta Builders के साथ meeting लगाओ"।', 'Which day and what time? e.g. "Book a meeting with Mehta Builders tomorrow at 11 am".') };
      const hosts = await this.desk.listHosts(); const self = hosts.find((h: any) => h.id === u.userId);
      const host = self ?? hosts[0]; if (!host) return { intent: 'meeting.create', reply: T('Meeting के लिए अभी कोई Sir (host) set नहीं है।', 'No meeting host is set yet.') };
      if (!self && !can(u, 'meetings.request') && !can(u, '*')) return { intent: 'meeting.create', reply: NO };
      const withM = text.match(/\bwith\s+(.+?)(?:\s+(?:tomorrow|today|day after|at|on|for)\b|$)/i);
      const who = withM ? withM[1].trim() : text.replace(/.*?(बजे|baje|am|pm)\s*/i, '').replace(/(के साथ|ke sath|ke saath|with)?\s*(meeting|मीटिंग|appointment).*/i, '').trim() || 'Meeting';
      return { intent: 'meeting.create', reply: T(`यह meeting लगाऊँ?\n• किसके साथ: ${who}\n• कब: ${when.toLocaleDateString('hi-IN', { day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata' })} ${istTime(when)}\n• 30 मिनट`, `Book this meeting?\n• With: ${who}\n• When: ${when.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata' })} ${istTime(when)}\n• 30 minutes`),
        confirm: { method: 'POST', path: '/meetings', body: { host_user_id: host.id, visitor_name: who, start_at: when.toISOString(), minutes: 30, purpose: 'other' }, success: T(`${istTime(when)} बजे ${who} के साथ meeting लग गई ✓`, `Meeting with ${who} booked at ${istTime(when)} ✓`), open: 'meetings' } };
    }
    if (has(t, 'punch in', 'पंच इन', 'हाज़िरी लगाओ', 'हाजिरी लगाओ', 'attendance लगाओ', 'punch karo', 'punch करो')) return { intent: 'punch', reply: T('Punch screen खोल रही हूँ – selfie और location के साथ punch कर दीजिए।', 'Opening the punch screen – please punch with selfie and location.'), action: { type: 'go', tab: 0 } };

    // ---------- my own things (everyone)
    if (has(t, 'मेरी छुट्टी', 'meri chutti', 'leave बच', 'छुट्टी बच', 'leave balance', 'my leave', 'chutti bachi', 'छुट्टी कितनी')) {
      if (!u.employeeId) return { intent: 'me.leave', reply: NOPROF };
      const y = Number(today.slice(0, 4));
      const r = await this.db.q(`SELECT t.name, COALESCE(b.allocated,0) - COALESCE(b.used,0) available FROM leave_types t LEFT JOIN leave_balances b ON b.leave_type_id=t.id AND b.employee_id=$1 AND b.year=$2 WHERE t.is_active AND t.is_paid ORDER BY t.id`, [u.employeeId, y]);
      return { intent: 'me.leave', reply: r.length ? T(`आपकी बची छुट्टियाँ: ${r.map((x: any) => `${x.name} ${Number(x.available)}`).join(', ')}।`, `Your leave balance: ${r.map((x: any) => `${x.name} ${Number(x.available)}`).join(', ')}.`) : T('अभी कोई छुट्टी balance नहीं मिला।', 'No leave balance found yet.'), items: r };
    }
    if (has(t, 'मैं कितने दिन', 'main kitne din', 'मेरी हाज़िरी', 'मेरी हाजिरी', 'my attendance', 'meri attendance', 'इस महीने मैं')) {
      if (!u.employeeId) return { intent: 'me.att', reply: NOPROF };
      const r = await this.db.one(`SELECT count(*)::int days, count(*) FILTER (WHERE late_minutes > 0)::int late FROM attendance WHERE employee_id=$1 AND work_date >= date_trunc('month', $2::date) AND punch_in_at IS NOT NULL`, [u.employeeId, today]);
      return { intent: 'me.att', reply: T(`इस महीने आप ${r.days} दिन आए${r.late ? `, ${r.late} दिन late` : ''}।`, `This month you came ${r.days} days${r.late ? `, ${r.late} days late` : ''}.`) };
    }
    if (has(t, 'मेरे task', 'mere task', 'my task', 'मेरा काम', 'आज के task', 'aaj ke task', 'मेरे काम')) {
      if (!u.employeeId) return { intent: 'me.tasks', reply: NOPROF };
      const r = await this.db.q(`SELECT title, due_date FROM tasks WHERE assigned_to=$1 AND status = ANY('{open,in_progress,paused,reopened}') AND (recurrence IS NULL OR recurring_from IS NOT NULL) ORDER BY due_date NULLS LAST LIMIT 8`, [u.employeeId]);
      return { intent: 'me.tasks', reply: r.length ? T(`आपके ${r.length} task बाकी हैं: `, `You have ${r.length} pending tasks: `) + r.map((x: any, i: number) => `${i + 1}. ${x.title}${x.due_date ? ` (${x.due_date === today ? T('आज', 'today') : x.due_date})` : ''}`).join('; ') + T('।', '.') : T('आपका कोई task बाकी नहीं है 👍', 'You have no pending tasks 👍'), items: r, action: { type: 'open', page: 'tasks' } };
    }
    if (has(t, 'approval', 'अप्रूवल', 'मंज़ूरी', 'मंजूरी')) {
      if (!can(u, 'approvals.act') && !can(u, '*')) return { intent: 'approvals', reply: NO };
      const r = await this.db.q(`SELECT request_type FROM approval_tasks WHERE approver_user_id=$1 AND status='pending'`, [u.userId]);
      const c: Record<string, number> = {}; for (const x of r) c[x.request_type] = (c[x.request_type] ?? 0) + 1;
      return { intent: 'approvals', reply: r.length ? T(`आपके पास ${r.length} approval बाकी हैं: `, `You have ${r.length} pending approvals: `) + Object.entries(c).map(([k, n]) => `${n} ${(en ? { leave: 'leave', expense: 'expense', attendance_correction: 'attendance correction' } as any : { leave: 'छुट्टी', expense: 'ख़र्च', attendance_correction: 'हाज़िरी सुधार' } as any)[k] ?? k}`).join(', ') + T('।', '.') : T('कोई approval बाकी नहीं ✓', 'No approvals pending ✓'), action: { type: 'open', page: 'approvals' } };
    }
    if (has(t, 'meeting', 'मीटिंग')) return this.meetingsOf(u, has(t, 'कल', 'kal', 'tomorrow') ? new Date(Date.parse(today) + 86400000).toISOString().slice(0, 10) : today, en);
    if (has(t, 'visitor', 'मिलने आया', 'मिलने आए', 'milne aaya', 'मिलने कौन', 'कौन आया था')) {
      const hosts = await this.desk.listHosts(); const isHost = hosts.some((h: any) => h.id === u.userId);
      if (!isHost && !can(u, 'visitors.manage') && !can(u, '*')) return { intent: 'visitors', reply: NO };
      const r = await this.db.q(`SELECT x.name, x.company, v.purpose, v.status, v.created_at FROM visits v JOIN visitors x ON x.id=v.visitor_id WHERE (v.created_at AT TIME ZONE 'Asia/Kolkata')::date=$1 AND ($2 OR v.host_user_id=$3) ORDER BY v.id`, [today, !isHost || can(u, '*'), u.userId]);
      return { intent: 'visitors', reply: r.length ? T(`आज ${r.length} लोग मिलने आए: `, `${r.length} visitors today: `) + r.map((x: any) => `${x.name}${x.company ? ` (${x.company})` : ''} ${istTime(x.created_at)}`).join(', ') + T('।', '.') : T('आज अभी तक कोई visitor नहीं आया।', 'No visitors yet today.'), items: r };
    }

    // ---------- company data (rights checked)
    const site = await this.findSite(text);
    const materialWord = await this.db.q('SELECT id, name, unit FROM materials').then(ms => ms.find((m: any) => { const n = String(m.name).toLowerCase(); const first = n.split(/[\s(]/)[0]; return t.includes(first) || (first === 'cement' && has(t, 'सीमेंट')) || (first === 'steel' && has(t, 'स्टील', 'सरिया')) || (first === 'sand' && has(t, 'रेत', 'बालू')) || (first === 'bricks' && has(t, 'ईंट')); }));
    if (materialWord || has(t, 'stock', 'स्टॉक', 'material', 'मटेरियल', 'माल')) {
      if (!can(u, 'materials.read')) return { intent: 'material', reply: NO };
      const p: any[] = []; const w: string[] = ['st.qty <> 0'];
      if (materialWord) { p.push(materialWord.id); w.push(`st.material_id=$${p.length}`); }
      if (site) { p.push(site.id); w.push(`st.site_id=$${p.length}`); }
      const r = await this.db.q(`SELECT s.name site, m.name material, m.unit, st.qty FROM material_stock st JOIN sites s ON s.id=st.site_id JOIN materials m ON m.id=st.material_id WHERE ${w.join(' AND ')} ORDER BY s.name, m.name LIMIT 15`, p);
      if (!r.length) return { intent: 'material', reply: T(`${site ? site.name + ' पर ' : ''}${materialWord ? materialWord.name : 'material'} का stock नहीं मिला।`, `No stock of ${materialWord ? materialWord.name : 'material'} found${site ? ' at ' + site.name : ''}.`) };
      return { intent: 'material', reply: en ? 'Stock: ' + r.map((x: any) => `${x.material} ${Number(x.qty)} ${x.unit} at ${x.site}`).join(', ') + '.' : r.map((x: any) => `${x.site} पर ${x.material} ${Number(x.qty)} ${x.unit}`).join(', ') + ' बचा है।', items: r };
    }
    const attWords = has(t, 'आए', 'aaye', 'aaya', 'हाज़िर', 'हाजिर', 'present', 'attendance', 'हाज़िरी', 'हाजिरी', 'कौन है', 'kaun hai', 'कौन कौन', 'नहीं आया', 'nahi aaya', 'absent', 'late', 'लेट', 'काम पर');
    if (attWords || site) {
      if (!can(u, 'attendance.read')) return { intent: 'attendance', reply: NO + T(' आप सिर्फ़ अपनी हाज़िरी पूछ सकते हैं – "इस महीने मैं कितने दिन आया?"', ' You can ask only about your own attendance – "my attendance this month".') };
      const rows = await this.db.q(`SELECT e.id, e.first_name || ' ' || COALESCE(e.last_name,'') name, e.site_id, s.name site, a.punch_in_at, a.punch_out_at, a.late_minutes, a.in_site_id,
          EXISTS (SELECT 1 FROM leave_requests l WHERE l.employee_id=e.id AND l.status='approved' AND $1::date BETWEEN l.from_date AND l.to_date) on_leave
        FROM employees e LEFT JOIN sites s ON s.id=e.site_id LEFT JOIN attendance a ON a.employee_id=e.id AND a.work_date=$1 WHERE e.status IN ('active','on_notice','onboarding') AND NOT e.attendance_exempt`, [today]);
      const at = site ? rows.filter((r: any) => r.in_site_id === site.id || (!r.in_site_id && r.site_id === site.id)) : rows;
      const present = at.filter((r: any) => r.punch_in_at); const absent = at.filter((r: any) => !r.punch_in_at && !r.on_leave);
      if (has(t, 'नहीं आया', 'nahi aaya', 'absent', 'नहीं आए', 'nahi aaye', 'गैरहाज़िर')) return { intent: 'attendance.absent', reply: absent.length ? T(`${site ? site.name + ' पर ' : ''}${absent.length} लोग नहीं आए: `, `${absent.length} people absent${site ? ' at ' + site.name : ''}: `) + absent.map((r: any) => r.name.trim()).join(', ') + T('।', '.') : T('सब आ गए हैं ✓', 'Everyone is present ✓'), items: absent };
      if (has(t, 'late', 'लेट', 'देर')) { const l = present.filter((r: any) => r.late_minutes > 0); return { intent: 'attendance.late', reply: l.length ? T(`${l.length} लोग late आए: `, `${l.length} people came late: `) + l.map((r: any) => `${r.name.trim()} (${r.late_minutes} ${T('मिनट', 'min')})`).join(', ') + T('।', '.') : T('आज कोई late नहीं आया ✓', 'Nobody came late today ✓'), items: l }; }
      if (site || has(t, 'कौन', 'kaun', 'who')) return { intent: 'attendance.who', reply: present.length ? T(`${site ? site.name + ' पर ' : ''}अभी ${present.length} लोग हैं: `, `${present.length} people${site ? ' at ' + site.name : ''} now: `) + present.map((r: any) => `${r.name.trim()}${r.punch_out_at ? T(' (चले गए)', ' (left)') : ''}`).join(', ') + T('।', '.') : T(`${site ? site.name + ' पर ' : ''}आज अभी कोई नहीं आया।`, `Nobody has come${site ? ' to ' + site.name : ''} yet today.`), items: present };
      const leave = at.filter((r: any) => r.on_leave).length;
      return { intent: 'attendance.count', reply: T(`आज ${present.length} लोग आए, ${absent.length} नहीं आए${leave ? `, ${leave} छुट्टी पर` : ''}। कुल ${at.length} में से।`, `Today ${present.length} present, ${absent.length} absent${leave ? `, ${leave} on leave` : ''} – out of ${at.length}.`) };
    }
    if (has(t, 'ख़र्च', 'खर्च', 'kharch', 'expense', 'spent', 'spend', 'पैसा', 'kharcha')) {
      if (!can(u, 'expenses.read_all')) return { intent: 'expense', reply: NO };
      const r = await this.db.one(`SELECT COALESCE(sum(submitted_amount) FILTER (WHERE expense_date=$1),0) AS today, COALESCE(sum(submitted_amount) FILTER (WHERE expense_date >= date_trunc('month', $1::date)),0) AS month FROM expense_claims WHERE status NOT IN ('draft','rejected')`, [today]);
      return { intent: 'expense', reply: T(`आज का ख़र्च ₹${Number(r.today).toLocaleString('en-IN')}, इस महीने ₹${Number(r.month).toLocaleString('en-IN')}।`, `Spent today ₹${Number(r.today).toLocaleString('en-IN')}, this month ₹${Number(r.month).toLocaleString('en-IN')}.`) };
    }
    if (has(t, 'salary', 'सैलरी', 'तनख़्वाह', 'तनख्वाह', 'पगार', 'payroll')) {
      if (has(t, 'मेरी', 'meri', 'my')) { if (!u.employeeId) return { intent: 'salary', reply: NO }; const p = await this.db.one(`SELECT r.period, i.net FROM payroll_items i JOIN payroll_runs r ON r.id=i.payroll_run_id WHERE i.employee_id=$1 AND r.status='locked' ORDER BY r.period DESC LIMIT 1`, [u.employeeId]); return { intent: 'salary.me', reply: p ? T(`${p.period} की आपकी salary ₹${Number(p.net).toLocaleString('en-IN')} बनी।`, `Your salary for ${p.period}: ₹${Number(p.net).toLocaleString('en-IN')}.`) : T('अभी आपकी कोई salary slip नहीं बनी।', 'No salary slip yet.') }; }
      if (!can(u, 'payroll.run')) return { intent: 'salary', reply: NO };
      const p = await this.db.one(`SELECT period, total_net, employee_count, status FROM payroll_runs ORDER BY period DESC LIMIT 1`);
      return { intent: 'salary', reply: p ? T(`${p.period} की salary ₹${Number(p.total_net).toLocaleString('en-IN')} बनी, ${p.employee_count} लोगों की (${p.status})।`, `Salary for ${p.period}: ₹${Number(p.total_net).toLocaleString('en-IN')} for ${p.employee_count} people (${p.status}).`) : T('अभी कोई payroll नहीं बना।', 'No payroll yet.') };
    }
    if (has(t, 'task', 'टास्क', 'काम बाकी', 'pending काम')) {
      if (!can(u, 'tasks.manage')) return { intent: 'tasks', reply: NO + T(' "मेरे task" पूछिए।', ' Ask "my tasks".') };
      const r = await this.db.one(`SELECT count(*) FILTER (WHERE status = ANY('{open,in_progress,paused,reopened}') AND due_date < $1)::int late, count(*) FILTER (WHERE status='submitted')::int check, count(*) FILTER (WHERE status='completed' AND (completed_at AT TIME ZONE 'Asia/Kolkata')::date=$1)::int done FROM tasks WHERE recurrence IS NULL OR recurring_from IS NOT NULL`, [today]);
      return { intent: 'tasks', reply: T(`आज ${r.done} task पूरे हुए, ${r.late} देर से चल रहे हैं, ${r.check} check करने बाकी हैं।`, `Today ${r.done} tasks done, ${r.late} overdue, ${r.check} waiting for your check.`), action: { type: 'open', page: 'tasks' } };
    }
    if (/^\s*(hello|hi|hey|hii|namaste|नमस्ते|हेलो|हैलो|good morning|सुप्रभात)\b/i.test(t) && t.trim().split(/\s+/).length <= 4) { const fs = await festivalNow(this.db).catch(() => null); const g = fs?.season ? (en ? fs.season.en : fs.season.hi) + '\n' : ''; return { intent: 'hello', reply: g + T('नमस्ते! मैं Shree हूँ। हाज़िरी, task, material, meetings, visitors – कुछ भी पूछिए।', 'Hello! I am Shree. Ask me anything about attendance, tasks, material, meetings or visitors.') }; }
    // ---------- read tools: business numbers, dues, units, absent, leave, sales performance (only what the person's rights allow)
    const tool = this.pickTool(text);
    if (tool) return this.useTool(tool, text, u, en, cx);
    if (depth === 0 && await this.ai.ready()) {
      const plan = await this.ai.plan(text, en);
      if (plan.kind === 'tool') { const r = await this.useTool({ name: plan.name, args: { q: plan.project } }, plan.project ? `${plan.project} ${text}` : text, u, en, cx); return { ...r, intent: 'ai.' + r.intent }; }
      if (plan.kind === 'answer') return { intent: 'ai.answer', reply: plan.text };
      if (plan.kind === 'command') { const r = await this.answer(plan.text, u, en, 1, cx); if (r.intent !== 'unknown') return { ...r, intent: 'ai.' + r.intent }; }
      if (plan.kind === 'attendance') return { ...(await this.attendanceOn(plan, u, en)), intent: 'ai.attendance' };
      if (plan.kind === 'person_tasks') return { ...(await this.personTasks(plan.person, u, en)), intent: 'ai.person_tasks' };
      return { intent: 'ai.unknown', reply: T('माफ़ कीजिए, यह समझ नहीं आया। थोड़ा और साफ़ बोलिए – जैसे "आज कितने लोग आए?" या "मेरे task"।', 'Sorry, I did not get that. Please say it a little more clearly – e.g. "How many came today?" or "my tasks".') };
    }
    return { intent: 'unknown', reply: T('माफ़ कीजिए, यह समझ नहीं आया। ऐसे पूछिए: "आज कितने लोग आए?", "Ayodhya पर कौन है?", "Sanjan पर cement कितना है?", "मेरे task बताओ", "Vansh को task दो कि…", "कल 11 बजे meeting लगाओ"।', 'Sorry, I did not understand. Try: "How many present today?", "Who is at Ayodhya?", "Cement stock at Sanjan", "My tasks", "Assign Vansh a task that…", "Book a meeting tomorrow at 11 am".') };
  }

  /** Attendance on a day / date range, for the company, a site or one person – with the asking person's rights. */
  private async attendanceOn(pl: { date: string; to?: string; site?: string; person?: string; what: string }, u: AuthUser, en: boolean): Promise<Ans> {
    const T = (h: string, e: string) => en ? e : h; const from = pl.date, to = pl.to && pl.to >= pl.date ? pl.to : pl.date;
    if ((Date.parse(to) - Date.parse(from)) / 864e5 > 62) return { intent: 'attendance', reply: T('दो महीने से छोटी अवधि पूछिए।', 'Please ask for less than two months.') };
    const fmt = (d: string) => new Date(d + 'T12:00:00+05:30').toLocaleDateString(en ? 'en-IN' : 'hi-IN', { day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata' });
    const span = from === to ? fmt(from) : `${fmt(from)} – ${fmt(to)}`;
    if (pl.person) {
      const p = await this.db.one(`SELECT id, first_name || ' ' || COALESCE(last_name,'') AS name FROM employees WHERE status IN ('active','on_notice','onboarding') AND (lower(first_name) = lower($1) OR lower(first_name || ' ' || COALESCE(last_name,'')) LIKE lower($1) || '%') ORDER BY id LIMIT 1`, [pl.person.trim()]);
      if (!p) return { intent: 'attendance', reply: T(`"${pl.person}" नाम का कर्मचारी नहीं मिला।`, `No employee named "${pl.person}".`) };
      if (p.id !== u.employeeId && !can(u, 'attendance.read')) return { intent: 'attendance', reply: en ? NO_EN : NO_HI };
      const r = await this.db.q(`SELECT work_date::text d, punch_in_at, late_minutes FROM attendance WHERE employee_id=$1 AND work_date BETWEEN $2 AND $3 AND punch_in_at IS NOT NULL ORDER BY work_date`, [p.id, from, to]);
      if (from === to) return { intent: 'attendance', reply: r.length ? T(`${p.name.trim()} ${span} को ${istTime(r[0].punch_in_at)} आए${r[0].late_minutes > 0 ? ` (${r[0].late_minutes} मिनट late)` : ''}।`, `${p.name.trim()} came at ${istTime(r[0].punch_in_at)} on ${span}${r[0].late_minutes > 0 ? ` (${r[0].late_minutes} min late)` : ''}.`) : T(`${p.name.trim()} ${span} को नहीं आए (punch नहीं है)।`, `${p.name.trim()} did not punch in on ${span}.`) };
      const late = r.filter((x: any) => x.late_minutes > 0).length;
      return { intent: 'attendance', reply: T(`${p.name.trim()} ${span} में ${r.length} दिन आए${late ? `, ${late} दिन late` : ''}।`, `${p.name.trim()} came ${r.length} days in ${span}${late ? `, ${late} days late` : ''}.`) };
    }
    if (!can(u, 'attendance.read')) return { intent: 'attendance', reply: (en ? NO_EN : NO_HI) + T(' अपनी हाज़िरी पूछ सकते हैं।', ' You can ask about your own attendance.') };
    const site = pl.site ? await this.findSite(pl.site) : null;
    if (from !== to) {
      const r = await this.db.one(`SELECT count(*)::int n, count(*) FILTER (WHERE a.late_minutes > 0)::int late, count(DISTINCT a.employee_id)::int people FROM attendance a JOIN employees e ON e.id=a.employee_id WHERE a.work_date BETWEEN $1 AND $2 AND a.punch_in_at IS NOT NULL ${site ? 'AND COALESCE(a.in_site_id, e.site_id)=$3' : ''}`, site ? [from, to, site.id] : [from, to]);
      return { intent: 'attendance', reply: T(`${span}${site ? ` ${site.name} पर` : ''}: ${r.people} लोग आए, कुल ${r.n} हाज़िरी, ${r.late} बार late।`, `${span}${site ? ` at ${site.name}` : ''}: ${r.people} people came, ${r.n} attendances, ${r.late} late.`) };
    }
    const rows = await this.db.q(`SELECT e.first_name || ' ' || COALESCE(e.last_name,'') AS name, a.punch_in_at, a.late_minutes, COALESCE(a.in_site_id, e.site_id) site_id,
        EXISTS (SELECT 1 FROM leave_requests l WHERE l.employee_id=e.id AND l.status='approved' AND $1::date BETWEEN l.from_date AND l.to_date) on_leave
      FROM employees e LEFT JOIN attendance a ON a.employee_id=e.id AND a.work_date=$1 WHERE e.status IN ('active','on_notice','onboarding') AND NOT e.attendance_exempt AND e.joining_date <= $1`, [from]);
    const at = site ? rows.filter((r: any) => r.site_id === site.id) : rows; const present = at.filter((r: any) => r.punch_in_at), absent = at.filter((r: any) => !r.punch_in_at && !r.on_leave);
    const names = (xs: any[]) => xs.slice(0, 12).map((x: any) => x.name.trim()).join(', ') + (xs.length > 12 ? ` +${xs.length - 12}` : '');
    if (pl.what === 'late') { const l = present.filter((r: any) => r.late_minutes > 0); return { intent: 'attendance', reply: l.length ? T(`${span} को ${l.length} लोग late आए: ${names(l)}।`, `${l.length} came late on ${span}: ${names(l)}.`) : T(`${span} को कोई late नहीं आया।`, `Nobody was late on ${span}.`) }; }
    if (pl.what === 'absent') return { intent: 'attendance', reply: absent.length ? T(`${span} को ${absent.length} लोग नहीं आए: ${names(absent)}।`, `${absent.length} did not come on ${span}: ${names(absent)}.`) : T(`${span} को सब आए।`, `Everyone came on ${span}.`) };
    if (pl.what === 'who') return { intent: 'attendance', reply: present.length ? T(`${span}${site ? ` ${site.name} पर` : ''} ${present.length} लोग आए: ${names(present)}।`, `${present.length} came${site ? ` at ${site.name}` : ''} on ${span}: ${names(present)}.`) : T(`${span} को कोई नहीं आया।`, `Nobody came on ${span}.`) };
    return { intent: 'attendance', reply: T(`${span}${site ? ` ${site.name} पर` : ''}: ${present.length} आए, ${absent.length} नहीं आए – कुल ${at.length} में से।`, `${span}${site ? ` at ${site.name}` : ''}: ${present.length} came, ${absent.length} absent – out of ${at.length}.`) };
  }
  /** Open tasks of someone the asking person may give work to (their juniors, or everyone for task managers). */
  private async personTasks(name: string, u: AuthUser, en: boolean): Promise<Ans> {
    const T = (h: string, e: string) => en ? e : h; const p = await this.findPerson(name, u);
    if (!p) return { intent: 'tasks.person', reply: T(`"${name}" आपकी टीम में नहीं मिले, या उनके काम देखने का access आपके पास नहीं है।`, `"${name}" is not in your team, or you cannot see their work.`) };
    const r = await this.db.q(`SELECT title, due_date, status FROM tasks WHERE assigned_to=$1 AND status = ANY('{open,in_progress,paused,reopened,submitted}') AND (recurrence IS NULL OR recurring_from IS NOT NULL) ORDER BY due_date NULLS LAST LIMIT 8`, [p.id]);
    const dd = (d: any) => d ? new Date(d).toLocaleDateString(en ? 'en-IN' : 'hi-IN', { day: 'numeric', month: 'short' }) : '';
    return { intent: 'tasks.person', reply: r.length ? T(`${p.name.trim()} के ${r.length} काम बाकी हैं: `, `${p.name.trim()} has ${r.length} open tasks: `) + r.map((x: any, i: number) => `${i + 1}. ${x.title}${x.due_date ? ` (${dd(x.due_date)})` : ''}${x.status === 'submitted' ? T(' – check करना बाकी', ' – waiting for check') : ''}`).join('; ') : T(`${p.name.trim()} का कोई काम बाकी नहीं है।`, `${p.name.trim()} has no open tasks.`) };
  }

  private async meetingsOf(u: AuthUser, day: string, en = false): Promise<Ans> {
    const r = await this.db.q(`SELECT title, start_at, status FROM meetings WHERE (host_user_id=$1 OR requested_by=$1) AND (start_at AT TIME ZONE 'Asia/Kolkata')::date=$2 AND status IN ('requested','approved') AND kind='meeting' ORDER BY start_at`, [u.userId, day]);
    const today = day === istDate(); const label = en ? (today ? 'Today' : 'Tomorrow') : today ? 'आज' : 'कल';
    return { intent: 'meetings', reply: r.length ? `${label} ${r.length} meetings: ${r.map((m: any) => `${istTime(m.start_at)} ${m.title}${m.status === 'requested' ? (en ? ' (awaiting reply)' : ' (जवाब बाकी)') : ''}`).join(', ')}${en ? '.' : '।'}` : en ? `No meetings ${today ? 'today' : 'tomorrow'}.` : `${label} कोई meeting नहीं।`, items: r, action: { type: 'open', page: 'meetings' } };
  }
}
