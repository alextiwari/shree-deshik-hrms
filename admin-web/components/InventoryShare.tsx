'use client';
// "What is still for sale" – a staff member makes a link for one project; a customer or broker opens it without login and sees only
// the units still available (never buyers, bookings or payments). Links end after the chosen days and can be switched off.
import { useEffect, useMemo, useState } from 'react';
import { WaIcon } from '@/components/CallBtns';
import * as I from 'lucide-react';
import { ErrorBox, Modal, useLoad, useToast } from '@/components/ui';
import { post, fmtDT } from '@/lib/api';

const lakh = (n: number) => n >= 1e7 ? `₹${(n / 1e7).toFixed(2).replace(/\.?0+$/, '')} Cr` : `₹${(n / 1e5).toFixed(1).replace(/\.0$/, '')} L`;

export function InventoryShareModal({ project, onClose }: { project: { id: number; name: string }; onClose: () => void }) {
  const toast = useToast(); const L = useLoad<any[]>(`/crm/projects/${project.id}/inventory-shares`);
  const [f, setF] = useState({ days: 7, show_price: false, show_plan: true, note: '' }); const [r, setR] = useState<any>(null); const [err, setErr] = useState<any>(null);
  const url = (t: string) => `${location.origin}/inventory-share/?t=${t}`;
  const make = async () => { setErr(null); try { const x = await post(`/crm/projects/${project.id}/inventory-share`, { ...f, note: f.note || undefined }); setR(x); L.reload(); } catch (e) { setErr(e); } };
  const copy = async (t: string) => { try { await navigator.clipboard.writeText(url(t)); toast('Link copied'); } catch { toast('Could not copy – select the link and copy it', true); } };
  return <Modal title={`Share available units – ${project.name}`} onClose={onClose}>
    <ErrorBox e={err} />
    {!r ? <><p className="muted small">The customer sees only units that are still available, live – a unit booked after you share disappears from the link by itself. Buyer names, bookings and payments are never shown.</p>
      <div className="form">
        <div className="fld"><label>Link works for</label><select value={f.days} onChange={e => setF({ ...f, days: Number(e.target.value) })}>{[1, 3, 7, 15, 30].map(d => <option key={d} value={d}>{d} day{d > 1 ? 's' : ''}</option>)}</select></div>
        <div className="fld"><label className="check"><input type="checkbox" checked={f.show_price} onChange={e => setF({ ...f, show_price: e.target.checked })} />Show prices</label>
          <label className="check"><input type="checkbox" checked={f.show_plan} onChange={e => setF({ ...f, show_plan: e.target.checked })} />Show the site plan</label></div>
        <div className="fld full"><label>Message on the page (optional)</label><input value={f.note} maxLength={300} onChange={e => setF({ ...f, note: e.target.value })} placeholder="e.g. Diwali offer – free modular kitchen till 30 Nov" /></div></div>
      <button className="btn primary mt" onClick={make}><I.Link size={15} />Make link</button></> :
      <div className="card card-in"><b>{r.available} units available · link works till {fmtDT(r.expires_at)}</b>
        <div className="row mt" style={{ gap: 6 }}><input readOnly value={url(r.token)} onFocus={e => e.target.select()} style={{ flex: 1 }} /><button className="btn" onClick={() => copy(r.token)}><I.Copy size={14} />Copy</button></div>
        <div className="row mt" style={{ gap: 6 }}><a className="btn primary" target="_blank" rel="noreferrer" href={`https://wa.me/?text=${encodeURIComponent(`${r.text}\n${url(r.token)}`)}`}><WaIcon size={15} />Send on WhatsApp</a>
          <a className="btn" target="_blank" rel="noreferrer" href={url(r.token)}><I.Eye size={15} />Open</a><button className="btn ghost" onClick={() => setR(null)}>Make another</button></div></div>}
    {(L.data ?? []).length > 0 && <><h4 className="mt">Links made</h4>{L.data!.map((s: any) => { const live = !s.revoked && new Date(s.expires_at) > new Date();
      return <div key={s.token} className="kv"><span className="small">{fmtDT(s.created_at)} · {s.created_by}{s.show_price ? ' · with prices' : ''}<br /><span className="muted">opened {s.opened} time{s.opened === 1 ? '' : 's'}{s.last_opened_at ? `, last ${fmtDT(s.last_opened_at)}` : ''}</span></span>
        <span className="row" style={{ gap: 4 }}>{live ? <><button className="btn sm" onClick={() => copy(s.token)}>Copy</button><button className="btn sm" onClick={async () => { try { await post(`/crm/inventory-shares/${s.token}/revoke`); L.reload(); toast('Link switched off'); } catch (e: any) { toast(e.message, true); } }}>Switch off</button></> : <span className="badge plain">{s.revoked ? 'Switched off' : 'Ended'}</span>}</span></div>; })}</>}
  </Modal>;
}

/** Public page: /inventory-share/?t=… */
export function PublicInventory() {
  const t = typeof window !== 'undefined' ? new URLSearchParams(location.search).get('t') : null;
  const base = typeof window !== 'undefined' ? location.origin + '/api' : '';
  const [d, setD] = useState<any>(null); const [err, setErr] = useState(''); const [cat, setCat] = useState(''); const [face, setFace] = useState(''); const [sel, setSel] = useState<any>(null);
  useEffect(() => { if (!t) { setErr('This link is not complete.'); return; } fetch(`${base}/public/inventory/${encodeURIComponent(t)}`).then(async r => { const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.message || 'This link has expired.'); setD(j); }).catch(e => setErr(e.message)); }, [t, base]);
  const units: any[] = d?.units ?? [];
  const cats = useMemo(() => [...new Set(units.map(u => u.config || u.category).filter(Boolean))] as string[], [units]);
  const faces = useMemo(() => [...new Set(units.map(u => u.facing).filter(Boolean))] as string[], [units]);
  const shown = units.filter(u => (!cat || (u.config || u.category) === cat) && (!face || u.facing === face));
  const prices = units.map(u => u.rate).filter((x: any) => x > 0); const from = prices.length ? Math.min(...prices) : null;
  const img = (w: string) => `${base}/public/inventory/${encodeURIComponent(t ?? '')}/${w}`;
  if (err) return <div className="pinv-wrap"><div className="pinv-card" style={{ textAlign: 'center', padding: 40 }}><I.Clock size={36} /><h2>{err}</h2><p className="muted">Please ask us for a new link.</p></div></div>;
  if (!d) return <div className="pinv-wrap"><div className="pinv-card" style={{ textAlign: 'center', padding: 40 }}>Loading…</div></div>;
  const p = d.project;
  return <div className="pinv-wrap"><div className="pinv">
    <header className="pinv-head">{p.has_logo ? <img src={img('logo')} alt="" className="pinv-logo" /> : <img src="/sdi-mark.png" alt="" className="pinv-logo" />}
      <div><div className="pinv-co">{d.company}</div><h1>{p.name}</h1><div className="pinv-sub">{[p.location, p.address].filter(Boolean).join(' · ')}{p.rera_no ? ` · RERA ${p.rera_no}` : ''}</div></div></header>
    <div className="pinv-stats"><div><b>{units.length}</b><span>units available</span></div>{cats.length > 0 && <div><b>{cats.length}</b><span>type{cats.length > 1 ? 's' : ''}</span></div>}{from && <div><b>{lakh(from)}</b><span>starting price</span></div>}</div>
    {d.note && <div className="pinv-note"><I.Sparkles size={16} />{d.note}</div>}
    {p.has_plan && <div className="pinv-card"><h3>Site plan</h3><div className="pinv-plan"><img src={img('plan')} alt="Site plan" />
      {(d.others ?? []).filter((u: any) => Array.isArray(u.shape)).map((u: any) => <i key={'o' + u.label} className="pinv-box taken" style={box(u.shape)} />)}
      {units.filter(u => Array.isArray(u.shape)).map(u => <button key={u.label} className={`pinv-box free${sel?.label === u.label ? ' on' : ''}`} style={box(u.shape)} title={u.label} onClick={() => setSel(u)} />)}</div>
      <div className="pinv-legend"><span><i className="free" />Available</span><span><i className="taken" />Not available</span></div></div>}
    <div className="pinv-card"><div className="pinv-filters"><h3>Available units</h3>
      {cats.length > 1 && <select value={cat} onChange={e => setCat(e.target.value)}><option value="">All types</option>{cats.map(c => <option key={c}>{c}</option>)}</select>}
      {faces.length > 1 && <select value={face} onChange={e => setFace(e.target.value)}><option value="">Any facing</option>{faces.map(c => <option key={c}>{c}</option>)}</select>}</div>
      {!shown.length ? <p className="muted">No unit matches.</p> : <div className="pinv-grid">{shown.map(u => <button key={u.label} className={`pinv-unit${sel?.label === u.label ? ' on' : ''}`} onClick={() => setSel(u)}>
        <b>{u.label}</b><span>{u.config || u.category || ''}</span><small>{[u.area_sqft ? `${u.area_sqft} sq ft` : null, u.facing, u.floor != null ? `Floor ${u.floor}` : null].filter(Boolean).join(' · ')}</small>{u.rate > 0 && <em>{lakh(u.rate)}</em>}</button>)}</div>}</div>
    {sel && <div className="pinv-sheet" onClick={() => setSel(null)}><div className="pinv-card" onClick={e => e.stopPropagation()}><h3>{p.name} · {sel.label}</h3>
      {[['Type', sel.config || sel.category], ['Block / wing', sel.block], ['Floor', sel.floor], ['Facing', sel.facing], ['Area', sel.area_sqft ? `${sel.area_sqft} sq ft` : null], ['Carpet', sel.carpet_sqft ? `${sel.carpet_sqft} sq ft` : null], ['Price', sel.rate > 0 ? lakh(sel.rate) : null]].filter(x => x[1] != null && x[1] !== '').map(([k, v]) => <div key={k as string} className="kv"><span className="muted">{k}</span><b>{v}</b></div>)}
      {d.contact && <a className="btn primary mt" style={{ width: '100%' }} href={`https://wa.me/91${String(d.contact.phone).replace(/\D/g, '').slice(-10)}?text=${encodeURIComponent(`I am interested in ${p.name} – unit ${sel.label}`)}`} target="_blank" rel="noreferrer"><WaIcon size={15} />Ask about this unit</a>}
      <button className="btn mt" style={{ width: '100%' }} onClick={() => setSel(null)}>Close</button></div></div>}
    <footer className="pinv-foot">{d.contact && <a className="btn primary" href={`tel:${d.contact.phone}`}><I.Phone size={15} />Call {d.contact.name ?? 'us'}</a>}
      <span className="small muted">Live list · link valid till {fmtDT(d.expires_at)}. Prices and availability can change; please confirm before booking.</span></footer>
  </div></div>;
}
const box = (s: number[]) => ({ left: `${s[0] / 10}%`, top: `${s[1] / 10}%`, width: `${(s[2] - s[0]) / 10}%`, height: `${(s[3] - s[1]) / 10}%` });
