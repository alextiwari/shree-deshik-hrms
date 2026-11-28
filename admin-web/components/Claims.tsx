'use client';
import React, { useState } from 'react';
import { Paperclip, Plus, Trash2, Upload, AlertTriangle } from 'lucide-react';
import { Modal, Drawer, KV, Table, Badge, toast } from './ui';
import { Status } from './status';
import { api, can, download, fmtD, fmtDT, inr, prevMonth, session, thisMonth, todayIST } from '@/lib/api';
import { act, useLoad } from '@/lib/hooks';

/** Create / edit an expense claim (employee). Items in km / trips are priced from the category rate. */
export function ClaimForm({ claim, onClose, onSaved }: { claim?: any; onClose: () => void; onSaved: (c: any) => void }) {
  const [cats] = useLoad<any[]>('/expenses/categories'); const [projects] = useLoad<any[]>('/projects');
  const [logs] = useLoad<any[]>('/work-logs?mine=true');
  const [c, setC] = useState<any>(() => claim ? { title: claim.title, projectId: claim.project_id || '', items: claim.items.map((i: any) => ({ expenseDate: i.expense_date, categoryId: i.category_id, description: i.description, purpose: i.purpose || '', quantity: i.quantity ?? '', amount: i.unit === 'amount' ? i.amount : '', workLogId: i.work_log_id || '' })) }
    : { title: '', projectId: '', items: [{ expenseDate: todayIST(), categoryId: '', description: '', amount: '', quantity: '' }] });
  const cat = (id: number) => (cats || []).find((x: any) => x.id === Number(id));
  const rate = (x: any) => Number(x?.rate ?? x?.allowance_rate ?? 0);
  const total = c.items.reduce((s: number, i: any) => { const k = cat(i.categoryId); return s + (k?.unit === 'amount' || !k ? Number(i.amount) || 0 : (Number(i.quantity) || 0) * rate(k)); }, 0);
  const up = (i: number, k: string, v: any) => setC({ ...c, items: c.items.map((x: any, j: number) => (j === i ? { ...x, [k]: v } : x)) });
  async function save() {
    const body = { title: c.title, projectId: c.projectId || undefined, items: c.items.map((i: any) => { const k = cat(i.categoryId);
      return { expenseDate: i.expenseDate, categoryId: Number(i.categoryId), description: i.description, purpose: i.purpose || undefined, workLogId: i.workLogId ? Number(i.workLogId) : undefined, projectId: c.projectId || undefined,
        ...(k?.unit === 'amount' ? { amount: Number(i.amount) } : { quantity: Number(i.quantity) }) }; }) };
    try { const r = claim ? await api(`/expenses/claims/${claim.id}`, { method: 'PUT', body }) : await api('/expenses/claims', { body }); toast('Saved as draft – add bills and submit'); onSaved(r); } catch (e: any) { toast(e.message, 'bad'); }
  }
  return (
    <Modal wide title={claim ? `Edit ${claim.claim_no || 'draft'}` : 'New expense claim'} onClose={onClose} footer={<><span className="muted">Total {inr(Math.round(total * 100) / 100)}</span><button className="btn primary" onClick={save}>Save draft</button></>}>
      <div className="form g2"><div className="field"><label className="lbl" htmlFor="ct">Title<span className="req">*</span></label><input id="ct" className="inp" value={c.title} onChange={(e) => setC({ ...c, title: e.target.value })} placeholder="e.g. Kim vendor visit" /></div>
        <div className="field"><label className="lbl" htmlFor="cp">Project</label><select id="cp" className="inp" value={c.projectId} onChange={(e) => setC({ ...c, projectId: e.target.value ? Number(e.target.value) : '' })}><option value="">—</option>{(projects || []).map((p: any) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></div></div>
      <div className="table-wrap mt"><table className="t"><thead><tr><th>Date</th><th>Category</th><th>Description</th><th>Qty / amount</th><th className="num">₹</th><th>Work log</th><th /></tr></thead><tbody>
        {c.items.map((i: any, n: number) => { const k = cat(i.categoryId); return (<tr key={n}>
          <td><input className="inp sm" type="date" max={todayIST()} value={i.expenseDate} onChange={(e) => up(n, 'expenseDate', e.target.value)} aria-label="Date" /></td>
          <td><select className="inp sm" value={i.categoryId} onChange={(e) => up(n, 'categoryId', e.target.value)} aria-label="Category"><option value="">Category…</option>{(cats || []).filter((x: any) => x.is_active).map((x: any) => <option key={x.id} value={x.id}>{x.name}</option>)}</select>
            {k?.requires_receipt && <div className="small muted">bill required</div>}</td>
          <td><input className="inp sm" value={i.description} onChange={(e) => up(n, 'description', e.target.value)} placeholder="What for" aria-label="Description" /></td>
          <td>{k && k.unit !== 'amount' ? <><input className="inp sm" type="number" min="0" step="0.1" value={i.quantity} onChange={(e) => up(n, 'quantity', e.target.value)} aria-label="Quantity" /> <span className="small muted">{k.unit} × ₹{rate(k)}</span></>
            : <input className="inp sm" type="number" min="0" step="0.01" value={i.amount} onChange={(e) => up(n, 'amount', e.target.value)} aria-label="Amount" />}</td>
          <td className="num">{inr(k && k.unit !== 'amount' ? (Number(i.quantity) || 0) * rate(k) : Number(i.amount) || 0)}</td>
          <td><select className="inp sm" value={i.workLogId} onChange={(e) => up(n, 'workLogId', e.target.value)} aria-label="Work log"><option value="">—</option>{(logs || []).slice(0, 40).map((l: any) => <option key={l.id} value={l.id}>{fmtD(l.log_date)} · {l.description.slice(0, 30)}</option>)}</select></td>
          <td><button className="icon-btn" onClick={() => setC({ ...c, items: c.items.filter((_: any, j: number) => j !== n) })} aria-label="Remove"><Trash2 size={15} /></button></td></tr>); })}
      </tbody></table></div>
      <button className="btn sm mt" onClick={() => setC({ ...c, items: [...c.items, { expenseDate: todayIST(), categoryId: '', description: '', amount: '', quantity: '' }] })}><Plus size={14} />Add line</button>
    </Modal>
  );
}

/** Claim details – shows the right actions for the employee, reviewer (HR / Accounts) and payer. */
export function ClaimDrawer({ id, onClose, onChanged }: { id: number; onClose: () => void; onChanged: () => void }) {
  const me = session()!.user;
  const [c, reload] = useLoad<any>(`/expenses/claims/${id}`, [id]);
  const [edit, setEdit] = useState(false); const [rv, setRv] = useState<any>(null); const [pay, setPay] = useState<any>(null); const [sch, setSch] = useState<any>(null); const [comment, setComment] = useState('');
  if (!c) return <Drawer title="Loading…" onClose={onClose} />;
  const owner = c.employee_id === me.employeeId; const ownerEdit = owner && ['draft', 'info_requested'].includes(c.status);
  const reviewer = !owner && can('expenses.review') && ['submitted', 'under_review'].includes(c.status);
  const payer = !owner && can('expenses.pay') && ['approved', 'payment_processing'].includes(c.status);
  const done = () => { reload(); onChanged(); };
  const post = (path: string, body: any, ok: string) => act(() => api(`/expenses/claims/${id}/${path}`, { body }), ok, toast, done);
  const upload = async (files: FileList | null, itemId?: number) => {
    if (!files?.length) return; const fd = new FormData(); Array.from(files).forEach((f) => fd.append('files', f)); if (itemId) fd.append('itemId', String(itemId));
    await act(() => api(`/expenses/claims/${id}/attachments`, { form: fd }), 'Bill uploaded', toast, done);
  };
  const live = c.attachments.filter((a: any) => !a.removed_at);
  return (
    <Drawer title={c.claim_no || 'Draft claim'} sub={`${c.full_name} (${c.code}) · ${c.title}`} onClose={onClose}>
      <div className="row mb"><Status s={c.status} />{c.pay_via === 'payroll' && <Badge tone="info">with salary {c.payroll_period}</Badge>}</div>
      <div className="kpis k4 tight"><div className="kpi"><b>{inr(c.submitted_amount)}</b><span className="small muted">Claimed</span></div><div className="kpi"><b>{inr(c.approved_amount)}</b><span className="small muted">Approved</span></div>
        <div className="kpi"><b>{inr(c.paid_amount)}</b><span className="small muted">Paid</span></div><div className="kpi"><b className={c.payable > 0 ? 'bad-t' : ''}>{inr(c.payable)}</b><span className="small muted">Payable</span></div></div>
      <KV cols={3} items={[['Project', c.project_name], ['Submitted', fmtDT(c.submitted_at)], ['Decided', c.decided_by_login ? `${c.decided_by_login} · ${fmtDT(c.decided_at)}` : '—']]} />
      {c.decision_comment && <p className="small">“{c.decision_comment}”</p>}
      {c.warnings.length > 0 && (can('expenses.review') || owner) && c.warnings.map((w: string) => <div key={w} className="alert warn"><AlertTriangle size={16} />{w}</div>)}
      <h3 className="mt">Expenses</h3>
      <Table search={false} rows={c.items} cols={[{ h: 'Date', text: (i: any) => fmtD(i.expense_date) }, { h: 'Category', key: 'category' },
        { h: 'Description', render: (i: any) => <>{i.description}{i.purpose && <div className="small muted">{i.purpose}</div>}{i.quantity && <div className="small muted">{i.quantity} {i.unit} × ₹{i.rate}</div>}</> },
        { h: 'Bills', render: (i: any) => <>{live.filter((a: any) => a.item_id === i.id).length || (i.requires_receipt ? <Badge tone="warn">needed</Badge> : '—')}
          {ownerEdit && <label className="icon-btn" title="Attach bill"><Upload size={14} /><input hidden type="file" multiple accept=".pdf,image/png,image/jpeg,image/webp" capture="environment" onChange={(e) => upload(e.target.files, i.id)} /></label>}</> },
        { h: 'Claimed', right: true, text: (i: any) => inr(i.amount) },
        { h: 'Approved', right: true, render: (i: any) => i.approved_amount == null ? '—' : <>{inr(i.approved_amount)}{i.adjust_reason && <div className="small bad-t">{i.adjust_reason}</div>}</> }]} />
      <h3 className="mt">Bills & receipts</h3>
      <div className="files">{c.attachments.map((a: any) => <button key={a.id} className={`file ${a.removed_at ? 'muted' : ''}`} onClick={() => download(`/expenses/attachments/${a.id}`, a.original_name).catch((e) => toast(e.message, 'bad'))}>
        <Paperclip size={16} /><span>{a.original_name}</span><span className="small muted">{Math.round(a.size_bytes / 1024)} KB · {a.uploaded_by_login}{a.removed_at ? ' · removed' : ''}</span>
        {ownerEdit && !a.removed_at && <span className="small bad-t" role="button" onClick={(e) => { e.stopPropagation(); act(() => api(`/expenses/attachments/${a.id}`, { method: 'DELETE' }), 'Removed', toast, done); }}>remove</span>}</button>)}
        {!c.attachments.length && <span className="muted small">No bills yet</span>}</div>
      {ownerEdit && <div className="row mt wrap"><label className="btn sm"><Upload size={14} />Add bills (camera / PDF)<input hidden type="file" multiple accept=".pdf,image/png,image/jpeg,image/webp" capture="environment" onChange={(e) => upload(e.target.files)} /></label>
        <button className="btn sm" onClick={() => setEdit(true)}>Edit lines</button><button className="btn primary sm" onClick={() => post('submit', {}, c.status === 'info_requested' ? 'Re-submitted' : 'Submitted for approval')}>Submit</button>
        <button className="btn sm" onClick={() => post('cancel', {}, 'Cancelled')}>Cancel claim</button></div>}
      {owner && c.status === 'submitted' && <button className="btn sm mt" onClick={() => post('cancel', {}, 'Cancelled')}>Withdraw claim</button>}
      {reviewer && <div className="decide mt"><label className="lbl" htmlFor="rc">Comment</label><textarea id="rc" className="inp" rows={2} value={comment} onChange={(e) => setComment(e.target.value)} />
        <div className="row mt wrap">{c.status === 'submitted' && <button className="btn sm" onClick={() => post('review', { action: 'start' }, 'Marked under review')}>Start review</button>}
          <button className="btn ok sm" onClick={() => setRv({ comment, items: Object.fromEntries(c.items.map((i: any) => [i.id, { amount: i.amount, reason: '' }])) })}>Approve…</button>
          <button className="btn sm" onClick={() => post('review', { action: 'request_info', comment }, 'Asked the employee for more information').then(() => setComment(''))}>Ask for information</button>
          <button className="btn bad sm" onClick={() => post('review', { action: 'reject', comment }, 'Rejected')}>Reject</button></div></div>}
      {payer && <div className="decide mt"><b>Payment</b> – {inr(c.payable)} payable
        <div className="row mt wrap">{c.pay_via !== 'payroll' && <button className="btn primary sm" onClick={() => setPay({ amount: c.payable, paidOn: todayIST(), method: 'bank_transfer', reference: '' })}>Record payment</button>}
          {Number(c.paid_amount) === 0 && <button className="btn sm" onClick={() => setSch({ payVia: c.pay_via === 'payroll' ? 'direct' : 'payroll', payrollPeriod: thisMonth() })}>{c.pay_via === 'payroll' ? 'Pay directly instead' : 'Pay with salary…'}</button>}</div></div>}
      {c.payments.length > 0 && <><h3 className="mt">Payments</h3><Table search={false} rows={c.payments} cols={[{ h: 'No.', key: 'payment_no' }, { h: 'Date', text: (p: any) => fmtD(p.paid_on) }, { h: 'Method', text: (p: any) => p.method.replace('_', ' ') }, { h: 'Reference', text: (p: any) => p.reference || '—' }, { h: 'By', key: 'paid_by_login' }, { h: 'Amount', right: true, text: (p: any) => inr(p.amount) }]} /></>}
      <h3 className="mt">History</h3>
      <ul className="chain">{c.events.map((e: any) => <li key={e.id} className={e.action === 'rejected' ? 'rejected' : e.action === 'info_requested' ? 'pending' : 'approved'}><b>{e.action.replace(/_/g, ' ')}</b> · {e.login} · <span className="small muted">{fmtDT(e.at)}</span>{e.comment && <div className="small">{e.comment}</div>}</li>)}</ul>
      {edit && <ClaimForm claim={c} onClose={() => setEdit(false)} onSaved={() => { setEdit(false); done(); }} />}
      {rv && <Modal wide title="Approve verified amounts" onClose={() => setRv(null)} footer={<button className="btn ok" onClick={async () => {
        const items = c.items.map((i: any) => ({ id: i.id, approvedAmount: Number(rv.items[i.id].amount), adjustReason: rv.items[i.id].reason || undefined }));
        if (await act(() => api(`/expenses/claims/${id}/review`, { body: { action: 'approve', comment: rv.comment || undefined, items } }), 'Approved – employee notified', toast, done)) { setRv(null); setComment(''); }
      }}>Approve {inr(c.items.reduce((s: number, i: any) => s + Number(rv.items[i.id].amount || 0), 0))}</button>}>
        <p className="small muted">Reduce a line only with a reason – the employee sees it.</p>
        <div className="table-wrap"><table className="t"><thead><tr><th>Line</th><th className="num">Claimed</th><th>Approve ₹</th><th>Reason if reduced</th></tr></thead><tbody>{c.items.map((i: any) => <tr key={i.id}><td>{i.description}<div className="small muted">{i.category} · {fmtD(i.expense_date)}</div></td><td className="num">{inr(i.amount)}</td>
          <td><input className="inp sm" type="number" min="0" max={i.amount} value={rv.items[i.id].amount} onChange={(e) => setRv({ ...rv, items: { ...rv.items, [i.id]: { ...rv.items[i.id], amount: e.target.value } } })} aria-label="Approved amount" /></td>
          <td><input className="inp sm" value={rv.items[i.id].reason} disabled={Number(rv.items[i.id].amount) >= Number(i.amount)} onChange={(e) => setRv({ ...rv, items: { ...rv.items, [i.id]: { ...rv.items[i.id], reason: e.target.value } } })} aria-label="Reason" /></td></tr>)}</tbody></table></div></Modal>}
      {pay && <Modal title="Record payment" onClose={() => setPay(null)} footer={<button className="btn primary" onClick={async () => { if (await act(() => api(`/expenses/claims/${id}/payments`, { body: { ...pay, amount: Number(pay.amount), reference: pay.reference || undefined } }), 'Payment recorded – employee notified', toast, done)) setPay(null); }}>Save payment</button>}>
        <div className="form g2">{[['amount', 'Amount ₹', 'number'], ['paidOn', 'Paid on', 'date']].map(([k, l, t]) => <div className="field" key={k}><label className="lbl" htmlFor={`p${k}`}>{l}</label><input id={`p${k}`} className="inp" type={t} value={pay[k]} onChange={(e) => setPay({ ...pay, [k]: e.target.value })} /></div>)}
          <div className="field"><label className="lbl" htmlFor="pm">Method</label><select id="pm" className="inp" value={pay.method} onChange={(e) => setPay({ ...pay, method: e.target.value })}>{[['bank_transfer', 'Bank transfer'], ['upi', 'UPI'], ['cheque', 'Cheque'], ['cash', 'Cash']].map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></div>
          <div className="field"><label className="lbl" htmlFor="pr">UTR / transaction / cheque no.</label><input id="pr" className="inp" value={pay.reference} onChange={(e) => setPay({ ...pay, reference: e.target.value })} /></div></div>
        <p className="small muted">The same reference can’t be recorded twice, and payments can’t exceed the approved amount.</p></Modal>}
      {sch && <Modal title="How will this claim be paid?" onClose={() => setSch(null)} footer={<button className="btn primary" onClick={async () => { if (await act(() => api(`/expenses/claims/${id}/schedule`, { body: sch }), 'Saved', toast, done)) setSch(null); }}>Save</button>}>
        <div className="form g1"><div className="field"><label className="lbl" htmlFor="sv">Pay</label><select id="sv" className="inp" value={sch.payVia} onChange={(e) => setSch({ ...sch, payVia: e.target.value })}><option value="direct">Directly (bank / UPI / cash)</option><option value="payroll">With salary of a month</option></select></div>
          {sch.payVia === 'payroll' && <div className="field"><label className="lbl" htmlFor="sp">Payroll month</label><select id="sp" className="inp" value={sch.payrollPeriod} onChange={(e) => setSch({ ...sch, payrollPeriod: e.target.value })}>{[prevMonth(), thisMonth()].map((p) => <option key={p}>{p}</option>)}</select></div>}</div>
        <p className="small muted">With salary: the amount appears as a separate “Reimbursement” line on the payslip and is marked paid when that payroll is locked – it can’t also be paid directly.</p></Modal>}
    </Drawer>
  );
}
