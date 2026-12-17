'use client';
// Pipeline board: every open lead as a card in its stage. Drag a card to another stage, tick many cards for bulk
// actions (managers), and save filters you use every day. Click a card for the full lead (call, WhatsApp, follow-up).
import { useEffect, useState } from 'react';
import * as I from 'lucide-react';
import { api, fmtDT, inr } from '@/lib/api';
import { ErrorBox, PageHead, useLoad, useToast } from './ui';
import { LeadModal, useMeta } from './Crm';
import { CallBtns } from './CallBtns';

const ST: Record<string, [string, string]> = { new: ['New', '#64748B'], very_interested: ['Very interested', '#E97039'], warm: ['Warm', '#D99000'], cold: ['Cold', '#0E7490'], in_followup: ['In follow-up', '#2F6FD1'],
  ready_to_visit: ['Ready to visit', '#7B4FD1'], visit_done: ['Visit done', '#9333EA'], negotiation: ['Negotiation', '#B91C1C'], booked: ['Booked', '#1F9D55'] };
type View = { name: string; f: any };
const KEY = 'sdi.pipelineViews';
const loadViews = (): View[] => { try { return JSON.parse(localStorage.getItem(KEY) ?? '[]'); } catch { return []; } };

export function Pipeline() {
  const meta = useMeta(); const m = meta.data; const toast = useToast();
  const [f, setF] = useState<any>({}); const qs = new URLSearchParams(Object.entries(f).filter(([, v]) => v).map(([k, v]) => [k, String(v)])).toString();
  const P = useLoad<any>(`/crm/pipeline?${qs}`, [qs]); const [sel, setSel] = useState<number[]>([]); const [drag, setDrag] = useState<number | null>(null); const [over, setOver] = useState<string | null>(null);
  const [lead, setLead] = useState<number | null>(null); const [views, setViews] = useState<View[]>([]); const [bulk, setBulk] = useState<any>({}); const [err, setErr] = useState<any>(null);
  useEffect(() => { setViews(loadViews()); }, []);
  const saveViews = (v: View[]) => { setViews(v); try { localStorage.setItem(KEY, JSON.stringify(v)); } catch {} };
  const rows: any[] = P.data?.rows ?? []; const cols: string[] = P.data?.statuses ?? [];
  const move = async (id: number, status: string) => {
    const l = rows.find(r => r.id === id); if (!l || l.status === status) return;
    if (status === 'booked') { toast('A lead becomes "Booked" when its booking is made – open the lead and press Book.', true); return; }
    try { await api(`/crm/leads/${id}`, { method: 'PATCH', body: { status } }); toast(`${l.name} → ${ST[status]?.[0] ?? status}`); P.reload(); } catch (e: any) { toast(e.message, true); }
  };
  const doBulk = async () => { setErr(null); try { const r = await api('/crm/leads/bulk', { method: 'POST', body: { ids: sel, ...Object.fromEntries(Object.entries(bulk).filter(([k, v]) => k !== 'fu' && v !== '' && v != null)) } }); toast(`${r.changed} leads changed`); setSel([]); setBulk({}); P.reload(); } catch (e) { setErr(e); } };
  const tot = (s: string) => rows.filter(r => r.status === s).length;
  return <>
    <PageHead title="Pipeline board" sub="Drag a card to move the lead to another stage. Tick cards to change many at once. Late follow-ups are red." />
    <div className="row mb" style={{ gap: 8, flexWrap: 'wrap' }}>
      <input placeholder="Search name / mobile" value={f.q ?? ''} onChange={e => setF({ ...f, q: e.target.value })} style={{ maxWidth: 200 }} />
      <select value={f.project_id ?? ''} onChange={e => setF({ ...f, project_id: e.target.value })} style={{ width: 'auto' }}><option value="">All projects</option>{(m?.projects ?? []).map((p: any) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
      <select value={f.source ?? ''} onChange={e => setF({ ...f, source: e.target.value })} style={{ width: 'auto' }}><option value="">All sources</option>{(m?.sources ?? []).map((s: string) => <option key={s}>{s}</option>)}</select>
      {m?.me.all && <select value={f.owner ?? ''} onChange={e => setF({ ...f, owner: e.target.value })} style={{ width: 'auto' }}><option value="">Everyone</option>{(m?.staff ?? []).map((s: any) => <option key={s.id} value={s.id}>{s.name}</option>)}</select>}
      <button className="btn sm" onClick={() => { const name = prompt('Name for this view (e.g. "My Ayodhya hot leads")'); if (name) saveViews([...views.filter(v => v.name !== name), { name, f }]); }}><I.BookmarkPlus size={14} />Save view</button>
      {views.map(v => <span key={v.name} className="fest-chip" style={{ cursor: 'pointer' }} onClick={() => setF(v.f)}><I.Bookmark size={12} />{v.name}<I.X size={12} onClick={e => { e.stopPropagation(); saveViews(views.filter(x => x.name !== v.name)); }} /></span>)}
    </div>
    {sel.length > 0 && m?.me.all && <div className="pl-bulk"><b>{sel.length} selected</b>
      <select value={bulk.owner_user_id ?? ''} onChange={e => setBulk({ ...bulk, owner_user_id: e.target.value ? Number(e.target.value) : '' })}><option value="">Give to…</option>{(m?.staff ?? []).map((s: any) => <option key={s.id} value={s.id}>{s.name}</option>)}</select>
      <select value={bulk.status ?? ''} onChange={e => setBulk({ ...bulk, status: e.target.value })}><option value="">Move to stage…</option>{cols.filter(c => c !== 'booked').map(c => <option key={c} value={c}>{ST[c]?.[0] ?? c}</option>)}<option value="lost">Lost</option></select>
      {bulk.status === 'lost' && <input placeholder="Reason" value={bulk.lost_reason ?? ''} onChange={e => setBulk({ ...bulk, lost_reason: e.target.value })} />}
      <label className="small">Follow-up <input type="datetime-local" value={bulk.fu ?? ''} onChange={e => setBulk({ ...bulk, fu: e.target.value, next_followup_at: e.target.value ? new Date(e.target.value).toISOString() : '' })} /></label>
      <button className="btn sm primary" onClick={doBulk}>Apply</button><button className="btn sm" onClick={() => setSel([])}>Clear</button></div>}
    <ErrorBox e={P.error ?? err} />
    <div className="pl-board">{cols.map(c => <div key={c} className={`pl-col${over === c ? ' over' : ''}`} onDragOver={e => { e.preventDefault(); setOver(c); }} onDragLeave={() => setOver(null)} onDrop={e => { e.preventDefault(); setOver(null); if (drag) move(drag, c); setDrag(null); }}>
      <div className="pl-head" style={{ borderTopColor: ST[c]?.[1] }}><b>{ST[c]?.[0] ?? c}</b><span>{tot(c)}</span></div>
      <div className="pl-cards">{rows.filter(r => r.status === c).map(r => <div key={r.id} className={`pl-card${r.late ? ' late' : ''}${sel.includes(r.id) ? ' sel' : ''}`} draggable onDragStart={() => setDrag(r.id)} onClick={() => setLead(r.id)}>
        <div className="row" style={{ gap: 6 }}>{m?.me.all && <input type="checkbox" checked={sel.includes(r.id)} onClick={e => e.stopPropagation()} onChange={e => setSel(e.target.checked ? [...sel, r.id] : sel.filter(x => x !== r.id))} style={{ width: 'auto' }} />}
          <b style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{r.name}</b><span className="pl-score" title="Lead score">{r.score}</span></div>
        <div className="small muted">{r.project ?? '—'}{r.budget ? ` · ${inr(r.budget)}` : ''}</div>
        <div className="row small" style={{ gap: 6, marginTop: 4 }}>{r.next_followup_at && <span className={r.late ? 'pl-late' : 'muted'}><I.Clock size={11} /> {fmtDT(r.next_followup_at)}</span>}<span className="right"><CallBtns phone={r.phone} /></span></div>
        {m?.me.all && r.owner && <div className="small muted">👤 {r.owner}</div>}
      </div>)}</div></div>)}</div>
    {lead && <LeadModal id={lead} onClose={() => setLead(null)} onChanged={P.reload} />}
  </>;
}
