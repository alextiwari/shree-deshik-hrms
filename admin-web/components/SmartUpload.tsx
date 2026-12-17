'use client';
// Smart inventory Excel upload (finds the project and type of every sheet by itself) and units from a plan photo (free OCR in the browser).
import { useEffect, useState } from 'react';
import * as I from 'lucide-react';
import { ErrorBox, Modal, useToast } from './ui';
import { post, upload } from '@/lib/api';

const TYPES: Record<string, string> = { row_house: 'Row house / villa', apartment: 'Apartment / tower', mixed: 'Residential + commercial', commercial: 'Commercial / shops', industrial: 'Industrial park', plot: 'Plots', farm_land: 'Farm land' };

export function SmartExcelUpload({ projects, onClose, onDone, initialFile }: { projects: any[]; onClose: () => void; onDone: () => void; initialFile?: File }) {
  const toast = useToast(); const [file, setFile] = useState<File | null>(null); const [sheets, setSheets] = useState<any[] | null>(null); const [err, setErr] = useState<any>(null); const [busy, setBusy] = useState('');
  const detect = async (f: File) => { setFile(f); setErr(null); setBusy('Reading the file…'); try { const r = await upload('/crm/inventory/detect', f, {});
    setSheets(r.sheets.map((s: any) => ({ ...s, on: s.usable, target: s.project ? String(s.project.id) : (s.usable ? 'new' : ''), new_name: s.suggested_name, new_type: s.suggested_type, check: null }))); } catch (e) { setErr(e); } finally { setBusy(''); } };
  useEffect(() => { if (initialFile) detect(initialFile); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [initialFile]);
  const set = (i: number, ch: any) => setSheets(sheets!.map((s, j) => j === i ? { ...s, ...ch, check: ch.check !== undefined ? ch.check : null } : s));
  const run = async (dry: boolean) => { setErr(null);
    try { const out = [...sheets!];
      for (const [i, s] of out.entries()) { if (!s.on || !s.usable) continue;
        let pid = s.target;
        if (pid === 'new') { if (dry) { out[i] = { ...s, check: { new_project: true, will_add: s.rows, will_update: 0, skipped: 0 } }; continue; }
          setBusy(`Creating project ${s.new_name}…`); const r = await post('/projects-hub', { name: s.new_name, crm_type: s.new_type }); pid = String(r.project.id); }
        if (!pid) throw new Error(`Sheet “${s.sheet}”: choose the project`);
        setBusy(`${dry ? 'Checking' : 'Saving'} “${s.sheet}”…`); const r = await upload(`/crm/projects/${pid}/units/import`, file!, { dry_run: dry ? 'true' : 'false', sheet: s.sheet }); out[i] = { ...s, target: pid, check: r }; }
      setSheets(out); if (!dry) { toast('Inventory uploaded'); onDone(); } } catch (e) { setErr(e); } finally { setBusy(''); } };
  const checked = sheets?.filter(s => s.on && s.usable).every(s => s.check);
  return <Modal size="lg" title="Upload inventory Excel" onClose={onClose} footer={sheets && <><button className="btn" onClick={onClose}>Cancel</button><button className="btn" disabled={!!busy} onClick={() => run(true)}><I.SearchCheck size={15} />Check</button><button className="btn primary" disabled={!!busy || !checked} onClick={() => run(false)}><I.Upload size={15} />Upload now</button></>}>
    <ErrorBox e={err} />{busy && <div className="note small mb">{busy}</div>}
    {!sheets ? <><p className="muted" style={{ marginTop: 0 }}>One file can have many sheets – one per project. The system reads every sheet, finds the unit table, matches the project by the sheet name, title or a PROJECT column, and guesses the project type from the units (flats, shops, row houses, plots). You can correct everything before saving.</p>
      <label className="pcc-slot" style={{ padding: 30 }}><span className="pcc-slot-ic"><I.FileSpreadsheet size={30} /></span><b>Choose Excel (.xlsx)</b><small>Unit no., type, area, price, Jantri, ownership…</small><input type="file" hidden accept=".xlsx" onChange={e => e.target.files?.[0] && detect(e.target.files[0])} /></label></>
      : <div className="grid" style={{ gap: 10 }}>{sheets.map((s, i) => <div key={s.sheet} className="deal" style={{ opacity: s.usable ? 1 : .55 }}>
        <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}><label className="row" style={{ gap: 6 }}><input type="checkbox" disabled={!s.usable} checked={s.on} onChange={e => set(i, { on: e.target.checked })} style={{ width: 'auto' }} /><b>Sheet “{s.sheet}”</b></label>
          {s.usable ? <span className="small muted">{s.rows} units · {Object.entries(s.categories).map(([k, n]) => `${n} ${k}`).join(', ')} · e.g. {s.sample.join(', ')}</span> : <span className="small muted">{s.why}</span>}</div>
        {s.usable && s.on && <div className="form mt"><div className="fld"><label>Project {s.project ? <span className="badge b-green">found: {Math.round(s.project.score * 100)}% match</span> : <span className="badge b-amber">not found</span>}</label>
          <select value={s.target} onChange={e => set(i, { target: e.target.value })}><option value="new">+ Create new project</option>{projects.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select></div>
          {s.target === 'new' ? <><div className="fld"><label>New project name</label><input value={s.new_name} onChange={e => set(i, { new_name: e.target.value })} /></div><div className="fld"><label>Type (guessed)</label><select value={s.new_type} onChange={e => set(i, { new_type: e.target.value })}>{Object.entries(TYPES).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></div></>
            : <div className="fld"><label>Type in file</label><div className="small" style={{ paddingTop: 8 }}>{TYPES[s.suggested_type]}{projects.find(p => String(p.id) === s.target)?.crm_type && projects.find(p => String(p.id) === s.target)?.crm_type !== s.suggested_type ? <span className="badge b-amber" style={{ marginLeft: 6 }}>project is {TYPES[projects.find(p => String(p.id) === s.target)?.crm_type] ?? '—'}</span> : null}</div></div>}
          {s.mixed_projects.length > 0 && <div className="fld full small note">This sheet has a PROJECT column with {s.mixed_projects.length} names ({s.mixed_projects.join(', ')}). Split it into one sheet per project for the best result.</div>}</div>}
        {s.check && <div className="row small mt" style={{ gap: 12 }}>{s.check.new_project && <span className="badge b-blue">new project</span>}<span><b>{s.check.will_add ?? s.check.added}</b> new units</span><span><b>{s.check.will_update ?? s.check.updated}</b> updated</span><span><b>{s.check.skipped}</b> skipped</span>
          {(s.check.rows ?? []).filter((r: any) => r.action === 'skip').slice(0, 3).map((r: any) => <span key={r.row} className="muted">row {r.row}: {r.why}</span>)}</div>}</div>)}
        <p className="small muted" style={{ margin: 0 }}>Press Check first – nothing is saved until Upload now. Booked units keep their bookings; only empty details are filled.</p></div>}
  </Modal>;
}

/* ------------------------------------------------------------------ plan photo → units (OCR runs in the browser, free, nothing is sent outside) */
const AREA = /(\d{2,5}(?:[.,]\d{1,2})?)\s*(sq\.?\s*ft\.?|sqft|sft|sq\.?\s*feet|ft2|ft²|sq\.?\s*m(?:tr|eter|t)?s?\.?|sqm|m2|m²)/i;
const UNIT = /\b((?:[A-Z]{1,3}\s?[-/]?\s?)?\d{1,4}[A-Z]?|(?:FLAT|SHOP|UNIT|PLOT|VILLA|RH|ROW\s?HOUSE)\s*(?:NO\.?)?\s*[-:]?\s*[A-Z]?-?\d{1,4})\b/i;
export function parsePlanText(text: string, cat: string) {
  const rows: any[] = []; const seen = new Set<string>();
  for (const raw of text.split(/\n/)) {
    const line = raw.replace(/[|_~`'"]/g, ' ').replace(/\s+/g, ' ').trim(); if (!line) continue;
    const a = line.match(AREA); const rest = a ? line.replace(a[0], ' ') : line; const u = rest.match(UNIT); if (!u) continue;
    const kw = (u[1].match(/^(FLAT|SHOP|UNIT|PLOT|VILLA|RH|ROW\s?HOUSE)/i)?.[1] ?? '').toUpperCase().replace(/\s/g, '');
    const pre: Record<string, string> = { SHOP: 'S-', VILLA: 'V-', PLOT: 'P-', RH: 'RH-', ROWHOUSE: 'RH-' };
    let label = u[1].toUpperCase().replace(/^(FLAT|SHOP|UNIT|PLOT|VILLA|RH|ROW\s?HOUSE)\s*(NO\.?)?\s*[-:]?\s*/, '').replace(/\s+/g, ''); if (!label || label.length > 12) continue;
    if (pre[kw] && /^\d/.test(label)) label = pre[kw] + label;
    const bhk = line.match(/(\d)\s*BHK/i); let area: number | null = null;
    if (a) { area = Number(a[1].replace(',', '.')); if (/m/i.test(a[2]) && !/ft/i.test(a[2])) area = Math.round(area * 10.7639 * 100) / 100; }
    if (!area && !bhk && !/^(FLAT|SHOP|UNIT|PLOT|VILLA|RH|ROW)/i.test(line)) continue; // a lone number is too unsure
    if (seen.has(label)) continue; seen.add(label);
    const fl = label.match(/^[A-Z]*-?(\d)\d{2}$/); rows.push({ label, category: /SHOP/i.test(line) ? 'Shop' : /VILLA|ROW\s?HOUSE|\bRH\b/i.test(line) ? 'Row house' : /PLOT/i.test(line) ? 'Plot' : cat, config: bhk ? `${bhk[1]} BHK` : null, area, floor: fl ? Number(fl[1]) : null, on: true });
  }
  return rows;
}
export function PlanOcr({ pid, ptype, onClose, onDone, initialFile }: { pid: number; ptype?: string | null; onClose: () => void; onDone: () => void; initialFile?: File }) {
  const toast = useToast(); const [img, setImg] = useState<string>(''); const [prog, setProg] = useState(''); const [text, setText] = useState(''); const [rows, setRows] = useState<any[]>([]); const [err, setErr] = useState<any>(null);
  const cat = ptype === 'row_house' ? 'Row house' : ptype === 'plot' || ptype === 'industrial' ? 'Plot' : ptype === 'commercial' ? 'Shop' : 'Flat';
  const areaKey = ptype === 'row_house' ? 'construction_sqft' : ptype === 'plot' || ptype === 'industrial' || ptype === 'farm_land' ? 'area_sqft' : 'carpet_sqft';
  const read = async (f: File) => { setErr(null); setImg(URL.createObjectURL(f)); setProg('Loading reader…');
    try { const T: any = await import('tesseract.js'); const w = await T.createWorker('eng', 1, { logger: (m: any) => m.status === 'recognizing text' && setProg(`Reading the plan… ${Math.round(m.progress * 100)}%`) });
      const r = await w.recognize(f); await w.terminate(); setText(r.data.text); setRows(parsePlanText(r.data.text, cat)); setProg(''); }
    catch (e: any) { setProg(''); setErr(new Error('Could not read the picture here (the reader needs internet the first time). You can type or paste the unit list below.')); } };
  useEffect(() => { if (initialFile) read(initialFile); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [initialFile]);
  const set = (i: number, ch: any) => setRows(rows.map((r, j) => j === i ? { ...r, ...ch } : r));
  const save = async () => { setErr(null); try { const units = rows.filter(r => r.on && r.label).map(r => ({ label: r.label, category: r.category, config: r.config, floor: r.floor, [areaKey]: r.area }));
    const r = await post(`/projects-hub/${pid}/units/add`, { units, source: 'ocr' }); toast(`${r.added} units added${r.skipped.length ? `, ${r.skipped.length} already there` : ''}`); onDone(); } catch (e) { setErr(e); } };
  return <Modal size="lg" title="Units from a plan photo" onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" disabled={!rows.some(r => r.on)} onClick={save}><I.Check size={15} />Add {rows.filter(r => r.on).length} units</button></>}>
    <ErrorBox e={err} />
    <p className="small muted" style={{ marginTop: 0 }}>Take a clear photo or screenshot of the floor plan / master layout (unit numbers and areas visible). The text is read inside your browser – free, and the picture is not sent anywhere. Always check the list before adding.</p>
    <div className="grid g2" style={{ alignItems: 'start' }}>
      <div>{img ? <img src={img} alt="" style={{ width: '100%', borderRadius: 10, border: '1px solid var(--c-border)' }} /> : <label className="pcc-slot" style={{ padding: 30 }}><span className="pcc-slot-ic"><I.ScanText size={30} /></span><b>Choose plan photo</b><small>JPG / PNG</small><input type="file" hidden accept="image/*" onChange={e => e.target.files?.[0] && read(e.target.files[0])} /></label>}
        {prog && <div className="note small mt">{prog}</div>}
        <div className="fld mt"><label>Text read from the plan (you can correct it)</label><textarea rows={6} value={text} onChange={e => { setText(e.target.value); setRows(parsePlanText(e.target.value, cat)); }} placeholder={'A-101 2BHK 650 sq ft\nA-102 3BHK 1170 sq ft\nShop 1 220 sqft'} /></div></div>
      <div><div className="row mb"><b>{rows.length} units found</b>{rows.length > 0 && <button className="btn sm right" onClick={() => setRows([...rows, { label: '', category: cat, config: null, area: null, floor: null, on: true }])}><I.Plus size={13} />Add row</button>}</div>
        <div className="tbl-wrap" style={{ maxHeight: 420 }}><table className="tbl"><thead><tr><th></th><th>Unit</th><th>Type</th><th className="num">{areaKey === 'construction_sqft' ? 'Construction' : areaKey === 'area_sqft' ? 'Plot' : 'Carpet'} sq ft</th><th>Floor</th></tr></thead><tbody>
          {rows.map((r, i) => <tr key={i}><td><input type="checkbox" checked={r.on} onChange={e => set(i, { on: e.target.checked })} /></td><td><input value={r.label} onChange={e => set(i, { label: e.target.value })} style={{ maxWidth: 90 }} /></td>
            <td><input value={r.config ?? ''} placeholder={r.category} onChange={e => set(i, { config: e.target.value || null })} style={{ maxWidth: 90 }} /></td><td className="num"><input type="number" value={r.area ?? ''} onChange={e => set(i, { area: e.target.value === '' ? null : Number(e.target.value) })} style={{ maxWidth: 100 }} /></td>
            <td><input type="number" value={r.floor ?? ''} onChange={e => set(i, { floor: e.target.value === '' ? null : Number(e.target.value) })} style={{ maxWidth: 60 }} /></td></tr>)}
          {!rows.length && <tr><td colSpan={5} className="muted small">Unit numbers with an area or BHK on the same line are picked up. Areas in sq m are changed to sq ft.</td></tr>}</tbody></table></div></div></div>
  </Modal>;
}
