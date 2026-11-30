'use client';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { DrillDown, DrillKey, filterDaily } from '@/components/DrillDown';
import * as I from 'lucide-react';
import { AreaChart, Area, XAxis, YAxis, Tooltip, ResponsiveContainer, BarChart, Bar, CartesianGrid } from 'recharts';
import { AdminPage } from '@/components/AdminPage';
import { Stat, Badge, PageHead, Person, useLoad } from '@/components/ui';
import { inr, fmtDT, fmtDate } from '@/lib/api';

function Dashboard() {
  const [site, setSite] = useState(''); const sites = useLoad<any[]>('/m/sites');
  const { data: d } = useLoad<any>(`/dashboard${site ? `?site_id=${site}` : ''}`);
  const { data: daily } = useLoad<any[]>(`/attendance/daily${site ? `?site_id=${site}` : ''}`);
  // Customise: hide cards you don't need (saved in this browser)
  const [hidden, setHidden] = useState<string[]>([]); const [custom, setCustom] = useState(false);
  useEffect(() => { try { setHidden(JSON.parse(localStorage.getItem('sdi.dash.hidden') || '[]')); setSite(localStorage.getItem('sdi.dash.site') || ''); } catch {} }, []);
  const toggle = (k: string) => { const n = hidden.includes(k) ? hidden.filter(x => x !== k) : [...hidden, k]; setHidden(n); try { localStorage.setItem('sdi.dash.hidden', JSON.stringify(n)); } catch {} };
  const pickSite = (v: string) => { setSite(v); try { localStorage.setItem('sdi.dash.site', v); } catch {} };
  const show = (k: string) => custom || !hidden.includes(k);
  const Hide = ({ k }: { k: string }) => custom ? <label className="dash-hide" onClick={e => e.stopPropagation()}><input type="checkbox" checked={!hidden.includes(k)} onChange={() => toggle(k)} /> show</label> : null;
  const [drill, setDrill] = useState<DrillKey | null>(null); const router = useRouter();
  const open = (k: DrillKey) => () => setDrill(k);
  const notOut = daily ? filterDaily(daily, 'not_punched_out').length : 0;
  if (!d) return <div className="empty">Loading dashboard…</div>;
  const pct = d.total_employees ? Math.round(d.present / Math.max(1, d.total_employees - d.off_today) * 100) : 0;
  return <>
    <PageHead title="Overview" sub={<>Live workforce status for {fmtDate(d.date)} · all figures from the central database</>}>
      <select className="btn" value={site} onChange={e => pickSite(e.target.value)} title="Show only one site / project"><option value="">All sites</option>{(sites.data ?? []).map((x: any) => <option key={x.id} value={x.id}>{x.name}</option>)}</select>
      <button className={`btn${custom ? ' primary' : ''}`} onClick={() => setCustom(c => !c)} title="Choose which cards to show"><I.LayoutGrid size={15} />{custom ? 'Done' : 'Customise'}</button>
      <Link className="btn" href="/tv/" target="_blank"><I.Tv size={15} />TV board</Link>
      <Link className="btn" href="/reports/"><I.BarChart3 size={15} />Reports</Link><Link className="btn primary" href="/employees/?new=1"><I.UserPlus size={15} />Add Employee</Link>
    </PageHead>
    <div className="grid g8">
      {show('Total employees') && <div className="dash-cell"><Hide k="Total employees" /><Stat icon={<I.Users size={20} />} label="Total employees" value={d.total_employees} onClick={open('total')} sub={`${d.off_today} on weekly off / holiday today`} color="var(--c-secondary)" /></div>}
      {show('Present today') && <div className="dash-cell"><Hide k="Present today" /><Stat icon={<I.UserCheck size={20} />} label="Present today" value={d.present} onClick={open('present')} sub={<><b style={{ color: 'var(--c-success)' }}>{pct}%</b> attendance · {d.half_day} half-day</>} color="var(--c-success)" /></div>}
      {show('Absent') && <div className="dash-cell"><Hide k="Absent" /><Stat icon={<I.UserX size={20} />} label="Absent" value={d.absent} onClick={open('absent')} sub="No punch & no approved leave" color="var(--c-danger)" /></div>}
      {show('On leave') && <div className="dash-cell"><Hide k="On leave" /><Stat icon={<I.Plane size={20} />} label="On leave" value={d.on_leave} onClick={open('on_leave')} sub="Approved leave today" color="#2563EB" /></div>}
      {show('Late arrivals') && <div className="dash-cell"><Hide k="Late arrivals" /><Stat icon={<I.AlarmClock size={20} />} label="Late arrivals" value={d.late} onClick={open('late')} sub="Beyond grace, not covered by permission" color="var(--c-warning)" /></div>}
      {show('Currently working') && <div className="dash-cell"><Hide k="Currently working" /><Stat icon={<I.HardHat size={20} />} label="Currently working" value={d.currently_working} onClick={open('working')} sub="Punched in, not yet out" /></div>}
      {show('Active GPS sessions') && <div className="dash-cell"><Hide k="Active GPS sessions" /><Stat icon={<I.Navigation size={20} />} label="Active GPS sessions" value={d.gps_sessions} onClick={() => router.push('/gps/')} sub="Consented work-session tracking" color="#0E9384" /></div>}
      {show('Pending approvals') && <div className="dash-cell"><Hide k="Pending approvals" /><Stat icon={<I.Inbox size={20} />} label="Pending approvals" value={d.pending_approvals.total} onClick={() => router.push('/approvals/')} sub={`${d.pending_approvals.leave} leave · ${d.pending_approvals.expense} expense · ${d.pending_approvals.correction} correction`} color="#9333EA" /></div>}
    </div>
    {notOut > 0 && <div className="card mt click-banner" onClick={open('not_punched_out')} role="button" style={{ padding: '12px 16px', display: 'flex', alignItems: 'center', gap: 10, borderColor: 'var(--c-warning)', cursor: 'pointer' }}>
      <I.BellRing size={18} color="var(--c-warning)" /><b>{notOut} employee{notOut > 1 ? 's' : ''} still punched in after shift end</b><span className="muted small">— see names, reasons and “still working” replies</span><I.ChevronRight size={16} style={{ marginLeft: 'auto' }} /></div>}
    <div className="grid g3 mt">
      <div className="card span2" style={{ display: show('Attendance – last 14 days') ? undefined : 'none', position: 'relative' }}><Hide k="Attendance – last 14 days" /><div className="card-h"><h3>Attendance – last 14 days</h3><span className="muted small">employees punched in per day</span></div>
        <div className="card-b" style={{ height: 250 }}><ResponsiveContainer><AreaChart data={d.attendance_trend.map((x: any) => ({ ...x, label: x.date.slice(5) }))}>
          <defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="var(--c-primary)" stopOpacity={0.35} /><stop offset="100%" stopColor="var(--c-primary)" stopOpacity={0} /></linearGradient></defs>
          <CartesianGrid strokeDasharray="3 3" stroke="var(--c-border)" vertical={false} /><XAxis dataKey="label" tick={{ fontSize: 11, fill: 'var(--c-text-muted)' }} axisLine={false} tickLine={false} /><YAxis allowDecimals={false} tick={{ fontSize: 11, fill: 'var(--c-text-muted)' }} axisLine={false} tickLine={false} width={28} />
          <Tooltip contentStyle={{ borderRadius: 10, border: '1px solid var(--c-border)' }} /><Area type="monotone" dataKey="present" stroke="var(--c-primary)" strokeWidth={2.5} fill="url(#g)" /></AreaChart></ResponsiveContainer></div></div>
      <div className="card" style={{ display: show('Payroll & finance') ? undefined : 'none', position: 'relative' }}><Hide k="Payroll & finance" /><div className="card-h"><h3>Payroll & finance</h3></div><div className="card-b">
        <div className="kv"><span className="muted">Latest payroll</span><b>{d.payroll ? d.payroll.period : '—'} {d.payroll && <Badge s={d.payroll.status} />}</b></div>
        <div className="kv"><span className="muted">Net payout</span><b>{inr(d.payroll?.total_net)}</b></div>
        <div className="kv"><span className="muted">Employees in run</span><b>{d.payroll?.employee_count ?? '—'}</b></div>
        <div className="kv"><span className="muted">Reimbursements payable</span><b style={{ color: 'var(--c-warning)' }}>{inr(d.expenses.payable)}</b></div>
        <div className="kv"><span className="muted">Assets issued</span><b>{d.assets.assigned} / {d.assets.total}</b></div>
        <div className="kv"><span className="muted">Assets in repair</span><b>{d.assets.in_repair}</b></div>
        <Link href="/payroll/" className="btn sm mt" style={{ width: '100%', justifyContent: 'center' }}>Open payroll</Link>
      </div></div>
    </div>
    <div className="grid g3 mt">
      <div className="card" style={{ display: show('Department strength') ? undefined : 'none', position: 'relative' }}><Hide k="Department strength" /><div className="card-h"><h3>Department strength</h3></div><div className="card-b" style={{ height: 240 }}><ResponsiveContainer><BarChart data={d.by_department} layout="vertical" margin={{ left: 10 }}>
        <XAxis type="number" hide /><YAxis type="category" dataKey="department" width={120} tick={{ fontSize: 11, fill: 'var(--c-text-muted)' }} axisLine={false} tickLine={false} /><Tooltip />
        <Bar dataKey="employees" fill="var(--c-secondary)" radius={[0, 4, 4, 0]} barSize={10} name="Employees" /><Bar dataKey="present_today" fill="var(--c-primary)" radius={[0, 4, 4, 0]} barSize={10} name="Present today" /></BarChart></ResponsiveContainer></div></div>
      <div className="card" style={{ display: show('Expenses this month') ? undefined : 'none', position: 'relative' }}><Hide k="Expenses this month" /><div className="card-h"><h3>Expenses this month</h3><span className="muted small">by category</span></div><div className="card-b" style={{ height: 240 }}><ResponsiveContainer><BarChart data={d.expense_by_category.filter((x: any) => x.amount > 0)}>
        <XAxis dataKey="category" tick={{ fontSize: 10.5, fill: 'var(--c-text-muted)' }} axisLine={false} tickLine={false} /><YAxis tick={{ fontSize: 10.5, fill: 'var(--c-text-muted)' }} axisLine={false} tickLine={false} width={44} /><Tooltip formatter={(v: any) => inr(v)} />
        <Bar dataKey="amount" fill="var(--c-accent)" radius={[5, 5, 0, 0]} barSize={26} /></BarChart></ResponsiveContainer></div></div>
      <div className="card" style={{ display: show('Recent activity') ? undefined : 'none', position: 'relative' }}><Hide k="Recent activity" /><div className="card-h"><h3>Recent activity</h3><Link href="/audit/" className="muted small">Audit log →</Link></div><div style={{ padding: '4px 16px' }}>
        {d.recent_activity.map((a: any, i: number) => <div key={i} className="kv"><span><b style={{ fontWeight: 600 }}>{a.action.replace(/[._]/g, ' ')}</b> <span className="muted">· {a.entity.replace(/_/g, ' ')}</span><div className="small muted">{a.email ?? 'system'}</div></span><span className="small muted">{fmtDT(a.created_at)}</span></div>)}</div></div>
    </div>
    <div className="card mt"><div className="card-h"><h3>Today’s attendance register</h3><Link href="/attendance/" className="muted small">Full register →</Link></div>
      <div className="tbl-wrap"><table className="tbl"><thead><tr><th>Employee</th><th>Site</th><th>Status</th><th>In</th><th>Out</th><th>Geofence</th><th className="num">Late</th></tr></thead><tbody>
        {(daily ?? []).slice(0, 8).map(r => <tr key={r.id}><td><Person name={r.name} photo={r.photo_file_id} sub={r.employee_code} /></td><td className="muted">{r.site ?? '—'}</td><td><Badge s={r.currently_working ? 'in_progress' : r.status}>{r.currently_working ? 'working' : undefined}</Badge></td>
          <td>{r.punch_in_at ? new Date(r.punch_in_at).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' }) : '—'}</td><td>{r.punch_out_at ? new Date(r.punch_out_at).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' }) : '—'}</td>
          <td>{r.in_within_geofence == null ? <span className="muted">—</span> : r.in_within_geofence ? <Badge c="b-green">inside</Badge> : <Badge c="b-red">outside</Badge>}</td><td className="num">{r.late_minutes ? `${r.late_minutes}m` : '—'}</td></tr>)}</tbody></table></div></div>
    {drill && <DrillDown k={drill} rows={daily ?? []} onClose={() => setDrill(null)} />}
  </>;
}
export default function Page() { return <AdminPage><Dashboard /></AdminPage>; }
