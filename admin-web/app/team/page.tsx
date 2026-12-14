'use client';
import { useState } from 'react';
import { WaIcon } from '@/components/CallBtns';
import * as I from 'lucide-react';
import { AdminPage } from '@/components/AdminPage';
import { DataTable } from '@/components/DataTable';
import { Badge, Modal, PageHead, Person, Stat, Tabs, ErrorBox, useLoad, useToast } from '@/components/ui';
import { post, fmtDate, fmtTime, fmtDT, fileUrl, hm, today } from '@/lib/api';
import { useApp } from '@/lib/ctx';

function MarkAttendance({ emp, onClose, onSaved }: { emp: any; onClose: () => void; onSaved: () => void }) {
  const toast = useToast(); const [v, setV] = useState<any>({ work_date: today(), in: '09:00', out: '' }); const [err, setErr] = useState<any>(null);
  const iso = (d: string, t: string) => new Date(`${d}T${t}:00+05:30`).toISOString();
  return <Modal title={`हाज़िरी लगाएँ: ${emp.name}`} onClose={onClose} footer={<button className="btn primary" onClick={async () => { try { await post('/attendance/mark', { employee_id: emp.id, work_date: v.work_date, punch_in_at: iso(v.work_date, v.in), punch_out_at: v.out ? iso(v.work_date, v.out) : undefined, reason: v.reason }); toast('हाज़िरी लगाई ✓'); onSaved(); } catch (e) { setErr(e); } }}>Save</button>}><ErrorBox e={err} />
    <div className="form"><div className="fld"><label>Date</label><input type="date" value={v.work_date} max={today()} onChange={e => setV({ ...v, work_date: e.target.value })} /></div><div className="fld"><label>In</label><input type="time" value={v.in} onChange={e => setV({ ...v, in: e.target.value })} /></div>
      <div className="fld"><label>Out (optional)</label><input type="time" value={v.out} onChange={e => setV({ ...v, out: e.target.value })} /></div>
      <div className="fld full"><label>कारण <span className="req">*</span></label><input value={v.reason ?? ''} placeholder="जैसे: phone ख़राब था, site पर network नहीं" onChange={e => setV({ ...v, reason: e.target.value })} /></div></div>
    <div className="note mt">यह entry history में "Manager ने लगाई" के रूप में दर्ज होगी और employee को सूचना जाएगी।</div></Modal>;
}

function Team() {
  const { can, me } = useApp(); const toast = useToast(); const [tab, setTab] = useState('team'); const [date, setDate] = useState(today());
  const team = useLoad<any>(tab === 'team' ? `/team/today?date=${date}` : null, [tab, date]); const reps = useLoad<any[]>(tab === 'reports' ? '/site-reports' : null, [tab]);
  const del = useLoad<any[]>(tab === 'delegate' ? '/me/delegations' : null, [tab]); const users = useLoad<any[]>(tab === 'delegate' ? '/delegation-candidates' : null, [tab]);
  const [mark, setMark] = useState<any>(null); const [sel, setSel] = useState<number[]>([]); const [dv, setDv] = useState<any>({ from_date: today(), to_date: today() }); const [photo, setPhoto] = useState<string | null>(null);
  const s = team.data?.summary;
  return <>
    <PageHead title="My Team" sub="आपकी team की आज की हाज़िरी, tasks, reminder, site daily report और approvals delegation" />
    <Tabs tabs={[['team', 'My Team'], ['reports', 'Site daily reports'], ['delegate', 'Approvals delegation']]} value={tab} onChange={setTab} />
    {tab === 'team' && <>
      <div className="row mb" style={{ gap: 8 }}><input type="date" className="btn" value={date} max={today()} onChange={e => setDate(e.target.value)} />
        <button className="btn primary" onClick={async () => { const r = await post('/team/remind', sel.length ? { employee_ids: sel } : {}); toast(`${r.sent} लोगों को reminder भेजा`); setSel([]); }}><I.BellRing size={15} />{sel.length ? `${sel.length} को punch reminder` : 'जो नहीं आए, सबको reminder'}</button></div>
      {s && <div className="grid g6 mb"><Stat icon={<I.Users size={20} />} label="Team" value={s.total} /><Stat icon={<I.UserCheck size={20} />} label="आए" value={s.present} color="var(--c-success)" /><Stat icon={<I.UserX size={20} />} label="नहीं आए" value={s.not_in} color="var(--c-danger)" /><Stat icon={<I.Plane size={20} />} label="छुट्टी" value={s.on_leave} /><Stat icon={<I.AlarmClock size={20} />} label="Late" value={s.late} color="var(--c-warning)" /><Stat icon={<I.ListTodo size={20} />} label="देर वाले tasks" value={s.overdue_tasks} color="var(--c-danger)" /></div>}
      <div className="card"><DataTable rows={team.data?.rows} loading={team.loading} cols={[{ key: 'sel', label: '', sort: false, render: r => !r.punch_in_at && <input type="checkbox" checked={sel.includes(r.id)} onChange={e => setSel(e.target.checked ? [...sel, r.id] : sel.filter(x => x !== r.id))} /> },
        { key: 'name', label: 'व्यक्ति', render: r => <Person name={r.name} sub={`${r.designation ?? ''}${r.site ? ' · ' + r.site : ''}`} photo={r.photo_file_id} /> },
        { key: 'status', label: 'आज', render: r => <Badge s={r.punch_in_at && !r.punch_out_at ? 'working' : r.status} /> }, { key: 'punch_in_at', label: 'In', render: r => <span style={{ color: r.late_minutes > 0 ? 'var(--c-warning)' : undefined }}>{fmtTime(r.punch_in_at)}{r.late_minutes > 0 ? ` (${r.late_minutes}m late)` : ''}</span> },
        { key: 'punch_out_at', label: 'Out', render: r => fmtTime(r.punch_out_at) }, { key: 'worked_minutes', label: 'काम', render: r => hm(r.worked_minutes) }, { key: 'in_within_geofence', label: 'Site', render: r => r.in_within_geofence === false ? <Badge c="b-red">बाहर</Badge> : r.in_within_geofence ? '✓' : '' },
        { key: 'open_tasks', label: 'Tasks', render: r => <span>{r.open_tasks}{r.overdue_tasks ? <b style={{ color: 'var(--c-danger)' }}> ({r.overdue_tasks} late)</b> : ''}</span> }, { key: 'work_logs_today', label: 'Work log', render: r => r.work_logs_today ? '✓' : '—' },
        { key: 'x', label: '', sort: false, render: r => <div className="row" style={{ gap: 4 }}>{r.phone && <a className="btn sm ghost" href={`tel:${r.phone}`} title="Call"><I.Phone size={13} /></a>}{r.phone && <a className="btn sm ghost" target="_blank" rel="noreferrer" href={`https://wa.me/91${String(r.phone).replace(/\D/g, '').slice(-10)}`} title="WhatsApp"><WaIcon size={13} /></a>}
          {can('attendance.manage') && !r.punch_in_at && <button className="btn sm" onClick={() => setMark(r)}>हाज़िरी लगाएँ</button>}</div> }]} /></div></>}
    {tab === 'reports' && <div className="card"><DataTable rows={reps.data} loading={reps.loading} exportName="site-daily-reports" empty="अभी कोई site report नहीं। Supervisor app से भेजेंगे।" cols={[{ key: 'report_date', label: 'Date', render: r => fmtDate(r.report_date) }, { key: 'site', label: 'Site', render: r => <b>{r.site}</b> },
      { key: 'work_done', label: 'काम', render: r => <div>{r.work_stopped ? <Badge c="b-red">⛔ काम बंद – {r.stop_reason}</Badge> : null}<div style={{ whiteSpace: 'pre-wrap' }}>{r.work_done}</div>{r.issues && <div className="small" style={{ color: 'var(--c-danger)' }}>समस्या: {r.issues}</div>}{r.tomorrow_plan && <div className="small muted">कल: {r.tomorrow_plan}</div>}
        {r.materials_used && <div className="small muted">Material: {r.materials_used.map((m: any) => `${m.material} ${m.qty} ${m.unit}`).join(', ')}</div>}<div className="row" style={{ gap: 4, marginTop: 4 }}>{(r.photo_ids ?? []).map((p: string) => <img key={p} src={fileUrl(p)} alt="" style={{ height: 54, borderRadius: 6, cursor: 'pointer' }} onClick={() => setPhoto(p)} />)}</div></div> },
      { key: 'weather', label: 'मौसम', render: r => ({ sunny: '☀️', cloudy: '☁️', rain: '🌧️', heavy_rain: '⛈️' } as any)[r.weather] ?? r.weather ?? '' }, { key: 'labour_count', label: 'मज़दूर', num: true }, { key: 'staff_present', label: 'Staff', num: true }, { key: 'submitted_by_name', label: 'भेजा' },
      { key: 'reviewed_at', label: '', render: r => r.reviewed_at ? <Badge s="reviewed" /> : can('tasks.manage') && <button className="btn sm" onClick={async () => { const n = prompt('Note (optional)') ?? undefined; await post(`/site-reports/${r.id}/review`, { review_note: n }); reps.reload(); }}>देख लिया</button> }]} /></div>}
    {tab === 'delegate' && <div className="grid g2">
      <div className="card"><div className="card-h"><h3>छुट्टी पर हैं? Approvals किसी और को दें</h3></div><div className="card-b form">
        <div className="fld full"><label>किसे</label><select value={dv.to_user ?? ''} onChange={e => setDv({ ...dv, to_user: Number(e.target.value) })}><option value="">— चुनें —</option>{users.data?.map((u: any) => <option key={u.id} value={u.id}>{u.name?.trim() || u.email} ({u.role})</option>)}</select></div>
        <div className="fld"><label>From</label><input type="date" value={dv.from_date} onChange={e => setDv({ ...dv, from_date: e.target.value })} /></div><div className="fld"><label>To</label><input type="date" value={dv.to_date} onChange={e => setDv({ ...dv, to_date: e.target.value })} /></div>
        <div className="fld full"><label>Note</label><input value={dv.note ?? ''} onChange={e => setDv({ ...dv, note: e.target.value })} /></div>
        <button className="btn primary" onClick={async () => { try { await post('/me/delegations', dv); toast('Delegation set ✓'); del.reload(); } catch (e: any) { toast(e.message); } }}>Save</button></div></div>
      <div className="card"><div className="card-h"><h3>चालू delegations</h3></div><DataTable rows={del.data} search={false} empty="कोई नहीं" cols={[{ key: 'from_name', label: 'किसकी', render: r => r.from_name?.trim() || r.from_email }, { key: 'to_name', label: 'किसे', render: r => r.to_name?.trim() || r.to_email }, { key: 'from_date', label: 'कब', render: r => `${fmtDate(r.from_date)} – ${fmtDate(r.to_date)}` }, { key: 'x', label: '', render: r => <button className="btn sm" onClick={async () => { await post(`/me/delegations/${r.id}/revoke`); del.reload(); }}>हटाएँ</button> }]} /></div></div>}
    {mark && <MarkAttendance emp={mark} onClose={() => setMark(null)} onSaved={() => { setMark(null); team.reload(); }} />}
    {photo && <Modal title="Photo" onClose={() => setPhoto(null)}><img src={fileUrl(photo)} alt="" style={{ width: '100%' }} /></Modal>}
  </>;
}
export default function Page() { return <AdminPage><Team /></AdminPage>; }
