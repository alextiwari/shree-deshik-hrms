'use client';
// Missed punch-out: closed automatically at shift end; employee sends the real time (approval) – HR can accept the shift-end time or set the real one.
import { useState } from 'react';
import * as I from 'lucide-react';
import { DataTable } from '@/components/DataTable';
import { Badge, ErrorBox, PageHead, useLoad, useToast } from '@/components/ui';
import { api, fmtDate, fmtTime, post } from '@/lib/api';
import { useApp } from '@/lib/ctx';

export function MissedOut() {
  const [all, setAll] = useState(false); const R = useLoad<any[]>(`/attendance/missed-out${all ? '?status=all' : ''}`, [all]); const { can } = useApp(); const toast = useToast();
  const S = useLoad<any[]>(can('settings.manage') ? '/settings' : null); const cur = (S.data ?? []).find(x => x.key === 'missed_out')?.value ?? { close_after_hours: 4, grace_days: 2, after_grace: 'half_day' }; const [st, setSt] = useState<any>(null);
  const resolve = async (r: any, time?: string) => { try { await post(`/attendance/missed-out/${r.id}/resolve`, time ? { out_time: time } : {}); toast('Done'); R.reload(); } catch (e: any) { toast(e.message, true); } };
  const saveSt = async () => { try { await api('/settings/missed_out', { method: 'PATCH', body: { value: { close_after_hours: Number(st.close_after_hours), grace_days: Number(st.grace_days), after_grace: st.after_grace } } }); toast('Rule saved'); setSt(null); S.reload(); } catch (e: any) { toast(e.message, true); } };
  const v = st ?? cur;
  return <><PageHead title="Missed punch-out" sub="Punches left open are closed automatically at shift end (GPS stops). The employee sends the real time from the app; accept it in Approvals, or settle it here.">
      <label className="check"><input type="checkbox" checked={all} onChange={e => setAll(e.target.checked)} /> Show settled too</label></PageHead>
    {can('settings.manage') && <div className="card mb"><div className="card-b row wrap" style={{ gap: 10 }}><I.SlidersHorizontal size={16} /><b>Rule</b>
      <span>Close</span><input type="number" min={1} max={12} style={{ width: 64 }} value={v.close_after_hours} onChange={e => setSt({ ...v, close_after_hours: e.target.value })} /><span>hours after shift end.</span>
      <span>If the real time is not given in</span><input type="number" min={0} max={30} style={{ width: 64 }} value={v.grace_days} onChange={e => setSt({ ...v, grace_days: e.target.value })} /><span>days, count the day as</span>
      <select value={v.after_grace} onChange={e => setSt({ ...v, after_grace: e.target.value })}><option value="half_day">Half day</option><option value="absent">Absent</option><option value="full_day">Full day (no cut)</option></select>
      {st && <button className="btn sm primary" onClick={saveSt}>Save rule</button>}</div></div>}
    <ErrorBox e={R.error} /><div className="card"><DataTable rows={R.data} loading={R.loading} exportName="missed-punch-out" cols={[{ key: 'work_date', label: 'Date', render: r => fmtDate(r.work_date) }, { key: 'name', label: 'Employee', render: r => <><b>{r.name}</b> <small className="muted">{r.employee_code}</small></> },
      { key: 'punch_in_at', label: 'In', render: r => fmtTime(r.punch_in_at) }, { key: 'punch_out_at', label: 'Closed at', render: r => fmtTime(r.punch_out_at) }, { key: 'requested_out', label: 'Employee says', render: r => r.requested_out ? <b>{String(r.requested_out).slice(0, 5)}</b> : <span className="muted">not yet</span> },
      { key: 'out_missed', label: 'Status', render: r => <Badge c={r.out_missed === 'pending' ? 'b-red' : r.out_missed === 'filled' ? 'b-amber' : 'b-green'}>{r.out_missed === 'pending' ? 'waiting for employee' : r.out_missed === 'filled' ? 'time sent – approve' : 'settled'}</Badge> },
      { key: 'x', label: '', render: r => can('attendance.manage') && r.out_missed !== 'resolved' ? <div className="row" style={{ gap: 4 }}>{r.requested_out && <button className="btn sm primary" onClick={() => resolve(r, String(r.requested_out).slice(0, 5))}>Accept {String(r.requested_out).slice(0, 5)}</button>}
        <button className="btn sm" onClick={() => resolve(r)}>Keep shift end</button><button className="btn sm ghost" onClick={() => { const t = prompt('Real punch-out time (HH:MM, 24-hour)'); if (t && /^\d{1,2}:\d{2}$/.test(t)) resolve(r, t.padStart(5, '0')); }}>Set time</button></div> : null }]} /></div></>;
}
