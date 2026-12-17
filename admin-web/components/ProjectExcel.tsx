'use client';
// Project Excel: every detail of a project in one file (inventory has its own Excel). Download a blank sample for a new
// project, or a project's filled copy; change it and upload it together with the files it names (logo, brochure, video…).
import { useState } from 'react';
import * as I from 'lucide-react';
import { download, upload } from '@/lib/api';
import { ErrorBox, Modal, useToast } from './ui';

const TYPES: [string, string][] = [['row_house', 'Row house / villa'], ['apartment', 'Apartment / building'], ['mixed', 'Residential + commercial'], ['commercial', 'Commercial / shops'], ['plot', 'Plots'], ['industrial', 'Industrial park'], ['farm_land', 'Farm land']];
const base = (n: string) => n.toLowerCase().trim().replace(/\.[a-z0-9]{2,5}$/, '');

export function ProjectExcel({ project, onClose, onDone }: { project?: { id: number; name: string } | null; onClose: () => void; onDone: (id: number) => void }) {
  const toast = useToast(); const [type, setType] = useState('row_house'); const [xl, setXl] = useState<File | null>(null); const [files, setFiles] = useState<File[]>([]);
  const [pv, setPv] = useState<any>(null); const [err, setErr] = useState<any>(null); const [busy, setBusy] = useState(''); const [res, setRes] = useState<any>(null);
  const match = (item: string) => files.find(f => f.name.toLowerCase() === item.toLowerCase()) ?? files.find(f => base(f.name) === base(item));
  const check = async (f: File) => { setXl(f); setErr(null); setPv(null); setBusy('Checking…'); try { setPv(await upload('/projects-hub/excel/preview', f, { project_id: project?.id })); } catch (e) { setErr(e); } finally { setBusy(''); } };
  const save = async () => {
    setErr(null);
    try { setBusy('Saving details…'); const r = await upload('/projects-hub/excel/apply', xl!, { project_id: project?.id }); let up = 0; const miss: string[] = [];
      for (const m of r.files as any[]) { const f = match(m.item); if (!f) { miss.push(m.item); continue; }
        setBusy(`Uploading ${f.name}…`); await upload(`/projects-hub/${r.project_id}/docs`, f, { category: m.category, title: f.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').slice(0, 120), ...(m.slot ? { use_as: m.slot } : {}) }); up++; }
      setRes({ ...r, uploaded: up, missing: miss }); toast(r.created ? 'Project created' : 'Project updated'); }
    catch (e) { setErr(e); } finally { setBusy(''); } };
  const fileItems = (pv?.media ?? []).filter((m: any) => !m.link);
  return <Modal size="lg" title={project ? `Project Excel – ${project.name}` : 'Project Excel – new project'} onClose={onClose}
    footer={res ? <button className="btn primary" onClick={() => { onDone(res.project_id); onClose(); }}>{project ? 'Done' : 'Open the project'}</button> : <><button className="btn" onClick={onClose}>Cancel</button>
      <button className="btn primary" disabled={!!busy || !pv || pv.errors.length > 0 || (!pv.changes.length && !pv.media.length && !!project)} onClick={save}><I.Check size={15} />{project ? 'Save changes' : 'Create project'}</button></>}>
    <ErrorBox e={err} />{busy && <div className="note small mb">{busy}</div>}
    {res ? <div className="note">{res.created ? 'New project created' : 'Project updated'} – {res.changes} detail(s){res.links ? `, ${res.links} link(s)` : ''}, {res.uploaded} file(s) uploaded.
      {res.missing.length > 0 && <div className="small mt" style={{ color: 'var(--c-danger)' }}>Not attached, so not uploaded: {res.missing.join(', ')}. Upload them in Documents & media.</div>}</div> : <>
      <div className="small muted mb">Only project details are in this file – name, type, location, RERA, legal, dates, about, amenities, unit types, and the logo / brochure / video / photos by file name. Inventory (units) has its own Excel.</div>
      <div className="grid g2" style={{ gap: 12 }}>
        <div className="card card-in"><div className="card-b"><b>1. Download</b><div className="small muted mb">{project ? 'This project with everything filled in.' : 'A blank sample for the project type.'}</div>
          {!project && <select value={type} onChange={e => setType(e.target.value)} className="mb">{TYPES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>}
          <button className="btn" onClick={() => download(project ? `/projects-hub/${project.id}/excel` : `/projects-hub/excel/sample?type=${type}`, project ? `${project.name} project.xlsx` : 'New project sample.xlsx').catch(e => toast(e.message, true))}><I.FileDown size={14} />{project ? 'Download with data' : 'Download sample'}</button></div></div>
        <div className="card card-in"><div className="card-b"><b>2. Upload</b><div className="small muted mb">The filled Excel, and together with it the files named in the "Media" sheet.</div>
          <label className="btn primary"><I.FileSpreadsheet size={14} />{xl ? xl.name : 'Choose Excel'}<input type="file" hidden accept=".xlsx" onChange={e => { const f = e.target.files?.[0]; if (f) check(f); e.target.value = ''; }} /></label>
          <label className="btn mt"><I.Paperclip size={14} />{files.length ? `${files.length} file(s) attached` : 'Attach logo, brochure, photos, video…'}<input type="file" hidden multiple accept="application/pdf,image/*,video/mp4" onChange={e => { if (e.target.files) setFiles([...files, ...e.target.files]); e.target.value = ''; }} /></label></div></div>
      </div>
      {pv && <div className="mt">
        {pv.errors.length > 0 && <div className="err mb">{pv.errors.map((e: string) => <div key={e}>✗ {e}</div>)}</div>}
        <h4 style={{ margin: '8px 0 6px' }}>{pv.project ? `Changes to ${pv.project.name}` : `New project: ${pv.name || '—'}`} ({pv.changes.length})</h4>
        {pv.changes.length ? <div className="tbl-wrap" style={{ maxHeight: 280 }}><table className="tbl"><thead><tr><th>Field</th><th>Now</th><th>New</th></tr></thead><tbody>
          {pv.changes.map((c: any, i: number) => <tr key={i}><td><b>{c.field}</b></td><td className="small muted">{c.old || '—'}</td><td className="small">{c.new}</td></tr>)}</tbody></table></div> : <div className="small muted">No detail changed.</div>}
        {pv.media.length > 0 && <><h4 style={{ margin: '12px 0 6px' }}>Media</h4><div className="tbl-wrap"><table className="tbl"><tbody>
          {pv.media.map((m: any, i: number) => { const f = !m.link && match(m.item); return <tr key={i}><td>{m.what}</td><td className="small">{m.item}</td>
            <td>{m.link ? <span className="badge b-blue">Link</span> : f ? <span className="badge b-green">File attached</span> : <span className="badge b-amber">Attach this file</span>}</td></tr>; })}</tbody></table></div>
          {fileItems.some((m: any) => !match(m.item)) && <div className="small muted mt">Files that are not attached are skipped – attach them with "Attach logo, brochure…" above.</div>}</>}
      </div>}</>}
  </Modal>;
}
