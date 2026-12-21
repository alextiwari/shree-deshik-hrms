'use client';
// Payment details, cheque register, receipt verification, bank statement matching, company bank accounts (+UPI),
// client page (all bookings of one person) and statement of account.
import { AllReceipts } from './BulkTools';
import { useEffect, useState } from 'react';
import * as I from 'lucide-react';
import QRCode from 'qrcode';
import { Badge, ErrorBox, Modal, PageHead, useLoad, useToast } from './ui';
import { api, apiBase, fmtDate, fmtDT, get, inr, upload } from '@/lib/api';
import { useApp } from '@/lib/ctx';
import { BookingModal } from './Crm';
import { TdsRegister, TokenRegister } from './BookingExtras';

export const PAYER: Record<string, string> = { buyer: 'Buyer', co_applicant: 'Co-applicant', bank_loan: 'Bank (home loan)', relative: 'Relative', company: 'Company', other: 'Other' };
export const CHQ: Record<string, [string, string]> = { pdc: ['Post-dated', 'b-blue'], in_hand: ['In hand', 'b-amber'], deposited: ['Deposited', 'b-orange'], cleared: ['Cleared', 'b-green'], bounced: ['Bounced', 'b-red'], failed: ['Failed', 'b-red'], returned: ['Returned', 'plain'], cancelled: ['Cancelled', 'plain'] };
const cr = (n: any) => { const x = Number(n || 0); return x >= 1e7 ? `₹${(x / 1e7).toFixed(2)} Cr` : x >= 1e5 ? `₹${(x / 1e5).toFixed(2)} L` : inr(x); };
export function useAccounts() { return useLoad<any[]>('/crm/company-accounts'); }

/** Who paid, from which bank (last 4 digits only), cheque / DD no. and date, into which company account, for which instalment, proof. */
export function PayDetails({ v, set, mode, accounts, open: open0 = false }: { v: any; set: (ch: any) => void; mode?: string; accounts?: any[]; open?: boolean }) {
  const [open, setOpen] = useState(open0); const toast = useToast(); const [busy, setBusy] = useState(false);
  const chq = mode === 'Cheque' || mode === 'DD';
  useEffect(() => { const d = (accounts ?? []).find(a => a.is_default); if (d && v.to_account_id === undefined) set({ to_account_id: d.id }); }, [accounts]); // eslint-disable-line
  const filled = ['payer_type', 'payer_name', 'payer_bank', 'payer_acc_last4', 'instrument_no', 'to_account_id', 'for_stage'].filter(k => v[k]).length + (v.file_ids?.length ?? 0);
  return <div className="pay-det">
    <button type="button" className="linkbtn small" onClick={() => setOpen(!open)}>{open ? <I.ChevronUp size={13} /> : <I.ChevronDown size={13} />} {open ? 'Hide details' : 'Full details – who paid, bank, cheque no., account, proof'}{!open && filled > 0 && <b> ({filled})</b>}</button>
    {open && <div className="pay-grid">
      <label>Paid by<select value={v.payer_type ?? ''} onChange={e => set({ payer_type: e.target.value || null })}><option value="">—</option>{Object.entries(PAYER).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
      <label>Name of payer<input value={v.payer_name ?? ''} onChange={e => set({ payer_name: e.target.value })} placeholder="If not the buyer" /></label>
      <label>Payer's bank<input value={v.payer_bank ?? ''} onChange={e => set({ payer_bank: e.target.value })} placeholder="e.g. SBI" /></label>
      <label>Branch<input value={v.payer_branch ?? ''} onChange={e => set({ payer_branch: e.target.value })} /></label>
      <label>A/c last 4 digits<input inputMode="numeric" maxLength={4} value={v.payer_acc_last4 ?? ''} onChange={e => set({ payer_acc_last4: e.target.value.replace(/\D/g, '').slice(0, 4) })} placeholder="e.g. 4821" /></label>
      {chq && <label>{mode} no.<input value={v.instrument_no ?? ''} onChange={e => set({ instrument_no: e.target.value })} /></label>}
      {chq && <label>{mode} date<input type="date" value={v.instrument_date ?? ''} onChange={e => set({ instrument_date: e.target.value })} /></label>}
      <label>Into our account<select value={v.to_account_id ?? ''} onChange={e => set({ to_account_id: e.target.value ? Number(e.target.value) : null })}><option value="">—</option>{(accounts ?? []).map(a => <option key={a.id} value={a.id}>{a.label}{a.last4 ? ` ··${a.last4}` : ''}</option>)}</select></label>
      <label>For instalment<input value={v.for_stage ?? ''} onChange={e => set({ for_stage: e.target.value })} placeholder="Booking amount" /></label>
      <label>Proof (photo / PDF)<span className="row" style={{ gap: 6 }}><input type="file" accept="image/*,application/pdf" disabled={busy} onChange={async e => { const f = e.target.files?.[0]; if (!f) return; setBusy(true); try { const r = await upload('/crm/payment-proof', f, {}); set({ file_ids: [...(v.file_ids ?? []), r.id] }); toast('Proof attached'); } catch (x: any) { toast(x.message, true); } finally { setBusy(false); e.target.value = ''; } }} style={{ maxWidth: 190 }} />{(v.file_ids ?? []).length > 0 && <span className="badge b-green">{v.file_ids.length} file</span>}</span></label>
    </div>}
    {mode === 'Cash' && <div className="small" style={{ color: 'var(--c-warning)' }}><I.TriangleAlert size={12} /> Cash of ₹2,00,000 or more from one person in a day is not allowed (Income-tax s.269ST).</div>}
  </div>;
}

/* ------------------------------------------------------------------ cheque register + verification + bank statement + accounts */
export function ChequeRegister() {
  const { can } = useApp(); const acc = can('crm.receipts'); const [tab, setTab] = useState('open');
  const T: [string, string, any][] = [...(acc ? [['all', 'All payments', I.ListChecks] as [string, string, any]] : []), ['open', 'Cheques in hand', I.Wallet], ['pdc', 'Post-dated', I.CalendarClock], ['bounced', 'Bounced & failed', I.CircleX], ['cleared', 'Cleared', I.CircleCheck], ['tokens', 'Token / EOI', I.Ticket], ...(acc ? [['verify', 'Receipts to verify', I.ShieldCheck], ['bank', 'Bank statement', I.FileSpreadsheet], ['tds', 'TDS 1% / Form 16B', I.ReceiptIndianRupee], ['accounts', 'Company accounts', I.Landmark]] as any : [])];
  return <><PageHead title="Payments & cheques" sub="Every cheque from the day it is received till it clears or bounces. Only cleared money counts as received." />
    <div className="pcc-tabs">{T.map(([k, l, Ic]) => <button key={k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}><Ic size={15} />{l}</button>)}</div>
    {['open', 'pdc', 'bounced', 'cleared'].includes(tab) && <ChequeList status={tab === 'open' ? 'in_hand,deposited' : tab === 'bounced' ? 'bounced,failed,returned' : tab} canAct={acc} />}
    {tab === 'all' && <AllReceipts />}{tab === 'tokens' && <TokenRegister />}{tab === 'tds' && <TdsRegister />}{tab === 'verify' && <Verify />}{tab === 'bank' && <BankMatch />}{tab === 'accounts' && <CompanyAccounts />}</>;
}
export function ChequeList({ status, bookingId, canAct, onChanged }: { status?: string; bookingId?: number; canAct: boolean; onChanged?: () => void }) {
  const q = new URLSearchParams(); if (status) q.set('status', status); if (bookingId) q.set('booking_id', String(bookingId));
  const L = useLoad<any[]>(`/crm/cheques?${q}`, [status, bookingId]); const toast = useToast(); const accs = useAccounts(); const [act, setAct] = useState<any>(null); const [err, setErr] = useState<any>(null);
  const today = new Date().toISOString().slice(0, 10); const rows = L.data ?? []; const tot = rows.reduce((a, x) => a + x.amount, 0);
  const run = async () => { setErr(null); try { await api(`/crm/cheques/${act.row.id}/${act.kind}`, { method: 'POST', body: act.v }); toast('Saved'); setAct(null); L.reload(); onChanged?.(); } catch (e) { setErr(e); } };
  return <div className="card"><div className="card-b">
    {!bookingId && <div className="row mb small muted" style={{ gap: 12 }}><span><b>{rows.length}</b> cheques</span><span>Total <b>{inr(tot)}</b></span>{status?.includes('in_hand') && <span>{rows.filter(x => x.status === 'in_hand').length} not deposited yet</span>}</div>}
    <ErrorBox e={L.error} />
    <div className="tbl-wrap"><table className="tbl"><thead><tr>{!bookingId && <th>Client</th>}<th>Type / no.</th><th>Cheque date</th><th>From bank</th><th className="num">Amount</th><th>Status</th><th>Into</th><th></th></tr></thead><tbody>
      {rows.map(x => { const s = CHQ[x.status] ?? [x.status, '']; const late = x.status === 'pdc' && x.instrument_date && String(x.instrument_date).slice(0, 10) <= today;
        return <tr key={x.id}>{!bookingId && <td><b>{x.buyer_name}</b><div className="small muted">{x.project} · {x.unit}</div></td>}
          <td>{x.kind.toUpperCase()} {x.instrument_no ?? ''}{x.for_stage && <div className="small muted">{x.for_stage}</div>}</td>
          <td>{x.instrument_date ? fmtDate(x.instrument_date) : '—'}{late && <div className="small" style={{ color: 'var(--c-warning)' }}>Deposit now</div>}</td>
          <td>{x.payer_bank ?? '—'}{x.payer_acc_last4 ? ` ··${x.payer_acc_last4}` : ''}{x.payer_name && <div className="small muted">{x.payer_name}</div>}</td>
          <td className="num"><b>{inr(x.amount)}</b></td>
          <td><Badge c={s[1]}>{s[0]}</Badge>{x.reason && <div className="small muted">{x.reason}</div>}{x.receipt_no && <div className="small muted">{x.receipt_no}</div>}{x.deposited_on && x.status === 'deposited' && <div className="small muted">on {fmtDate(x.deposited_on)}</div>}</td>
          <td className="small">{x.to_account ?? '—'}</td>
          <td style={{ whiteSpace: 'nowrap' }}>{canAct && <>{['pdc', 'in_hand', 'bounced'].includes(x.status) && <button className="btn sm" onClick={() => setAct({ row: x, kind: 'deposit', v: { deposited_on: today, to_account_id: x.to_account_id ?? '' } })}>Deposit</button>}
            {['in_hand', 'deposited'].includes(x.status) && <button className="btn sm primary" onClick={() => setAct({ row: x, kind: 'clear', v: { cleared_on: today } })}>Cleared</button>}
            {['in_hand', 'deposited', 'pdc'].includes(x.status) && <button className="btn sm" style={{ color: 'var(--c-danger)' }} onClick={() => setAct({ row: x, kind: 'bounce', v: { bounced_on: today, reason: '', charge: '' } })}>Bounced</button>}
            {['pdc', 'in_hand', 'bounced'].includes(x.status) && <button className="btn sm" onClick={() => setAct({ row: x, kind: 'cancel', v: { reason: '' } })}>{x.status === 'bounced' ? 'Returned' : 'Cancel'}</button>}</>}</td></tr>; })}
      {L.data && !rows.length && <tr><td colSpan={8} className="muted">Nothing here.</td></tr>}</tbody></table></div></div>
    {act && <Modal title={{ deposit: 'Deposit cheque', clear: 'Cheque cleared', bounce: 'Cheque bounced', cancel: act.row.status === 'bounced' ? 'Cheque returned to buyer' : 'Cancel cheque' }[act.kind as string]} onClose={() => setAct(null)} footer={<><button className="btn" onClick={() => setAct(null)}>Close</button><button className="btn primary" onClick={run}>Save</button></>}>
      <ErrorBox e={err} /><p className="small muted" style={{ marginTop: 0 }}>{act.row.kind.toUpperCase()} {act.row.instrument_no} · {inr(act.row.amount)} · {act.row.buyer_name ?? ''}</p><div className="form">
        {act.kind === 'deposit' && <><div className="fld"><label>Deposited on</label><input type="date" value={act.v.deposited_on} onChange={e => setAct({ ...act, v: { ...act.v, deposited_on: e.target.value } })} /></div>
          <div className="fld"><label>Into account</label><select value={act.v.to_account_id ?? ''} onChange={e => setAct({ ...act, v: { ...act.v, to_account_id: e.target.value ? Number(e.target.value) : null } })}><option value="">—</option>{(accs.data ?? []).map(a => <option key={a.id} value={a.id}>{a.label}</option>)}</select></div></>}
        {act.kind === 'clear' && <div className="fld"><label>Cleared on</label><input type="date" value={act.v.cleared_on} onChange={e => setAct({ ...act, v: { ...act.v, cleared_on: e.target.value } })} /><div className="hint">A receipt is made now and the money counts as received.</div></div>}
        {act.kind === 'bounce' && <><div className="fld"><label>Bounced on</label><input type="date" value={act.v.bounced_on} onChange={e => setAct({ ...act, v: { ...act.v, bounced_on: e.target.value } })} /></div>
          <div className="fld"><label>Bounce charge to buyer ₹</label><input type="number" value={act.v.charge} onChange={e => setAct({ ...act, v: { ...act.v, charge: e.target.value } })} placeholder="0" /></div></>}
        {['bounce', 'cancel'].includes(act.kind) && <div className="fld full"><label>Reason *</label><input value={act.v.reason} onChange={e => setAct({ ...act, v: { ...act.v, reason: e.target.value } })} placeholder={act.kind === 'bounce' ? 'Insufficient funds / signature mismatch' : 'Buyer asked'} /></div>}</div></Modal>}
  </div>;
}
function Verify() {
  const L = useLoad<any[]>('/crm/receipts/unverified'); const toast = useToast(); const [bounce, setBounce] = useState<any>(null); const [err, setErr] = useState<any>(null);
  return <div className="card"><div className="card-b"><p className="small muted" style={{ marginTop: 0 }}>Payments entered by sales staff wait here until Accounts sees the money in the bank. Faster: upload the bank statement in the next tab.</p>
    <div className="tbl-wrap"><table className="tbl"><thead><tr><th>Date</th><th>Client</th><th>Receipt</th><th>Mode / ref.</th><th>From</th><th className="num">Amount</th><th>Entered by</th><th></th></tr></thead><tbody>
      {(L.data ?? []).map(r => <tr key={r.id}><td>{fmtDate(r.paid_on)}</td><td><b>{r.buyer_name}</b><div className="small muted">{r.project} · {r.unit}</div></td><td>{r.receipt_no}</td><td>{r.mode}<div className="small muted">{r.instrument_no ?? r.reference ?? '—'}</div></td>
        <td className="small">{r.payer_bank ?? '—'}{r.payer_acc_last4 ? ` ··${r.payer_acc_last4}` : ''}</td><td className="num"><b>{inr(r.amount)}</b></td><td className="small">{r.by_name}</td>
        <td style={{ whiteSpace: 'nowrap' }}><button className="btn sm primary" onClick={async () => { try { await api(`/crm/receipts/${r.id}/verify`, { method: 'POST' }); toast('Verified'); L.reload(); } catch (e: any) { toast(e.message, true); } }}><I.Check size={13} />Seen in bank</button>
          <button className="btn sm" style={{ color: 'var(--c-danger)' }} onClick={() => setBounce({ r, reason: '', charge: '' })}>Not received</button></td></tr>)}
      {L.data && !L.data.length && <tr><td colSpan={8} className="muted">All receipts are verified.</td></tr>}</tbody></table></div></div>
    {bounce && <Modal title={`Not received – ${bounce.r.receipt_no}`} onClose={() => setBounce(null)} footer={<><button className="btn" onClick={() => setBounce(null)}>Close</button><button className="btn primary" style={{ background: 'var(--c-danger)' }} onClick={async () => { setErr(null); try { await api(`/crm/receipts/${bounce.r.id}/bounce`, { method: 'POST', body: { reason: bounce.reason, charge: Number(bounce.charge) || 0 } }); toast('Moved to bounced – no longer counted'); setBounce(null); L.reload(); } catch (e) { setErr(e); } }}>Mark bounced / returned</button></>}>
      <ErrorBox e={err} /><p className="small">The receipt is taken out of the money received and kept in Bounced & failed, with the full details.</p>
      <div className="form"><div className="fld full"><label>Reason *</label><input value={bounce.reason} onChange={e => setBounce({ ...bounce, reason: e.target.value })} placeholder="Cheque bounced / transfer returned" /></div><div className="fld"><label>Bounce charge ₹</label><input type="number" value={bounce.charge} onChange={e => setBounce({ ...bounce, charge: e.target.value })} /></div></div></Modal>}
  </div>;
}
function BankMatch() {
  const [file, setFile] = useState<File | null>(null); const [r, setR] = useState<any>(null); const [err, setErr] = useState<any>(null); const [busy, setBusy] = useState(false); const [unsure, setUnsure] = useState(false); const toast = useToast();
  const go = async (apply: boolean) => { if (!file) return; setBusy(true); setErr(null); try { const x = await upload('/crm/receipts/bank-match', file, { apply: apply ? 'true' : 'false', include_unsure: unsure ? 'true' : 'false' }); setR(x); if (apply) toast(`${x.rows.filter((y: any) => y.done).length} payments confirmed`); } catch (e) { setErr(e); } finally { setBusy(false); } };
  return <div className="card"><div className="card-b"><p className="small muted" style={{ marginTop: 0 }}>Download the statement from net banking as Excel and upload it. Each credit is matched by UTR / cheque no. and amount: matching receipts are verified, deposited cheques are cleared. Nothing changes until you press Confirm.</p>
    <ErrorBox e={err} /><div className="row" style={{ gap: 8, flexWrap: 'wrap' }}><input type="file" accept=".xlsx" onChange={e => { setFile(e.target.files?.[0] ?? null); setR(null); }} /><button className="btn" disabled={!file || busy} onClick={() => go(false)}><I.SearchCheck size={14} />Check</button>
      {r && <><label className="row small" style={{ gap: 6 }}><input type="checkbox" checked={unsure} onChange={e => setUnsure(e.target.checked)} style={{ width: 'auto' }} />Also confirm "same amount & date" matches</label><button className="btn primary" disabled={busy} onClick={() => go(true)}><I.Check size={14} />Confirm matches</button></>}</div>
    {r && <><div className="row small mt" style={{ gap: 12 }}><span><b>{r.credits}</b> credits in the statement</span><span><b>{r.matched}</b> matched</span></div>
      <div className="tbl-wrap mt"><table className="tbl"><thead><tr><th>Date</th><th>Narration</th><th className="num">Amount</th><th>Match</th></tr></thead><tbody>
        {r.rows.map((x: any) => <tr key={x.row}><td>{x.date ?? '—'}</td><td className="small" style={{ maxWidth: 380 }}>{x.text}</td><td className="num">{inr(x.amount)}</td>
          <td>{x.match ? <><Badge c={x.done ? 'b-green' : x.sure === false ? 'b-amber' : 'b-blue'}>{x.done ? 'Confirmed' : x.match === 'cheque' ? 'Cheque' : x.sure === false ? 'Same amount & date' : 'UTR matched'}</Badge> <span className="small">{x.ref} · {x.who}</span></> : <span className="small muted">{x.why}</span>}</td></tr>)}</tbody></table></div></>}
  </div></div>;
}
export function CompanyAccounts() {
  const L = useAccounts(); const P = useLoad<any[]>('/crm/all-projects'); const toast = useToast(); const [e, setE] = useState<any>(null); const [err, setErr] = useState<any>(null);
  return <div className="card"><div className="card-h"><I.Landmark size={16} /><h3>Company bank accounts</h3><button className="btn sm primary right" onClick={() => setE({ label: '', is_default: !(L.data ?? []).length })}><I.Plus size={14} />Add account</button></div>
    <div className="card-b"><p className="small muted" style={{ marginTop: 0 }}>Used for "into our account" on payments, for deposits and for the UPI QR on demand letters and statements. Only the last 4 digits of the account number are kept.</p>
      <div className="tbl-wrap"><table className="tbl"><thead><tr><th>Account</th><th>Bank</th><th>A/c</th><th>IFSC</th><th>UPI ID</th><th>Project</th><th></th></tr></thead><tbody>
        {(L.data ?? []).map(a => <tr key={a.id}><td><b>{a.label}</b>{a.is_default && <span className="badge b-green" style={{ marginLeft: 6 }}>Default</span>}</td><td>{a.bank ?? '—'}</td><td>{a.last4 ? `··${a.last4}` : '—'}</td><td>{a.ifsc ?? '—'}</td><td>{a.upi_id ?? '—'}</td><td>{a.project ?? 'All'}</td><td><button className="btn sm" onClick={() => setE({ ...a })}><I.Pencil size={13} /></button></td></tr>)}
        {L.data && !L.data.length && <tr><td colSpan={7} className="muted">No account yet.</td></tr>}</tbody></table></div></div>
    {e && <Modal title={e.id ? 'Edit account' : 'Add account'} onClose={() => setE(null)} footer={<>{e.id && <button className="btn" style={{ marginRight: 'auto' }} onClick={async () => { await api(`/crm/company-accounts/${e.id}`, { method: 'PUT', body: { ...e, is_active: false } }); setE(null); L.reload(); }}>Remove</button>}<button className="btn" onClick={() => setE(null)}>Cancel</button>
      <button className="btn primary" onClick={async () => { setErr(null); try { await api(e.id ? `/crm/company-accounts/${e.id}` : '/crm/company-accounts', { method: e.id ? 'PUT' : 'POST', body: e }); toast('Saved'); setE(null); L.reload(); } catch (x) { setErr(x); } }}>Save</button></>}>
      <ErrorBox e={err} /><div className="form">
        <div className="fld full"><label>Name *</label><input value={e.label ?? ''} onChange={x => setE({ ...e, label: x.target.value })} placeholder="HDFC current – Ayodhya Villa" /></div>
        <div className="fld"><label>Bank</label><input value={e.bank ?? ''} onChange={x => setE({ ...e, bank: x.target.value })} /></div>
        <div className="fld"><label>Last 4 digits of a/c</label><input maxLength={4} value={e.last4 ?? ''} onChange={x => setE({ ...e, last4: x.target.value.replace(/\D/g, '') })} /></div>
        <div className="fld"><label>IFSC</label><input value={e.ifsc ?? ''} onChange={x => setE({ ...e, ifsc: x.target.value.toUpperCase() })} /></div>
        <div className="fld"><label>UPI ID</label><input value={e.upi_id ?? ''} onChange={x => setE({ ...e, upi_id: x.target.value.trim() })} placeholder="shreedeshik@hdfcbank" /></div>
        <div className="fld"><label>Only for project</label><select value={e.project_id ?? ''} onChange={x => setE({ ...e, project_id: x.target.value || null })}><option value="">All projects</option>{(P.data ?? []).map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select></div>
        <label className="fld row" style={{ gap: 6, alignSelf: 'end' }}><input type="checkbox" checked={!!e.is_default} onChange={x => setE({ ...e, is_default: x.target.checked })} style={{ width: 'auto' }} />Default account</label></div></Modal>}
  </div>;
}

/** Add a cheque / DD (post-dated if dated ahead) or record a failed attempt, from a booking. */
export function AddCheque({ bookingId, onClose, onDone }: { bookingId: number; onClose: () => void; onDone: () => void }) {
  const accs = useAccounts(); const [v, setV] = useState<any>({ kind: 'cheque', amount: '', instrument_date: new Date().toISOString().slice(0, 10) }); const [err, setErr] = useState<any>(null); const failed = !['cheque', 'dd'].includes(v.kind);
  return <Modal title={failed ? 'Payment attempt that failed' : 'Cheque / DD received'} onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" onClick={async () => { setErr(null); try { await api(`/crm/bookings/${bookingId}/cheques`, { method: 'POST', body: { ...v, amount: Number(v.amount), status: failed ? 'failed' : undefined } }); onDone(); } catch (e) { setErr(e); } }}>Save</button></>}>
    <ErrorBox e={err} /><div className="own-pick mb">{[['cheque', 'Cheque'], ['dd', 'DD'], ['upi', 'UPI failed'], ['online', 'RTGS/NEFT returned'], ['card', 'Card failed']].map(([k, l]) => <button key={k} type="button" className={`chip-btn${v.kind === k ? ' on' : ''}`} onClick={() => setV({ ...v, kind: k })}>{l}</button>)}</div>
    <div className="form"><div className="fld"><label>Amount ₹ *</label><input type="number" value={v.amount} onChange={e => setV({ ...v, amount: e.target.value })} /></div>
      {!failed && <><div className="fld"><label>{v.kind === 'dd' ? 'DD' : 'Cheque'} no. *</label><input value={v.instrument_no ?? ''} onChange={e => setV({ ...v, instrument_no: e.target.value })} /></div>
        <div className="fld"><label>Date on {v.kind === 'dd' ? 'DD' : 'cheque'}</label><input type="date" value={v.instrument_date} onChange={e => setV({ ...v, instrument_date: e.target.value })} /><div className="hint">A later date makes it post-dated (reminder on that day).</div></div></>}
      {failed && <div className="fld full"><label>What happened *</label><input value={v.reason ?? ''} onChange={e => setV({ ...v, reason: e.target.value })} placeholder="UPI failed / RTGS returned – wrong account" /></div>}</div>
    <PayDetails v={v} set={ch => setV({ ...v, ...ch })} mode={v.kind === 'dd' ? 'DD' : v.kind === 'cheque' ? 'Cheque' : undefined} accounts={accs.data ?? []} open />
  </Modal>;
}

/* ------------------------------------------------------------------ client page (all bookings of one person) */
export function Client360() {
  const [phone, setPhone] = useState(''); const [q, setQ] = useState('');
  useEffect(() => { const p = new URLSearchParams(location.search).get('phone'); if (p) { setPhone(p); setQ(p); } }, []);
  const D = useLoad<any>(q ? `/crm/client-360?phone=${encodeURIComponent(q)}` : null, [q]); const d = D.data; const [open, setOpen] = useState<number | null>(null);
  return <><PageHead title={d ? d.name : 'Client page'} sub={d ? `${d.phone}${d.email ? ' · ' + d.email : ''} · every booking of this person in one place` : 'Search by mobile number'}>
      <input value={phone} onChange={e => setPhone(e.target.value)} onKeyDown={e => e.key === 'Enter' && setQ(phone)} placeholder="Mobile number" style={{ maxWidth: 200 }} /><button className="btn" onClick={() => setQ(phone)}><I.Search size={14} />Open</button></PageHead>
    <ErrorBox e={D.error} />
    {d && <><div className="pcc-money mb">{[['Active bookings', d.totals.bookings], ['Total value', cr(d.totals.value)], ['Received', cr(d.totals.received)], ['Due now', cr(d.totals.due_now)], ['Balance', cr(d.totals.balance)], ...(d.totals.held_in_cancelled ? [['In cancelled bookings', cr(d.totals.held_in_cancelled)]] : [])].map(([l, v]) => <div key={l as string}><small>{l}</small><b>{v}</b></div>)}</div>
      <div className="grid" style={{ gap: 12 }}>{d.bookings.map((b: any) => <div key={b.id} className={`card cl-bk${b.status !== 'active' ? ' off' : ''}`}><div className="card-b">
        <div className="row" style={{ gap: 10, flexWrap: 'wrap' }}><b style={{ fontSize: 16 }}>{b.project} · {b.unit}</b><span className="small muted">{b.config ?? ''}</span><Badge c={b.status === 'active' ? 'b-green' : 'plain'}>{b.status}</Badge>{b.late && <Badge c="b-red">Late</Badge>}{b.bounced > 0 && <Badge c="b-red">{b.bounced} bounced</Badge>}{b.cheques_open > 0 && <Badge c="b-amber">{b.cheques_open} cheques pending</Badge>}
          <span className="right small muted">Booking #{b.id} · {fmtDate(b.booked_on)}</span></div>
        <div className="cl-steps">{[['Booked', b.booked_on], ['Agreement', b.agreement_date], ['Loan', b.loan_status === 'disbursed' ? 'disbursed' : null], ['Registry', b.registry_date]].map(([l, dt]) => <span key={l} className={dt ? 'on' : ''}><i />{l}{dt && dt !== 'disbursed' ? <em>{fmtDate(dt)}</em> : null}</span>)}</div>
        <div className="row mt" style={{ gap: 18, flexWrap: 'wrap' }}><span className="small">Value <b>{inr(b.net + b.charges)}</b></span><span className="small">Received <b style={{ color: 'var(--c-success)' }}>{inr(b.received)}</b></span>{b.status === 'active' ? <><span className="small">Due now <b style={{ color: b.due_now ? 'var(--c-danger)' : undefined }}>{inr(b.due_now)}</b></span><span className="small">Balance <b>{inr(b.balance)}</b></span></> : b.held > 0 ? <span className="small">Still with company <b>{inr(b.held)}</b></span> : null}
          <span className="right row" style={{ gap: 6 }}><a className="btn sm" href={`/crm/soa/?id=${b.id}`} target="_blank" rel="noreferrer"><I.FileText size={13} />Statement</a><button className="btn sm" onClick={() => setOpen(b.id)}><I.ExternalLink size={13} />Open booking</button></span></div>
        {b.status === 'active' && <div className="pbar mt"><i className="g" style={{ width: `${Math.min(100, b.received / Math.max(1, b.net + b.charges) * 100)}%` }} /></div>}</div></div>)}</div></>}
    {open && <BookingModal id={open} onClose={() => setOpen(null)} onChanged={D.reload} />}</>;
}

/* ------------------------------------------------------------------ statement of account (print / PDF) with UPI QR */
export function Soa() {
  const { branding } = useApp(); const [d, setD] = useState<any>(null); const [err, setErr] = useState(''); const [qr, setQr] = useState<string | null>(null); const [upiInfo, setUpi] = useState<any>(null);
  useEffect(() => { const id = new URLSearchParams(location.search).get('id'); if (!id) { setErr('No booking'); return; }
    get(`/crm/bookings/${id}/soa`).then(async s => { setD(s); try { const u = await get(`/crm/bookings/${id}/upi?amount=${Math.max(0, s.totals.due_now)}`); setUpi(u); if (u.upi_url && s.totals.due_now > 0) setQr(await QRCode.toDataURL(u.upi_url, { margin: 1, width: 220 })); } catch {} }).catch(e => setErr(e.message)); }, []);
  if (err) return <div className="err">{err}</div>; if (!d) return <div className="empty">Loading…</div>;
  const b = d.booking; const co = branding?.company_name ?? 'Shree Deshik Infra';
  return <div className="cs-print" data-notr="1">
    <div className="no-print row mb" style={{ gap: 8 }}><button className="btn primary" onClick={() => window.print()}><I.Printer size={14} />Print / Save as PDF</button><button className="btn" onClick={() => history.back()}>Back</button>
      <button className="btn" style={{ background: '#25D366', color: '#fff', borderColor: '#25D366' }} onClick={() => window.open(`https://wa.me/91${String(b.phone).replace(/\D/g, '').slice(-10)}?text=${encodeURIComponent(`Dear ${b.buyer_name}, statement of your unit ${b.unit} (${b.project}):\nTotal value ${inr(d.totals.value)}\nReceived ${inr(d.totals.received)}\nDue now ${inr(d.totals.due_now)}${upiInfo?.upi_url && d.totals.due_now > 0 ? `\nPay by UPI: ${upiInfo.upi_id}` : ''}\n– ${co}`)}`, '_blank')}>WhatsApp summary</button></div>
    <div className="cs-sheet">
      <div className="cs-head"><img src={branding?.logo_url ? apiBase() + branding.logo_url.slice(4) : '/sdi-mark.png'} alt="" /><div><h2>{co}</h2><div className="small">{branding?.tagline ?? ''}</div></div></div>
      <h3 style={{ textAlign: 'center', letterSpacing: '.08em', margin: '10px 0 4px' }}>STATEMENT OF ACCOUNT</h3>
      <div style={{ textAlign: 'center' }} className="small mb">{fmtDT(d.totals.generated_at)}</div>
      <div className="row between small mb" style={{ gap: 20, alignItems: 'flex-start' }}><div><b>{b.buyer_name}</b><br />{b.phone}<br />{b.project} · {b.unit} {b.config ?? ''}{b.area_sqft ? ` · ${b.area_sqft} sq ft` : ''}<br />Booking #{b.id} · {fmtDate(b.booked_on)} · {b.plan}</div>
        <table className="cs-tbl" style={{ width: 260 }}><tbody>{[['Total value', d.totals.value], ['Demanded till today', d.totals.demanded], ['Received (verified)', d.totals.received], ...(d.totals.pending_verification ? [['Being checked by Accounts', d.totals.pending_verification]] : []), ['Due now', d.totals.due_now], ['Balance (full)', d.totals.balance]].map(([l, v]) => <tr key={l as string}><td>{l}</td><td style={{ textAlign: 'right' }}><b>{inr(v)}</b></td></tr>)}</tbody></table></div>
      <table className="cs-tbl small"><thead><tr><th>Date</th><th>Particulars</th><th style={{ textAlign: 'right' }}>Demand / refund</th><th style={{ textAlign: 'right' }}>Received</th><th style={{ textAlign: 'right' }}>Balance</th></tr></thead><tbody>
        {d.rows.map((r: any, i: number) => <tr key={i}><td>{fmtDate(r.date)}</td><td>{r.text}{r.kind === 'receipt' && r.verified === false ? ' (being checked)' : ''}</td><td style={{ textAlign: 'right' }}>{r.debit ? inr(r.debit) : ''}</td><td style={{ textAlign: 'right' }}>{r.credit ? inr(r.credit) : ''}</td><td style={{ textAlign: 'right' }}>{r.balance < 0 ? `${inr(-r.balance)} adv.` : inr(r.balance)}</td></tr>)}</tbody></table>
      {d.future.length > 0 && <><h4>Coming instalments</h4><table className="cs-tbl small"><tbody>{d.future.map((s: any, i: number) => <tr key={i}><td>{s.stage}</td><td>{s.due_date ? fmtDate(s.due_date) : s.trigger === 'stage' ? 'On construction stage' : '—'}</td><td style={{ textAlign: 'right' }}>{inr(s.amount)}</td></tr>)}</tbody></table></>}
      {d.cheques.length > 0 && <><h4>Cheques not yet counted</h4><table className="cs-tbl small"><tbody>{d.cheques.map((q: any) => <tr key={q.id}><td>{q.kind.toUpperCase()} {q.instrument_no}</td><td>{q.instrument_date ? fmtDate(q.instrument_date) : ''}</td><td>{CHQ[q.status]?.[0]}</td><td style={{ textAlign: 'right' }}>{inr(q.amount)}</td></tr>)}</tbody></table></>}
      {qr && <div className="row mt" style={{ gap: 14, alignItems: 'center' }}><img src={qr} alt="UPI QR" width={120} height={120} /><div className="small"><b>Scan to pay {inr(d.totals.due_now)} by UPI</b><br />UPI ID: {upiInfo.upi_id}<br />Note: {upiInfo.note}<br />Please share the UTR / screenshot after paying.</div></div>}
      <div className="cs-sign"><div /><div>For {co}<br /><br />Accounts</div></div>
    </div></div>;
}
