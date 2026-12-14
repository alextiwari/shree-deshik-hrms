'use client';
// Post-sales → Collections: project-wise money on top (received, late, due in the next 30 days, later), a filter box to
// pick any number of projects, and the customer-wise list below – receive a payment and make the receipt from the same row.
import { useEffect, useMemo, useRef, useState } from 'react';
import { WaIcon } from '@/components/CallBtns';
import * as I from 'lucide-react';
import { ErrorBox, Modal, PageHead, Tabs, useLoad, useToast } from './ui';
import { post, inr, fmtDate } from '@/lib/api';
import { BookingModal } from './Crm';
import { CallBtns, Pbar } from './CallBtns';

const cr = (n: any) => { const x = Number(n || 0); return x >= 1e7 ? `₹${(x / 1e7).toFixed(2)} Cr` : x >= 1e5 ? `₹${(x / 1e5).toFixed(2)} L` : inr(x); };
const p10 = (p: any) => String(p ?? '').replace(/\D/g, '').slice(-10);
const todayIST = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
const ini = (s: string) => String(s ?? '?').split(' ').filter(Boolean).map(x => x[0]).slice(0, 2).join('').toUpperCase();
const KEY = 'sdi.collections.projects';

type Sum = { n: number; net: number; received: number; outstanding: number; overdue: number; due_now: number; due_30: number; later: number };
const add = (rows: any[]): Sum => rows.reduce((a: Sum, r: any) => ({ n: a.n + 1, net: a.net + r.net, received: a.received + r.received, outstanding: a.outstanding + r.outstanding, overdue: a.overdue + r.overdue, due_now: a.due_now + r.due_now, due_30: a.due_30 + (r.due_30 ?? 0), later: a.later + (r.later ?? 0) }),
  { n: 0, net: 0, received: 0, outstanding: 0, overdue: 0, due_now: 0, due_30: 0, later: 0 });

export function CrmCollections() {
  const toast = useToast();
  const D = useLoad<any>('/crm/bookings-dashboard'); const M = useLoad<any>('/crm/meta');
  const [picked, setPicked] = useState<number[] | null>(null); // null = all projects
  const [focus, setFocus] = useState<number | 'all'>('all'); const [tab, setTab] = useState('all'); const [q, setQ] = useState('');
  const [pay, setPay] = useState<any>(null); const [done, setDone] = useState<any>(null); const [openId, setOpenId] = useState<number | null>(null);
  useEffect(() => { try { const v = JSON.parse(localStorage.getItem(KEY) ?? 'null'); if (Array.isArray(v)) setPicked(v); } catch {} }, []);
  const savePick = (v: number[] | null) => { setPicked(v); setFocus('all'); try { v ? localStorage.setItem(KEY, JSON.stringify(v)) : localStorage.removeItem(KEY); } catch {} };

  const x = D.data; const rows: any[] = x?.rows ?? []; const hidden = !!x?.payments_hidden;
  const projects = useMemo(() => { const m = new Map<number, string>(); for (const r of rows) m.set(r.project_id, r.project); return [...m].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name)); }, [rows]);
  const chosen = projects.filter(p => !picked || picked.includes(p.id));
  const inChosen = rows.filter(r => !picked || picked.includes(r.project_id));
  const inFocus = inChosen.filter(r => focus === 'all' || r.project_id === focus);
  const F: Record<string, [string, (r: any) => boolean]> = { all: ['All customers', () => true], late: ['Late', r => r.overdue > 0], soon: ['Due in 30 days', r => r.due_30 > 0 || (r.due_now > r.overdue)], paid: ['Fully paid', r => r.outstanding <= 1] };
  const list = inFocus.filter(F[tab][1]).filter(r => !q || `${r.buyer_name} ${r.phone} ${r.unit} ${r.project}`.toLowerCase().includes(q.toLowerCase()))
    .sort((a, b) => b.overdue - a.overdue || b.due_now - a.due_now || (b.due_30 ?? 0) - (a.due_30 ?? 0) || b.outstanding - a.outstanding);
  const all = add(inChosen), cur = add(inFocus); const canReceive = !!M.data?.me?.receipts && !hidden;

  const card = (key: number | 'all', name: string, s: Sum, sub?: string) => { const t = Math.max(s.received + s.outstanding, 1); const late = s.overdue, now = s.due_now - s.overdue;
    return <button key={String(key)} type="button" className={`pc${focus === key ? ' on' : ''}`} onClick={() => setFocus(key)}>
      <div className="row" style={{ justifyContent: 'space-between', width: '100%' }}><b>{name}</b><span className="small muted">{s.n} customers</span></div>
      {sub && <div className="small muted">{sub}</div>}
      <div className="big">{cr(s.received)}<small>received</small></div>
      <div className="pbar" style={{ height: 10 }}><i className="g" style={{ width: `${s.received / t * 100}%` }} /><i className="r" style={{ width: `${late / t * 100}%` }} /><i className="a" style={{ width: `${(now + s.due_30) / t * 100}%` }} /><i className="n" style={{ width: `${s.later / t * 100}%` }} /></div>
      <div className="split"><span><i style={{ background: '#dc2626' }} />Late<b>{cr(late)}</b></span><span><i style={{ background: '#f59e0b' }} />Next 30 days<b>{cr(now + s.due_30)}</b></span><span><i style={{ background: 'var(--c-text-muted)', opacity: .4 }} />Later<b>{cr(s.later)}</b></span></div>
    </button>; };

  return <>
    <PageHead title="Collections" sub="Project-wise money received, late and still to come. Pick projects in the filter, then receive a payment and make the receipt from the customer's row." />
    <ErrorBox e={D.error} />
    {hidden && <div className="note mb">Payment details are hidden for your login.</div>}
    <div className="row mb" style={{ gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
      <ProjectFilter projects={projects} picked={picked} onChange={savePick} />
      {picked && <div className="coll-chips">{chosen.map(p => <span key={p.id} className="coll-chip">{p.name}<button type="button" aria-label={`Remove ${p.name}`} onClick={() => { const v = picked.filter(i => i !== p.id); savePick(v.length ? v : null); }}><I.X size={13} /></button></span>)}</div>}
      <span className="right small muted">{D.loading ? 'Loading…' : `${chosen.length} of ${projects.length} projects`}</span>
    </div>
    {!hidden && <div className="pcs mb">{chosen.length > 1 && card('all', picked ? 'Selected projects' : 'All projects', all, `Sale value ${cr(all.net)}`)}{chosen.map(p => card(p.id, p.name, add(rows.filter(r => r.project_id === p.id))))}</div>}
    <div className="card" style={{ overflow: 'visible' }}>
      <div className="coll-head"><div><small>Customer-wise collection</small><h2>{focus === 'all' ? (picked ? 'Selected projects' : 'All projects') : projects.find(p => p.id === focus)?.name}</h2></div>
        {!hidden && <div className="coll-sum"><span>Sale value<b>{cr(cur.net)}</b></span><span>Received<b style={{ color: '#6fe39d' }}>{cr(cur.received)}</b></span><span>Balance<b>{cr(cur.outstanding)}</b></span><span>Late<b style={{ color: '#ff9a9a' }}>{cr(cur.overdue)}</b></span></div>}</div>
      <div className="card-b">
        <div className="row mb" style={{ gap: 8, flexWrap: 'wrap' }}><Tabs tabs={Object.entries(F).map(([k, [l, f]]) => [k, `${l} (${inFocus.filter(f).length})`] as [string, string])} value={tab} onChange={setTab} />
          <input className="right" placeholder="Search customer, mobile, unit" value={q} onChange={e => setQ(e.target.value)} style={{ maxWidth: 280 }} /></div>
        <div className="tbl-wrap"><table className="tbl"><thead><tr><th>Customer</th><th>Unit</th><th style={{ minWidth: 170 }}>Received</th><th className="num">Late</th><th>Next payment</th><th className="num">Balance</th><th></th></tr></thead><tbody>
          {list.map(r => <tr key={r.id} style={{ cursor: 'pointer' }} onClick={() => setOpenId(r.id)}>
            <td><div className="row" style={{ gap: 10, flexWrap: 'nowrap' }}><div className="avatar sm">{ini(r.buyer_name)}</div><div><b>{r.buyer_name}</b><div className="small muted">{r.phone}</div></div><CallBtns phone={r.phone} text={`Namaste ${String(r.buyer_name).split(' ')[0]} ji, Shree Deshik Infra se – ${r.project} ${r.unit}.`} /></div></td>
            <td><b style={{ whiteSpace: 'nowrap' }}>{r.unit}</b><div className="small muted">{r.project}</div></td>
            <td>{hidden ? '—' : <><Pbar r={r} /><div className="small" style={{ marginTop: 4 }}><b>{cr(r.received)}</b> <span className="muted">of {cr(r.net)} · {r.receipts ?? 0} receipts</span></div></>}</td>
            <td className="num">{r.overdue > 0 ? <b style={{ color: 'var(--c-danger)' }}>{inr(r.overdue)}</b> : <span className="muted">—</span>}</td>
            <td>{hidden ? '—' : r.outstanding <= 1 ? <span className="badge b-green">Fully paid</span> : r.next_amount ? <><b>{inr(r.next_amount)}</b><div className="small muted">{r.next_stage}{r.next_stage_due ? ` · ${fmtDate(r.next_stage_due)}` : ' · on milestone'}</div></> : <span className="small muted">—</span>}</td>
            <td className="num">{hidden ? '—' : cr(r.outstanding)}</td>
            <td style={{ whiteSpace: 'nowrap' }} onClick={e => e.stopPropagation()}>{canReceive && r.outstanding > 1 && <button className="btn sm primary" onClick={() => setPay({ b: r, paid_on: todayIST(), amount: Math.round(r.due_now > 0 ? r.due_now : r.next_amount || r.outstanding), mode: M.data?.pay_modes?.[0] ?? 'RTGS', reference: '', note: r.next_stage ?? '' })}><I.ReceiptIndianRupee size={14} />Receive</button>}{' '}
              <button className="btn sm" onClick={() => setOpenId(r.id)}><I.FileText size={14} />Receipts</button></td>
          </tr>)}
          {x && !list.length && <tr><td colSpan={7} className="empty">No customers in this list.</td></tr>}</tbody></table></div>
        <p className="small muted" style={{ marginBottom: 0 }}><span style={{ color: '#16a34a' }}>■</span> received · <span style={{ color: '#dc2626' }}>■</span> late · <span style={{ color: '#f59e0b' }}>■</span> due in the next 30 days</p>
      </div>
    </div>
    {pay && <ReceiveModal p={pay} modes={M.data?.pay_modes ?? ['RTGS', 'NEFT', 'UPI', 'Cheque', 'Cash']} onClose={() => setPay(null)} onDone={(rc: any) => { setPay(null); setDone({ b: pay.b, rc }); toast(`Receipt ${rc.receipt_no} made`); D.reload(); }} />}
    {done && <Modal title="Payment received" onClose={() => setDone(null)} footer={<button className="btn" onClick={() => setDone(null)}>Close</button>}>
      <div style={{ textAlign: 'center', padding: '6px 0 4px' }}><div style={{ width: 54, height: 54, borderRadius: '50%', background: 'color-mix(in srgb, var(--c-success) 14%, transparent)', color: 'var(--c-success)', display: 'grid', placeItems: 'center', margin: '0 auto 10px' }}><I.Check size={28} /></div>
        <h2 style={{ marginBottom: 4 }}>{inr(done.rc.amount)}</h2><div className="muted">{done.b.buyer_name} · {done.b.project} {done.b.unit}</div><div className="mt"><b>Receipt {done.rc.receipt_no}</b> · {fmtDate(done.rc.paid_on)} · {done.rc.mode}</div></div>
      <div className="row mt" style={{ gap: 8, justifyContent: 'center', flexWrap: 'wrap' }}>
        <a className="btn primary" href={`/crm/letter/?kind=receipt&id=${done.b.id}&receipt=${done.rc.id}`} target="_blank" rel="noreferrer"><I.FileText size={15} />Open receipt (PDF)</a>
        {p10(done.b.phone).length === 10 && <a className="btn" style={{ background: '#25D366', color: '#fff', borderColor: '#25D366' }} target="_blank" rel="noreferrer" href={`https://wa.me/91${p10(done.b.phone)}?text=${encodeURIComponent(`Namaste ${String(done.b.buyer_name).split(' ')[0]} ji, ₹${Number(done.rc.amount).toLocaleString('en-IN')} received with thanks for ${done.b.project} ${done.b.unit}. Receipt no. ${done.rc.receipt_no} – Shree Deshik Infra`)}`}><WaIcon size={15} />Send on WhatsApp</a>}
      </div>
    </Modal>}
    {openId && <BookingModal id={openId} onClose={() => setOpenId(null)} onChanged={D.reload} />}
  </>;
}

function ProjectFilter({ projects, picked, onChange }: { projects: { id: number; name: string }[]; picked: number[] | null; onChange: (v: number[] | null) => void }) {
  const [open, setOpen] = useState(false); const [q, setQ] = useState(''); const box = useRef<HTMLDivElement>(null);
  useEffect(() => { if (!open) return; const h = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false); }; document.addEventListener('mousedown', h); return () => document.removeEventListener('mousedown', h); }, [open]);
  const sel = new Set(picked ?? projects.map(p => p.id));
  const toggle = (id: number) => { const s = new Set(sel); s.has(id) ? s.delete(id) : s.add(id); const v = projects.map(p => p.id).filter(i => s.has(i)); onChange(v.length === projects.length || !v.length ? null : v); };
  const shown = projects.filter(p => !q || p.name.toLowerCase().includes(q.toLowerCase()));
  return <div className="coll-filter" ref={box}>
    <button type="button" className="btn" onClick={() => setOpen(o => !o)} aria-expanded={open}><I.Filter size={15} />Projects: {picked ? `${picked.length} selected` : 'All'}<I.ChevronDown size={14} /></button>
    {open && <div className="coll-pop">
      <input placeholder="Search project" value={q} onChange={e => setQ(e.target.value)} autoFocus />
      <div className="row mt" style={{ gap: 6 }}><button type="button" className="btn sm" onClick={() => onChange(null)}>Select all</button><span className="right small muted">{sel.size} of {projects.length}</span></div>
      <div className="list">{shown.map(p => <label key={p.id}><input type="checkbox" checked={sel.has(p.id)} onChange={() => toggle(p.id)} />{p.name}</label>)}{!shown.length && <div className="small muted" style={{ padding: 8 }}>No project found</div>}</div>
    </div>}
  </div>;
}

function ReceiveModal({ p, modes, onClose, onDone }: { p: any; modes: string[]; onClose: () => void; onDone: (rc: any) => void }) {
  const [v, setV] = useState<any>(p); const [err, setErr] = useState<any>(null); const [busy, setBusy] = useState(false); const b = p.b;
  const amt = Number(v.amount); const over = amt > b.outstanding + 1;
  return <Modal title={`Receive payment · ${b.buyer_name}`} onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" disabled={busy} onClick={async () => {
      if (!(amt > 0)) { setErr({ message: 'Enter the amount received' }); return; } if (!v.paid_on) { setErr({ message: 'Enter the date' }); return; }
      setBusy(true); try { onDone(await post(`/crm/bookings/${b.id}/receipts`, { paid_on: v.paid_on, amount: amt, mode: v.mode, reference: v.reference || undefined, note: v.note || undefined })); } catch (e) { setErr(e); } finally { setBusy(false); } }}><I.Check size={15} />Save and make receipt</button></>}>
    <div className="grid g3 mb" style={{ gap: 8 }}>
      <div className="crm-mini"><span>Received</span><b style={{ color: 'var(--c-success)' }}>{cr(b.received)}</b></div>
      <div className="crm-mini"><span>Late</span><b style={{ color: b.overdue > 0 ? 'var(--c-danger)' : undefined }}>{cr(b.overdue)}</b></div>
      <div className="crm-mini"><span>Balance</span><b>{cr(b.outstanding)}</b></div></div>
    <div className="small muted mb">{b.project} · {b.unit}{b.next_stage ? ` · next: ${b.next_stage} ${inr(b.next_amount)}` : ''}</div>
    <ErrorBox e={err} />
    <div className="form"><div className="fld"><label>Amount (₹) <b style={{ color: 'var(--c-danger)' }}>*</b></label><input type="number" min={1} inputMode="numeric" value={v.amount} onChange={e => setV({ ...v, amount: e.target.value })} />{over && <div className="hint" style={{ color: 'var(--c-warning)' }}>More than the balance ({inr(b.outstanding)}).</div>}</div>
      <div className="fld"><label>Date <b style={{ color: 'var(--c-danger)' }}>*</b></label><input type="date" value={v.paid_on} onChange={e => setV({ ...v, paid_on: e.target.value })} /></div>
      <div className="fld"><label>Mode</label><select value={v.mode} onChange={e => setV({ ...v, mode: e.target.value })}>{modes.map(m => <option key={m}>{m}</option>)}</select></div>
      <div className="fld"><label>UTR / cheque no.</label><input value={v.reference} onChange={e => setV({ ...v, reference: e.target.value })} /></div>
      <div className="fld full"><label>For (instalment / note)</label><input value={v.note} onChange={e => setV({ ...v, note: e.target.value })} /></div></div>
  </Modal>;
}
