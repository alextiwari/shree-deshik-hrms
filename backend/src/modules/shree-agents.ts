import { Db } from '../core/db';
import { AuthUser, can } from '../core/auth';
import { IST_TODAY, NAME_SQL, scheduleOf } from './crm-lib';
import { TOOLS, ToolCtx, ToolOut } from './shree-tools';

/**
 * Shree's specialised agents under the master Shree. Every agent only READS, with the asking person's rights, through
 * fixed SQL; changes still go through the central approval (ShreeApprovals). The master picks the agent from the sentence.
 *   HR · Sales · Finance · Project · Inventory · Customer · Report  (+ Developer for admins)
 */
export const AGENTS: Record<string, { label: string; emoji: string }> = {
  hr: { label: 'Shree HR', emoji: '🧑‍💼' }, sales: { label: 'Shree Sales', emoji: '📈' }, finance: { label: 'Shree Finance', emoji: '💰' }, project: { label: 'Shree Project', emoji: '🏗️' },
  inventory: { label: 'Shree Inventory', emoji: '📦' }, customer: { label: 'Shree Customer', emoji: '🤝' }, report: { label: 'Shree Report', emoji: '📊' }, developer: { label: 'Shree Developer', emoji: '🛠️' },
};
type Tool = { name: string; agent: string; perms: string[]; run: (c: ToolCtx, args: any) => Promise<ToolOut> };
const inr = (n: any) => '₹' + Math.round(Number(n || 0)).toLocaleString('en-IN');
const cr = (n: any) => { const x = Number(n || 0); return x >= 1e7 ? `₹${(x / 1e7).toFixed(2)} Cr` : x >= 1e5 ? `₹${(x / 1e5).toFixed(2)} L` : inr(x); };
const pct = (a: number, b: number) => b ? Math.round(a / b * 1000) / 10 : 0;
const chg = (now: number, before: number, en: boolean) => { if (!before) return ''; const p = Math.round((now - before) / before * 100); return p === 0 ? (en ? ' (same as last month)' : ' (पिछले महीने जितना)') : en ? ` (${p > 0 ? '+' : ''}${p}% vs last month)` : ` (पिछले महीने से ${p > 0 ? '+' : ''}${p}%)`; };
const MONTH = (col: string, back = 0) => `date_trunc('month', ${col}) = date_trunc('month', ${IST_TODAY}::timestamp - interval '${back} month')`;
const nm = (col = '') => `trim(${col}first_name || ' ' || COALESCE(${col}last_name,''))`;

const EXTRA: Tool[] = [
  // ---------------- HR
  { name: 'hr_summary', agent: 'hr', perms: ['attendance.read', 'employees.read'], run: async ({ db, en }) => {
    const r = await db.one(`SELECT (SELECT count(*)::int FROM employees WHERE status='active') total,
      (SELECT count(DISTINCT employee_id)::int FROM attendance WHERE work_date=${IST_TODAY} AND punch_in_at IS NOT NULL) present,
      (SELECT count(*)::int FROM attendance WHERE work_date=${IST_TODAY} AND late_minutes > 0) late,
      (SELECT count(DISTINCT employee_id)::int FROM leave_requests WHERE status='approved' AND ${IST_TODAY} BETWEEN from_date AND to_date) on_leave,
      (SELECT count(*)::int FROM leave_requests WHERE status='pending') pending_leave,
      (SELECT count(*)::int FROM attendance WHERE punch_in_at IS NOT NULL AND punch_out_at IS NULL AND work_date < ${IST_TODAY} AND work_date >= ${IST_TODAY} - 7) missed`);
    const absent = Math.max(0, r.total - r.present - r.on_leave);
    return { reply: en ? `HR today: ${r.present}/${r.total} present, ${r.late} late, ${r.on_leave} on leave, ${absent} not in.\nPending leave: ${r.pending_leave} · Missed punch-outs (7 days): ${r.missed}`
      : `आज HR: ${r.total} में से ${r.present} हाज़िर, ${r.late} late, ${r.on_leave} छुट्टी पर, ${absent} नहीं आए।\nबाकी छुट्टी आवेदन: ${r.pending_leave} · छूटे punch-out (7 दिन): ${r.missed}`, data: { ...r, absent } };
  } },
  { name: 'late_today', agent: 'hr', perms: ['attendance.read'], run: async ({ db, en }) => {
    const r = await db.q(`SELECT ${nm('e.')} name, a.late_minutes FROM attendance a JOIN employees e ON e.id=a.employee_id WHERE a.work_date=${IST_TODAY} AND a.late_minutes > 0 ORDER BY a.late_minutes DESC LIMIT 30`);
    if (!r.length) return { reply: en ? 'Nobody came late today ✓' : 'आज कोई late नहीं आया ✓', items: [] };
    return { reply: (en ? `${r.length} came late today:\n` : `आज ${r.length} लोग late आए:\n`) + r.map((x: any) => `• ${x.name} – ${x.late_minutes} ${en ? 'min' : 'मिनट'}`).join('\n'), items: r };
  } },
  { name: 'overtime_month', agent: 'hr', perms: ['attendance.read', 'payroll.run'], run: async ({ db, en }) => {
    const r = await db.q(`SELECT ${nm('e.')} name, round(sum(a.overtime_minutes)/60.0, 1)::float hours FROM attendance a JOIN employees e ON e.id=a.employee_id WHERE ${MONTH('a.work_date')} AND a.overtime_minutes > 0 GROUP BY e.id, name ORDER BY hours DESC LIMIT 15`);
    if (!r.length) return { reply: en ? 'No overtime this month.' : 'इस महीने कोई overtime नहीं।', items: [] };
    return { reply: (en ? 'Overtime this month:\n' : 'इस महीने का overtime:\n') + r.map((x: any) => `• ${x.name} – ${x.hours} ${en ? 'h' : 'घंटे'}`).join('\n'), items: r };
  } },
  // ---------------- Sales
  { name: 'leads_today', agent: 'sales', perms: ['crm.leads.all', 'reports.read'], run: async ({ db, en }) => {
    const r = await db.q(`SELECT source, count(*)::int n FROM crm_leads WHERE (created_at AT TIME ZONE 'Asia/Kolkata')::date=${IST_TODAY} GROUP BY source ORDER BY n DESC`);
    const n = r.reduce((a: number, x: any) => a + x.n, 0);
    return { reply: n ? (en ? `${n} new inquiries today: ` : `आज ${n} नई inquiry आईं: `) + r.map((x: any) => `${x.source} ${x.n}`).join(', ') : (en ? 'No new inquiry today yet.' : 'आज अभी तक कोई नई inquiry नहीं आई।'), items: r };
  } },
  { name: 'followup_list', agent: 'sales', perms: ['crm.leads.own', 'crm.leads.all'], run: async ({ db, u, en }) => {
    const all = can(u, 'crm.leads.all');
    const r = await db.q(`SELECT l.name, l.phone, l.status, l.next_followup_at, ${NAME_SQL('')} owner FROM crm_leads l LEFT JOIN users u ON u.id=l.owner_user_id LEFT JOIN employees e ON e.id=u.employee_id
      WHERE l.status NOT IN ('booked','lost') AND l.next_followup_at < ((${IST_TODAY} + 1)::timestamp AT TIME ZONE 'Asia/Kolkata') ${all ? '' : 'AND l.owner_user_id=$1'} ORDER BY l.next_followup_at LIMIT 200`, all ? [] : [u.userId]);
    if (!r.length) return { reply: en ? 'No follow-up is pending ✓' : 'कोई follow-up बाकी नहीं ✓', items: [] };
    return { reply: (en ? `${r.length} follow-ups due (oldest first):\n` : `${r.length} follow-up बाकी (सबसे पुराने पहले):\n`) + r.slice(0, 12).map((x: any) => `• ${x.name}${all ? ` (${x.owner ?? '—'})` : ''}`).join('\n') + (r.length > 12 ? (en ? `\n…and ${r.length - 12} more` : `\n…और ${r.length - 12}`) : ''), items: r };
  } },
  { name: 'inactive_leads', agent: 'sales', perms: ['crm.leads.own', 'crm.leads.all'], run: async ({ db, u, en }) => {
    const all = can(u, 'crm.leads.all');
    const r = await db.q(`SELECT name, phone, status, last_activity_at FROM crm_leads WHERE status NOT IN ('booked','lost') AND last_activity_at < now() - interval '15 days' ${all ? '' : 'AND owner_user_id=$1'} ORDER BY score DESC, last_activity_at LIMIT 100`, all ? [] : [u.userId]);
    return { reply: r.length ? (en ? `${r.length} leads with no activity for 15+ days (best score first):\n` : `${r.length} leads पर 15+ दिन से कोई काम नहीं (अच्छे score वाले पहले):\n`) + r.slice(0, 10).map((x: any) => `• ${x.name}`).join('\n') : (en ? 'Every open lead had activity in the last 15 days ✓' : 'हर खुली lead पर पिछले 15 दिन में काम हुआ है ✓'), items: r };
  } },
  { name: 'conversion', agent: 'sales', perms: ['crm.leads.all', 'reports.read'], run: async ({ db, en }) => {
    const m = async (b: number) => db.one(`SELECT (SELECT count(*)::int FROM crm_leads WHERE ${MONTH("created_at AT TIME ZONE 'Asia/Kolkata'", b)}) leads,
      (SELECT count(*)::int FROM crm_visits WHERE status<>'scheduled' AND status<>'cancelled' AND ${MONTH("visit_at AT TIME ZONE 'Asia/Kolkata'", b)}) visits,
      (SELECT count(*)::int FROM crm_bookings WHERE status='active' AND ${MONTH('booked_on', b)}) bookings`);
    const a = await m(0), p = await m(1);
    return { reply: en ? `This month: ${a.leads} leads → ${a.visits} site visits → ${a.bookings} bookings (lead to booking ${pct(a.bookings, a.leads)}%).\nLast month: ${p.leads} → ${p.visits} → ${p.bookings} (${pct(p.bookings, p.leads)}%).`
      : `इस महीने: ${a.leads} leads → ${a.visits} site visit → ${a.bookings} booking (lead से booking ${pct(a.bookings, a.leads)}%)।\nपिछला महीना: ${p.leads} → ${p.visits} → ${p.bookings} (${pct(p.bookings, p.leads)}%)।`, data: { now: a, before: p } };
  } },
  // ---------------- Finance
  { name: 'collection_report', agent: 'finance', perms: ['crm.receipts', 'reports.read', 'accounts.read'], run: async ({ db, en, project }) => {
    const pj = project ? `AND b.unit_id IN (SELECT id FROM crm_units WHERE project_id=${Number(project.id)})` : '';
    const q = (w: string) => db.one(`SELECT COALESCE(sum(r.amount),0)::float v FROM crm_receipts r JOIN crm_bookings b ON b.id=r.booking_id WHERE r.mode <> 'Transfer' AND r.verified_at IS NOT NULL ${pj} AND ${w}`);
    const t = await q(`r.paid_on=${IST_TODAY}`), m = await q(MONTH('r.paid_on')), p = await q(MONTH('r.paid_on', 1));
    const where = project ? project.name + ' – ' : '';
    return { reply: en ? `${where}Collection today ${cr(t.v)} · this month ${cr(m.v)}${chg(m.v, p.v, en)} · last month ${cr(p.v)}` : `${where}आज की वसूली ${cr(t.v)} · इस महीने ${cr(m.v)}${chg(m.v, p.v, en)} · पिछले महीने ${cr(p.v)}`, data: { today: t.v, month: m.v, last: p.v } };
  } },
  { name: 'collection_forecast', agent: 'finance', perms: ['crm.receipts', 'reports.read', 'accounts.read'], run: async ({ db, en, project }) => {
    const bs = await db.q(`SELECT b.id FROM crm_bookings b JOIN crm_units x ON x.id=b.unit_id WHERE b.status='active' ${project ? 'AND x.project_id=$1' : ''} LIMIT 1000`, project ? [project.id] : []);
    const today = new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10); const at = (n: number) => new Date(Date.parse(today) + n * 864e5).toISOString().slice(0, 10);
    let late = 0, d30 = 0, d60 = 0, d90 = 0, stage = 0;
    for (const b of bs) for (const s of await scheduleOf(db.pool, b.id)) { if (s.state === 'paid') continue; const bal = Number(s.balance);
      if (!s.due_date) stage += bal; else if (s.due_date < today) late += bal; else if (s.due_date <= at(30)) d30 += bal; else if (s.due_date <= at(60)) d60 += bal; else if (s.due_date <= at(90)) d90 += bal; }
    return { reply: en ? `Expected collection (from the payment schedules – a plan, not money received):\n• Already late: ${cr(late)}\n• Next 30 days: ${cr(d30)}\n• 31–60 days: ${cr(d60)}\n• 61–90 days: ${cr(d90)}\n• On construction stages (no date yet): ${cr(stage)}\nAssumption: buyers pay on the due date; late amounts may come later.`
      : `आने वाली वसूली का अंदाज़ा (payment schedule से – यह योजना है, मिला हुआ पैसा नहीं):\n• पहले से देर: ${cr(late)}\n• अगले 30 दिन: ${cr(d30)}\n• 31–60 दिन: ${cr(d60)}\n• 61–90 दिन: ${cr(d90)}\n• construction stage पर (तारीख तय नहीं): ${cr(stage)}\nमान्यता: ग्राहक due date पर पैसा देंगे; देर वाला पैसा बाद में आ सकता है।`, data: { late, d30, d60, d90, stage } };
  } },
  { name: 'expenses_project', agent: 'finance', perms: ['expenses.read_all', 'accounts.read', 'reports.read'], run: async ({ db, en }) => {
    const r = await db.q(`SELECT COALESCE(p.name, '${en ? 'No project' : 'बिना project'}') project, COALESCE(sum(COALESCE(c.approved_amount, c.submitted_amount)),0)::float v, count(*)::int n FROM expense_claims c LEFT JOIN projects p ON p.id=c.project_id
      WHERE ${MONTH('c.expense_date')} AND c.status IN ('approved','payment_processing','paid','submitted','under_review') GROUP BY 1 ORDER BY v DESC`);
    if (!r.length) return { reply: en ? 'No expense claims this month.' : 'इस महीने कोई खर्च दावा नहीं।', items: [] };
    const t = r.reduce((a: number, x: any) => a + x.v, 0);
    return { reply: (en ? `Expenses this month (claims) – total ${cr(t)}:\n` : `इस महीने के खर्च (claims) – कुल ${cr(t)}:\n`) + r.map((x: any) => `• ${x.project}: ${cr(x.v)} (${x.n})`).join('\n'), items: r };
  } },
  // ---------------- Project
  { name: 'project_status', agent: 'project', perms: ['construction.view', 'construction.manage'], run: async ({ db, en, project }) => {
    const r = await db.q(`SELECT p.name, round(sum(s.weight * s.progress_pct) / NULLIF(sum(s.weight),0))::int progress, count(*) FILTER (WHERE s.status<>'done' AND s.planned_end < ${IST_TODAY})::int delayed, count(*)::int stages,
        (SELECT string_agg(x.name, ', ') FROM con_stages x WHERE x.project_id=p.id AND x.status<>'done' AND x.planned_end < ${IST_TODAY}) delayed_names
      FROM con_stages s JOIN projects p ON p.id=s.project_id ${project ? 'WHERE p.id=$1' : ''} GROUP BY p.id, p.name ORDER BY p.name`, project ? [project.id] : []);
    if (!r.length) return { reply: en ? 'No construction stages are set up yet.' : 'अभी construction stages नहीं डाले गए।', items: [] };
    return { reply: r.map((x: any) => en ? `${x.name}: ${x.progress ?? 0}% done${x.delayed ? ` – ${x.delayed} stage(s) late: ${x.delayed_names}` : ' – on time'}` : `${x.name}: ${x.progress ?? 0}% काम हुआ${x.delayed ? ` – ${x.delayed} stage देर से: ${x.delayed_names}` : ' – समय पर'}`).join('\n') + (en ? '\n(From the stage progress entered by the site team.)' : '\n(site team के डाले stage progress से)'), items: r };
  } },
  // ---------------- Inventory
  { name: 'low_stock', agent: 'inventory', perms: ['materials.read'], run: async ({ db, en }) => {
    const r = await db.q(`SELECT m.name, m.unit, m.min_stock::float min, COALESCE(sum(s.qty),0)::float qty FROM materials m LEFT JOIN material_stock s ON s.material_id=m.id WHERE m.is_active GROUP BY m.id HAVING COALESCE(sum(s.qty),0) < m.min_stock ORDER BY m.name`);
    if (!r.length) return { reply: en ? 'No material is below its minimum stock ✓' : 'कोई material minimum से कम नहीं ✓', items: [] };
    return { reply: (en ? `${r.length} materials below minimum (all sites):\n` : `${r.length} material minimum से कम (सब sites मिलाकर):\n`) + r.map((x: any) => `• ${x.name}: ${x.qty} ${x.unit} (min ${x.min})`).join('\n') + (en ? '\nI can prepare a material request – you approve it before it is sent.' : '\nमैं material request बना सकती हूँ – भेजने से पहले आप approve करेंगे।'), items: r };
  } },
  // ---------------- Customer
  { name: 'customer_search', agent: 'customer', perms: ['crm.bookings', 'crm.receipts'], run: async ({ db, en }, args) => {
    const q = String(args?.q ?? '').trim(); if (q.length < 3) return { reply: en ? 'Tell me the customer name or mobile number.' : 'ग्राहक का नाम या mobile नंबर बताइए।' };
    const digits = q.replace(/\D/g, '');
    const r = await db.q(`SELECT b.id, b.buyer_name, b.phone, x.label unit, p.name project, (b.price-b.discount)::float net, COALESCE((SELECT sum(amount) FROM crm_receipts r WHERE r.booking_id=b.id AND r.verified_at IS NOT NULL),0)::float received
      FROM crm_bookings b JOIN crm_units x ON x.id=b.unit_id JOIN projects p ON p.id=x.project_id WHERE b.status='active' AND (${digits.length >= 6 ? `right(regexp_replace(b.phone,'\\D','','g'),10) LIKE '%' || $1 || '%'` : 'b.buyer_name ILIKE $1'}) ORDER BY b.id DESC LIMIT 10`, [digits.length >= 6 ? digits : `%${q}%`]);
    if (!r.length) return { reply: en ? `No customer found for "${q}".` : `"${q}" नाम का कोई ग्राहक नहीं मिला।`, items: [] };
    return { reply: r.map((x: any) => en ? `• ${x.buyer_name} – ${x.project} ${x.unit}: received ${cr(x.received)} of ${cr(x.net)}, balance ${cr(x.net - x.received)}` : `• ${x.buyer_name} – ${x.project} ${x.unit}: ${cr(x.net)} में से ${cr(x.received)} मिला, बाकी ${cr(x.net - x.received)}`).join('\n'), items: r };
  } },
  // ---------------- Developer (admins)
  { name: 'app_health', agent: 'developer', perms: ['settings.manage'], run: async ({ db, en }) => {
    const e = await db.q(`SELECT source, message, count::int n, last_at FROM error_log WHERE resolved_at IS NULL ORDER BY last_at DESC LIMIT 8`).catch(() => []);
    const a = await db.one(`SELECT count(*) FILTER (WHERE status='failed')::int failed, count(*)::int total FROM ai_action_requests WHERE created_at > now() - interval '7 days'`).catch(() => ({ failed: 0, total: 0 }));
    const head = e.length ? (en ? `${e.length} open errors (newest first):\n` : `${e.length} खुली errors (नई पहले):\n`) + e.map((x: any) => `• [${x.source}] ${String(x.message).slice(0, 90)} ×${x.n}`).join('\n') : (en ? 'No open errors ✓' : 'कोई खुली error नहीं ✓');
    return { reply: head + (en ? `\nShree actions in 7 days: ${a.total}, failed ${a.failed}. Details: Administration → System errors. Code changes are made only on a separate branch and need your approval.` : `\n7 दिन में Shree के काम: ${a.total}, fail ${a.failed}। पूरा: Administration → System errors। Code बदलाव सिर्फ़ अलग branch पर और आपकी मंज़ूरी से।`), items: e };
  } },
];
export const AGENT_OF: Record<string, string> = { business_today: 'report', pending_payments: 'finance', available_units: 'sales', absent_today: 'hr', pending_leave: 'hr', sales_performance: 'sales', daily_report: 'report', monthly_report: 'report' };
for (const t of EXTRA) AGENT_OF[t.name] = t.agent;

/** Report agent: one combined report from the other agents (only the parts the person may see). */
async function combined(c: ToolCtx, names: string[], title: string) {
  const parts: string[] = [];
  for (const n of names) { const t = ALL_TOOLS.find(x => x.name === n); if (!t || !t.perms.some(p => can(c.u, p))) continue; try { parts.push((await t.run(c, {})).reply); } catch { /* skip a failing part */ } }
  return { reply: parts.length ? `${title}\n\n${parts.join('\n\n')}` : (c.en ? 'Sorry, this information is not in your access.' : 'माफ़ कीजिए, यह जानकारी आपके access में नहीं है।') };
}
const REPORTS: Tool[] = [
  { name: 'daily_report', agent: 'report', perms: ['reports.read', 'crm.bookings', 'crm.receipts', 'attendance.read', 'crm.leads.all', 'construction.view', 'materials.read'],
    run: c => combined(c, ['business_today', 'hr_summary', 'collection_report', 'followup_list', 'project_status', 'low_stock'], c.en ? '📊 Daily business report' : '📊 आज की business report') },
  { name: 'monthly_report', agent: 'report', perms: ['reports.read', 'crm.receipts', 'crm.leads.all', 'accounts.read'],
    run: c => combined(c, ['conversion', 'sales_performance', 'collection_report', 'expenses_project', 'collection_forecast', 'overtime_month'], c.en ? '📊 Monthly report (this month vs last month)' : '📊 महीने की report (इस महीने बनाम पिछला महीना)') },
];
export const ALL_TOOLS: Tool[] = [...TOOLS.map(t => ({ ...t, agent: AGENT_OF[t.name] ?? 'report' })), ...EXTRA, ...REPORTS];
for (const t of REPORTS) AGENT_OF[t.name] = t.agent;

const has = (t: string, ...w: string[]) => w.some(x => t.includes(x));
/** Which agent tool a sentence asks for (checked before the older tools, so the more exact one wins). */
export function matchAgentTool(text: string): { name: string; args?: any } | null {
  const t = text.toLowerCase();
  if (has(t, 'monthly report', 'mahine ki report', 'महीने की report', 'महीने की रिपोर्ट', 'month report', 'is mahine ka report', 'इस महीने की report', 'compare', 'पिछले महीने से', 'last month se')) return { name: 'monthly_report' };
  if (has(t, 'pura business', 'पूरा business', 'पूरा बिज़नेस', 'daily report', 'business report', 'आज की report', 'aaj ki report', 'daily briefing', 'briefing', 'management report', 'management summary')) return { name: 'daily_report' };
  if (has(t, 'hr summary', 'hr report', 'एचआर', 'hr ka haal', 'staff summary', 'attendance summary', 'हाज़िरी summary')) return { name: 'hr_summary' };
  if (has(t, 'late aaye', 'late aya', 'late कौन', 'कौन late', 'kaun late', 'late arrivals', 'who came late', 'देर से आए')) return { name: 'late_today' };
  if (has(t, 'overtime')) return { name: 'overtime_month' };
  if (has(t, 'nayi inquiry', 'new inquiry', 'नई inquiry', 'नई इन्क्वायरी', 'inquiry aayi', 'inquiry आई', 'kitni inquiry', 'कितनी inquiry', 'new leads', 'nayi leads', 'नई leads')) return { name: 'leads_today' };
  if (has(t, 'follow-up list', 'followup list', 'follow up list', 'follow-up की list', 'follow up की list', 'pending follow', 'follow-up बाकी', 'baki follow')) return { name: 'followup_list' };
  if (has(t, 'inactive lead', 'purani lead', 'पुरानी lead', 'dead lead', 'lead par kaam nahi', 'ठंडी lead', 'thandi lead')) return { name: 'inactive_leads' };
  if (has(t, 'conversion', 'कन्वर्ज़न', 'kitne lead se booking', 'lead se booking')) return { name: 'conversion' };
  if (has(t, 'forecast', 'अंदाज़ा', 'andaza', 'agle mahine kitna', 'aane wala paisa', 'आने वाला पैसा', 'cash flow', 'cashflow', 'कैश फ्लो')) return { name: 'collection_forecast' };
  if (has(t, 'expense report', 'kharcha', 'खर्च', 'खर्चा', 'expenses')) return { name: 'expenses_project' };
  if (has(t, 'collection', 'vasuli', 'वसूली', 'कलेक्शन')) return { name: 'collection_report' };
  if (has(t, 'construction', 'progress', 'pending work', 'pending kaam', 'काम कितना हुआ', 'kaam kitna hua', 'delay', 'देरी', 'देर चल', 'site ka kaam', 'project status', 'project report')) return { name: 'project_status' };
  if (has(t, 'low stock', 'stock kam', 'stock कम', 'कम stock', 'माल कम', 'material kam', 'material कम', 'stock khatam', 'reorder')) return { name: 'low_stock' };
  if (has(t, 'app health', 'system error', 'errors', 'bug report', 'app ki problem', 'app में problem', 'developer')) return { name: 'app_health' };
  const cust = text.match(/(?:customer|grahak|ग्राहक|client|buyer)\s+(.{3,40}?)\s*(?:ka|की|का|ki|ke|के|details|detail|payment|history|$)/i) ?? text.match(/^(.{3,40}?)\s+(?:ka|का|ki|की)\s+(?:payment|बकाया|balance|hisab|हिसाब)/i);
  if (cust && !has(t, 'pending payments', 'सभी', 'all ')) return { name: 'customer_search', args: { q: cust[1].trim() } };
  return null;
}
export async function runAgentTool(name: string, c: ToolCtx, args: any = {}) {
  const t = ALL_TOOLS.find(x => x.name === name); const ag = AGENTS[AGENT_OF[name] ?? 'report'];
  if (!t) return { intent: 'tool.unknown', agent: null, reply: c.en ? 'I cannot do that yet.' : 'यह मैं अभी नहीं कर सकती।' };
  if (t.perms.length && !t.perms.some(p => can(c.u, p))) return { intent: `tool.${name}.denied`, agent: ag.label, reply: c.en ? 'Sorry, this information is not in your access.' : 'माफ़ कीजिए, यह जानकारी आपके access में नहीं है।' };
  const out = await t.run(c, args);
  return { intent: `tool.${name}`, agent: ag.label, ...out, reply: `${ag.emoji} ${ag.label}:\n${out.reply}` };
}
export const AGENT_TOOL_NAMES = () => ALL_TOOLS.map(t => t.name);
