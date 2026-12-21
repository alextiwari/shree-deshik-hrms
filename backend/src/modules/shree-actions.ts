import { Db } from '../core/db';
import { AuthUser, can } from '../core/auth';
import { Approvals } from '../core/approvals';
import { LeaveEngine } from './leave-engine';
import { istDate } from './calc';

/**
 * Shree "work" commands: she fills the form from what was said, shows a summary and waits for "yes".
 * The phone / website then calls the normal API with the person's own login → every rule and permission still applies.
 *   { reply, intent, confirm: { method, path, body, success, cancel } }   or   { reply, intent, action }
 */
export type ShreeAns = { reply: string; intent: string; action?: any; confirm?: { method: 'POST' | 'PATCH'; path: string; body: any; success: string; open?: string } };
type Ctx = { db: Db; engine: LeaveEngine; approvals: Approvals; u: AuthUser; text: string; en: boolean };

const has = (t: string, ...w: string[]) => w.some(x => t.includes(x));
const NUM: Record<string, number> = { ek: 1, do: 2, teen: 3, tin: 3, char: 4, chaar: 4, paanch: 5, panch: 5, chhe: 6, che: 6, saat: 7, sat: 7, aath: 8, nau: 9, das: 10,
  'एक': 1, 'दो': 2, 'तीन': 3, 'चार': 4, 'पांच': 5, 'पाँच': 5, 'छह': 6, 'छः': 6, 'सात': 7, 'आठ': 8, 'नौ': 9, 'दस': 10,
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, 'aadha': 0.5, 'आधा': 0.5 };
const MONTHS: Record<string, number> = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12, 'जनवरी': 1, 'फरवरी': 2, 'मार्च': 3, 'अप्रैल': 4, 'मई': 5, 'जून': 6, 'जुलाई': 7, 'अगस्त': 8, 'सितंबर': 9, 'अक्टूबर': 10, 'नवंबर': 11, 'दिसंबर': 12 };
const WEEK: [number, string[]][] = [[0, ['sunday', 'ravivar', 'itvar', 'रविवार', 'इतवार']], [1, ['monday', 'somvar', 'सोमवार']], [2, ['tuesday', 'mangalvar', 'मंगलवार']], [3, ['wednesday', 'budhvar', 'बुधवार']],
  [4, ['thursday', 'guruvar', 'गुरुवार']], [5, ['friday', 'shukravar', 'शुक्रवार']], [6, ['saturday', 'shanivar', 'शनिवार']]];
const addDays = (d: string, n: number) => new Date(Date.parse(d + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10);
const fmt = (d: string, en: boolean) => new Date(d + 'T00:00:00Z').toLocaleDateString(en ? 'en-IN' : 'hi-IN', { day: 'numeric', month: 'short', weekday: 'short', timeZone: 'UTC' });
const numOf = (w: string) => /^\d+(\.\d+)?$/.test(w) ? Number(w) : NUM[w] ?? null;

/** "kal se 2 din", "15 tarikh se 17 tak", "5 dec se 7 dec", "agle monday", "parso" → { from, to } */
export function parseDates(text: string): { from: string | null; to: string | null; days: number | null } {
  const t = text.toLowerCase(); const today = istDate(); let from: string | null = null, to: string | null = null, days: number | null = null;
  const dates: string[] = [];
  for (const m of t.matchAll(/(\d{1,2})(?:\s*[/-]\s*(\d{1,2}))?\s*(?:tarikh|तारीख|th|st|nd|rd)?\s*(jan\w*|feb\w*|mar\w*|apr\w*|may\b|jun\w*|jul\w*|aug\w*|sep\w*|oct\w*|nov\w*|dec\w*|जनवरी|फरवरी|मार्च|अप्रैल|मई|जून|जुलाई|अगस्त|सितंबर|अक्टूबर|नवंबर|दिसंबर)?/g)) {
    const day = Number(m[1]); const tail = t.slice((m.index ?? 0) + m[0].length, (m.index ?? 0) + m[0].length + 14);
    const isDate = !!m[2] || !!m[3] || /tarikh|तारीख|th\b|st\b|nd\b|rd\b/.test(m[0]) || /^\s*(se|से|to|tak|तक|ko|को|-)/.test(tail);
    if (!isDate || day < 1 || day > 31 || /^\s*(din|दिन|day|ghant|घंट|hour|baje|बजे|min|मिनट|bag|rs|₹)/.test(tail)) continue;
    let month = m[2] ? Number(m[2]) : m[3] ? MONTHS[m[3].slice(0, m[3].match(/[a-z]/) ? 3 : 20)] ?? null : null;
    let y = Number(today.slice(0, 4)); const cm = Number(today.slice(5, 7));
    if (!month) { month = cm; if (day < Number(today.slice(8, 10))) { month++; if (month > 12) { month = 1; y++; } } }
    else if (month < cm) y++;
    dates.push(`${y}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`);
  }
  if (dates.length) { from = dates[0]; if (dates.length > 1) to = dates[1]; }
  if (!from) {
    if (has(t, 'parso', 'परसों', 'day after')) from = addDays(today, 2);
    else if (has(t, 'kal', 'कल', 'tomorrow')) from = addDays(today, 1);
    else if (has(t, 'aaj', 'आज', 'today', 'abhi', 'अभी')) from = today;
    else for (const [wd, names] of WEEK) if (names.some(n => t.includes(n))) {
      const cur = new Date(today + 'T00:00:00Z').getUTCDay(); let diff = (wd - cur + 7) % 7; if (diff === 0) diff = 7; from = addDays(today, diff); break;
    }
  }
  const dd = t.match(/(\d+(?:\.\d+)?|ek|do|teen|tin|char|chaar|paanch|panch|chhe|saat|aath|nau|das|एक|दो|तीन|चार|पांच|पाँच|छह|सात|आठ|नौ|दस|one|two|three|four|five|six|seven|eight|nine|ten)\s*(din|दिन|days?)/);
  if (dd) days = numOf(dd[1]);
  if (has(t, 'hafta', 'हफ्ता', 'हफ़्ता', 'week') && !days) days = 7;
  if (from && !to && days && days >= 1) to = addDays(from, Math.ceil(days) - 1);
  return { from, to, days };
}

function reasonOf(text: string, en: boolean, fallback: [string, string]) {
  let r = ' ' + text + ' ';
  const cut = [/\b(shree|shri)\b|श्री/gi, /(please|plz|pls|kripya|कृपया)/gi,
    /(mujhe|muje|mere ko|मुझे|i want|i need|i will take|i'?ll take)\s*(ek|1|do|2)?\s*(leave|chutti|chhutti|छुट्टी|wfh|half day)?\s*(lena|leni|chahiye|चाहिए|लेनी|लेना|lunga|लूँगा|लूंगा|to take|a)?\s*(hai|है|h)?/gi,
    /(meri|मेरी|my)?\s*(leave|chutti|chhutti|छुट्टी)?\s*(application|aavedan|आवेदन|form)?\s*(bhar do|bhardo|bharo|bhar|laga do|lagao|apply kar(o|do)?|daal do|डाल दो|भर दो|लगा दो|apply)\b/gi, /\b(mera|meri|mere|मेरा|मेरी|मेरे)\b/gi,
    /(aaj|kal|parso|आज|कल|परसों|today|tomorrow)\s*(se|से|from)?/gi, /\d{1,2}\s*(tarikh|तारीख)?\s*(se|से|tak|तक|to)/gi,
    /(\d+|ek|do|teen|char|paanch|एक|दो|तीन|चार|पांच)\s*(din|दिन|days?)\s*(ke liye|के लिए|for)?/gi, /(for|ke liye|के लिए)\s*(\d+|two|three)\s*days?/gi,
    /\b(leave|chutti|chhutti)\b|छुट्टी/gi, /\b(main|mai|मैं|i am|i'm)\b/gi, /(aadha|adha|आधा)\s*(din|दिन)|half day/gi, /(shaam|subah|dopahar|शाम|सुबह|दोपहर)\s*(ko|को|ke baad|के बाद)?/gi,
    /(\d+(\.\d+)?|ek|do|teen|aadha|एक|दो|तीन)\s*(ghante|ghanta|ghanto|घंटे|घंटा|hours?|hrs?)/gi, /\b(chahiye|chaiye|चाहिए|need|want)\b/gi, /(next|agle|agla|अगले|अगला)?\s*(monday|tuesday|wednesday|thursday|friday|saturday|sunday|somvar|mangalvar|budhvar|guruvar|shukravar|shanivar|ravivar|सोमवार|मंगलवार|बुधवार|गुरुवार|शुक्रवार|शनिवार|रविवार)\s*(se|से|ko|को)?/gi, /(ek|one|1)?\s*(hafta|हफ्ता|हफ़्ता|week)\s*(ke liye|के लिए)?/gi, /(late|der se|देर से)\s*(aaunga|aunga|aaungi|आऊँगा|आऊंगा)/gi, /(jaldi|जल्दी)\s*(jaana|jana|jaunga|जाना|जाऊँगा)/gi, /(ghar se kaam|work from home|wfh|घर से काम)\s*(karunga|करूँगा)?/gi, /\b(mera|meri|मेरा|मेरी)\s*$/gi, /\s(hai|है|hu|hoon|हूँ|हूं)\s*$/gi];
  for (const c of cut) r = r.replace(c, ' ');
  r = r.replace(/[,.!?।]+/g, ' ').replace(/\s+/g, ' ').trim();
  return r.length >= 4 ? r[0].toUpperCase() + r.slice(1) : (en ? fallback[1] : fallback[0]);
}

const pending = new Map<number, { text: string; at: number }>();
export async function shreeActions(x: Ctx): Promise<ShreeAns | null> {
  const { db, u, en } = x; let text = x.text;
  // follow-up: Shree asked "from which day?" and the person answers only the date ("kal se") → join with the earlier sentence
  const p0 = pending.get(u.userId); pending.delete(u.userId);
  if (p0 && Date.now() - p0.at < 5 * 60000 && parseDates(text).from && text.split(/\s+/).length <= 8) text = `${p0.text} ${text}`; const t = text.toLowerCase(); const T = (h: string, e: string) => en ? e : h; const today = istDate();

  // ---------- language by voice
  const toEn = has(t, 'english mein', 'english me', 'english में', 'in english', 'switch to english', 'english karo', 'अंग्रेज़ी में', 'अंग्रेजी में');
  const toHi = has(t, 'hindi mein', 'hindi me', 'हिंदी में', 'हिन्दी में', 'in hindi', 'switch to hindi', 'hindi karo');
  const toGu = has(t, 'gujarati', 'ગુજરાતી', 'गुजराती');
  if ((toEn || toHi || toGu) && has(t, 'baat', 'बात', 'bolo', 'बोलो', 'karo', 'करो', 'switch', 'language', 'bhasha', 'भाषा', 'speak', 'talk', 'change', 'ma ', 'માં', 'mein', 'में', 'in ')) {
    const lang = toEn ? 'en' : toGu ? 'gu' : 'hi';
    await db.q('UPDATE users SET language=$2 WHERE id=$1', [u.userId, lang]);
    return { intent: 'lang', action: { type: 'set_lang', lang }, reply: lang === 'en' ? 'Done! I will speak English now, and the app is in English. 🙏' : lang === 'gu' ? 'સારું! હવે એપ ગુજરાતીમાં છે. 🙏' : 'ठीक है! अब मैं हिंदी में बात करूँगी, और app भी हिंदी में है। 🙏' };
  }

  // ---------- business numbers for owners: dues, collection, bookings, available units (optionally of one project)
  if ((can(u, 'reports.read') || can(u, 'accounts.read') || can(u, '*')) && has(t, 'bakaya', 'baaki', 'baki', 'बकाया', 'बाकी', 'dues', 'due', 'vasooli', 'vasuli', 'वसूली', 'collection', 'booking', 'बुकिंग', 'available', 'khali', 'खाली', 'sales', 'बिक्री', 'bikri')
    && has(t, 'kitna', 'kitni', 'kitne', 'कितना', 'कितनी', 'कितने', 'how much', 'how many', 'batao', 'बताओ', 'total', 'कुल', 'kul', 'report')
    && !has(t, 'leave', 'chutti', 'chhutti', 'छुट्टी', 'salary', 'पगार', 'tankha', 'kharcha', 'expense')) {
    const projs = await db.q('SELECT id, name FROM projects WHERE archived_at IS NULL'); const pr = projs.find((p: any) => p.name.toLowerCase().split(/\s+/).some((w: string) => w.length > 3 && t.includes(w)));
    const P = pr ? `AND x.project_id=${Number(pr.id)}` : ''; const month = has(t, 'is mahine', 'इस महीने', 'this month', 'mahine', 'महीने'); const from = month ? today.slice(0, 8) + '01' : '2000-01-01';
    const r = await db.one(`SELECT count(*) FILTER (WHERE b.booked_on >= $1)::int bookings, COALESCE(sum(b.price-b.discount) FILTER (WHERE b.booked_on >= $1),0)::float value,
        COALESCE((SELECT sum(rc.amount) FROM crm_receipts rc JOIN crm_bookings bb ON bb.id=rc.booking_id JOIN crm_units xx ON xx.id=bb.unit_id WHERE bb.status='active' AND rc.verified_at IS NOT NULL AND rc.paid_on >= $1 ${P.replace(/x\./g, 'xx.')}),0)::float collected,
        COALESCE(sum(b.price-b.discount),0)::float total_value FROM crm_bookings b JOIN crm_units x ON x.id=b.unit_id WHERE b.status='active' ${P}`, [from]);
    const tot = await db.one(`SELECT COALESCE(sum(rc.amount),0)::float s FROM crm_receipts rc JOIN crm_bookings b ON b.id=rc.booking_id JOIN crm_units x ON x.id=b.unit_id WHERE b.status='active' AND rc.verified_at IS NOT NULL ${P}`);
    const due = await db.one(`SELECT COALESCE(sum(GREATEST(d - g, 0)),0)::float s, count(*) FILTER (WHERE d > g + 1)::int n FROM (SELECT (SELECT COALESCE(sum(s.amount),0) FROM crm_booking_schedule s WHERE s.booking_id=b.id AND s.due_date <= CURRENT_DATE) d,
        (SELECT COALESCE(sum(rc.amount),0) FROM crm_receipts rc WHERE rc.booking_id=b.id AND rc.verified_at IS NOT NULL) g FROM crm_bookings b JOIN crm_units x ON x.id=b.unit_id WHERE b.status='active' ${P}) z`);
    const av = await db.one(`SELECT count(*) FILTER (WHERE status='available')::int a, count(*)::int t FROM crm_units x WHERE true ${P}`);
    const L = (v: number) => v >= 1e7 ? `₹${(v / 1e7).toFixed(2)} Cr` : v >= 1e5 ? `₹${(v / 1e5).toFixed(1)} L` : `₹${Math.round(v).toLocaleString('en-IN')}`;
    const where = pr ? pr.name : T('सभी projects', 'all projects'); const per = month ? T('इस महीने', 'this month') : T('अब तक', 'till date');
    return { intent: 'business', reply: T(`📊 ${where} (${per}):\n• Booking: ${r.bookings} (${L(r.value)})\n• वसूली: ${L(r.collected)}\n• Due हो चुका बकाया: ${L(due.s)} – ${due.n} buyers\n• कुल बाकी (पूरी कीमत में से): ${L(r.total_value - tot.s)}\n• खाली units: ${av.a} / ${av.t}`,
      `📊 ${where} (${per}):\n• Bookings: ${r.bookings} (${L(r.value)})\n• Collected: ${L(r.collected)}\n• Overdue dues: ${L(due.s)} – ${due.n} buyers\n• Balance of total price: ${L(r.total_value - tot.s)}\n• Units available: ${av.a} / ${av.t}`) };
  }

  // ---------- birthdays
  if (has(t, 'birthday', 'birth day', 'bday', 'janamdin', 'janmdin', 'जन्मदिन', 'जनमदिन', 'वर्षगांठ')) {
    const tom = has(t, 'kal', 'कल', 'tomorrow'); const month = has(t, 'mahine', 'महीने', 'month');
    const d = tom ? addDays(today, 1) : today;
    const rows = month
      ? await db.q(`SELECT first_name || ' ' || COALESCE(last_name,'') name, to_char(date_of_birth,'DD Mon') d FROM employees WHERE status <> 'exited' AND extract(month from date_of_birth)=extract(month from $1::date) ORDER BY extract(day from date_of_birth)`, [d])
      : await db.q(`SELECT first_name || ' ' || COALESCE(last_name,'') name FROM employees WHERE status <> 'exited' AND to_char(date_of_birth,'MM-DD')=to_char($1::date,'MM-DD')`, [d]);
    const names = rows.map((r: any) => month ? `${r.name.trim()} (${r.d})` : r.name.trim());
    const when = month ? T('इस महीने', 'This month') : tom ? T('कल', 'Tomorrow') : T('आज', 'Today');
    return { intent: 'birthday', reply: names.length ? T(`🎂 ${when} जन्मदिन: ${names.join(', ')}। Wish करना न भूलें!`, `🎂 ${when}'s birthdays: ${names.join(', ')}. Don't forget to wish!`) : T(`${when} किसी का जन्मदिन नहीं है।`, `No birthdays ${month ? 'this month' : tom ? 'tomorrow' : 'today'}.`) };
  }

  // ---------- who is on leave
  if (has(t, 'chutti par', 'chhutti par', 'छुट्टी पर', 'on leave', 'leave par', 'leave pe', 'छुट्टी पे') && has(t, 'kaun', 'कौन', 'who', 'kon', 'kitne', 'कितने')) {
    if (!can(u, 'leave.read') && !can(u, 'attendance.read') && !can(u, 'leave.manage') && !can(u, '*')) return { intent: 'leave.who', reply: T('माफ़ कीजिए, यह जानकारी आपके access में नहीं है।', 'Sorry, this information is not in your access.') };
    const d = has(t, 'kal', 'कल', 'tomorrow') ? addDays(today, 1) : today;
    const r = await db.q(`SELECT e.first_name || ' ' || COALESCE(e.last_name,'') name, l.request_kind, l.status FROM leave_requests l JOIN employees e ON e.id=l.employee_id WHERE l.status IN ('approved','pending') AND $1::date BETWEEN l.from_date AND l.to_date ORDER BY l.status`, [d]);
    return { intent: 'leave.who', reply: r.length ? T(`${d === today ? 'आज' : 'कल'} छुट्टी पर: `, `On leave ${d === today ? 'today' : 'tomorrow'}: `) + r.map((x: any) => `${x.name.trim()}${x.request_kind === 'wfh' ? ' (WFH)' : x.request_kind === 'half_day' ? T(' (आधा दिन)', ' (half day)') : ''}${x.status === 'pending' ? T(' – मंज़ूरी बाकी', ' – pending') : ''}`).join(', ') : T('कोई छुट्टी पर नहीं है ✓', 'Nobody is on leave ✓') };
  }

  // ---------- cancel my leave
  if (has(t, 'cancel', 'कैंसल', 'radd', 'रद्द', 'wapas lo', 'वापस लो') && has(t, 'leave', 'chutti', 'chhutti', 'छुट्टी', 'wfh')) {
    if (!u.employeeId) return { intent: 'leave.cancel', reply: T('आपका employee profile नहीं जुड़ा है।', 'Your employee profile is not linked.') };
    const { from } = parseDates(text);
    const l = await db.one(`SELECT l.id, l.request_no, l.from_date, l.to_date, l.status, COALESCE(lt.name, 'WFH') type FROM leave_requests l LEFT JOIN leave_types lt ON lt.id=l.leave_type_id
      WHERE l.employee_id=$1 AND l.status IN ('pending','approved') AND l.to_date >= $2::date ${from ? 'AND $3::date BETWEEN l.from_date AND l.to_date' : ''} ORDER BY l.from_date LIMIT 1`, from ? [u.employeeId, today, from] : [u.employeeId, today]);
    if (!l) return { intent: 'leave.cancel', reply: T('कोई आने वाली leave नहीं मिली जिसे cancel किया जा सके।', 'No upcoming leave found to cancel.') };
    return { intent: 'leave.cancel', reply: T(`यह leave cancel करूँ?\n${l.type} · ${fmt(String(l.from_date).slice(0, 10), en)}${l.to_date !== l.from_date ? ` – ${fmt(String(l.to_date).slice(0, 10), en)}` : ''} (${l.request_no}, ${l.status === 'approved' ? 'मंज़ूर' : 'pending'})`, `Cancel this leave?\n${l.type} · ${fmt(String(l.from_date).slice(0, 10), en)}${l.to_date !== l.from_date ? ` – ${fmt(String(l.to_date).slice(0, 10), en)}` : ''} (${l.request_no}, ${l.status})`),
      confirm: { method: 'POST', path: `/me/leave/${l.id}/cancel`, body: { reason: T('Shree से cancel किया', 'Cancelled via Shree') }, success: T('Leave cancel हो गई ✓', 'Leave cancelled ✓') } };
  }

  // ---------- apply leave / WFH / half day / late-coming / early-going
  const wantsWfh = has(t, 'ghar se kaam', 'ghar se kam', 'घर से काम', 'work from home', 'wfh');
  const wantsHalf = has(t, 'half day', 'aadha din', 'adha din', 'आधा दिन', 'हाफ डे', 'half-day');
  const wantsLate = has(t, 'late aaunga', 'late aunga', 'late aaungi', 'der se aaunga', 'der se aunga', 'देर से आऊँगा', 'देर से आऊंगा', 'late आऊँगा', 'late आऊंगा', 'will be late', 'come late');
  const wantsEarly = has(t, 'jaldi jaana', 'jaldi jana', 'jaldi jaunga', 'जल्दी जाना', 'जल्दी जाऊँगा', 'जल्दी जाऊंगा', 'early jaunga', 'leave early', 'go early', 'early jana');
  const wantsLeave = has(t, 'leave', 'chutti', 'chhutti', 'छुट्टी', 'अवकाश', 'off chahiye', 'day off') && !has(t, 'bachi', 'बची', 'balance', 'kitni', 'कितनी', 'how many', 'cancel', 'approve', 'reject', 'kaun', 'कौन', 'who');
  if (wantsWfh || wantsHalf || wantsLate || wantsEarly || wantsLeave) {
    if (!u.employeeId) return { intent: 'leave.apply', reply: T('आपका employee profile नहीं जुड़ा है।', 'Your employee profile is not linked.') };
    const { from, to, days } = parseDates(text);
    const kind = wantsLate ? 'late_arrival' : wantsEarly ? 'early_departure' : wantsWfh ? 'wfh' : wantsHalf || days === 0.5 ? 'half_day' : 'full_day';
    if (!from) { pending.set(u.userId, { text, at: Date.now() }); }
    if (!from) return { intent: 'leave.apply', reply: T('किस दिन से चाहिए? जैसे "कल से 2 दिन", "15 तारीख से 17 तक" या "अगले सोमवार"।', 'From which day? e.g. "tomorrow for 2 days", "15th to 17th" or "next Monday".') };
    const sick = has(t, 'bimar', 'beemar', 'बीमार', 'tabiyat', 'tabiat', 'तबीयत', 'sick', 'fever', 'bukhar', 'बुखार', 'doctor', 'डॉक्टर', 'hospital', 'अस्पताल', 'ill');
    const emergency = has(t, 'emergency', 'इमरजेंसी', 'achanak', 'अचानक', 'turant', 'तुरंत');
    const body: any = { request_kind: kind, from_date: from, ...(to && kind !== 'half_day' && kind !== 'late_arrival' && kind !== 'early_departure' ? { to_date: to } : {}) };
    if (kind === 'half_day') body.half_day_session = has(t, 'shaam', 'शाम', 'dopahar ke baad', 'दोपहर के बाद', 'second half', 'baad mein', 'afternoon') ? 'second_half' : 'first_half';
    if (kind === 'late_arrival' || kind === 'early_departure') { const h = t.match(/(\d+(?:\.\d+)?|ek|do|teen|aadha|एक|दो|तीन|आधा)\s*(ghant|घंट|hour|hr)/); body.hours = h ? numOf(h[1]) ?? 1 : 1; }
    if (emergency) body.is_emergency = true;
    // which leave: name said → that; sick → SL; else CL → EL → LWP, by what is left
    let typeName = ''; let balanceTxt = '';
    if (kind === 'full_day' || kind === 'half_day') {
      const bal = await x.engine.balances(db.pool, u.employeeId, Number(from.slice(0, 4)));
      const by = (c: string) => bal.find((b: any) => b.code === c);
      const named = has(t, ' cl', 'casual') ? 'CL' : has(t, ' sl', 'sick leave', 'medical leave') ? 'SL' : has(t, ' el', 'earned', 'pl ') ? 'EL' : has(t, 'comp off', 'compoff', ' co ') ? 'CO' : has(t, 'lwp', 'bina pagar', 'बिना पगार', 'without pay', 'unpaid') ? 'LWP' : null;
      const need = kind === 'half_day' ? 0.5 : Math.max(1, days ?? (to ? (Date.parse(to) - Date.parse(from)) / 86400000 + 1 : 1));
      const ok = (c: string) => { const b = by(c); return b && (b.usable == null || b.usable >= need); };
      const pick = named ?? (sick && ok('SL') ? 'SL' : ok('CL') ? 'CL' : ok('EL') ? 'EL' : ok('CO') ? 'CO' : by('LWP') ? 'LWP' : (sick ? 'SL' : 'CL'));
      const b = by(pick) ?? bal[0]; if (b) { body.leave_type_id = b.leave_type_id; typeName = b.name; balanceTxt = b.usable != null ? ` (${T('बची', 'left')}: ${b.usable})` : ''; }
    }
    body.reason = reasonOf(text, en, kind === 'wfh' ? ['घर से काम', 'Work from home'] : sick ? ['तबीयत ठीक नहीं है', 'Not feeling well'] : ['व्यक्तिगत काम', 'Personal work']);
    // preview with the leave rules (balance, notice, holidays, approver) before asking "send?"
    let pv: any = null; let warn = '';
    try { pv = await db.tx(async c => { const { preview } = await x.engine.createRequest(c, { ...body, to_date: body.to_date ?? from, employee_id: u.employeeId }, u, { dryRun: true }); return { ...preview, approvers: await x.approvals.previewChain('leave', u.employeeId!, c).catch(() => []) }; }); }
    catch (e: any) { warn = String(e?.response?.message ?? e?.message ?? e); }
    let emNote = '';
    if (warn && /in advance|notice/i.test(warn) && !body.is_emergency) {   // too short notice → offer it as an emergency request (policy exception)
      try { pv = await db.tx(async c => { const { preview } = await x.engine.createRequest(c, { ...body, is_emergency: true, to_date: body.to_date ?? from, employee_id: u.employeeId }, u, { dryRun: true }); return { ...preview, approvers: await x.approvals.previewChain('leave', u.employeeId!, c).catch(() => []) }; });
        body.is_emergency = true; emNote = T(`⚠️ ${warn.split('.')[0]}।\nइसलिए इसे *Emergency* के रूप में भेजूँगी – manager को तुरंत सूचना जाएगी।`, `⚠️ ${warn.split('.')[0]}.\nSo I will send it as an *Emergency* request – your manager is told at once.`); warn = ''; }
      catch { /* keep the first warning */ }
    }
    const kindTxt = ({ full_day: T('छुट्टी', 'Leave'), half_day: T('आधा दिन', 'Half day'), wfh: T('घर से काम (WFH)', 'Work from home'), late_arrival: T('देर से आने की permission', 'Late-coming permission'), early_departure: T('जल्दी जाने की permission', 'Early-going permission') } as any)[kind];
    const dateTxt = `${fmt(from, en)}${body.to_date && body.to_date !== from ? ` – ${fmt(body.to_date, en)}` : ''}`;
    const lines = [
      `📝 ${kindTxt}${typeName ? ` · ${typeName}${balanceTxt}` : ''}`,
      `📅 ${dateTxt}${pv?.days != null && kind !== 'late_arrival' && kind !== 'early_departure' ? ` · ${pv.days} ${T('दिन', 'day(s)')}` : body.hours ? ` · ${body.hours} ${T('घंटा', 'hour(s)')}` : ''}${body.half_day_session ? ` · ${body.half_day_session === 'first_half' ? T('पहला आधा (सुबह)', 'first half') : T('दूसरा आधा (दोपहर बाद)', 'second half')}` : ''}`,
      pv?.excluded?.length ? `🚫 ${T('नहीं गिने', 'Not counted')}: ${pv.excluded.map((e: any) => `${fmt(e.date, en)} (${e.why})`).join(', ')}` : '',
      `💬 ${T('कारण', 'Reason')}: ${body.reason}`,
      pv?.balance_after != null ? `📊 ${T('इसके बाद बचेगी', 'Balance after')}: ${pv.balance_after}` : '',
      pv?.approvers?.length ? `👤 ${T('मंज़ूरी', 'Approval')}: ${pv.approvers.map((a: any) => (a.names ?? []).join(' / ')).filter(Boolean).join(' → ')}` : '',
    ].filter(Boolean);
    if (warn) return { intent: 'leave.apply', reply: T(`आपकी request ऐसे बनती:\n${lines.join('\n')}\n\n⚠️ ${warn}\n\nLeave screen में बदलकर भेज सकते हैं।`, `Your request would be:\n${lines.join('\n')}\n\n⚠️ ${warn}\n\nYou can change it in the Leave screen.`), action: { type: 'open', page: 'leave' } };
    return { intent: 'leave.apply', reply: T(`आपकी application तैयार है:\n${lines.join('\n')}${emNote ? `\n\n${emNote}` : ''}\n\nभेज दूँ?`, `Your application is ready:\n${lines.join('\n')}${emNote ? `\n\n${emNote}` : ''}\n\nShall I send it?`),
      confirm: { method: 'POST', path: '/me/leave', body, success: T('Request भेज दी ✓ मंज़ूर होते ही बता दूँगी 🙏', 'Request sent ✓ I will tell you as soon as it is approved 🙏'), open: 'leave' } };
  }

  // ---------- approve / reject someone's request (managers)
  if (has(t, 'approve', 'मंज़ूर', 'manzoor', 'manjur', 'reject', 'नामंज़ूर', 'mana kar', 'मना कर') && !has(t, 'kitne', 'कितने', 'how many', 'baki', 'बाकी', 'pending')) {
    if (!can(u, 'approvals.act') && !can(u, '*')) return { intent: 'approve', reply: T('माफ़ कीजिए, आप approval नहीं दे सकते।', 'Sorry, you cannot approve requests.') };
    const reject = has(t, 'reject', 'नामंज़ूर', 'mana kar', 'मना कर', 'namanzoor');
    const inbox: any[] = await x.approvals.inbox(u, 'pending');
    const low = t; const match = inbox.filter((i: any) => { const n = String(i.employee?.name ?? i.title ?? '').toLowerCase().split(' ')[0]; return n.length >= 3 && low.includes(n); });
    if (!match.length) return { intent: 'approve', reply: inbox.length ? T(`किसकी request? Pending: ${inbox.slice(0, 6).map((i: any) => `${String(i.employee?.name ?? '').trim()} (${i.title ?? i.request_type})`).join(', ')}`, `Whose request? Pending: ${inbox.slice(0, 6).map((i: any) => `${String(i.employee?.name ?? '').trim()} (${i.title ?? i.request_type})`).join(', ')}`) : T('कोई approval बाकी नहीं ✓', 'No approvals pending ✓') };
    const a = match[0];
    return { intent: 'approve', reply: T(`${String(a.employee?.name ?? '').trim()} की "${a.title ?? a.request_type}" ${reject ? 'नामंज़ूर' : 'मंज़ूर'} करूँ?${a.subtitle ? `\n${a.subtitle}` : ''}`, `${reject ? 'Reject' : 'Approve'} ${String(a.employee?.name ?? '').trim()}'s "${a.title ?? a.request_type}"?${a.subtitle ? `\n${a.subtitle}` : ''}`),
      confirm: { method: 'POST', path: `/approvals/${a.id}/decide`, body: { decision: reject ? 'reject' : 'approve', comment: T('Shree से', 'via Shree') }, success: reject ? T('नामंज़ूर कर दिया ✓', 'Rejected ✓') : T('मंज़ूर कर दिया ✓ उन्हें सूचना चली गई।', 'Approved ✓ They have been told.') } };
  }

  // ---------- expense
  const amt = text.match(/(?:₹|rs\.?|rupaye|rupees|रुपये|रुपए)?\s*(\d{2,7})(?:\s*(?:₹|rs|rupaye|rupees|रुपये|रुपए|ka|का))?/i);
  if (has(t, 'kharcha', 'kharch', 'ख़र्च', 'खर्च', 'expense', 'bill daalo', 'bill dalo') && amt && !has(t, 'kitna', 'कितना', 'how much')) {
    if (!u.employeeId) return { intent: 'expense', reply: T('आपका employee profile नहीं जुड़ा है।', 'Your employee profile is not linked.') };
    const cats = await db.q('SELECT id, code, name FROM expense_categories WHERE is_active');
    const code = has(t, 'petrol', 'पेट्रोल') ? 'PETROL' : has(t, 'diesel', 'डीज़ल', 'डीजल') ? 'DIESEL' : has(t, 'khana', 'खाना', 'food', 'chai', 'nashta', 'lunch', 'dinner') ? 'FOOD' : has(t, 'travel', 'auto', 'bus', 'train', 'kiraya', 'किराया', 'taxi') ? 'TRAVEL' : has(t, 'material', 'saman', 'सामान') ? 'MATERIAL' : 'MISC';
    const cat = cats.find((c: any) => c.code === code) ?? cats[0]; if (!cat) return { intent: 'expense', reply: T('ख़र्च की category set नहीं है।', 'No expense category is set up.') };
    const amount = Number(amt[1]); const purpose = reasonOf(text.replace(amt[0], ' ').replace(/kharcha|kharch|ख़र्च|खर्च|expense|daalo|dalo|डालो|daal do|add karo/gi, ' '), en, [cat.name, cat.name]);
    return { intent: 'expense', reply: T(`ख़र्च का draft बनाऊँ?\n💰 ₹${amount} · ${cat.name}\n📅 ${fmt(today, en)}\n💬 ${purpose}\n\nबाद में bill की photo लगाकर submit करना होगा।`, `Create this expense draft?\n💰 ₹${amount} · ${cat.name}\n📅 ${fmt(today, en)}\n💬 ${purpose}\n\nThen attach the bill photo and submit.`),
      confirm: { method: 'POST', path: '/me/expenses', body: { category_id: cat.id, expense_date: today, purpose, submitted_amount: amount }, success: T('Draft बन गया ✓ अब Expenses में bill की photo लगाकर Submit करें।', 'Draft created ✓ Now attach the bill photo in Expenses and submit.'), open: 'expenses' } };
  }

  // ---------- salary advance
  if (has(t, 'advance', 'एडवांस', 'udhaar', 'उधार', 'loan') && amt && !has(t, 'kitna', 'कितना', 'baki', 'बाकी')) {
    if (!u.employeeId) return { intent: 'advance', reply: T('आपका employee profile नहीं जुड़ा है।', 'Your employee profile is not linked.') };
    const amount = Number(amt[1]); const kind = has(t, 'loan', 'udhaar', 'उधार') ? 'loan' : 'advance';
    const inst = (t.match(/(\d+)\s*(kisht|किश्त|installment|mahine|महीने|months?)/) ?? [])[1];
    const reason = reasonOf(text.replace(amt[0], ' ').replace(/advance|एडवांस|loan|udhaar|उधार|chahiye|चाहिए|salary|tankhwah|तनख्वाह/gi, ' '), en, ['ज़रूरी घरेलू ख़र्च', 'Personal need']);
    return { intent: 'advance', reply: T(`यह request भेजूँ?\n💰 ${kind === 'loan' ? 'Loan' : 'Salary advance'} ₹${amount}${inst ? ` · ${inst} किश्त` : ''}\n💬 ${reason}`, `Send this request?\n💰 ${kind === 'loan' ? 'Loan' : 'Salary advance'} ₹${amount}${inst ? ` · ${inst} installments` : ''}\n💬 ${reason}`),
      confirm: { method: 'POST', path: '/me/advance-requests', body: { kind, amount, installments: inst ? Number(inst) : 1, reason }, success: T('Request भेज दी ✓', 'Request sent ✓') } };
  }

  // ---------- material request for a site
  if (has(t, 'mangao', 'मंगाओ', 'mangwao', 'मँगवाओ', 'chahiye site', 'bhejo site', 'order karo') && can(u, 'materials.write')) {
    const sites = await db.q(`SELECT s.id, s.name, p.name project FROM sites s LEFT JOIN projects p ON p.id=s.project_id WHERE s.is_active`);
    const site = sites.find((s: any) => `${s.name} ${s.project ?? ''}`.toLowerCase().split(/\s+/).some((w: string) => w.length >= 4 && t.includes(w)));
    const mats = await db.q('SELECT id, name, unit FROM materials WHERE is_active').catch(() => [] as any[]);
    const mat = mats.find((m: any) => String(m.name).toLowerCase().split(/\s+/).some((w: string) => w.length >= 3 && t.includes(w)));
    const q = (t.match(/(\d+(?:\.\d+)?)\s*(bag|बोरी|bori|ton|टन|kg|किलो|piece|nag|नग|trolley|ट्रॉली|brass|ब्रास|cft|sqft|litre|लीटर)?/) ?? [])[1];
    if (!site || !mat || !q) return { intent: 'material', reply: T('कौन-सा material, कितना और किस site के लिए? जैसे "Sanjan के लिए 50 bag cement मँगाओ"।', 'Which material, how much and for which site? e.g. "Order 50 bags of cement for Sanjan".') };
    return { intent: 'material', reply: T(`Material की माँग भेजूँ?\n📦 ${mat.name} ${q} ${mat.unit}\n🏗️ ${site.name}`, `Send this material request?\n📦 ${mat.name} ${q} ${mat.unit}\n🏗️ ${site.name}`),
      confirm: { method: 'POST', path: '/material-requests', body: { site_id: site.id, items: [{ material_id: mat.id, qty: Number(q) }], note: text.slice(0, 300) }, success: T('माँग भेज दी ✓ Purchase टीम को सूचना चली गई।', 'Request sent ✓ The purchase team has been told.') } };
  }

  // ---------- open a screen
  const pages: [string, string[], string, string][] = [
    ['leave', ['leave screen', 'leave kholo', 'chutti kholo', 'छुट्टी खोलो', 'open leave'], 'Leave खोल रही हूँ', 'Opening Leave'],
    ['payslip', ['payslip', 'salary slip', 'पे स्लिप', 'वेतन पर्ची'], 'Payslip खोल रही हूँ', 'Opening payslips'],
    ['insurance', ['policy dikhao', 'meri policy', 'insurance', 'बीमा', 'पॉलिसी'], 'आपकी policy खोल रही हूँ', 'Opening your policy'],
    ['gps', ['gps map', 'live map', 'नक्शा', 'map kholo'], 'GPS map खोल रही हूँ', 'Opening the GPS map'],
    ['expenses', ['expenses kholo', 'kharcha kholo', 'मेरे ख़र्च', 'my expenses'], 'Expenses खोल रही हूँ', 'Opening Expenses'],
    ['approvals', ['approvals kholo', 'approval dikhao', 'open approvals'], 'Approvals खोल रही हूँ', 'Opening Approvals'],
    ['profile', ['profile kholo', 'meri details', 'मेरी details', 'my profile'], 'आपकी profile खोल रही हूँ', 'Opening your profile'],
    ['settings', ['settings kholo', 'setting kholo', 'open settings'], 'Settings खोल रही हूँ', 'Opening Settings'],
  ];
  for (const [page, words, hi, enT] of pages) if (has(t, ...words) && (has(t, 'kholo', 'खोलो', 'dikhao', 'दिखाओ', 'open', 'show', 'meri', 'मेरी', 'my') || page === 'payslip' || page === 'insurance')) {
    return { intent: 'open', reply: T(hi, enT) + ' 🙏', action: { type: 'open', page } };
  }
  return null;
}
