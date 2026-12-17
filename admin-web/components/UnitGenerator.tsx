'use client';
// Unit generator inside a project: tower (wings × floors × units, a type per position) or a number range for plots /
// villas / shops / sheds. Shows a preview (how many new, which already exist) before anything is created.
import { useState } from 'react';
import * as I from 'lucide-react';
import { post } from '@/lib/api';
import { ErrorBox, Modal, useToast } from './ui';

const FACING = ['', 'East', 'West', 'North', 'South', 'North-East', 'North-West', 'South-East', 'South-West'];
const CAT: Record<string, string[]> = { plot: ['Residential plot', 'Corner plot', 'Commercial plot'], row_house: ['Row house', 'Villa', 'Bungalow'], commercial: ['Shop', 'Office', 'Showroom'],
  industrial: ['Shed', 'Industrial plot', 'Warehouse'], farm_land: ['Farm plot'], mixed: ['Flat', 'Shop', 'Office'], apartment: ['Flat'] };

export function UnitGenerator({ project, onClose, onDone }: { project: { id: number; name: string; crm_type?: string | null }; onClose: () => void; onDone: () => void }) {
  const t = project.crm_type ?? 'apartment'; const towerType = ['apartment', 'mixed', 'commercial'].includes(t);
  const [kind, setKind] = useState<'tower' | 'range'>(towerType ? 'tower' : 'range');
  const [v, setV] = useState<any>({ wings: 'A', floor_from: 1, floor_to: 10, per_floor: 4, ground_shops: false, prefix: '', from: 1, to: 20, pad: 0, category: CAT[t]?.[0] ?? '', config: '', area: '', rate: '', facing: '' });
  const [types, setTypes] = useState<any[]>([{ from: 1, to: 4, config: t === 'commercial' ? '' : '2BHK', category: t === 'commercial' ? 'Shop' : '', area: '', rate: '', facing: '' }]);
  const [pv, setPv] = useState<any>(null); const [err, setErr] = useState<any>(null); const [busy, setBusy] = useState(false); const toast = useToast();
  const body = () => kind === 'tower' ? { kind, ...v, types } : { kind: 'range', prefix: v.prefix, from: v.from, to: v.to, pad: v.pad, category: v.category, config: v.config, area: v.area, rate: v.rate, facing: v.facing };
  const run = async (dry: boolean) => { setErr(null); setBusy(true); try { const r = await post(`/crm/projects/${project.id}/units/generate`, { ...body(), dry_run: dry }); if (dry) setPv(r); else { toast(`${r.added} units added${r.skipped ? ` · ${r.skipped} already there` : ''}${r.rates_waiting_approval ? ' · prices wait for approval' : ''}`); onDone(); } } catch (e) { setErr(e); setPv(null); } finally { setBusy(false); } };
  const set = (k: string, x: any) => { setV({ ...v, [k]: x }); setPv(null); };
  const setT = (i: number, k: string, x: any) => { setTypes(types.map((r, j) => j === i ? { ...r, [k]: x } : r)); setPv(null); };
  return <Modal size="lg" title={`Unit generator – ${project.name}`} onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button>
    <button className="btn" disabled={busy} onClick={() => run(true)}><I.Eye size={14} />Preview</button>
    <button className="btn primary" disabled={busy || !pv || !pv.new} onClick={() => run(false)}><I.Plus size={14} />Create {pv?.new ?? ''} units</button></>}>
    <ErrorBox e={err} />
    <div className="own-pick mb">{([['tower', 'Building – wings × floors'], ['range', 'Plots / villas / shops – number range']] as const).map(([k, l]) => <button key={k} type="button" className={`chip-btn${kind === k ? ' on' : ''}`} onClick={() => { setKind(k); setPv(null); }}>{l}</button>)}</div>
    {kind === 'tower' ? <>
      <div className="form">
        <div className="fld"><label>Wings / blocks</label><input value={v.wings} onChange={e => set('wings', e.target.value)} placeholder="A, B" /><div className="hint">Comma between wings. Unit no. = wing + floor + unit (A101).</div></div>
        <div className="fld"><label>Floors from</label><input type="number" min={0} value={v.floor_from} onChange={e => set('floor_from', e.target.value)} /><div className="hint">0 = ground floor</div></div>
        <div className="fld"><label>Floors to</label><input type="number" value={v.floor_to} onChange={e => set('floor_to', e.target.value)} /></div>
        <div className="fld"><label>Units on each floor</label><input type="number" min={1} value={v.per_floor} onChange={e => set('per_floor', e.target.value)} /></div>
        {t === 'mixed' && <label className="fld row" style={{ gap: 6, alignSelf: 'end' }}><input type="checkbox" checked={v.ground_shops} onChange={e => set('ground_shops', e.target.checked)} style={{ width: 'auto' }} />Ground floor units are shops</label>}
      </div>
      <h4 style={{ margin: '14px 0 6px' }}>Type of each unit position on a floor</h4>
      <div className="tbl-wrap"><table className="tbl"><thead><tr><th>Units no.</th><th>Type</th><th>Category</th><th>Area sq ft</th><th>Price ₹</th><th>Facing</th><th /></tr></thead><tbody>
        {types.map((r, i) => <tr key={i}><td style={{ whiteSpace: 'nowrap' }}><input type="number" style={{ width: 56 }} value={r.from} onChange={e => setT(i, 'from', e.target.value)} /> – <input type="number" style={{ width: 56 }} value={r.to} onChange={e => setT(i, 'to', e.target.value)} /></td>
          <td><input style={{ width: 80 }} value={r.config} onChange={e => setT(i, 'config', e.target.value)} placeholder="2BHK" /></td>
          <td><select value={r.category} onChange={e => setT(i, 'category', e.target.value)}><option value="">—</option>{(CAT[t] ?? ['Flat', 'Shop', 'Office']).map(c => <option key={c}>{c}</option>)}</select></td>
          <td><input type="number" style={{ width: 80 }} value={r.area} onChange={e => setT(i, 'area', e.target.value)} /></td><td><input type="number" style={{ width: 100 }} value={r.rate} onChange={e => setT(i, 'rate', e.target.value)} /></td>
          <td><select value={r.facing} onChange={e => setT(i, 'facing', e.target.value)}>{FACING.map(f => <option key={f} value={f}>{f || '—'}</option>)}</select></td>
          <td>{types.length > 1 && <button className="btn sm" onClick={() => setTypes(types.filter((_, j) => j !== i))}><I.X size={12} /></button>}</td></tr>)}</tbody></table></div>
      <button className="btn sm mt" onClick={() => { const per = Number(v.per_floor) || 1; const last = types[types.length - 1]; let rest = types.slice(0, -1), a = { ...last }; if (Number(a.to) >= per) { const mid = Math.max(Number(a.from), Math.ceil((Number(a.from) + per) / 2) - 1); a = { ...a, to: mid }; }
        const nx = { ...a, from: Math.min(Number(a.to) + 1, per), to: per, config: /^(\d)BHK$/i.test(a.config) ? `${Number(a.config[0]) + 1}BHK` : a.config }; setTypes([...rest, a, nx]); setPv(null); }}><I.Plus size={13} />Another type (e.g. units 5–6 3BHK)</button>
    </> : <div className="form">
      <div className="fld"><label>Prefix</label><input value={v.prefix} onChange={e => set('prefix', e.target.value)} placeholder={t === 'commercial' ? 'S-' : t === 'industrial' ? 'G' : ''} /></div>
      <div className="fld"><label>Numbers from</label><input type="number" value={v.from} onChange={e => set('from', e.target.value)} /></div>
      <div className="fld"><label>Numbers to</label><input type="number" value={v.to} onChange={e => set('to', e.target.value)} /></div>
      <div className="fld"><label>Digits</label><select value={v.pad} onChange={e => set('pad', Number(e.target.value))}><option value={0}>1, 2 … 10</option><option value={2}>01, 02 …</option><option value={3}>001, 002 …</option></select></div>
      <div className="fld"><label>Category</label><select value={v.category} onChange={e => set('category', e.target.value)}><option value="">—</option>{(CAT[t] ?? ['Plot', 'Villa', 'Shop']).map(c => <option key={c}>{c}</option>)}</select></div>
      <div className="fld"><label>Type</label><input value={v.config} onChange={e => set('config', e.target.value)} placeholder={t === 'row_house' ? '3BHK' : ''} /></div>
      <div className="fld"><label>Area sq ft</label><input type="number" value={v.area} onChange={e => set('area', e.target.value)} /></div>
      <div className="fld"><label>Price ₹</label><input type="number" value={v.rate} onChange={e => set('rate', e.target.value)} /></div>
      <div className="fld"><label>Facing</label><select value={v.facing} onChange={e => set('facing', e.target.value)}>{FACING.map(f => <option key={f} value={f}>{f || '—'}</option>)}</select></div>
    </div>}
    <div className="small muted mt">Different sizes or prices for some units? Make them here, then change those units with Bulk update or the Excel sheet.</div>
    {pv && <div className="card card-in mt"><div className="card-b">
      <b>{pv.new} new units</b>{pv.existing_count ? <span className="muted"> · {pv.existing_count} already exist and will not be touched ({pv.existing.slice(0, 6).join(', ')}{pv.existing_count > 6 ? '…' : ''})</span> : null}
      <div className="row mt" style={{ gap: 4, flexWrap: 'wrap' }}>{pv.sample.map((s: any) => <span key={s.label} className="fest-chip">{s.label}{s.config ? ` · ${s.config}` : ''}{s.category && !s.config ? ` · ${s.category}` : ''}</span>)}{pv.new > pv.sample.length && <span className="small muted">…</span>}</div>
    </div></div>}
  </Modal>;
}
