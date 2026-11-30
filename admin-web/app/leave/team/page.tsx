'use client';
import { useState } from 'react';
import * as I from 'lucide-react';
import Link from 'next/link';
import { AdminPage } from '@/components/AdminPage';
import { Badge, PageHead, Person, Stat, useLoad } from '@/components/ui';
import { DataTable } from '@/components/DataTable';
import { KIND_LABEL, CATEGORY } from '@/components/Leave';
import { fmtDate, today, download } from '@/lib/api';

const addDays = (d: string, n: number) => { const x = new Date(d + 'T00:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };

/** Manager Leave Dashboard: who is away, what waits for me, team balances (Project Manager / Site Supervisor / Department Head). */
function TeamLeave() {
  const { data: d, loading } = useLoad<any>('/leave/team/dashboard');
  const [days] = useState(() => Array.from({ length: 14 }, (_, i) => addDays(today(), i)));
  if (loading || !d) return <div className="empty">Loading…</div>;
  const onDay = (eid: number, day: string) => d.upcoming.find((l: any) => l.employee_id === eid && l.from_date <= day && l.to_date >= day);
  return <>
    <PageHead title="Team Leave" sub="Your team: reporting staff, department, project and site staff you manage">
      <button className="btn" onClick={() => download(`/leave/reports/pending?format=xlsx`, 'pending-approvals.xlsx')}><I.Download size={14} />Pending (Excel)</button>
      <Link className="btn primary" href="/approvals/"><I.Inbox size={15} />My approvals ({d.pending_approvals.length})</Link>
    </PageHead>
    <div className="grid g4">
      <Stat icon={<I.Users size={20} />} label="Team members" value={d.team_size} />
      <Stat icon={<I.Plane size={20} />} label="On leave today" value={d.on_leave_today.length} sub={d.on_leave_today.map((l: any) => l.name).join(', ') || '—'} color="var(--c-warning)" />
      <Stat icon={<I.House size={20} />} label="Work from home today" value={d.wfh_today.length} sub={d.wfh_today.map((l: any) => l.name).join(', ') || '—'} color="var(--c-secondary)" />
      <Stat icon={<I.AlertTriangle size={20} />} label="Unauthorized absences" value={d.unauthorized.length} sub="Open, not yet explained" color="var(--c-danger)" />
    </div>
    {d.pending_approvals.length > 0 && <div className="card mt"><div className="card-h"><h3>Waiting for your decision</h3></div><div className="card-b">{d.pending_approvals.map((t: any) => <div key={t.id} className="kv"><span><b>{t.title}</b><div className="small muted">{t.summary?.reason}{t.summary?.emergency ? ' · EMERGENCY' : ''}{t.summary?.notice_days != null ? ` · applied ${t.summary.notice_days} day(s) ahead` : ''}</div></span><Link className="btn sm primary" href="/approvals/">Decide</Link></div>)}</div></div>}
    <div className="card mt"><div className="card-h"><h3>Next 14 days</h3><span className="small muted right">■ approved &nbsp; ▒ pending</span></div>
      <div className="tbl-wrap"><table className="tbl"><thead><tr><th>Employee</th>{days.map(x => <th key={x} style={{ textAlign: 'center', minWidth: 34 }}>{x.slice(8)}<div className="small muted">{new Date(x + 'T00:00:00Z').toLocaleDateString('en-IN', { weekday: 'narrow', timeZone: 'UTC' })}</div></th>)}</tr></thead>
        <tbody>{d.team.filter((t: any) => days.some(x => onDay(t.id, x))).map((t: any) => <tr key={t.id}><td><b>{t.name}</b><div className="small muted">{t.site ?? t.department}</div></td>{days.map(x => { const l = onDay(t.id, x); return <td key={x} title={l ? `${l.request_no} ${KIND_LABEL[l.request_kind]} ${l.code ?? ''} (${l.status})` : ''} style={{ textAlign: 'center', background: l ? (l.status === 'approved' ? (l.color ?? 'var(--c-primary)') : 'repeating-linear-gradient(45deg,#f4c27a,#f4c27a 3px,#fff 3px,#fff 6px)') : undefined, color: l?.status === 'approved' ? '#fff' : undefined, fontSize: 11 }}>{l ? (l.request_kind === 'wfh' ? 'WFH' : l.code ?? '') : ''}</td>; })}</tr>)}</tbody></table>
        {!d.team.some((t: any) => days.some(x => onDay(t.id, x))) && <div className="empty small">Nobody in your team has leave in the next 14 days.</div>}</div></div>
    <div className="card mt"><div className="card-h"><h3>Team balances</h3></div>
      <DataTable rows={d.team} exportName="team-leave-balances" cols={[{ key: 'name', label: 'Employee', render: (r: any) => <Person name={r.name} sub={`${r.employee_code} · ${r.designation ?? ''}`} photo={r.photo_file_id} /> },
        { key: 'staff_category', label: 'Category', render: (r: any) => CATEGORY.find(c => c[0] === r.staff_category)?.[1] }, { key: 'site', label: 'Site / Dept', render: (r: any) => r.site ?? r.department },
        { key: 'cl', label: 'CL', num: true }, { key: 'sl', label: 'SL', num: true }, { key: 'el', label: 'EL', num: true }, { key: 'co', label: 'Comp-off', num: true }]} /></div>
    {d.unauthorized.length > 0 && <div className="card mt"><div className="card-h"><h3>Unauthorized absences in your team</h3></div><div className="card-b">{d.unauthorized.map((a: any) => <div key={a.id} className="kv"><span><b>{a.name}</b> <span className="small muted">{a.employee_code}</span></span><span>{fmtDate(a.absence_date)} <Badge s={a.status} /></span></div>)}</div></div>}
  </>;
}
export default function Page() { return <AdminPage><TeamLeave /></AdminPage>; }
