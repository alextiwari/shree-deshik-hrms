'use client';
/** Old ideas batch A: "Ending soon" list with vehicle papers (#8) and monthly employee rating (#30). */
import { useState } from 'react';
import * as I from 'lucide-react';
import { Badge, ErrorBox, PageHead, Stat, Tabs, useLoad, useToast } from '@/components/ui';
import { download, fmtDate, put, today } from '@/lib/api';
import { useApp } from '@/lib/ctx';

const KIND: Record<string, string> = { employee_document: 'Employee document', insurance: 'Health insurance', project_document: 'Company / project document', vehicle: 'Vehicle', asset_warranty: 'Asset warranty' };
const left = (n: number) => n < 0 ? <Badge c="b-red">{`Ended ${-n} days ago`}</Badge> : n === 0 ? <Badge c="b-red">Today</Badge> : n <= 7 ? <Badge c="b-orange">{`${n} days`}</Badge> : <Badge c="b-yellow">{`${n} days`}</Badge>;

export function ExpiringPage() {
  const { can } = useApp(); const [days, setDays] = useState('30'); const [f, setF] = useState('all');
  const l = useLoad<any[]>(`/expiring?days=${days}`, [days]); const rows = (l.data ?? []).filter(r => f === 'all' || r.kind === f);
  const n = (fn: (r: any) => boolean) => (l.data ?? []).filter(fn).length;
  return <>
    <PageHead title="Ending soon" sub="Documents, insurance, vehicle papers and warranties that end soon. A reminder goes out 30, 7 and 1 day before, and on the day." />
    <ErrorBox e={l.error} />
    <div className="grid g4 mb">
      <Stat icon={<I.AlertOctagon size={20} />} label="Already ended" value={n(r => r.days_left < 0)} color="var(--c-danger)" />
      <Stat icon={<I.AlarmClock size={20} />} label="Within 7 days" value={n(r => r.days_left >= 0 && r.days_left <= 7)} color="var(--c-warning)" />
      <Stat icon={<I.CalendarClock size={20} />} label="Within 30 days" value={n(r => r.days_left >= 0 && r.days_left <= 30)} color="var(--c-primary)" />
      <Stat icon={<I.Truck size={20} />} label="Vehicle papers" value={n(r => r.kind === 'vehicle')} color="var(--c-success)" />
    </div>
    <div className="card mb"><div className="card-b">
      <div className="row" style={{ flexWrap: 'wrap', gap: 8 }}>
        <Tabs tabs={[['all', 'All'], ...Object.entries(KIND)] as [string, string][]} value={f} onChange={setF} />
        <select value={days} onChange={e => setDays(e.target.value)}>{['7', '30', '60', '90', '180'].map(d => <option key={d} value={d}>{`Next ${d} days`}</option>)}</select>
      </div>
      <div className="tbl-wrap mt"><table className="tbl"><thead><tr><th>What</th><th>Whose</th><th>Type</th><th>Ends on</th><th>Left</th></tr></thead><tbody>
        {rows.map(r => <tr key={`${r.kind}-${r.id}-${r.title}`}><td><a href={r.link}><b>{r.title}</b></a></td><td>{r.who}</td><td>{KIND[r.kind] ?? r.kind}</td><td>{fmtDate(r.until)}</td><td>{left(Number(r.days_left))}</td></tr>)}
        {l.data && !rows.length && <tr><td colSpan={5} className="muted">Nothing ends in this period.</td></tr>}
      </tbody></table></div></div></div>
    {(can('assets.manage') || can('org.manage')) && <VehiclePapers onChanged={l.reload} />}
  </>;
}

function VehiclePapers({ onChanged }: { onChanged: () => void }) {
  const l = useLoad<any[]>('/vehicles/papers'); const toast = useToast();
  const save = async (v: any, k: string, val: string) => { try { await put(`/vehicles/${v.id}/papers`, { [k]: val || null }); toast('Saved'); l.reload(); onChanged(); } catch (e: any) { toast(e.message); } };
  const cols: [string, string][] = [['insurance_until', 'Insurance'], ['puc_until', 'PUC'], ['fitness_until', 'Fitness'], ['permit_until', 'Permit']];
  return <div className="card"><div className="card-h"><b>Vehicle papers</b><span className="small muted"> · fill the end date of each paper</span></div><div className="card-b">
    <ErrorBox e={l.error} />
    <div className="tbl-wrap"><table className="tbl"><thead><tr><th>Vehicle</th>{cols.map(([, t]) => <th key={t}>{t}</th>)}</tr></thead><tbody>
      {(l.data ?? []).map(v => <tr key={v.id} style={{ opacity: v.is_active ? 1 : .55 }}><td><b>{v.number}</b>{v.kind && <span className="small muted"> · {v.kind}</span>}</td>
        {cols.map(([k]) => <td key={k}><input type="date" defaultValue={v[k]?.slice(0, 10) ?? ''} onBlur={e => { if ((e.target.value || null) !== (v[k]?.slice(0, 10) ?? null)) save(v, k, e.target.value); }} /></td>)}</tr>)}
      {l.data && !l.data.length && <tr><td colSpan={5} className="muted">No vehicles yet – add them in Purchase & site ops.</td></tr>}
    </tbody></table></div></div></div>;
}

const STARS = (n: number) => '★'.repeat(n) + '☆'.repeat(5 - n);
const thisMonth = () => today().slice(0, 7);

export function RatingsPage() {
  const [tab, setTab] = useState('team');
  return <>
    <PageHead title="Monthly rating" sub="Managers and department heads give each team member 1 to 5 stars once a month, with a short note. Nobody rates himself." />
    <Tabs tabs={[['team', 'Rate my team'], ['report', 'Report'], ['mine', 'My ratings']]} value={tab} onChange={setTab} />
    <div className="mt">{tab === 'team' ? <RateTeam /> : tab === 'report' ? <RatingReport /> : <MyRatings />}</div>
  </>;
}

function RateTeam() {
  const [m, setM] = useState(thisMonth()); const l = useLoad<any>(`/ratings?month=${m}`, [m]); const toast = useToast(); const [notes, setNotes] = useState<Record<number, string>>({});
  const rate = async (r: any, rating: number) => {
    const note = notes[r.id] ?? r.note ?? '';
    if (rating <= 2 && !note.trim()) { toast('Write a note first for 1 or 2 stars – it helps the employee improve'); return; }
    try { await put('/ratings', { employee_id: r.id, month: m, rating, note: note || undefined }); toast('Saved'); l.reload(); } catch (e: any) { toast(e.message); }
  };
  return <div className="card"><div className="card-b">
    <div className="row mb" style={{ gap: 8 }}><input type="month" value={m} max={thisMonth()} onChange={e => setM(e.target.value)} />{l.data && <span className="muted">{`${l.data.rated} of ${l.data.rows.length} rated`}</span>}</div>
    <ErrorBox e={l.error} />
    <div className="tbl-wrap"><table className="tbl"><thead><tr><th>Employee</th><th>Department</th><th>Note</th><th>Rating</th></tr></thead><tbody>
      {(l.data?.rows ?? []).map((r: any) => <tr key={r.id}><td><b>{r.name}</b><div className="small muted">{r.employee_code} · {r.designation ?? ''}</div></td><td>{r.department ?? '—'}</td>
        <td><input style={{ minWidth: 200 }} placeholder="Short note (needed for 1–2 stars)" defaultValue={r.note ?? ''} onChange={e => setNotes({ ...notes, [r.id]: e.target.value })} /></td>
        <td style={{ whiteSpace: 'nowrap' }}>{[1, 2, 3, 4, 5].map(s => <button key={s} className="btn sm" title={`${s}`} onClick={() => rate(r, s)} style={{ color: (r.rating ?? 0) >= s ? '#f5a623' : '#bbb', fontSize: 18, padding: '0 4px', border: 0, background: 'none' }}>★</button>)}</td></tr>)}
      {l.data && !l.data.rows.length && <tr><td colSpan={4} className="muted">No team members found.</td></tr>}
    </tbody></table></div></div></div>;
}

function RatingReport() {
  const [from, setFrom] = useState(thisMonth()); const [to, setTo] = useState(thisMonth()); const l = useLoad<any>(`/ratings/report?from=${from}&to=${to}`, [from, to]);
  return <div className="card"><div className="card-b">
    <div className="row mb" style={{ gap: 8, flexWrap: 'wrap' }}><span>From</span><input type="month" value={from} onChange={e => setFrom(e.target.value)} /><span>to</span><input type="month" value={to} onChange={e => setTo(e.target.value)} />
      <button className="btn" onClick={() => download(`/ratings/report?from=${from}&to=${to}&format=xlsx`, `ratings-${from}-${to}.xlsx`)}><I.Download size={14} />Excel</button></div>
    <ErrorBox e={l.error} />
    {l.data?.by_department?.length > 0 && <div className="row mb" style={{ flexWrap: 'wrap', gap: 8 }}>{l.data.by_department.map((d: any) => <Badge key={d.department} c="b-blue">{`${d.department}: ${d.average} ★`}</Badge>)}</div>}
    <div className="tbl-wrap"><table className="tbl"><thead><tr><th>Employee</th><th>Department</th><th>Months</th><th>Average</th><th>Lowest</th><th>Highest</th><th>Latest note</th></tr></thead><tbody>
      {(l.data?.rows ?? []).map((r: any) => <tr key={r.id}><td><b>{r.name}</b> <span className="small muted">{r.employee_code}</span></td><td>{r.department ?? '—'}</td><td>{r.months}</td><td><b>{r.average}</b></td><td>{r.lowest}</td><td>{r.highest}</td><td className="small">{r.last_note ?? ''}</td></tr>)}
      {l.data && !l.data.rows.length && <tr><td colSpan={7} className="muted">No ratings in this period.</td></tr>}
    </tbody></table></div></div></div>;
}

function MyRatings() {
  const l = useLoad<any[]>('/me/ratings');
  return <div className="card"><div className="card-b"><ErrorBox e={l.error} />
    <div className="tbl-wrap"><table className="tbl"><thead><tr><th>Month</th><th>Rating</th><th>Note</th></tr></thead><tbody>
      {(l.data ?? []).map(r => <tr key={r.month}><td>{r.month}</td><td style={{ color: '#f5a623', fontSize: 16 }}>{STARS(r.rating)}</td><td>{r.note ?? ''}</td></tr>)}
      {l.data && !l.data.length && <tr><td colSpan={3} className="muted">No rating yet.</td></tr>}
    </tbody></table></div></div></div>;
}
