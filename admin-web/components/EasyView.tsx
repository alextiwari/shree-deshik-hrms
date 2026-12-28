'use client';
// Easy-to-read building blocks for projects and bookings (owner's request, 28 Dec 2026): number cards that also filter,
// a floor-wise unit map, the stages of a booking, and "what is still open" for a customer. Only shows data – no saving here.
// Colours come from the theme (navy / orange) and the unit status colours in InventoryHub (ST).
import type { ReactNode } from 'react';
import * as I from 'lucide-react';
import { fmtDate, inr } from '@/lib/api';

export type NumCard = { k: string; label: string; value: ReactNode; sub?: ReactNode; color: string; icon: any; pct?: number; tone?: 'bad' | 'good'; onClick?: () => void; on?: boolean };
export function NumCards({ cards }: { cards: NumCard[] }) {
  return <div className="nc-row">{cards.map(c => { const Ic = c.icon; const inner = <>
    <span className="nc-top"><i><Ic size={17} /></i>{c.label}</span><b>{c.value}</b>{c.sub != null && <small className={c.tone ?? ''}>{c.sub}</small>}
    {c.pct != null && <span className="nc-bar"><span style={{ width: `${Math.max(0, Math.min(100, c.pct))}%` }} /></span>}</>;
    const st = { ['--c' as any]: c.color };
    return c.onClick ? <button key={c.k} type="button" className={`nc${c.on ? ' on' : ''}`} style={st} aria-pressed={!!c.on} onClick={c.onClick}>{inner}</button> : <div key={c.k} className="nc" style={st}>{inner}</div>; })}</div>;
}

const floorName = (f: number) => f === 0 ? 'Ground' : `Floor ${f}`;
/** Units as a building: wing by wing, top floor first. Projects without floors (villas, plots) show as one simple grid. */
export function UnitMap<U extends { id: number; floor?: number | null; block?: string | null }>({ units, tile }: { units: U[]; tile: (u: U) => ReactNode }) {
  const withFloor = units.filter(u => u.floor != null); const floors = new Set(withFloor.map(u => Number(u.floor)));
  const tall = floors.size > 1 && withFloor.length >= units.length * 0.6;
  const blocks = [...new Set(units.map(u => u.block || ''))].sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
  return <div className="um">{blocks.map(b => { const list = units.filter(u => (u.block || '') === b);
    const fl = [...new Set(list.map(u => u.floor == null ? null : Number(u.floor)))].sort((x, y) => (y ?? -99) - (x ?? -99));
    return <div key={b} className="um-block">{blocks.length > 1 && <h4>{b ? (/^[A-Z0-9]{1,3}$/i.test(b) ? `Wing ${b}` : b) : 'Other units'}</h4>}
      {tall ? fl.map(f => <div key={String(f)} className="um-floor"><span className="um-fl">{f == null ? '—' : floorName(f)}</span><div className="um-row">{list.filter(u => (u.floor == null ? null : Number(u.floor)) === f).map(tile)}</div></div>)
        : <div className="pjv-grid">{list.map(tile)}</div>}</div>; })}</div>;
}

/** Booked → Agreement → Registered → Possession, from the dates already kept on the booking. */
export function BookingStages({ b, handover }: { b: any; handover?: any }) {
  const reg = !!b.registry_date, agr = !!b.agreement_date || reg, pos = handover?.status === 'handed_over';
  const steps: [string, boolean, string][] = [['Booked', true, fmtDate(b.booked_on)], ['Agreement', agr, b.agreement_date ? fmtDate(b.agreement_date) : agr ? 'Done' : 'Not done yet'],
    ['Registered', reg, reg ? fmtDate(b.registry_date) : 'Not done yet'], ['Possession', pos, pos ? (handover?.handed_over_at ? fmtDate(handover.handed_over_at) : 'Handed over') : 'Not done yet']];
  const now = steps.findIndex(s => !s[1]);
  if (b.status === 'cancelled') return <div className="err">This booking is cancelled.</div>;
  return <ol className="bs">{steps.map(([l, done, s], i) => <li key={l} className={done ? 'done' : i === now ? 'now' : ''} aria-current={i === now ? 'step' : undefined}><span className="bs-dot">{done ? <I.Check size={15} /> : i + 1}</span><b>{l}</b><small>{s}</small></li>)}</ol>;
}

export type OpenItem = { t: string; tone: 'bad' | 'warn' | 'info'; go?: string };
/** Everything that still has to be done for this booking, worked out from the saved data. */
export function openItems(b: any, ps: any, moneyHidden: boolean): OpenItem[] {
  const out: OpenItem[] = []; if (b.status !== 'active') return out;
  if (!moneyHidden && ps) for (const s of ps.schedule ?? []) {
    if (s.state === 'overdue') out.push({ t: `${s.stage}: ${inr(s.balance)} late by ${s.late_days} days`, tone: 'bad', go: 'pay' });
    else if (s.state === 'due' || s.state === 'part') out.push({ t: `${s.stage}: ${inr(s.balance)} due${s.due_date ? ' ' + fmtDate(s.due_date) : ''}`, tone: 'warn', go: 'pay' });
  }
  if (!moneyHidden && b.pending_verification > 0) out.push({ t: `${inr(b.pending_verification)} received, still to be checked in bank`, tone: 'warn', go: 'pay' });
  if (!b.agreement_date && !b.registry_date) out.push({ t: 'Agreement date not entered', tone: 'info' });
  if (b.loan_bank && b.loan_status !== 'disbursed') out.push({ t: `Home loan (${b.loan_bank}): ${String(b.loan_status ?? 'docs_pending').replace('_', ' ')}`, tone: 'warn', go: 'cust' });
  if (ps && !ps.documents?.length) out.push({ t: 'No document uploaded yet', tone: 'info', go: 'docs' });
  if (ps && !ps.login) out.push({ t: 'Buyer has no app login yet', tone: 'info', go: 'docs' });
  const rq = (ps?.requests ?? []).filter((r: any) => r.status === 'open').length; if (rq) out.push({ t: `${rq} buyer request(s) waiting for a reply`, tone: 'bad', go: 'docs' });
  return out;
}
export function OpenItems({ items, go }: { items: OpenItem[]; go: (t: string) => void }) {
  const Ic = { bad: I.AlertTriangle, warn: I.Clock3, info: I.Circle } as const;
  return <section className="ev-card"><h3>Still open <span className="ev-n">{items.length}</span></h3>
    {!items.length ? <p className="ev-ok"><I.CheckCircle2 size={16} />Nothing pending for this customer.</p> : <ul className="ev-open">{items.map((x, i) => { const C = Ic[x.tone]; return <li key={i} className={`o-${x.tone}`}><C size={15} /><span>{x.t}</span>{x.go && <button type="button" onClick={() => go(x.go!)}>Open</button>}</li>; })}</ul>}</section>;
}
