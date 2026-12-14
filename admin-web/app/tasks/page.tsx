'use client';
import { useMemo, useState } from 'react';
import { WaIcon } from '@/components/CallBtns';
import * as I from 'lucide-react';
import { AdminPage } from '@/components/AdminPage';
import { DataTable } from '@/components/DataTable';
import { ResourceTable } from '@/components/ResourcePage';
import { Avatar, Badge, Modal, PageHead, Person, Stat, Tabs, ErrorBox, useLoad, useToast } from '@/components/ui';
import { get, post, patch, upload, fmtDate, fmtDT, fileUrl, inr, today } from '@/lib/api';
import { useApp } from '@/lib/ctx';

const COLS: [string, string, string][] = [['open', 'To do', 'var(--c-text-muted)'], ['in_progress', 'Working', 'var(--c-primary)'], ['submitted', 'Submitted – check', 'var(--c-warning)'], ['completed', 'Done', 'var(--c-success)']];
const col = (s: string) => s === 'reopened' ? 'open' : s === 'paused' ? 'in_progress' : s;
const PRI: Record<string, string> = { urgent: 'var(--c-danger)', high: 'var(--c-warning)', medium: 'var(--c-primary)', low: 'var(--c-text-muted)' };
const hm = (m: number) => m ? `${Math.floor(m / 60)}h ${m % 60}m` : '—';

function TaskCard({ t, onOpen }: { t: any; onOpen: () => void }) {
  return <div className="card task-card" onClick={onOpen} style={{ borderLeft: `4px solid ${PRI[t.priority]}` }}>
    <div className="row" style={{ gap: 6, alignItems: 'flex-start' }}><b style={{ flex: 1 }}>{t.is_private && <I.Lock size={12} />} {t.title}</b>{t.overdue && <Badge c="b-red">late</Badge>}</div>
    <div className="row small muted mt" style={{ gap: 8, flexWrap: 'wrap' }}><Avatar name={t.assignee} photo={t.assignee_photo} /><span>{t.assignee}</span>
      {t.due_date && <span><I.Calendar size={11} /> {fmtDate(t.due_date)}</span>}{t.check_total > 0 && <span><I.ListChecks size={11} /> {t.check_done}/{t.check_total}</span>}
      {t.comments > 0 && <span><I.MessageSquare size={11} /> {t.comments}</span>}{t.site && <span><I.MapPin size={11} /> {t.site}</span>}{t.group_key && <span><I.Users size={11} /> group</span>}</div>
  </div>;
}

function NewTask({ onClose, onSaved, parent }: { onClose: () => void; onSaved: () => void; parent?: any }) {
  const toast = useToast(); const people = useLoad<any[]>('/tasks-assignable'); const tpl = useLoad<any[]>('/task-templates'); const sites = useLoad<any[]>('/m/sites'); const all = useLoad<any[]>('/tasks?status=open,in_progress,paused,reopened');
  const [v, setV] = useState<any>({ priority: 'medium', assignees: [], checklist: [], parent_id: parent?.id, site_id: parent?.site_id }); const [err, setErr] = useState<any>(null); const [item, setItem] = useState('');
  const set = (k: string, x: any) => setV((o: any) => ({ ...o, [k]: x }));
  const useTpl = (id: number) => { const t = tpl.data?.find(x => x.id === id); if (t) setV((o: any) => ({ ...o, template_id: id, title: o.title || t.title, description: t.description, priority: t.priority, checklist: t.checklist, require_photo: t.require_photo, require_at_site: t.require_at_site })); };
  const save = async () => { try { const b = { ...v }; if (!b.recurrence?.every) delete b.recurrence; for (const k of Object.keys(b)) if (b[k] === '' || b[k] == null) delete b[k]; await post('/tasks', b); toast(v.assignees.length > 1 ? `Task ${v.assignees.length} लोगों को दिया ✓` : 'Task दिया ✓'); onSaved(); } catch (e) { setErr(e); } };
  return <Modal size="lg" title={parent ? `Sub-task: ${parent.title}` : 'नया task'} onClose={onClose} footer={<button className="btn primary" onClick={save}><I.Send size={14} />Task दें</button>}><ErrorBox e={err} />
    <div className="form">
      <div className="fld full"><label>Template (optional)</label><select value={v.template_id ?? ''} onChange={e => useTpl(Number(e.target.value))}><option value="">— नया —</option>{tpl.data?.map(t => <option key={t.id} value={t.id}>{t.title}</option>)}</select></div>
      <div className="fld full"><label>Task <span className="req">*</span></label><input value={v.title ?? ''} onChange={e => set('title', e.target.value)} placeholder="जैसे: Ayodhya Villa – slab का shuttering check" /></div>
      <div className="fld full"><label>Details</label><textarea value={v.description ?? ''} onChange={e => set('description', e.target.value)} /></div>
      <div className="fld full"><label>किसको देना है <span className="req">*</span> <span className="muted small">(एक से ज़्यादा चुनें = group task)</span></label>
        <div className="row wrap" style={{ gap: 6, maxHeight: 160, overflow: 'auto' }}>{people.data?.map(p => { const on = v.assignees.includes(p.id); return <button type="button" key={p.id} className={`btn sm${on ? ' primary' : ''}`} onClick={() => set('assignees', on ? v.assignees.filter((x: number) => x !== p.id) : [...v.assignees, p.id])}>{p.name}<span className="muted small"> · {p.designation ?? ''}</span></button>; })}</div></div>
      <div className="fld"><label>Follow-up कौन लेगा</label><select value={v.follow_up_by ?? ''} onChange={e => set('follow_up_by', e.target.value ? Number(e.target.value) : null)}><option value="">— मैं ख़ुद —</option>{people.data?.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select></div>
      <div className="fld"><label>Priority</label><select value={v.priority} onChange={e => set('priority', e.target.value)}>{['low', 'medium', 'high', 'urgent'].map(x => <option key={x}>{x}</option>)}</select></div>
      <div className="fld"><label>Due date</label><input type="date" value={v.due_date ?? ''} onChange={e => set('due_date', e.target.value)} /></div>
      <div className="fld"><label>Due time</label><input type="time" value={v.due_time ?? ''} onChange={e => set('due_time', e.target.value)} /></div>
      <div className="fld"><label>Site</label><select value={v.site_id ?? ''} onChange={e => set('site_id', e.target.value ? Number(e.target.value) : null)}><option value="">—</option>{sites.data?.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</select></div>
      <div className="fld"><label>Budget (₹)</label><input type="number" value={v.budget ?? ''} onChange={e => set('budget', e.target.value ? Number(e.target.value) : null)} /></div>
      <div className="fld"><label>पहले यह task पूरा हो (dependency)</label><select value={v.depends_on ?? ''} onChange={e => set('depends_on', e.target.value ? Number(e.target.value) : null)}><option value="">—</option>{all.data?.map(t => <option key={t.id} value={t.id}>{t.title} · {t.assignee}</option>)}</select></div>
      <div className="fld"><label>बार-बार (recurring)</label><select value={v.recurrence?.every ?? ''} onChange={e => set('recurrence', e.target.value ? { every: e.target.value } : null)}><option value="">एक बार</option><option value="daily">रोज़</option><option value="weekly">हर हफ़्ते</option><option value="monthly">हर महीने</option></select></div>
      <div className="fld full"><label>Checklist / steps</label>{v.checklist.map((c: string, i: number) => <div key={i} className="row" style={{ gap: 6, marginBottom: 4 }}><I.Square size={14} /><span style={{ flex: 1 }}>{c}</span><button className="btn sm ghost" onClick={() => set('checklist', v.checklist.filter((_: any, j: number) => j !== i))}><I.X size={12} /></button></div>)}
        <div className="row" style={{ gap: 6 }}><input value={item} onChange={e => setItem(e.target.value)} onKeyDown={e => { if (e.key === 'Enter' && item.trim()) { set('checklist', [...v.checklist, item.trim()]); setItem(''); } }} placeholder="Step लिखकर Enter दबाएँ" /><button className="btn sm" onClick={() => { if (item.trim()) { set('checklist', [...v.checklist, item.trim()]); setItem(''); } }}>Add</button></div></div>
      <label className="check"><input type="checkbox" checked={!!v.require_photo} onChange={e => set('require_photo', e.target.checked)} />काम पूरा होने की photo ज़रूरी</label>
      <label className="check"><input type="checkbox" checked={!!v.require_at_site} onChange={e => set('require_at_site', e.target.checked)} />Site पर पहुँचकर ही शुरू हो</label>
      <label className="check"><input type="checkbox" checked={!!v.is_private} onChange={e => set('is_private', e.target.checked)} /><I.Lock size={13} /> गुप्त task (सिर्फ़ देने वाला, करने वाला और follow-up)</label>
    </div></Modal>;
}

function TaskView({ id, onClose, onChanged }: { id: number; onClose: () => void; onChanged: () => void }) {
  const toast = useToast(); const t = useLoad<any>(`/tasks/${id}`); const people = useLoad<any[]>('/tasks-assignable');
  const [msg, setMsg] = useState(''); const [sub, setSub] = useState(false); const d = t.data; const [err, setErr] = useState<any>(null);
  const act = async (fn: () => Promise<any>, ok: string) => { try { await fn(); toast(ok); t.reload(); onChanged(); setErr(null); } catch (e) { setErr(e); } };
  if (!d) return <Modal title="Task" onClose={onClose}><div className="empty">Loading…</div></Modal>;
  return <Modal size="xl" title={<span>{d.is_private && <I.Lock size={14} />} {d.title}</span>} onClose={onClose} footer={<div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
      {d.whatsapp_url && <a className="btn" href={d.whatsapp_url} target="_blank" rel="noreferrer"><WaIcon size={14} />WhatsApp</a>}
      {d.can_manage && d.status === 'submitted' && [1, 2, 3, 4, 5].map(n => <button key={n} className="btn success" title={`Approve with ${n}★`} onClick={() => act(() => post(`/tasks/${id}/decide`, { decision: 'complete', rating: n }), 'Approved ✓')}>{'★'.repeat(n)}</button>)}
      {d.can_manage && ['submitted', 'completed'].includes(d.status) && <button className="btn" onClick={() => { const c = prompt('Reopen का कारण'); if (c) act(() => post(`/tasks/${id}/decide`, { decision: 'reopen', comment: c }), 'Reopened'); }}><I.RotateCcw size={14} />Reopen</button>}
      {d.can_manage && !['completed', 'cancelled'].includes(d.status) && <button className="btn" onClick={() => { if (confirm('Cancel this task?')) act(() => post(`/tasks/${id}/decide`, { decision: 'cancel' }), 'Cancelled'); }}>Cancel task</button>}
      {d.can_manage && <button className="btn" onClick={() => setSub(true)}><I.GitBranch size={14} />Sub-task</button>}
    </div>}><ErrorBox e={err} />
    <div className="grid g3">
      <div className="span2">
        <div className="row mb" style={{ gap: 8, flexWrap: 'wrap' }}><Badge s={d.status} /><Badge c={d.priority === 'urgent' ? 'b-red' : ''}>{d.priority}</Badge>{d.recurring_from && <Badge>recurring</Badge>}{d.group_key && <Badge>group</Badge>}</div>
        {d.description && <p style={{ whiteSpace: 'pre-wrap' }}>{d.description}</p>}
        {d.depends_on && <div className="note mb">पहले यह पूरा होना चाहिए: <b>{d.depends_title}</b> <Badge s={d.depends_status} /></div>}
        {d.checklist.length > 0 && <div className="card mb"><div className="card-h"><h3><I.ListChecks size={15} /> Checklist ({d.checklist.filter((c: any) => c.done).length}/{d.checklist.length})</h3></div><div className="card-b">
          {d.checklist.map((c: any) => <label key={c.id} className="check" style={{ display: 'flex', marginBottom: 6 }}><input type="checkbox" checked={c.done} onChange={e => act(() => post(`/tasks/${id}/checklist/${c.id}`, { done: e.target.checked }), 'Saved')} /><span style={{ textDecoration: c.done ? 'line-through' : undefined }}>{c.text}</span></label>)}</div></div>}
        {(d.before_file_id || d.after_file_id) && <div className="row mb" style={{ gap: 10 }}>{d.before_file_id && <a href={fileUrl(d.before_file_id)} target="_blank" rel="noreferrer"><img src={fileUrl(d.before_file_id)} style={{ height: 120, borderRadius: 8 }} alt="before" /><div className="small muted">पहले</div></a>}{d.after_file_id && <a href={fileUrl(d.after_file_id)} target="_blank" rel="noreferrer"><img src={fileUrl(d.after_file_id)} style={{ height: 120, borderRadius: 8 }} alt="after" /><div className="small muted">बाद में</div></a>}</div>}
        {d.completion_note && <div className="note mb"><b>काम पूरा होने का note:</b> {d.completion_note}</div>}
        {d.subtasks.length > 0 && <div className="card mb"><div className="card-h"><h3>Sub-tasks</h3></div>{d.subtasks.map((s: any) => <div key={s.id} className="kv"><span>{s.title} · {s.assignee}</span><Badge s={s.status} /></div>)}</div>}
        {d.group.length > 1 && <div className="card mb"><div className="card-h"><h3>Group ({d.group.filter((g: any) => g.status === 'completed').length}/{d.group.length} done)</h3></div>{d.group.map((g: any) => <div key={g.id} className="kv"><span>{g.assignee}</span><Badge s={g.status} /></div>)}</div>}
        <div className="card"><div className="card-h"><h3><I.MessageSquare size={15} /> बातचीत और history</h3></div><div className="card-b" style={{ maxHeight: 340, overflow: 'auto' }}>
          {d.comments.map((c: any) => <div key={c.id} className={`chat-line${c.kind === 'system' ? ' sys' : ''}`}>{c.kind === 'system' ? <span className="small muted">{fmtDT(c.created_at)} · {c.author}: {c.body}</span> : <>
            <div className="row" style={{ gap: 6 }}><Avatar name={c.author ?? '?'} photo={c.author_photo} /><b className="small">{c.author}</b><span className="small muted">{fmtDT(c.created_at)}</span></div>
            <div style={{ marginLeft: 34 }}>{c.kind === 'expense' && <Badge c="b-amber">ख़र्च {inr(c.amount)}</Badge>} {c.body}
              {c.file_id && (c.kind === 'voice' ? <audio controls src={fileUrl(c.file_id)} style={{ display: 'block', height: 34 }} /> : <a href={fileUrl(c.file_id)} target="_blank" rel="noreferrer"><img src={fileUrl(c.file_id)} style={{ maxHeight: 140, borderRadius: 8, display: 'block', marginTop: 4 }} alt="" /></a>)}</div></>}</div>)}
        </div><div className="card-b row" style={{ gap: 6 }}><input style={{ flex: 1 }} value={msg} onChange={e => setMsg(e.target.value)} placeholder="Comment लिखें…" onKeyDown={e => { if (e.key === 'Enter' && msg.trim()) act(async () => { await post(`/tasks/${id}/comments`, { body: msg }); setMsg(''); }, 'Sent'); }} />
          <label className="btn sm"><I.Image size={14} /><input type="file" hidden accept="image/*,audio/*" onChange={async e => { const f = e.target.files?.[0]; if (!f) return; act(async () => { const up = await upload('/me/files?purpose=task', f); await post(`/tasks/${id}/comments`, { file_id: up.id, kind: f.type.startsWith('audio') ? 'voice' : 'photo', body: msg || undefined }); setMsg(''); }, 'Sent'); }} /></label>
          <button className="btn sm primary" onClick={() => msg.trim() && act(async () => { await post(`/tasks/${id}/comments`, { body: msg }); setMsg(''); }, 'Sent')}><I.Send size={14} /></button></div></div>
      </div>
      <div>
        <div className="card"><div className="card-b">
          <div className="kv"><span className="muted">करने वाला</span><Person name={d.assignee} sub={d.employee_code} photo={d.assignee_photo} /></div>
          <div className="kv"><span className="muted">देने वाला</span><b>{d.assigned_by_name?.trim() || d.assigned_by_email}</b></div>
          <div className="kv"><span className="muted">Follow-up</span><b>{d.follow_up_name ?? '—'}</b></div>
          <div className="kv"><span className="muted">Due</span><b>{fmtDate(d.due_date)}{d.due_time ? ` ${String(d.due_time).slice(0, 5)}` : ''}</b></div>
          <div className="kv"><span className="muted">Site</span><b>{d.site ?? '—'}</b></div>
          <div className="kv"><span className="muted">समय लगा</span><b>{hm(d.time_spent_total)}{d.timer_started_at ? ' ⏱' : ''}</b></div>
          {(d.budget || Number(d.spent) > 0) && <div className="kv"><span className="muted">ख़र्च / budget</span><b style={{ color: d.budget && Number(d.spent) > Number(d.budget) ? 'var(--c-danger)' : undefined }}>{inr(d.spent)} / {d.budget ? inr(d.budget) : '—'}</b></div>}
          {d.rating && <div className="kv"><span className="muted">Rating</span><b style={{ color: '#E0A100' }}>{'★'.repeat(d.rating)}</b></div>}
          {d.require_photo && <div className="small muted mt"><I.Camera size={12} /> Photo ज़रूरी</div>}{d.require_at_site && <div className="small muted"><I.MapPin size={12} /> Site पर ही शुरू</div>}
        </div></div>
        {(d.can_manage || d.is_assignee) && !['completed', 'cancelled'].includes(d.status) && <div className="card mt"><div className="card-b">
          <label className="small muted">Task किसी और को सौंपें (transfer)</label>
          <select defaultValue="" onChange={e => { const to = Number(e.target.value); if (!to) return; const note = prompt('Note (optional)') ?? undefined; act(() => post(`/tasks/${id}/transfer`, { to, note }), 'Transferred ✓'); }}><option value="">— चुनें —</option>{people.data?.filter(p => p.id !== d.assigned_to).map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
          <button className="btn sm mt" onClick={() => { const a = prompt('ख़र्च (₹)'); if (!a) return; const n = prompt('किस चीज़ का?') ?? ''; act(() => post(`/tasks/${id}/comments`, { kind: 'expense', amount: Number(a), body: n }), 'ख़र्च जोड़ा'); }}><I.IndianRupee size={13} />ख़र्च जोड़ें</button>
        </div></div>}
      </div>
    </div>
    {sub && <NewTask parent={d} onClose={() => setSub(false)} onSaved={() => { setSub(false); t.reload(); onChanged(); }} />}
  </Modal>;
}

function Calendar({ rows, onOpen }: { rows: any[]; onOpen: (id: number) => void }) {
  const [m, setM] = useState(today().slice(0, 7)); const [y, mo] = m.split('-').map(Number); const first = new Date(y, mo - 1, 1); const days = new Date(y, mo, 0).getDate(); const pad = first.getDay();
  const by = useMemo(() => { const o: Record<string, any[]> = {}; for (const r of rows) if (r.due_date?.startsWith(m)) (o[r.due_date.slice(0, 10)] ??= []).push(r); return o; }, [rows, m]);
  const shift = (n: number) => { const d = new Date(y, mo - 1 + n, 1); setM(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`); };
  return <div className="card"><div className="card-h"><button className="btn sm" onClick={() => shift(-1)}><I.ChevronLeft size={14} /></button><h3>{first.toLocaleDateString('en-IN', { month: 'long', year: 'numeric' })}</h3><button className="btn sm" onClick={() => shift(1)}><I.ChevronRight size={14} /></button></div>
    <div className="cal-grid">{['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map(d => <div key={d} className="cal-h">{d}</div>)}{Array.from({ length: pad }).map((_, i) => <div key={'p' + i} />)}
      {Array.from({ length: days }).map((_, i) => { const ds = `${m}-${String(i + 1).padStart(2, '0')}`; const list = by[ds] ?? []; return <div key={ds} className={`cal-d${ds === today() ? ' today' : ''}`}><div className="small muted">{i + 1}</div>
        {list.slice(0, 4).map(t => <div key={t.id} className="cal-t" style={{ borderLeftColor: t.status === 'completed' ? 'var(--c-success)' : t.overdue ? 'var(--c-danger)' : PRI[t.priority] }} onClick={() => onOpen(t.id)}>{t.title}</div>)}{list.length > 4 && <div className="small muted">+{list.length - 4}</div>}</div>; })}</div></div>;
}

function Tasks() {
  const { can } = useApp(); const toast = useToast(); const [tab, setTab] = useState('board'); const [view, setView] = useState('all'); const [q, setQ] = useState('');
  const t = useLoad<any[]>(`/tasks${view === 'all' ? '' : `?view=${view}`}`, [view]); const dash = useLoad<any>(tab === 'dashboard' ? '/tasks/dashboard' : null, [tab]);
  const w = useLoad<any[]>(tab === 'logs' ? '/worklogs' : null, [tab]); const rec = useLoad<any[]>(tab === 'recurring' ? '/tasks?recurring=1' : null, [tab]); const tpl = useLoad<any[]>(tab === 'templates' ? '/task-templates' : null, [tab]);
  const [n, setN] = useState(false); const [open, setOpen] = useState<number | null>(null);
  const rows = (t.data ?? []).filter(r => !q || `${r.title} ${r.assignee} ${r.site ?? ''}`.toLowerCase().includes(q.toLowerCase()));
  const reload = () => { t.reload(); dash.reload(); };
  return <>
    <PageHead title="Tasks" sub="Task दें, follow-up करें, checklist, photo proof, Kanban, calendar और dashboard"><button className="btn primary" onClick={() => setN(true)}><I.Plus size={15} />नया task</button></PageHead>
    <Tabs tabs={[['board', 'Kanban board'], ['list', 'List'], ['calendar', 'Calendar'], ['dashboard', 'Dashboard'], ['recurring', 'बार-बार वाले'], ['templates', 'Templates'], ['logs', 'Daily work logs'], ['appraisals', 'Appraisals'], ['trainings', 'Training']]} value={tab} onChange={setTab} />
    {['board', 'list', 'calendar'].includes(tab) && <div className="row mb" style={{ gap: 8, flexWrap: 'wrap' }}>
      {([['all', 'सब'], ['given', 'मैंने दिए'], ['follow', 'मेरा follow-up'], ['mine', 'मेरे task'], ['overdue', 'देर से चल रहे']] as [string, string][]).map(([k, l]) => <button key={k} className={`btn sm${view === k ? ' primary' : ''}`} onClick={() => setView(k)}>{l}</button>)}
      <input className="right" style={{ maxWidth: 260 }} placeholder="Search task / व्यक्ति / site" value={q} onChange={e => setQ(e.target.value)} /></div>}
    {tab === 'board' && <div className="kanban">{COLS.map(([k, l, c]) => { const list = rows.filter(r => col(r.status) === k); return <div key={k} className="kanban-col"><div className="kanban-h" style={{ borderTopColor: c }}><b>{l}</b><span className="muted">{list.length}</span></div>{list.map(r => <TaskCard key={r.id} t={r} onOpen={() => setOpen(r.id)} />)}{!list.length && <div className="empty small">—</div>}</div>; })}</div>}
    {tab === 'list' && <div className="card"><DataTable rows={rows} exportName="tasks" onRow={r => setOpen(r.id)} cols={[{ key: 'title', label: 'Task', render: r => <div><b>{r.is_private && <I.Lock size={11} />} {r.title}</b><div className="small muted">{r.site ?? ''}{r.check_total ? ` · ✓ ${r.check_done}/${r.check_total}` : ''}</div></div> },
      { key: 'assignee', label: 'करने वाला', render: r => <Person name={r.assignee} sub={r.employee_code} photo={r.assignee_photo} /> }, { key: 'follow_up_name', label: 'Follow-up' }, { key: 'priority', label: 'Priority', render: r => <span style={{ color: PRI[r.priority], fontWeight: 600 }}>{r.priority}</span> },
      { key: 'due_date', label: 'Due', render: r => <span style={{ color: r.overdue ? 'var(--c-danger)' : undefined }}>{fmtDate(r.due_date)}</span> }, { key: 'status', label: 'Status', render: r => <Badge s={r.status} /> }, { key: 'rating', label: '★', render: r => r.rating ? '★'.repeat(r.rating) : '' }]} /></div>}
    {tab === 'calendar' && <Calendar rows={rows} onOpen={setOpen} />}
    {tab === 'dashboard' && dash.data && <>
      <div className="grid g4 mb"><Stat icon={<I.ListTodo size={20} />} label="बाकी (to do)" value={dash.data.open} /><Stat icon={<I.Timer size={20} />} label="चल रहे" value={dash.data.in_progress} /><Stat icon={<I.ClipboardCheck size={20} />} label="Check करने हैं" value={dash.data.submitted} color="var(--c-warning)" /><Stat icon={<I.AlarmClock size={20} />} label="देर से" value={dash.data.overdue} color="var(--c-danger)" sub={`आज due: ${dash.data.due_today}`} />
        <Stat icon={<I.CheckCircle2 size={20} />} label="इस महीने पूरे" value={dash.data.completed_month} color="var(--c-success)" /><Stat icon={<I.Star size={20} />} label="औसत rating" value={dash.data.avg_rating ?? '—'} color="#E0A100" /><Stat icon={<I.IndianRupee size={20} />} label="ख़र्च / budget" value={inr(dash.data.spent)} sub={`Budget ${inr(dash.data.budget)}`} /></div>
      <div className="card"><div className="card-h"><h3>व्यक्ति के हिसाब से</h3></div><DataTable rows={dash.data.people} search={false} cols={[{ key: 'name', label: 'व्यक्ति', render: r => <Person name={r.name} photo={r.photo_file_id} /> }, { key: 'pending', label: 'बाकी', num: true }, { key: 'overdue', label: 'देर से', num: true, render: r => <b style={{ color: r.overdue ? 'var(--c-danger)' : undefined }}>{r.overdue}</b> }, { key: 'done', label: 'पूरे', num: true }, { key: 'on_time', label: 'समय पर', num: true, render: r => r.done ? `${Math.round(r.on_time / r.done * 100)}%` : '—' }, { key: 'rating', label: 'Rating', render: r => r.rating ? `${r.rating} ★` : '—' }, { key: 'minutes', label: 'समय', render: r => hm(r.minutes) }]} /></div></>}
    {tab === 'recurring' && <div className="card"><DataTable rows={rec.data} onRow={r => setOpen(r.id)} empty="कोई बार-बार वाला task नहीं" cols={[{ key: 'title', label: 'Task', render: r => <b>{r.title}</b> }, { key: 'assignee', label: 'किसको' }, { key: 'recurrence', label: 'कब', render: r => ({ daily: 'रोज़', weekly: 'हर हफ़्ते', monthly: 'हर महीने' } as any)[r.recurrence?.every] }, { key: 'next_run', label: 'अगली बार', render: r => fmtDate(r.next_run) }, { key: 'x', label: '', render: r => r.status !== 'cancelled' && <button className="btn sm" onClick={async e => { e.stopPropagation(); if (!confirm('इसे बंद करें?')) return; await post(`/tasks/${r.id}/decide`, { decision: 'cancel' }); toast('बंद किया'); rec.reload(); }}>बंद करें</button> }]} /></div>}
    {tab === 'templates' && <div className="card"><div className="card-h"><h3>Task templates</h3>{can('tasks.manage') && <button className="btn sm primary right" onClick={async () => { const title = prompt('Template का नाम'); if (!title) return; const steps = (prompt('Steps (comma से अलग करें)') ?? '').split(',').map(s => s.trim()).filter(Boolean); await post('/task-templates', { title, checklist: steps }); tpl.reload(); }}><I.Plus size={13} />Template</button>}</div>
      <DataTable rows={tpl.data} search={false} cols={[{ key: 'title', label: 'Template', render: r => <b>{r.title}</b> }, { key: 'checklist', label: 'Steps', render: r => <span className="small">{(r.checklist ?? []).join(' · ')}</span> }, { key: 'require_photo', label: 'Photo', render: r => r.require_photo ? '✓' : '' }, { key: 'require_at_site', label: 'Site', render: r => r.require_at_site ? '✓' : '' }, { key: 'x', label: '', render: r => can('tasks.manage') && <button className="btn sm ghost" onClick={async () => { await post(`/task-templates/${r.id}/delete`); tpl.reload(); }}><I.Trash2 size={13} /></button> }]} /></div>}
    {tab === 'logs' && <div className="card"><DataTable rows={w.data} exportName="work-logs" cols={[{ key: 'log_date', label: 'Date', render: r => fmtDate(r.log_date) }, { key: 'employee_name', label: 'Employee', render: r => <Person name={r.employee_name} sub={r.employee_code} /> }, { key: 'activity_type', label: 'Activity', render: r => <Badge c="b-navy" s={r.activity_type} /> }, { key: 'title', label: 'Work done', render: r => <div><b>{r.title}</b><div className="small muted">{r.description}</div>{r.achievements && <div className="small" style={{ color: 'var(--c-success)' }}>✓ {r.achievements}</div>}{r.review_note && <div className="small muted">Review: {r.review_note}</div>}</div> }, { key: 'project', label: 'Project / site', render: r => <span className="small">{r.project}{r.site ? ` / ${r.site}` : ''}</span> }, { key: 'hours', label: 'Hours', num: true }, { key: 'km_travelled', label: 'Km', num: true },
      { key: 'status', label: '', render: r => r.status === 'reviewed' ? <span><Badge s="reviewed" /> {r.rating ? '★'.repeat(r.rating) : ''}</span> : <button className="btn sm" onClick={async () => { const rating = Number(prompt('Rating 1–5 (खाली छोड़ सकते हैं)') || 0) || undefined; const review_note = prompt('Note (optional)') || undefined; await post(`/worklogs/${r.id}/review`, { rating, review_note }); w.reload(); }}>Review</button> }]} /></div>}
    {tab === 'appraisals' && <ResourceTable resource="appraisals" title="Appraisal" writePerm={['hr.lifecycle', 'tasks.manage']} defaults={{ status: 'draft' }} cols={[{ key: 'employee_name', label: 'Employee', render: r => <Person name={r.employee_name} sub={r.employee_code} /> }, { key: 'period', label: 'Period' }, { key: 'rating', label: 'Rating', render: r => r.rating != null ? '★'.repeat(Math.round(r.rating)) + ` ${r.rating}` : '—' }, { key: 'strengths', label: 'Strengths' }, { key: 'status', label: 'Status', render: r => <Badge s={r.status} /> }]}
      fields={[{ name: 'employee_id', label: 'Employee', type: 'select', source: '/employees', sourceLabel: e => e.full_name, required: true }, { name: 'period', label: 'Period (e.g. FY2026-H1)', required: true }, { name: 'rating', label: 'Rating (0–5)', type: 'number', step: '0.5' }, { name: 'status', label: 'Status', type: 'select', options: [['draft', 'Draft'], ['shared', 'Shared with employee'], ['acknowledged', 'Acknowledged']] }, { name: 'strengths', label: 'Strengths', type: 'textarea' }, { name: 'improvements', label: 'Areas to improve', type: 'textarea' }]} />}
    {tab === 'trainings' && <ResourceTable resource="trainings" title="Training" writePerm={['hr.lifecycle']} cols={[{ key: 'title', label: 'Training', render: r => <b>{r.title}</b> }, { key: 'trainer', label: 'Trainer' }, { key: 'training_date', label: 'Date', render: r => fmtDate(r.training_date) }, { key: 'description', label: 'Details' }]} fields={[{ name: 'title', label: 'Title', required: true }, { name: 'trainer', label: 'Trainer' }, { name: 'training_date', label: 'Date', type: 'date' }, { name: 'description', label: 'Description', type: 'textarea' }]} />}
    {n && <NewTask onClose={() => setN(false)} onSaved={() => { setN(false); reload(); }} />}
    {open && <TaskView id={open} onClose={() => setOpen(null)} onChanged={reload} />}
  </>;
}
export default function Page() { return <AdminPage><Tasks /></AdminPage>; }
