'use client';
// Festival calendar (2026 onwards) + the festive look of the website (Christmas, New Year, Diwali, Holi, Navratri, Uttarayan, Eid …).
import { useEffect, useState } from 'react';
import * as I from 'lucide-react';
import { useApp } from '@/lib/ctx';
import { api, get } from '@/lib/api';
import { getLang } from '@/lib/i18n';
import { ErrorBox, Modal, PageHead, useLoad, useToast } from './ui';

export type Season = { theme: string; emoji: string; hi: string; en: string; gu: string } | null;
export type FestNow = { date: string; today: any[]; upcoming: any[]; season: Season };
let cache: Promise<FestNow> | null = null;
/** Today's festival info (one call per page load). */
export function useFestNow() {
  const [d, setD] = useState<FestNow | null>(null);
  useEffect(() => { if (!cache) cache = get('/festivals/today').catch(() => null as any); cache.then(x => x && setD(x)); }, []);
  return d;
}
export const seasonText = (s: Season) => !s ? '' : (getLang() === 'en' ? s.en : getLang() === 'gu' ? s.gu : s.hi);

/** Sets <body data-fest="christmas"> so the whole site gets the festive touches (Shree button, Today banner). */
export function FestiveTheme() {
  const f = useFestNow();
  useEffect(() => { if (f?.season) document.body.dataset.fest = f.season.theme; else delete document.body.dataset.fest; }, [f]);
  return null;
}

/** Festive banner for the Today page: greeting + snow / lights + next festivals. */
export function FestiveBanner() {
  const f = useFestNow(); if (!f || (!f.season && !f.upcoming.length)) return null;
  const hi = getLang() !== 'en'; const next = f.upcoming.slice(0, 4);
  const day = (d: string) => new Date(d + 'T00:00:00Z').toLocaleDateString(hi ? 'hi-IN' : 'en-IN', { day: 'numeric', month: 'short', timeZone: 'UTC' });
  return <div className={`fest-banner ${f.season ? 'on t-' + f.season.theme : ''}`}>
    {f.season && ['christmas', 'newyear'].includes(f.season.theme) && <div className="fest-snow" aria-hidden="true">{Array.from({ length: 28 }, (_, i) => <i key={i} style={{ left: `${(i * 37) % 100}%`, animationDelay: `${(i * 0.43) % 6}s`, animationDuration: `${6 + (i % 5)}s` }} />)}</div>}
    {f.season && <div className="fest-greet"><span className="fest-emoji">{f.season.emoji}</span><b>{seasonText(f.season)}</b></div>}
    {next.length > 0 && <div className="fest-next"><span className="muted small">{hi ? 'आने वाले त्योहार' : 'Coming festivals'}:</span>{next.map(x => <span key={x.id} className="fest-chip">{x.emoji} {hi ? (x.name_hi ?? x.name) : x.name} · {day(x.fest_date)}{x.tentative ? '*' : ''}</span>)}
      <a className="small" href="/festivals/">{hi ? 'पूरा कैलेंडर' : 'Full calendar'} →</a></div>}
  </div>;
}

const KIND: Record<string, [string, string]> = { hindu: ['Hindu', '#E97039'], gujarat: ['Gujarat', '#C2410C'], national: ['National', '#1D4F91'], islamic: ['Islamic', '#15803D'], christian: ['Christian', '#B91C1C'], sikh: ['Sikh', '#B45309'], jain: ['Jain', '#7C3AED'], buddhist: ['Buddhist', '#0E7490'], other: ['Other', '#64748B'] };
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

export function FestivalCalendar() {
  const { can } = useApp(); const admin = can('settings.manage', 'leave.manage', 'hr.lifecycle'); const hrOk = can('leave.manage');
  const Y = useLoad<number[]>('/festivals/years'); const [year, setYear] = useState(new Date().getFullYear()); const [kind, setKind] = useState('');
  const L = useLoad<any[]>(`/festivals?year=${year}${admin ? '&all=true' : ''}`, [year]); const toast = useToast(); const [e, setE] = useState<any>(null); const [err, setErr] = useState<any>(null);
  const hi = getLang() !== 'en'; const today = new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);
  const rows = (L.data ?? []).filter(x => !kind || x.kind === kind);
  const byMonth = MONTHS.map((m, i) => [m, rows.filter(x => Number(x.fest_date.slice(5, 7)) === i + 1)] as [string, any[]]).filter(([, r]) => r.length);
  const next = (L.data ?? []).find(x => x.fest_date >= today && x.is_active);
  const save = async () => { setErr(null); try { await api(e.id ? `/festivals/${e.id}` : '/festivals', { method: e.id ? 'PUT' : 'POST', body: { ...e, id: undefined, is_holiday: undefined } }); toast('Saved'); setE(null); L.reload(); } catch (x) { setErr(x); } };
  const holiday = async (x: any) => { try { await api('/m/holidays', { method: 'POST', body: { holiday_date: x.fest_date, name: x.name, holiday_type: x.kind === 'national' ? 'national' : 'festival', is_paid: true, scope: 'company' } }); toast('Added as a company holiday'); L.reload(); } catch (y: any) { toast(y.message, true); } };
  return <>
    <PageHead title={hi ? 'त्योहार कैलेंडर' : 'Festival calendar'} sub={hi ? 'सभी त्योहार – Shree इन्हीं से शुभकामनाएँ देती है और website / app त्योहार के रंग में सजती है। * = चाँद के हिसाब से तारीख बदल सकती है।' : 'All festivals – Shree greets from this list and the website / app gets the festive look. * = date depends on the moon.'}>
      {admin && <button className="btn primary" onClick={() => setE({ fest_date: today, name: '', kind: 'hindu' })}><I.Plus size={15} />{hi ? 'त्योहार जोड़ें' : 'Add festival'}</button>}</PageHead>
    <div className="row mb" style={{ gap: 8, flexWrap: 'wrap' }}>
      <div className="pcc-tabs" style={{ margin: 0 }}>{(Y.data?.length ? Y.data : [year]).map(y => <button key={y} className={y === year ? 'on' : ''} onClick={() => setYear(y)}>{y}</button>)}</div>
      <select value={kind} onChange={x => setKind(x.target.value)} style={{ width: 'auto' }}><option value="">{hi ? 'सभी' : 'All'}</option>{Object.entries(KIND).map(([k, [l]]) => <option key={k} value={k}>{l}</option>)}</select>
      {next && <span className="fest-chip big">{hi ? 'अगला' : 'Next'}: {next.emoji} {hi ? (next.name_hi ?? next.name) : next.name} · {new Date(next.fest_date + 'T00:00:00Z').toLocaleDateString(hi ? 'hi-IN' : 'en-IN', { day: 'numeric', month: 'long', timeZone: 'UTC' })}</span>}
    </div>
    <ErrorBox e={L.error} />
    {L.data && !L.data.length && <div className="card"><div className="card-b muted">{hi ? `${year} के त्योहार अभी नहीं डाले गए।` : `No festivals added for ${year} yet.`}{admin ? (hi ? ' "त्योहार जोड़ें" से डालिए।' : ' Use "Add festival".') : ''}</div></div>}
    <div className="fest-grid">{byMonth.map(([m, list]) => <div key={m} className="card fest-month"><div className="card-h"><h3>{m} {year}</h3><span className="right small muted">{list.length}</span></div>
      <div>{list.map(x => { const k = KIND[x.kind] ?? KIND.other; const past = x.fest_date < today; const isToday = x.fest_date === today;
        return <div key={x.id} className={`fest-row${past ? ' past' : ''}${isToday ? ' today' : ''}${x.is_active ? '' : ' off'}`}>
          <div className="fest-day"><b>{x.fest_date.slice(8)}</b><small>{new Date(x.fest_date + 'T00:00:00Z').toLocaleDateString('en-IN', { weekday: 'short', timeZone: 'UTC' })}</small></div>
          <span className="fest-emo">{x.emoji ?? '🎉'}</span>
          <div style={{ flex: 1, minWidth: 0 }}><b>{hi ? (x.name_hi ?? x.name) : x.name}{x.tentative ? ' *' : ''}</b><div className="small muted">{hi ? x.name : (x.name_hi ?? '')}</div></div>
          <span className="fest-kind" style={{ color: k[1], borderColor: k[1] }}>{k[0]}</span>
          {x.is_holiday && <span className="badge b-green" title="Company holiday">{hi ? 'छुट्टी' : 'Holiday'}</span>}
          {hrOk && !x.is_holiday && !past && x.is_active && <button className="btn sm" title={hi ? 'Company holiday बनाएँ' : 'Make company holiday'} onClick={() => holiday(x)}><I.CalendarPlus size={13} /></button>}
          {admin && <button className="btn sm" onClick={() => setE({ ...x })}><I.Pencil size={13} /></button>}
        </div>; })}</div></div>)}</div>
    {e && <Modal title={e.id ? (hi ? 'त्योहार बदलें' : 'Edit festival') : (hi ? 'त्योहार जोड़ें' : 'Add festival')} onClose={() => setE(null)} footer={<>
      {e.id && <button className="btn" style={{ marginRight: 'auto' }} onClick={async () => { await api(`/festivals/${e.id}`, { method: 'PUT', body: { is_active: !e.is_active } }); setE(null); L.reload(); }}>{e.is_active ? (hi ? 'छुपाएँ' : 'Hide') : (hi ? 'वापस दिखाएँ' : 'Show again')}</button>}
      <button className="btn" onClick={() => setE(null)}>{hi ? 'रहने दो' : 'Cancel'}</button><button className="btn primary" onClick={save}>{hi ? 'सेव करें' : 'Save'}</button></>}>
      <ErrorBox e={err} /><div className="form">
        <div className="fld"><label>Date *</label><input type="date" value={e.fest_date} onChange={x => setE({ ...e, fest_date: x.target.value })} /></div>
        <div className="fld"><label>Type</label><select value={e.kind} onChange={x => setE({ ...e, kind: x.target.value })}>{Object.entries(KIND).map(([k, [l]]) => <option key={k} value={k}>{l}</option>)}</select></div>
        <div className="fld"><label>Name (English) *</label><input value={e.name} onChange={x => setE({ ...e, name: x.target.value })} placeholder="Diwali" /></div>
        <div className="fld"><label>Name (Hindi)</label><input value={e.name_hi ?? ''} onChange={x => setE({ ...e, name_hi: x.target.value })} placeholder="दीवाली" /></div>
        <div className="fld"><label>Emoji</label><input value={e.emoji ?? ''} onChange={x => setE({ ...e, emoji: x.target.value })} placeholder="🪔" maxLength={8} /></div>
        <label className="fld row" style={{ gap: 6, alignSelf: 'end' }}><input type="checkbox" checked={!!e.tentative} onChange={x => setE({ ...e, tentative: x.target.checked })} style={{ width: 'auto' }} />{hi ? 'तारीख पक्की नहीं (चाँद पर)' : 'Date not final (moon)'}</label>
      </div></Modal>}
  </>;
}
