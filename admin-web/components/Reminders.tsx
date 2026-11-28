'use client';
import React from 'react';
import { Modal, Form, toast } from './ui';
import { EVENTS } from './Sound';
import { api, fmtDT } from '@/lib/api';
import { act } from '@/lib/hooks';

export const SKIP: [string, string][] = [['punched_in', 'already punched in'], ['punched_out', 'already punched out'], ['not_punched_in', 'not on duty today'], ['off_day', 'weekly off / holiday'], ['on_leave', 'on approved leave']];
export const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
export const when = (r: any) => r.schedule_type === 'once' ? `Once · ${fmtDT(r.run_at)}` : r.schedule_type === 'daily' ? `Daily ${r.time_of_day}` : r.schedule_type === 'weekly' ? `${(r.days_of_week || []).map((d: number) => DOW[d]).join(', ')} ${r.time_of_day}`
  : `${Math.abs(r.offset_min)} min ${r.offset_min < 0 ? 'before' : 'after'} shift ${r.schedule_type === 'shift_start' ? 'start' : 'end'}`;


export function ReminderForm({ r, setR, scopeOpts, onSaved, admin }: any) {
  const save = async () => {
    const b: any = { title: r.title, message: r.message, eventKey: r.eventKey, scheduleType: r.scheduleType, skipWhen: r.skipWhen, isActive: r.isActive !== false };
    if (admin) { b.audience = r.audience; if (r.audience !== 'all') b.audienceId = Number(r.audienceId); if (r.escalateAfterMin) b.escalateAfterMin = Number(r.escalateAfterMin); } else b.audience = 'self';
    if (r.scheduleType === 'once') b.runAt = new Date(r.runAt).toISOString();
    if (['daily', 'weekly'].includes(r.scheduleType)) b.timeOfDay = r.timeOfDay; if (r.scheduleType === 'weekly') b.daysOfWeek = r.daysOfWeek;
    if (r.scheduleType.startsWith('shift')) b.offsetMin = Number(r.offsetMin);
    if (r.repeatEveryMin) { b.repeatEveryMin = Number(r.repeatEveryMin); b.maxRepeats = Number(r.maxRepeats) || 0; }
    if (await act(() => (r.id ? api(`/reminders/${r.id}`, { method: 'PUT', body: b }) : api('/reminders', { body: b })), 'Saved', toast, onSaved)) return;
  };
  const tog = (k: string, v: any) => setR({ ...r, [k]: r[k].includes(v) ? r[k].filter((x: any) => x !== v) : [...r[k], v] });
  return (<Modal wide title={r.id ? 'Edit reminder' : 'New reminder'} onClose={() => setR(null)} footer={<button className="btn primary" onClick={save}>Save</button>}>
    <Form value={r} onChange={setR} cols={3} fields={[{ k: 'title', label: 'Title', req: true }, { k: 'message', label: 'Message', req: true, full: true }, { k: 'eventKey', label: 'Sound to use', type: 'select', empty: false, options: EVENTS },
      ...(admin ? [{ k: 'audience', label: 'Send to', type: 'select', empty: false, options: [['all', 'Everyone'], ['department', 'A department'], ['designation', 'A designation'], ['employee', 'One employee']] }, ...(r.audience !== 'all' ? [{ k: 'audienceId', label: 'Which', type: 'select', num: true, options: scopeOpts(r.audience) }] : [])] : []),
      { k: 'scheduleType', label: 'When', type: 'select', empty: false, options: [['once', 'Once'], ['daily', 'Every day'], ['weekly', 'On chosen days'], ['shift_start', 'Before / after shift start'], ['shift_end', 'Before / after shift end']] },
      ...(r.scheduleType === 'once' ? [{ k: 'runAt', label: 'Date & time', type: 'datetime-local' }] : []), ...(['daily', 'weekly'].includes(r.scheduleType) ? [{ k: 'timeOfDay', label: 'Time', type: 'time' }] : []),
      ...(r.scheduleType.startsWith('shift') ? [{ k: 'offsetMin', label: 'Minutes (− before, + after)', type: 'number' }] : []),
      { k: 'repeatEveryMin', label: 'Repeat every (min, optional)', type: 'number' }, { k: 'maxRepeats', label: 'Repeat up to (times)', type: 'number' }, ...(admin ? [{ k: 'escalateAfterMin', label: 'Tell manager after (min, optional)', type: 'number' }] : []),
      { k: 'isActive', label: 'Active', type: 'check' }]} />
    {r.scheduleType === 'weekly' && <><label className="lbl">Days</label><div className="chips">{DOW.map((d, i) => <button type="button" key={d} className={`chip ${r.daysOfWeek.includes(i) ? 'on' : ''}`} onClick={() => tog('daysOfWeek', i)}>{d}</button>)}</div></>}
    <label className="lbl">Don’t send if the person is…</label><div className="chips">{SKIP.map(([k, l]) => <button type="button" key={k} className={`chip ${r.skipWhen.includes(k) ? 'on' : ''}`} onClick={() => tog('skipWhen', k)}>{l}</button>)}</div>
    <p className="small muted">Repeats stop automatically as soon as the condition is met (e.g. the person punches in).</p></Modal>);
}
