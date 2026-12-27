'use client';
// Bookings page, step by step (owner's request, 28 Dec 2026): choose the project → its building / wing (only when there is
// more than one) → the unit (only when the project has units). Below it: everything about what was chosen – one unit
// (customer, money, letters, earlier bookings) or the whole project with its booking history.
// Nothing new is stored: GET crm/projects, crm/inventory/units, crm/bookings?status=all.
import { useEffect, useMemo, useState } from 'react';
import * as I from 'lucide-react';
import { Badge, ErrorBox, useLoad, useToast } from '@/components/ui';
import { BookingsHub } from '@/components/CrmCustomers';
import { BookModal, BookingImport, BookingModal } from '@/components/Crm';
import { ST, crl, type Unit } from '@/components/InventoryHub';
import { UnitMap } from '@/components/EasyView';
import { get, patch, inr, fmtDate, fmtDT } from '@/lib/api';
import { useApp } from '@/lib/ctx';

type U = Unit & { block?: string | null; floor?: number | null };
type Step = 'project' | 'building' | 'unit' | null;
const bName = (b: string) => b ? (/^[A-Z0-9]{1,3}$/i.test(b) ? `Wing ${b}` : b) : 'Other units';
const qp = (k: string) => typeof window === 'undefined' ? null : new URLSearchParams(location.search).get(k);

export function BookingDesk() {
  const { can } = useApp(); const seeUnits = can('crm.inventory', 'crm.leads.own', 'crm.leads.all'); const mayBook = can('crm.bookings');
  const P = useLoad<any[]>(seeUnits ? '/crm/projects' : null); const [fallback, setFallback] = useState<any[]>([]);
  useEffect(() => { if (!seeUnits) get<any>('/crm/bookings-dashboard').then(r => setFallback(r.projects ?? [])).catch(() => {}); }, [seeUnits]);
  const projects: any[] = seeUnits ? P.data ?? [] : fallback;
  const [pid, setPid] = useState<number | null>(() => Number((qp('project') ?? '').replace(/\D/g, '')) || null);
  const [blockSel, setBlock] = useState<string | null>(null); const [uid, setUid] = useState<number | null>(() => Number(qp('unit')) || null);
  const [step, setStep] = useState<Step>(null); const [q, setQ] = useState(''); const [st, setSt] = useState(''); const [pq, setPq] = useState('');
  const [units, setUnits] = useState<U[] | null>(null); const [hist, setHist] = useState<any[]>([]); const [err, setErr] = useState<any>(null); const [ver, setVer] = useState(0);
  const [book, setBook] = useState<any>(null); const [old, setOld] = useState<number | null>(null);

  useEffect(() => { let live = true; setErr(null); if (!pid) { setUnits(null); setHist([]); return; }
    if (seeUnits) get<any>(`/crm/inventory/units?all=1&size=5000&project_id=${pid}`).then(r => live && setUnits(r.rows ?? [])).catch(e => { if (live) { setUnits([]); setErr(e); } }); else setUnits([]);
    get<any[]>(`/crm/bookings?status=all&project_id=${pid}`).then(r => live && setHist(r)).catch(() => live && setHist([]));
    return () => { live = false; }; }, [pid, seeUnits, ver]);
  useEffect(() => { try { const u = new URL(location.href); pid ? u.searchParams.set('project', String(pid)) : u.searchParams.delete('project'); uid ? u.searchParams.set('unit', String(uid)) : u.searchParams.delete('unit'); history.replaceState(history.state, '', u.toString()); } catch {} }, [pid, uid]);

  const proj = projects.find(p => p.id === pid); const all = units ?? [];
  const blocks = useMemo(() => [...new Set(all.map(u => u.block || ''))].sort((a, b) => a.localeCompare(b, 'en', { numeric: true })), [units]);
  const block = blockSel ?? (uid ? all.find(u => u.id === uid)?.block ?? null : null);
  const many = blocks.length > 1; const inBlock = many && block != null ? all.filter(u => (u.block || '') === block) : all;
  const unit = all.find(u => u.id === uid) ?? null;
  const active = unit ? hist.find(b => b.unit_id === unit.id && b.status === 'active') : null; const earlier = unit ? hist.filter(b => b.unit_id === unit.id && b.status !== 'active') : [];
  const buyer = useMemo(() => new Map(hist.filter(b => b.status === 'active').map(b => [b.unit_id, b.buyer_name])), [hist]);
  // after a project is chosen, the next question opens by itself: building, or straight to the unit
  const [ask, setAsk] = useState(false);
  useEffect(() => { if (!ask || units === null) return; setAsk(false); setStep(!all.length ? null : many ? 'building' : 'unit'); }, [ask, units]);
  const chooseP = (id: number | null) => { setUid(null); setBlock(null); setQ(''); setSt(''); if (id === pid) { setStep(id && all.length ? (many ? 'building' : 'unit') : null); return; } setUnits(null); setPid(id); setStep(null); setAsk(!!id); };
  const chooseB = (b: string | null) => { setBlock(b); setUid(null); setStep('unit'); };
  const chooseU = (u: U) => { setUid(u.id); if (many) setBlock(u.block || ''); setStep(null); };
  const shown = inBlock.filter(u => (!st || u.status === st) && (!q || `${u.label} ${buyer.get(u.id) ?? u.buyer_name ?? ''}`.toLowerCase().includes(q.toLowerCase())));
  const cnt = (l: U[], s: string) => l.filter(u => u.status === s).length;
  const open = step ?? (!pid ? 'project' : null);

  const head = (k: Exclude<Step, null>, n: number, label: string, value: string | null, sub: string | null, Ic: any, off = false) =>
    <button type="button" className={`bd-step${open === k ? ' on' : ''}${value ? ' set' : ''}`} disabled={off} aria-expanded={open === k} onClick={() => setStep(step === k ? null : k)}>
      <i>{value ? <Ic size={18} /> : n}</i><span><small>{label}</small><b>{value ?? 'Choose'}</b>{sub && <em>{sub}</em>}</span><I.ChevronDown size={16} className="bd-ch" /></button>;
  const picker = <section className="card bd mb" aria-label="Choose what to see">
    <div className="bd-steps">
      {head('project', 1, 'Project', proj?.name ?? (pid ? '…' : null), proj?.location ?? null, I.Building2)}
      {pid && many && head('building', 2, 'Building', block != null ? bName(block) : null, `${blocks.length} buildings`, I.Building)}
      {pid && all.length > 0 && head('unit', many ? 3 : 2, 'Unit', unit?.label ?? null, unit ? ST[unit.status]?.l ?? unit.status : `${cnt(inBlock, 'available')} of ${inBlock.length} free`, I.DoorOpen)}
      {pid && <button type="button" className="btn sm ghost bd-clear" onClick={() => { chooseP(null); }}><I.X size={14} />Clear</button>}
    </div>
    {open === 'project' && <div className="bd-body">
      {projects.length > 8 && <input className="mb" placeholder="Search project" value={pq} onChange={e => setPq(e.target.value)} style={{ maxWidth: 280 }} />}
      {P.loading && !P.data && seeUnits ? <div className="empty">Loading…</div> : <div className="bd-list">{projects.filter(p => !pq || `${p.name} ${p.location ?? ''}`.toLowerCase().includes(pq.toLowerCase())).map(p =>
        <button key={p.id} type="button" className={`bd-opt${p.id === pid ? ' on' : ''}`} onClick={() => chooseP(p.id)}><b>{p.name}</b><small>{p.location ?? ''}</small>
          {p.total > 0 ? <><span className="nc-bar" style={{ ['--c' as any]: 'var(--c-primary)' }}><span style={{ width: `${(p.booked + p.sold) / p.total * 100}%` }} /></span><small><b>{p.booked + p.sold}</b> booked · <b>{p.available}</b> free</small></> : p.total === 0 ? <small>No units added</small> : null}</button>)}
        {!projects.length && <div className="empty">No project yet.</div>}</div>}</div>}
    {open === 'building' && <div className="bd-body"><div className="bd-list">
      {blocks.map(b => { const l = all.filter(u => (u.block || '') === b); return <button key={b} type="button" className={`bd-opt${b === block ? ' on' : ''}`} onClick={() => chooseB(b)}><b>{bName(b)}</b><small>{`${l.length} units`}</small><small><b>{cnt(l, 'booked') + cnt(l, 'sold')}</b> booked · <b>{cnt(l, 'available')}</b> free</small></button>; })}</div></div>}
    {open === 'unit' && <div className="bd-body">
      <div className="bd-tools"><div className="inv-search"><I.Search size={15} /><input placeholder="Unit no. or customer…" value={q} onChange={e => setQ(e.target.value)} aria-label="Search units" /></div>
        {(['available', 'hold', 'booked', 'sold'] as const).map(k => <button key={k} type="button" className={`bd-chip${st === k ? ' on' : ''}`} style={{ ['--c' as any]: ST[k].c }} aria-pressed={st === k} onClick={() => setSt(st === k ? '' : k)}><i />{ST[k].l}<b>{cnt(inBlock, k)}</b></button>)}</div>
      {units === null ? <div className="empty">Loading…</div> : !shown.length ? <div className="empty">No units match.</div> :
        <UnitMap units={shown} tile={u => <button key={u.id} type="button" className={`pjv-tile${u.id === uid ? ' sel' : ''}`} style={{ ['--c' as any]: ST[u.status]?.c ?? '#64748b' }} onClick={() => chooseU(u)} aria-label={`${u.label}, ${ST[u.status]?.l ?? u.status}`}>
          <b>{u.label}</b><span className="pjv-who">{buyer.get(u.id) ?? u.buyer_name ?? u.config ?? u.category ?? ''}</span><span className="pjv-st">{u.status === 'available' && u.rate ? crl(u.rate) : ST[u.status]?.l ?? u.status}</span></button>} />}</div>}
    <ErrorBox e={err || P.error} />
    {pid && units !== null && !all.length && seeUnits && <p className="small muted bd-note">This project has no units yet, so its full booking history is shown below.</p>}
  </section>;

  const history_ = earlier.length > 0 && <section className="card card-b mt"><h3 style={{ marginTop: 0 }}>Earlier bookings of this unit</h3>
    {earlier.map(b => <button key={b.id} type="button" className="bd-old" onClick={() => setOld(b.id)}><span><b>{b.buyer_name}</b><small>{fmtDate(b.booked_on)} · {b.phone}</small></span><Badge c="b-red">{b.status}</Badge><I.ChevronRight size={16} /></button>)}</section>;
  const detail = !unit ? null : <>{active ? <BookingModal key={active.id} id={active.id} inline onClose={() => setUid(null)} onChanged={() => setVer(v => v + 1)} />
    : <FreeUnit u={unit} canBook={mayBook} onBook={() => setBook({ unit })} onChanged={() => setVer(v => v + 1)} />}{history_}</>;

  return <>
    <BookingsHub BookingModal={BookingModal} BookingImport={BookingImport} projectId={pid ? String(pid) : ''} picker={picker} detail={detail} version={ver}
      unitLabels={many && block != null ? new Set(inBlock.map(u => u.label)) : undefined} closed={hist.filter(b => b.status !== 'active' && (!many || block == null || inBlock.some(u => u.id === b.unit_id)))}
      onNew={mayBook ? () => setBook({ unit: unit && ['available', 'hold'].includes(unit.status) ? unit : pid ? { project_id: pid } : undefined }) : undefined} onOpen={setOld} />
    {book && <BookModal unit={book.unit} onClose={() => setBook(null)} onDone={() => { setBook(null); setVer(v => v + 1); if (seeUnits) P.reload(); }} />}
    {old && <BookingModal id={old} onClose={() => setOld(null)} onChanged={() => setVer(v => v + 1)} />}
  </>;
}

/** A unit without a live booking: its details, and what can be done with it. */
function FreeUnit({ u, canBook, onBook, onChanged }: { u: U; canBook: boolean; onBook: () => void; onChanged: () => void }) {
  const toast = useToast(); const area = u.saleable_sqft || u.area_sqft; const taken = ['booked', 'sold'].includes(u.status);
  const hold = async () => { try { await patch(`/crm/units/${u.id}`, { status: 'hold', hold_hours: 48 }); toast(`Unit ${u.label} is on hold for 48 hours`); onChanged(); } catch (e: any) { toast(e.message, true); } };
  return <section className="card card-b bd-free"><div className="row" style={{ gap: 10, flexWrap: 'wrap' }}><h2 style={{ margin: 0 }}>{`${u.project} · ${u.label}`}</h2><span className="inv-pill" style={{ ['--c' as any]: ST[u.status]?.c ?? '#64748b' }}>{ST[u.status]?.l ?? u.status}</span>
    <span className="right row" style={{ gap: 8 }}>{u.status === 'available' && <button className="btn" onClick={hold}><I.PauseCircle size={15} />Hold for 48 hours</button>}{canBook && ['available', 'hold'].includes(u.status) && <button className="btn primary" onClick={onBook}><I.BadgeCheck size={15} />Book this unit</button>}</span></div>
    <div className="bd-facts">{([['Type', u.config || u.category], ['Area', area ? `${Number(area).toLocaleString('en-IN')} sq.ft` : null], ['Facing', u.facing], ['Price', u.rate ? inr(u.rate) : null], ['Rate / sq ft', u.rate && area ? inr(Math.round(u.rate / area)) : null], ['Held by', u.status === 'hold' ? u.hold_by_name : null], ['Hold ends', u.status === 'hold' && u.hold_until ? fmtDT(u.hold_until) : null], ['Buyer', taken ? u.buyer_name : null]] as [string, any][]).filter(x => x[1]).map(([k, v]) => <div key={k}><small>{k}</small><b>{v}</b></div>)}</div>
    {taken && <div className="note mt">No booking record is linked to this unit, or it belongs to another sales person.</div>}</section>;
}
