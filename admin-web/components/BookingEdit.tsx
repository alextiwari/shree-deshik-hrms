'use client';
// Per-client payment plan (at booking and later), several payments at once, and the full booking edit with history.
import { useEffect, useMemo, useState } from 'react';
import * as I from 'lucide-react';
import { ErrorBox, Modal, useLoad, useToast } from './ui';
import { api, fmtDate, fmtDT, inr } from '@/lib/api';
import { useMeta } from './Crm';
import { PayDetails, useAccounts } from './Payments';

export type Stage = { stage: string; by: 'pct' | 'amount'; value: any; when: 'booking' | 'days' | 'date' | 'stage'; days?: any; due_date?: string };
const WHEN: Record<string, string> = { booking: 'At booking', days: 'Days after booking', date: 'On a date', stage: 'On construction stage' };
const r2 = (n: number) => Math.round(n * 100) / 100;
export const stageAmt = (s: Stage, net: number) => s.by === 'amount' ? Number(s.value) || 0 : r2(net * (Number(s.value) || 0) / 100);
export const toApi = (st: Stage[]) => st.map(s => ({ stage: s.stage, ...(s.by === 'amount' ? { amount: Number(s.value) || 0 } : { pct: Number(s.value) || 0 }), when: s.when, ...(s.when === 'days' ? { days: Number(s.days) || 0 } : {}), ...(s.when === 'date' ? { due_date: s.due_date } : {}) }));
export const fromPlan = (p: any): Stage[] => (p?.stages ?? []).map((s: any) => ({ stage: s.name, by: 'pct', value: s.pct, when: s.when === 'days' ? 'days' : s.when === 'booking' ? 'booking' : 'stage', days: s.days ?? 30 }));
export const fromSchedule = (rows: any[], bookedOn?: string): Stage[] => rows.filter(r => !r.is_charge).map(r => {
  const days = bookedOn && r.due_date ? Math.round((Date.parse(r.due_date) - Date.parse(String(bookedOn).slice(0, 10))) / 864e5) : 30;
  return { stage: r.stage, by: 'amount', value: r.amount, when: r.trigger === 'booking' ? 'booking' : r.trigger === 'stage' ? 'stage' : r.fixed_due || !bookedOn ? 'date' : 'days', days, due_date: r.due_date ?? '' }; });
const DEFAULT: Stage[] = [{ stage: 'Booking amount', by: 'pct', value: 10, when: 'booking' }, { stage: 'Agreement', by: 'pct', value: 20, when: 'days', days: 30 }, { stage: 'Possession', by: 'pct', value: 70, when: 'stage' }];

/** Instalments of one client – % or ₹, any due rule – with a live total against the deal value. */
export function StagesEditor({ net, value, onChange, plans }: { net: number; value: Stage[]; onChange: (s: Stage[]) => void; plans?: any[] }) {
  const set = (i: number, ch: Partial<Stage>) => onChange(value.map((s, j) => j === i ? { ...s, ...ch } : s));
  const tot = r2(value.reduce((a, s) => a + stageAmt(s, net), 0)); const left = r2(net - tot); const okTot = Math.abs(left) <= 1;
  return <div className="stg">
    <div className="row mb" style={{ gap: 6, flexWrap: 'wrap' }}>
      {plans && plans.length > 0 && <select style={{ width: 'auto' }} value="" onChange={e => { const p = plans.find(x => String(x.id) === e.target.value); if (p) onChange(fromPlan(p)); }}><option value="">Start from a plan…</option>{plans.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select>}
      <span className="right small">Deal value <b>{inr(net)}</b></span></div>
    <div className="tbl-wrap"><table className="tbl stg-t"><thead><tr><th>#</th><th>Instalment</th><th>% / ₹</th><th className="num">Amount</th><th>Due</th><th></th></tr></thead><tbody>
      {value.map((s, i) => <tr key={i}><td className="muted">{i + 1}</td>
        <td><input value={s.stage} onChange={e => set(i, { stage: e.target.value })} placeholder="Plinth" /></td>
        <td><div className="row" style={{ gap: 4 }}><input type="number" value={s.value} onChange={e => set(i, { value: e.target.value })} style={{ maxWidth: 110 }} />
          <div className="seg"><button type="button" className={s.by === 'pct' ? 'on' : ''} onClick={() => set(i, { by: 'pct', value: net ? r2(stageAmt(s, net) / net * 100) : s.value })}>%</button><button type="button" className={s.by === 'amount' ? 'on' : ''} onClick={() => set(i, { by: 'amount', value: stageAmt(s, net) })}>₹</button></div></div></td>
        <td className="num"><b>{inr(stageAmt(s, net))}</b></td>
        <td><div className="row" style={{ gap: 4 }}><select value={s.when} onChange={e => set(i, { when: e.target.value as any })} style={{ maxWidth: 170 }}>{Object.entries(WHEN).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
          {s.when === 'days' && <input type="number" value={s.days ?? 30} onChange={e => set(i, { days: e.target.value })} style={{ maxWidth: 70 }} title="days" />}
          {s.when === 'date' && <input type="date" value={s.due_date ?? ''} onChange={e => set(i, { due_date: e.target.value })} style={{ maxWidth: 150 }} />}</div></td>
        <td style={{ whiteSpace: 'nowrap' }}><button type="button" className="btn sm" title="Put the remaining amount here" onClick={() => set(i, { by: 'amount', value: r2(stageAmt(s, net) + left) })}><I.Equal size={12} /></button><button type="button" className="btn sm" onClick={() => onChange(value.filter((_, j) => j !== i))}><I.X size={12} /></button></td></tr>)}
    </tbody></table></div>
    <div className="row mt" style={{ gap: 8 }}><button type="button" className="btn sm" onClick={() => onChange([...value, { stage: '', by: 'amount', value: left > 0 ? left : 0, when: 'stage' }])}><I.Plus size={13} />Add instalment</button>
      <span className={`right small stg-tot ${okTot ? 'ok' : 'bad'}`}>{okTot ? <><I.CircleCheck size={14} /> Total {inr(tot)} = deal value</> : <><I.TriangleAlert size={14} /> Total {inr(tot)} · {left > 0 ? `${inr(left)} still to place` : `${inr(-left)} too much`}</>}</span></div>
  </div>;
}

export type Pay = { paid_on: string; amount: any; mode: string; reference?: string; [k: string]: any };
/** Several payments received – date, amount, mode, cheque / UTR. */
export function PaymentsEditor({ value, onChange, modes, maxDate }: { value: Pay[]; onChange: (p: Pay[]) => void; modes: string[]; maxDate?: string }) {
  const accs = useAccounts(); const set = (i: number, ch: Partial<Pay>) => onChange(value.map((s, j) => j === i ? { ...s, ...ch } : s));
  const tot = value.reduce((a, p) => a + (Number(p.amount) || 0), 0);
  return <div>{value.map((p, i) => <div key={i} className="row mb" style={{ gap: 6, flexWrap: 'wrap' }}>
      <input type="date" value={p.paid_on} max={maxDate} onChange={e => set(i, { paid_on: e.target.value })} style={{ maxWidth: 160 }} />
      <input type="number" placeholder="Amount ₹" value={p.amount} onChange={e => set(i, { amount: e.target.value })} style={{ maxWidth: 150 }} />
      <select value={p.mode} onChange={e => set(i, { mode: e.target.value })} style={{ maxWidth: 130 }}>{modes.map(x => <option key={x}>{x}</option>)}</select>
      <input placeholder="Cheque / UTR no." value={p.reference ?? ''} onChange={e => set(i, { reference: e.target.value })} style={{ maxWidth: 180 }} />
      <button type="button" className="btn sm" onClick={() => onChange(value.filter((_, j) => j !== i))}><I.X size={12} /></button>
      <div style={{ flexBasis: '100%' }}><PayDetails v={p} set={ch => set(i, ch)} mode={p.mode} accounts={accs.data ?? []} /></div></div>)}
    <div className="row" style={{ gap: 8 }}><button type="button" className="btn sm" onClick={() => onChange([...value, { paid_on: maxDate ?? new Date().toISOString().slice(0, 10), amount: '', mode: value[value.length - 1]?.mode ?? 'RTGS' }])}><I.Plus size={13} />Add payment</button>
      {value.length > 0 && <span className="right small">Total received <b>{inr(tot)}</b></span>}</div></div>;
}

/* ------------------------------------------------------------------ full edit of one booking */
const TABS: [string, string, any][] = [['details', 'Buyer & deal', I.UserRound], ['plan', 'Payment plan', I.CalendarClock], ['pay', 'Payments', I.Wallet], ['unit', 'Change unit', I.ArrowLeftRight], ['history', 'History', I.History]];
export function BookingEditor({ id, onClose, onChanged }: { id: number; onClose: () => void; onChanged?: () => void }) {
  const D = useLoad<any>(`/crm/bookings/${id}/edit-info`); const toast = useToast(); const [tab, setTab] = useState('details'); const [err, setErr] = useState<any>(null); const [reason, setReason] = useState(''); const [busy, setBusy] = useState(false);
  const meta = useMeta(); const d = D.data; const b = d?.booking;
  const [v, setV] = useState<any>({}); const [st, setSt] = useState<Stage[]>([]); const [planName, setPlanName] = useState(''); const [pays, setPays] = useState<Pay[]>([]); const [ed, setEd] = useState<any>(null); const [mv, setMv] = useState<any>({ project_id: '', unit_id: '', price: '' });
  const plans = useLoad<any[]>(b ? `/crm/plans?project_id=${b.project_id}` : null, [b?.project_id]);
  const units = useLoad<any[]>(mv.project_id ? `/crm/projects/${mv.project_id}/units` : null, [mv.project_id]);
  useEffect(() => { if (!b) return; setV({ buyer_name: b.buyer_name, phone: b.phone, email: b.email ?? '', buyer_address: b.buyer_address ?? '', booked_on: String(b.booked_on).slice(0, 10), price: b.price, discount: b.discount, agreement_value: b.agreement_value ?? '', partner_id: b.partner_id ?? '', owner_user_id: b.owner_user_id ?? '', loan_bank: b.loan_bank ?? '', loan_amount: b.loan_amount ?? '', loan_status: b.loan_status ?? '', note: b.note ?? '', agreement_date: b.agreement_date ? String(b.agreement_date).slice(0, 10) : '', registry_date: b.registry_date ? String(b.registry_date).slice(0, 10) : '', registry_no: b.registry_no ?? '' });
    setSt(fromSchedule(d.schedule, String(b.booked_on))); setPlanName(b.custom_plan ? b.plan : `Own plan – ${b.buyer_name}`); setMv((x: any) => ({ ...x, project_id: x.project_id || String(b.project_id) })); }, [d]);
  const net = useMemo(() => r2((Number(v.price) || 0) - (Number(v.discount) || 0)), [v.price, v.discount]);
  const done = (msg: string) => { toast(msg); setReason(''); setErr(null); D.reload(); onChanged?.(); };
  const run = async (f: () => Promise<any>, msg: string) => { setBusy(true); setErr(null); try { await f(); done(msg); } catch (e) { setErr(e); } finally { setBusy(false); } };
  if (!d) return <Modal title="Edit booking" onClose={onClose}><ErrorBox e={D.error} /><div className="empty">Loading…</div></Modal>;
  const R = d.rights; const m = meta.data;
  const need = <div className="fld full"><label>Reason for this change *</label><input value={reason} onChange={e => setReason(e.target.value)} placeholder="e.g. Client asked for 20:80 plan / wrong cheque date" /></div>;
  return <Modal size="lg" title={`Edit booking #${b.id} – ${b.buyer_name} · ${b.unit_label}`} onClose={onClose}>
    <div className="pcc-tabs" style={{ marginTop: 0 }}>{TABS.filter(([k]) => k !== 'unit' || R.transfer).map(([k, l, Ic]) => <button key={k} className={tab === k ? 'on' : ''} onClick={() => { setTab(k); setErr(null); }}><Ic size={15} />{l}</button>)}</div>
    <ErrorBox e={err} />
    {tab === 'details' && <><div className="form">
      {[['buyer_name', 'Buyer name', 'text'], ['phone', 'Mobile', 'text'], ['email', 'Email', 'text'], ['booked_on', 'Booking date', 'date']].map(([k, l, t]) => <div key={k} className="fld"><label>{l}</label><input type={t} value={v[k] ?? ''} onChange={e => setV({ ...v, [k]: e.target.value })} /></div>)}
      <div className="fld full"><label>Address</label><input value={v.buyer_address} onChange={e => setV({ ...v, buyer_address: e.target.value })} /></div>
      <div className="fld"><label>Agreement signed on</label><input type="date" value={v.agreement_date} onChange={e => setV({ ...v, agreement_date: e.target.value })} /></div>
      <div className="fld"><label>Registry / sale deed on</label><input type="date" value={v.registry_date} onChange={e => setV({ ...v, registry_date: e.target.value })} /></div>
      <div className="fld"><label>Registry no.</label><input value={v.registry_no} onChange={e => setV({ ...v, registry_no: e.target.value })} /></div>
      <div className="fld"><label>Price ₹</label><input type="number" disabled={!R.price} value={v.price} onChange={e => setV({ ...v, price: e.target.value })} /></div>
      <div className="fld"><label>Discount ₹</label><input type="number" disabled={!R.price} value={v.discount} onChange={e => setV({ ...v, discount: e.target.value })} /></div>
      <div className="fld"><label>Agreement value ₹ (registered)</label><input type="number" disabled={!R.price} value={v.agreement_value} onChange={e => setV({ ...v, agreement_value: e.target.value })} placeholder={String(net)} /></div>
      <div className="fld"><label>Deal value</label><div style={{ paddingTop: 8 }}><b>{inr(net)}</b>{net !== b.net && <span className="small muted"> (was {inr(b.net)} – instalments keep their share, charges are worked out again)</span>}</div></div>
      {m && <div className="fld"><label>Channel partner</label><select value={v.partner_id} onChange={e => setV({ ...v, partner_id: e.target.value })}><option value="">Direct</option>{m.partners.map((p: any) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></div>}
      {m && R.owner && <div className="fld"><label>Sales person</label><select value={v.owner_user_id} onChange={e => setV({ ...v, owner_user_id: e.target.value })}><option value="">—</option>{(m.staff ?? []).map((x: any) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></div>}
      {R.loan && <><div className="fld"><label>Home-loan bank</label><input value={v.loan_bank} onChange={e => setV({ ...v, loan_bank: e.target.value })} /></div><div className="fld"><label>Loan amount ₹</label><input type="number" value={v.loan_amount} onChange={e => setV({ ...v, loan_amount: e.target.value })} /></div></>}
      <div className="fld full"><label>Note</label><textarea rows={2} value={v.note} onChange={e => setV({ ...v, note: e.target.value })} /></div>{need}</div>
      <button className="btn primary mt" disabled={busy} onClick={() => run(() => { const body: any = { reason }; const num = ['price', 'discount', 'agreement_value', 'loan_amount', 'partner_id', 'owner_user_id'];
        for (const [k, x] of Object.entries(v)) { if (!R.price && ['price', 'discount', 'agreement_value'].includes(k)) continue; if (!R.loan && ['loan_bank', 'loan_amount', 'loan_status'].includes(k)) continue; if (!R.owner && k === 'owner_user_id') continue;
          body[k] = x === '' ? null : num.includes(k) ? Number(x) : x; }
        if (!body.loan_status) delete body.loan_status; return api(`/crm/bookings/${id}/details`, { method: 'PUT', body }); }, 'Booking updated')}><I.Check size={15} />Save changes</button></>}
    {tab === 'plan' && <><StagesEditor net={b.net} value={st} onChange={setSt} plans={plans.data ?? []} />
      <div className="form mt"><div className="fld"><label>Plan name</label><input value={planName} onChange={e => setPlanName(e.target.value)} /></div>{need}</div>
      <p className="small muted">Only this client's instalments change. Receipts stay and are matched again to the new instalments; project charges stay as they are.</p>
      <button className="btn primary" disabled={busy} onClick={() => run(() => api(`/crm/bookings/${id}/plan`, { method: 'PUT', body: { stages: toApi(st), plan_name: planName, reason } }), 'Payment plan saved')}><I.Check size={15} />Save payment plan</button></>}
    {tab === 'pay' && <>
      <div className="tbl-wrap"><table className="tbl"><thead><tr><th>Receipt</th><th>Date</th><th>Mode</th><th>Ref.</th><th className="num">Amount</th><th></th></tr></thead><tbody>
        {d.receipts.map((r: any) => ed?.id === r.id ? <tr key={r.id}><td>{r.receipt_no}</td><td><input type="date" value={ed.paid_on} onChange={e => setEd({ ...ed, paid_on: e.target.value })} /></td>
          <td><select value={ed.mode} onChange={e => setEd({ ...ed, mode: e.target.value })}>{d.pay_modes.map((x: string) => <option key={x}>{x}</option>)}</select></td><td><input value={ed.reference ?? ''} onChange={e => setEd({ ...ed, reference: e.target.value })} /></td>
          <td className="num"><input type="number" value={ed.amount} onChange={e => setEd({ ...ed, amount: e.target.value })} style={{ maxWidth: 120 }} /></td>
          <td style={{ whiteSpace: 'nowrap' }}><button className="btn sm primary" disabled={busy} onClick={() => run(() => api(`/crm/receipts/${r.id}`, { method: 'PUT', body: { paid_on: ed.paid_on, mode: ed.mode, reference: ed.reference || null, amount: Number(ed.amount), reason } }).then(() => setEd(null)), 'Receipt corrected')}>Save</button><button className="btn sm" onClick={() => setEd(null)}>Cancel</button></td></tr>
          : <tr key={r.id}><td>{r.receipt_no}{r.edited_at && <span className="badge plain" style={{ marginLeft: 4 }}>edited</span>}</td><td>{fmtDate(r.paid_on)}</td><td>{r.mode}</td><td className="small">{r.reference ?? '—'}</td><td className="num"><b>{inr(r.amount)}</b></td>
            <td style={{ whiteSpace: 'nowrap' }}>{R.receipts && <><button className="btn sm" onClick={() => setEd({ id: r.id, paid_on: String(r.paid_on).slice(0, 10), mode: r.mode, reference: r.reference, amount: r.amount })}><I.Pencil size={12} /></button>
              <button className="btn sm" onClick={() => { if (reason.trim().length < 3) { setErr(new Error('Write the reason first (box below)')); return; } if (confirm(`Remove receipt ${r.receipt_no} of ${inr(r.amount)}?`)) run(() => api(`/crm/receipts/${r.id}/remove`, { method: 'POST', body: { reason } }), 'Receipt removed'); }}><I.Trash2 size={12} /></button></>}</td></tr>)}
        {!d.receipts.length && <tr><td colSpan={6} className="muted">No payment yet</td></tr>}
        <tr><td colSpan={4}><b>Total received</b></td><td className="num"><b>{inr(d.receipts.reduce((a: number, r: any) => a + r.amount, 0))}</b></td><td /></tr></tbody></table></div>
      <div className="form mt">{need}</div>
      <h3 className="mt">Add payments received</h3><PaymentsEditor value={pays} onChange={setPays} modes={d.pay_modes} maxDate={new Date().toISOString().slice(0, 10)} />
      {pays.length > 0 && <button className="btn primary mt" disabled={busy} onClick={() => run(() => api(`/crm/bookings/${id}/payments`, { method: 'POST', body: { payments: pays.map(p => ({ ...p, amount: Number(p.amount) })), reason: reason || undefined } }).then(() => setPays([])), 'Payments saved')}><I.Check size={15} />Save {pays.length} payment(s)</button>}</>}
    {tab === 'unit' && R.transfer && <><p className="muted small" style={{ marginTop: 0 }}>Move this booking to another unit (for example 2 BHK → 3 BHK). The old unit {b.unit_label} becomes available, receipts stay with the client, instalments keep their share of the new price and charges are worked out again.</p>
      <div className="form">{m && <div className="fld"><label>Project</label><select value={mv.project_id} onChange={e => setMv({ ...mv, project_id: e.target.value, unit_id: '' })}>{m.projects.map((p: any) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></div>}
        <div className="fld"><label>New unit</label><select value={mv.unit_id} onChange={e => { const x = units.data?.find(u => String(u.id) === e.target.value); setMv({ ...mv, unit_id: e.target.value, price: x?.rate ?? '' }); }}><option value="">—</option>{(units.data ?? []).filter(x => ['available', 'hold'].includes(x.status)).map(x => <option key={x.id} value={x.id}>{x.label} · {x.config ?? ''} · {x.rate ? inr(x.rate) : 'no price'}</option>)}</select></div>
        {R.price && <div className="fld"><label>New price ₹</label><input type="number" value={mv.price} onChange={e => setMv({ ...mv, price: e.target.value })} /></div>}{need}</div>
      <button className="btn primary mt" disabled={busy || !mv.unit_id} onClick={() => run(() => api(`/crm/bookings/${id}/transfer`, { method: 'POST', body: { unit_id: Number(mv.unit_id), ...(R.price && mv.price ? { price: Number(mv.price) } : {}), reason } }), 'Unit changed')}><I.ArrowLeftRight size={15} />Change unit</button></>}
    {tab === 'history' && <div className="tbl-wrap"><table className="tbl"><thead><tr><th>When</th><th>What</th><th>Reason</th><th>By</th></tr></thead><tbody>
      {d.history.map((h: any) => <tr key={h.id}><td className="small">{fmtDT(h.at)}</td><td>{h.summary}{h.old && h.new && h.kind === 'details' && <div className="small muted">{Object.keys(h.new).map(k => `${k.replace(/_/g, ' ')}: ${h.old[k] ?? '—'} → ${h.new[k] ?? '—'}`).join(' · ')}</div>}</td><td className="small">{h.reason ?? '—'}</td><td className="small">{h.by_name}</td></tr>)}
      {!d.history.length && <tr><td colSpan={4} className="muted">No changes yet.</td></tr>}</tbody></table></div>}
  </Modal>;
}
