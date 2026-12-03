'use client';
// Sales CRM → WhatsApp kit: what the sales staff can send to a customer in one tap from the phone (brochure, layout, location, video / price links, message).
import { useEffect, useState } from 'react';
import * as I from 'lucide-react';
import { ErrorBox, PageHead, useLoad, useToast } from '@/components/ui';
import { put, upload } from '@/lib/api';

type PC = { message?: string; brochure?: boolean; plan?: boolean; cover?: boolean; location?: boolean; links?: { label: string; url: string }[]; files?: { label: string; file_id: string }[]; note?: string };
export function WaKit() {
  const D = useLoad<any>('/crm/wa-kit'); const toast = useToast(); const [kit, setKit] = useState<any>(null); const [pid, setPid] = useState<string>(''); const [err, setErr] = useState<any>(null); const [busy, setBusy] = useState(false);
  useEffect(() => { if (D.data && !kit) { setKit({ message: D.data.kit.message ?? '', projects: D.data.kit.projects ?? {} }); setPid(String(D.data.projects[0]?.id ?? '')); } }, [D.data, kit]);
  if (!D.data || !kit) return <><PageHead title="WhatsApp kit" /><div className="empty">{D.error ? <ErrorBox e={D.error} /> : 'Loading…'}</div></>;
  const projects: any[] = D.data.projects; const p = projects.find(x => String(x.id) === pid);
  const c: PC = kit.projects[pid] ?? { brochure: true, plan: true, cover: false, location: true, links: [], files: [] };
  const set = (x: Partial<PC>) => setKit({ ...kit, projects: { ...kit.projects, [pid]: { ...c, ...x } } });
  const save = async () => { setErr(null); setBusy(true); try { const r = await put('/crm/wa-kit', kit); setKit({ message: r.kit.message ?? '', projects: r.kit.projects ?? {} }); toast('Saved – phones get it at once'); } catch (e) { setErr(e); } finally { setBusy(false); } };
  const addFile = async (f: File | undefined) => { if (!f || !p) return; const label = prompt('Name shown to the customer (e.g. Price list)', f.name.replace(/\.[^.]+$/, '')); if (!label) return;
    try { const r = await upload(`/crm/projects/${p.id}/files`, f, { kind: 'extra' }); set({ files: [...(c.files ?? []), { label, file_id: r.file_id }] }); toast('Uploaded – press Save'); } catch (e) { setErr(e); } };
  const Tick = ({ k, label, has, hint }: { k: 'brochure' | 'plan' | 'cover' | 'location'; label: string; has: boolean; hint: string }) =>
    <label className="check" style={{ opacity: has ? 1 : .55 }}><input type="checkbox" checked={k === 'cover' ? !!c.cover : c[k] !== false} disabled={!has} onChange={e => set({ [k]: e.target.checked } as any)} /><b>{label}</b> <span className="muted small">{has ? hint : 'not uploaded yet – add it in Projects 3D & site plan'}</span></label>;
  const preview = [(c.message || kit.message || D.data.default_message).replace(/\{name\}/g, 'Rakesh').replace(/\{project\}/g, p?.name ?? '').replace(/\{agent\}/g, 'Alex').replace(/\{company\}/g, 'Shree Deshik Infra'),
    c.brochure !== false && p?.brochure_file_id ? '📄 Brochure: https://…' : '', c.location !== false && p?.location ? '📍 Location: https://maps.google.com/…' : '', ...(c.links ?? []).map(l => `🔗 ${l.label}: ${l.url}`), ...(c.files ?? []).map(f => `📎 ${f.label}: https://…`)].filter(Boolean).join('\n\n');
  return <><PageHead title="WhatsApp kit" sub="Set once what the sales team sends to customers. On the phone: after a call (or the WhatsApp button) they tick what to send and WhatsApp opens the customer's chat with everything ready." />
    <ErrorBox e={err} />
    <div className="card mb"><div className="card-h"><h3>Greeting for every project</h3><span className="muted small">use {'{name}'} {'{project}'} {'{agent}'}</span></div><div className="card-b">
      <textarea value={kit.message} placeholder={D.data.default_message} onChange={e => setKit({ ...kit, message: e.target.value })} style={{ width: '100%', minHeight: 80 }} /></div></div>
    <div className="grid g2">
      <div className="card"><div className="card-h"><h3>Per project</h3><select value={pid} onChange={e => setPid(e.target.value)}>{projects.map(x => <option key={x.id} value={x.id}>{x.name}</option>)}</select></div><div className="card-b" style={{ display: 'grid', gap: 10 }}>
        {!projects.length ? <p className="muted">No project is marked for sale yet.</p> : <>
          <Tick k="brochure" label="Brochure (PDF)" has={!!p?.brochure_file_id} hint="ticked by default" />
          <Tick k="plan" label="Layout plan" has={!!p?.plan_file_id} hint="customer can tick it" />
          <Tick k="cover" label="Project photo" has={!!p?.cover_file_id} hint="render / gate photo" />
          <Tick k="location" label="Location (Google Maps)" has={!!p?.location} hint={p?.location ?? ''} />
          <div><b className="small">More files (price list, floor plans …)</b>
            {(c.files ?? []).map((f, i) => <div key={i} className="row" style={{ gap: 6, marginTop: 6 }}><I.Paperclip size={14} /><input value={f.label} onChange={e => { const x = [...(c.files ?? [])]; x[i] = { ...f, label: e.target.value }; set({ files: x }); }} /><button className="btn sm ghost" onClick={() => set({ files: (c.files ?? []).filter((_, k) => k !== i) })}>✕</button></div>)}
            <label className="btn sm mt"><I.Upload size={13} />Upload file<input type="file" hidden accept="application/pdf,image/*" onChange={e => { addFile(e.target.files?.[0]); e.target.value = ''; }} /></label></div>
          <div><b className="small">Links (YouTube video, website, 3D walkthrough …)</b>
            {(c.links ?? []).map((l, i) => <div key={i} className="row" style={{ gap: 6, marginTop: 6 }}><input style={{ width: 130 }} value={l.label} onChange={e => { const x = [...(c.links ?? [])]; x[i] = { ...l, label: e.target.value }; set({ links: x }); }} /><input style={{ flex: 1 }} value={l.url} placeholder="https://" onChange={e => { const x = [...(c.links ?? [])]; x[i] = { ...l, url: e.target.value }; set({ links: x }); }} /><button className="btn sm ghost" onClick={() => set({ links: (c.links ?? []).filter((_, k) => k !== i) })}>✕</button></div>)}
            <button className="btn sm mt" onClick={() => set({ links: [...(c.links ?? []), { label: 'Video', url: '' }] })}><I.Plus size={13} />Add link</button></div>
          <div className="fld"><label>Own greeting for this project (optional)</label><textarea value={c.message ?? ''} onChange={e => set({ message: e.target.value })} style={{ minHeight: 60 }} /></div>
          <div className="fld"><label>Extra note (optional, e.g. offer)</label><input value={c.note ?? ''} onChange={e => set({ note: e.target.value })} /></div></>}
      </div></div>
      <div className="card"><div className="card-h"><h3>Preview on WhatsApp</h3></div><div className="card-b"><div style={{ background: '#E7FFDB', color: '#111', borderRadius: 12, padding: 14, whiteSpace: 'pre-wrap', fontSize: 14, lineHeight: 1.45 }}>{preview}</div>
        <p className="small muted mt">Brochure, plan and file links open for the customer without login. Only the files chosen here can be opened.</p></div></div>
    </div>
    <div className="row mt"><button className="btn primary" disabled={busy} onClick={save}>{busy ? 'Saving…' : 'Save'}</button></div></>;
}
