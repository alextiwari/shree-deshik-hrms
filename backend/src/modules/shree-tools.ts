import { Db } from '../core/db';
import { AuthUser, can } from '../core/auth';
import { IST_TODAY, NAME_SQL, scheduleOf } from './crm-lib';

/**
 * Shree's READ tools – an allow-list. Each tool has a name, the rights needed, and a handler that reads with fixed,
 * parameterised SQL (Shree / Gemini never writes SQL). Tools only read; every change goes through ShreeApprovals.
 * The matcher understands Hindi, Hinglish and English and remembers the last project of the chat ("isme", "same project").
 */
export type ToolCtx = { db: Db; u: AuthUser; en: boolean; project?: { id: number; name: string } | null };
export type ToolOut = { reply: string; items?: any[]; data?: any };
type Tool = { name: string; perms: string[]; needsProject?: boolean; run: (c: ToolCtx, args: any) => Promise<ToolOut> };

const inr = (n: any) => '₹' + Math.round(Number(n || 0)).toLocaleString('en-IN');
const cr = (n: any) => { const x = Number(n || 0); return x >= 1e7 ? `₹${(x / 1e7).toFixed(2)} Cr` : x >= 1e5 ? `₹${(x / 1e5).toFixed(2)} L` : inr(x); };
const okFor = (u: AuthUser, perms: string[]) => perms.some(p => can(u, p));

async function duesList(c: ToolCtx) {
  const bs = await c.db.q(`SELECT b.id, b.buyer_name, b.phone, x.label unit, p.id project_id, p.name project FROM crm_bookings b JOIN crm_units x ON x.id=b.unit_id JOIN projects p ON p.id=x.project_id
    WHERE b.status='active' ${c.project ? 'AND p.id=$1' : ''} AND EXISTS (SELECT 1 FROM crm_booking_schedule s WHERE s.booking_id=b.id AND s.due_date <= ${IST_TODAY}) ORDER BY b.id LIMIT 400`, c.project ? [c.project.id] : []);
  const out: any[] = [];
  for (const b of bs) { let bal = 0, late = 0; for (const s of await scheduleOf(c.db.pool, b.id)) if (['due', 'overdue', 'part'].includes(s.state)) { bal += Number(s.balance); late = Math.max(late, s.late_days ?? 0); } if (bal > 0.5) out.push({ ...b, balance: Math.round(bal), late_days: late }); }
  return out.sort((a, b) => b.balance - a.balance);
}

export const TOOLS: Tool[] = [
  { name: 'business_today', perms: ['reports.read', 'crm.bookings', 'crm.receipts', 'attendance.read', 'crm.leads.all'], run: async c => {
    const L: string[] = []; const T = (h: string, e: string) => c.en ? e : h; const data: any = {};
    if (okFor(c.u, ['crm.bookings', 'crm.leads.all', 'reports.read'])) { const r = await c.db.one(`SELECT count(*)::int n, COALESCE(sum(price-discount),0)::float v FROM crm_bookings WHERE status='active' AND booked_on=${IST_TODAY}`); data.bookings = r; L.push(T(`बुकिंग: ${r.n} (${cr(r.v)})`, `Bookings: ${r.n} (${cr(r.v)})`)); }
    if (okFor(c.u, ['crm.leads.all', 'reports.read'])) { const r = await c.db.one(`SELECT count(*)::int n FROM crm_leads WHERE (created_at AT TIME ZONE 'Asia/Kolkata')::date=${IST_TODAY}`); data.leads = r.n; L.push(T(`नई inquiry: ${r.n}`, `New inquiries: ${r.n}`)); }
    if (okFor(c.u, ['crm.receipts', 'reports.read'])) { const r = await c.db.one(`SELECT COALESCE(sum(amount) FILTER (WHERE verified_at IS NOT NULL),0)::float ok, COALESCE(sum(amount) FILTER (WHERE verified_at IS NULL),0)::float wait FROM crm_receipts WHERE paid_on=${IST_TODAY}`); data.collection = r; L.push(T(`वसूली: ${cr(r.ok)}${r.wait ? ` (+${cr(r.wait)} जाँच बाकी)` : ''}`, `Collection: ${cr(r.ok)}${r.wait ? ` (+${cr(r.wait)} waiting for check)` : ''}`)); }
    if (can(c.u, 'attendance.read')) { const r = await c.db.one(`SELECT (SELECT count(*)::int FROM employees WHERE status='active') total, (SELECT count(DISTINCT employee_id)::int FROM attendance WHERE work_date=${IST_TODAY} AND punch_in_at IS NOT NULL) present`); data.attendance = r; L.push(T(`हाज़िरी: ${r.present}/${r.total}`, `Attendance: ${r.present}/${r.total}`)); }
    return { reply: (c.en ? "Today's business:\n" : 'आज का business:\n') + L.map(x => '• ' + x).join('\n'), data };
  } },
  { name: 'pending_payments', perms: ['crm.receipts', 'crm.leads.all'], run: async c => {
    const d = await duesList(c); const tot = d.reduce((a, x) => a + x.balance, 0); const where = c.project ? c.project.name + ' ' : '';
    if (!d.length) return { reply: c.en ? `No payment is pending ${where ? 'in ' + where : ''}right now ✓` : `${where}में अभी कोई payment बाकी नहीं है ✓`, items: [] };
    const top = d.slice(0, 8).map((x, i) => `${i + 1}. ${x.buyer_name} – ${x.project} ${x.unit}: ${inr(x.balance)}${x.late_days ? (c.en ? ` (${x.late_days} days late)` : ` (${x.late_days} दिन देर)`) : ''}`).join('\n');
    return { reply: (c.en ? `${where}Pending payments: ${d.length} clients, total ${cr(tot)}\n` : `${where}बकाया payment: ${d.length} ग्राहक, कुल ${cr(tot)}\n`) + top + (d.length > 8 ? (c.en ? `\n…and ${d.length - 8} more` : `\n…और ${d.length - 8}`) : ''), items: d, data: { total: tot, count: d.length } };
  } },
  { name: 'available_units', perms: ['crm.inventory', 'crm.leads.own', 'crm.leads.all', 'crm.bookings'], run: async c => {
    const r = await c.db.q(`SELECT p.name project, count(*) FILTER (WHERE x.status='available')::int available, count(*) FILTER (WHERE x.status='hold')::int hold, count(*) FILTER (WHERE x.status IN ('booked','sold'))::int sold, count(*)::int total
      FROM crm_units x JOIN projects p ON p.id=x.project_id ${c.project ? 'WHERE p.id=$1' : ''} GROUP BY p.name ORDER BY p.name`, c.project ? [c.project.id] : []);
    if (!r.length) return { reply: c.project ? (c.en ? `No units are added in ${c.project.name} yet.` : `${c.project.name} में अभी कोई unit नहीं डाली गई है।`) : (c.en ? 'No units found.' : 'कोई unit नहीं मिली।') };
    return { reply: r.map((x: any) => c.en ? `${x.project}: ${x.available} available, ${x.hold} on hold, ${x.sold} sold (of ${x.total})` : `${x.project}: ${x.available} खाली, ${x.hold} hold, ${x.sold} बिकी (कुल ${x.total})`).join('\n'), items: r };
  } },
  { name: 'absent_today', perms: ['attendance.read'], run: async c => {
    const r = await c.db.q(`SELECT e.first_name || ' ' || COALESCE(e.last_name,'') name, (SELECT lr.request_kind FROM leave_requests lr WHERE lr.employee_id=e.id AND lr.status='approved' AND ${IST_TODAY} BETWEEN lr.from_date AND lr.to_date LIMIT 1) leave
      FROM employees e WHERE e.status='active' AND NOT EXISTS (SELECT 1 FROM attendance a WHERE a.employee_id=e.id AND a.work_date=${IST_TODAY} AND a.punch_in_at IS NOT NULL) ORDER BY name`);
    if (!r.length) return { reply: c.en ? 'Everyone has punched in today ✓' : 'आज सबने punch in कर लिया है ✓', items: [] };
    return { reply: (c.en ? `${r.length} not punched in today:\n` : `आज ${r.length} लोगों ने punch in नहीं किया:\n`) + r.slice(0, 25).map((x: any) => `• ${x.name.trim()}${x.leave ? (c.en ? ` (on ${String(x.leave).replace(/_/g, ' ')})` : ' (छुट्टी पर)') : ''}`).join('\n'), items: r };
  } },
  { name: 'pending_leave', perms: ['leave.manage', 'leave.team'], run: async c => {
    const r = await c.db.q(`SELECT lr.id, e.first_name || ' ' || COALESCE(e.last_name,'') name, lr.request_kind, lr.from_date, lr.to_date, lr.days::float FROM leave_requests lr JOIN employees e ON e.id=lr.employee_id WHERE lr.status='pending' ORDER BY lr.from_date LIMIT 40`);
    if (!r.length) return { reply: c.en ? 'No leave request is pending ✓' : 'कोई छुट्टी का आवेदन बाकी नहीं ✓', items: [] };
    const d = (x: any) => new Date(x).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
    return { reply: (c.en ? `${r.length} leave requests pending:\n` : `${r.length} छुट्टी के आवेदन बाकी:\n`) + r.slice(0, 15).map((x: any) => `• ${x.name.trim()} – ${String(x.request_kind).replace(/_/g, ' ')} ${d(x.from_date)}${x.to_date !== x.from_date ? '–' + d(x.to_date) : ''}`).join('\n'), items: r };
  } },
  { name: 'sales_performance', perms: ['crm.leads.all', 'reports.read'], run: async c => {
    const r = await c.db.q(`SELECT ${NAME_SQL('')} name, count(DISTINCT b.id)::int bookings, COALESCE(sum(b.price-b.discount),0)::float value,
        (SELECT count(*)::int FROM crm_leads l WHERE l.owner_user_id=u.id AND date_trunc('month', l.created_at AT TIME ZONE 'Asia/Kolkata')=date_trunc('month', ${IST_TODAY}::timestamp)) leads,
        (SELECT count(*)::int FROM crm_visits v WHERE v.by_user=u.id AND v.status<>'scheduled' AND date_trunc('month', v.visit_at AT TIME ZONE 'Asia/Kolkata')=date_trunc('month', ${IST_TODAY}::timestamp)) visits
      FROM users u LEFT JOIN employees e ON e.id=u.employee_id
      LEFT JOIN crm_bookings b ON b.owner_user_id=u.id AND b.status='active' ${c.project ? 'AND b.unit_id IN (SELECT id FROM crm_units WHERE project_id=$1)' : ''} AND date_trunc('month', b.booked_on)=date_trunc('month', ${IST_TODAY}::timestamp)
      WHERE u.is_active AND (EXISTS (SELECT 1 FROM crm_leads l WHERE l.owner_user_id=u.id) OR EXISTS (SELECT 1 FROM crm_bookings x WHERE x.owner_user_id=u.id))
      GROUP BY u.id, name ORDER BY value DESC, bookings DESC, visits DESC LIMIT 15`, c.project ? [c.project.id] : []);
    if (!r.length) return { reply: c.en ? 'No sales data this month yet.' : 'इस महीने अभी कोई sales data नहीं है।' };
    return { reply: (c.en ? 'Sales this month (by value):\n' : 'इस महीने की sales (value के हिसाब से):\n') + r.map((x: any, i: number) => `${i + 1}. ${x.name} – ${x.bookings} ${c.en ? 'bookings' : 'बुकिंग'} ${cr(x.value)}, ${x.visits} ${c.en ? 'visits' : 'विज़िट'}, ${x.leads} leads`).join('\n'), items: r };
  } },
];

const has = (t: string, ...w: string[]) => w.some(x => t.includes(x));
/** Which tool a sentence asks for (rules first – free, fast, private). */
export function matchTool(text: string): string | null {
  const t = text.toLowerCase();
  if (has(t, 'pending payment', 'payment pending', 'baki payment', 'baaki payment', 'बकाया', 'बाकी payment', 'बाकी पेमेंट', 'pending पेमेंट', 'payment overdue', 'overdue', 'outstanding', 'dues', 'kisht baki', 'किश्त बाकी', 'किस्त बाकी', 'payment baki', 'payment बाकी')) return 'pending_payments';
  if (has(t, 'available unit', 'units available', 'khali unit', 'खाली unit', 'खाली यूनिट', 'kitne unit', 'कितने unit', 'कितने यूनिट', 'kitne flat', 'कितने फ्लैट', 'inventory', 'इन्वेंटरी', 'unit available', 'available hai', 'available हैं', 'available है')) return 'available_units';
  if (has(t, 'absent', 'gair hazir', 'गैरहाज़िर', 'गैर हाज़िर', 'ग़ैरहाज़िर', 'nahi aaye', 'नहीं आए', 'नहीं आये', 'punch nahi', 'punch नहीं', 'कौन नहीं आया', 'kaun nahi aaya')) return 'absent_today';
  if (has(t, 'pending leave', 'leave request', 'leave pending', 'chutti ke aavedan', 'छुट्टी के आवेदन', 'छुट्टी बाकी', 'leave approval', 'leave requests')) return 'pending_leave';
  if (has(t, 'sales performance', 'performance', 'परफॉर्मेंस', 'sabse achha', 'सबसे अच्छा', 'सबसे अच्छी', 'best sales', 'top sales', 'sales report', 'सेल्स रिपोर्ट', 'सेल रिपोर्ट')) return 'sales_performance';
  if (has(t, 'business report', 'aaj ka business', 'आज का business', 'आज का बिज़नेस', 'आज का बिजनेस', "today's business", 'today business', 'aaj ki sale', 'आज की सेल', 'आज की sale', 'aaj kitni booking', 'आज कितनी booking', 'आज कितनी बुकिंग', "today's sales", 'today sales', 'aaj ki collection', 'आज की collection', 'आज की वसूली', 'aaj ki vasuli', 'total collection', 'daily report', 'dashboard', 'डैशबोर्ड', 'business briefing')) return 'business_today';
  return null;
}
const REFERS_BACK = ['isme', 'isमें', 'इसमें', 'इसी', 'usme', 'उसमें', 'उसी', 'same project', 'wahi project', 'वही project', 'that project', 'this project', 'isi project', 'इसी project'];
/** Project named in the sentence, or the remembered project when the person refers back to it. */
export async function findProject(db: Db, text: string, remembered?: { id: number; name: string } | null) {
  const t = text.toLowerCase(); const all = await db.q(`SELECT id, name FROM projects ORDER BY id`);
  const alias: [string, string[]][] = [['ayodhya', ['अयोध्या', 'ayodya', 'ayodhya']], ['divine', ['डिवाइन', 'divine', 'sanjan', 'संजान']], ['industrial', ['industrial', 'इंडस्ट्रियल', 'kuchrva', 'कुचरवा']], ['rukhmani', ['रुक्मणी', 'रुखमणी', 'rukhmani', 'rukmani', 'daman', 'दमन']], ['ananta', ['ananta', 'अनंता', 'अनन्ता']]];
  for (const p of all) { const n = String(p.name).toLowerCase(); const first = n.split(/\s+/)[0];
    if (first.length >= 4 && t.includes(first)) return { id: p.id, name: p.name };
    for (const [k, al] of alias) if (n.includes(k) && al.some(a => t.includes(a))) return { id: p.id, name: p.name }; }
  if (remembered && REFERS_BACK.some(w => t.includes(w))) return remembered;
  return null;
}
export async function runTool(name: string, c: ToolCtx, args: any = {}): Promise<ToolOut & { intent: string }> {
  const tool = TOOLS.find(x => x.name === name); if (!tool) return { intent: 'tool.unknown', reply: c.en ? 'I cannot do that yet.' : 'यह मैं अभी नहीं कर सकती।' };
  if (!okFor(c.u, tool.perms)) return { intent: `tool.${name}.denied`, reply: c.en ? 'Sorry, this information is not in your access.' : 'माफ़ कीजिए, यह जानकारी आपके access में नहीं है।' };
  return { intent: `tool.${name}`, ...(await tool.run(c, args)) };
}
