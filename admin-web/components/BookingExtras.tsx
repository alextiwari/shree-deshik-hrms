'use client';
// Inside a booking: joint owners, document checklist, late-payment interest, add-ons, GST part.
// Payments page tabs: token / EOI register and TDS (Form 16B) register.
import { useState } from 'react';
import * as I from 'lucide-react';
import { api, fileUrl, fmtDate, inr, upload } from '@/lib/api';
import { Badge, ErrorBox, Modal, useLoad, useToast } from './ui';

const DOC_ST: Record<string, [string, string]> = { pending: ['Pending', 'b-amber'], received: ['Received', 'b-blue'], verified: ['Verified', 'b-green'], na: ['Not needed', 'plain'] };

export function BookingExtras({ id, active, canEdit, canMoney, onChanged }: { id: number; active: boolean; canEdit: boolean; canMoney: boolean; onChanged?: () => void }) {
  const O = useLoad<any[]>(`/crm/bookings/${id}/owners`); const D = useLoad<any>(`/crm/bookings/${id}/docs`); const IN = useLoad<any>(canMoney || canEdit ? `/crm/bookings/${id}/interest` : null);
  const G = useLoad<any>(`/crm/bookings/${id}/gst-split`); const toast = useToast(); const [o, setO] = useState<any>(null); const [ad, setAd] = useState<any>(null); const [err, setErr] = useState<any>(null);
  const run = async (fn: () => Promise<any>, msg: string) => { setErr(null); try { await fn(); toast(msg); O.reload(); D.reload(); IN.reload(); onChanged?.(); } catch (e) { setErr(e); } };
  return <div className="bx">
    <ErrorBox e={err} />
    <div className="bx-grid">
      <div className="card card-in"><div className="card-h"><I.Users size={15} /><h3>Joint owners</h3>{canEdit && active && <button className="btn sm right" onClick={() => setO({ name: '', relation: '', phone: '', share_pct: '' })}><I.Plus size={13} />Add</button>}</div>
        <div className="card-b">{(O.data ?? []).length ? (O.data ?? []).map(x => <div key={x.id} className="kv"><span><b>{x.name}</b>{x.relation ? ` · ${x.relation}` : ''}{x.phone ? ` · ${x.phone}` : ''}{x.share_pct ? ` · ${x.share_pct}%` : ''}</span>
          {canEdit && <button className="btn sm" onClick={() => run(() => api(`/crm/booking-owners/${x.id}`, { method: 'DELETE' }), 'Removed')}><I.X size={12} /></button>}</div>) : <div className="small muted">Only the main buyer.</div>}</div></div>
      <div className="card card-in"><div className="card-h"><I.FileCheck2 size={15} /><h3>Documents</h3><span className="right small muted">{D.data ? `${D.data.done}/${D.data.total}` : ''}</span></div>
        <div className="card-b bx-docs">{(D.data?.items ?? []).map((x: any) => { const st = DOC_ST[x.status] ?? DOC_ST.pending; return <div key={x.key} className="bx-doc">
          <span style={{ flex: 1 }}>{x.label}{x.file_name && <a className="small" style={{ marginLeft: 6 }} href={fileUrl(x.file_id)} target="_blank" rel="noreferrer">📎</a>}</span>
          {canEdit || canMoney ? <select value={x.status} onChange={e => run(() => api(`/crm/bookings/${id}/docs/${x.key}`, { method: 'PUT', body: { status: e.target.value } }), 'Saved')}>{Object.entries(DOC_ST).map(([k, [l]]) => <option key={k} value={k}>{l}</option>)}</select> : <Badge c={st[1]}>{st[0]}</Badge>}
          {(canEdit || canMoney) && <label className="btn sm" title="Upload"><I.Upload size={12} /><input type="file" hidden accept="image/*,application/pdf" onChange={e => { const f = e.target.files?.[0]; if (f) run(() => upload(`/crm/bookings/${id}/docs/${x.key}/file`, f, {}), 'Uploaded'); e.target.value = ''; }} /></label>}
        </div>; })}</div></div>
      {IN.data && <div className="card card-in"><div className="card-h"><I.Percent size={15} /><h3>Late payment interest</h3><span className="right small muted">{IN.data.rate.pct_pa}% a year after {IN.data.rate.grace_days} days</span></div>
        <div className="card-b">{IN.data.rows.length ? <>{IN.data.rows.map((r: any, i: number) => <div key={i} className="kv"><span>{r.stage} · due {fmtDate(r.due_date)} · {r.late_days} days late</span><b>{inr(r.interest)}</b></div>)}
          <div className="kv"><b>Total</b><b>{inr(IN.data.total)}</b></div>
          {canMoney && active && IN.data.total > 0 && <button className="btn sm mt" onClick={() => { if (confirm(`Add ₹${IN.data.total.toLocaleString('en-IN')} interest to this booking?`)) run(() => api(`/crm/bookings/${id}/interest/add`, { method: 'POST', body: { amount: IN.data.total } }), 'Interest added'); }}><I.Plus size={13} />Add to booking</button>}</>
          : <div className="small muted">No interest – nothing is late beyond the grace days.</div>}</div></div>}
      <div className="card card-in"><div className="card-h"><I.PackagePlus size={15} /><h3>Add-ons & GST</h3>{canEdit && active && <button className="btn sm right" onClick={() => setAd({ name: '', amount: '' })}><I.Plus size={13} />Add-on</button>}</div>
        <div className="card-b">{G.data && <><div className="kv"><span>GST in the total cost</span><b>{inr(G.data.gst_total)}</b></div><div className="kv"><span>GST part of money received (approx.)</span><b>{inr(G.data.gst_in_received)}</b></div><div className="small muted">{G.data.note}</div></>}
          <div className="small muted mt">Add-ons (parking, modular kitchen …) are added as charges in the payment schedule.</div></div></div>
    </div>
    {o && <Modal title="Add joint owner" onClose={() => setO(null)} footer={<><button className="btn" onClick={() => setO(null)}>Cancel</button><button className="btn primary" onClick={() => run(() => api(`/crm/bookings/${id}/owners`, { method: 'POST', body: { ...o, share_pct: o.share_pct ? Number(o.share_pct) : undefined } }).then(() => setO(null)), 'Added')}>Save</button></>}>
      <div className="form"><div className="fld"><label>Name *</label><input value={o.name} onChange={e => setO({ ...o, name: e.target.value })} /></div><div className="fld"><label>Relation</label><input value={o.relation} onChange={e => setO({ ...o, relation: e.target.value })} placeholder="Wife / Son / Partner" /></div>
        <div className="fld"><label>Mobile</label><input value={o.phone} onChange={e => setO({ ...o, phone: e.target.value })} /></div><div className="fld"><label>Share %</label><input type="number" value={o.share_pct} onChange={e => setO({ ...o, share_pct: e.target.value })} /></div></div></Modal>}
    {ad && <Modal title="Add-on" onClose={() => setAd(null)} footer={<><button className="btn" onClick={() => setAd(null)}>Cancel</button><button className="btn primary" onClick={() => run(() => api(`/crm/bookings/${id}/addons`, { method: 'POST', body: { name: ad.name, amount: Number(ad.amount) } }).then(() => setAd(null)), 'Add-on added')}>Save</button></>}>
      <div className="form"><div className="fld"><label>What *</label><input value={ad.name} onChange={e => setAd({ ...ad, name: e.target.value })} placeholder="Covered parking" /></div><div className="fld"><label>Amount ₹ *</label><input type="number" value={ad.amount} onChange={e => setAd({ ...ad, amount: e.target.value })} /></div></div></Modal>}
  </div>;
}

export function TokenRegister() {
  const L = useLoad<any[]>('/crm/tokens'); const toast = useToast(); const [n, setN] = useState<any>(null); const [cv, setCv] = useState<any>(null); const [err, setErr] = useState<any>(null);
  const today = new Date().toISOString().slice(0, 10);
  const save = async (fn: () => Promise<any>, msg: string) => { setErr(null); try { await fn(); toast(msg); setN(null); setCv(null); L.reload(); } catch (e) { setErr(e); } };
  return <div className="card"><div className="card-h"><I.Ticket size={16} /><h3>Token / EOI</h3><button className="btn sm primary right" onClick={() => setN({ name: '', phone: '', amount: '', mode: 'UPI', paid_on: today })}><I.Plus size={14} />New token</button></div>
    <div className="card-b"><p className="small muted" style={{ marginTop: 0 }}>Money taken before the booking is made. When the booking is made, "Add to booking" puts it in as a receipt with the same date and mode.</p><ErrorBox e={L.error} />
      <div className="tbl-wrap"><table className="tbl"><thead><tr><th>No.</th><th>Name</th><th>Project / unit</th><th>Date</th><th>Mode</th><th className="num">Amount</th><th>Status</th><th></th></tr></thead><tbody>
        {(L.data ?? []).map(t => <tr key={t.id}><td>{t.token_no}</td><td><b>{t.name}</b><div className="small muted">{t.phone}</div></td><td>{t.project ?? '—'} {t.unit ?? ''}</td><td>{fmtDate(t.paid_on)}</td><td>{t.mode}</td><td className="num">{inr(t.amount)}</td>
          <td><Badge c={t.status === 'open' ? 'b-amber' : t.status === 'converted' ? 'b-green' : 'plain'}>{t.status}</Badge>{t.booking_id && <div className="small muted">Booking #{t.booking_id}</div>}</td>
          <td style={{ whiteSpace: 'nowrap' }}>{t.status === 'open' && <><button className="btn sm primary" onClick={() => setCv({ t, booking_id: '' })}>Add to booking</button>
            <button className="btn sm" onClick={() => { const note = prompt('Refunded – note (how / when)?'); if (note) save(() => api(`/crm/tokens/${t.id}/close`, { method: 'POST', body: { status: 'refunded', note } }), 'Marked refunded'); }}>Refunded</button></>}</td></tr>)}
        {L.data && !L.data.length && <tr><td colSpan={8} className="muted">No token yet.</td></tr>}</tbody></table></div></div>
    {n && <Modal title="New token / EOI" onClose={() => setN(null)} footer={<><button className="btn" onClick={() => setN(null)}>Cancel</button><button className="btn primary" onClick={() => save(() => api('/crm/tokens', { method: 'POST', body: { ...n, amount: Number(n.amount) } }), 'Token saved')}>Save</button></>}>
      <ErrorBox e={err} /><div className="form">
        <div className="fld"><label>Name *</label><input value={n.name} onChange={e => setN({ ...n, name: e.target.value })} /></div><div className="fld"><label>Mobile *</label><input value={n.phone} onChange={e => setN({ ...n, phone: e.target.value })} /></div>
        <div className="fld"><label>Amount ₹ *</label><input type="number" value={n.amount} onChange={e => setN({ ...n, amount: e.target.value })} /></div>
        <div className="fld"><label>Mode *</label><select value={n.mode} onChange={e => setN({ ...n, mode: e.target.value })}>{['UPI', 'RTGS', 'NEFT', 'IMPS', 'Cheque', 'DD', 'Cash', 'Card'].map(m => <option key={m}>{m}</option>)}</select></div>
        <div className="fld"><label>UTR / cheque no.</label><input value={n.reference ?? ''} onChange={e => setN({ ...n, reference: e.target.value })} /></div><div className="fld"><label>Date *</label><input type="date" value={n.paid_on} onChange={e => setN({ ...n, paid_on: e.target.value })} /></div>
        <div className="fld"><label>Valid till</label><input type="date" value={n.valid_till ?? ''} onChange={e => setN({ ...n, valid_till: e.target.value })} /></div><div className="fld full"><label>Note (unit wanted, etc.)</label><input value={n.note ?? ''} onChange={e => setN({ ...n, note: e.target.value })} /></div></div></Modal>}
    {cv && <Modal title={`Add ${cv.t.token_no} to a booking`} onClose={() => setCv(null)} footer={<><button className="btn" onClick={() => setCv(null)}>Cancel</button><button className="btn primary" onClick={() => save(() => api(`/crm/tokens/${cv.t.id}/convert`, { method: 'POST', body: { booking_id: Number(cv.booking_id) } }), 'Added as a receipt')}>Add</button></>}>
      <ErrorBox e={err} /><div className="form"><div className="fld"><label>Booking no. (#) *</label><input type="number" value={cv.booking_id} onChange={e => setCv({ ...cv, booking_id: e.target.value })} /></div></div></Modal>}
  </div>;
}

export function TdsRegister() {
  const L = useLoad<any[]>('/crm/tds'); const [open, setOpen] = useState<number | null>(null); const R = useLoad<any[]>(open ? `/crm/tds/receipts?booking_id=${open}` : null, [open]); const toast = useToast();
  return <div className="card"><div className="card-h"><I.ReceiptIndianRupee size={16} /><h3>TDS 1% (property ₹50 lakh or more)</h3></div>
    <div className="card-b"><p className="small muted" style={{ marginTop: 0 }}>The buyer deducts 1% of each payment and deposits it with Form 26QB; we need Form 16B for each. Enter TDS money as a receipt with mode "TDS", then attach Form 16B here.</p>
      <div className="tbl-wrap"><table className="tbl"><thead><tr><th>Client</th><th className="num">Paid so far</th><th className="num">TDS expected (1%)</th><th className="num">TDS received</th><th className="num">Short</th><th>Form 16B</th><th></th></tr></thead><tbody>
        {(L.data ?? []).map(b => <tr key={b.id}><td><b>{b.buyer_name}</b><div className="small muted">{b.project} · {b.unit}</div></td><td className="num">{inr(b.paid)}</td><td className="num">{inr(b.expected_tds)}</td><td className="num">{inr(b.tds)}</td>
          <td className="num" style={{ color: b.short ? 'var(--c-danger)' : undefined }}>{inr(b.short)}</td><td>{b.missing_16b ? <Badge c="b-amber">{b.missing_16b} missing</Badge> : b.tds ? <Badge c="b-green">All in</Badge> : '—'}</td>
          <td><button className="btn sm" onClick={() => setOpen(open === b.id ? null : b.id)}>{open === b.id ? 'Close' : 'Form 16B'}</button></td></tr>)}
        {L.data && !L.data.length && <tr><td colSpan={7} className="muted">No booking of ₹50 lakh or more.</td></tr>}</tbody></table></div>
      {open && <div className="mt">{(R.data ?? []).map(r => <div key={r.id} className="kv"><span>{r.receipt_no} · {fmtDate(r.paid_on)} · {inr(r.amount)}{r.reference ? ` · ${r.reference}` : ''}</span>
        {r.form16b_file_id ? <a className="small" href={fileUrl(r.form16b_file_id)} target="_blank" rel="noreferrer">✓ Form 16B ({fmtDate(r.form16b_on)})</a>
          : <label className="btn sm"><I.Upload size={12} />Attach Form 16B<input type="file" hidden accept="application/pdf,image/*" onChange={async e => { const f = e.target.files?.[0]; if (!f) return; try { await upload(`/crm/receipts/${r.id}/form16b`, f, {}); toast('Saved'); R.reload(); L.reload(); } catch (x: any) { toast(x.message, true); } }} /></label>}</div>)}
        {R.data && !R.data.length && <div className="small muted">No receipt with mode TDS on this booking yet.</div>}</div>}
    </div></div>;
}
