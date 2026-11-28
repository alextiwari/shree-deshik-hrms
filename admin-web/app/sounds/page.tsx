'use client';
import React, { useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import Shell from '@/components/Shell';
import { Page, Card, Table, Tabs, Modal, Form, Badge, Drawer, toast } from '@/components/ui';
import { CATS, EVENTS, PlayButton, Recorder } from '@/components/Sound';
import { api, can, fmtDT } from '@/lib/api';
import { act, useLoad } from '@/lib/hooks';
import { ReminderForm, SKIP, when } from '@/components/Reminders';

export default function Sounds() {
  const [tab, setTab] = useState('reminders');
  const [sounds, rSounds] = useLoad<any[]>('/sounds');
  const [asg, rAsg] = useLoad<any[]>(can('sounds.manage') ? '/sounds/assignments' : null);
  const [rems, rRems] = useLoad<any[]>('/reminders');
  const [deps] = useLoad<any[]>('/departments'); const [desig] = useLoad<any[]>('/designations'); const [emps] = useLoad<any>('/employees?pageSize=200');
  const [up, setUp] = useState<any>(null); const [as, setAs] = useState<any>(null); const [rm, setRm] = useState<any>(null); const [log, setLog] = useState<any>(null); const [ed, setEd] = useState<any>(null);
  const company = (sounds || []).filter((s: any) => !s.owner_employee_id);
  const scopeOpts = (k: string) => (k === 'department' ? deps || [] : k === 'designation' ? desig || [] : (emps?.rows || []).map((e: any) => ({ id: e.id, name: e.full_name }))).map((x: any) => [x.id, x.name]);
  return (
    <Shell title="Sounds & Reminders">
      <Page title="Sound Studio & Smart Reminders" sub="Modules 19–20 · licensed sounds only · reminders check attendance, holidays and leave before alerting · every delivery is logged">
        <div className="alert info">Phones decide finally: Android can delay or silence alerts (battery saver, Do Not Disturb, notification permission off). Sounds are short alerts – not ringing calls. The delivery log shows what reached each phone.</div>
        <Tabs value={tab} onChange={setTab} tabs={[['reminders', 'Reminders'], ['library', 'Sound library'], ['events', 'Sound for each event']]} />
        {tab === 'reminders' && <Card right={<button className="btn primary" onClick={() => setRm({ scheduleType: 'daily', timeOfDay: '09:00', audience: 'all', daysOfWeek: [1, 2, 3, 4, 5, 6], skipWhen: ['off_day', 'on_leave'], eventKey: 'reminder', maxRepeats: 0, offsetMin: -10, isActive: true })}><Plus size={16} />Reminder</button>}>
          <Table rows={(rems || []).filter((r: any) => !r.owner_employee_id)} onRow={(r: any) => setRm({ id: r.id, title: r.title, message: r.message, eventKey: r.event_key, audience: r.audience, audienceId: r.audience_id || '', scheduleType: r.schedule_type, runAt: r.run_at ? r.run_at.slice(0, 16) : '',
            timeOfDay: r.time_of_day || '', daysOfWeek: r.days_of_week, offsetMin: r.offset_min, skipWhen: r.skip_when, repeatEveryMin: r.repeat_every_min ?? '', maxRepeats: r.max_repeats, escalateAfterMin: r.escalate_after_min ?? '', isActive: r.is_active })} cols={[
            { h: 'Reminder', render: (r: any) => <><b>{r.title}</b><div className="small muted">{r.message}</div></> }, { h: 'When', text: when },
            { h: 'To', text: (r: any) => r.audience === 'all' ? 'Everyone' : `${r.audience} #${r.audience_id}` }, { h: 'Skips if', text: (r: any) => (r.skip_when || []).map((k: string) => SKIP.find((s) => s[0] === k)?.[1]).join(', ') || '—' },
            { h: 'Repeats / escalation', text: (r: any) => [r.max_repeats ? `${r.max_repeats}× every ${r.repeat_every_min} min` : '', r.escalate_after_min ? `manager after ${r.escalate_after_min} min` : ''].filter(Boolean).join(' · ') || '—' },
            { h: 'Sent / skipped', right: true, text: (r: any) => `${r.sent} / ${r.skipped}` }, { h: 'Active', render: (r: any) => <Badge tone={r.is_active ? 'ok' : 'muted'}>{r.is_active ? 'On' : 'Off'}</Badge> },
            { h: '', nosort: true, render: (r: any) => <button className="btn sm" onClick={async (e) => { e.stopPropagation(); setLog({ r, rows: await api(`/reminders/${r.id}/deliveries`) }); }}>Log</button> }]} /></Card>}
        {tab === 'library' && <Card right={can('sounds.manage') && <button className="btn primary" onClick={() => setUp({ category: 'greeting' })}><Plus size={16} />Add sound</button>}>
          <Table rows={company} empty="No company sounds yet" onRow={(s: any) => can('sounds.manage') && setEd({ id: s.id, name: s.name, category: s.category, isActive: s.is_active, licenseNote: s.license_note })} cols={[
            { h: '', nosort: true, render: (s: any) => <span onClick={(e) => e.stopPropagation()}><PlayButton id={s.id} /></span> }, { h: 'Sound', key: 'name' }, { h: 'Category', text: (s: any) => CATS.find((c) => c[0] === s.category)?.[1] || s.category },
            { h: 'Length', right: true, text: (s: any) => (s.duration_sec ? `${s.duration_sec}s` : '—') }, { h: 'Source / licence', key: 'license_note' }, { h: 'Active', render: (s: any) => <Badge tone={s.is_active ? 'ok' : 'muted'}>{s.is_active ? 'Active' : 'Off'}</Badge> }, { h: 'Added by', key: 'uploaded_by_login' }]} />
          <p className="small muted mt">Employees can also keep their own ringtone / recorded voice in self-service – those stay private to them.</p></Card>}
        {tab === 'events' && <Card right={can('sounds.manage') && <button className="btn primary" onClick={() => setAs({ scopeType: 'company', eventKey: 'reminder' })}><Plus size={16} />Assign</button>}>
          <Table rows={asg || []} empty="No sounds assigned – phones use their default notification sound" cols={[{ h: 'Event', text: (a: any) => EVENTS.find((e) => e[0] === a.event_key)?.[1] || a.event_key },
            { h: 'For', text: (a: any) => `${a.scope_type === 'company' ? '' : `${a.scope_type}: `}${a.scope_name}` }, { h: 'Sound', render: (a: any) => <><PlayButton id={a.sound_id} /> {a.sound_name}</> },
            { h: '', nosort: true, render: (a: any) => <button className="icon-btn" aria-label="Remove" onClick={() => act(() => api(`/sounds/assignments/${a.id}`, { method: 'DELETE' }), 'Removed', toast, rAsg)}><Trash2 size={15} /></button> }]} />
          <p className="small muted mt">Most specific wins: employee → designation → department → everyone. An employee’s own choice in self-service overrides all of these.</p></Card>}

        {up && <Modal title="Add company sound" onClose={() => setUp(null)} footer={<button className="btn primary" onClick={async () => {
          if (!up.file) return toast('Choose or record a sound', 'bad'); const fd = new FormData(); ['name', 'category', 'licenseNote'].forEach((k) => up[k] && fd.append(k, up[k])); if (up.durationSec) fd.append('durationSec', String(up.durationSec)); fd.append('file', up.file);
          if (await act(() => api('/sounds', { form: fd }), 'Sound added', toast, rSounds)) setUp(null);
        }}>Save</button>}><Form value={up} onChange={setUp} fields={[{ k: 'name', label: 'Name', req: true }, { k: 'category', label: 'Category', type: 'select', empty: false, options: CATS }, { k: 'licenseNote', label: 'Source / licence (required)', req: true, full: true }]} />
          <div className="row"><label className="btn sm">Choose file<input hidden type="file" accept="audio/*" onChange={(e) => { const f = e.target.files?.[0]; if (!f) return; const a = new Audio(URL.createObjectURL(f)); a.onloadedmetadata = () => setUp((u: any) => ({ ...u, file: f, durationSec: Math.round(a.duration * 10) / 10 })); setUp({ ...up, file: f }); }} /></label>
            <Recorder onDone={(f, s) => setUp((u: any) => ({ ...u, file: f, durationSec: s, licenseNote: u.licenseNote || 'Recorded in-house' }))} />{up.file && <span className="small">{up.file.name}{up.durationSec ? ` · ${up.durationSec}s` : ''}</span>}</div>
          <p className="small muted mt">MP3, M4A, AAC, OGG, WAV or WEBM up to 5 MB; keep alerts short (under 30 s). Use only audio you own or have a licence for.</p></Modal>}
        {ed && <Modal title="Edit sound" onClose={() => setEd(null)} footer={<button className="btn primary" onClick={async () => { if (await act(() => api(`/sounds/${ed.id}`, { method: 'PUT', body: { name: ed.name, category: ed.category, isActive: !!ed.isActive, licenseNote: ed.licenseNote || undefined } }), 'Saved', toast, rSounds)) setEd(null); }}>Save</button>}>
          <Form value={ed} onChange={setEd} fields={[{ k: 'name', label: 'Name' }, { k: 'category', label: 'Category', type: 'select', empty: false, options: CATS }, { k: 'licenseNote', label: 'Source / licence', full: true }, { k: 'isActive', label: 'Active', type: 'check' }]} /></Modal>}
        {as && <Modal title="Sound for an event" onClose={() => setAs(null)} footer={<button className="btn primary" onClick={async () => { if (await act(() => api('/sounds/assignments', { body: { ...as, scopeId: as.scopeType === 'company' ? undefined : Number(as.scopeId) } }), 'Assigned', toast, rAsg)) setAs(null); }}>Save</button>}>
          <Form value={as} onChange={setAs} fields={[{ k: 'eventKey', label: 'Event', type: 'select', empty: false, options: EVENTS }, { k: 'soundId', label: 'Sound', type: 'select', num: true, req: true, options: company.filter((s: any) => s.is_active).map((s: any) => [s.id, s.name]) },
            { k: 'scopeType', label: 'For', type: 'select', empty: false, options: [['company', 'Everyone'], ['department', 'A department'], ['designation', 'A designation'], ['employee', 'One employee']] },
            ...(as.scopeType !== 'company' ? [{ k: 'scopeId', label: 'Which', type: 'select', num: true, options: scopeOpts(as.scopeType) }] : [])]} /></Modal>}
        {rm && <ReminderForm r={rm} setR={setRm} scopeOpts={scopeOpts} onSaved={() => { setRm(null); rRems(); }} admin />}
        {log && <Drawer title={log.r.title} sub="Delivery log (latest 500)" onClose={() => setLog(null)}>
          <Table pageSize={50} rows={log.rows} cols={[{ h: 'Time slot', text: (d: any) => fmtDT(d.slot) }, { h: 'Person', text: (d: any) => d.full_name || d.login }, { h: 'Try', text: (d: any) => (d.attempt === 99 ? 'manager' : d.attempt) },
            { h: 'Result', render: (d: any) => <Badge tone={d.status === 'sent' ? 'ok' : d.status === 'escalated' ? 'warn' : 'muted'}>{d.status}</Badge> }, { h: 'Why skipped', text: (d: any) => d.reason || '' },
            { h: 'Phone', text: (d: any) => d.phone_events || (d.status === 'sent' ? 'no report from phone' : '') }]} /></Drawer>}
      </Page>
    </Shell>
  );
}

