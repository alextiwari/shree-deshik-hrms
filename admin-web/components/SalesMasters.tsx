'use client';
// Sales → Masters: one place to add the lists used in sales forms (interest, budget, facing, documents, banks, localities,
// amenities, lead tags) and a company-wide charge library that can be copied into any project's charges.
import { ExcelSync } from './ExcelSync';
import { useState } from 'react';
import Link from 'next/link';
import * as I from 'lucide-react';
import { ErrorBox, PageHead, useLoad, useToast } from '@/components/ui';
import { post, put, inr } from '@/lib/api';
import { useApp } from '@/lib/ctx';

const KINDS: [string, string, any][] = [
  ['interest', 'Flat / unit types', I.Home], ['facing', 'Facing / direction', I.Compass], ['document_type', 'Document types', I.FileText],
  ['bank', 'Banks', I.Landmark], ['locality', 'Localities', I.MapPin], ['sublocality', 'Sub-localities', I.Map], ['street', 'Streets / roads', I.Route],
  ['direction', 'Directions', I.Navigation], ['amenity', 'Amenities', I.Trees], ['cp_designation', 'Associate designations', I.Award], ['charges', 'Charge library', I.Receipt],
];
const LINKS: [string, string][] = [['/designations/', 'Staff designations'], ['/users/', 'User types (roles)'], ['/crm/sources/', 'Lead sources'], ['/crm/charges/', 'Project charges'], ['/crm/plans/', 'Payment plans'], ['/crm/partners/', 'Channel partners'], ['/permission-center/', 'Permission center']];
const CALC: Record<string, string> = { pct: '% of agreement value', fixed: 'Fixed ₹', per_sqft: '₹ per sq ft' };

export function SalesMasters() {
  const { can } = useApp(); const edit = can('crm.leads.all', 'crm.inventory.manage', 'settings.manage');
  const [kind, setKind] = useState('interest');
  return <><PageHead title="Sales masters" sub="Add or switch off the choices used in leads, visits, bookings and documents. Changes show in the forms straight away.">{edit && <ExcelSync base="/crm/sheets/masters" name="Sales masters" onDone={() => location.reload()} />}</PageHead>
    <div className="masters">
      <div className="card masters-nav">{KINDS.map(([k, label, Ic]) => <button key={k} className={`masters-tab${kind === k ? ' on' : ''}`} onClick={() => setKind(k)}><Ic size={16} />{label}</button>)}
        <div className="masters-sep">Other settings</div>{LINKS.map(([h, l]) => <Link key={h} href={h} className="masters-tab"><I.ExternalLink size={14} />{l}</Link>)}</div>
      <div>{kind === 'charges' ? <ChargeLibrary /> : <MasterList kind={kind} label={KINDS.find(k => k[0] === kind)![1]} edit={edit} />}</div>
    </div></>;
}

function MasterList({ kind, label, edit }: { kind: string; label: string; edit: boolean }) {
  const L = useLoad<any>('/crm/masters?all=1'); const toast = useToast(); const [name, setName] = useState(''); const [err, setErr] = useState<any>(null); const [q, setQ] = useState('');
  const rows: any[] = (L.data?.[kind] ?? []).filter((r: any) => !q || r.name.toLowerCase().includes(q.toLowerCase()));
  const add = async () => { setErr(null); try { await post('/crm/masters', { kind, name }); setName(''); toast('Added'); L.reload(); } catch (x) { setErr(x); } };
  const upd = async (r: any, b: any) => { setErr(null); try { await put(`/crm/masters/${r.id}`, b); L.reload(); } catch (x) { setErr(x); } };
  const move = async (i: number, d: number) => { const a = rows[i], b = rows[i + d]; if (!a || !b) return; await upd(a, { sort: b.sort }); await upd(b, { sort: a.sort }); };
  return <div className="card"><div className="card-h"><h3>{label} ({rows.filter(r => r.is_active).length} in use)</h3><input placeholder="Search…" value={q} onChange={e => setQ(e.target.value)} style={{ maxWidth: 200 }} /></div>
    <div className="card-b"><ErrorBox e={err} />
      {edit && <div className="row mb" style={{ gap: 8 }}><input value={name} onChange={e => setName(e.target.value)} onKeyDown={e => e.key === 'Enter' && name.trim() && add()} placeholder={`New ${label.toLowerCase()}`} style={{ flex: 1 }} maxLength={80} />
        <button className="btn primary" disabled={!name.trim()} onClick={add}><I.Plus size={15} />Add</button></div>}
      {!L.data ? <div className="empty">Loading…</div> : !rows.length ? <div className="empty">Nothing here yet.</div> :
        <div className="masters-list">{rows.map((r: any, i: number) => <div key={r.id} className={`masters-row${r.is_active ? '' : ' off'}`}>
          {edit ? <input defaultValue={r.name} onBlur={e => e.target.value.trim() && e.target.value !== r.name && upd(r, { name: e.target.value })} maxLength={80} /> : <span>{r.name}</span>}
          {edit && <span className="row" style={{ gap: 4 }}>
            <button className="btn sm" title="Move up" disabled={i === 0} onClick={() => move(i, -1)}><I.ArrowUp size={13} /></button>
            <button className="btn sm" title="Move down" disabled={i === rows.length - 1} onClick={() => move(i, 1)}><I.ArrowDown size={13} /></button>
            <button className="btn sm" onClick={() => upd(r, { is_active: !r.is_active })}>{r.is_active ? 'Switch off' : 'Switch on'}</button></span>}
        </div>)}</div>}
      <p className="muted small mt">Switched-off choices stay on old records but are no longer offered in forms.</p></div></div>;
}

function ChargeLibrary() {
  const { can } = useApp(); const edit = can('crm.inventory.manage'); const toast = useToast();
  const L = useLoad<any[]>('/crm/charge-templates'); const P = useLoad<any[]>('/crm/all-projects');
  const [f, setF] = useState<any>(null); const [err, setErr] = useState<any>(null); const [pick, setPick] = useState<number[]>([]); const [proj, setProj] = useState<number[]>([]);
  const save = async () => { setErr(null); try { const b = { ...f, value: Number(f.value) || 0 }; f.id ? await put(`/crm/charge-templates/${f.id}`, b) : await post('/crm/charge-templates', b); setF(null); toast('Saved'); L.reload(); } catch (x) { setErr(x); } };
  const apply = async () => { setErr(null); try { const r: any = await post('/crm/charge-templates/apply', { template_ids: pick, project_ids: proj }); toast(`Added ${r.added} charge(s)${r.skipped ? ` · ${r.skipped} skipped (already in the project or no amount yet)` : ''}`); setPick([]); setProj([]); } catch (x) { setErr(x); } };
  const tog = (a: number[], v: number) => a.includes(v) ? a.filter(x => x !== v) : [...a, v];
  return <div className="card"><div className="card-h"><h3>Charge library</h3>{edit && <button className="btn primary" onClick={() => setF({ calc: 'fixed', paid_to: 'builder', value: '' })}><I.Plus size={15} />New charge</button>}</div>
    <div className="card-b"><p className="muted small mb">Common charges like DG set, maintenance or club house – set the amount once here and copy them into any project. Each project can still change its own amount in Project charges; every new booking then gets them in its cost sheet and payment schedule.</p>
      <ErrorBox e={err} />
      {f && <div className="card card-in mb"><div className="form">
        <div className="fld"><label>Name</label><input value={f.name ?? ''} onChange={e => setF({ ...f, name: e.target.value })} maxLength={80} /></div>
        <div className="fld"><label>How it is worked out</label><select value={f.calc} onChange={e => setF({ ...f, calc: e.target.value })}>{Object.entries(CALC).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></div>
        <div className="fld"><label>Amount / rate</label><input type="number" min={0} value={f.value} onChange={e => setF({ ...f, value: e.target.value })} /></div>
        <div className="fld"><label>Paid to</label><select value={f.paid_to} onChange={e => setF({ ...f, paid_to: e.target.value })}><option value="builder">Builder</option><option value="government">Government</option><option value="other">Other</option></select></div>
        <div className="fld"><label>Only for (category)</label><input value={f.applies_to ?? ''} onChange={e => setF({ ...f, applies_to: e.target.value })} placeholder="All units" /></div>
        <div className="fld"><label className="check"><input type="checkbox" checked={!!f.optional} onChange={e => setF({ ...f, optional: e.target.checked })} />Optional (customer chooses)</label>
          {f.id && <label className="check"><input type="checkbox" checked={f.is_active !== false} onChange={e => setF({ ...f, is_active: e.target.checked })} />In use</label>}</div>
        <div className="fld full"><label>Note</label><input value={f.note ?? ''} onChange={e => setF({ ...f, note: e.target.value })} maxLength={300} /></div></div>
        <div className="row mt"><button className="btn primary" disabled={!f.name?.trim()} onClick={save}>Save</button><button className="btn" onClick={() => setF(null)}>Cancel</button></div></div>}
      {!L.data ? <div className="empty">Loading…</div> : <div style={{ overflowX: 'auto' }}><table className="tbl"><thead><tr>{edit && <th></th>}<th>Charge</th><th>How</th><th>Amount</th><th>Paid to</th><th></th></tr></thead>
        <tbody>{L.data.map(r => <tr key={r.id} className={r.is_active ? '' : 'muted'}>{edit && <td><input type="checkbox" disabled={!r.is_active || !(r.value > 0)} checked={pick.includes(r.id)} onChange={() => setPick(tog(pick, r.id))} /></td>}
          <td><b>{r.name}</b>{r.optional && <span className="badge plain" style={{ marginLeft: 6 }}>Optional</span>}{r.note && <div className="small muted">{r.note}</div>}</td><td>{CALC[r.calc]}</td>
          <td>{r.value > 0 ? (r.calc === 'pct' ? `${r.value}%` : r.calc === 'per_sqft' ? `${inr(r.value)}/sq ft` : inr(r.value)) : <span className="badge b-amber">Set amount</span>}</td>
          <td>{r.paid_to === 'government' ? 'Government' : r.paid_to === 'other' ? 'Other' : 'Builder'}</td><td>{edit && <button className="btn sm" onClick={() => setF({ ...r })}>Edit</button>}</td></tr>)}</tbody></table></div>}
      {edit && pick.length > 0 && <div className="card card-in mt"><b>Copy {pick.length} charge(s) into projects</b>
        <div className="row mt" style={{ flexWrap: 'wrap', gap: 6 }}>{(P.data ?? []).map((p: any) => <label key={p.id} className={`chip${proj.includes(p.id) ? ' on' : ''}`}><input type="checkbox" hidden checked={proj.includes(p.id)} onChange={() => setProj(tog(proj, p.id))} />{p.name}</label>)}</div>
        <p className="small muted mt">A project that already has a charge with the same name keeps its own. Bookings already made do not change.</p>
        <button className="btn primary mt" disabled={!proj.length} onClick={apply}>Copy into {proj.length || ''} project(s)</button></div>}
    </div></div>;
}
