'use client';
/** Issue #38 — HR policies: draft → send for approval → approved → active on its date; every version kept; who has read it. */
import { useState } from 'react';
import * as I from 'lucide-react';
import { Badge, ErrorBox, Modal, PageHead, Stat, Tabs, useLoad, useToast } from '@/components/ui';
import { download, fmtDate, fmtDT, post, put, upload } from '@/lib/api';
import { useApp } from '@/lib/ctx';

const CATS = ['general', 'conduct', 'attendance', 'leave', 'salary', 'hr', 'posh', 'safety', 'assets', 'expenses', 'insurance'];
const CAT_LABEL: Record<string, string> = { general: 'General', conduct: 'Conduct', attendance: 'Attendance', leave: 'Leave', salary: 'Salary', hr: 'HR', posh: 'POSH', safety: 'Safety', assets: 'Assets', expenses: 'Expenses', insurance: 'Insurance' };
const VS: Record<string, [string, string]> = { draft: ['b-gray', 'Draft'], submitted: ['b-blue', 'Waiting approval'], approved: ['b-amber', 'Approved – starts on date'], rejected: ['b-red', 'Sent back'], active: ['b-green', 'Active'], superseded: ['b-gray', 'Old version'] };

function Editor({ p, onClose, onSaved }: { p: any; onClose: () => void; onSaved: () => void }) {
  const toast = useToast(); const depts = useLoad<any[]>('/m/departments'); const sites = useLoad<any[]>('/m/sites');
  const base = p.versions?.[0] ?? {}; const [lang, setLang] = useState('en'); const [err, setErr] = useState<any>(null); const [busy, setBusy] = useState(false);
  const [v, setV] = useState<any>(() => ({ title: base.title ?? '', body: base.body ?? '', body_hi: base.body_hi ?? '', body_gu: base.body_gu ?? '', category: base.category ?? 'general', kind: base.kind ?? 'rule',
    audience: base.audience ?? 'all', department_ids: base.department_ids ?? [], site_ids: base.site_ids ?? [], restricted: !!base.restricted_perm, require_ack: base.require_ack ?? true, file_id: base.file_id ?? null,
    effective_date: base.status === 'draft' || base.status === 'rejected' ? (base.effective_date ?? '') : '', review_date: base.review_date ?? '', change_note: base.status === 'draft' || base.status === 'rejected' ? (base.change_note ?? '') : '' }));
  const set = (k: string, x: any) => setV((o: any) => ({ ...o, [k]: x }));
  const tog = (k: string, id: number) => set(k, v[k].includes(id) ? v[k].filter((x: number) => x !== id) : [...v[k], id]);
  const save = async () => {
    setErr(null); setBusy(true);
    try {
      const body: any = { ...v, restricted_perm: v.restricted ? 'payroll.run' : '', effective_date: v.effective_date || undefined, review_date: v.review_date || undefined, file_id: v.file_id || undefined, body_hi: v.body_hi || undefined, body_gu: v.body_gu || undefined, change_note: v.change_note || undefined };
      delete body.restricted;
      if (p.id) await put(`/hr-policies/${p.id}/draft`, body); else await post('/hr-policies', body);
      toast('Draft saved ✓'); onSaved(); onClose();
    } catch (e) { setErr(e); } finally { setBusy(false); }
  };
  const key = lang === 'en' ? 'body' : lang === 'hi' ? 'body_hi' : 'body_gu';
  return <Modal size="xl" title={p.id ? `Edit draft – ${p.title}` : 'New policy'} onClose={onClose} footer={<><span className="small muted">Saving keeps the live version unchanged until the new one is approved.</span><button className="btn primary" disabled={busy} onClick={save}><I.Save size={14} />Save draft</button></>}>
    <ErrorBox e={err} />
    <div className="form">
      <div className="fld full"><label>Title</label><input value={v.title} onChange={e => set('title', e.target.value)} /></div>
      <div className="fld"><label>Category</label><select value={v.category} onChange={e => set('category', e.target.value)}>{CATS.map(c => <option key={c} value={c}>{CAT_LABEL[c]}</option>)}</select></div>
      <div className="fld"><label>Type</label><select value={v.kind} onChange={e => set('kind', e.target.value)}><option value="rule">Rule</option><option value="safety">Safety</option><option value="training">Training</option></select></div>
      <div className="fld"><label>Effective date</label><input type="date" value={v.effective_date} onChange={e => set('effective_date', e.target.value)} /><div className="small muted">Empty = as soon as it is approved</div></div>
      <div className="fld"><label>Review date</label><input type="date" value={v.review_date} onChange={e => set('review_date', e.target.value)} /></div>
      <div className="fld full"><label>Applies to</label><Tabs tabs={[['all', 'Everyone'], ['department', 'Departments'], ['site', 'Sites']]} value={v.audience} onChange={x => set('audience', x)} />
        {v.audience === 'department' && <div className="row mt" style={{ flexWrap: 'wrap', gap: 10 }}>{depts.data?.map(d => <label key={d.id} className="row" style={{ gap: 6 }}><input type="checkbox" checked={v.department_ids.includes(d.id)} onChange={() => tog('department_ids', d.id)} />{d.name}</label>)}</div>}
        {v.audience === 'site' && <div className="row mt" style={{ flexWrap: 'wrap', gap: 10 }}>{sites.data?.map(d => <label key={d.id} className="row" style={{ gap: 6 }}><input type="checkbox" checked={v.site_ids.includes(d.id)} onChange={() => tog('site_ids', d.id)} />{d.name}</label>)}</div>}</div>
      <div className="fld full"><label className="row" style={{ gap: 6 }}><input type="checkbox" checked={v.require_ack} onChange={e => set('require_ack', e.target.checked)} />Employees must press “I have read it”</label>
        <label className="row" style={{ gap: 6 }}><input type="checkbox" checked={v.restricted} onChange={e => set('restricted', e.target.checked)} />Restricted: only HR and payroll can read it (for salary details)</label></div>
      <div className="fld full"><label>Policy text</label><Tabs tabs={[['en', 'English (required)'], ['hi', 'हिंदी'], ['gu', 'ગુજરાતી']]} value={lang} onChange={setLang} />
        <textarea data-notr="1" style={{ minHeight: 260, marginTop: 8 }} value={v[key]} onChange={e => set(key, e.target.value)} placeholder="Write the policy here. Have it checked by a lawyer / CA before sending it for approval." /></div>
      <div className="fld"><label>Policy PDF (optional)</label><input type="file" accept=".pdf" onChange={async e => { const f = e.target.files?.[0]; if (!f) return; try { const r = await upload('/hr-policies/upload', f); set('file_id', r.id); toast('PDF attached ✓'); } catch (x) { setErr(x); } }} />{v.file_id && <div className="small muted">PDF attached</div>}</div>
      <div className="fld"><label>What changed (for the approver)</label><input value={v.change_note} onChange={e => set('change_note', e.target.value)} /></div>
    </div>
    <div className="warn mt">Do not put real employee or customer details in a policy. Leave days, working hours, holidays, POSH, PF / ESI and other legal points must be checked by a qualified lawyer / CA before approval.</div>
  </Modal>;
}

function Detail({ id, onClose, onChanged }: { id: number; onClose: () => void; onChanged: () => void }) {
  const { can, me } = useApp(); const toast = useToast(); const p = useLoad<any>(`/hr-policies/${id}`, [id]); const acks = useLoad<any>(`/hr-policies/${id}/acks`, [id]);
  const [edit, setEdit] = useState(false); const [view, setView] = useState<any>(null); const [err, setErr] = useState<any>(null); const [tab, setTab] = useState('versions');
  const act = async (fn: () => Promise<any>, msg: string) => { setErr(null); try { await fn(); toast(msg); p.reload(); acks.reload(); onChanged(); } catch (e) { setErr(e); } };
  const x = p.data; if (!x) return <Modal title="Policy" onClose={onClose}><ErrorBox e={p.error} /></Modal>;
  const latest = x.versions[0]; const canEdit = can('hr.lifecycle') && !['submitted', 'approved'].includes(latest?.status);
  const pending = acks.data?.rows.filter((r: any) => !r.acked_at).length ?? 0;
  return <Modal size="xl" title={<span>{x.title} {x.is_active ? <Badge c="b-green">{`Active v${x.version}`}</Badge> : x.archived_at ? <Badge c="b-gray">Archived</Badge> : <Badge c="b-gray">Not active yet</Badge>}</span>} onClose={onClose}
    footer={<div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
      {canEdit && <button className="btn" onClick={() => setEdit(true)}><I.Pencil size={14} />{latest?.status === 'draft' || latest?.status === 'rejected' ? 'Edit draft' : 'Start new version'}</button>}
      {can('hr.lifecycle') && latest?.status === 'draft' && <button className="btn primary" onClick={() => act(() => post(`/hr-policies/${id}/submit`), 'Sent for approval ✓')}><I.Send size={14} />Send for approval</button>}
      {can('policies.approve') && latest?.status === 'submitted' && latest.submitted_by !== me?.user_id && <>
        <button className="btn" onClick={() => { const r = prompt('Why is it sent back?'); if (r) act(() => post(`/hr-policies/${id}/decide`, { decision: 'reject', reason: r }), 'Sent back'); }}><I.Undo2 size={14} />Send back</button>
        <button className="btn success" onClick={() => { if (confirm('Approve this version? Only approve after the legal / CA check.')) act(() => post(`/hr-policies/${id}/decide`, { decision: 'approve' }), 'Approved ✓'); }}><I.Check size={14} />Approve</button></>}
      {can('policies.approve') && (x.is_active ? <button className="btn" onClick={() => { if (confirm('Archive this policy? Employees will no longer see it.')) act(() => post(`/hr-policies/${id}/archive`, { archived: true }), 'Archived'); }}><I.Archive size={14} />Archive</button>
        : x.archived_at ? <button className="btn" onClick={() => act(() => post(`/hr-policies/${id}/archive`, { archived: false }), 'Active again ✓')}><I.ArchiveRestore size={14} />Bring back</button> : null)}
    </div>}>
    <ErrorBox e={err} />
    {latest?.status === 'rejected' && <div className="err mb">Sent back: {latest.reject_reason}</div>}
    {latest?.status === 'submitted' && latest.submitted_by === me?.user_id && <div className="note mb">You sent this version for approval – another approver must approve it.</div>}
    <Tabs tabs={[['versions', 'Versions'], ['acks', `Who has read it${acks.data ? ` (${acks.data.rows.length - pending}/${acks.data.rows.length})` : ''}`]]} value={tab} onChange={setTab} />
    {tab === 'versions' && <div className="tbl-wrap mt"><table className="tbl"><thead><tr><th>Version</th><th>Status</th><th>Effective</th><th>Change</th><th>By</th><th>Read</th><th></th></tr></thead><tbody>
      {x.versions.map((v: any) => <tr key={v.id}><td><b>v{v.version}</b></td><td><Badge c={VS[v.status][0]}>{VS[v.status][1]}</Badge></td><td>{v.effective_date ? fmtDate(v.effective_date) : v.activated_at ? fmtDate(v.activated_at) : '—'}</td>
        <td className="small">{v.change_note ?? ''}{v.reject_reason ? <div className="muted">Sent back: {v.reject_reason}</div> : null}</td>
        <td className="small">{v.created_by_email ?? '—'}{v.decided_by_email ? <div className="muted">{v.status === 'rejected' ? 'Sent back' : 'Approved'} by {v.decided_by_email} · {fmtDT(v.decided_at)}</div> : null}</td>
        <td>{v.acked}</td><td><button className="btn sm" onClick={() => setView(v)}><I.Eye size={13} />Read</button></td></tr>)}
    </tbody></table></div>}
    {tab === 'acks' && <><div className="row mt mb" style={{ gap: 6 }}>
      {can('hr.lifecycle') && x.is_active && x.require_ack && <button className="btn sm" disabled={!pending} onClick={() => act(async () => { const r = await post(`/hr-policies/${id}/remind`); toast(`Reminder sent to ${r.sent_to}`); }, 'Done')}><I.BellRing size={13} />Remind {pending} pending</button>}
      <button className="btn sm" onClick={() => download(`/hr-policies/${id}/acks?format=xlsx`)}><I.FileSpreadsheet size={13} />Excel</button></div>
      <div className="tbl-wrap"><table className="tbl"><thead><tr><th>Employee</th><th>Department</th><th>Site</th><th>Read on</th></tr></thead><tbody>
        {acks.data?.rows.map((r: any) => <tr key={r.id}><td><b>{r.name}</b> <span className="small muted">{r.employee_code}</span></td><td>{r.department ?? ''}</td><td>{r.site ?? ''}</td><td>{r.acked_at ? fmtDT(r.acked_at) : <Badge c="b-amber">Pending</Badge>}</td></tr>)}
        {acks.data && !acks.data.rows.length && <tr><td colSpan={4} className="muted">Not active, or nobody it applies to.</td></tr>}
      </tbody></table></div></>}
    {view && <Modal size="lg" title={`${view.title} · v${view.version}`} onClose={() => setView(null)}>
      {(['body', 'body_hi', 'body_gu'] as const).filter(k => view[k]).map(k => <div key={k} className="mb"><div className="small muted">{k === 'body' ? 'English' : k === 'body_hi' ? 'हिंदी' : 'ગુજરાતી'}</div><div data-notr="1" style={{ whiteSpace: 'pre-wrap' }}>{view[k]}</div></div>)}
      {!view.body && <div className="muted">No text yet.</div>}
    </Modal>}
    {edit && <Editor p={x} onClose={() => setEdit(false)} onSaved={() => { p.reload(); onChanged(); }} />}
  </Modal>;
}

export function HrPoliciesPage() {
  const { can } = useApp(); const l = useLoad<any[]>('/hr-policies'); const [open, setOpen] = useState<number | null>(null); const [neu, setNeu] = useState(false); const [f, setF] = useState('all');
  const rows = (l.data ?? []).filter(r => f === 'all' || (f === 'active' ? r.is_active : f === 'waiting' ? r.latest_status === 'submitted' : f === 'draft' ? ['draft', 'rejected'].includes(r.latest_status) : !!r.archived_at));
  const n = (fn: (r: any) => boolean) => (l.data ?? []).filter(fn).length;
  return <>
    <PageHead title="HR policies" sub="Write → send for approval → approved → active. Every version is kept, so what each employee read is never lost.">
      {can('hr.lifecycle') && <button className="btn primary" onClick={() => setNeu(true)}><I.Plus size={14} />New policy</button>}</PageHead>
    <ErrorBox e={l.error} />
    <div className="grid g4 mb">
      <Stat icon={<I.BookCheck size={20} />} label="Active" value={n(r => r.is_active)} color="var(--c-success)" onClick={() => setF('active')} />
      <Stat icon={<I.Inbox size={20} />} label="Waiting approval" value={n(r => r.latest_status === 'submitted')} color="var(--c-primary)" onClick={() => setF('waiting')} />
      <Stat icon={<I.FilePen size={20} />} label="Drafts" value={n(r => ['draft', 'rejected'].includes(r.latest_status))} color="var(--c-warning)" onClick={() => setF('draft')} />
      <Stat icon={<I.Users size={20} />} label="Pending reads" value={(l.data ?? []).reduce((a, r) => a + (r.is_active && r.require_ack ? Math.max(0, r.applicable - r.acked) : 0), 0)} color="var(--c-danger)" onClick={() => setF('active')} />
    </div>
    <div className="card"><div className="card-b">
      <Tabs tabs={[['all', 'All'], ['active', 'Active'], ['waiting', 'Waiting approval'], ['draft', 'Drafts'], ['archived', 'Archived']]} value={f} onChange={setF} />
      <div className="tbl-wrap mt"><table className="tbl"><thead><tr><th>Policy</th><th>Category</th><th>Live</th><th>Latest</th><th>Read</th><th>Review</th></tr></thead><tbody>
        {rows.map(r => <tr key={r.id} style={{ cursor: 'pointer' }} onClick={() => setOpen(r.id)}><td><b>{r.title}</b>{r.restricted_perm && <span className="small muted"> · restricted</span>}{r.audience !== 'all' && <span className="small muted"> · {r.audience === 'department' ? 'some departments' : 'some sites'}</span>}</td>
          <td>{CAT_LABEL[r.category] ?? r.category}</td><td>{r.is_active ? <Badge c="b-green">{`v${r.active_version}`}</Badge> : r.archived_at ? <Badge c="b-gray">Archived</Badge> : '—'}</td>
          <td>{r.latest_status && <Badge c={VS[r.latest_status][0]}>{`v${r.latest_version} · ${VS[r.latest_status][1]}`}</Badge>}{r.latest_empty && <span className="small muted"> · no text yet</span>}</td>
          <td>{r.is_active && r.require_ack ? `${r.acked}/${r.applicable}` : '—'}</td><td>{r.review_date ? fmtDate(r.review_date) : '—'}</td></tr>)}
        {l.data && !rows.length && <tr><td colSpan={6} className="muted">Nothing here.</td></tr>}
      </tbody></table></div></div></div>
    {open && <Detail id={open} onClose={() => setOpen(null)} onChanged={l.reload} />}
    {neu && <Editor p={{}} onClose={() => setNeu(false)} onSaved={l.reload} />}
  </>;
}
