'use client';
import { useState } from 'react';
import * as I from 'lucide-react';
import { Badge, Modal, ErrorBox, useLoad, useToast } from './ui';
import { post, inr, fmtDate, fmtDT, fileUrl, today } from '@/lib/api';
import { useApp } from '@/lib/ctx';

export function ExpenseDetail({ id, onClose, onChanged }: { id: number; onClose: () => void; onChanged?: () => void }) {
  const { can } = useApp(); const toast = useToast(); const { data: x, reload } = useLoad<any>(`/expenses/${id}`);
  const [pay, setPay] = useState<any>(null); const [info, setInfo] = useState(''); const [err, setErr] = useState<any>(null);
  if (!x) return <Modal title="Expense claim" onClose={onClose}><div className="empty">Loading…</div></Modal>;
  const payable = Math.round(((x.approved_amount ?? 0) - x.paid_amount) * 100) / 100;
  const doPay = async () => { setErr(null); try { await post(`/expenses/${id}/payments`, { ...pay, amount: Number(pay.amount) }); toast('Payment recorded'); setPay(null); reload(); onChanged?.(); } catch (e) { setErr(e); } };
  return <Modal size="xl" title={<span className="row">{x.claim_no} <Badge s={x.status} /></span>} onClose={onClose}>
    <ErrorBox e={err} />
    <div className="grid" style={{ gridTemplateColumns: '1.1fr 1fr' }}>
      <div>
        <div className="grid g4 mb">{[['Submitted', x.submitted_amount], ['Approved', x.approved_amount], ['Paid', x.paid_amount], ['Payable', payable]].map(([l, v]) => <div key={l} className="card" style={{ padding: 12 }}><div className="small muted">{l}</div><b style={{ fontSize: 17 }}>{inr(v)}</b></div>)}</div>
        <dl className="dl"><dt>Employee</dt><dd>{x.employee_name} ({x.employee_code})</dd><dt>Category</dt><dd>{x.category}</dd><dt>Expense date</dt><dd>{fmtDate(x.expense_date)}</dd><dt>Project / site</dt><dd>{x.project ?? '—'} {x.site && `/ ${x.site}`}</dd><dt>Purpose</dt><dd>{x.purpose}</dd><dt>Description</dt><dd>{x.description ?? '—'}</dd><dt>Vendor</dt><dd>{x.vendor ?? '—'}</dd><dt>Settlement</dt><dd>{x.pay_via === 'payroll' ? 'Through payroll' : 'Direct payment'}</dd><dt>Submitted</dt><dd>{fmtDT(x.submitted_at)}</dd>{x.review_comment && <><dt>Reviewer note</dt><dd>{x.review_comment}</dd></>}</dl>
        <h3 className="mt mb">Approval trail</h3>{x.trail.map((s: any) => <div key={s.id} className="kv"><span><b>L{s.step_index + 1} {s.approver_kind.replace('_', ' ')}</b> <span className="muted small">{s.approver_email}</span>{s.comment && <div className="small muted">“{s.comment}”</div>}</span><span><Badge s={s.status} /></span></div>)}
        <h3 className="mt mb">Payments</h3>{x.payments.length ? x.payments.map((p: any) => <div key={p.id} className="kv"><span><b>{inr(p.amount)}</b> via {p.method.replace('_', ' ')} <span className="mono">{p.reference}</span><div className="small muted">{fmtDate(p.payment_date)} · {p.paid_by_email}</div></span></div>) : <div className="muted small">No payments yet</div>}
        <div className="row mt">
          {['approved', 'payment_processing'].includes(x.status) && x.pay_via === 'direct' && can('payments.record') && !pay && <button className="btn primary" onClick={() => setPay({ amount: payable, payment_date: today(), method: 'bank_transfer', reference: '' })}><I.Banknote size={15} />Record payment</button>}
          {['submitted', 'under_review'].includes(x.status) && can('expenses.review') && <><input className="btn" style={{ flex: 1 }} placeholder="What information is needed?" value={info} onChange={e => setInfo(e.target.value)} /><button className="btn" disabled={!info} onClick={async () => { await post(`/expenses/${id}/request-info`, { comment: info }); toast('Sent back to employee'); reload(); onChanged?.(); }}>Request info</button></>}
        </div>
        {pay && <div className="card card-b mt"><div className="form">
          <div className="fld"><label>Amount (max {inr(payable)})</label><input type="number" value={pay.amount} onChange={e => setPay({ ...pay, amount: e.target.value })} /></div>
          <div className="fld"><label>Payment date</label><input type="date" value={pay.payment_date} onChange={e => setPay({ ...pay, payment_date: e.target.value })} /></div>
          <div className="fld"><label>Method</label><select value={pay.method} onChange={e => setPay({ ...pay, method: e.target.value })}><option value="bank_transfer">Bank transfer</option><option value="upi">UPI</option><option value="cheque">Cheque</option><option value="cash">Cash</option></select></div>
          <div className="fld"><label>Transaction reference *</label><input value={pay.reference} onChange={e => setPay({ ...pay, reference: e.target.value })} placeholder="UTR / UPI ref / cheque no." /></div></div>
          <div className="note mt small">Duplicate references and amounts above the payable balance are rejected. A ledger entry is posted automatically.</div>
          <div className="row mt"><button className="btn" onClick={() => setPay(null)}>Cancel</button><button className="btn primary" onClick={doPay}>Confirm payment</button></div></div>}
      </div>
      <div><h3 className="mb">Original bills ({x.attachments.length})</h3>
        {x.attachments.map((a: any) => <div key={a.id} className="card mb" style={{ overflow: 'hidden' }}>{a.mime_type.startsWith('image') ? <img src={fileUrl(a.id)} alt="" style={{ width: '100%', maxHeight: 380, objectFit: 'contain', background: 'var(--c-surface-alt)' }} /> : <iframe src={fileUrl(a.id)} style={{ width: '100%', height: 380, border: 0 }} />}
          <div className="row card-b" style={{ padding: 10 }}><span className="small">{a.original_name} · {Math.round(a.size_bytes / 1024)} KB · {fmtDT(a.created_at)}</span><a className="btn sm right" href={fileUrl(a.id, true)}><I.Download size={13} />Original</a></div></div>)}
        {!x.attachments.length && <div className="empty card">No attachments</div>}</div>
    </div>
  </Modal>;
}
