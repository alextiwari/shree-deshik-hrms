'use client';
// Associate tree (who brought whom) and the Sales report catalogue – every report in one place, filtered and exportable.
import { useMemo, useState } from 'react';
import * as I from 'lucide-react';
import { DataTable } from '@/components/DataTable';
import { ErrorBox, PageHead, useLoad } from '@/components/ui';
import { inr, fmtDate, fmtDT, patch } from '@/lib/api';
import { useApp } from '@/lib/ctx';
import { AddSubBroker, TeamCommissionCard, TeamPanel } from './BulkTools';

type Node = { id: number; name: string; contact_person?: string; designation?: string | null; sponsor_id: number | null; is_active: boolean; commission_pct?: number; bookings: number; business: number | null; kids: Node[]; team: number; teamBiz: number };
export function AssociateTree() {
  const L = useLoad<any[]>('/crm/partners/tree'); const [q, setQ] = useState(''); const [open, setOpen] = useState<Record<number, boolean>>({}); const { can } = useApp(); const mgr = can('crm.leads.all'); const [team, setTeam] = useState<any>(null); const [add, setAdd] = useState<any>(null);
  const roots = useMemo(() => {
    const all = new Map<number, Node>(); for (const r of L.data ?? []) all.set(r.id, { ...r, kids: [], team: 0, teamBiz: 0 });
    const top: Node[] = []; for (const n of all.values()) { const p = n.sponsor_id ? all.get(n.sponsor_id) : null; p ? p.kids.push(n) : top.push(n); }
    const sum = (n: Node): [number, number] => { let c = 0, b = 0; for (const k of n.kids) { const [kc, kb] = sum(k); c += 1 + kc; b += (k.business ?? 0) + kb; } n.team = c; n.teamBiz = b; return [c, b]; };
    top.forEach(sum); return top;
  }, [L.data]);
  const match = (n: Node): boolean => !q || n.name.toLowerCase().includes(q.toLowerCase()) || n.kids.some(match);
  const row = (n: Node, lvl: number): any => { if (!match(n)) return null; const isOpen = open[n.id] ?? (lvl < 2 || !!q);
    return <div key={n.id} className="tree-node" style={{ marginLeft: lvl ? 22 : 0 }}>
      <div className={`tree-card${n.is_active ? '' : ' off'}`}>
        {n.kids.length ? <button className="iconbtn" onClick={() => setOpen({ ...open, [n.id]: !isOpen })} title={isOpen ? 'Close' : 'Open'}>{isOpen ? <I.ChevronDown size={15} /> : <I.ChevronRight size={15} />}</button> : <span style={{ width: 30 }} />}
        <div style={{ flex: 1 }}><b>{n.name}</b>{n.designation && <span className="badge plain" style={{ marginLeft: 6 }}>{n.designation}</span>}<div className="small muted">Level {lvl + 1}{n.commission_pct != null ? ` · own commission ${n.commission_pct}%` : ''} · {n.bookings} booking(s){n.business != null ? ` · ${inr(n.business)}` : ''}</div></div>
        {n.kids.length > 0 && <div className="small" style={{ textAlign: 'right' }}><b>{n.team}</b> in team<div className="muted">{n.teamBiz ? inr(n.teamBiz) : ''}</div></div>}
        {mgr && <div className="row" style={{ gap: 4 }}>{n.kids.length > 0 && <button className="btn sm" onClick={() => setTeam(n)} title="Team commission"><I.IndianRupee size={13} />Team</button>}<button className="btn sm" onClick={() => setAdd(n)} title="Add a sub-broker under this associate"><I.UserPlus size={13} />Sub-broker</button></div>}
      </div>
      {isOpen && n.kids.map(k => row(k, lvl + 1))}
    </div>; };
  return <><PageHead title="Associate tree" sub="Who brought whom – CP and the sub-brokers under him. Add a sub-broker with the button on an associate, or change the sponsor in Associates → open the associate → Sponsor." />
    {mgr && <TeamCommissionCard onChanged={L.reload} />}
    <div className="card"><div className="card-h"><h3>{(L.data ?? []).length} associates</h3><input placeholder="Search associate…" value={q} onChange={e => setQ(e.target.value)} style={{ maxWidth: 240 }} /></div>
      <div className="card-b">{L.error ? <ErrorBox e={L.error} /> : !L.data ? 'Loading…' : !roots.length ? <div className="empty">No associates yet.</div> : roots.map(r => row(r, 0))}
        <p className="small muted mt">Inactive (grey) associates include sub-broker requests waiting for approval.</p></div></div>
    {team && <TeamPanel p={team} onClose={() => setTeam(null)} />}{add && <AddSubBroker sponsor={add} onClose={() => setAdd(null)} onDone={() => { setAdd(null); L.reload(); }} />}</>;
}

const REPORTS: { key: string; label: string; group: string; perm: string[]; dates?: boolean; money?: string[]; dateCols?: string[] }[] = [
  { key: 'project_summary', label: 'Project-wise summary', group: 'Inventory', perm: ['crm.inventory', 'crm.bookings', 'crm.leads.all'], money: ['unsold_value', 'sold_value'] },
  { key: 'unsold', label: 'Unsold inventory', group: 'Inventory', perm: ['crm.inventory', 'crm.leads.own', 'crm.leads.all'], money: ['rate'] },
  { key: 'unassigned_leads', label: 'Unassigned leads', group: 'Leads', perm: ['crm.leads.all'], dateCols: ['created_at'] },
  { key: 'lead_source', label: 'Lead source → visit → booking', group: 'Leads', perm: ['crm.leads.all'], dates: true },
  { key: 'executive', label: 'Sales team performance', group: 'Leads', perm: ['crm.leads.all'], dates: true, money: ['booked_value'] },
  { key: 'collection', label: 'Collection list', group: 'Payments', perm: ['crm.receipts', 'crm.leads.all'], dates: true, money: ['amount'], dateCols: ['paid_on'] },
  { key: 'collection_summary', label: 'Collection summary', group: 'Payments', perm: ['crm.receipts', 'crm.leads.all'], dates: true, money: ['amount'] },
  { key: 'upcoming_dues', label: 'Upcoming instalments (30 days)', group: 'Payments', perm: ['crm.receipts', 'crm.leads.all'], money: ['amount'], dateCols: ['due_date'] },
  { key: 'associates', label: 'Associate / broker performance', group: 'Associates', perm: ['crm.leads.all'], money: ['business'] },
];
const LINKS: [string, string, string, string[]][] = [
  ['Payments', 'Booking due & demands', '/crm/dues/', ['crm.receipts', 'crm.leads.all']], ['Bookings', 'Bookings, booking-wise amount & customer ledger', '/crm/bookings/', ['crm.bookings', 'crm.receipts']],
  ['Bookings', 'Possession / handover report', '/crm/clients/', ['crm.bookings', 'crm.receipts', 'crm.leads.all']], ['Leads', 'Site visit report', '/crm/visits/', ['crm.leads.own', 'crm.leads.all']],
  ['Leads', 'Marketing campaign report', '/crm/campaigns/', ['crm.campaigns', 'crm.leads.all']], ['Bookings', 'Loan sheet / pipeline', '/loan/files/', ['loan.manage', 'loan.work', 'loan.view']],
  ['Inventory', 'Inventory overview (Excel)', '/crm/overview/', ['crm.inventory', 'crm.bookings']], ['Leads', 'Targets & incentives', '/crm/targets/', ['sales.targets', 'crm.leads.own', 'crm.leads.all']],
];
const LABEL = (k: string) => k.replace(/_/g, ' ').replace(/^./, c => c.toUpperCase()).replace('Pct', '%');
export function SalesReports() {
  const { can } = useApp(); const list = REPORTS.filter(r => can(...r.perm));
  const [key, setKey] = useState(() => { const r = typeof window !== 'undefined' ? new URLSearchParams(location.search).get('r') : null; return r && list.some(x => x.key === r) ? r : list[0]?.key ?? ''; });
  const today = new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10); const [from, setFrom] = useState(today.slice(0, 8) + '01'); const [to, setTo] = useState(today); const [pid, setPid] = useState('');
  const rep = list.find(r => r.key === key); const P = useLoad<any[]>('/crm/all-projects');
  const qs = new URLSearchParams({ ...(rep?.dates ? { from, to } : {}), ...(pid ? { project_id: pid } : {}) }).toString();
  const R = useLoad<any>(rep ? `/crm/sales-reports/${key}?${qs}` : null, [key, qs]);
  const rows: any[] = R.data?.rows ?? []; const keys = rows.length ? Object.keys(rows[0]).filter(k => k !== 'id') : [];
  const groups = [...new Set([...list.map(r => r.group), ...LINKS.filter(l => can(...l[3])).map(l => l[0])])];
  return <><PageHead title="Sales reports" sub="All sales reports in one place – pick a report on the left. You only see what your rights allow." />
    <div className="masters">
      <div className="card masters-nav">{groups.map(g => <div key={g}><div className="masters-sep" style={{ borderTop: 0, marginTop: 0 }}>{g}</div>
        {list.filter(r => r.group === g).map(r => <button key={r.key} className={`masters-tab${r.key === key ? ' on' : ''}`} onClick={() => setKey(r.key)}><I.FileBarChart size={15} />{r.label}</button>)}
        {LINKS.filter(l => l[0] === g && can(...l[3])).map(l => <a key={l[2]} href={l[2]} className="masters-tab"><I.ExternalLink size={14} />{l[1]}</a>)}</div>)}</div>
      <div className="card">{!rep ? <div className="empty">No report for your login.</div> : <>
        <div className="card-h"><h3>{R.data?.title ?? rep.label}</h3><div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
          <select value={pid} onChange={e => setPid(e.target.value)} style={{ maxWidth: 200 }}><option value="">All projects</option>{(P.data ?? []).map((p: any) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
          {rep.dates && <><input type="date" value={from} onChange={e => setFrom(e.target.value)} /><input type="date" value={to} onChange={e => setTo(e.target.value)} /></>}</div></div>
        {R.error ? <div className="card-b"><ErrorBox e={R.error} /></div> : <DataTable rows={R.data ? rows : null} loading={R.loading} exportName={key} cols={keys.map(k => ({ key: k, label: LABEL(k), num: typeof rows[0][k] === 'number',
          render: (r: any) => r[k] == null ? '—' : rep.money?.includes(k) ? inr(r[k]) : rep.dateCols?.includes(k) ? (String(r[k]).length > 10 ? fmtDT(r[k]) : fmtDate(r[k])) : String(r[k]) }))} />}
        {R.data?.total != null && <div className="card-b"><b>Total: {inr(R.data.total)}</b></div>}</>}</div>
    </div></>;
}

/** Associate profile inside the partner window: sponsor (tree), designation, joining date, WhatsApp, address, nominee, RERA validity. */
export function PartnerProfile({ p, onSaved }: { p: any; onSaved?: () => void }) {
  const T = useLoad<any[]>('/crm/partners/tree'); const M = useLoad<any>('/crm/masters');
  const [v, setV] = useState<any>({ sponsor_id: p.sponsor_id ?? '', designation: p.designation ?? '', joined_on: p.joined_on ? String(p.joined_on).slice(0, 10) : '', whatsapp: p.whatsapp ?? '', address: p.address ?? '',
    nominee_name: p.nominee_name ?? '', nominee_relation: p.nominee_relation ?? '', nominee_phone: p.nominee_phone ?? '', rera_valid_till: p.rera_valid_till ? String(p.rera_valid_till).slice(0, 10) : '' });
  const [err, setErr] = useState<any>(null); const [ok, setOk] = useState(false);
  const save = async () => { setErr(null); setOk(false); try { const b: any = {}; for (const [k, x] of Object.entries(v)) if (x !== '' && x != null) b[k] = k === 'sponsor_id' ? Number(x) : x;
    await patch(`/crm/partners/${p.id}`, b); setOk(true); onSaved?.(); } catch (e) { setErr(e); } };
  const f = (k: string, label: string, type = 'text') => <div className="fld"><label>{label}</label><input type={type} value={v[k]} onChange={e => setV({ ...v, [k]: e.target.value })} /></div>;
  return <details className="card card-in mb"><summary style={{ cursor: 'pointer', fontWeight: 600 }}>Associate profile & sponsor (tree)</summary><ErrorBox e={err} />
    <div className="form mt">
      <div className="fld"><label>Sponsor (brought by)</label><select value={v.sponsor_id} onChange={e => setV({ ...v, sponsor_id: e.target.value })}><option value="">— Company (top) —</option>{(T.data ?? []).filter((x: any) => x.id !== p.id).map((x: any) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></div>
      <div className="fld"><label>Designation</label><select value={v.designation} onChange={e => setV({ ...v, designation: e.target.value })}><option value="">—</option>{(M.data?.cp_designation ?? []).map((x: any) => <option key={x.id}>{x.name}</option>)}</select></div>
      {f('joined_on', 'Joining date', 'date')}{f('whatsapp', 'WhatsApp')}{f('rera_valid_till', 'RERA valid till', 'date')}{f('address', 'Address')}
      {f('nominee_name', 'Nominee name')}{f('nominee_relation', 'Relation with nominee')}{f('nominee_phone', 'Nominee mobile')}</div>
    <div className="row mt"><button className="btn primary" onClick={save}>Save profile</button>{ok && <span className="small" style={{ color: 'var(--c-success)' }}>Saved</span>}</div></details>;
}
