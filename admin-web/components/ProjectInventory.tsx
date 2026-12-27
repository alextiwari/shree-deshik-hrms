'use client';
// One project's inventory on top of every Sales page (owner's rule, Dec 2026): the inventory is set up once in the
// project (Projects → project → Inventory) and shows itself wherever it is needed – nothing is copied or set up again.
//   mode "presales"  – Leads / site visits: every unit, available ones stand out; tap → hold or book.
//   mode "booking"   – Bookings: every unit; available → New booking with that unit, booked → the booking (customer,
//                      received, balance, receipts, letters).
//   mode "postsales" – Collections / Dues / Payments: only booked + sold units, coloured by money still due.
// Same data as the rest of Sales CRM: GET crm/projects, crm/inventory/units, crm/bookings. Money only with the rights.
import { useEffect, useMemo, useState } from 'react';
import * as I from 'lucide-react';
import { ErrorBox, useLoad } from '@/components/ui';
import { BookModal, BookingModal } from '@/components/Crm';
import { UnitDrawer, ST, crl, type Unit, type Booking } from '@/components/InventoryHub';
import { get } from '@/lib/api';
import { useApp } from '@/lib/ctx';

type Mode = 'presales' | 'booking' | 'postsales';
const KEY = 'sdi.invProject';
const TITLE: Record<Mode, string> = { presales: 'Available units', booking: 'Inventory – book or open a unit', postsales: 'Booked units – money due' };
const PAID = '#16a34a', DUE = '#f59e0b', LATE = '#ef4444';
const short = (l: string) => l.replace(/^(plot|unit|shop|flat|villa|row ?house)\s*/i, '');

export function ProjectInventory({ mode }: { mode: Mode }) {
  const { can } = useApp(); const money = can('crm.bookings', 'crm.receipts'); const manage = can('crm.inventory.manage');
  const P = useLoad<any[]>('/crm/projects');
  const [pid, setPid] = useState<number | null>(null);
  const [shut, setShut] = useState(false);
  useEffect(() => { try { const v = Number(localStorage.getItem(KEY)); if (v) setPid(v); setShut(localStorage.getItem(KEY + '.' + mode) === 'shut'); } catch {} }, [mode]);
  const projects = (P.data ?? []).filter((p: any) => Number(p.total) > 0);
  useEffect(() => { if (!pid && projects.length) setPid(projects[0].id); if (pid && P.data && !projects.some((p: any) => p.id === pid) && projects.length) setPid(projects[0].id); }, [P.data]);
  const choose = (id: number) => { setPid(id); try { localStorage.setItem(KEY, String(id)); } catch {} };
  const toggle = () => { const v = !shut; setShut(v); try { localStorage.setItem(KEY + '.' + mode, v ? 'shut' : 'open'); } catch {} };

  const [units, setUnits] = useState<Unit[] | null>(null); const [bookings, setBookings] = useState<Booking[]>([]); const [err, setErr] = useState<any>(null);
  const load = () => { if (!pid) return; setErr(null);
    get<any>(`/crm/inventory/units?all=1&size=5000&project_id=${pid}`).then(r => setUnits(r.rows ?? [])).catch(setErr);
    if (money) get<Booking[]>('/crm/bookings').then(b => setBookings(b.filter(x => x.project_id === pid))).catch(() => setBookings([])); };
  useEffect(load, [pid, money]);

  const [q, setQ] = useState(''); const [st, setSt] = useState('');
  const [open, setOpen] = useState<Unit | null>(null); const [book, setBook] = useState<any>(null); const [bk, setBk] = useState<number | null>(null);
  const bkByUnit = useMemo(() => new Map(bookings.map(b => [b.unit_id, b])), [bookings]);
  const due = (u: Unit) => { const b = bkByUnit.get(u.id); return b ? Math.max(0, b.net - b.received) : null; };
  const all = (units ?? []).filter(u => mode !== 'postsales' || ['booked', 'sold'].includes(u.status));
  // post-sales colours: green = fully paid, amber = money due, red = more than half still due
  const moneyState = (u: Unit) => { const b = bkByUnit.get(u.id); if (!b) return 'na'; const d = b.net - b.received; return d <= 0.5 ? 'paid' : d > b.net / 2 ? 'late' : 'due'; };
  const colour = (u: Unit) => mode === 'postsales' && money ? ({ paid: PAID, due: DUE, late: LATE, na: '#64748b' } as any)[moneyState(u)] : ST[u.status]?.c ?? '#64748b';
  const chips: [string, string, string][] = mode === 'postsales' && money ? [['paid', 'Fully paid', PAID], ['due', 'Money due', DUE], ['late', 'More than half due', LATE]]
    : (['available', 'hold', 'booked', 'sold'] as const).map(k => [k, ST[k].l, ST[k].c]);
  const stateOf = (u: Unit) => mode === 'postsales' && money ? moneyState(u) : u.status;
  const list = all.filter(u => (!st || stateOf(u) === st) && (!q || `${u.label} ${u.buyer_name ?? ''} ${bkByUnit.get(u.id)?.buyer_name ?? ''}`.toLowerCase().includes(q.toLowerCase())));
  const cnt = (k: string) => all.filter(u => stateOf(u) === k).length;
  const totalDue = mode === 'postsales' && money ? all.reduce((s, u) => s + (due(u) ?? 0), 0) : 0;
  const proj = projects.find((p: any) => p.id === pid);
  const tap = (u: Unit) => { const b = bkByUnit.get(u.id); if (mode === 'postsales' && b) { setBk(b.id); return; } setOpen(u); };

  if (P.loading && !P.data) return null;
  if (!projects.length) return <div className="card card-b mb pjv-empty"><I.Building2 size={16} /> No project has units yet. Add units once in <a href="/projects-hub/">Projects</a> → project → Inventory – they then show here.</div>;
  return <section className="card mb pjv" aria-label="Project inventory">
    <div className="pjv-h">
      <button className="pjv-toggle" onClick={toggle} aria-expanded={!shut}><I.ChevronDown size={16} style={{ transform: shut ? 'rotate(-90deg)' : undefined, transition: 'transform .15s' }} /><b>{TITLE[mode]}</b></button>
      <div className="pjv-projects" role="tablist" aria-label="Project">{projects.map((p: any) => <button key={p.id} role="tab" aria-selected={p.id === pid} className={p.id === pid ? 'on' : ''} onClick={() => choose(p.id)}>{p.name}<span>{mode === 'presales' ? `${p.available} free` : `${p.total} units`}</span></button>)}</div>
      {proj && <a className="btn sm ghost" href={`/projects-hub/view/?id=${proj.id}&tab=inventory`} title="Units are set up in the project"><I.Settings2 size={14} />Project setup</a>}
    </div>
    {!shut && <div className="pjv-b">
      <ErrorBox e={err || P.error} />
      <div className="inv-toolbar">
        <div className="inv-search"><I.Search size={15} /><input placeholder="Unit no. or customer…" value={q} onChange={e => setQ(e.target.value)} aria-label="Search units" /></div>
        <div className="inv-chips"><button className={!st ? 'on' : ''} onClick={() => setSt('')}>All <b>{all.length}</b></button>
          {chips.map(([k, l, c]) => <button key={k} className={st === k ? 'on' : ''} onClick={() => setSt(st === k ? '' : k)}><i style={{ background: c }} />{l} <b>{cnt(k)}</b></button>)}</div>
        {mode === 'postsales' && money && <span className="pjv-due">Due in {proj?.name}: <b>{crl(totalDue)}</b></span>}
        {mode === 'booking' && can('crm.bookings') && <button className="btn sm primary" onClick={() => setBook({ unit: proj ? { project_id: proj.id } : undefined })}><I.Plus size={14} />New booking</button>}
      </div>
      {units === null ? <div className="empty">Loading…</div> : !list.length ? <div className="empty">{mode === 'postsales' ? 'No booked units in this project yet.' : 'No units match.'}</div> :
        <div className="pjv-grid">{list.map(u => { const b = bkByUnit.get(u.id); const d = due(u);
          return <button key={u.id} className="pjv-tile" style={{ ['--c' as any]: colour(u) }} onClick={() => tap(u)}
            aria-label={`${u.label}, ${ST[u.status]?.l ?? u.status}${b ? ', ' + b.buyer_name : ''}${d ? ', due ' + crl(d) : ''}`}>
            <b>{short(u.label)}</b>
            <span className="pjv-who">{b?.buyer_name ?? u.buyer_name ?? (u.status === 'hold' ? `Hold · ${u.hold_by_name ?? ''}` : u.config || u.category || ST[u.status]?.l)}</span>
            <span className="pjv-st">{mode === 'postsales' && money ? (d ? `Due ${crl(d)}` : 'Paid') : (u.status === 'available' && u.rate ? crl(u.rate) : ST[u.status]?.l ?? u.status)}</span>
          </button>; })}</div>}
      <div className="small muted mt">{mode === 'booking' ? 'Free unit → booking form with that unit. Booked unit → customer, money received, balance, receipts and letters.' : mode === 'postsales' ? 'Tap a unit to add a payment, make a receipt or send a demand.' : 'Tap a free unit to put it on hold or book it.'}</div>
    </div>}
    {open && <UnitDrawer u={open} project={proj} b={bkByUnit.get(open.id)} money={money} manage={manage} canBook={can('crm.bookings')} onClose={() => setOpen(null)}
      onBook={() => { setBook({ unit: open }); setOpen(null); }} onBooking={id => { setBk(id); setOpen(null); }} onChanged={() => { setOpen(null); load(); }} />}
    {book && <BookModal unit={book.unit} onClose={() => setBook(null)} onDone={() => { setBook(null); load(); }} />}
    {bk && <BookingModal id={bk} onClose={() => setBk(null)} onChanged={load} />}
  </section>;
}
