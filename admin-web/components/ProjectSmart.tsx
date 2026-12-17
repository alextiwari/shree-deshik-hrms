'use client';
// Smart upload: drop ANY project files (brochure, price list, Excel, floor plans, layout, approvals, photos, videos, 3D model).
// Each file is recognised, its text is read inside the browser (free, nothing goes outside), the facts found are shown
// for a check, and on Save the files go to the right library folders and the details / amenities / unit types / units
// are filled. Plus "Unit types & floor plans" with the columns that fit the project type.
import { useEffect, useMemo, useState } from 'react';
import * as I from 'lucide-react';
import { fileUrl, patch, post, upload } from '@/lib/api';
import { categoryOf, findFacts, imageText, kindOf, pdfText, type Fact } from '@/lib/project-read';
import { parsePlanText, PlanOcr, SmartExcelUpload } from './SmartUpload';
import { ErrorBox, Modal, useToast } from './ui';

const SLOT_FIELD: Record<string, string> = { logo: 'logo_file_id', cover: 'cover_file_id', plan: 'plan_file_id', brochure: 'brochure_file_id' };
const LINES = ['amenities', 'about.specifications', 'about.location_advantages'];
type Row = { file: File; kind: string; category: string; use_as?: string; status: 'reading' | 'ready'; note?: string; text?: string; on: boolean };

/** Which area columns a project type needs. */
export function typeCols(t?: string | null): [string, string][] {
  if (t === 'row_house') return [['land_area', 'Plot / land area'], ['construction_area', 'Construction area'], ['carpet', 'Carpet']];
  if (t === 'plot' || t === 'farm_land') return [['land_area', 'Plot area']];
  if (t === 'industrial') return [['land_area', 'Plot area'], ['construction_area', 'Shed / construction area']];
  if (t === 'commercial') return [['carpet', 'Carpet'], ['saleable', 'Saleable / super built-up']];
  return [['carpet', 'Carpet'], ['saleable', 'Saleable / super built-up']];
}
const towerType = (t?: string | null) => ['apartment', 'mixed', 'commercial'].includes(t ?? '');

export function SmartProjectUpload({ d, onClose, onDone }: { d: any; onClose: () => void; onDone: () => void }) {
  const p = d.project; const pf = p.profile ?? {}; const toast = useToast();
  const [rows, setRows] = useState<Row[]>([]); const [prog, setProg] = useState(''); const [err, setErr] = useState<any>(null); const [busy, setBusy] = useState(false);
  const [facts, setFacts] = useState<(Fact & { on: boolean; old: any })[]>([]); const [types, setTypes] = useState<any[]>([]); const [units, setUnits] = useState<any[]>([]);
  const [excel, setExcel] = useState<File[]>([]); const [ocr, setOcr] = useState<File | null>(null); const [done, setDone] = useState<any>(null); const [drag, setDrag] = useState(false);
  const cur = (key: string) => key === 'rera_no' ? p.rera_no : key === 'amenities' ? (p.sale_info?.amenities ?? []).map((a: any) => typeof a === 'string' ? a : a.name) : pf[key.split('.')[0]]?.[key.split('.')[1]];
  const empty = (v: any) => v == null || v === '' || (Array.isArray(v) && !v.length);
  const mergeFacts = (fs: Fact[]) => setFacts(old => { const out = [...old];
    for (const f of fs) { const i = out.findIndex(x => x.key === f.key); const o = cur(f.key);
      if (i < 0) { const val = Array.isArray(f.value) && Array.isArray(o) ? f.value.filter((x: string) => !o.some((y: string) => y.toLowerCase() === x.toLowerCase())) : f.value; if (Array.isArray(val) && !val.length) continue;
        out.push({ ...f, value: val, old: o, on: empty(o) || Array.isArray(val) }); }
      else if (Array.isArray(f.value)) out[i] = { ...out[i], value: [...new Set([...out[i].value, ...f.value])] }; }
    return out; });
  const add = async (list: FileList | File[]) => {
    setErr(null); const fs = [...list].slice(0, 40);
    const nr: Row[] = fs.map(f => ({ file: f, kind: kindOf(f), ...categoryOf(f), status: kindOf(f) === 'pdf' ? 'reading' : 'ready', on: true }));
    setRows(r => [...r, ...nr]);
    for (const r of nr) {
      if (r.kind !== 'pdf') continue;
      try { setProg(`Reading ${r.file.name}…`); const text = await pdfText(r.file, setProg); const c = categoryOf(r.file, text); const x = findFacts(text, p.crm_type);
        mergeFacts(x.facts); if (x.types.length) setTypes(t => [...t, ...x.types.filter(n => !t.some(o => JSON.stringify(o) === JSON.stringify(n))).map(n => ({ ...n, on: true }))]);
        if (x.units.length) setUnits(u => [...u, ...x.units.filter((n: any) => !u.some(o => o.label === n.label))]);
        setRows(rs => rs.map(z => z.file === r.file ? { ...z, ...c, text, status: 'ready', note: text.replace(/\s/g, '').length < 40 ? 'Picture-only PDF – kept in the library' : `${x.facts.length} facts${x.types.length ? `, ${x.types.length} unit types` : ''}${x.units.length ? `, ${x.units.length} units` : ''} found` } : z));
      } catch { setRows(rs => rs.map(z => z.file === r.file ? { ...z, status: 'ready', note: 'Could not read the text – the file is still saved' } : z)); }
    }
    setProg('');
  };
  const readImg = async (f: File) => { setProg(`Reading ${f.name}…`); const t = await imageText(f, setProg); setProg(''); const cat = p.crm_type === 'row_house' ? 'Row house' : p.crm_type === 'commercial' ? 'Shop' : p.crm_type === 'plot' ? 'Plot' : 'Flat';
    const u = parsePlanText(t, cat); const x = findFacts(t, p.crm_type); if (x.types.length) setTypes(ty => [...ty, ...x.types.map(n => ({ ...n, on: true }))]);
    if (u.length) setUnits(o => [...o, ...u.filter((n: any) => !o.some(z => z.label === n.label))]); toast(u.length ? `${u.length} units found on ${f.name}` : `No unit numbers found on ${f.name}`, !u.length); };
  const areaKey = p.crm_type === 'row_house' ? 'construction_sqft' : ['plot', 'industrial', 'farm_land'].includes(p.crm_type) ? 'area_sqft' : 'carpet_sqft';

  const save = async () => {
    setBusy(true); setErr(null); const res = { files: 0, facts: 0, types: 0, units: 0, model: false, skipped: [] as string[] };
    try {
      const used = new Set<string>();
      for (const r of rows.filter(x => x.on)) {
        if (r.kind === 'excel') continue;
        setProg(`Saving ${r.file.name}…`);
        if (r.kind === 'model') { await upload(`/crm/projects/${p.id}/model`, r.file); res.model = true; continue; }
        if (r.kind === 'other') { res.skipped.push(r.file.name); continue; }
        const slot = r.use_as && !p[SLOT_FIELD[r.use_as]] && !used.has(r.use_as) ? r.use_as : undefined; if (slot) used.add(slot);
        await upload(`/projects-hub/${p.id}/docs`, r.file, { category: r.category, title: r.file.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').slice(0, 120), ...(slot ? { use_as: slot } : {}) }); res.files++;
      }
      const ch = facts.filter(f => f.on); const body: any = {}; const prof: any = {};
      for (const f of ch) {
        if (f.key === 'rera_no') { body.rera_no = String(f.value).slice(0, 80); continue; }
        if (f.key === 'amenities') { const ex = p.sale_info?.amenities ?? []; body.amenities = [...ex, ...(f.value as string[]).map(n => ({ name: n, status: 'planned', published: true }))]; continue; }
        const [s, k] = f.key.split('.'); prof[s] = prof[s] ?? { ...(pf[s] ?? {}) };
        prof[s][k] = Array.isArray(f.value) ? [...new Set([...(Array.isArray(pf[s]?.[k]) ? pf[s][k] : []), ...f.value])] : f.value;
      }
      const nt = types.filter(t => t.on).map(({ on, ...t }) => t);
      if (nt.length) prof.unit_types = { types: [...(pf.unit_types?.types ?? []), ...nt] };
      if (!p.location && (prof.location?.city || prof.location?.area)) body.location = [prof.location.area, prof.location.city].filter(Boolean).join(', ');
      if (Object.keys(prof).length) body.profile = prof;
      if (Object.keys(body).length) { setProg('Filling project details…'); await patch(`/projects-hub/${p.id}`, body); res.facts = ch.length; res.types = nt.length; }
      const us = units.filter(u => u.on && u.label); if (us.length) { setProg('Adding units…'); const r = await post(`/projects-hub/${p.id}/units/add`, { units: us.map(u => ({ label: u.label, category: u.category, config: u.config, floor: u.floor, [areaKey]: u.area })), source: 'ocr' }); res.units = r.added; }
      setDone(res); const xl = rows.filter(x => x.on && x.kind === 'excel').map(x => x.file); setExcel(xl); onDone();
    } catch (e) { setErr(e); } finally { setBusy(false); setProg(''); }
  };
  const cats: string[] = d.doc_categories;
  const set = (f: File, ch: Partial<Row>) => setRows(rows.map(r => r.file === f ? { ...r, ...ch } : r));
  const icon = (k: string) => k === 'pdf' ? <I.FileText size={18} /> : k === 'image' ? <I.Image size={18} /> : k === 'excel' ? <I.FileSpreadsheet size={18} /> : k === 'video' ? <I.Film size={18} /> : k === 'model' ? <I.Box size={18} /> : <I.File size={18} />;
  const reading = rows.some(r => r.status === 'reading');

  if (excel.length) return <SmartExcelUpload projects={[{ id: p.id, name: p.name, crm_type: p.crm_type }]} initialFile={excel[0]} onClose={() => setExcel(excel.slice(1))} onDone={() => { onDone(); setExcel(excel.slice(1)); }} />;
  if (ocr) return <PlanOcr pid={p.id} ptype={p.crm_type} initialFile={ocr} onClose={() => setOcr(null)} onDone={() => { setOcr(null); onDone(); }} />;
  return <Modal size="xl" title={`Smart upload – ${p.name}`} onClose={onClose} footer={done ? <button className="btn primary" onClick={onClose}>Done</button> : <><button className="btn" onClick={onClose}>Cancel</button>
    <button className="btn primary" disabled={busy || reading || !rows.some(r => r.on)} onClick={save}><I.Check size={15} />Save everything</button></>}>
    <ErrorBox e={err} />{prog && <div className="note small mb"><I.Loader2 size={13} className="spin" /> {prog}</div>}
    {done ? <div className="note">Saved: <b>{done.files}</b> file(s) in the library{done.model ? ', 3D model' : ''}, <b>{done.facts}</b> detail(s) filled, <b>{done.types}</b> unit type(s), <b>{done.units}</b> unit(s) added.
      {done.skipped.length > 0 && <div className="small mt">Not kept (this file type is not supported): {done.skipped.join(', ')}</div>}</div> : <>
    <label className={`pcc-slot${drag ? ' on' : ''}`} style={{ padding: rows.length ? 14 : 34 }} onDragOver={e => { e.preventDefault(); setDrag(true); }} onDragLeave={() => setDrag(false)} onDrop={e => { e.preventDefault(); setDrag(false); add(e.dataTransfer.files); }}>
      <span className="pcc-slot-ic"><I.UploadCloud size={rows.length ? 22 : 32} /></span><b>Drop files here or choose – many at once</b>
      <small>Brochure, price list, inventory Excel, floor plans, site layout, RERA / NA / 7-12 papers, photos, videos, 3D model (.glb). Read inside your browser – nothing is sent to any outside service.</small>
      <input type="file" hidden multiple accept=".pdf,.xlsx,.xls,.csv,image/*,video/mp4,.glb,.gltf" onChange={e => { if (e.target.files) add(e.target.files); e.target.value = ''; }} /></label>
    {rows.length > 0 && <><h4 style={{ margin: '14px 0 6px' }}>1. Files – where each one goes</h4><div className="tbl-wrap"><table className="tbl"><thead><tr><th /><th>File</th><th>Recognised as</th><th>What happens</th></tr></thead><tbody>
      {rows.map(r => <tr key={r.file.name + r.file.size}><td><input type="checkbox" checked={r.on} onChange={e => set(r.file, { on: e.target.checked })} /></td>
        <td><div className="row" style={{ gap: 6 }}>{icon(r.kind)}<div><b className="small">{r.file.name}</b><div className="small muted">{(r.file.size / 1048576).toFixed(1)} MB{r.note ? ` · ${r.note}` : ''}{r.status === 'reading' ? ' · reading…' : ''}</div></div></div></td>
        <td>{r.kind === 'excel' ? <span className="badge b-blue">Inventory / price list</span> : r.kind === 'model' ? <span className="badge b-blue">3D model</span> : r.kind === 'other' ? <span className="badge b-amber">Not supported</span>
          : <select value={r.category} onChange={e => set(r.file, { category: e.target.value })}>{[...new Set([...cats, r.category])].map(c => <option key={c}>{c}</option>)}</select>}</td>
        <td className="small">{r.kind === 'excel' ? 'Opens the inventory check after Save (units, areas, prices)' : r.kind === 'model' ? 'Becomes the project 3D model' : r.kind === 'other' ? 'Use PDF, Excel, JPG/PNG, MP4 or GLB'
          : <>{`Library → ${r.category}`}{r.use_as && !p[SLOT_FIELD[r.use_as]] ? ` · also the project ${r.use_as}` : ''}
            {r.kind === 'image' && /plan|layout/i.test(r.category) && <button className="btn sm" style={{ marginLeft: 6 }} onClick={() => readImg(r.file)}><I.ScanText size={12} />Read unit numbers</button>}</>}</td></tr>)}</tbody></table></div></>}
    {facts.length > 0 && <><h4 style={{ margin: '14px 0 6px' }}>2. Details found – tick what to fill</h4><div className="small muted mb">Empty fields are ticked. A filled field is changed only if you tick it. Lists (amenities, specifications…) only add new lines.</div>
      <div className="tbl-wrap"><table className="tbl"><thead><tr><th /><th>Field</th><th>Now</th><th>Found</th></tr></thead><tbody>
        {facts.map((f, i) => <tr key={f.key}><td><input type="checkbox" checked={f.on} onChange={e => setFacts(facts.map((x, j) => j === i ? { ...x, on: e.target.checked } : x))} /></td><td><b>{f.label}</b></td>
          <td className="small muted">{Array.isArray(f.old) ? `${f.old.length} item(s)` : String(f.old ?? '—')}</td>
          <td>{LINES.includes(f.key) ? <textarea rows={Math.min(6, f.value.length)} value={f.value.join('\n')} onChange={e => setFacts(facts.map((x, j) => j === i ? { ...x, value: e.target.value.split('\n').filter(Boolean) } : x))} />
            : <input value={f.value} onChange={e => setFacts(facts.map((x, j) => j === i ? { ...x, value: e.target.value } : x))} />}</td></tr>)}</tbody></table></div></>}
    {types.length > 0 && <><h4 style={{ margin: '14px 0 6px' }}>3. Unit types found</h4><div className="tbl-wrap"><table className="tbl"><thead><tr><th /><th>Type</th>{typeCols(p.crm_type).map(([k, l]) => <th key={k} className="num">{l} (sq ft)</th>)}</tr></thead><tbody>
      {types.map((t, i) => <tr key={i}><td><input type="checkbox" checked={t.on} onChange={e => setTypes(types.map((x, j) => j === i ? { ...x, on: e.target.checked } : x))} /></td><td><input value={t.name} onChange={e => setTypes(types.map((x, j) => j === i ? { ...x, name: e.target.value } : x))} style={{ maxWidth: 120 }} /></td>
        {typeCols(p.crm_type).map(([k]) => <td key={k} className="num"><input type="number" value={t[k] ?? ''} onChange={e => setTypes(types.map((x, j) => j === i ? { ...x, [k]: e.target.value === '' ? null : Number(e.target.value) } : x))} style={{ maxWidth: 100 }} /></td>)}</tr>)}</tbody></table></div></>}
    {units.length > 0 && <><h4 style={{ margin: '14px 0 6px' }}>4. Units found ({units.filter(u => u.on).length} ticked) – numbers already in the project are skipped</h4><div className="tbl-wrap" style={{ maxHeight: 260 }}><table className="tbl"><thead><tr><th /><th>Unit</th><th>Type</th><th className="num">Area sq ft</th><th>Floor</th></tr></thead><tbody>
      {units.map((u, i) => <tr key={u.label}><td><input type="checkbox" checked={u.on} onChange={e => setUnits(units.map((x, j) => j === i ? { ...x, on: e.target.checked } : x))} /></td><td>{u.label}</td><td>{u.config ?? u.category}</td><td className="num">{u.area ?? '—'}</td><td>{u.floor ?? '—'}</td></tr>)}</tbody></table></div></>}
    {rows.length > 0 && !reading && <div className="small muted mt">Check everything above – nothing is saved until "Save everything". Excel files open the inventory check right after.</div>}</>}
  </Modal>;
}

/** Details → Unit types & floor plans: the columns that fit the project type; each type can have its floor plan picture. */
export function UnitTypes({ d, reload }: { d: any; reload: () => void }) {
  const p = d.project; const can = d.edit_allowed; const toast = useToast(); const cols = typeCols(p.crm_type); const tower = towerType(p.crm_type);
  const base = useMemo(() => p.profile?.unit_types?.types ?? [], [p]); const [rows, setRows] = useState<any[]>(base); const [err, setErr] = useState<any>(null);
  useEffect(() => setRows(base), [base]);
  const plans = d.docs.filter((x: any) => x.file_id && (/^image\//.test(x.mime_type ?? '') || x.mime_type === 'application/pdf'));
  const dirty = JSON.stringify(rows) !== JSON.stringify(base);
  const set = (i: number, k: string, v: any) => setRows(rows.map((r, j) => j === i ? { ...r, [k]: v } : r));
  const save = async () => { setErr(null); try { await patch(`/projects-hub/${p.id}`, { profile: { unit_types: { types: rows.filter(r => r.name?.trim()) } } }); toast('Unit types saved'); reload(); } catch (e) { setErr(e); } };
  const upPlan = async (i: number, f: File) => { try { const r = await upload(`/projects-hub/${p.id}/docs`, f, { category: 'Floor plans', title: `${rows[i].name || 'Unit'} floor plan` }); set(i, 'plan_doc_id', r.id); reload(); } catch (e) { setErr(e); } };
  const doc = (id: any) => d.docs.find((x: any) => x.id === Number(id));
  const blank = { name: '', config: '', count: null, price: null, ...(tower ? { floors: '' } : {}) };
  return <div className="card pc-sec"><div className="card-h"><I.LayoutPanelTop size={16} /><h3>Unit types & floor plans</h3>
    <span className="small muted">{p.crm_type === 'row_house' ? 'Row house / villa: plot (land) area and construction area' : tower ? 'Building: which floors have this type' : 'Plot sizes'}</span>
    {can && <button className={`btn sm ${dirty ? 'primary' : ''} right`} disabled={!dirty} onClick={save}><I.Check size={13} />Save</button>}</div>
    <div className="card-b"><ErrorBox e={err} /><div className="tbl-wrap"><table className="tbl"><thead><tr><th>Type name</th><th>BHK / kind</th>{cols.map(([k, l]) => <th key={k} className="num">{l} sq ft</th>)}{tower && <th>Floors</th>}<th className="num">No. of units</th><th className="num">Price from ₹</th><th>Floor plan</th><th /></tr></thead><tbody>
      {rows.map((r, i) => { const pd = doc(r.plan_doc_id); return <tr key={i}>
        <td><input disabled={!can} value={r.name ?? ''} onChange={e => set(i, 'name', e.target.value)} placeholder="Type A" style={{ maxWidth: 110 }} /></td>
        <td><input disabled={!can} value={r.config ?? ''} onChange={e => set(i, 'config', e.target.value)} placeholder={p.crm_type === 'commercial' ? 'Shop' : '3 BHK'} style={{ maxWidth: 90 }} /></td>
        {cols.map(([k]) => <td key={k} className="num"><input disabled={!can} type="number" value={r[k] ?? ''} onChange={e => set(i, k, e.target.value === '' ? null : Number(e.target.value))} style={{ maxWidth: 95 }} /></td>)}
        {tower && <td><input disabled={!can} value={r.floors ?? ''} onChange={e => set(i, 'floors', e.target.value)} placeholder="1-10" style={{ maxWidth: 70 }} /></td>}
        <td className="num"><input disabled={!can} type="number" value={r.count ?? ''} onChange={e => set(i, 'count', e.target.value === '' ? null : Number(e.target.value))} style={{ maxWidth: 70 }} /></td>
        <td className="num"><input disabled={!can} type="number" value={r.price ?? ''} onChange={e => set(i, 'price', e.target.value === '' ? null : Number(e.target.value))} style={{ maxWidth: 110 }} /></td>
        <td>{pd?.file_id ? <a href={fileUrl(pd.file_id)} target="_blank" rel="noreferrer" className="row" style={{ gap: 4 }}>{/^image\//.test(pd.mime_type ?? '') ? <img src={fileUrl(pd.file_id)} alt="" style={{ width: 46, height: 34, objectFit: 'cover', borderRadius: 4 }} /> : <I.FileText size={18} />}<span className="small">View</span></a> : null}
          {can && <div className="row" style={{ gap: 4 }}><select value={r.plan_doc_id ?? ''} onChange={e => set(i, 'plan_doc_id', e.target.value ? Number(e.target.value) : null)} style={{ maxWidth: 130 }}><option value="">— choose —</option>{plans.map((x: any) => <option key={x.id} value={x.id}>{x.title}</option>)}</select>
            <label className="btn sm" title="Upload floor plan"><I.Upload size={12} /><input type="file" hidden accept="image/*,application/pdf" onChange={e => { const f = e.target.files?.[0]; if (f) upPlan(i, f); e.target.value = ''; }} /></label></div>}</td>
        <td>{can && <button className="btn sm" onClick={() => setRows(rows.filter((_, j) => j !== i))}><I.X size={12} /></button>}</td></tr>; })}
      {!rows.length && <tr><td colSpan={9} className="empty">No unit types yet. Add them, or use Smart upload with the brochure – types are read from it.</td></tr>}</tbody></table></div>
      {can && <button className="btn sm mt" onClick={() => setRows([...rows, { ...blank }])}><I.Plus size={13} />Add unit type</button>}</div></div>;
}
