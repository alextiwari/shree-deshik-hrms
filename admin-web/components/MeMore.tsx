'use client';
/** Phase 3 self-service sections: my assets, expenses, work log, tasks, announcements, documents, warnings, appraisals, resignation. */
import React, { useState } from 'react';
import { Plus, Camera } from 'lucide-react';
import { Card, Table, Modal, Form, Badge, Drawer, KV, toast } from './ui';
import { Status } from './status';
import { ClaimDrawer, ClaimForm } from './Claims';
import { DocList } from './DocList';
import { CATS, EVENTS, PlayButton, Recorder } from './Sound';
import { ReminderForm, when } from './Reminders';
import { api, download, fmtD, fmtDT, inr, session, todayIST } from '@/lib/api';
import { act, useLoad } from '@/lib/hooks';

export function MyAssets() {
  const [rows, reload] = useLoad<any[]>('/me/assets');
  return (<Card title="Company assets with me" right={<span className="small muted">Check each item and acknowledge it – you are responsible for it until it is received back.</span>}>
    <Table search={false} rows={rows || []} empty="No company assets issued to you" cols={[{ h: 'Asset', render: (a: any) => <><b>{a.asset_code}</b> {a.name}<div className="small muted">{[a.category, a.brand, a.model, a.serial_no && `SN ${a.serial_no}`, a.imei && `IMEI ${a.imei}`].filter(Boolean).join(' · ')}</div></> },
      { h: 'Issued', text: (a: any) => `${fmtD(a.issued_on)} · ${a.issue_condition}` }, { h: 'Return by', text: (a: any) => fmtD(a.expected_return) },
      { h: 'Status', render: (a: any) => (a.closed_reason ? <Badge tone="muted">{a.closed_reason} {fmtD(a.returned_on)}</Badge> : a.acknowledged_at ? <Badge tone="ok">acknowledged</Badge>
        : <button className="btn primary sm" onClick={() => act(() => api(`/assets/assignments/${a.id}/acknowledge`, { body: {} }), 'Thank you – receipt acknowledged', toast, reload)}>I have received it</button>) },
      { h: 'Recovery', render: (a: any) => (a.recovery_status === 'none' ? '—' : <><Status s={a.recovery_status} /> {inr(a.recovery_amount)}</>) }]} /></Card>);
}

export function MyExpenses() {
  const [rows, reload] = useLoad<any[]>('/expenses/claims?mine=true');
  const [open, setOpen] = useState<number | null>(null); const [nw, setNw] = useState(false);
  return (<Card title="My expense claims" right={<button className="btn primary" onClick={() => setNw(true)}><Plus size={16} />New claim</button>}>
    <Table search={false} rows={rows || []} onRow={(r: any) => setOpen(r.id)} empty="No claims yet" cols={[{ h: 'Claim', render: (r: any) => <><b>{r.claim_no || 'Draft'}</b> {r.title}</> }, { h: 'Claimed', right: true, text: (r: any) => inr(r.submitted_amount) },
      { h: 'Approved', right: true, text: (r: any) => inr(r.approved_amount) }, { h: 'Paid', right: true, text: (r: any) => inr(r.paid_amount) }, { h: 'Status', render: (r: any) => <Status s={r.status} /> }]} />
    <p className="small muted mt">Take a photo of each bill with your phone camera or upload the PDF. You’ll be notified when your claim is approved or paid.</p>
    {nw && <ClaimForm onClose={() => setNw(false)} onSaved={(c) => { setNw(false); reload(); setOpen(c.id); }} />}
    {open && <ClaimDrawer id={open} onClose={() => setOpen(null)} onChanged={reload} />}
  </Card>);
}

export function MyWorkLog() {
  const [rows, reload] = useLoad<any[]>('/work-logs?mine=true'); const [tasks] = useLoad<any[]>('/tasks?view=mine&status=open'); const [f, setF] = useState<any>(null);
  return (<Card title="My daily work log" right={<button className="btn primary" onClick={() => setF({ logDate: todayIST(), activity: 'site_work' })}><Plus size={16} />Add entry</button>}>
    <Table search={false} rows={rows || []} empty="Nothing logged yet" cols={[{ h: 'Date', text: (l: any) => fmtD(l.log_date) }, { h: 'Activity', text: (l: any) => l.activity.replace(/_/g, ' ') },
      { h: 'Where', text: (l: any) => [l.project_name, l.from_place && `${l.from_place} → ${l.to_place || ''}`, l.distance_km && `${l.distance_km} km`].filter(Boolean).join(' · ') || '—' },
      { h: 'Work done', render: (l: any) => <>{l.description}{l.outcome && <div className="small muted">{l.outcome}</div>}</> },
      { h: '', nosort: true, render: (l: any) => <button className="btn sm" onClick={() => act(() => api(`/work-logs/${l.id}`, { method: 'DELETE' }), 'Deleted', toast, reload)}>Delete</button> }]} />
    {f && <Modal title="Work log entry" onClose={() => setF(null)} footer={<button className="btn primary" onClick={async () => {
      const b: any = { ...f }; Object.keys(b).forEach((k) => b[k] === '' && delete b[k]); if (b.distanceKm) b.distanceKm = Number(b.distanceKm); if (b.taskId) b.taskId = Number(b.taskId);
      if (await act(() => api('/work-logs', { body: b }), 'Saved', toast, reload)) setF(null);
    }}>Save</button>}><Form value={f} onChange={setF} fields={[{ k: 'logDate', label: 'Date', type: 'date' }, { k: 'activity', label: 'Activity', type: 'select', empty: false, options: [['site_work', 'Site work'], ['site_visit', 'Site visit'], ['client_meeting', 'Client meeting'], ['vendor_meeting', 'Vendor meeting'], ['purchase', 'Purchase'], ['travel', 'Travel'], ['office_work', 'Office work'], ['other', 'Other']] },
      { k: 'startTime', label: 'From', type: 'time' }, { k: 'endTime', label: 'To', type: 'time' }, { k: 'fromPlace', label: 'Travel from' }, { k: 'toPlace', label: 'Travel to' }, { k: 'distanceKm', label: 'Distance km', type: 'number' },
      { k: 'taskId', label: 'For task', type: 'select', num: true, options: (tasks || []).map((t: any) => [t.id, `${t.task_no} ${t.title}`]) }, { k: 'description', label: 'What you did', type: 'textarea', req: true, full: true }, { k: 'outcome', label: 'Result / achievement', full: true }]} /></Modal>}
  </Card>);
}

export function MyTasks() {
  const [rows, reload] = useLoad<any[]>('/tasks?view=mine'); const [open, setOpen] = useState<number | null>(null);
  return (<Card title="My tasks"><Table search={false} rows={rows || []} onRow={(t: any) => setOpen(t.id)} empty="No tasks" cols={[{ h: 'Task', render: (t: any) => <><b>{t.task_no}</b> {t.title}</> }, { h: 'Priority', key: 'priority' },
    { h: 'Due', render: (t: any) => <span className={t.overdue ? 'bad-t' : ''}>{fmtD(t.due_date)}</span> }, { h: 'Progress', right: true, text: (t: any) => `${t.progress}%` }, { h: 'Status', render: (t: any) => <Status s={t.status} /> }]} />
    {open && <MyTaskDrawer id={open} onClose={() => setOpen(null)} onChanged={reload} />}</Card>);
}
function MyTaskDrawer({ id, onClose, onChanged }: any) {
  const [t, reload] = useLoad<any>(`/tasks/${id}`, [id]); const [u, setU] = useState<any>({ note: '', progress: '', files: [] as File[] });
  if (!t) return <Drawer title="Loading…" onClose={onClose} />;
  const send = async (status?: string) => {
    const fd = new FormData(); if (u.note) fd.append('note', u.note); if (u.progress !== '') fd.append('progress', String(u.progress)); if (status) fd.append('status', status); u.files.forEach((f: File) => fd.append('photos', f));
    if (await act(() => api(`/tasks/${id}/update`, { form: fd }), status === 'completed' ? (t.requires_approval ? 'Sent for approval' : 'Completed') : 'Update posted', toast, () => { reload(); onChanged(); })) setU({ note: '', progress: '', files: [] });
  };
  const active = !['completed', 'cancelled', 'submitted'].includes(t.status);
  return (<Drawer title={`${t.task_no} · ${t.title}`} sub={`from ${t.assigned_by_login} · due ${fmtD(t.due_date)}`} onClose={onClose}>
    <div className="row mb"><Status s={t.status} /><span className="small">{t.progress}%</span></div>{t.description && <p>{t.description}</p>}
    {active && <div className="decide"><textarea className="inp" rows={2} placeholder="What did you do?" value={u.note} onChange={(e) => setU({ ...u, note: e.target.value })} aria-label="Update" />
      <div className="row mt"><input className="inp sm" type="number" min={0} max={100} placeholder="%" value={u.progress} onChange={(e) => setU({ ...u, progress: e.target.value })} aria-label="Progress" style={{ width: 80 }} />
        <label className="btn sm"><Camera size={14} />Photos{u.files.length ? ` (${u.files.length})` : ''}<input hidden type="file" accept="image/*,.pdf" multiple capture="environment" onChange={(e) => setU({ ...u, files: Array.from(e.target.files || []) })} /></label>
        <button className="btn sm" onClick={() => send()}>Post update</button><button className="btn primary sm" onClick={() => send('completed')}>Mark done</button></div></div>}
    {t.status === 'submitted' && <div className="alert info">Waiting for {t.assigned_by_login} to approve.</div>}
    <ul className="chain mt">{t.updates.map((x: any) => <li key={x.id} className={x.status === 'reopened' ? 'rejected' : 'approved'}><b>{(x.status || 'update').replace('_', ' ')}</b> · {x.login} · <span className="small muted">{fmtDT(x.at)}</span>{x.note && <div className="small">{x.note}</div>}
      {t.attachments.filter((a: any) => a.update_id === x.id).map((a: any) => <button key={a.id} className="btn sm" onClick={() => download(`/tasks/files/${a.id}`, a.original_name)}>{a.original_name}</button>)}</li>)}</ul>
  </Drawer>);
}

export function MyAnnouncements() {
  const [rows, reload] = useLoad<any[]>('/announcements');
  return (<Card title="Announcements">{(rows || []).map((a: any) => <div key={a.id} className={`ann ${a.pinned ? 'pinned' : ''} ${a.is_read ? '' : 'unread'}`} onMouseEnter={() => !a.is_read && api(`/announcements/${a.id}/read`, { body: {} }).then(reload).catch(() => {})}>
    <div className="row between"><b>{a.pinned ? '📌 ' : ''}{a.title}</b><span className="small muted">{fmtDT(a.publish_at)}</span></div><p className="small" style={{ whiteSpace: 'pre-wrap' }}>{a.body}</p></div>)}
    {rows && !rows.length && <div className="empty">No announcements</div>}</Card>);
}

export function MyRecords() {
  const me = session()!.user;
  const [warns, rW] = useLoad<any[]>('/me/warnings'); const [apps, rA] = useLoad<any[]>('/me/appraisals'); const [trs] = useLoad<any[]>('/me/trainings');
  const [allow] = useLoad<any[]>('/me/allowances'); const [adv] = useLoad<any[]>('/me/advances');
  const [ack, setAck] = useState<any>(null);
  return (<>
    <Card title="My documents">{me.employeeId && <DocList emp={{ id: me.employeeId }} self />}</Card>
    <div className="grid g2"><Card title="My allowances"><Table search={false} rows={allow || []} empty="None" cols={[{ h: 'Allowance', key: 'name' }, { h: 'Rate', right: true, text: (a: any) => inr(a.rate) }, { h: 'From', text: (a: any) => fmtD(a.effective_from) }, { h: 'Status', render: (a: any) => <Status s={a.status} /> }]} /></Card>
      <Card title="My advances & loans"><Table search={false} rows={adv || []} empty="None" cols={[{ h: 'Type', key: 'kind' }, { h: 'Amount', right: true, text: (a: any) => inr(a.amount) }, { h: 'Per month', right: true, text: (a: any) => inr(a.monthly_recovery) }, { h: 'Outstanding', right: true, text: (a: any) => inr(a.outstanding) }, { h: 'Status', render: (a: any) => <Status s={a.status} /> }]} /></Card></div>
    <Card title="My appraisals"><Table search={false} rows={apps || []} empty="None shared yet" onRow={(a: any) => setAck({ kind: 'appraisal', a, comment: '' })} cols={[{ h: 'Period', key: 'period_label' }, { h: 'Overall', right: true, text: (a: any) => `${a.overall}/5` }, { h: 'Reviewer', key: 'reviewer_login' }, { h: 'Status', render: (a: any) => <Status s={a.status} /> }]} /></Card>
    <div className="grid g2"><Card title="Training"><Table search={false} rows={trs || []} empty="None" cols={[{ h: 'Training', key: 'title' }, { h: 'Date', text: (t: any) => fmtD(t.start_date) }, { h: 'Status', text: (t: any) => t.my_status }, { h: 'Score', right: true, text: (t: any) => t.score ?? '—' }]} /></Card>
      <Card title="Warnings"><Table search={false} rows={warns || []} empty="None" onRow={(w: any) => !w.acknowledged_at && setAck({ kind: 'warning', a: w, comment: '' })} cols={[{ h: 'Date', text: (w: any) => fmtD(w.issued_on) }, { h: 'Level', key: 'level' }, { h: 'Subject', key: 'subject' },
        { h: '', render: (w: any) => (w.acknowledged_at ? <Badge tone="ok">responded</Badge> : <Badge tone="warn">read & respond</Badge>) }]} /></Card></div>
    {ack && <Modal wide title={ack.kind === 'warning' ? `${ack.a.level} warning – ${ack.a.subject}` : `Appraisal – ${ack.a.period_label}`} onClose={() => setAck(null)}
      footer={((ack.kind === 'warning' && !ack.a.acknowledged_at) || (ack.kind === 'appraisal' && ack.a.status === 'shared')) && <button className="btn primary" onClick={async () => {
        const ok = ack.kind === 'warning' ? await act(() => api(`/hr/warnings/${ack.a.id}/acknowledge`, { body: { response: ack.comment || undefined } }), 'Response recorded', toast, rW)
          : await act(() => api(`/appraisals/${ack.a.id}/acknowledge`, { body: { comment: ack.comment || undefined } }), 'Acknowledged', toast, rA);
        if (ok) setAck(null);
      }}>Acknowledge</button>}>
      {ack.kind === 'warning' ? <p style={{ whiteSpace: 'pre-wrap' }}>{ack.a.details}</p> : <>
        <KV cols={4} items={Object.entries(ack.a.ratings).map(([k, v]) => [k, `${v}/5`])} />
        <KV cols={1} items={[['Strengths', ack.a.strengths], ['To improve', ack.a.improvements], ['Goals', ack.a.goals], ['Tasks in period', ack.a.task_summary?.assigned != null ? `${ack.a.task_summary.completed}/${ack.a.task_summary.assigned} completed, ${ack.a.task_summary.on_time_pct ?? '—'}% on time` : '—']]} />
        {ack.a.employee_comment && <p className="small">Your comment: {ack.a.employee_comment}</p>}</>}
      {((ack.kind === 'warning' && !ack.a.acknowledged_at) || (ack.kind === 'appraisal' && ack.a.status === 'shared')) && <><label className="lbl" htmlFor="ackc">Your response (optional)</label><textarea id="ackc" className="inp" rows={3} value={ack.comment} onChange={(e) => setAck({ ...ack, comment: e.target.value })} /></>}
    </Modal>}
  </>);
}

export function MyExit() {
  const [x, reload] = useLoad<any>('/me/exit'); const [f, setF] = useState<any>(null);
  const live = x && !['rejected', 'withdrawn', 'closed'].includes(x.status);
  return (<Card title="Resignation & exit">
    {!live && <><p className="small muted">If you wish to resign, submit it here. HR and your manager will be informed.</p><button className="btn" onClick={() => setF({ exitType: 'resignation', requestedLastDay: todayIST(), noticeDays: 30, reason: '' })}>Submit resignation</button></>}
    {x && <><div className="row mb mt"><Status s={x.status} /><span className="small">Last day: {fmtD(x.approved_last_day || x.requested_last_day)}</span></div>
      {x.status === 'submitted' && <button className="btn sm" onClick={() => act(() => api(`/exits/${x.id}/withdraw`, { body: {} }), 'Resignation withdrawn', toast, reload)}>Withdraw resignation</button>}
      {['clearance', 'settlement'].includes(x.status) && <><h3 className="mt">Clearance</h3><Table search={false} rows={x.clearance} cols={[{ h: 'Item', key: 'label' }, { h: 'Status', render: (c: any) => <Status s={c.status} /> }]} /></>}
      {x.outstanding.assets.length > 0 && <div className="alert warn mt">Please return: {x.outstanding.assets.map((a: any) => `${a.asset_code} ${a.name}`).join(', ')}</div>}
      {x.fnf && <><h3 className="mt">Full & Final settlement</h3><Table search={false} rows={x.fnf.lines.map((l: any, i: number) => ({ ...l, id: i }))} cols={[{ h: 'Item', key: 'label' }, { h: 'How', key: 'detail' }, { h: 'Amount', right: true, text: (l: any) => (l.kind === 'info' ? '—' : `${l.kind === 'deduction' ? '−' : '+'}${inr(l.amount)}`) }]} />
        <p><b>Net {inr(x.fnf.net)}</b> · <Status s={x.fnf.status} /></p></>}</>}
    {f && <Modal title="Submit resignation" onClose={() => setF(null)} footer={<button className="btn danger" onClick={async () => { if (await act(() => api('/exits', { body: { ...f, noticeDays: Number(f.noticeDays) } }), 'Resignation submitted', toast, reload)) setF(null); }}>Submit</button>}>
      <Form value={f} onChange={setF} cols={1} fields={[{ k: 'requestedLastDay', label: 'Requested last working day', type: 'date' }, { k: 'reason', label: 'Reason', type: 'textarea', req: true }]} /></Modal>}
  </Card>);
}

/** Modules 19–20 self-service: choose a sound per event, keep a personal ringtone / voice, personal reminders */
export function MySounds() {
  const [prefs, rPrefs] = useLoad<any[]>('/me/sounds/prefs'); const [sounds, rSounds] = useLoad<any[]>('/sounds'); const [rems, rRems] = useLoad<any[]>('/reminders');
  const [up, setUp] = useState<any>(null); const [rm, setRm] = useState<any>(null);
  const me = session()!.user;
  const mine = (sounds || []).filter((s: any) => s.owner_employee_id === me.employeeId);
  const avail = (sounds || []).filter((s: any) => s.is_active && (!s.owner_employee_id || s.owner_employee_id === me.employeeId));
  return (<>
    <Card title="My alert sounds" right={<button className="btn" onClick={() => setUp({ name: 'My ringtone', category: 'ringtone' })}><Plus size={16} />My own sound</button>}>
      <Table search={false} pageSize={20} rows={(prefs || []).map((p: any) => ({ ...p, id: p.eventKey }))} cols={[{ h: 'When', text: (p: any) => EVENTS.find((e) => e[0] === p.eventKey)?.[1] || p.eventKey },
        { h: 'Sound', render: (p: any) => <div className="row nowrap"><select className="inp sm" value={p.soundId ?? ''} onChange={(e) => act(() => api('/me/sounds/prefs', { method: 'PUT', body: { eventKey: p.eventKey, soundId: e.target.value ? Number(e.target.value) : null } }), 'Saved – your phone downloads it on next sync', toast, rPrefs)} aria-label="Sound">
          <option value="">Phone default</option>{avail.map((s: any) => <option key={s.id} value={s.id}>{s.owner_employee_id ? '★ ' : ''}{s.name}</option>)}</select>{p.soundId && <PlayButton id={p.soundId} />}</div> },
        { h: '', render: (p: any) => p.chosen ? <button className="btn sm" onClick={() => act(() => api(`/me/sounds/prefs/${p.eventKey}`, { method: 'DELETE' }), 'Back to company default', toast, rPrefs)}>Use company default</button> : <span className="small muted">company default</span> }]} />
      {mine.length > 0 && <p className="small mt">My sounds (only I can hear / use them): {mine.map((s: any) => s.name).join(', ')}</p>}
      <p className="small muted">The phone may still silence sounds (Do Not Disturb, battery saver, notification settings).</p></Card>
    <Card title="My personal reminders" right={<button className="btn primary" onClick={() => setRm({ scheduleType: 'once', runAt: '', timeOfDay: '09:00', daysOfWeek: [1, 2, 3, 4, 5, 6], skipWhen: [], eventKey: 'reminder', maxRepeats: 0, offsetMin: -10, isActive: true })}><Plus size={16} />Reminder</button>}>
      <Table search={false} rows={(rems || []).filter((r: any) => r.owner_employee_id)} empty="No personal reminders" onRow={(r: any) => setRm({ id: r.id, title: r.title, message: r.message, eventKey: r.event_key, scheduleType: r.schedule_type, runAt: r.run_at ? new Date(new Date(r.run_at).getTime() + 5.5 * 3600e3).toISOString().slice(0, 16) : '', timeOfDay: r.time_of_day || '', daysOfWeek: r.days_of_week, offsetMin: r.offset_min, skipWhen: r.skip_when, repeatEveryMin: r.repeat_every_min ?? '', maxRepeats: r.max_repeats, isActive: r.is_active })}
        cols={[{ h: 'Reminder', render: (r: any) => <><b>{r.title}</b><div className="small muted">{r.message}</div></> }, { h: 'When', text: when }, { h: 'Active', text: (r: any) => (r.is_active ? 'On' : 'Off') }]} /></Card>
    {up && <Modal title="Add my own sound" onClose={() => setUp(null)} footer={<button className="btn primary" onClick={async () => {
      if (!up.file) return toast('Choose or record a sound', 'bad'); const fd = new FormData(); fd.append('name', up.name); fd.append('category', up.category); if (up.durationSec) fd.append('durationSec', String(up.durationSec)); fd.append('file', up.file);
      if (await act(() => api('/me/sounds', { form: fd }), 'Saved – now choose it for an alert', toast, rSounds)) setUp(null);
    }}>Save</button>}><Form value={up} onChange={setUp} fields={[{ k: 'name', label: 'Name', req: true }, { k: 'category', label: 'Type', type: 'select', empty: false, options: CATS }]} />
      <div className="row"><label className="btn sm">Choose file<input hidden type="file" accept="audio/*" onChange={(e) => setUp({ ...up, file: e.target.files?.[0] })} /></label><Recorder onDone={(f, s) => setUp((u: any) => ({ ...u, file: f, durationSec: s }))} />{up.file && <span className="small">{up.file.name}</span>}</div>
      <p className="small muted mt">Private to you. Use only your own recording or music you are allowed to use.</p></Modal>}
    {rm && <ReminderForm r={rm} setR={setRm} scopeOpts={() => []} onSaved={() => { setRm(null); rRems(); }} />}
  </>);
}
