'use client';
import React, { useState } from 'react';
import { Plus, Paperclip } from 'lucide-react';
import Shell from '@/components/Shell';
import { Page, Card, Table, Tabs, Modal, Form, Badge, Drawer, KV, toast } from '@/components/ui';
import { Status } from '@/components/status';
import { api, can, download, fmtD, fmtDT, session, todayIST } from '@/lib/api';
import { act, useLoad } from '@/lib/hooks';

const PRI: Record<string, string> = { urgent: 'bad', high: 'warn', medium: 'info', low: 'muted' };
const Q: Record<string, string> = { review: 'status=review', open: 'status=open', overdue: 'status=overdue', done: 'status=completed', all: '' };
const Progress = ({ v }: { v: number }) => <div className="progress" title={`${v}%`}><i style={{ width: `${v}%` }} /></div>;

export default function Tasks() {
  const [tab, setTab] = useState('review');
  const [rows, reload] = useLoad<any[]>(Q[tab] !== undefined ? `/tasks?${Q[tab]}` : null, [tab]);
  const [team] = useLoad<any[]>(tab === 'team' ? '/performance/team' : null, [tab]);
  const [apps, rApps] = useLoad<any[]>(tab === 'appraisals' ? '/appraisals' : null, [tab]);
  const [trs, rTrs] = useLoad<any[]>(tab === 'training' ? '/trainings' : null, [tab]);
  const [emps] = useLoad<any>('/employees?pageSize=200'); const [projects] = useLoad<any[]>('/projects');
  const [open, setOpen] = useState<number | null>(null); const [nt, setNt] = useState<any>(null); const [ap, setAp] = useState<any>(null); const [tr, setTr] = useState<any>(null); const [trOpen, setTrOpen] = useState<number | null>(null);
  const people = (emps?.rows || []).filter((e: any) => e.status !== 'Exited' && e.id !== session()?.user.employeeId);
  return (
    <Shell title="Tasks & Performance">
      <Page title="Tasks, Work Activity & Performance" sub="Module 22 · assign to people or a team, photo updates, completion approval, appraisals and training"
        actions={<><button className="btn primary" onClick={() => setNt({ title: '', assigneeIds: [], priority: 'medium', requiresApproval: true, dueDate: '' })}><Plus size={16} />New task</button></>}>
        <Tabs value={tab} onChange={setTab} tabs={[['review', 'Waiting for my review'], ['open', 'Open'], ['overdue', 'Overdue'], ['done', 'Completed'], ['all', 'All'], ['team', 'Team performance'], ['appraisals', 'Appraisals'], ['training', 'Training']]} />
        {Q[tab] !== undefined && <Card pad={false}><div className="pad"><Table rows={rows || []} onRow={(t: any) => setOpen(t.id)} empty="No tasks" filters={[{ key: 'e', label: 'Assignee', get: (t: any) => t.assignee_name }, { key: 'p', label: 'Project', get: (t: any) => t.project_name || '—' }]} cols={[
          { h: 'Task', text: (t: any) => `${t.task_no} ${t.title}`, render: (t: any) => <><b>{t.task_no}</b> {t.title}{t.group_id && <Badge tone="muted">team</Badge>}</> },
          { h: 'Assignee', key: 'assignee_name' }, { h: 'Project / site', text: (t: any) => [t.project_name, t.site_name].filter(Boolean).join(' · ') || '—' },
          { h: 'Priority', render: (t: any) => <Badge tone={PRI[t.priority]}>{t.priority}</Badge>, sort: (t: any) => ['urgent', 'high', 'medium', 'low'].indexOf(t.priority) },
          { h: 'Due', render: (t: any) => <span className={t.overdue ? 'bad-t' : ''}>{fmtD(t.due_date)}</span>, sort: (t: any) => t.due_date || '9' }, { h: 'Progress', render: (t: any) => <Progress v={t.progress} />, sort: (t: any) => t.progress },
          { h: 'Status', render: (t: any) => <Status s={t.status} />, text: (t: any) => t.status }]} /></div></Card>}
        {tab === 'team' && <Card title="This month"><Table rows={team || []} cols={[{ h: 'Employee', text: (x: any) => `${x.full_name} (${x.code})` }, { h: 'Assigned', right: true, key: 'assigned' }, { h: 'Completed', right: true, key: 'completed' },
          { h: 'Overdue', right: true, render: (x: any) => <span className={x.overdue ? 'bad-t' : ''}>{x.overdue}</span>, sort: (x: any) => x.overdue }, { h: 'Work logs', right: true, key: 'work_logs' },
          { h: 'Completion', render: (x: any) => <Progress v={x.assigned ? Math.round((x.completed / x.assigned) * 100) : 0} /> }]} /></Card>}
        {tab === 'appraisals' && <Card right={<button className="btn" onClick={() => setAp({ periodLabel: '', periodFrom: `${todayIST().slice(0, 4)}-04-01`, periodTo: todayIST(), ratings: { Quality: 3, Timeliness: 3, Safety: 3, Teamwork: 3 } })}><Plus size={16} />Appraisal</button>}>
          <Table rows={apps || []} onRow={(a: any) => a.status === 'draft' && setAp({ id: a.id, employeeId: a.employee_id, periodLabel: a.period_label, periodFrom: a.period_from, periodTo: a.period_to, ratings: a.ratings, strengths: a.strengths, improvements: a.improvements, goals: a.goals })} cols={[
            { h: 'Employee', text: (a: any) => `${a.full_name} (${a.code})` }, { h: 'Period', key: 'period_label' }, { h: 'Overall', right: true, render: (a: any) => <b>{a.overall}/5</b> }, { h: 'Reviewer', key: 'reviewer_login' },
            { h: 'Status', render: (a: any) => <Status s={a.status} /> }, { h: 'Employee comment', text: (a: any) => a.employee_comment || '—' },
            { h: '', nosort: true, render: (a: any) => a.status === 'draft' && a.reviewer_id === session()?.user.id && <button className="btn sm" onClick={(e) => { e.stopPropagation(); act(() => api(`/appraisals/${a.id}/share`, { body: {} }), 'Shared with the employee', toast, rApps); }}>Share</button> }]} /></Card>}
        {tab === 'training' && <Card right={can('training.manage') && <button className="btn" onClick={() => setTr({ mode: 'classroom', startDate: todayIST(), endDate: todayIST() })}><Plus size={16} />Training</button>}>
          <Table rows={trs || []} onRow={(t: any) => setTrOpen(t.id)} cols={[{ h: 'Training', key: 'title' }, { h: 'Mode', text: (t: any) => t.mode.replace('_', ' ') }, { h: 'Dates', text: (t: any) => `${fmtD(t.start_date)}${t.end_date !== t.start_date ? ` – ${fmtD(t.end_date)}` : ''}` },
            { h: 'Trainer', text: (t: any) => t.trainer || '—' }, { h: 'Participants', right: true, key: 'participants' }, { h: 'Completed', right: true, key: 'completed' }]} /></Card>}
        {open && <TaskDrawer id={open} onClose={() => setOpen(null)} onChanged={reload} />}
        {trOpen && <TrainingDrawer id={trOpen} people={people} onClose={() => setTrOpen(null)} onChanged={rTrs} />}
        {nt && <Modal wide title="New task" onClose={() => setNt(null)} footer={<button className="btn primary" onClick={async () => {
          const body: any = { ...nt }; Object.keys(body).forEach((k) => body[k] === '' && delete body[k]);
          if (await act(() => api('/tasks', { body }), nt.assigneeIds.length > 1 ? `Assigned to ${nt.assigneeIds.length} people` : 'Task assigned', toast, reload)) setNt(null);
        }}>Assign</button>}>
          <Form value={nt} onChange={setNt} cols={3} fields={[{ k: 'title', label: 'Task', req: true, full: true }, { k: 'description', label: 'Details', type: 'textarea', full: true },
            { k: 'projectId', label: 'Project', type: 'select', num: true, options: (projects || []).map((p: any) => [p.id, p.name]) }, { k: 'priority', label: 'Priority', type: 'select', empty: false, options: [['low', 'Low'], ['medium', 'Medium'], ['high', 'High'], ['urgent', 'Urgent']] },
            { k: 'dueDate', label: 'Due date', type: 'date' }, { k: 'requiresApproval', label: 'I approve completion', type: 'check' }]} />
          <label className="lbl">Assign to (one or more – each person gets their own copy)</label>
          <div className="chips">{people.map((e: any) => <button type="button" key={e.id} className={`chip ${nt.assigneeIds.includes(e.id) ? 'on' : ''}`} onClick={() => setNt({ ...nt, assigneeIds: nt.assigneeIds.includes(e.id) ? nt.assigneeIds.filter((x: number) => x !== e.id) : [...nt.assigneeIds, e.id] })}>{e.full_name}</button>)}</div>
          <p className="small muted">Site managers and department heads can assign only to their own team.</p></Modal>}
        {ap && <Modal wide title={ap.id ? 'Edit appraisal (draft)' : 'New appraisal'} onClose={() => setAp(null)} footer={<button className="btn primary" onClick={async () => {
          const body = { employeeId: Number(ap.employeeId), periodLabel: ap.periodLabel, periodFrom: ap.periodFrom, periodTo: ap.periodTo, ratings: Object.fromEntries(Object.entries(ap.ratings).map(([k, v]) => [k, Number(v)])), strengths: ap.strengths || undefined, improvements: ap.improvements || undefined, goals: ap.goals || undefined };
          if (await act(() => (ap.id ? api(`/appraisals/${ap.id}`, { method: 'PUT', body }) : api('/appraisals', { body })), 'Saved as draft – share it when ready', toast, rApps)) setAp(null);
        }}>Save draft</button>}>
          <Form value={ap} onChange={setAp} cols={3} fields={[{ k: 'employeeId', label: 'Employee', type: 'select', num: true, req: true, options: people.map((e: any) => [e.id, `${e.full_name} (${e.code})`]) }, { k: 'periodLabel', label: 'Period name', req: true },
            { k: 'periodFrom', label: 'From', type: 'date' }, { k: 'periodTo', label: 'To', type: 'date' }]} />
          <label className="lbl">Ratings (1 = poor … 5 = excellent)</label>
          <div className="form g4">{Object.entries(ap.ratings).map(([k, v]: any) => <div className="field" key={k}><label className="lbl" htmlFor={`r${k}`}>{k}</label><select id={`r${k}`} className="inp" value={v} onChange={(e) => setAp({ ...ap, ratings: { ...ap.ratings, [k]: Number(e.target.value) } })}>{[1, 2, 3, 4, 5].map((n) => <option key={n}>{n}</option>)}</select></div>)}</div>
          <Form value={ap} onChange={setAp} cols={1} fields={[{ k: 'strengths', label: 'Strengths', type: 'textarea' }, { k: 'improvements', label: 'Areas to improve', type: 'textarea' }, { k: 'goals', label: 'Goals for next period', type: 'textarea' }]} />
          <p className="small muted">Task and work-log figures for the period are attached automatically when you share.</p></Modal>}
        {tr && <Modal title="New training" onClose={() => setTr(null)} footer={<button className="btn primary" onClick={async () => { if (await act(() => api('/trainings', { body: tr }), 'Training created', toast, rTrs)) setTr(null); }}>Save</button>}>
          <Form value={tr} onChange={setTr} fields={[{ k: 'title', label: 'Title', req: true, full: true }, { k: 'trainer', label: 'Trainer' }, { k: 'mode', label: 'Mode', type: 'select', empty: false, options: [['classroom', 'Classroom'], ['on_site', 'On site'], ['online', 'Online']] },
            { k: 'startDate', label: 'Start', type: 'date' }, { k: 'endDate', label: 'End', type: 'date' }, { k: 'description', label: 'Description', type: 'textarea', full: true }]} /></Modal>}
      </Page>
    </Shell>
  );
}

function TaskDrawer({ id, onClose, onChanged }: any) {
  const [t, reload] = useLoad<any>(`/tasks/${id}`, [id]);
  const [note, setNote] = useState('');
  if (!t) return <Drawer title="Loading…" onClose={onClose} />;
  const me = session()!.user;
  const reviewer = t.assigned_to !== me.employeeId;
  const review = (decision: string) => act(() => api(`/tasks/${id}/review`, { body: { decision, note: note || undefined } }), decision === 'complete' ? 'Marked completed' : decision === 'reopen' ? 'Sent back' : 'Cancelled', toast, () => { reload(); onChanged(); setNote(''); });
  return (
    <Drawer title={`${t.task_no} · ${t.title}`} sub={`${t.assignee_name} · assigned by ${t.assigned_by_login}`} onClose={onClose}>
      <div className="row mb"><Status s={t.status} /><Badge tone={PRI[t.priority]}>{t.priority}</Badge><Progress v={t.progress} /><span className="small">{t.progress}%</span></div>
      <KV cols={3} items={[['Due', fmtD(t.due_date)], ['Project / site', [t.project_name, t.site_name].filter(Boolean).join(' · ') || '—'], ['Completion approval', t.requires_approval ? 'Needed' : 'Not needed']]} />
      {t.description && <p>{t.description}</p>}
      {t.team.length > 1 && <><h3 className="mt">Team</h3><div className="chips">{t.team.map((x: any) => <span key={x.id} className="chip">{x.full_name} · {x.progress}% · {x.status.replace('_', ' ')}</span>)}</div></>}
      {reviewer && !['completed', 'cancelled'].includes(t.status) && <div className="decide mt"><label className="lbl" htmlFor="tn">Note to {t.assignee_name}</label><textarea id="tn" className="inp" rows={2} value={note} onChange={(e) => setNote(e.target.value)} />
        <div className="row mt"><button className="btn ok sm" onClick={() => review('complete')}>Approve completion</button>{t.status === 'submitted' && <button className="btn sm" onClick={() => review('reopen')}>Send back</button>}<button className="btn bad sm" onClick={() => review('cancel')}>Cancel task</button></div></div>}
      {reviewer && t.status === 'completed' && <button className="btn sm mt" onClick={() => { const n = prompt('What still needs to be done?'); if (n) act(() => api(`/tasks/${id}/review`, { body: { decision: 'reopen', note: n } }), 'Reopened', toast, () => { reload(); onChanged(); }); }}>Reopen</button>}
      <h3 className="mt">Updates</h3>
      <ul className="chain">{t.updates.map((u: any) => <li key={u.id} className={u.status === 'reopened' ? 'rejected' : u.status === 'completed' ? 'approved' : 'pending'}><b>{(u.status || 'update').replace('_', ' ')}</b>{u.progress != null && ` · ${u.progress}%`} · {u.login} · <span className="small muted">{fmtDT(u.at)}</span>
        {u.note && <div className="small">{u.note}</div>}
        <div className="files">{t.attachments.filter((a: any) => a.update_id === u.id).map((a: any) => <button key={a.id} className="file" onClick={() => download(`/tasks/files/${a.id}`, a.original_name).catch((e) => toast(e.message, 'bad'))}><Paperclip size={14} /><span>{a.original_name}</span></button>)}</div></li>)}</ul>
      {t.workLogs.length > 0 && <><h3 className="mt">Work logs</h3><Table search={false} rows={t.workLogs} cols={[{ h: 'Date', text: (l: any) => fmtD(l.log_date) }, { h: 'Activity', text: (l: any) => l.activity.replace(/_/g, ' ') }, { h: 'Work done', key: 'description' }]} /></>}
    </Drawer>
  );
}

function TrainingDrawer({ id, people, onClose, onChanged }: any) {
  const [t, reload] = useLoad<any>(`/trainings/${id}`, [id]);
  const [pick, setPick] = useState<number[]>([]);
  if (!t) return <Drawer title="Loading…" onClose={onClose} />;
  const done = () => { reload(); onChanged(); };
  return (
    <Drawer title={t.title} sub={`${fmtD(t.start_date)} · ${t.mode.replace('_', ' ')}${t.trainer ? ` · ${t.trainer}` : ''}`} onClose={onClose}>
      {t.description && <p>{t.description}</p>}
      <Table search={false} rows={t.participants.map((p: any) => ({ ...p, id: p.employee_id }))} empty="Nobody nominated yet" cols={[{ h: 'Employee', text: (p: any) => `${p.full_name} (${p.code})` },
        { h: 'Status', render: (p: any) => can('training.manage') ? <select className="inp sm" value={p.status} onChange={(e) => act(() => api(`/trainings/${id}/participants/${p.employee_id}`, { method: 'PUT', body: { status: e.target.value, score: p.score ?? undefined } }), 'Updated', toast, done)} aria-label="Status">
          {['nominated', 'attended', 'completed', 'absent'].map((s) => <option key={s}>{s}</option>)}</select> : p.status },
        { h: 'Score', right: true, text: (p: any) => p.score ?? '—' }]} />
      {can('training.manage') && <><h3 className="mt">Nominate</h3><div className="chips">{people.filter((e: any) => !t.participants.some((p: any) => p.employee_id === e.id)).map((e: any) => <button key={e.id} className={`chip ${pick.includes(e.id) ? 'on' : ''}`} onClick={() => setPick(pick.includes(e.id) ? pick.filter((x) => x !== e.id) : [...pick, e.id])}>{e.full_name}</button>)}</div>
        <button className="btn sm" disabled={!pick.length} onClick={() => act(() => api(`/trainings/${id}/participants`, { body: { employeeIds: pick } }), 'Nominated – employees notified', toast, () => { setPick([]); done(); })}>Nominate {pick.length || ''}</button></>}
    </Drawer>
  );
}
