'use client';
import { useState } from 'react';
import * as I from 'lucide-react';
import { AdminPage } from '@/components/AdminPage';
import { DataTable } from '@/components/DataTable';
import { AttendanceCalendar } from '@/components/Calendar';
import { Badge, Modal, PageHead, Person, Tabs, ErrorBox, useLoad, useToast } from '@/components/ui';
import { get, patch, post, download, fmtTime, fmtDate, hm, today, thisPeriod, fmtDT } from '@/lib/api';
import { useApp } from '@/lib/ctx';

function Edit({ row, date, onClose, onSaved }: any) {
  const toLocal = (d: string) => d ? new Date(new Date(d).getTime() + 330 * 60000).toISOString().slice(0, 16) : '';
  const [v, setV] = useState({ in: toLocal(row.punch_in_at), out: toLocal(row.punch_out_at), reason: '' }); const [err, setErr] = useState<any>(null);
  const hist = useLoad<any[]>(row.attendance_id ? `/attendance/${row.attendance_id}/history` : null);
  const iso = (l: string) => l ? new Date(l + ':00+05:30').toISOString() : undefined;
  const save = async () => { try { if (row.attendance_id) await patch(`/attendance/${row.attendance_id}`, { punch_in_at: iso(v.in), punch_out_at: iso(v.out), reason: v.reason }); else await post('/attendance/manual', { employee_id: row.id, work_date: date, punch_in_at: iso(v.in), punch_out_at: iso(v.out), reason: v.reason }); onSaved(); } catch (e) { setErr(e); } };
  return <Modal title={`Attendance – ${row.name} · ${fmtDate(date)}`} onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" onClick={save}>Save with reason</button></>}>
    <ErrorBox e={err} /><div className="form"><div className="fld"><label>Punch in (IST)</label><input type="datetime-local" value={v.in} onChange={e => setV({ ...v, in: e.target.value })} /></div><div className="fld"><label>Punch out (IST)</label><input type="datetime-local" value={v.out} onChange={e => setV({ ...v, out: e.target.value })} /></div>
      <div className="fld full"><label>Reason (audited) <span className="req">*</span></label><textarea value={v.reason} onChange={e => setV({ ...v, reason: e.target.value })} /></div></div>
    {hist.data?.length ? <><h3 className="mt mb">Change history</h3>{hist.data.map(h => <div key={h.id} className="kv"><span><b>{h.change_type.replace(/_/g, ' ')}</b> <span className="muted">by {h.email ?? 'employee app'}</span>{h.reason && <div className="small muted">{h.reason}</div>}</span><span className="small muted">{fmtDT(h.created_at)}</span></div>)}</> : null}
  </Modal>;
}

function Attendance() {
  const { can } = useApp(); const toast = useToast();
  const [tab, setTab] = useState('daily'); const [date, setDate] = useState(today()); const [period, setPeriod] = useState(thisPeriod());
  const daily = useLoad<any[]>(tab === 'daily' ? `/attendance/daily?date=${date}` : null, [date, tab]);
  const emps = useLoad<any[]>('/employees'); const [emp, setEmp] = useState<number | null>(null);
  const cal = useLoad<any>(tab === 'monthly' && emp ? `/attendance/monthly?period=${period}&employee_id=${emp}` : null, [emp, period, tab]);
  const corr = useLoad<any[]>(tab === 'corrections' ? '/attendance-corrections' : null, [tab]);
  const [edit, setEdit] = useState<any>(null);
  const counts = (daily.data ?? []).reduce((a: any, r) => { const k = r.currently_working ? 'working' : r.status; a[k] = (a[k] ?? 0) + 1; return a; }, {});
  return <>
    <PageHead title="Attendance" sub="GPS punch-in/out with server timestamps, geofence verification, rule-based day status and full audit trail">
      <button className="btn" onClick={() => download(`/reports/attendance-monthly?period=${period}&format=xlsx`)}><I.FileSpreadsheet size={15} />Monthly report</button></PageHead>
    <Tabs tabs={[['daily', 'Daily register'], ['monthly', 'Employee calendar'], ['corrections', 'Correction requests']]} value={tab} onChange={setTab} />
    {tab === 'daily' && <div className="card"><DataTable rows={daily.data} loading={daily.loading} exportName={`attendance-${date}`}
      filters={<><input type="date" value={date} onChange={e => setDate(e.target.value)} />{Object.entries(counts).map(([k, v]) => <Badge key={k} s={k === 'working' ? 'in_progress' : k}>{k.replace('_', ' ')} {v as any}</Badge>)}</>}
      onRow={can('attendance.manage') ? r => setEdit(r) : undefined}
      cols={[{ key: 'name', label: 'Employee', render: r => <Person name={r.name} sub={`${r.employee_code} · ${r.department ?? ''}`} /> }, { key: 'site', label: 'Site' },
        { key: 'status', label: 'Status', render: r => <div className="row">{r.currently_working ? <Badge s="in_progress">working now</Badge> : <Badge s={r.status} />}{r.notes?.some((n: string) => n.includes('permission')) && <Badge c="b-blue">permission</Badge>}</div> },
        { key: 'punch_in_at', label: 'In', render: r => fmtTime(r.punch_in_at) }, { key: 'punch_out_at', label: 'Out', render: r => fmtTime(r.punch_out_at) },
        { key: 'worked_minutes', label: 'Worked', num: true, render: r => r.worked_minutes ? hm(r.worked_minutes) : '—' }, { key: 'late_minutes', label: 'Late', num: true, render: r => r.late_minutes ? <span style={{ color: 'var(--c-warning)' }}>{r.late_minutes}m</span> : '—' },
        { key: 'overtime_minutes', label: 'OT', num: true, render: r => r.overtime_minutes ? hm(r.overtime_minutes) : '—' },
        { key: 'in_within_geofence', label: 'Geofence', render: r => r.in_within_geofence == null ? <span className="muted small">{r.duty_type === 'field' ? 'field duty' : '—'}</span> : r.in_within_geofence ? <Badge c="b-green">inside</Badge> : <Badge c="b-red">outside</Badge> }]} /></div>}
    {tab === 'monthly' && <div className="card card-b"><div className="row mb"><select className="btn" value={emp ?? ''} onChange={e => setEmp(Number(e.target.value))}><option value="">Select employee…</option>{emps.data?.map(e => <option key={e.id} value={e.id}>{e.full_name} ({e.employee_code})</option>)}</select><input type="month" className="btn" value={period} onChange={e => setPeriod(e.target.value)} /></div>
      {emp ? <AttendanceCalendar data={cal.data} /> : <div className="empty">Choose an employee to see their month — approved leave appears as “On leave”, never as absent.</div>}</div>}
    {tab === 'corrections' && <div className="card"><DataTable rows={corr.data} cols={[{ key: 'name', label: 'Employee', render: r => <Person name={r.name} sub={r.employee_code} /> }, { key: 'work_date', label: 'Date', render: r => fmtDate(r.work_date) }, { key: 'requested_in', label: 'Requested', render: r => `${r.requested_in?.slice(0, 5) ?? '—'} → ${r.requested_out?.slice(0, 5) ?? '—'}` }, { key: 'reason', label: 'Reason' }, { key: 'status', label: 'Status', render: r => <Badge s={r.status} /> }, { key: 'created_at', label: 'Requested on', render: r => fmtDT(r.created_at) }]} empty="No correction requests" /></div>}
    {edit && <Edit row={edit} date={date} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); toast('Attendance updated'); daily.reload(); }} />}
  </>;
}
export default function Page() { return <AdminPage><Attendance /></AdminPage>; }
