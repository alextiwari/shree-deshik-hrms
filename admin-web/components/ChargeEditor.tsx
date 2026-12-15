'use client';
// Charges of one project with the charge engine: % of agreement / Jantri, fixed, per sq ft, % of other charges, area slabs, formula,
// GST on a charge, minimum / maximum, rounding. The cost sheet on the right is worked out by the server (same code as bookings).
import { Fragment, useEffect, useRef, useState } from 'react';
import * as I from 'lucide-react';
import { ErrorBox, Modal, useLoad, useToast } from './ui';
import { api, inr } from '@/lib/api';

export const CALC: Record<string, string> = { pct: '% of value', fixed: 'Fixed ₹', per_sqft: '₹ per sq ft', pct_of: '% of other charges', slab: 'Area slabs', formula: 'Formula' };
const BASE: Record<string, string> = { agreement: 'Agreement value', jantri: 'Jantri value', max_agreement_jantri: 'Higher of agreement / Jantri', price: 'Price before discount' };
const PAID: Record<string, string> = { builder: 'Builder', government: 'Government', other: 'Other' };
const COLLECT: Record<string, string> = { separate: 'Separately', booking: 'At booking', agreement: 'With agreement (30 days)', possession: 'At possession' };
const CATS = ['', 'Flat', 'Shop', 'Office', 'Row house', 'Villa', 'Plot', 'Industrial plot', 'Shed'];
export function rateText(c: any) {
  const v = Number(c.value) || 0;
  const t = c.calc === 'pct' ? `${v}% of ${BASE[c.base ?? 'agreement']?.toLowerCase()}` : c.calc === 'per_sqft' ? `₹${v}/sq ft` : c.calc === 'pct_of' ? `${v}% of ${(c.of_charges ?? []).join(' + ') || '…'}` : c.calc === 'slab' ? `${(c.slabs ?? []).length} slabs` : c.calc === 'formula' ? c.formula : inr(v);
  return t + (Number(c.gst_pct) ? ` + ${c.gst_pct}% GST` : '');
}

export function ChargeEditor({ pid, can, jantriBasis }: { pid: number; can: boolean; jantriBasis?: string }) {
  const toast = useToast(); const C = useLoad<any>(`/crm/projects/${pid}/charges`, [pid]); const U = useLoad<any[]>(`/projects-hub/${pid}/units`, [pid]);
  const [rows, setRows] = useState<any[]>([]); const [err, setErr] = useState<any>(null); const [edit, setEdit] = useState<number | null>(null); const [busy, setBusy] = useState(false);
  const [uid, setUid] = useState(''); const [area, setArea] = useState<any>(1000); const [rate, setRate] = useState<any>(2500); const [agr, setAgr] = useState<any>(''); const [opt, setOpt] = useState(false);
  const [pv, setPv] = useState<any>(null); const [pErr, setPErr] = useState(''); const tm = useRef<any>(null);
  useEffect(() => { if (C.data) setRows(C.data.charges.map((x: any) => ({ ...x }))); }, [C.data]);
  useEffect(() => { if (!uid && U.data?.length) setUid(String(U.data[0].id)); }, [U.data]);
  useEffect(() => { clearTimeout(tm.current); tm.current = setTimeout(async () => {
    try { const r = await api(`/crm/projects/${pid}/charges/preview`, { method: 'POST', body: { charges: rows, with_optional: opt, ...(uid ? { unit_id: Number(uid) } : { area: Number(area) || 0, rate: Number(rate) || 0 }), ...(Number(agr) > 0 ? { agreement: Number(agr) } : {}) } }); setPv(r); setPErr(''); }
    catch (e: any) { setPErr(e.message); } }, 350); return () => clearTimeout(tm.current); }, [rows, uid, area, rate, agr, opt, pid]);
  const set = (i: number, ch: any) => setRows(rows.map((r, j) => j === i ? { ...r, ...ch } : r));
  const move = (i: number, d: number) => { const n = [...rows]; const j = i + d; if (j < 0 || j >= n.length) return; [n[i], n[j]] = [n[j], n[i]]; setRows(n); };
  const save = async () => { setBusy(true); setErr(null); try { const r: any = await api(`/crm/projects/${pid}/charges`, { method: 'PUT', body: { charges: rows.map((x, i) => ({ ...x, sort: i })) } }); setRows(r.charges); toast('Charges saved – used in quotations, cost sheets and new bookings'); } catch (e) { setErr(e); } finally { setBusy(false); } };
  const unused = (C.data?.presets ?? []).filter((x: any) => !rows.some(r => r.name.toLowerCase() === x.name.toLowerCase()));
  const amt = (n: string) => pv?.charges.find((x: any) => x.name === n);
  const u = (U.data ?? []).find(x => String(x.id) === uid);
  return <div className="grid" style={{ gridTemplateColumns: 'minmax(0,1.7fr) minmax(0,1fr)', alignItems: 'start' }}>
    <div className="card"><div className="card-h"><I.IndianRupee size={16} /><h3>Charges configuration</h3><span className="small muted">{rows.length} charges</span>
      {can && <><button className="btn sm right" onClick={() => { setRows([...rows, { name: `New charge ${rows.length + 1}`, calc: 'fixed', value: 0, paid_to: 'builder', base: 'agreement', is_active: true, collect: 'separate' }]); setEdit(rows.length); }}><I.Plus size={14} />Create charge</button>
        <button className="btn sm primary" disabled={busy} onClick={save}><I.Check size={14} />Save</button></>}</div>
      <div className="card-b"><ErrorBox e={err} />
        <div className="tbl-wrap"><table className="tbl"><thead><tr><th>Charge</th><th>Worked out as</th><th>Paid to</th><th>For</th><th className="num">Preview</th><th></th></tr></thead><tbody>
          {rows.map((c, i) => { const a = amt(c.name); return <Fragment key={i}><tr style={{ opacity: c.is_active === false ? .5 : 1 }}>
            <td><b>{c.name}</b>{c.optional && <span className="badge plain" style={{ marginLeft: 6 }}>Optional</span>}{c.grp && <div className="small muted">{c.grp}</div>}</td>
            <td><span className="badge b-blue" style={{ marginRight: 6 }}>{CALC[c.calc]}</span><span className="small">{rateText(c)}</span></td>
            <td className="small">{PAID[c.paid_to] ?? c.paid_to}</td><td className="small">{c.applies_to || 'All units'}</td>
            <td className="num">{a ? <><b>{inr(a.amount)}</b>{a.gst_amount > 0 && <div className="small muted">incl. GST {inr(a.gst_amount)}</div>}</> : <span className="small muted">{c.optional && !opt ? 'optional' : '—'}</span>}</td>
            <td style={{ whiteSpace: 'nowrap' }}>{can && <><button className="btn sm" onClick={() => setEdit(i)} title="Edit"><I.Settings2 size={13} /></button><button className="btn sm" onClick={() => move(i, -1)} disabled={i === 0}><I.ArrowUp size={13} /></button><button className="btn sm" onClick={() => setRows(rows.filter((_, j) => j !== i))}><I.Trash2 size={13} /></button></>}</td></tr></Fragment>; })}
          {!rows.length && <tr><td colSpan={6} className="muted">No charges yet – pick from the library below or press Create charge.</td></tr>}</tbody></table></div>
        {can && unused.length > 0 && <><h3 className="mt">From the charge library</h3><div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>{unused.map((x: any) => <button key={x.name} className="btn sm" title={x.note ?? ''} onClick={() => setRows([...rows, { base: 'agreement', collect: 'separate', ...x, is_active: true }])}><I.Plus size={12} />{x.name}</button>)}</div>
          <p className="small muted">Library rates are only starting points – confirm GST, stamp duty and registration with your CA before saving.</p></>}</div></div>
    <div className="card pcc-cost"><div className="card-h"><I.Calculator size={16} /><h3>Cost sheet preview</h3></div><div className="card-b">
      <div className="form"><div className="fld full"><label>Unit</label><select value={uid} onChange={e => setUid(e.target.value)}><option value="">Type area & rate yourself</option>{(U.data ?? []).map(x => <option key={x.id} value={x.id}>{x.label} · {x.config ?? x.category ?? ''}</option>)}</select></div>
        {!uid && <><div className="fld"><label>Area (sq ft)</label><input type="number" value={area} onChange={e => setArea(e.target.value)} /></div><div className="fld"><label>Jantri rate ₹/sq ft</label><input type="number" value={rate} onChange={e => setRate(e.target.value)} /></div></>}
        <div className="fld"><label>Agreement value (optional)</label><input type="number" value={agr} onChange={e => setAgr(e.target.value)} placeholder={pv ? String(Math.round(pv.ctx.agreement)) : ''} /></div>
        <label className="fld row" style={{ gap: 6, alignSelf: 'end' }}><input type="checkbox" checked={opt} onChange={e => setOpt(e.target.checked)} style={{ width: 'auto' }} />Include optional</label></div>
      {u && <div className="small muted mt">{u.label}: {u.agreement?.area ?? '—'} sq ft ({jantriBasis ?? 'area'}) · Jantri {u.agreement?.rate ? inr(u.agreement.rate) : 'not set'}</div>}
      {pErr ? <div className="err mt">{pErr}</div> : pv && <><table className="tbl mt"><tbody><tr><td>Agreement value</td><td className="num"><b>{inr(pv.ctx.agreement)}</b></td></tr>
        {pv.ctx.jantri > 0 && pv.ctx.jantri !== pv.ctx.agreement && <tr><td className="small muted">Jantri value</td><td className="num small muted">{inr(pv.ctx.jantri)}</td></tr>}
        {pv.charges.map((c: any) => <tr key={c.name}><td>{c.name}<div className="small muted">{c.explain}</div></td><td className="num">{inr(c.amount)}</td></tr>)}</tbody></table>
        <div className="kv small"><span>Builder charges</span><span>{inr(pv.builder_charges)}</span></div><div className="kv small"><span>Government charges</span><span>{inr(pv.government_charges)}</span></div>
        <div className="pcc-total"><span>Total payable</span><b>{inr(pv.total)}</b></div></>}
      <p className="small muted" style={{ marginBottom: 0 }}>Worked out by the same engine used for quotations and bookings. Saved bookings keep their own charges until you press Recalculate on the booking.</p></div></div>
    {edit !== null && rows[edit] && <ChargeForm c={rows[edit]} others={rows.filter((_, j) => j !== edit).map(r => r.name)} vars={C.data?.vars ?? {}} onClose={() => setEdit(null)} onSet={ch => set(edit, ch)} />}
  </div>;
}

function ChargeForm({ c, others, vars, onClose, onSet }: { c: any; others: string[]; vars: Record<string, string>; onClose: () => void; onSet: (ch: any) => void }) {
  const [v, setV] = useState<any>({ ...c, slabs: c.slabs ?? [{ upto: 1000, amount: 0, per: 'fixed' }, { upto: null, amount: 0, per: 'fixed' }], of_charges: c.of_charges ?? [] });
  const f = (k: string, x: any) => setV({ ...v, [k]: x });
  return <Modal size="lg" title={`Charge · ${c.name}`} onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" onClick={() => { onSet({ ...v, slabs: v.calc === 'slab' ? v.slabs : null, of_charges: v.calc === 'pct_of' ? v.of_charges : null }); onClose(); }}><I.Check size={15} />Done</button></>}>
    <div className="form">
      <div className="fld"><label>Name</label><input value={v.name} onChange={e => f('name', e.target.value)} /></div>
      <div className="fld"><label>Group</label><input value={v.grp ?? ''} onChange={e => f('grp', e.target.value || null)} placeholder="Government & taxes" /></div>
      <div className="fld full"><label>How it is worked out</label><div className="own-pick">{Object.entries(CALC).map(([k, l]) => <button key={k} type="button" className={`chip-btn${v.calc === k ? ' on' : ''}`} onClick={() => f('calc', k)}>{l}</button>)}</div></div>
      {v.calc === 'pct' && <><div className="fld"><label>Percent</label><input type="number" value={v.value} onChange={e => f('value', e.target.value)} /></div><div className="fld"><label>Of</label><select value={v.base ?? 'agreement'} onChange={e => f('base', e.target.value)}>{Object.entries(BASE).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></div></>}
      {v.calc === 'fixed' && <div className="fld"><label>Amount ₹</label><input type="number" value={v.value} onChange={e => f('value', e.target.value)} /></div>}
      {v.calc === 'per_sqft' && <div className="fld"><label>₹ per sq ft</label><input type="number" value={v.value} onChange={e => f('value', e.target.value)} /></div>}
      {v.calc === 'pct_of' && <><div className="fld"><label>Percent</label><input type="number" value={v.value} onChange={e => f('value', e.target.value)} /></div>
        <div className="fld full"><label>Of these (added together)</label><div className="own-pick">{['Agreement value', ...others].map(n => { const on = v.of_charges.includes(n); return <button key={n} type="button" className={`chip-btn${on ? ' on' : ''}`} onClick={() => f('of_charges', on ? v.of_charges.filter((x: string) => x !== n) : [...v.of_charges, n])}>{on && <I.Check size={12} />} {n}</button>; })}</div></div></>}
      {v.calc === 'slab' && <div className="fld full"><label>Slabs by area (sq ft) – the first slab the area fits in is used</label>
        {v.slabs.map((s: any, i: number) => <div key={i} className="row mb" style={{ gap: 6 }}><span className="small">Up to</span><input type="number" value={s.upto ?? ''} placeholder="no limit" onChange={e => f('slabs', v.slabs.map((x: any, j: number) => j === i ? { ...x, upto: e.target.value === '' ? null : Number(e.target.value) } : x))} style={{ maxWidth: 120 }} />
          <input type="number" value={s.amount} onChange={e => f('slabs', v.slabs.map((x: any, j: number) => j === i ? { ...x, amount: Number(e.target.value) } : x))} style={{ maxWidth: 130 }} />
          <select value={s.per} onChange={e => f('slabs', v.slabs.map((x: any, j: number) => j === i ? { ...x, per: e.target.value } : x))} style={{ maxWidth: 170 }}><option value="fixed">₹ fixed</option><option value="per_sqft">₹ per sq ft</option><option value="pct">% of agreement</option></select>
          <button className="btn sm" onClick={() => f('slabs', v.slabs.filter((_: any, j: number) => j !== i))}><I.X size={13} /></button></div>)}
        <button className="btn sm" onClick={() => f('slabs', [...v.slabs, { upto: null, amount: 0, per: 'fixed' }])}><I.Plus size={13} />Add slab</button></div>}
      {v.calc === 'formula' && <div className="fld full"><label>Formula</label><input value={v.formula ?? ''} onChange={e => f('formula', e.target.value)} placeholder="max(agreement, jantri) * 4.9 / 100" style={{ fontFamily: 'monospace' }} />
        <div className="hint">Use + − × ÷ ( ), min( ), max( ), round(x, 100), and these words: {Object.keys(vars).map(k => <code key={k} title={vars[k]} style={{ marginRight: 6, cursor: 'pointer' }} onClick={() => f('formula', `${v.formula ?? ''}${k}`)}>{k}</code>)}. Another charge: {others.slice(0, 4).map(n => <code key={n} style={{ marginRight: 6, cursor: 'pointer' }} onClick={() => f('formula', `${v.formula ?? ''}[${n}]`)}>[{n}]</code>)}</div></div>}
      <div className="fld"><label>GST on this charge %</label><input type="number" value={v.gst_pct ?? ''} onChange={e => f('gst_pct', e.target.value === '' ? null : Number(e.target.value))} placeholder="none" /></div>
      <div className="fld"><label>Round to</label><select value={v.round_to ?? ''} onChange={e => f('round_to', e.target.value ? Number(e.target.value) : null)}><option value="">Paise</option>{[1, 10, 100, 1000].map(n => <option key={n} value={n}>₹{n}</option>)}</select></div>
      <div className="fld"><label>Minimum ₹</label><input type="number" value={v.min_amt ?? ''} onChange={e => f('min_amt', e.target.value === '' ? null : Number(e.target.value))} /></div>
      <div className="fld"><label>Maximum ₹</label><input type="number" value={v.max_amt ?? ''} onChange={e => f('max_amt', e.target.value === '' ? null : Number(e.target.value))} /></div>
      <div className="fld"><label>Paid to</label><select value={v.paid_to} onChange={e => f('paid_to', e.target.value)}>{Object.entries(PAID).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></div>
      <div className="fld"><label>Only for units of type</label><select value={v.applies_to ?? ''} onChange={e => f('applies_to', e.target.value || null)}>{CATS.map(x => <option key={x} value={x}>{x || 'All units'}</option>)}</select></div>
      <div className="fld"><label>Collect</label><select value={v.collect ?? 'separate'} onChange={e => f('collect', e.target.value)}>{Object.entries(COLLECT).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></div>
      <div className="fld row" style={{ gap: 14, alignSelf: 'end' }}><label className="row small" style={{ gap: 6 }}><input type="checkbox" checked={!!v.optional} onChange={e => f('optional', e.target.checked)} style={{ width: 'auto' }} />Optional (buyer chooses)</label><label className="row small" style={{ gap: 6 }}><input type="checkbox" checked={v.is_active !== false} onChange={e => f('is_active', e.target.checked)} style={{ width: 'auto' }} />Active</label></div>
      <div className="fld full"><label>Note</label><input value={v.note ?? ''} onChange={e => f('note', e.target.value || null)} /></div></div>
  </Modal>;
}
