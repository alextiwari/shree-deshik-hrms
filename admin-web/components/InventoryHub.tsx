'use client';
// Inventory Management (project-wise): project cards, KPIs, Overview / Unit list / Layout view / Bookings & clients, unit side drawer.
// All data is real – it comes from the same tables as the rest of Sales CRM:
//   GET crm/projects (unit counts per project), GET crm/inventory/units (every unit + buyer + hold),
//   GET crm/bookings (booking value, received, sales person, plan), GET crm/bookings/:id/post-sales (instalment schedule).
// People without booking rights still see units; money columns then show "—".
import { useEffect, useMemo, useState } from 'react';
import * as I from 'lucide-react';
import { ErrorBox, useLoad, useToast } from '@/components/ui';
import { BookModal, BookingModal } from '@/components/Crm';
import { download, fmtDate, fmtDT, get, inr, patch } from '@/lib/api';
import { useApp } from '@/lib/ctx';

export const ST: Record<string, { l: string; c: string }> = {
  available: { l: 'Available', c: '#16a34a' }, hold: { l: 'On Hold', c: '#f59e0b' }, booked: { l: 'Booked', c: '#3b82f6' }, sold: { l: 'Sold', c: '#ef4444' }, blocked: { l: 'Blocked', c: '#64748b' },
};
const MAIN = ['available', 'hold', 'booked', 'sold'] as const;
/** ₹ in crore / lakh (en-IN). */
export const crl = (n: any) => { const x = Number(n || 0); return x >= 1e7 ? `₹${(x / 1e7).toFixed(2)} Cr` : x >= 1e5 ? `₹${(x / 1e5).toFixed(2)} L` : inr(x); };
const pct = (a: number, b: number) => (b ? Math.round((a / b) * 100) : 0);
const ini = (s: string) => (s || '?').split(' ').filter(Boolean).map(w => w[0]).slice(0, 2).join('').toUpperCase();
const DEFAULT_PLAN = [['Booking', 10], ['Agreement', 20], ['Construction', 40], ['Possession', 30]] as const;

export type Unit = { id: number; project_id: number; project: string; label: string; category?: string; config?: string; area_sqft?: number; saleable_sqft?: number; rate?: number; facing?: string; status: string; hold_until?: string; hold_by_name?: string; booking_id?: number; buyer_name?: string; floor?: number; block?: string };
export type Booking = { id: number; project_id: number; project: string; unit: string; config?: string; unit_id: number; buyer_name: string; phone: string; booked_on: string; net: number; received: number; plan?: string; owner_name?: string };

const Pill = ({ s }: { s: string }) => <span className="inv-pill" style={{ ['--c' as any]: ST[s]?.c ?? '#64748b' }}>{ST[s]?.l ?? s}</span>;
function StackBar({ c, total }: { c: Record<string, number>; total: number }) {
  return <div className="inv-stack">{MAIN.map(k => c[k] ? <span key={k} style={{ width: `${(c[k] / Math.max(total, 1)) * 100}%`, background: ST[k].c }} title={`${ST[k].l}: ${c[k]}`} /> : null)}</div>;
}
function Donut({ c, total }: { c: Record<string, number>; total: number }) {
  const R = 54, L = 2 * Math.PI * R; let off = 0;
  return <svg viewBox="0 0 140 140" width="150" height="150" role="img" aria-label="Availability">
    <circle cx="70" cy="70" r={R} fill="none" stroke="var(--c-surface-alt)" strokeWidth="18" />
    {total > 0 && MAIN.map(k => { const len = (c[k] / total) * L; const el = <circle key={k} cx="70" cy="70" r={R} fill="none" stroke={ST[k].c} strokeWidth="18" strokeDasharray={`${len} ${L - len}`} strokeDashoffset={-off} transform="rotate(-90 70 70)" />; off += len; return el; })}
    <text x="70" y="66" textAnchor="middle" fontSize="22" fontWeight="700" fill="currentColor">{total}</text><text x="70" y="86" textAnchor="middle" fontSize="11" fill="var(--c-text-muted)">units</text>
  </svg>;
}

/** `fixedPid`: shown inside a project's Command Center (one project, no project cards / page head). `embed`: inside another page (no page head). */
export function InventoryHub({ initialTab = 'overview', title = 'Inventory Management', fixedPid, embed }: { initialTab?: string; title?: string; fixedPid?: number; embed?: boolean }) {
  const { can } = useApp(); const money = can('crm.bookings', 'crm.receipts'); const manage = can('crm.inventory.manage');
  const P = useLoad<any[]>('/crm/projects');
  const U = useLoad<any>(`/crm/inventory/units?all=1&size=20000${fixedPid ? `&project_id=${fixedPid}` : ''}`, [fixedPid]);
  const [bookings, setBookings] = useState<Booking[]>([]); const [bErr, setBErr] = useState<any>(null);
  const loadBookings = () => { if (!money) return; get<Booking[]>('/crm/bookings').then(b => { setBookings(b); setBErr(null); }).catch(setBErr); };
  useEffect(loadBookings, [money]);
  const [pid0, setPid] = useState<number | null>(() => { if (fixedPid || typeof window === 'undefined') return null; return Number(new URLSearchParams(location.search).get('project')) || null; }); const pid = fixedPid ?? pid0;
  const [tab, setTab] = useState(initialTab);
  const [open, setOpen] = useState<Unit | null>(null); const [book, setBook] = useState<{ unit?: any } | null>(null); const [bk, setBk] = useState<number | null>(null);
  const reload = () => { P.reload(); U.reload(); loadBookings(); };

  const allUnits: Unit[] = U.data?.rows ?? [];
  // the unit list leaves out archived projects – show the same projects here (plus empty ones that are for sale)
  const live = new Set(allUnits.map(u => u.project_id));
  const projects: any[] = (P.data ?? []).filter(p => fixedPid ? p.id === fixedPid : (live.has(p.id) || (p.for_sale && p.total === 0)));
  const units = pid ? allUnits.filter(u => u.project_id === pid) : allUnits;
  const bkByUnit = useMemo(() => new Map(bookings.map(b => [b.unit_id, b])), [bookings]);
  const scopedBookings = pid ? bookings.filter(b => b.project_id === pid) : bookings;
  const proj = projects.find(p => p.id === pid);
  const count = (list: Unit[]) => { const c: Record<string, number> = { available: 0, hold: 0, booked: 0, sold: 0, blocked: 0 }; list.forEach(u => { c[u.status] = (c[u.status] ?? 0) + 1; }); return c; };
  const c = count(units); const total = units.length;
  const salesValue = money ? scopedBookings.reduce((s, b) => s + b.net, 0) : units.filter(u => ['booked', 'sold'].includes(u.status)).reduce((s, u) => s + (u.rate ?? 0), 0);
  const collected = scopedBookings.reduce((s, b) => s + b.received, 0);
  const exportQs = pid ? `?project_id=${pid}` : '';

  return <div className="inv">
    {!embed && !fixedPid && <div className="pagehead"><div><h1>{title}</h1><p>{proj ? <><b>{proj.name}</b>{proj.location ? <> · <I.MapPin size={12} style={{ verticalAlign: -1 }} /> {proj.location}</> : null}</> : `All projects · ${projects.length} projects · ${allUnits.length} units`}</p></div>
      <div className="actions">
        {manage && <a className="btn" href={`/crm/units/${pid ? `?project=${pid}` : ''}`} title="Excel import is in Unit Management"><I.Upload size={15} />Bulk Upload</a>}
        <button className="btn" onClick={() => download(`/crm/inventory/export${exportQs}`, 'inventory.xlsx')}><I.Download size={15} />Export</button>
        {title !== 'Inventory Management' && <button className="btn" onClick={() => window.print()}><I.Printer size={15} />Print</button>}
        {manage && <a className="btn primary" href={`/crm/units/${pid ? `?project=${pid}` : ''}`}><I.Plus size={15} />Add Unit</a>}
      </div></div>}
    <ErrorBox e={P.error || U.error} />

    {!fixedPid && <div className="inv-projects">
      <button className={`inv-proj${pid == null ? ' on' : ''}`} onClick={() => setPid(null)}><div className="inv-proj-h"><I.Layers size={16} /><b>All Projects</b></div><div className="inv-proj-n"><span>{allUnits.length} units</span><span style={{ color: ST.available.c }}>{count(allUnits).available} available</span></div><StackBar c={count(allUnits)} total={allUnits.length} /></button>
      {projects.map(p => <button key={p.id} className={`inv-proj${pid === p.id ? ' on' : ''}`} onClick={() => setPid(p.id)}>
        <div className="inv-proj-h"><I.Building2 size={16} /><b>{p.name}</b></div><div className="small muted inv-loc">{p.location || '—'}</div>
        <div className="inv-proj-n"><span>{p.total} units</span><span style={{ color: ST.available.c }}>{p.available} available</span></div><StackBar c={p} total={p.total} /></button>)}
    </div>}

    <div className="inv-kpis">
      <Kpi label="Total Units" v={total} sub="100%" c="#334155" icon={<I.LayoutGrid size={17} />} />
      {MAIN.map(k => <Kpi key={k} label={ST[k].l} v={c[k]} sub={`${pct(c[k], total)}% of total`} c={ST[k].c} icon={k === 'available' ? <I.CircleCheck size={17} /> : k === 'hold' ? <I.PauseCircle size={17} /> : k === 'booked' ? <I.BookmarkCheck size={17} /> : <I.BadgeCheck size={17} />} />)}
      <div className="inv-kpi dark"><div className="l">Sales Value</div><div className="v">{crl(salesValue)}</div><div className="sub">{money ? <>Collected <b>{crl(collected)}</b> ({pct(collected, salesValue)}%)</> : 'List price of booked + sold units'}</div></div>
    </div>

    <div className="tabs">{[['overview', 'Overview'], ['units', `Unit List (${total})`], ['layout', 'Layout View'], ['bookings', `Bookings & Clients (${money ? scopedBookings.length : c.booked + c.sold})`]].map(([k, l]) => <button key={k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{l}</button>)}</div>
    {(U.loading && !U.data) ? <div className="empty">Loading…</div> : <>
      {tab === 'overview' && <Overview c={c} total={total} projects={projects} allUnits={allUnits} bookings={bookings} money={money} pid={pid} setPid={setPid} recent={scopedBookings} openBooking={setBk} />}
      {tab === 'units' && <UnitList units={units} showProject={pid == null} bkByUnit={bkByUnit} onOpen={setOpen} />}
      {tab === 'layout' && <LayoutView units={units} projects={pid ? projects.filter(p => p.id === pid) : projects} onOpen={setOpen} />}
      {tab === 'bookings' && (money ? <Bookings list={scopedBookings} grouped={pid == null} units={allUnits} err={bErr} onOpen={b => { const u = allUnits.find(x => x.id === b.unit_id); if (u) setOpen(u); else setBk(b.id); }} onCreate={can('crm.bookings') ? () => setBook({ unit: proj ? { project_id: proj.id } : undefined }) : undefined} />
        : <div className="card card-b muted">Booking amounts and client details need the <b>Bookings</b> or <b>Receipts</b> right. Ask the admin (Users → rights).</div>)}
    </>}

    {open && <UnitDrawer u={open} project={projects.find(p => p.id === open.project_id)} b={bkByUnit.get(open.id)} money={money} manage={manage} canBook={can('crm.bookings')} onClose={() => setOpen(null)}
      onBook={() => { setBook({ unit: open }); setOpen(null); }} onBooking={id => { setBk(id); setOpen(null); }} onChanged={() => { setOpen(null); reload(); }} />}
    {book && <BookModal unit={book.unit} onClose={() => setBook(null)} onDone={() => { setBook(null); reload(); }} />}
    {bk && <BookingModal id={bk} onClose={() => setBk(null)} onChanged={reload} />}
  </div>;
}

function Kpi({ label, v, sub, c, icon }: { label: string; v: any; sub: string; c: string; icon: any }) {
  return <div className="inv-kpi"><div className="ic" style={{ background: `color-mix(in srgb, ${c} 14%, transparent)`, color: c }}>{icon}</div><div><div className="v">{v}</div><div className="l">{label}</div><div className="sub" style={{ color: c }}>{sub}</div></div></div>;
}

function Overview({ c, total, projects, allUnits, bookings, money, pid, setPid, recent, openBooking }: any) {
  const value = (id: number) => money ? bookings.filter((b: Booking) => b.project_id === id).reduce((s: number, b: Booking) => s + b.net, 0) : allUnits.filter((u: Unit) => u.project_id === id && ['booked', 'sold'].includes(u.status)).reduce((s: number, u: Unit) => s + (u.rate ?? 0), 0);
  const tot = projects.reduce((a: any, p: any) => { MAIN.forEach(k => { a[k] += p[k]; }); a.total += p.total; a.value += value(p.id); return a; }, { total: 0, available: 0, hold: 0, booked: 0, sold: 0, value: 0 });
  return <div className="inv-ov">
    <div className="card"><div className="card-h"><h3>Availability</h3></div><div className="card-b inv-donut"><Donut c={c} total={total} />
      <div className="inv-legend">{MAIN.map(k => <div key={k}><i style={{ background: ST[k].c }} /><span>{ST[k].l}</span><b>{c[k]}</b><span className="muted">{pct(c[k], total)}%</span></div>)}</div></div></div>
    <div className="card inv-ov-table"><div className="card-h"><h3>Project-wise inventory</h3><span className="muted small">Click a row to open the project</span></div>
      <div className="tbl-wrap"><table className="tbl"><thead><tr><th>Project</th><th className="num">Total</th><th className="num">Avail</th><th className="num">Hold</th><th className="num">Booked</th><th className="num">Sold</th><th className="num">Sales value</th></tr></thead>
        <tbody>{projects.map((p: any) => <tr key={p.id} className={`click${pid === p.id ? ' sel' : ''}`} onClick={() => setPid(p.id)} onDoubleClick={() => { location.href = `/projects-hub/view/?id=${p.id}&tab=avail`; }}><td><b>{p.name}</b><div className="small muted">{p.location}</div></td><td className="num">{p.total}</td>
          {MAIN.map(k => <td key={k} className="num" style={{ color: ST[k].c, fontWeight: 600 }}>{p[k]}</td>)}<td className="num">{crl(value(p.id))}</td></tr>)}
          <tr className="inv-total"><td>Total</td><td className="num">{tot.total}</td>{MAIN.map(k => <td key={k} className="num">{tot[k]}</td>)}<td className="num">{crl(tot.value)}</td></tr></tbody></table></div></div>
    <div className="card"><div className="card-h"><h3>Recent Bookings</h3></div><div className="card-b inv-feed">
      {!money ? <div className="muted small">Needs the Bookings right.</div> : recent.length === 0 ? <div className="muted small">No bookings yet.</div> : recent.slice(0, 6).map((b: Booking) =>
        <button key={b.id} className="inv-feed-i" onClick={() => openBooking(b.id)}><span className="inv-av">{ini(b.buyer_name)}</span><div><b>{b.buyer_name}</b><div className="small muted">{b.project} · {b.unit}</div></div><div className="right" style={{ textAlign: 'right' }}><b>{crl(b.net)}</b><div className="small muted">{fmtDate(b.booked_on)}</div></div></button>)}
    </div></div>
  </div>;
}

function UnitList({ units, showProject, bkByUnit, onOpen }: { units: Unit[]; showProject: boolean; bkByUnit: Map<number, Booking>; onOpen: (u: Unit) => void }) {
  const [q, setQ] = useState(''); const [st, setSt] = useState(''); const [type, setType] = useState('');
  const types = Array.from(new Set(units.map(u => u.config || u.category).filter(Boolean))) as string[];
  const base = units.filter(u => (!type || (u.config || u.category) === type) && (!q || `${u.label} ${u.buyer_name ?? ''} ${u.config ?? ''} ${u.project}`.toLowerCase().includes(q.toLowerCase())));
  const list = st ? base.filter(u => u.status === st) : base;
  const cnt = (k: string) => base.filter(u => u.status === k).length;
  return <div className="card">
    <div className="inv-toolbar"><div className="inv-search"><I.Search size={15} /><input placeholder="Search unit no., client, type…" value={q} onChange={e => setQ(e.target.value)} /></div>
      <div className="inv-chips"><button className={!st ? 'on' : ''} onClick={() => setSt('')}>All <b>{base.length}</b></button>{[...MAIN, ...(cnt('blocked') ? ['blocked'] : [])].map(k => <button key={k} className={st === k ? 'on' : ''} onClick={() => setSt(st === k ? '' : k)}><i style={{ background: ST[k].c }} />{ST[k].l} <b>{cnt(k)}</b></button>)}</div>
      <select value={type} onChange={e => setType(e.target.value)} className="inv-select"><option value="">All unit types</option>{types.map(t => <option key={t}>{t}</option>)}</select></div>
    <div className="tbl-wrap"><table className="tbl"><thead><tr><th>Unit No</th>{showProject && <th>Project</th>}<th>Type</th><th className="num">Area sq.ft</th><th className="num">Rate</th><th className="num">Base Price</th><th>Status</th><th>Client</th><th></th></tr></thead>
      <tbody>{list.map(u => { const area = u.saleable_sqft || u.area_sqft; const b = bkByUnit.get(u.id); return <tr key={u.id} className="click" onClick={() => onOpen(u)}>
        <td><b>{u.label}</b></td>{showProject && <td>{u.project}</td>}<td>{u.config || u.category || '—'}</td><td className="num">{area ? Number(area).toLocaleString('en-IN') : '—'}</td>
        <td className="num">{area && u.rate ? `₹${Math.round(u.rate / area).toLocaleString('en-IN')}` : '—'}</td><td className="num">{u.rate ? crl(u.rate) : '—'}</td><td><Pill s={u.status} /></td>
        <td>{u.status === 'hold' ? <span className="muted">Hold: {u.hold_by_name || '—'}</span> : (b?.buyer_name || u.buyer_name) ?? <span className="muted">—</span>}</td>
        <td><button className="btn sm ghost" onClick={e => { e.stopPropagation(); onOpen(u); }} title="Open"><I.Eye size={14} /></button></td></tr>; })}
        {!list.length && <tr><td colSpan={9} className="empty">No units match</td></tr>}</tbody></table></div>
  </div>;
}

function LayoutView({ units, projects, onOpen }: { units: Unit[]; projects: any[]; onOpen: (u: Unit) => void }) {
  const [st, setSt] = useState('');
  return <>
    <div className="inv-chips mb"><button className={!st ? 'on' : ''} onClick={() => setSt('')}>All</button>{MAIN.map(k => <button key={k} className={st === k ? 'on' : ''} onClick={() => setSt(st === k ? '' : k)}><i style={{ background: ST[k].c }} />{ST[k].l}</button>)}</div>
    {projects.map(p => { const list = units.filter(u => u.project_id === p.id); if (!list.length) return null; const half = Math.ceil(list.length / 2);
      const Tile = (u: Unit) => <button key={u.id} className={`inv-tile${st && u.status !== st ? ' dim' : ''}`} style={{ ['--c' as any]: ST[u.status]?.c ?? '#64748b' }} onClick={() => onOpen(u)} title={`${u.label} · ${ST[u.status]?.l ?? u.status}${u.buyer_name ? ' · ' + u.buyer_name : ''}`}>{u.label.replace(/^(plot|unit|shop|flat)\s*/i, '')}</button>;
      return <div key={p.id} className="card mb"><div className="card-h"><h3>{p.name}</h3><span className="muted small">{p.location} · {list.length} units</span></div>
        <div className="card-b inv-map"><div className="inv-row">{list.slice(0, half).map(Tile)}</div><div className="inv-road">INTERNAL ROAD</div><div className="inv-row">{list.slice(half).map(Tile)}</div></div></div>; })}
    <div className="small muted">Exact plot shapes on the real layout image: Layout &amp; Availability (Projects 3D &amp; site plan).</div>
  </>;
}

function Bookings({ list, grouped, units, err, onOpen, onCreate }: { list: Booking[]; grouped: boolean; units: Unit[]; err: any; onOpen: (b: Booking) => void; onCreate?: () => void }) {
  const [q, setQ] = useState(''); const [st, setSt] = useState('');
  const statusOf = useMemo(() => new Map(units.map(u => [u.id, u.status])), [units]);
  const rows = list.filter(b => (!st || statusOf.get(b.unit_id) === st) && (!q || `${b.buyer_name} ${b.phone} ${b.id} BK-${b.id}`.toLowerCase().includes(q.toLowerCase())));
  const sum = (k: 'net' | 'received') => rows.reduce((s, b) => s + b[k], 0); const value = sum('net'), got = sum('received');
  const groups: [string, Booking[]][] = grouped ? Array.from(rows.reduce((m, b) => m.set(b.project, [...(m.get(b.project) ?? []), b]), new Map<string, Booking[]>())) : [['', rows]];
  return <>
    <div className="inv-sum">
      <div className="card"><div className="l">Total Clients</div><div className="v">{new Set(rows.map(b => b.phone)).size}</div><div className="sub muted">{rows.length} bookings</div></div>
      <div className="card"><div className="l">Booking Value</div><div className="v">{crl(value)}</div></div>
      <div className="card"><div className="l">Collected</div><div className="v" style={{ color: ST.available.c }}>{crl(got)}</div><div className="sub muted">{pct(got, value)}% of value</div></div>
      <div className="card"><div className="l">Outstanding</div><div className="v" style={{ color: ST.sold.c }}>{crl(value - got)}</div></div>
    </div>
    <ErrorBox e={err} />
    <div className="card">
      <div className="inv-toolbar"><div className="inv-search"><I.Search size={15} /><input placeholder="Search client, phone or booking no…" value={q} onChange={e => setQ(e.target.value)} /></div>
        <div className="inv-chips"><button className={!st ? 'on' : ''} onClick={() => setSt('')}>All</button>{(['booked', 'sold'] as const).map(k => <button key={k} className={st === k ? 'on' : ''} onClick={() => setSt(st === k ? '' : k)}><i style={{ background: ST[k].c }} />{ST[k].l}</button>)}</div>
        {onCreate && <button className="btn primary" onClick={onCreate}><I.Plus size={15} />Create Booking</button>}</div>
      <div className="tbl-wrap"><table className="tbl"><thead><tr><th>Client</th><th>Unit</th><th>Booking No</th><th>Booking Date</th><th className="num">Unit Value</th><th className="num">Received</th><th className="num">Balance</th><th style={{ minWidth: 120 }}>Payment</th><th>Status</th></tr></thead>
        <tbody>{groups.map(([g, bs]) => <Group key={g || 'all'} title={g} list={bs} statusOf={statusOf} onOpen={onOpen} />)}
          {!rows.length && <tr><td colSpan={9} className="empty">No bookings match</td></tr>}</tbody></table></div>
    </div></>;
}
function Group({ title, list, statusOf, onOpen }: { title: string; list: Booking[]; statusOf: Map<number, string>; onOpen: (b: Booking) => void }) {
  return <>{title && <tr className="inv-group"><td colSpan={9}><I.Building2 size={13} /> {title} · {new Set(list.map(b => b.phone)).size} clients</td></tr>}
    {list.map(b => { const p = pct(b.received, b.net); const s = statusOf.get(b.unit_id) ?? 'booked'; return <tr key={b.id} className="click" onClick={() => onOpen(b)}>
      <td><div className="row" style={{ gap: 9 }}><span className="inv-av">{ini(b.buyer_name)}</span><div><b>{b.buyer_name}</b><div className="small muted">{b.phone}</div></div></div></td>
      <td><b>{b.unit}</b><div className="small muted">{b.config ?? ''}</div></td><td>BK-{String(b.id).padStart(4, '0')}</td><td>{fmtDate(b.booked_on)}</td>
      <td className="num">{crl(b.net)}</td><td className="num" style={{ color: ST.available.c }}>{crl(b.received)}</td><td className="num" style={{ color: b.net - b.received > 0 ? ST.sold.c : undefined }}>{crl(Math.max(0, b.net - b.received))}</td>
      <td><div className="inv-prog"><div style={{ width: `${Math.min(100, p)}%` }} /></div><span className="small muted">{p}%</span></td><td><Pill s={s} /></td></tr>; })}</>;
}

export function UnitDrawer({ u, project, b, money, manage, canBook, onClose, onBook, onBooking, onChanged }: { u: Unit; project?: any; b?: Booking; money: boolean; manage: boolean; canBook: boolean; onClose: () => void; onBook: () => void; onBooking: (id: number) => void; onChanged: () => void }) {
  const [sched, setSched] = useState<any[] | null>(null); const toast = useToast();
  const hold = async () => { try { await patch(`/crm/units/${u.id}`, { status: 'hold', hold_hours: 48 }); toast(`Unit ${u.label} is on hold for 48 hours`); onChanged(); } catch (e: any) { toast(e.message, true); } };
  useEffect(() => { const h = (e: KeyboardEvent) => e.key === 'Escape' && onClose(); window.addEventListener('keydown', h); return () => window.removeEventListener('keydown', h); }, [onClose]);
  useEffect(() => { setSched(null); if (b && money) get(`/crm/bookings/${b.id}/post-sales`).then(r => setSched(r.schedule ?? [])).catch(() => setSched([])); }, [b?.id, money]);
  const area = u.saleable_sqft || u.area_sqft; const booked = ['booked', 'sold'].includes(u.status);
  // real instalment plan when the booking has one; otherwise the standard 10 / 20 / 40 / 30 split of the unit value
  const plan = sched && sched.length ? sched.map(s => ({ name: s.stage, pct: s.pct, amount: s.amount, done: s.state === 'paid' }))
    : b ? (() => { let left = b.received; return DEFAULT_PLAN.map(([name, p]) => { const amount = (b.net * p) / 100; const done = left >= amount - 0.5; left -= amount; return { name, pct: p, amount, done }; }); })() : [];
  return <div className="inv-drawer-bg" onMouseDown={e => e.target === e.currentTarget && onClose()}><aside className="inv-drawer">
    <div className="inv-drawer-h"><div><div className="small muted">{u.project}</div><h2>Unit {u.label}</h2></div><Pill s={u.status} /><button className="iconbtn" onClick={onClose} aria-label="Close"><I.X size={16} /></button></div>
    <div className="inv-drawer-b">
      <h4>Unit details</h4>
      {[['Project', u.project], ['Location', project?.location || '—'], ['Type', u.config || u.category || '—'], ['Area', area ? `${Number(area).toLocaleString('en-IN')} sq.ft` : '—'], ['Facing', u.facing || '—'],
        ['Rate', area && u.rate ? `₹${Math.round(u.rate / area).toLocaleString('en-IN')} / sq.ft` : '—'], ['Total price', u.rate ? inr(u.rate) : '—']].map(([k, v]) => <div key={k} className="kv"><span className="muted">{k}</span><b>{v}</b></div>)}
      {booked && (b ? <>
        <h4>Client</h4>
        <div className="inv-client"><span className="inv-av lg">{ini(b.buyer_name)}</span><div><b>{b.buyer_name}</b><div className="small muted"><a href={`tel:${b.phone}`}>{b.phone}</a></div></div></div>
        {[['Booking no', `BK-${String(b.id).padStart(4, '0')}`], ['Booking date', fmtDate(b.booked_on)], ['Payment plan', b.plan || '—'], ['Sales executive', b.owner_name || '—']].map(([k, v]) => <div key={k} className="kv"><span className="muted">{k}</span><b>{v}</b></div>)}
        <div className="inv-money"><div><span className="small muted">Received</span><b style={{ color: ST.available.c }}>{crl(b.received)}</b></div><div><span className="small muted">Balance</span><b style={{ color: ST.sold.c }}>{crl(Math.max(0, b.net - b.received))}</b></div></div>
        <div className="inv-prog mb"><div style={{ width: `${Math.min(100, pct(b.received, b.net))}%` }} /></div>
        <h4>Payment schedule {sched && !sched.length && <span className="small muted">(standard split)</span>}</h4>
        {sched === null ? <div className="muted small">Loading…</div> : plan.map((s, i) => <div key={i} className="inv-sched"><span className={`inv-tick${s.done ? ' on' : ''}`}>{s.done ? <I.Check size={12} /> : i + 1}</span><span>{s.name} <span className="muted small">{Number(s.pct)}%</span></span><b className="right">{crl(s.amount)}</b></div>)}
        <button className="btn mt" onClick={() => onBooking(b.id)}><I.FileText size={14} />Open booking (receipts, letters)</button>
      </> : <div className="note mt">{money ? 'Booking record not found for this unit.' : 'Client details need the Bookings right.'}{u.buyer_name ? ` Buyer: ${u.buyer_name}` : ''}</div>)}
      {u.status === 'hold' && <><h4>Hold</h4><div className="kv"><span className="muted">Held by</span><b>{u.hold_by_name || '—'}</b></div><div className="kv"><span className="muted">Hold expires</span><b>{u.hold_until ? fmtDT(u.hold_until) : '—'}</b></div></>}
      {!booked && <>{u.status !== 'hold' && <div className="note mt">No booking yet.</div>}
        <div className="row wrap mt" style={{ gap: 8 }}>
          {manage && <a className="btn" href={`/crm/units/?project=${u.project_id}`}><I.Pencil size={14} />Edit Unit</a>}
          {u.status === 'available' && <button className="btn" onClick={hold} title="Keep this unit for 48 hours"><I.PauseCircle size={14} />Put on Hold</button>}
          {canBook && ['available', 'hold'].includes(u.status) && <button className="btn primary" onClick={onBook}><I.BadgeCheck size={14} />Create Booking</button>}
        </div></>}
    </div>
  </aside></div>;
}
