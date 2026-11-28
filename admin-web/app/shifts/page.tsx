'use client';
import React, { useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import Shell from '@/components/Shell';
import { Page, Card, Table, Tabs, Modal, Form, toast } from '@/components/ui';
import { api, can, fmtD, todayIST } from '@/lib/api';
import { act, useLoad } from '@/lib/hooks';

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const net = (x: any) => { const [a, b] = [x.start_time, x.end_time].map((t: string) => { const [h, m] = t.split(':').map(Number); return h * 60 + m; }); return ((((b - a + 1440) % 1440) - x.break_minutes) / 60).toFixed(2); };

export default function Shifts() {
  const [tab, setTab] = useState('shifts');
  const [shifts, rShifts] = useLoad<any[]>('/shifts'); const [roster, rRoster] = useLoad<any[]>(`/roster?from=${todayIST()}&days=7`); const [hol, rHol] = useLoad<any[]>(`/holidays`);
  const [emps] = useLoad<any>('/employees?pageSize=200'); const [deps] = useLoad<any[]>('/departments'); const [projects] = useLoad<any[]>('/projects'); const [sites] = useLoad<any[]>('/sites');
  const [edit, setEdit] = useState<any>(null); const [asg, setAsg] = useState<any>(null); const [h, setH] = useState<any>(null);
  const w = can('shifts.write');
  return (
    <Shell title="Shifts, Roster & Holidays">
      <Page title="Working Hours, Shifts & Duty Roster" sub="Module 6 · every employee can have different hours – no fixed 8-hour rule"
        actions={w && <><button className="btn" onClick={() => setAsg({ employeeIds: [], effectiveFrom: todayIST(), weeklyOffs: [] })}>Assign shift</button><button className="btn primary" onClick={() => setEdit({ shiftType: 'Custom', startTime: '09:00', endTime: '18:00', breakMinutes: 30, graceMinutes: 10, weeklyOffs: [0] })}><Plus size={16} />New shift</button></>}>
        <Tabs value={tab} onChange={setTab} tabs={[['shifts', 'Shifts'], ['roster', 'Roster – next 7 days'], ['holidays', 'Holidays']]} />
        {tab === 'shifts' && <Card><Table rows={shifts || []} onRow={(x: any) => w && setEdit({ id: x.id, name: x.name, shiftType: x.shift_type, startTime: x.start_time.slice(0, 5), endTime: x.end_time.slice(0, 5), breakMinutes: x.break_minutes, graceMinutes: x.grace_minutes, weeklyOffs: x.weekly_offs, isActive: x.is_active })}
          empty="No shifts yet" cols={[{ h: 'Shift', key: 'name' }, { h: 'Type', key: 'shift_type' }, { h: 'Timing', text: (x: any) => `${x.start_time.slice(0, 5)} – ${x.end_time.slice(0, 5)}` }, { h: 'Net hours', right: true, text: net },
            { h: 'Break', right: true, text: (x: any) => `${x.break_minutes} min` }, { h: 'Grace', right: true, text: (x: any) => `${x.grace_minutes} min` }, { h: 'Weekly off', text: (x: any) => x.weekly_offs.map((d: number) => DAYS[d]).join(', ') }, { h: 'Employees', right: true, key: 'employees' }]} /></Card>}
        {tab === 'roster' && <Card pad={false}><div className="pad table-wrap"><table className="t roster"><thead><tr><th>Employee</th>{(roster?.[0]?.days || []).map((d: any) => <th key={d.date}>{DAYS[new Date(`${d.date}T00:00:00Z`).getUTCDay()]} {d.date.slice(8)}</th>)}</tr></thead>
          <tbody>{(roster || []).map((r: any) => <tr key={r.employee.id}><td><b>{r.employee.full_name}</b><div className="small muted">{r.employee.code}</div></td>{r.days.map((d: any) =>
            <td key={d.date} className={d.off || d.holiday ? 'off' : ''}>{d.holiday ? d.holiday : !d.shift ? <span className="bad-t">No shift</span> : d.off ? 'Weekly off' : `${d.shift.start}–${d.shift.end}`}</td>)}</tr>)}</tbody></table></div></Card>}
        {tab === 'holidays' && <Card right={w && <button className="btn primary" onClick={() => setH({ holidayDate: '', name: '', scopeType: 'company' })}><Plus size={16} />Holiday</button>} title="Holiday calendar">
          <Table rows={hol || []} cols={[{ h: 'Date', text: (x: any) => fmtD(x.holiday_date), sort: (x: any) => x.holiday_date }, { h: 'Holiday', key: 'name' }, { h: 'Applies to', text: (x: any) => x.scope_type }, { h: 'Optional', text: (x: any) => (x.is_optional ? 'Yes' : '') },
            ...(w ? [{ h: '', nosort: true, render: (x: any) => <button className="btn sm" aria-label="Delete" onClick={(e) => { e.stopPropagation(); act(() => api(`/holidays/${x.id}`, { method: 'DELETE' }), 'Holiday removed', toast, rHol); }}><Trash2 size={14} /></button> }] : [])]} /></Card>}
        {edit && <Modal title={edit.id ? 'Edit shift' : 'New shift'} onClose={() => setEdit(null)} footer={<button className="btn primary" onClick={async () => {
          const body = { ...edit }; delete body.id;
          if (await act(() => (edit.id ? api(`/shifts/${edit.id}`, { method: 'PATCH', body }) : api('/shifts', { body })), 'Shift saved', toast, () => { rShifts(); rRoster(); })) setEdit(null);
        }}>Save</button>}>
          <Form value={edit} onChange={setEdit} fields={[{ k: 'name', label: 'Name', req: true }, { k: 'shiftType', label: 'Type', type: 'select', options: ['General', 'Morning', 'Evening', 'Night', 'Site duty', 'Field duty', 'Custom'] },
            { k: 'startTime', label: 'Start', type: 'time' }, { k: 'endTime', label: 'End (earlier than start = next day)', type: 'time' }, { k: 'breakMinutes', label: 'Break (min)', type: 'number' }, { k: 'graceMinutes', label: 'Grace (min)', type: 'number' }]} />
          <label className="lbl">Weekly off</label><div className="chips">{DAYS.map((d, i) => <button key={d} type="button" className={`chip ${edit.weeklyOffs.includes(i) ? 'on' : ''}`} onClick={() => setEdit({ ...edit, weeklyOffs: edit.weeklyOffs.includes(i) ? edit.weeklyOffs.filter((x: number) => x !== i) : [...edit.weeklyOffs, i] })}>{d}</button>)}</div>
        </Modal>}
        {asg && <Modal title="Assign shift" wide onClose={() => setAsg(null)} footer={<button className="btn primary" onClick={async () => {
          if (await act(() => api('/shifts/assign', { body: { employeeIds: asg.employeeIds, shiftId: asg.shiftId, effectiveFrom: asg.effectiveFrom, weeklyOffs: asg.weeklyOffs.length ? asg.weeklyOffs : null } }), 'Shift assigned', toast, () => { rShifts(); rRoster(); })) setAsg(null);
        }}>Assign</button>}>
          <Form value={asg} onChange={setAsg} fields={[{ k: 'shiftId', label: 'Shift', type: 'select', num: true, options: (shifts || []).filter((x: any) => x.is_active).map((x: any) => [x.id, `${x.name} ${x.start_time.slice(0, 5)}–${x.end_time.slice(0, 5)}`]) }, { k: 'effectiveFrom', label: 'From date', type: 'date' }]} />
          <label className="lbl">Individual weekly off (optional – overrides the shift)</label><div className="chips">{DAYS.map((d, i) => <button key={d} type="button" className={`chip ${asg.weeklyOffs.includes(i) ? 'on' : ''}`} onClick={() => setAsg({ ...asg, weeklyOffs: asg.weeklyOffs.includes(i) ? asg.weeklyOffs.filter((x: number) => x !== i) : [...asg.weeklyOffs, i] })}>{d}</button>)}</div>
          <label className="lbl mt">Employees ({asg.employeeIds.length} selected)</label>
          <div className="chips">{(emps?.rows || []).map((e: any) => <button key={e.id} type="button" className={`chip ${asg.employeeIds.includes(e.id) ? 'on' : ''}`} onClick={() => setAsg({ ...asg, employeeIds: asg.employeeIds.includes(e.id) ? asg.employeeIds.filter((x: number) => x !== e.id) : [...asg.employeeIds, e.id] })}>{e.full_name}</button>)}</div>
        </Modal>}
        {h && <Modal title="New holiday" onClose={() => setH(null)} footer={<button className="btn primary" onClick={async () => {
          const body = { ...h, scopeId: h.scopeType === 'company' ? null : h.scopeId || null, isOptional: !!h.isOptional };
          if (await act(() => api('/holidays', { body }), 'Holiday added – attendance & payroll updated', toast, () => { rHol(); rRoster(); })) setH(null);
        }}>Save</button>}>
          <Form value={h} onChange={setH} fields={[{ k: 'holidayDate', label: 'Date', type: 'date', req: true }, { k: 'name', label: 'Name', req: true }, { k: 'scopeType', label: 'Applies to', type: 'select', empty: false, options: [['company', 'Whole company'], ['department', 'Department'], ['project', 'Project'], ['site', 'Site']] },
            ...(h.scopeType !== 'company' ? [{ k: 'scopeId', label: 'Which one', type: 'select', num: true, options: ((h.scopeType === 'department' ? deps : h.scopeType === 'project' ? projects : sites) || []).map((x: any) => [x.id, x.name]) }] : []), { k: 'isOptional', label: 'Optional holiday', type: 'check' }]} /></Modal>}
      </Page>
    </Shell>
  );
}
