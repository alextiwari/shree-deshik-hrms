'use client';
import React, { useState } from 'react';
import { CheckCircle2, XCircle, Pencil } from 'lucide-react';
import Shell from '@/components/Shell';
import { Page, Card, Table, Tabs, Modal, Form, Badge, toast } from '@/components/ui';
import { Status } from '@/components/status';
import { api, can, fmtD, fmtT, hm, t24, thisMonth, todayIST } from '@/lib/api';
import { act, useLoad } from '@/lib/hooks';

const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const istISO = (date: string, t: string) => (t ? new Date(`${date}T${t}:00+05:30`).toISOString() : undefined);

export default function Attendance() {
  const [tab, setTab] = useState('daily');
  const [date, setDate] = useState(todayIST()); const [month, setMonth] = useState(thisMonth()); const [emp, setEmp] = useState<number | ''>('');
  const [daily, rDaily, eDaily] = useLoad<any[]>(`/attendance/daily?date=${date}`, [date]);
  const [cal, rCal] = useLoad<any>(emp ? `/attendance/calendar?employeeId=${emp}&month=${month}` : null, [emp, month]);
  const [corr, rCorr] = useLoad<any[]>('/attendance/corrections');
  const [edit, setEdit] = useState<any>(null); const [dec, setDec] = useState<any>(null);
  const lead = cal ? new Date(`${cal.days[0].date}T00:00:00Z`).getUTCDay() : 0;
  return (
    <Shell title="Attendance">
      <Page title="Attendance Management" sub="Module 4 · server-time GPS punches, geofence & accuracy flags, corrections with history"
        actions={tab === 'daily' ? <input type="date" className="inp" value={date} onChange={(e) => setDate(e.target.value)} /> : tab === 'calendar' ? <input type="month" className="inp" value={month} onChange={(e) => setMonth(e.target.value)} /> : null}>
        <Tabs value={tab} onChange={setTab} tabs={[['daily', 'Daily register'], ['calendar', 'Employee calendar'], ['corr', `Corrections (${(corr || []).filter((c: any) => c.status === 'pending').length} pending)`]]} />
        {eDaily && <div className="alert bad">{eDaily}</div>}
        {tab === 'daily' && <Card pad={false}><div className="pad"><Table rows={(daily || []).map((r: any) => ({ ...r, id: r.employee_id }))} onRow={(r: any) => { setEmp(r.employee_id); setMonth(date.slice(0, 7)); setTab('calendar'); }}
          filters={[{ key: 'p', label: 'Punched', get: (r: any) => (r.punch_in_at ? (r.punch_out_at ? 'Completed' : 'Working') : 'Not punched') }]} empty="No employees in your scope"
          cols={[{ h: 'Employee', text: (r: any) => r.full_name, render: (r: any) => <><b>{r.full_name}</b><div className="small muted">{r.code}</div></> }, { h: 'In', text: (r: any) => fmtT(r.punch_in_at) }, { h: 'Out', text: (r: any) => (r.punch_in_at && !r.punch_out_at ? 'Working' : fmtT(r.punch_out_at)) },
            { h: 'Site', text: (r: any) => r.site_name || '—' }, { h: 'Geofence', render: (r: any) => (r.punch_in_at ? (r.in_inside_geofence ? <Badge tone="ok">Inside</Badge> : r.in_inside_geofence === false ? <Badge tone="bad">Outside {r.in_distance_m} m</Badge> : '—') : '—') },
            { h: 'GPS ±m', right: true, text: (r: any) => r.in_accuracy_m ?? '—' }, { h: 'Selfie', text: (r: any) => (r.punch_in_at ? (r.selfie ? 'Yes' : 'No') : '—') }, { h: 'Flags', text: (r: any) => (r.flags || []).join(', ') || '—' },
            ...(can('attendance.edit') ? [{ h: '', nosort: true, render: (r: any) => <button className="btn sm" onClick={(e) => { e.stopPropagation(); setEdit({ employeeId: r.employee_id, name: r.full_name, date, in: t24(r.punch_in_at), out: t24(r.punch_out_at), reason: '' }); }}><Pencil size={14} />Edit</button> }] : [])]} /></div></Card>}
        {tab === 'calendar' && <Card title={cal ? `${cal.employee.name} (${cal.employee.code}) · ${month}` : 'Choose an employee'} right={<select className="inp sm" value={emp} onChange={(e) => setEmp(Number(e.target.value) || '')}><option value="">Employee…</option>{(daily || []).map((r: any) => <option key={r.employee_id} value={r.employee_id}>{r.full_name}</option>)}</select>}>
          {cal && <>
            <p className="small muted">Rule: {cal.rule ? `${cal.rule.name} v${cal.rule.version} – full day ${hm(cal.rule.fullDayMin)}, half day ${hm(cal.rule.halfDayMin)}` : 'none assigned'}{cal.counts ? ` · late marks ${cal.counts.late}, overtime ${hm(cal.counts.overtimeMin)}` : ''}</p>
            {cal.warnings.map((w: string) => <div key={w} className="alert warn">{w}</div>)}
            <div className="cal">{DOW.map((d) => <div key={d} className="dow">{d}</div>)}{Array.from({ length: lead }).map((_, i) => <div key={`b${i}`} />)}
              {cal.days.map((d: any) => <div key={d.date} className={`cell ${['holiday', 'weekly_off'].includes(d.status) ? 'off' : ''} ${d.date === todayIST() ? 'today' : ''}`} title={d.reason || d.warning || ''}>
                <span className="num-d">{Number(d.date.slice(8))}</span><Status s={d.status} />{d.workedMin > 0 && <span className="small muted">{hm(d.workedMin)}</span>}{d.pay < 1 && <span className="small bad-t">pay {d.pay}</span>}
              </div>)}</div></>}
        </Card>}
        {tab === 'corr' && <Card><Table rows={corr || []} empty="No correction requests" filters={[{ key: 's', label: 'Status', get: (c: any) => c.status }]} cols={[{ h: 'Employee', text: (c: any) => c.full_name }, { h: 'Date', text: (c: any) => fmtD(c.work_date) },
          { h: 'Request', text: (c: any) => `${c.correction_type.replace(/_/g, ' ')}${c.requested_in ? ` · in ${fmtT(c.requested_in)}` : ''}${c.requested_out ? ` · out ${fmtT(c.requested_out)}` : ''}` }, { h: 'Reason', key: 'reason' },
          { h: 'Status', render: (c: any) => <Status s={c.status} />, text: (c: any) => c.status },
          ...(can('attendance.corrections.decide') ? [{ h: '', nosort: true, render: (c: any) => c.status === 'pending' && <div className="row sm-gap"><button className="btn sm ok" onClick={() => setDec({ ...c, approve: true, comment: '' })}><CheckCircle2 size={14} />Approve</button><button className="btn sm bad" onClick={() => setDec({ ...c, approve: false, comment: '' })}><XCircle size={14} />Reject</button></div> }] : [])]} /></Card>}
        {edit && <Modal title={`Edit attendance – ${edit.name}, ${fmtD(edit.date)}`} onClose={() => setEdit(null)} footer={<button className="btn primary" onClick={async () => {
          if (await act(() => api(`/attendance/${edit.employeeId}/${edit.date}`, { method: 'PUT', body: { punchInAt: istISO(edit.date, edit.in), punchOutAt: istISO(edit.date, edit.out), reason: edit.reason } }), 'Attendance updated – change recorded', toast, () => { rDaily(); rCal(); })) setEdit(null);
        }}>Save with reason</button>}><p className="small muted">Times are IST. Every edit keeps the old values and your reason in the history.</p>
          <Form value={edit} onChange={setEdit} fields={[{ k: 'in', label: 'Punch in', type: 'time' }, { k: 'out', label: 'Punch out', type: 'time' }, { k: 'reason', label: 'Reason (required)', full: true, req: true }]} /></Modal>}
        {dec && <Modal title={`${dec.approve ? 'Approve' : 'Reject'} correction – ${dec.full_name}`} onClose={() => setDec(null)} footer={<button className={`btn ${dec.approve ? 'ok' : 'bad'}`} onClick={async () => {
          if (await act(() => api(`/attendance/corrections/${dec.id}/decide`, { body: { approve: dec.approve, comment: dec.comment || undefined } }), dec.approve ? 'Approved – attendance updated' : 'Rejected', toast, () => { rCorr(); rDaily(); })) setDec(null);
        }}>{dec.approve ? 'Approve' : 'Reject'}</button>}><Form value={dec} onChange={setDec} fields={[{ k: 'comment', label: dec.approve ? 'Comment (optional)' : 'Reason (required)', full: true }]} /></Modal>}
      </Page>
    </Shell>
  );
}
