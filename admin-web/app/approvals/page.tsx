'use client';
import { useState } from 'react';
import * as I from 'lucide-react';
import { AdminPage } from '@/components/AdminPage';
import { Avatar, Badge, Modal, PageHead, Tabs, ErrorBox, useLoad, useToast } from '@/components/ui';
import { post, fmtDT, fmtDate, inr, fileUrl } from '@/lib/api';

const ICON: Record<string, any> = { leave: I.Plane, comp_off: I.CalendarPlus, expense: I.Receipt, attendance_correction: I.CalendarClock, policy_change: I.SlidersHorizontal };
function Decide({ t, onClose, onDone }: any) {
  const [comment, setComment] = useState(''); const [amount, setAmount] = useState<any>(t.summary?.approved_amount ?? t.summary?.amount ?? ''); const [err, setErr] = useState<any>(null);
  const go = async (decision: string) => { try { await post(`/approvals/${t.id}/decide`, { decision, comment: comment || undefined, approved_amount: t.request_type === 'expense' && decision === 'approve' && amount !== '' ? Number(amount) : undefined }); onDone(decision); } catch (e) { setErr(e); } };
  const s = t.summary ?? {};
  return <Modal title={t.title} onClose={onClose} size="lg" footer={<><button className="btn danger" onClick={() => go('reject')}><I.X size={15} />Reject</button><button className="btn success" onClick={() => go('approve')}><I.Check size={15} />Approve</button></>}>
    <ErrorBox e={err} />
    <div className="row mb"><Badge c="b-navy">{t.request_type.replace('_', ' ')}</Badge><Badge c="plain">Level {t.step_index + 1} · {t.approver_kind.replace('_', ' ')}</Badge><span className="muted small right">Received {fmtDT(t.created_at)}</span></div>
    {t.delegated && <div className="note mb">आप यह approval <b>{t.delegated_from}</b> की जगह कर रहे हैं (delegation)।</div>}
    {t.employee && <div className="card mb" style={{ padding: 12, display: 'flex', gap: 12, alignItems: 'center' }}><Avatar name={t.employee.name} photo={t.employee.photo_file_id} size="md" />
      <div style={{ flex: 1 }}><b>{t.employee.name}</b> <span className="muted small">{t.employee.employee_code} · {t.employee.designation ?? ''}{t.employee.site ? ' · ' + t.employee.site : ''}</span>
        <div className="small mt">इस महीने हाज़िरी: <b>{t.employee.present_this_month}</b> दिन · late: <b style={{ color: t.employee.late_this_month ? 'var(--c-warning)' : undefined }}>{t.employee.late_this_month}</b> · इस साल छुट्टी: <b>{Number(t.employee.leave_days_year)}</b> दिन</div></div>
      {t.employee.phone && <a className="btn sm" href={`tel:${t.employee.phone}`}><I.Phone size={13} />Call</a>}</div>}
    <dl className="dl">{Object.entries(s).filter(([k]) => !['attachments', 'rules', 'attachment_file_id'].includes(k)).flatMap(([k, v]) => [<dt key={k + 'k'}>{k.replace(/_/g, ' ')}</dt>, <dd key={k}>{k.includes('amount') ? inr(v) : String(v ?? '—')}</dd>])}</dl>
    {s.rules && <pre className="mono card card-b mt" style={{ whiteSpace: 'pre-wrap', maxHeight: 240, overflow: 'auto' }}>{JSON.stringify(s.rules, null, 2)}</pre>}
    {s.attachments?.length > 0 && <><h3 className="mt mb">Bills / receipts</h3><div className="row wrap">{s.attachments.map((a: any) => <a key={a.id} href={fileUrl(a.id)} target="_blank" className="card" style={{ padding: 6 }}>{a.mime_type.startsWith('image') ? <img src={fileUrl(a.id)} alt="" style={{ width: 140, height: 180, objectFit: 'cover', borderRadius: 8 }} /> : <div className="empty"><I.FileText />PDF</div>}<div className="small" style={{ padding: 4 }}>{a.original_name}</div></a>)}</div></>}
    {s.attachment_file_id && <a className="btn sm mt" href={fileUrl(s.attachment_file_id)} target="_blank"><I.Paperclip size={13} />View attachment</a>}
    {t.request_type === 'expense' && <div className="fld mt"><label>Verified / approved amount (₹)</label><input type="number" value={amount} onChange={e => setAmount(e.target.value)} /><div className="hint">May be lower than the submitted amount; the difference is recorded.</div></div>}
    <div className="fld mt"><label>Comment {`(required to reject)`}</label><textarea value={comment} onChange={e => setComment(e.target.value)} placeholder="Shared with the employee in their decision notification" /></div>
    <div className="note mt">Notifications alone never approve anything — only this decision changes the request. The employee is notified automatically.</div>
  </Modal>;
}
function Approvals() {
  const toast = useToast(); const [status, setStatus] = useState('pending');
  const { data, reload, loading } = useLoad<any[]>(`/approvals/inbox?status=${status}`, [status]); const [open, setOpen] = useState<any>(null);
  const [sel, setSel] = useState<number[]>([]); const [busy, setBusy] = useState(false);
  const bulk = async (decision: 'approve' | 'reject' | 'close', ids: number[] | 'all') => {
    let comment: string | undefined;
    if (decision === 'reject') { const c = prompt('Reason for rejecting (the employee sees it)'); if (!c) return; comment = c; }
    if (decision === 'close' && !confirm(`Remove ${ids === 'all' ? 'ALL waiting' : ids.length} approval(s)? The requests are closed (not approved) and the employees are told.`)) return;
    setBusy(true); try { const r = await post('/approvals/bulk', ids === 'all' ? { decision, all: true, comment } : { decision, ids, comment }); toast(`${r.done} ${decision === 'approve' ? 'approved' : decision === 'reject' ? 'rejected' : 'closed'}${r.failed.length ? ` · ${r.failed.length} could not: ${r.failed[0].error}` : ''}`, r.failed.length > 0); setSel([]); reload(); } catch (e: any) { toast(e.message, true); } finally { setBusy(false); } };
  return <>
    <PageHead title="My Approvals" sub="One approval system for leave, permissions, expenses, attendance corrections and policy changes — single, multi-level, sequential or parallel" />
    <Tabs tabs={[['pending', 'Waiting for me'], ['approved', 'Approved by me'], ['rejected', 'Rejected by me']]} value={status} onChange={setStatus} />
    {status === 'pending' && (data?.length ?? 0) > 0 && <div className="card mb"><div className="toolbar" style={{ flexWrap: 'wrap', gap: 8 }}>
      <label className="check"><input type="checkbox" checked={sel.length === data!.length} onChange={e => setSel(e.target.checked ? data!.map(t => t.id) : [])} /> Select all ({data!.length})</label>
      {sel.length > 0 && <><button className="btn success" disabled={busy} onClick={() => bulk('approve', sel)}><I.CheckCheck size={15} />Approve {sel.length}</button><button className="btn" disabled={busy} onClick={() => bulk('reject', sel)}><I.X size={15} />Reject {sel.length}</button><button className="btn danger" disabled={busy} onClick={() => bulk('close', sel)}><I.Trash2 size={15} />Remove {sel.length}</button></>}
      <span style={{ marginLeft: 'auto' }} /><button className="btn success" disabled={busy} onClick={() => confirm(`Approve all ${data!.length} waiting approvals?`) && bulk('approve', 'all')}><I.CheckCheck size={15} />Approve all</button><button className="btn danger" disabled={busy} onClick={() => bulk('close', 'all')}><I.Trash2 size={15} />Clear all</button></div></div>}
    {loading ? <div className="empty">Loading…</div> : !data?.length ? <div className="card empty"><I.CheckCircle2 size={34} style={{ color: 'var(--c-success)' }} /><div className="mt">Nothing here — you are all caught up.</div></div> :
      <div className="grid g2">{data.map(t => { const Ico = ICON[t.request_type] ?? I.Inbox; return <div key={t.id} className="card" style={{ cursor: status === 'pending' ? 'pointer' : 'default' }} onClick={() => status === 'pending' && setOpen(t)}>
        <div className="card-b row" style={{ alignItems: 'flex-start' }}><div className="stat" style={{ padding: 0 }}><div className="ic" style={{ background: 'var(--tint)', color: 'var(--c-primary)' }}><Ico size={19} /></div></div>
          <div style={{ flex: 1, minWidth: 0 }}><b>{t.title}</b><div className="small muted mt" style={{ marginTop: 4 }}>{t.summary?.reason ?? t.summary?.purpose ?? ''}</div>
            <div className="row wrap mt" style={{ marginTop: 8 }}><Badge c="b-navy">{t.request_type.replace('_', ' ')}</Badge><Badge c="plain">Level {t.step_index + 1}: {t.approver_kind.replace('_', ' ')}</Badge>{t.summary?.amount && <Badge c="b-orange">{inr(t.summary.amount)}</Badge>}{t.summary?.from && <Badge c="b-blue">{fmtDate(t.summary.from)}{t.summary.to !== t.summary.from ? ` → ${fmtDate(t.summary.to)}` : ''}</Badge>}{status !== 'pending' && <Badge s={t.status} />}</div></div>
          {status === 'pending' && <div className="col" style={{ display: 'flex', flexDirection: 'column', gap: 6, alignItems: 'flex-end' }} onClick={e => e.stopPropagation()}>
            <input type="checkbox" style={{ width: 18, height: 18 }} checked={sel.includes(t.id)} onChange={e => setSel(e.target.checked ? [...sel, t.id] : sel.filter(x => x !== t.id))} />
            <button className="btn success sm" disabled={busy} onClick={() => bulk('approve', [t.id])}><I.Check size={13} />Approve</button><button className="btn sm" onClick={() => setOpen(t)}>Review</button></div>}</div></div>; })}</div>}
    {open && <Decide t={open} onClose={() => setOpen(null)} onDone={(d: string) => { setOpen(null); toast(`Request ${d === 'approve' ? 'approved' : 'rejected'}`); reload(); }} />}
  </>;
}
export default function Page() { return <AdminPage><Approvals /></AdminPage>; }
