'use client';
import { Live3D } from './Live3D';
/* Projects 3D: clickable site plan (2D on the real layout image, 3D generated from it) or building view, plus the setup wizard
   that reads a brochure / layout PDF in the browser (pdf.js) and lets the manager check every unit before it goes live. */
import { useEffect, useMemo, useRef, useState } from 'react';
import { WaIcon } from '@/components/CallBtns';
import * as I from 'lucide-react';
import { ErrorBox, Modal, PageHead, useLoad, useToast } from '@/components/ui';
import { get, put, patch, post, upload, inr, apiBase } from '@/lib/api';
import { BookModal } from '@/components/Crm';
import { PLAN_TEMPLATES } from '@/lib/plan-templates';

type Box = [number, number, number, number];
const SC: Record<string, [string, string]> = { available: ['#22b06b', 'Available'], hold: ['#f0a32f', 'On hold'], booked: ['#e0453a', 'Booked'], sold: ['#8e44ad', 'Sold'], blocked: ['#98a1b3', 'Blocked'] };
const CATS = ['Row house', 'Villa', 'Flat', 'Shop', 'Office', 'Plot', 'Industrial plot', 'Shed', 'Other'];
const cr = (n: any) => { const x = Number(n || 0); return x >= 1e7 ? `₹${(x / 1e7).toFixed(2)} Cr` : x >= 1e5 ? `₹${(x / 1e5).toFixed(1)} L` : inr(x); };
const fileUrl = (id?: string | null) => id ? `${apiBase()}/files/${id}` : '';
/** Files need the login token: fetch them as blobs and hand out object URLs. */
function useFile(id?: string | null) {
  const [u, setU] = useState(''); useEffect(() => { let alive = true, url = ''; setU(''); if (!id) return;
    fetch(fileUrl(id), { headers: { Authorization: `Bearer ${localStorage.getItem('sdi.token') ?? ''}` } }).then(r => r.ok ? r.blob() : null).then(b => { if (b && alive) { url = URL.createObjectURL(b); setU(url); } }).catch(() => {});
    return () => { alive = false; if (url) URL.revokeObjectURL(url); }; }, [id]); return u;
}
const AM_IC = (n: string) => /pool|swim/i.test(n) ? '🏊' : /garden|lawn|park|green/i.test(n) ? '🌳' : /club/i.test(n) ? '🏛' : /play|kid|child/i.test(n) ? '🛝' : /gate|entry/i.test(n) ? '⛩' : /temple|mandir/i.test(n) ? '🛕' : /gym/i.test(n) ? '🏋' : /park/i.test(n) ? '🅿' : '⭐';

/* ------------------------------------------------------------------ 3D from the layout */
function iso(x: number, y: number, z: number): [number, number] { return [(x - y) * 0.866, (x + y) * 0.5 - z]; }
const P = (pts: [number, number][]) => pts.map(p => p[0].toFixed(1) + ',' + p[1].toFixed(1)).join(' ');
function Box3({ b, h, top, l, r, label }: { b: Box; h: number; top: string; l: string; r: string; label?: string }) {
  const [x1, y1, x2, y2] = b; const T: [number, number][] = [iso(x1, y1, h), iso(x2, y1, h), iso(x2, y2, h), iso(x1, y2, h)];
  const L: [number, number][] = [iso(x1, y2, 0), iso(x2, y2, 0), iso(x2, y2, h), iso(x1, y2, h)], R: [number, number][] = [iso(x2, y1, 0), iso(x2, y2, 0), iso(x2, y2, h), iso(x2, y1, h)];
  const c = iso((x1 + x2) / 2, (y1 + y2) / 2, h); const floors = h > 20 ? Math.max(1, Math.round(h / 18)) : 0; const w = Math.min(x2 - x1, 14) / 2; const mx = (x1 + x2) / 2;
  return <g><polygon points={P(L)} fill={l} stroke="#0003" strokeWidth={.5} /><polygon points={P(R)} fill={r} stroke="#0003" strokeWidth={.5} />
    {Array.from({ length: floors }, (_, i) => { const z = (i + .3) * h / floors; return <polygon key={i} points={P([iso(mx - w * .6, y2, z), iso(mx + w * .6, y2, z), iso(mx + w * .6, y2, z + h / floors * .45), iso(mx - w * .6, y2, z + h / floors * .45)])} fill="#9fb4c8" />; })}
    <polygon points={P(T)} fill={top} stroke="#0004" strokeWidth={.6} />{label && <text x={c[0]} y={c[1] + 3.5} className="pl-lab">{label}</text>}</g>;
}
function Layout3D({ units, plan, sel, filter, onPick, onAmenity }: { units: any[]; plan: any; sel: any; filter: string; onPick: (u: any) => void; onAmenity: (a: any) => void }) {
  const shaped = units.filter(u => Array.isArray(u.shape)); const aspect = Number(plan.aspect) || .6; const W = 1000, H = 1000 * aspect;
  const avgW = shaped.length ? shaped.reduce((a, u) => a + Math.min(u.shape[2] - u.shape[0], u.shape[3] - u.shape[1]), 0) / shaped.length : 40;
  const hOf = (u: any) => /plot/i.test(u.category ?? '') ? 2 : /shop|shed|office/i.test(u.category ?? '') ? avgW * .7 : avgW * 1.35;
  const corners = [iso(0, 0, 0), iso(W, 0, 0), iso(0, H, 0), iso(W, H, 0)]; const xs = corners.map(c => c[0]), ys = corners.map(c => c[1]);
  const vb = `${Math.min(...xs) - 20} ${Math.min(...ys) - avgW * 2.2} ${Math.max(...xs) - Math.min(...xs) + 40} ${Math.max(...ys) - Math.min(...ys) + avgW * 2.6}`;
  const items: { d: number; el: JSX.Element }[] = [];
  shaped.forEach(u => { const dim = filter && u.status !== filter; const c = SC[u.status]?.[0] ?? '#22b06b'; const b = u.shape as Box; const h = dim ? 3 : hOf(u);
    items.push({ d: b[2] + b[3], el: <g key={'u' + u.id} className={`pl-u3${sel?.id === u.id ? ' sel' : ''}`} onClick={() => onPick(u)}><title>{u.label} · {SC[u.status]?.[1]}</title><Box3 b={b} h={h} top={dim ? '#d9dde4' : c} l={dim ? '#cdd2da' : '#f3eee7'} r={dim ? '#bfc5cf' : '#ddd6cc'} label={dim ? '' : u.label} /></g> }); });
  (plan.amenities ?? []).forEach((a: any, i: number) => { if (!Array.isArray(a.box)) return; const b = a.box as Box; const flat = /pool|swim|garden|lawn|green|play|kid|park|road/i.test(a.name);
    const col = /pool|swim/i.test(a.name) ? '#3fb6e8' : /garden|lawn|green|park/i.test(a.name) ? '#7cc35a' : /play|kid/i.test(a.name) ? '#e8d3ae' : '#efe6d6';
    items.push({ d: flat ? -1e5 : b[2] + b[3], el: <g key={'a' + i} className="pl-am" onClick={() => onAmenity(a)}>{flat ? <polygon points={P([iso(b[0], b[1], 0), iso(b[2], b[1], 0), iso(b[2], b[3], 0), iso(b[0], b[3], 0)])} fill={col} /> : <Box3 b={b} h={/gate|entry/i.test(a.name) ? avgW * .8 : avgW} top={col} l="#e6dccb" r="#d3c8b4" />}</g> }); });
  items.sort((a, b) => a.d - b.d);
  const roads = (plan.roads ?? []).map((b: Box, i: number) => <polygon key={'r' + i} points={P([iso(b[0], b[1], 0), iso(b[2], b[1], 0), iso(b[2], b[3], 0), iso(b[0], b[3], 0)])} fill="#b5bbc5" />);
  const pins = (plan.amenities ?? []).filter((a: any) => Array.isArray(a.box)).map((a: any, i: number) => { const p = iso((a.box[0] + a.box[2]) / 2, (a.box[1] + a.box[3]) / 2, avgW * 1.8); return <g key={'p' + i} className="pl-pin" transform={`translate(${p[0]},${p[1]})`} onClick={() => onAmenity(a)}><circle r={avgW * .32} fill="#fff" stroke="#E06A37" strokeWidth={2} /><text y={avgW * .12} textAnchor="middle" fontSize={avgW * .34}>{a.icon || AM_IC(a.name)}</text></g>; });
  return <svg viewBox={vb} className="pl-svg pl-3d"><polygon points={P([iso(0, 0, 0), iso(W, 0, 0), iso(W, H, 0), iso(0, H, 0)])} fill="#e3ead9" />{roads}{items.map(i => i.el)}{pins}</svg>;
}
function Layout2D({ img, units, plan, sel, filter, onPick, onAmenity }: { img: string; units: any[]; plan: any; sel: any; filter: string; onPick: (u: any) => void; onAmenity: (a: any) => void }) {
  const H = 1000 * (Number(plan.aspect) || .6);
  return <svg viewBox={`0 0 1000 ${H}`} className="pl-svg">{img ? <image href={img} x={0} y={0} width={1000} height={H} /> : <rect width={1000} height={H} fill="#eef2f7" />}
    {units.filter(u => Array.isArray(u.shape)).map(u => { const [x1, y1, x2, y2] = u.shape; const dim = filter && u.status !== filter;
      return <g key={u.id} className={`pl-u2${sel?.id === u.id ? ' sel' : ''}`} onClick={() => onPick(u)}><title>{u.label} · {SC[u.status]?.[1]}</title><rect x={x1} y={y1} width={x2 - x1} height={y2 - y1} rx={2} fill={dim ? '#fff' : SC[u.status]?.[0]} fillOpacity={dim ? .7 : .42} />{!img && <text x={(x1 + x2) / 2} y={(y1 + y2) / 2 + 4} className="pl-lab">{u.label}</text>}</g>; })}
    {(plan.amenities ?? []).filter((a: any) => Array.isArray(a.box)).map((a: any, i: number) => <g key={i} className="pl-pin" transform={`translate(${(a.box[0] + a.box[2]) / 2},${(a.box[1] + a.box[3]) / 2})`} onClick={() => onAmenity(a)}><circle r={12} fill="#fff" stroke="#E06A37" strokeWidth={2} /><text y={4.5} textAnchor="middle" fontSize={12}>{a.icon || AM_IC(a.name)}</text></g>)}</svg>;
}
function Tower({ units, sel, filter, onPick }: { units: any[]; sel: any; filter: string; onPick: (u: any) => void }) {
  const fl = [...new Set(units.map(u => u.floor ?? 0))].sort((a, b) => b - a); const W = 620, fh = 30; let y = 40;
  const rows = fl.map(f => { const us = units.filter(u => (u.floor ?? 0) === f); const cw = (W - 40) / Math.max(1, us.length); const top = y; y += fh;
    return <g key={f}><text x={W + 26} y={top + 20} className="pl-fl">{f === 0 ? 'Ground' : f < 0 ? 'Basement' : f + (f === 1 ? 'st' : f === 2 ? 'nd' : f === 3 ? 'rd' : 'th')}</text>
      {us.map((u, i) => { const dim = filter && u.status !== filter; return <g key={u.id} className={`pl-u3${sel?.id === u.id ? ' sel' : ''}`} onClick={() => onPick(u)}><title>{u.label} · {SC[u.status]?.[1]}</title>
        <rect x={40 + i * cw + 2} y={top + 2} width={cw - 4} height={fh - 4} rx={3} fill={dim ? '#3a4150' : SC[u.status]?.[0]} /><rect x={40 + i * cw + 7} y={top + 6} width={Math.max(0, cw - 14)} height={6} rx={2} fill="#ffffff55" />
        <text x={40 + i * cw + cw / 2} y={top + 22} className="pl-lab" style={{ fill: '#fff', fontSize: cw < 60 ? 9 : 11 }}>{String(u.label).replace(/^Shop /i, 'S-')}</text></g>; })}</g>; });
  return <svg viewBox={`0 0 ${W + 80} ${y + 60}`} className="pl-svg"><defs><linearGradient id="plsky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#1d2d55" /><stop offset=".8" stopColor="#e48a4c" /></linearGradient></defs>
    <rect width={W + 80} height={y + 60} fill="url(#plsky)" /><rect x={30} y={30} width={W - 20} height={y - 24} rx={6} fill="#262b36" />{rows}<rect x={0} y={y + 6} width={W + 80} height={60} fill="#5a6070" /><rect x={0} y={y + 6} width={W + 80} height={5} fill="#7cc35a" /></svg>;
}

/* ------------------------------------------------------------------ page */
export function ProjectsPlan({ fixedPid }: { fixedPid?: number } = {}) {
  const toast = useToast(); const meta = useLoad<any>('/crm/meta'); const m = meta.data; const projs = useLoad<any[]>(m?.me?.manage_inventory ? '/crm/all-projects' : '/crm/projects', [m?.me?.manage_inventory]);
  const [pid, setPid] = useState<number | null>(fixedPid ?? null); const cur = fixedPid ?? pid ?? projs.data?.[0]?.id ?? null;
  const D = useLoad<any>(cur ? `/crm/projects/${cur}/plan` : null, [cur]); const p = D.data?.project; const units: any[] = D.data?.units ?? []; const plan = p?.site_plan ?? {}; const info = p?.sale_info ?? {};
  const img = useFile(p?.plan_file_id); const logo = useFile(p?.logo_file_id); const cover = useFile(p?.cover_file_id);
  const shaped = units.some(u => Array.isArray(u.shape)); const kind = plan.kind === 'tower' || (!shaped && units.some(u => u.floor != null)) ? 'tower' : shaped ? 'layout' : 'none';
  const [view, setView] = useState<'3d' | '2d' | 'model' | 'versions' | 'live'>('3d'); const [filter, setFilter] = useState(''); const [sel, setSel] = useState<any>(null); const [setup, setSetup] = useState(false); const [book, setBook] = useState<any>(null);
  useEffect(() => { setSel(null); setFilter(''); }, [cur]);
  const counts: Record<string, number> = {}; units.forEach(u => counts[u.status] = (counts[u.status] ?? 0) + 1);
  const act = async (b: any, msg: string) => { try { await patch(`/crm/units/${sel.id}`, b); toast(msg); setSel(null); D.reload(); } catch (e: any) { toast(e.message, true); } };
  const pick = (u: any) => setSel(u); const amen = (a: any) => toast(`${a.icon || AM_IC(a.name)} ${a.name}`);
  const s = sel ? units.find(u => u.id === sel.id) ?? sel : null;
  return <><PageHead title={fixedPid ? '3D & site plan' : 'Projects 3D'} sub="Site plan and building view with live status. Tap any unit to see it, hold it or book it.">
    {!fixedPid && <select value={cur ?? ''} onChange={e => setPid(Number(e.target.value))}>{(projs.data ?? []).map((x: any) => <option key={x.id} value={x.id}>{x.name}</option>)}</select>}
    {m?.me?.manage_inventory && <button className="btn primary" onClick={() => setSetup(true)}><I.FileUp size={15} />Set up from brochure / layout</button>}</PageHead>
    {!p ? <div className="card empty">{projs.data && !projs.data.length ? 'No projects yet.' : 'Loading…'}</div> : <div className="pl-grid">
      <div className="card" style={{ padding: 12 }}>
        <div className="pl-bar"><div className="seg">{kind === 'layout' && <><button className={view === '3d' ? 'on' : ''} onClick={() => setView('3d')}>🧊 3D view</button><button className={view === '2d' ? 'on' : ''} onClick={() => setView('2d')}>🗺 Layout plan</button></>}{kind === 'tower' && <button className={view !== 'model' && view !== 'versions' && view !== 'live' ? 'on' : ''} onClick={() => setView('3d')}>🏢 Building view</button>}{kind !== 'none' && <button className={view === 'live' ? 'on' : ''} onClick={() => setView('live')}>🔄 Live 3D</button>}<button className={view === 'model' ? 'on' : ''} onClick={() => setView('model')}>🧱 3D model</button>{m?.me?.manage_inventory && <button className={view === 'versions' ? 'on' : ''} onClick={() => setView('versions')}>🕘 Versions</button>}</div>
          <div className="pl-chips">{Object.entries(SC).filter(([k]) => counts[k]).map(([k, [c, n]]) => <button key={k} className={filter === k ? 'on' : ''} onClick={() => setFilter(filter === k ? '' : k)}><i style={{ background: c }} />{n} <b>{counts[k]}</b></button>)}</div></div>
        <div className="pl-canvas">{view === 'live' && kind !== 'none' ? <><Live3D units={units} plan={plan} filter={filter} onPick={pick} /><Share3D projectId={p.id} /></> : view === 'model' ? <ModelView project={p} canManage={!!m?.me?.manage_inventory} onChanged={D.reload} /> : view === 'versions' ? <PlanVersions project={p} /> : kind === 'none' ? <div className="empty" style={{ padding: 40 }}><I.Map size={30} /><br />No site plan yet for this project.{m?.me?.manage_inventory ? <><br /><button className="btn primary mt" onClick={() => setSetup(true)}>Set up from brochure / layout</button></> : ' Ask the inventory manager to add it.'}</div>
          : kind === 'tower' ? <Tower units={units} sel={s} filter={filter} onPick={pick} />
          : view === '3d' ? <Layout3D units={units} plan={plan} sel={s} filter={filter} onPick={pick} onAmenity={amen} /> : <Layout2D img={img} units={units} plan={plan} sel={s} filter={filter} onPick={pick} onAmenity={amen} />}</div>
        {plan.source && <p className="muted small" style={{ margin: '6px 2px 0' }}>Made from: {plan.source}</p>}
      </div>
      <div className="grid" style={{ gap: 12 }}>
        <div className="card"><h3 style={{ marginTop: 0 }}>Unit details</h3>{!s ? <p className="muted">Tap any unit on the plan.</p> : <>
          <div className="row" style={{ gap: 8, margin: '4px 0 10px' }}><b style={{ fontSize: 18 }}>{s.label}</b><span className="badge" style={{ background: SC[s.status]?.[0] + '22', color: SC[s.status]?.[0] }}>{SC[s.status]?.[1]}</span></div>
          <div className="pl-kv">{[['Type', s.category], ['Configuration', s.config], ['Floor', s.floor != null ? (s.floor === 0 ? 'Ground' : s.floor) : null], ['Area', s.area_sqft ? s.area_sqft + ' sq ft' : null], ['Carpet', s.carpet_sqft ? s.carpet_sqft + ' sq ft' : null], ['Saleable', s.saleable_sqft ? s.saleable_sqft + ' sq ft' : null], ['Facing', s.facing], ['Price', s.rate ? cr(s.rate) : null]].filter(x => x[1] != null && x[1] !== '').map(([k, v]: any) => <span key={k}>{k}<b>{v}</b></span>)}</div>
          {s.buyer_name && <div className="pl-note">Buyer <b>{s.buyer_name}</b>{s.booking_id ? <> · <a href={`/crm/bookings/?id=${s.booking_id}`}>booking #{s.booking_id}</a></> : null}</div>}
          {s.status === 'hold' && s.hold_until && <div className="pl-note">On hold till {new Date(s.hold_until).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })}</div>}
          <div className="row wrap mt" style={{ gap: 6 }}>{s.status === 'available' && <button className="btn sm" onClick={() => act({ status: 'hold', hold_hours: 48 }, 'On hold for 48 hours')}>Hold 48 h</button>}
            {['available', 'hold'].includes(s.status) && m?.me?.bookings && <button className="btn sm primary" onClick={() => setBook({ ...s, project_id: cur })}>Book now</button>}
            {s.status === 'hold' && <button className="btn sm" onClick={() => act({ status: 'available' }, 'Released')}>Release</button>}
            <a className="btn sm" target="_blank" rel="noreferrer" href={`https://wa.me/?text=${encodeURIComponent(`${p.name} – ${s.label}${s.config ? ' · ' + s.config : ''}${s.saleable_sqft || s.area_sqft ? ' · ' + (s.saleable_sqft || s.area_sqft) + ' sq ft' : ''}${s.rate ? ' · ' + cr(s.rate) : ''}`)}`}><WaIcon size={13} />Share</a></div></>}</div>
        <div className="card pl-info">{(logo || cover) && <div className="row" style={{ gap: 10, marginBottom: 8 }}>{logo && <img src={logo} alt="" style={{ height: 44, maxWidth: 140, objectFit: 'contain' }} />}{cover && <img src={cover} alt="" style={{ height: 64, borderRadius: 10, objectFit: 'cover', flex: 1, minWidth: 0 }} />}</div>}
          <b>{p.name}</b><div className="muted small">{[info.type, p.location].filter(Boolean).join(' · ')}</div>
          <div className="pl-kv" style={{ gridTemplateColumns: '1fr', marginTop: 8 }}>{[['Address', info.address], ['Developer', info.developer], ['Architect', info.architect], ['RERA', info.rera], ['Roads', info.roads], ['Note', info.notes], ['Booking contact', info.contacts]].filter(x => x[1]).map(([k, v]: any) => <span key={k}>{k}<b>{v}</b></span>)}</div>
          {Array.isArray(info.amenities) && info.amenities.length > 0 && <><b className="small">Amenities ({info.amenities.length})</b><div className="pl-am-list">{info.amenities.map((a: string) => <span key={a}>{AM_IC(a)} {a}</span>)}</div></>}</div>
      </div></div>}
    {setup && cur && <PlanSetup project={p ?? projs.data?.find((x: any) => x.id === cur)} units={units} onClose={() => setSetup(false)} onDone={() => { setSetup(false); D.reload(); }} />}
    {book && <BookModal unit={book} onClose={() => setBook(null)} onDone={() => { setBook(null); setSel(null); D.reload(); }} />}
  </>;
}

/* ------------------------------------------------------------------ brochure reader (in the browser) */
const AMEN_WORDS = ['Club house', 'Clubhouse', 'Gymnasium', 'Gym', 'Swimming pool', 'Landscape garden', 'Garden', "Children's play", 'Children play', 'Kids play', 'Temple', 'Mandir', 'Jogging track', 'Walking', 'Yoga', 'Banquet', 'Party lawn', 'Mini theatre', 'Theatre', 'Gazebo', 'CCTV', 'Security', '24x7 security', 'Power backup', 'Lift', 'Elevator', 'Parking', 'Rain water harvesting', 'Solar', 'Indoor games', 'Amphitheatre', 'Senior citizen', 'Fire safety', 'Intercom', 'Water supply', 'Street light', 'Drainage', 'Compound wall', 'Attractive gate', 'Entrance gate', 'Weigh bridge', 'Canteen', 'Common plot'];
type PdfPage = { n: number; thumb: string; w: number; h: number; text: string; items: { s: string; x: number; y: number; h: number }[] };
async function loadPdfJs(): Promise<any> {
  const w = window as any; if (w.__pdfjs) return w.__pdfjs;
  const mod = await import(/* webpackIgnore: true */ (location.origin + '/pdf.min.js') as any); mod.GlobalWorkerOptions.workerSrc = location.origin + '/pdf.worker.min.js'; w.__pdfjs = mod; return mod;
}
async function readPdf(file: File, onProgress: (t: string) => void) {
  const pdfjs = await loadPdfJs(); const doc = await pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise; const pages: PdfPage[] = [];
  for (let n = 1; n <= Math.min(doc.numPages, 60); n++) {
    onProgress(`Reading page ${n} of ${doc.numPages}`); const pg = await doc.getPage(n); const vp1 = pg.getViewport({ scale: 1 }); const vp = pg.getViewport({ scale: 220 / vp1.width });
    const cv = document.createElement('canvas'); cv.width = vp.width; cv.height = vp.height; await pg.render({ canvasContext: cv.getContext('2d'), viewport: vp }).promise;
    const tc = await pg.getTextContent(); const items = tc.items.filter((t: any) => t.str?.trim()).map((t: any) => ({ s: t.str.trim(), x: t.transform[4], y: vp1.height - t.transform[5], h: Math.abs(t.transform[3]) || 8 }));
    pages.push({ n, thumb: cv.toDataURL('image/jpeg', .7), w: vp1.width, h: vp1.height, items, text: lines(items).join('\n') });
  }
  return { doc, pages };
}
function lines(items: PdfPage['items']) { const rows: { y: number; t: { s: string; x: number }[] }[] = []; [...items].sort((a, b) => a.y - b.y || a.x - b.x).forEach(it => { const r = rows.find(r => Math.abs(r.y - it.y) < it.h * .6); if (r) r.t.push(it); else rows.push({ y: it.y, t: [it] }); }); return rows.map(r => r.t.sort((a, b) => a.x - b.x).map(t => t.s).join(' ')); }
function readFacts(pages: PdfPage[]) {
  const all = pages.map(p => p.text).join('\n'); const out: any = {};
  out.amenities = [...new Set(AMEN_WORDS.filter(w => new RegExp(`\\b${w.replace(/[.*+?^${}()|[\]\\']/g, '.')}\\b`, 'i').test(all)).map(w => w === 'Clubhouse' ? 'Club house' : w === 'Gym' ? 'Gymnasium' : w))].filter((w, i, a) => !(w === 'Garden' && a.includes('Landscape garden')) && !(w === 'Theatre' && a.includes('Mini theatre')));
  const addr = all.split('\n').find(l => /\b\d{6}\b/.test(l) && /(survey|road|nagar|vapi|daman|gujarat|sanjan|village|taluka|dist)/i.test(l)); if (addr) out.address = addr.trim().slice(0, 200);
  const rera = all.match(/RERA[^A-Z0-9]{0,12}([A-Z0-9/\-]{8,})/i); if (rera) out.rera = rera[1];
  const dev = all.split('\n').find(l => /(pvt\.?\s*ltd|private limited|\bLLP\b)/i.test(l)); if (dev) out.developer = dev.trim().slice(0, 120);
  const ph = [...new Set((all.match(/(?:\+91[\s-]?)?[6-9]\d{4}[\s-]?\d{5}/g) ?? []).map(x => x.replace(/\D/g, '').slice(-10)))].slice(0, 3); if (ph.length) out.contacts = ph.join(', ');
  const units: any[] = []; const seen = new Set<string>();
  for (const l of all.split('\n')) { const m = l.match(/\b(sub\s*plot|plot|unit|shop|flat|villa|row\s*house|house|office|shed)\s*[-–.:#no]*\s*([A-Z]?\d{1,4})\s+([\d,]+\.?\d*)\s*([\d,]+\.?\d*)?/i);
    if (!m) continue; const a = Number(m[3].replace(/,/g, '')), b = m[4] ? Number(m[4].replace(/,/g, '')) : NaN; const sqft = !isNaN(b) && b > a * 5 ? b : !isNaN(b) && a > b * 5 ? a : a;
    const cat = /shop/i.test(m[1]) ? 'Shop' : /flat/i.test(m[1]) ? 'Flat' : /villa|house/i.test(m[1]) ? 'Row house' : /office/i.test(m[1]) ? 'Office' : /shed/i.test(m[1]) ? 'Shed' : 'Plot';
    const label = (cat === 'Plot' ? 'P-' : cat === 'Shop' ? 'Shop ' : '') + m[2]; if (!seen.has(label) && sqft > 20 && sqft < 1e7) { seen.add(label); units.push({ label, category: cat, area_sqft: Math.round(sqft * 100) / 100 }); } }
  out.units = units; return out;
}
/** Numbers printed on the layout page become starting boxes; their size follows the spacing between neighbours. */
function autoBoxes(pg: PdfPage, known: string[]): any[] {
  const nums = pg.items.filter(t => /^(?:[A-Z]{1,2}[- ]?)?\d{1,3}$/.test(t.s) && t.h < pg.h / 25); if (nums.length < 3) return [];
  const sc = 1000 / pg.w; const pts = nums.map(t => ({ s: t.s.replace(/^0+(\d)/, '$1'), x: (t.x + t.h * .3 * t.s.length) * sc, y: (t.y - t.h * .4) * sc }));
  const dist = pts.map(a => Math.min(...pts.filter(b => b !== a).map(b => Math.hypot(a.x - b.x, a.y - b.y)))).sort((a, b) => a - b); const d = dist[Math.floor(dist.length / 2)] || 30;
  const seen = new Set<string>(); return pts.filter(p => !seen.has(p.s) && (seen.add(p.s), true)).map(p => ({ label: known.find(k => k.replace(/\D/g, '') === p.s) ?? p.s, shape: [p.x - d * .46, p.y - d * .9, p.x + d * .46, p.y + d * .5].map(v => Math.round(v * 10) / 10) }));
}

function PlanSetup({ project, units, onClose, onDone }: { project: any; units: any[]; onClose: () => void; onDone: () => void }) {
  const toast = useToast(); const [step, setStep] = useState<'start' | 'pages' | 'edit' | 'tower' | 'build'>('start'); const [busy, setBusy] = useState(''); const [err, setErr] = useState<any>(null);
  const [pdf, setPdf] = useState<{ file: File; doc: any; pages: PdfPage[] } | null>(null); const [facts, setFacts] = useState<any>({}); const [info, setInfo] = useState<any>(project?.sale_info ?? {});
  const [img, setImg] = useState<{ url: string; blob: Blob | null; aspect: number } | null>(null); const [boxes, setBoxes] = useState<any[]>([]); const [amen, setAmen] = useState<any[]>(project?.site_plan?.amenities ?? []);
  const [tpl, setTpl] = useState<any>(null);
  // undo / redo for the layout editor (a drag counts as one step)
  const [undo, setUndo] = useState<any[][]>([]); const [redo, setRedo] = useState<any[][]>([]); const lastPush = useRef(0);
  const setBoxesH = (v: any[]) => { const now = Date.now(); if (now - lastPush.current > 600) { setUndo(u => [...u.slice(-49), boxes]); setRedo([]); } lastPush.current = now; setBoxes(v); };
  const doUndo = () => { if (!undo.length) return; setRedo(r => [...r, boxes]); setBoxes(undo[undo.length - 1]); setUndo(u => u.slice(0, -1)); lastPush.current = 0; };
  const doRedo = () => { if (!redo.length) return; setUndo(u => [...u, boxes]); setBoxes(redo[redo.length - 1]); setRedo(r => r.slice(0, -1)); lastPush.current = 0; };
  useEffect(() => { if (step !== 'edit') return; const k = (e: KeyboardEvent) => { if (!(e.ctrlKey || e.metaKey)) return; if (e.key.toLowerCase() === 'z' && !e.shiftKey) { e.preventDefault(); doUndo(); } else if (e.key.toLowerCase() === 'y' || (e.key.toLowerCase() === 'z' && e.shiftKey)) { e.preventDefault(); doRedo(); } };
    window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k); });
  const fromPdf = async (f: File) => { setErr(null); setBusy('Opening the PDF…'); try { const r = await readPdf(f, setBusy); setPdf({ file: f, ...r }); const fx = readFacts(r.pages); setFacts(fx);
      setInfo((i: any) => ({ ...i, ...Object.fromEntries(Object.entries({ address: fx.address, rera: fx.rera, developer: fx.developer, contacts: fx.contacts }).filter(([, v]) => v)), amenities: fx.amenities?.length ? fx.amenities : i.amenities })); setStep('pages'); }
    catch (e: any) { setErr({ message: 'Could not read this PDF: ' + (e?.message ?? e) }); } finally { setBusy(''); } };
  const usePage = async (pg: PdfPage) => { setBusy('Preparing the layout page…'); try { const page = await pdf!.doc.getPage(pg.n); const v1 = page.getViewport({ scale: 1 }); const vp = page.getViewport({ scale: Math.min(4, 2400 / v1.width) });
      const cv = document.createElement('canvas'); cv.width = vp.width; cv.height = vp.height; await page.render({ canvasContext: cv.getContext('2d'), viewport: vp }).promise;
      const blob: Blob = await new Promise(r => cv.toBlob(b => r(b!), 'image/jpeg', .85)); setImg({ url: URL.createObjectURL(blob), blob, aspect: v1.height / v1.width });
      const known = (facts.units ?? []).map((u: any) => u.label); const auto = autoBoxes(pg, known); const merged = auto.map(b => ({ ...(facts.units ?? []).find((u: any) => u.label === b.label), ...b }));
      setBoxes(merged); toast(merged.length ? `${merged.length} units found on the page – check them` : 'No unit numbers could be read from this page – draw the units on the plan'); setStep('edit'); } finally { setBusy(''); } };
  const fromImage = (f: File) => { const url = URL.createObjectURL(f); const im = new Image(); im.onload = () => { setImg({ url, blob: f, aspect: im.naturalHeight / im.naturalWidth }); setBoxes(units.filter(u => u.shape).map(u => ({ ...u }))); setStep('edit'); }; im.src = url; };
  const applyTpl = async (t: any) => { setErr(null); setBusy('Applying…'); try {
      await put(`/crm/projects/${project.id}/plan/units`, { units: t.units }); await put(`/crm/projects/${project.id}/plan`, { site_plan: t.site_plan, sale_info: { ...info, ...t.sale_info } });
      for (const [kind, url] of [['plan', t.image], ['logo', t.logo], ['cover', t.cover]] as [string, string | undefined][]) if (url) { const b = await (await fetch(url)).blob(); await upload(`/crm/projects/${project.id}/files`, new File([b], url.split('/').pop()!, { type: b.type || 'image/jpeg' }), { kind }); }
      toast(`${project.name}: ${t.units.length} units and the plan are ready`); onDone(); } catch (e) { setErr(e); } finally { setBusy(''); } };
  const [draftFile, setDraftFile] = useState<string | null>(null);
  const saveDraft = async () => { setErr(null); setBusy('Saving draft…'); try {
      let fid = draftFile; if (!fid && img?.blob) { const r = await upload(`/crm/projects/${project.id}/files`, new File([img.blob], 'layout-draft.jpg', { type: img.blob.type || 'image/jpeg' }), { kind: 'extra' }); fid = r.file_id; setDraftFile(fid); }
      const v = await post(`/crm/projects/${project.id}/plan/draft`, { units: boxes, site_plan: { kind: 'layout', aspect: img?.aspect ?? .6, amenities: amen, source: pdf ? pdf.file.name : 'Uploaded layout image' }, sale_info: info, image_file_id: fid ?? project?.plan_file_id ?? undefined });
      toast(`Draft v${v.version} saved – the live plan is not changed`); } catch (e) { setErr(e); } finally { setBusy(''); } };
  const drafts = useLoad<any[]>(project?.id ? `/crm/projects/${project.id}/plan/versions` : null, [project?.id]);
  const openDraft = async (vid: number) => { setBusy('Opening draft…'); setErr(null); try { const v = await get(`/crm/plan-versions/${vid}`);
      if (!v.plan_file_id) throw new Error('This draft has no layout picture');
      const r = await fetch(`${apiBase()}/files/${v.plan_file_id}`, { headers: { Authorization: `Bearer ${localStorage.getItem('sdi.token') ?? ''}` } }); if (!r.ok) throw new Error('Could not open the draft picture'); const blob = await r.blob();
      setImg({ url: URL.createObjectURL(blob), blob, aspect: v.site_plan?.aspect ?? .6 }); setDraftFile(v.plan_file_id); setBoxes(v.units ?? []); setAmen(v.site_plan?.amenities ?? []); setInfo({ ...info, ...(v.sale_info ?? {}) }); setStep('edit');
    } catch (e) { setErr(e); } finally { setBusy(''); } };
  const changedInfo = () => { const old = project?.sale_info ?? {}; return ['address', 'developer', 'rera', 'contacts', 'type', 'notes'].filter(k => old[k] && info[k] !== undefined && String(info[k]) !== String(old[k])).map(k => `${k}: "${old[k]}" → "${info[k] || '(empty)'}"`); };
  const save = async () => { setErr(null); const labels = boxes.map(b => String(b.label ?? '').trim()); const dupl = labels.find((l, i) => !l || labels.indexOf(l) !== i);
    if (dupl !== undefined) { setErr({ message: dupl ? `Unit ${dupl} is drawn twice` : 'One unit has no number' }); return; }
    { const ch = changedInfo(); if (ch.length && !confirm(`These saved project details will be replaced:\n\n${ch.join('\n')}\n\nReplace them?`)) return; }
    setBusy('Saving…');
    try { await put(`/crm/projects/${project.id}/plan/units`, { units: boxes.map(b => ({ label: String(b.label).trim(), shape: b.shape, category: b.category || undefined, config: b.config || undefined, area_sqft: b.area_sqft || undefined })) });
      await put(`/crm/projects/${project.id}/plan`, { site_plan: { kind: 'layout', aspect: img?.aspect ?? .6, amenities: amen, source: pdf ? `${pdf.file.name}` : 'Uploaded layout image' }, sale_info: info });
      if (img?.blob) await upload(`/crm/projects/${project.id}/files`, new File([img.blob], 'layout.jpg', { type: img.blob.type || 'image/jpeg' }), { kind: 'plan' });
      if (pdf) await upload(`/crm/projects/${project.id}/files`, pdf.file, { kind: 'brochure' }).catch(() => toast('The brochure PDF itself could not be stored (too big?) – the plan is saved', true));
      toast(`Saved ${boxes.length} units on the plan`); onDone(); } catch (e) { setErr(e); } finally { setBusy(''); } };
  const upPic = async (kind: string, f?: File) => { if (!f) return; try { await upload(`/crm/projects/${project.id}/files`, f, { kind }); toast(kind === 'logo' ? 'Logo saved' : 'Photo saved'); } catch (e: any) { toast(e.message, true); } };
  return <Modal size="xl" title={`${project?.name} – set up from brochure / layout`} onClose={onClose} footer={step === 'edit' ? <><button className="btn sm" title="Undo (Ctrl+Z)" disabled={!undo.length} onClick={doUndo}><I.Undo2 size={14} /></button><button className="btn sm" title="Redo (Ctrl+Y)" disabled={!redo.length} onClick={doRedo}><I.Redo2 size={14} /></button><span className="muted small" style={{ marginRight: 'auto' }}>{boxes.length} units · {amen.length} amenities. Status and bookings are not changed.</span><button className="btn" onClick={() => setStep(pdf ? 'pages' : 'start')}>Back</button><button className="btn" disabled={!!busy} onClick={saveDraft}><I.Save size={14} />Save draft</button><button className="btn primary" disabled={!!busy} onClick={save}>{busy || 'Publish plan'}</button></> : undefined}>
    <ErrorBox e={err} />{busy && step !== 'edit' && <div className="pl-busy"><I.Loader2 size={16} className="spin" />{busy}</div>}
    {step === 'start' && <div className="pl-start">
      <label className="pl-drop"><input type="file" accept="application/pdf" hidden onChange={e => e.target.files?.[0] && fromPdf(e.target.files[0])} /><I.FileText size={28} /><b>Upload brochure or layout PDF</b><span className="muted small">The system reads the pages, finds amenities, address, area tables and unit numbers. You pick the layout page and check the units.</span></label>
      <label className="pl-drop"><input type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={e => e.target.files?.[0] && fromImage(e.target.files[0])} /><I.Image size={28} /><b>Upload a layout image</b><span className="muted small">A JPG / PNG of the site plan. Draw each unit once – use "Repeat" for rows.</span></label>
      {(drafts.data ?? []).some((v: any) => v.status === 'draft') && <div className="pl-drop" style={{ cursor: 'default' }}><I.FilePen size={28} /><b>Continue a saved draft</b>{(drafts.data ?? []).filter((v: any) => v.status === 'draft').slice(0, 4).map((v: any) => <button key={v.id} className="btn sm" style={{ marginTop: 6 }} onClick={() => openDraft(v.id)}>{`Draft v${v.version} · ${new Date(v.created_at).toLocaleDateString('en-IN')} · ${v.units} units`}</button>)}</div>}
      <button className="pl-drop" onClick={() => setStep('build')}><I.Building2 size={28} /><b>Create units by type</b><span className="muted small">Building (floors × flats, 1–5 BHK, shops), row houses or plots – with sizes.</span></button>
      <div className="pl-drop" style={{ cursor: 'default' }}><I.Sparkles size={28} /><b>Ready from your material</b><span className="muted small">Already read for you – pick the matching one for <b>{project?.name}</b>:</span>
        {PLAN_TEMPLATES.map(t => <button key={t.key} className="btn sm" style={{ marginTop: 6 }} disabled={!!busy} onClick={() => setTpl(t)}>{t.name}</button>)}</div>
      <div className="pl-pics"><b>Logo and photo</b><label className="btn sm"><input type="file" accept="image/*" hidden onChange={e => upPic('logo', e.target.files?.[0])} /><I.Image size={13} />Project logo</label><label className="btn sm"><input type="file" accept="image/*" hidden onChange={e => upPic('cover', e.target.files?.[0])} /><I.Camera size={13} />Main photo / render</label></div>
      {tpl && <div className="warn">Use <b>{tpl.name}</b> for <b>{project?.name}</b>? It adds or updates {tpl.units.length} units (numbers, sizes{tpl.image ? ', positions' : ''}){tpl.logo ? ', the logo and the main photo' : ''}. Status and bookings stay as they are.<div className="row mt"><button className="btn primary sm" disabled={!!busy} onClick={() => applyTpl(tpl)}>Yes, use it</button><button className="btn sm" onClick={() => setTpl(null)}>Cancel</button></div></div>}</div>}
    {step === 'pages' && pdf && <>
      <div className="pl-facts"><b>Read from {pdf.file.name}</b> · {pdf.pages.length} pages{facts.units?.length ? ` · ${facts.units.length} units in an area table` : ''}{facts.amenities?.length ? ` · ${facts.amenities.length} amenities` : ''}
        <div className="form mt">{[['address', 'Address'], ['developer', 'Developer'], ['rera', 'RERA no.'], ['contacts', 'Booking contact']].map(([k, l]) => <div className="fld" key={k}><label>{l}</label><input value={info[k] ?? ''} onChange={e => setInfo({ ...info, [k]: e.target.value })} /></div>)}
          <div className="fld full"><label>Amenities (comma separated)</label><input value={(info.amenities ?? []).join(', ')} onChange={e => setInfo({ ...info, amenities: e.target.value.split(',').map((x: string) => x.trim()).filter(Boolean) })} /></div></div>
        {!pdf.pages.some(pg => pg.items.length) && <div className="warn mt">This PDF has no readable text (the letters are drawn as pictures). The pages and plan still work – type the details above and draw the units on the next step.</div>}</div>
      {(facts.units ?? []).length > 0 && <ExtractReview rows={facts.units} onChange={u => setFacts({ ...facts, units: u })} onSaveOnly={async () => { setBusy('Saving units…'); setErr(null);
        try { await put(`/crm/projects/${project.id}/plan/units`, { units: facts.units.map((u: any) => ({ label: String(u.label).trim(), category: u.category || undefined, area_sqft: Number(u.area_sqft) || undefined })) }); toast(`${facts.units.length} units saved (no status or booking changed)`); onDone(); } catch (e) { setErr(e); } finally { setBusy(''); } }} />}
      <b className="small">Which page has the layout plan?</b><div className="pl-pages">{pdf.pages.map(pg => <button key={pg.n} onClick={() => usePage(pg)} disabled={!!busy}><img src={pg.thumb} alt="" /><span>Page {pg.n}{pg.items.filter(t => /^\d{1,3}$/.test(t.s)).length > 5 ? ' · numbers found' : ''}</span></button>)}</div></>}
    {step === 'build' && <UnitsBuilder project={project} onBack={() => setStep('start')} onDone={onDone} />}
    {step === 'edit' && img && <PlanEditor img={img} boxes={boxes} setBoxes={setBoxesH} amen={amen} setAmen={setAmen} />}
  </Modal>;
}

function PlanEditor({ img, boxes, setBoxes, amen, setAmen }: { img: { url: string; aspect: number }; boxes: any[]; setBoxes: (b: any[]) => void; amen: any[]; setAmen: (a: any[]) => void }) {
  const H = 1000 * img.aspect; const ref = useRef<SVGSVGElement>(null); const [tool, setTool] = useState<'unit' | 'amenity'>('unit'); const [drag, setDrag] = useState<number[] | null>(null); const [sel, setSel] = useState<{ k: 'u' | 'a'; i: number } | null>(null);
  const [rep, setRep] = useState({ n: 5, dir: 'right', step: 1 }); const [cat, setCat] = useState('Row house'); const [amName, setAmName] = useState('Club house');
  const pt = (e: any) => { const s = ref.current!; const r = s.getBoundingClientRect(); return [(e.clientX - r.left) / r.width * 1000, (e.clientY - r.top) / r.height * H]; };
  const next = () => { const ns = boxes.map(b => parseInt(String(b.label).replace(/\D/g, ''))).filter(n => !isNaN(n)); return String(ns.length ? Math.max(...ns) + 1 : 1); };
  const up = (e: any) => { if (!drag) return; const [x, y] = pt(e); const b = [Math.min(drag[0], x), Math.min(drag[1], y), Math.max(drag[0], x), Math.max(drag[1], y)].map(v => Math.round(v * 10) / 10); setDrag(null);
    if (b[2] - b[0] < 4 || b[3] - b[1] < 4) return; if (tool === 'unit') { setBoxes([...boxes, { label: next(), shape: b, category: cat }]); setSel({ k: 'u', i: boxes.length }); } else { setAmen([...amen, { name: amName, icon: AM_IC(amName), box: b }]); setSel({ k: 'a', i: amen.length }); } };
  const cur = sel?.k === 'u' ? boxes[sel.i] : null; const curA = sel?.k === 'a' ? amen[sel.i] : null;
  const setCur = (p: any) => { const c = [...boxes]; c[sel!.i] = { ...c[sel!.i], ...p }; setBoxes(c); };
  const repeat = () => { if (!cur) return; const [x1, y1, x2, y2] = cur.shape; const w = x2 - x1, h = y2 - y1; const base = parseInt(String(cur.label).replace(/\D/g, '')); const pre = String(cur.label).replace(/\d+$/, ''); const add: any[] = [];
    for (let k = 1; k <= rep.n; k++) { const dx = rep.dir === 'right' ? w * k : rep.dir === 'left' ? -w * k : 0, dy = rep.dir === 'down' ? h * k : rep.dir === 'up' ? -h * k : 0; add.push({ ...cur, label: pre + (base + rep.step * k), shape: [x1 + dx, y1 + dy, x2 + dx, y2 + dy].map(v => Math.round(v * 10) / 10) }); }
    setBoxes([...boxes, ...add]); };
  const nudge = (dx: number, dy: number, grow = false) => { if (!cur) return; const [a, b, c, d] = cur.shape; setCur({ shape: grow ? [a, b, c + dx, d + dy] : [a + dx, b + dy, c + dx, d + dy] }); };
  useEffect(() => { const k = (e: KeyboardEvent) => { if (!cur || /INPUT|SELECT|TEXTAREA/.test((e.target as any)?.tagName)) return; const s = e.shiftKey ? 5 : 1; const g = e.altKey;
      if (e.key === 'ArrowLeft') nudge(-s, 0, g); else if (e.key === 'ArrowRight') nudge(s, 0, g); else if (e.key === 'ArrowUp') nudge(0, -s, g); else if (e.key === 'ArrowDown') nudge(0, s, g); else if (e.key === 'Delete') { setBoxes(boxes.filter((_, i) => i !== sel!.i)); setSel(null); } else return; e.preventDefault(); };
    window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k); });
  return <div className="pl-ed"><div>
    <div className="row wrap" style={{ gap: 6, marginBottom: 8 }}><div className="seg"><button className={tool === 'unit' ? 'on' : ''} onClick={() => setTool('unit')}>▭ Draw units</button><button className={tool === 'amenity' ? 'on' : ''} onClick={() => setTool('amenity')}>⭐ Mark amenity</button></div>
      {tool === 'unit' ? <select value={cat} onChange={e => setCat(e.target.value)}>{CATS.map(c => <option key={c}>{c}</option>)}</select> : <input value={amName} onChange={e => setAmName(e.target.value)} placeholder="Amenity name" style={{ width: 170 }} />}
      <span className="muted small">Drag on the plan to draw. Arrow keys move the selected box (Shift = faster, Alt = resize).</span></div>
    <svg ref={ref} viewBox={`0 0 1000 ${H}`} className="pl-svg pl-edsvg" onMouseDown={e => { if ((e.target as any).dataset?.k) return; setDrag(pt(e)); setSel(null); }} onMouseUp={up} onMouseLeave={() => setDrag(null)}>
      <image href={img.url} x={0} y={0} width={1000} height={H} />
      {boxes.map((b, i) => { const [x1, y1, x2, y2] = b.shape; const on = sel?.k === 'u' && sel.i === i; return <g key={'b' + i}><rect data-k="u" x={x1} y={y1} width={x2 - x1} height={y2 - y1} fill={on ? '#E06A3755' : '#22b06b44'} stroke={on ? '#E06A37' : '#167a49'} strokeWidth={on ? 2 : 1} onMouseDown={e => { e.stopPropagation(); setSel({ k: 'u', i }); }} /><text x={(x1 + x2) / 2} y={(y1 + y2) / 2 + 4} className="pl-lab" style={{ pointerEvents: 'none' }}>{b.label}</text></g>; })}
      {amen.map((a, i) => { const [x1, y1, x2, y2] = a.box; const on = sel?.k === 'a' && sel.i === i; return <g key={'a' + i}><rect data-k="a" x={x1} y={y1} width={x2 - x1} height={y2 - y1} fill="#2f6fd033" stroke={on ? '#E06A37' : '#2f6fd0'} strokeDasharray="4 3" onMouseDown={e => { e.stopPropagation(); setSel({ k: 'a', i }); }} /><text x={(x1 + x2) / 2} y={(y1 + y2) / 2 + 4} className="pl-lab" style={{ pointerEvents: 'none' }}>{a.icon} {a.name}</text></g>; })}
      {drag && <rect x={drag[0]} y={drag[1]} width={1} height={1} fill="none" />}</svg></div>
    <aside className="pl-edside">{cur ? <><b>Unit {cur.label}</b>
      <div className="fld"><label>Unit number</label><input value={cur.label} onChange={e => setCur({ label: e.target.value })} /></div>
      <div className="fld"><label>Type</label><select value={cur.category ?? ''} onChange={e => setCur({ category: e.target.value })}><option value="">—</option>{CATS.map(c => <option key={c}>{c}</option>)}</select></div>
      <div className="fld"><label>Configuration</label><input value={cur.config ?? ''} onChange={e => setCur({ config: e.target.value })} placeholder="e.g. 3 BHK villa" /></div>
      <div className="fld"><label>Area (sq ft)</label><input type="number" value={cur.area_sqft ?? ''} onChange={e => setCur({ area_sqft: Number(e.target.value) || undefined })} /></div>
      <div className="pl-rep"><b className="small">Repeat this box</b><div className="row" style={{ gap: 4 }}><input type="number" min={1} max={60} value={rep.n} onChange={e => setRep({ ...rep, n: Math.max(1, Math.min(60, Number(e.target.value) || 1)) })} style={{ width: 56 }} /><select value={rep.dir} onChange={e => setRep({ ...rep, dir: e.target.value })}><option value="right">→ right</option><option value="left">← left</option><option value="down">↓ down</option><option value="up">↑ up</option></select><select value={rep.step} onChange={e => setRep({ ...rep, step: Number(e.target.value) })}><option value={1}>numbers +1</option><option value={-1}>numbers −1</option></select></div><button className="btn sm mt" onClick={repeat}>Add {rep.n} more</button></div>
      <button className="btn sm danger mt" onClick={() => { setBoxes(boxes.filter((_, i) => i !== sel!.i)); setSel(null); }}><I.Trash2 size={13} />Remove</button></>
      : curA ? <><b>Amenity</b><div className="fld"><label>Name</label><input value={curA.name} onChange={e => { const c = [...amen]; c[sel!.i] = { ...curA, name: e.target.value, icon: AM_IC(e.target.value) }; setAmen(c); }} /></div><button className="btn sm danger mt" onClick={() => { setAmen(amen.filter((_, i) => i !== sel!.i)); setSel(null); }}>Remove</button></>
      : <p className="muted small">Select a box to change its number, type or size – or draw a new one. To fill a row quickly: draw the first unit, then "Repeat".<br /><br />{boxes.length} units drawn.</p>}</aside></div>;
}

/* ------------------------------------------------------------------ create units by type */
const BHK = ['1 BHK', '2 BHK', '3 BHK', '4 BHK', '5 BHK', 'Studio', 'Penthouse'];
type Pos = { config: string; carpet: string; saleable: string };
function UnitsBuilder({ project, onBack, onDone }: { project: any; onBack: () => void; onDone: () => void }) {
  const toast = useToast(); const [kind, setKind] = useState<'building' | 'rowhouse' | 'plot'>('building'); const [err, setErr] = useState<any>(null); const [busy, setBusy] = useState(false);
  // building
  const [b, setB] = useState({ block: '', from: 1, to: 7, shops: 0, shopFloors: 1, shopArea: '', basement: false });
  const [pos, setPos] = useState<Pos[]>([{ config: '2 BHK', carpet: '', saleable: '' }, { config: '2 BHK', carpet: '', saleable: '' }, { config: '3 BHK', carpet: '', saleable: '' }, { config: '3 BHK', carpet: '', saleable: '' }]);
  // row houses / plots
  const [r, setR] = useState({ count: 20, start: 1, prefix: '', config: '3 BHK', area: '', areas: '' });
  const units = useMemo(() => {
    const out: any[] = []; const blk = b.block.trim(); const pre = blk ? blk + '-' : '';
    if (kind === 'building') {
      for (let f = 0; f < b.shopFloors && b.shops > 0; f++) for (let k = 1; k <= b.shops; k++) out.push({ label: `${pre}Shop ${f === 0 ? k : f * 100 + k}`, floor: f, category: 'Shop', config: 'Shop', block: blk || undefined, carpet_sqft: Number(b.shopArea) || undefined });
      for (let f = Math.max(1, b.from); f <= b.to; f++) pos.forEach((p, k) => out.push({ label: `${pre}${f * 100 + k + 1}`, floor: f, category: 'Flat', config: p.config, block: blk || undefined, carpet_sqft: Number(p.carpet) || undefined, saleable_sqft: Number(p.saleable) || undefined }));
    } else {
      const list = r.areas.split(/[\n,;]+/).map(x => Number(x.trim())).filter(x => x > 0);
      const n = list.length || r.count; const pre2 = r.prefix || (kind === 'plot' ? 'P-' : '');
      for (let i = 0; i < n; i++) out.push({ label: `${pre2}${r.start + i}`, category: kind === 'plot' ? 'Plot' : 'Row house', config: kind === 'plot' ? 'Plot' : r.config, area_sqft: list[i] || Number(r.area) || undefined });
    }
    return out;
  }, [kind, b, pos, r]);
  const bad = units.length === 0 || units.length > 1500 || (kind === 'building' && (b.to < Math.max(1, b.from) || pos.length === 0));
  const save = async () => { setErr(null); setBusy(true); try {
      const res = await put(`/crm/projects/${project.id}/plan/units`, { units });
      if (kind === 'building') await put(`/crm/projects/${project.id}/plan`, { site_plan: { ...(project.site_plan ?? {}), kind: 'tower', floors: b.to + 1, basement: b.basement ? 'Basement parking' : undefined, source: 'Created by type' } });
      toast(`${res.added} units added, ${res.updated} updated`); onDone(); } catch (e) { setErr(e); } finally { setBusy(false); } };
  const counts: Record<string, number> = {}; units.forEach(u => counts[u.config] = (counts[u.config] ?? 0) + 1);
  return <div><ErrorBox e={err} />
    <div className="seg" style={{ maxWidth: 520, marginBottom: 12 }}>{([['building', '🏢 Building / tower'], ['rowhouse', '🏘 Row houses / villas'], ['plot', '📍 Plots']] as const).map(([k, l]) => <button key={k} className={kind === k ? 'on' : ''} onClick={() => setKind(k)}>{l}</button>)}</div>
    {kind === 'building' ? <>
      <div className="form f3">
        <div className="fld"><label>Block / wing (optional)</label><input value={b.block} onChange={e => setB({ ...b, block: e.target.value })} placeholder="e.g. A" /></div>
        <div className="fld"><label>Flats from floor</label><input type="number" min={1} max={120} value={b.from} onChange={e => setB({ ...b, from: Number(e.target.value) || 1 })} /></div>
        <div className="fld"><label>Up to floor</label><input type="number" min={1} max={120} value={b.to} onChange={e => setB({ ...b, to: Number(e.target.value) || 1 })} /></div>
        <div className="fld"><label>Shops per floor</label><input type="number" min={0} max={60} value={b.shops} onChange={e => setB({ ...b, shops: Number(e.target.value) || 0 })} /></div>
        <div className="fld"><label>Shop floors (ground = 1)</label><input type="number" min={1} max={5} value={b.shopFloors} onChange={e => setB({ ...b, shopFloors: Math.max(1, Number(e.target.value) || 1) })} /></div>
        <div className="fld"><label>Shop carpet (sq ft)</label><input type="number" value={b.shopArea} onChange={e => setB({ ...b, shopArea: e.target.value })} /></div></div>
      <b className="small" style={{ display: 'block', marginTop: 12 }}>Flats on every floor ({pos.length}) – numbers become 101, 102 … per floor</b>
      <table className="tbl mt" style={{ maxWidth: 640 }}><thead><tr><th>Flat</th><th>Type</th><th>Carpet sq ft</th><th>Saleable sq ft</th><th /></tr></thead><tbody>{pos.map((p, i) => <tr key={i}><td>x{String(i + 1).padStart(2, '0')}</td>
        <td><select value={p.config} onChange={e => { const c = [...pos]; c[i] = { ...p, config: e.target.value }; setPos(c); }}>{BHK.map(x => <option key={x}>{x}</option>)}</select></td>
        <td><input type="number" value={p.carpet} style={{ width: 100 }} onChange={e => { const c = [...pos]; c[i] = { ...p, carpet: e.target.value }; setPos(c); }} /></td>
        <td><input type="number" value={p.saleable} style={{ width: 100 }} onChange={e => { const c = [...pos]; c[i] = { ...p, saleable: e.target.value }; setPos(c); }} /></td>
        <td><button className="btn sm ghost" onClick={() => setPos(pos.filter((_, k) => k !== i))}>✕</button></td></tr>)}</tbody></table>
      <button className="btn sm mt" onClick={() => setPos([...pos, { ...(pos[pos.length - 1] ?? { config: '2 BHK', carpet: '', saleable: '' }) }])}>+ Add a flat per floor</button>
      <label className="row mt" style={{ gap: 8 }}><input type="checkbox" checked={b.basement} onChange={e => setB({ ...b, basement: e.target.checked })} /> Has basement parking</label>
    </> : <div className="form f3">
      <div className="fld"><label>How many {kind === 'plot' ? 'plots' : 'row houses'}</label><input type="number" min={1} max={1500} value={r.count} onChange={e => setR({ ...r, count: Number(e.target.value) || 1 })} /></div>
      <div className="fld"><label>First number</label><input type="number" min={0} value={r.start} onChange={e => setR({ ...r, start: Number(e.target.value) || 0 })} /></div>
      <div className="fld"><label>Prefix</label><input value={r.prefix} onChange={e => setR({ ...r, prefix: e.target.value })} placeholder={kind === 'plot' ? 'P-' : 'e.g. RH-'} /></div>
      {kind === 'rowhouse' && <div className="fld"><label>Type</label><select value={r.config} onChange={e => setR({ ...r, config: e.target.value })}>{[...BHK, 'Villa'].map(x => <option key={x}>{x}</option>)}</select></div>}
      <div className="fld"><label>Area of each (sq ft)</label><input type="number" value={r.area} onChange={e => setR({ ...r, area: e.target.value })} /></div>
      <div className="fld full"><label>Different area for each? Paste them in order (one per line or comma) – this sets the count too</label><textarea value={r.areas} onChange={e => setR({ ...r, areas: e.target.value })} placeholder={'5230.61\n6681.16\n7710.94'} style={{ minHeight: 70 }} /></div></div>}
    <div className="pl-note mt"><b>{units.length} units will be added</b>{Object.keys(counts).length > 0 && <> – {Object.entries(counts).map(([k, n]) => `${n} × ${k}`).join(', ')}</>}. First: {units.slice(0, 4).map(u => u.label).join(', ')}{units.length > 4 ? ' …' : ''}. Existing units with the same number get the new type and size; status and bookings stay.</div>
    <div className="row mt" style={{ gap: 8 }}><button className="btn" onClick={onBack}>Back</button><button className="btn primary" disabled={bad || busy} onClick={save}>{busy ? 'Saving…' : `Create ${units.length} units`}</button></div>
  </div>;
}

/* ------------------------------------------------------------------ review of units read from the PDF (nothing is saved until the person checks it) */
function ExtractReview({ rows, onChange, onSaveOnly }: { rows: any[]; onChange: (r: any[]) => void; onSaveOnly: () => void }) {
  const areas = rows.map(r => Number(r.area_sqft) || 0).filter(Boolean).sort((a, b) => a - b); const med = areas[Math.floor(areas.length / 2)] || 0;
  const labels = rows.map(r => String(r.label).trim());
  const check = (r: any, i: number): string | null => { const a = Number(r.area_sqft); if (!String(r.label).trim()) return 'no number'; if (labels.indexOf(String(r.label).trim()) !== i) return 'same number twice';
    if (!a) return 'no area'; if (a < 100 || a > 200000) return 'area looks unusual'; if (med && (a > med * 4 || a < med / 4)) return 'very different from the others'; return null; };
  const set = (i: number, k: string, v: any) => onChange(rows.map((r, j) => j === i ? { ...r, [k]: v } : r));
  const bad = rows.filter((r, i) => check(r, i)).length;
  return <div className="card card-in mb"><div className="card-b">
    <div className="row wrap" style={{ gap: 8 }}><b>{`Units read from the PDF (${rows.length})`}</b>{bad ? <span className="badge b-yellow">{`${bad} to check`}</span> : <span className="badge b-green">All look fine</span>}
      <span className="small muted">Correct, add or remove rows. Nothing is saved until you press save. Status and bookings never change.</span></div>
    <div className="tbl-wrap mt" style={{ maxHeight: 280, overflow: 'auto' }}><table className="tbl"><thead><tr><th>Unit no.</th><th>Type</th><th>Area (sq ft)</th><th>Confidence</th><th /></tr></thead><tbody>
      {rows.map((r, i) => { const c = check(r, i); return <tr key={i} style={c ? { background: 'rgba(240,163,47,.08)' } : undefined}>
        <td><input value={r.label} onChange={e => set(i, 'label', e.target.value)} style={{ width: 90 }} /></td>
        <td><select value={r.category ?? ''} onChange={e => set(i, 'category', e.target.value)}>{CATS.map(c2 => <option key={c2}>{c2}</option>)}</select></td>
        <td><input type="number" value={r.area_sqft ?? ''} onChange={e => set(i, 'area_sqft', e.target.value)} style={{ width: 110 }} /></td>
        <td>{c ? <span className="badge b-yellow" title="Please check this value">{`Check: ${c}`}</span> : <span className="badge b-green">Read clearly</span>}</td>
        <td><button className="btn sm" onClick={() => onChange(rows.filter((_, j) => j !== i))}><I.Trash2 size={13} /></button></td></tr>; })}
    </tbody></table></div>
    <div className="row mt" style={{ gap: 6 }}><button className="btn sm" onClick={() => onChange([...rows, { label: '', category: rows[0]?.category ?? 'Plot', area_sqft: '' }])}><I.Plus size={13} />Add row</button>
      <button className="btn sm" disabled={bad > 0} title={bad ? 'Fix the rows marked “Check” first' : ''} onClick={onSaveOnly}><I.Save size={13} />Save these units only</button>
      <span className="small muted">Or pick the layout page below to place them on the plan.</span></div>
  </div></div>;
}

/* ------------------------------------------------------------------ uploaded 3D model (GLB / glTF) – shown with model-viewer, separate from the 3D drawn from the 2D plan */
let mvLoading: Promise<void> | null = null;
function loadModelViewer() { if (typeof window === 'undefined') return Promise.resolve(); if (customElements.get('model-viewer')) return Promise.resolve();
  return mvLoading ??= new Promise((res, rej) => { const sc = document.createElement('script'); sc.type = 'module'; sc.src = '/model-viewer.min.js'; sc.onload = () => res(); sc.onerror = () => { mvLoading = null; rej(new Error('3D viewer could not load')); }; document.head.appendChild(sc); }); }
export function ModelView({ project, canManage, onChanged }: { project: any; canManage: boolean; onChanged: () => void }) {
  const toast = useToast(); const url = useFile(project.model_file_id); const [ready, setReady] = useState(false); const [err, setErr] = useState<string | null>(null); const [busy, setBusy] = useState(false); const meta = project.model_meta;
  useEffect(() => { if (project.model_file_id) loadModelViewer().then(() => setReady(true)).catch(e => setErr(e.message)); }, [project.model_file_id]);
  const up = async (f?: File) => { if (!f) return; const ext = f.name.toLowerCase().split('.').pop();
    if (!['glb', 'gltf'].includes(ext ?? '')) { toast('Upload a .glb file (export from Blender / SketchUp as glTF Binary). OBJ, FBX, DWG and SKP cannot be shown in the browser.', true); return; }
    if (f.size > 100 * 1048576) { toast('The model is bigger than 100 MB – reduce textures and export again', true); return; }
    setBusy(true); try { const r = await upload(`/crm/projects/${project.id}/model`, f); toast(`3D model saved – ${r.meta.meshes} shapes`); onChanged(); } catch (e: any) { toast(e.message, true); } finally { setBusy(false); } };
  const MV: any = 'model-viewer';
  return <div>
    {project.model_file_id ? <>{err ? <div className="warn">{err}</div> : !ready || !url ? <div className="empty" style={{ padding: 40 }}><I.Loader2 size={18} className="spin" /> Loading the 3D model…</div>
      : <MV src={url} camera-controls="" auto-rotate="" touch-action="pan-y" shadow-intensity="1" exposure="1" style={{ width: '100%', height: 460, background: 'var(--c-surface-alt)', borderRadius: 12 }} alt={`${project.name} 3D model`} />}
      {meta && <div className="small muted mt">{`${meta.format ?? ''} · ${meta.meshes} shapes · ${meta.materials ?? 0} materials · ${(meta.size / 1048576).toFixed(1)} MB${meta.generator ? ' · made with ' + meta.generator : ''}`} – drag to turn, scroll / pinch to zoom.</div>}</>
      : <div className="empty" style={{ padding: 36 }}><I.Box size={30} /><br /><b>No 3D model uploaded for this project.</b><br /><span className="small muted">The 3D view of the layout is drawn from the 2D plan. A real 3D model (from the architect) can be uploaded as a GLB file – a PDF is not turned into a 3D model automatically.</span></div>}
    {canManage && <div className="row mt" style={{ gap: 6 }}><label className="btn sm"><input type="file" accept=".glb,.gltf,model/gltf-binary" hidden onChange={e => up(e.target.files?.[0])} /><I.Upload size={13} />{busy ? 'Uploading…' : project.model_file_id ? 'Replace 3D model' : 'Upload 3D model (GLB)'}</label>
      {project.model_file_id && <button className="btn sm" onClick={async () => { if (!confirm('Remove the 3D model from this project?')) return; await post(`/crm/projects/${project.id}/model/remove`); onChanged(); }}>Remove</button>}<span className="small muted">GLB / glTF, up to 100 MB</span></div>}
  </div>;
}

/* ------------------------------------------------------------------ plan versions + compare */
export function PlanVersions({ project }: { project: any }) {
  const l = useLoad<any[]>(`/crm/projects/${project.id}/plan/versions`, [project.id]); const [a, setA] = useState<number | null>(null); const [b, setB] = useState<number | null>(null); const [diff, setDiff] = useState<any>(null); const [err, setErr] = useState<any>(null);
  const compare = async () => { if (!a || !b) return; setErr(null); try { const [va, vb] = await Promise.all([get(`/crm/plan-versions/${a}`), get(`/crm/plan-versions/${b}`)]);
    const ua = new Map<string, any>((va.units ?? []).map((u: any) => [u.label, u])), ub = new Map<string, any>((vb.units ?? []).map((u: any) => [u.label, u]));
    const added = [...ub.keys()].filter(k => !ua.has(k)), removed = [...ua.keys()].filter(k => !ub.has(k));
    const moved = [...ub.keys()].filter(k => ua.has(k) && JSON.stringify(ua.get(k).shape) !== JSON.stringify(ub.get(k).shape));
    const area = [...ub.keys()].filter(k => ua.has(k) && Number(ua.get(k).area_sqft || 0) !== Number(ub.get(k).area_sqft || 0)).map(k => `${k}: ${ua.get(k).area_sqft ?? '—'} → ${ub.get(k).area_sqft ?? '—'}`);
    const am = (v: any) => (v.site_plan?.amenities ?? []).map((x: any) => x.name ?? x); const amA = am(va), amB = am(vb);
    const info = ['address', 'developer', 'rera', 'contacts'].filter(k => (va.sale_info?.[k] ?? '') !== (vb.sale_info?.[k] ?? '')).map(k => `${k}: "${va.sale_info?.[k] ?? ''}" → "${vb.sale_info?.[k] ?? ''}"`);
    setDiff({ va, vb, added, removed, moved, area, amAdded: amB.filter((x: string) => !amA.includes(x)), amRemoved: amA.filter((x: string) => !amB.includes(x)), info, planChanged: va.plan_file_id !== vb.plan_file_id }); } catch (e) { setErr(e); } };
  const list = (t: string, xs: string[]) => xs.length ? <div className="kv small"><span>{t}</span><span>{xs.slice(0, 40).join(', ')}{xs.length > 40 ? ` +${xs.length - 40}` : ''}</span></div> : null;
  return <div><ErrorBox e={l.error || err} />
    <div className="tbl-wrap"><table className="tbl"><thead><tr><th>Compare</th><th>Version</th><th>Saved</th><th>Units</th><th>Amenities</th><th>Note</th></tr></thead><tbody>
      {(l.data ?? []).map(v => <tr key={v.id}><td><input type="radio" name="va" checked={a === v.id} onChange={() => setA(v.id)} title="older" /> <input type="radio" name="vb" checked={b === v.id} onChange={() => setB(v.id)} title="newer" /></td>
        <td><b>{`v${v.version}`}</b>{v.status === 'draft' && <span className="badge b-yellow" style={{ marginLeft: 6 }}>draft</span>}</td><td className="small">{`${new Date(v.created_at).toLocaleString('en-IN')} · ${v.created_by ?? ''}`}</td><td>{v.units}</td><td>{v.amenities}</td><td className="small">{v.note ?? ''}</td></tr>)}
      {l.data && !l.data.length && <tr><td colSpan={6} className="muted">No saved versions yet – each time the plan is saved, a version is kept here.</td></tr>}
    </tbody></table></div>
    <button className="btn sm mt" disabled={!a || !b || a === b} onClick={compare}><I.GitCompare size={13} />Compare the two chosen versions</button>
    {diff && <div className="card card-in mt"><div className="card-b"><b>{`v${diff.va.version} → v${diff.vb.version}`}</b>
      {list('Units added', diff.added)}{list('Units removed', diff.removed)}{list('Units moved / reshaped', diff.moved)}{list('Area changed', diff.area)}{list('Amenities added', diff.amAdded)}{list('Amenities removed', diff.amRemoved)}{list('Project details changed', diff.info)}
      {diff.planChanged && <div className="kv small"><span>Layout picture</span><span>changed</span></div>}
      {!diff.added.length && !diff.removed.length && !diff.moved.length && !diff.area.length && !diff.amAdded.length && !diff.amRemoved.length && !diff.info.length && !diff.planChanged && <div className="muted small">No differences.</div>}
    </div></div>}
  </div>;
}

/** Link for a client: the live 3D with status only (no names, no prices). Works without login; can be turned off. */
function Share3D({ projectId }: { projectId: number }) {
  const toast = useToast(); const [link, setLink] = useState<string | null>(null);
  const make = async (off = false) => { try { const r = await post(`/crm/projects/${projectId}/share3d`, { off }); if (off) { setLink(null); toast('Client link turned off'); return; } const url = `${location.origin}/p3d/?t=${r.token}`; setLink(url); } catch (e: any) { toast(e.message, true); } };
  return <div className="row mt" style={{ gap: 6, flexWrap: 'wrap' }}>
    <button className="btn sm" onClick={() => make()}><I.Share2 size={13} />Client 3D link</button>
    {link && <><input readOnly value={link} style={{ flex: 1, minWidth: 220 }} onFocus={e => e.target.select()} />
      <a className="btn sm" style={{ background: '#25D366', color: '#fff', borderColor: '#25D366' }} href={`https://wa.me/?text=${encodeURIComponent('See our project in 3D – green units are available: ' + link)}`} target="_blank" rel="noreferrer">WhatsApp</a>
      <button className="btn sm" onClick={() => make(true)}>Turn off link</button></>}
  </div>;
}
