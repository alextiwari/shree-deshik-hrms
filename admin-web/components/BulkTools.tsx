'use client';
// Bulk edit of bookings & payments (tick boxes, or one Excel with all data → edit → upload → check → confirm),
// the "All payments" table, and team commission for associates under associates.
import { useState } from 'react';
import * as I from 'lucide-react';
import { download, fmtDate, inr, patch, post, put, today, upload } from '@/lib/api';
import { useApp } from '@/lib/ctx';
import { ErrorBox, Modal, Tabs, useLoad, useToast } from './ui';

const LOAN = [['', '—'], ['docs_pending', 'Docs pending'], ['in_process', 'In process'], ['sanctioned', 'Sanctioned'], ['disbursed', 'Disbursed']];
const MODES = ['RTGS', 'NEFT', 'IMPS', 'UPI', 'Cheque', 'Cash', 'Home loan', 'DD', 'Card', 'TDS'];

/** Check list + confirm, shared by every bulk screen. */
function Review({ pv, onBack, onDone }: { pv: any; onBack: () => void; onDone: (r: any) => void }) {
  const [reason, setReason] = useState(''); const [busy, setBusy] = useState(false); const [err, setErr] = useState<any>(null);
  const c = pv.counts; const ok = c.customers.ok + c.deals.ok + c.payments.ok; const bad = c.customers.bad + c.deals.bad + c.payments.bad;
  const go = async () => { setBusy(true); setErr(null); try { onDone(await post('/crm/bulk-edit/apply', { source: pv.source, confirm: true, reason })); } catch (e) { setErr(e); } finally { setBusy(false); } };
  const part = (title: string, rows: any[], who: (r: any) => any) => rows.length > 0 && <><h4 style={{ margin: '12px 0 6px' }}>{title}</h4><div className="tbl-wrap"><table className="tbl"><thead><tr><th>Row</th><th>Booking</th><th>Changes</th><th>Problems</th></tr></thead><tbody>
    {rows.map((r: any, i: number) => <tr key={i} style={{ background: r.errors.length ? 'rgba(220,38,38,.06)' : undefined }}><td>{r.row ?? '—'}</td><td>{who(r)}</td>
      <td className="small">{r.changes.map((x: any) => <div key={x.field}>{x.label}: <s className="muted">{String(x.old ?? '—')}</s> → <b>{String(x.new ?? '—')}</b></div>)}</td>
      <td className="small">{r.errors.map((e: string) => <div key={e} style={{ color: 'var(--c-danger)' }}>✗ {e}</div>)}{(r.warnings ?? []).map((w: string) => <div key={w} style={{ color: 'var(--c-warning)' }}>⚠ {w}</div>)}</td></tr>)}</tbody></table></div></>;
  return <><ErrorBox e={err} />
    <div className="note"><b>{ok}</b> row(s) will change · <b style={{ color: bad ? 'var(--c-danger)' : undefined }}>{bad}</b> with problems (not saved). Nothing is saved until you press Save.</div>
    {part('Customer details', pv.customers, r => <><b>{r.buyer_name}</b><div className="small muted">{r.project} {r.unit}</div></>)}
    {part('Deal details', pv.deals, r => <><b>{r.buyer_name ?? `#${r.booking_id}`}</b><div className="small muted">{r.project ?? ''} {r.unit ?? ''}</div></>)}
    {part('Payments', pv.payments, r => <><b>{r.receipt_no ?? (r.action === 'new' ? 'New payment' : `#${r.receipt_id}`)}</b><div className="small muted">{r.buyer_name ?? ''} {r.unit ?? ''}</div></>)}
    {!ok && !bad && <div className="empty">Nothing changed in this file.</div>}
    <div className="fld mt"><label>Reason (goes in each booking's history)</label><input value={reason} onChange={e => setReason(e.target.value)} placeholder="e.g. Bank statement check, CP corrected" /></div>
    <div className="row mt" style={{ gap: 6, justifyContent: 'flex-end' }}><button className="btn" onClick={onBack}>Back</button><button className="btn primary" disabled={busy || !ok} onClick={go}><I.Check size={14} />Save {ok} change(s)</button></div></>;
}
function Result({ r, onClose }: { r: any; onClose: () => void }) {
  return <><div className="note">Saved – customers {r.customers}, deals {r.deals}, payments corrected {r.payments_corrected}, verified {r.payments_verified}, new payments {r.payments_added}. Batch <b>{r.batch}</b>{r.not_saved ? ` · ${r.not_saved} row(s) with problems were not saved` : ''}.</div>
    {r.failed?.length > 0 && <div className="err mt">{r.failed.map((f: any, i: number) => <div key={i}>Row {f.row} {f.unit ?? ''}: {String(f.error)}</div>)}</div>}
    <div className="row mt" style={{ justifyContent: 'flex-end' }}><button className="btn primary" onClick={onClose}>Done</button></div></>;
}

/** Bookings: change deal details of the ticked bookings, or everything with Excel. */
export function BulkDeals({ projectId, selected, onClose, onDone }: { projectId: string; selected: any[]; onClose: () => void; onDone: () => void }) {
  const PL = useLoad<any[]>(selected.length ? '/crm/partners' : null); const partners = (PL.data ?? []).filter((x: any) => x.is_active);
  const [mode, setMode] = useState(selected.length ? 'table' : 'excel'); const [v, setV] = useState<any>({}); const [pv, setPv] = useState<any>(null); const [res, setRes] = useState<any>(null); const [err, setErr] = useState<any>(null); const [busy, setBusy] = useState(false);
  const check = async (file?: File) => { setErr(null); setBusy(true);
    try { if (file) setPv(await upload('/crm/bulk-edit/preview', file));
      else { const f = Object.fromEntries(Object.entries(v).filter(([, x]) => x !== '' && x != null)); if (!Object.keys(f).length) throw new Error('Fill at least one field');
        setPv(await post('/crm/bulk-edit/preview', { deal_rows: selected.map(r => ({ booking_id: r.id, ...f })) })); }
    } catch (e) { setErr(e); } finally { setBusy(false); } };
  const F = (k: string, l: string, el: any) => <div className="fld"><label>{l}</label>{el}</div>;
  return <Modal size="xl" title="Bulk edit – bookings & payments" onClose={onClose}>
    <ErrorBox e={err} />
    {res ? <Result r={res} onClose={onClose} /> : pv ? <Review pv={pv} onBack={() => setPv(null)} onDone={r => { setRes(r); onDone(); }} /> : <>
      <Tabs tabs={[['table', `Ticked bookings (${selected.length})`], ['excel', 'Excel – all data']]} value={mode} onChange={setMode} />
      {mode === 'table' && (selected.length ? <><div className="small muted mt">The same value goes to every ticked booking. Leave empty to keep as is. Price and payments: use Excel (each row is different).</div>
        <div className="form mt">
          {F('CP / associate', 'CP / associate', <select value={v.partner_id ?? ''} onChange={e => setV({ ...v, partner_id: e.target.value })}><option value="">— keep —</option><option value="none">No CP (direct)</option>{partners.map((p: any) => <option key={p.id} value={p.name}>{p.name}</option>)}</select>)}
          {F('loan_bank', 'Loan bank', <input value={v.loan_bank ?? ''} onChange={e => setV({ ...v, loan_bank: e.target.value })} />)}
          {F('loan_status', 'Loan status', <select value={v.loan_status ?? ''} onChange={e => setV({ ...v, loan_status: e.target.value })}>{LOAN.map(([k, l]) => <option key={k} value={k}>{k ? l : '— keep —'}</option>)}</select>)}
          {F('agreement_date', 'Agreement date', <input type="date" value={v.agreement_date ?? ''} onChange={e => setV({ ...v, agreement_date: e.target.value })} />)}
          {F('registry_date', 'Registry date', <input type="date" value={v.registry_date ?? ''} onChange={e => setV({ ...v, registry_date: e.target.value })} />)}
        </div>
        <button className="btn primary mt" disabled={busy} onClick={() => check()}><I.Eye size={14} />Check changes</button></> : <div className="note mt">Tick bookings in the table first, or use Excel.</div>)}
      {mode === 'excel' && <div className="mt"><ol className="small" style={{ paddingLeft: 18, lineHeight: 1.8 }}>
        <li>Download – one file with every booking (customer + deal details) and every payment{projectId ? ' of this project' : ''}, filled with today's data.</li>
        <li>Change only the cells you want. To add a payment, add a row in "Payments" with the Booking ID (no Receipt ID). Write Yes in "Verified" when the money is in the bank.</li>
        <li>Upload the same file – you see every change and every problem before anything is saved.</li></ol>
        <div className="row" style={{ gap: 6 }}><button className="btn" onClick={() => download(`/crm/bulk-edit/export${projectId ? `?project_id=${projectId}` : ''}`, 'bookings-and-payments.xlsx')}><I.FileDown size={14} />1. Download all data</button>
          <label className="btn primary"><I.Upload size={14} />2. Upload edited file<input type="file" hidden accept=".xlsx" onChange={e => { const f = e.target.files?.[0]; if (f) check(f); e.target.value = ''; }} /></label></div>
        <div className="small muted mt">Price / discount only for people with price rights; payments only for Accounts. Nothing is ever deleted from Excel.</div></div>}</>}
  </Modal>;
}

/** Payments → All payments: filter, tick, verify / correct many at once. */
export function AllReceipts() {
  const { can } = useApp(); const toast = useToast(); const [f, setF] = useState<any>({ verified: '', mode: '', q: '', from: '', to: '' });
  const qs = new URLSearchParams(Object.fromEntries(Object.entries(f).filter(([, x]) => x)) as Record<string, string>).toString();
  const L = useLoad<any[]>(`/crm/receipts?${qs}`, [qs]); const rows = L.data ?? [];
  const [sel, setSel] = useState<Set<number>>(new Set()); const [set, setSet] = useState<any>(null); const [pv, setPv] = useState<any>(null); const [res, setRes] = useState<any>(null); const [err, setErr] = useState<any>(null); const [xl, setXl] = useState(false);
  const all = rows.length > 0 && rows.every(r => sel.has(r.id)); const tot = rows.filter(r => sel.has(r.id)).reduce((a, r) => a + r.amount, 0);
  const check = async (extra: any) => { setErr(null); try { setPv(await post('/crm/bulk-edit/preview', { pay_rows: [...sel].map(id => ({ id, ...extra })) })); } catch (e) { setErr(e); } };
  return <div className="card"><div className="card-b">
    <div className="row mb" style={{ gap: 6, flexWrap: 'wrap' }}>
      <input placeholder="Buyer, unit, receipt no, UTR" value={f.q} onChange={e => setF({ ...f, q: e.target.value })} style={{ maxWidth: 220 }} />
      <select value={f.verified} onChange={e => setF({ ...f, verified: e.target.value })}><option value="">All</option><option value="no">Not verified</option><option value="yes">Verified</option></select>
      <select value={f.mode} onChange={e => setF({ ...f, mode: e.target.value })}><option value="">Any mode</option>{MODES.map(m => <option key={m}>{m}</option>)}</select>
      <input type="date" value={f.from} onChange={e => setF({ ...f, from: e.target.value })} /><input type="date" value={f.to} onChange={e => setF({ ...f, to: e.target.value })} />
      <span className="right" />
      <button className="btn" onClick={() => setXl(true)}><I.FileSpreadsheet size={14} />Excel – all data</button>
    </div>
    {sel.size > 0 && <div className="note mb row" style={{ gap: 6, flexWrap: 'wrap' }}><b>{sel.size} selected · {inr(tot)}</b>
      <button className="btn sm primary" onClick={() => check({ verified: 'Yes' })}><I.BadgeCheck size={13} />Mark verified</button>
      <button className="btn sm" onClick={() => setSet({})}><I.Pencil size={13} />Change mode / bank / instalment</button>
      <button className="btn sm" onClick={() => setSel(new Set())}>Clear</button></div>}
    <ErrorBox e={L.error ?? err} />
    <div className="tbl-wrap"><table className="tbl"><thead><tr><th><input type="checkbox" checked={all} onChange={() => setSel(all ? new Set() : new Set(rows.map(r => r.id)))} /></th><th>Receipt</th><th>Date</th><th>Buyer</th><th className="num">Amount</th><th>Mode</th><th>Reference</th><th>Payer bank</th><th>Instalment</th><th>Bank</th></tr></thead><tbody>
      {rows.map(r => <tr key={r.id}><td><input type="checkbox" checked={sel.has(r.id)} onChange={() => { const s = new Set(sel); s.has(r.id) ? s.delete(r.id) : s.add(r.id); setSel(s); }} /></td>
        <td><b>{r.receipt_no ?? `#${r.id}`}</b></td><td>{fmtDate(r.paid_on)}</td><td>{r.buyer_name}<div className="small muted">{r.project} · {r.unit}</div></td><td className="num"><b>{inr(r.amount)}</b></td>
        <td>{r.mode}</td><td className="small">{r.reference ?? '—'}</td><td className="small">{r.payer_bank ?? '—'}</td><td className="small">{r.for_stage ?? '—'}</td>
        <td>{r.verified_at ? <span className="badge b-green">Verified</span> : <span className="badge b-amber">Not yet</span>}</td></tr>)}
      {L.data && !rows.length && <tr><td colSpan={10} className="empty">No payments.</td></tr>}</tbody></table></div>
    {set && !pv && <Modal title={`Change ${sel.size} payment(s)`} onClose={() => setSet(null)} footer={<><button className="btn" onClick={() => setSet(null)}>Cancel</button><button className="btn primary" onClick={() => { const x = Object.fromEntries(Object.entries(set).filter(([, v]) => v)); if (Object.keys(x).length) check(x); }}><I.Eye size={14} />Check changes</button></>}>
      <div className="small muted mb">Same value for every selected payment. Leave empty to keep. Amount and date differ per payment – change those one by one or with Excel.</div>
      <div className="form"><div className="fld"><label>Mode</label><select value={set.mode ?? ''} onChange={e => setSet({ ...set, mode: e.target.value })}><option value="">— keep —</option>{MODES.map(m => <option key={m}>{m}</option>)}</select></div>
        <div className="fld"><label>Payer bank</label><input value={set.payer_bank ?? ''} onChange={e => setSet({ ...set, payer_bank: e.target.value })} /></div>
        <div className="fld"><label>For instalment</label><input value={set.for_stage ?? ''} onChange={e => setSet({ ...set, for_stage: e.target.value })} placeholder="e.g. Plinth" /></div></div></Modal>}
    {(pv || res) && <Modal size="xl" title="Payments – check & save" onClose={() => { setPv(null); setRes(null); setSet(null); }}>
      {res ? <Result r={res} onClose={() => { setPv(null); setRes(null); setSet(null); setSel(new Set()); L.reload(); }} /> : <Review pv={pv} onBack={() => setPv(null)} onDone={r => { setRes(r); toast('Saved'); }} />}</Modal>}
    {xl && <BulkDeals projectId="" selected={[]} onClose={() => { setXl(false); L.reload(); }} onDone={() => L.reload()} />}
    {!can('crm.receipts') && <div className="small muted mt">Only Accounts can change payments.</div>}
  </div></div>;
}

/** Associate tree: team commission rule, sub-broker requests, one associate's team commission. */
export function TeamCommissionCard({ onChanged }: { onChanged: () => void }) {
  const S = useLoad<any>('/crm/settings/team-commission'); const [v, setV] = useState<any>(null); const [err, setErr] = useState<any>(null); const toast = useToast();
  const R = useLoad<any[]>('/crm/partners'); const req = (R.data ?? []).filter((p: any) => !p.is_active && p.requested_at);
  const cur = v ?? S.data; const [pct, setPct] = useState<Record<number, string>>({});
  const save = async () => { setErr(null); try { await put('/crm/settings/team-commission', { mode: cur.mode, levels: (cur.levels ?? []).map(Number) }); setV(null); S.reload(); toast('Saved'); onChanged(); } catch (e) { setErr(e); } };
  const approve = async (p: any) => { setErr(null); try { await patch(`/crm/partners/${p.id}`, { is_active: true, commission_pct: Number(pct[p.id] || 0) }); R.reload(); onChanged(); toast(`${p.name} turned on`); } catch (e) { setErr(e); } };
  if (!cur) return null;
  return <div className="card mb"><div className="card-h"><I.Network size={16} /><h3>Team commission (sub-brokers)</h3></div><div className="card-b"><ErrorBox e={err} />
    <div className="own-pick mb">{[['off', 'Off – each earns only his own %'], ['differential', 'Difference of %'], ['levels', 'Fixed % per level']].map(([k, l]) => <button key={k} type="button" className={`chip-btn${cur.mode === k ? ' on' : ''}`} onClick={() => setV({ ...cur, mode: k })}>{l}</button>)}</div>
    {cur.mode === 'differential' && <div className="small muted">Example: CP has 3%, his sub-broker 2%. On the sub-broker's sale the sub-broker gets 2% and the CP gets 3 − 2 = <b>1%</b>. Set each associate's own % in Associates.</div>}
    {cur.mode === 'levels' && <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>{[0, 1, 2, 3].map(i => <div key={i} className="fld" style={{ width: 120 }}><label>Level {i + 1} %</label><input type="number" step="0.1" value={cur.levels?.[i] ?? ''} onChange={e => { const l = [...(cur.levels ?? [])]; l[i] = e.target.value; setV({ ...cur, levels: l }); }} /></div>)}
      <div className="small muted" style={{ alignSelf: 'end' }}>Level 1 = sale by his direct sub-broker, level 2 = by their sub-broker…</div></div>}
    {v && <button className="btn primary mt" onClick={save}><I.Check size={14} />Save rule</button>}
    {req.length > 0 && <><h4 style={{ margin: '14px 0 6px' }}>Sub-broker requests from the partner app ({req.length})</h4>
      {req.map((p: any) => <div key={p.id} className="row" style={{ gap: 6, padding: '6px 0', borderTop: '1px solid var(--c-border)' }}><div style={{ flex: 1 }}><b>{p.name}</b><div className="small muted">{p.phone} · asked {fmtDate(p.requested_at)}</div></div>
        <input type="number" step="0.1" placeholder="Own %" style={{ width: 90 }} value={pct[p.id] ?? ''} onChange={e => setPct({ ...pct, [p.id]: e.target.value })} /><button className="btn sm primary" onClick={() => approve(p)}><I.Check size={13} />Approve</button></div>)}</>}
  </div></div>;
}
export function AddSubBroker({ sponsor, onClose, onDone }: { sponsor: any; onClose: () => void; onDone: () => void }) {
  const [v, setV] = useState<any>({ name: '', phone: '', contact_person: '', commission_pct: '' }); const [err, setErr] = useState<any>(null);
  const save = async () => { setErr(null); try { await post('/crm/partners', { ...v, commission_pct: Number(v.commission_pct || 0), sponsor_id: sponsor.id }); onDone(); } catch (e) { setErr(e); } };
  return <Modal title={`Add sub-broker under ${sponsor.name}`} onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" onClick={save}><I.Plus size={14} />Add</button></>}>
    <ErrorBox e={err} /><div className="form">{[['name', 'Firm / name'], ['contact_person', 'Contact person'], ['phone', 'Mobile'], ['commission_pct', 'Own commission %']].map(([k, l]) => <div key={k} className="fld"><label>{l}</label><input type={k === 'commission_pct' ? 'number' : 'text'} value={v[k]} onChange={e => setV({ ...v, [k]: e.target.value })} /></div>)}</div></Modal>;
}
export function TeamPanel({ p, onClose }: { p: any; onClose: () => void }) {
  const T = useLoad<any>(`/crm/partners/${p.id}/team`); const [pay, setPay] = useState<any>(null); const [err, setErr] = useState<any>(null); const toast = useToast(); const d = T.data;
  const doPay = async () => { setErr(null); try { await post(`/crm/partners/${p.id}/team-payouts`, { ...pay, amount: Number(pay.amount) }); setPay(null); T.reload(); toast('Payout saved'); } catch (e) { setErr(e); } };
  return <Modal size="lg" title={`${p.name} – team commission`} onClose={onClose}><ErrorBox e={T.error ?? err} />
    {d && (d.settings.mode === 'off' ? <div className="note">Team commission is off. Choose a rule in "Team commission" on the Associate tree page.</div> : <>
      <div className="row mb" style={{ gap: 16 }}><div>Earned <b>{inr(d.earned)}</b></div><div>Paid <b>{inr(d.paid)}</b></div><div>Due <b>{inr(Math.max(0, d.earned - d.paid))}</b></div></div>
      <div className="tbl-wrap"><table className="tbl"><thead><tr><th>Sale by</th><th>Unit</th><th>Level</th><th className="num">Deal</th><th className="num">%</th><th className="num">Earned</th><th className="num">Paid</th><th /></tr></thead><tbody>
        {d.rows.map((r: any) => <tr key={r.booking_id}><td>{r.seller}{r.via.length ? <div className="small muted">via {r.via.join(' → ')}</div> : null}</td><td>{r.project} · {r.unit}</td><td>{r.level}</td><td className="num">{inr(r.net)}</td><td className="num">{r.pct}%</td><td className="num">{inr(r.earned)}</td><td className="num">{inr(r.paid)}</td>
          <td>{r.earned - r.paid > 0.5 && <button className="btn sm" onClick={() => setPay({ booking_id: r.booking_id, amount: Math.round((r.earned - r.paid) * 100) / 100, paid_on: today(), reference: '' })}>Pay</button>}</td></tr>)}
        {!d.rows.length && <tr><td colSpan={8} className="empty">No sales by his team yet.</td></tr>}</tbody></table></div></>)}
    {pay && <div className="card card-in mt"><div className="card-b form"><div className="fld"><label>Amount ₹</label><input type="number" value={pay.amount} onChange={e => setPay({ ...pay, amount: e.target.value })} /></div>
      <div className="fld"><label>Paid on</label><input type="date" value={pay.paid_on} onChange={e => setPay({ ...pay, paid_on: e.target.value })} /></div>
      <div className="fld"><label>Reference</label><input value={pay.reference} onChange={e => setPay({ ...pay, reference: e.target.value })} /></div>
      <div className="row" style={{ gap: 6, alignSelf: 'end' }}><button className="btn" onClick={() => setPay(null)}>Cancel</button><button className="btn primary" onClick={doPay}>Save payout</button></div></div></div>}
  </Modal>;
}
