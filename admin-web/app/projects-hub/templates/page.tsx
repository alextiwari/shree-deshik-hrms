'use client';
import { useState } from 'react';
import * as I from 'lucide-react';
import { AdminPage } from '@/components/AdminPage';
import { ErrorBox, Modal, PageHead, useLoad, useToast } from '@/components/ui';
import { api, fmtDate } from '@/lib/api';
import { useApp } from '@/lib/ctx';
import { PTYPE, TypeIcon } from '@/components/ProjectHub';
import { rateText } from '@/components/ChargeEditor';

function Templates() {
  const L = useLoad<any[]>('/project-templates'); const { can } = useApp(); const edit = can('crm.inventory.manage', 'org.manage'); const toast = useToast(); const [open, setOpen] = useState<any>(null);
  return <><PageHead title="Project templates" sub="A template is a ready setup for a new project – charges, payment plans, amenities, Jantri basis, custom sections and document categories. Save one from any project (Overview → Templates)."><a className="btn primary" href="/projects-hub/?new=1"><I.Plus size={15} />Create project from template</a></PageHead>
    <ErrorBox e={L.error} />
    <div className="proj-grid">{(L.data ?? []).map(t => <div key={t.key} className="card"><div className="card-b"><div className="row" style={{ gap: 10 }}><TypeIcon t={t.crm_type} /><div style={{ flex: 1 }}><b>{t.name}</b><div className="small muted">{PTYPE[t.crm_type]?.[0] ?? 'Any type'}{t.builtin ? ' · ready-made' : t.source_project ? ` · from ${t.source_project}` : ''}</div></div></div>
      {t.description && <p className="small">{t.description}</p>}
      <div className="proj-stats"><span><b>{t.summary.charges}</b>charges</span><span><b>{t.summary.plans}</b>plans</span><span><b>{t.summary.amenities}</b>amenities</span><span><b>{t.summary.custom_sections + t.summary.about_sections}</b>sections</span></div>
      <div className="row" style={{ gap: 6 }}><button className="btn sm" onClick={() => setOpen(t)}><I.Eye size={13} />See inside</button>
        {!t.builtin && edit && <button className="btn sm" onClick={async () => { const n = prompt('New name', t.name); if (!n) return; try { await api(`/project-templates/${t.id}`, { method: 'PATCH', body: { name: n } }); L.reload(); } catch (e: any) { toast(e.message, true); } }}><I.Pencil size={13} />Rename</button>}
        {!t.builtin && edit && t.source_project && <button className="btn sm" title="Copy the latest setup of the source project" onClick={async () => { try { await api(`/project-templates/${t.id}`, { method: 'PATCH', body: { refresh_from_project: true } }); toast('Updated from the project'); L.reload(); } catch (e: any) { toast(e.message, true); } }}><I.RefreshCw size={13} />Update</button>}
        {!t.builtin && edit && <button className="btn sm" onClick={async () => { if (!confirm(`Remove template “${t.name}”? Projects made from it are not changed.`)) return; await api(`/project-templates/${t.id}/remove`, { method: 'POST' }); L.reload(); }}><I.Trash2 size={13} /></button>}</div>
      {!t.builtin && <div className="small muted mt">{t.by_name ? `By ${t.by_name} · ` : ''}{fmtDate(t.updated_at ?? t.created_at)} · used by {t.used} projects</div>}</div></div>)}</div>
    {open && <Modal size="lg" title={open.name} onClose={() => setOpen(null)}>
      {open.data.jantri?.basis && <p><b>Jantri on</b> {open.data.jantri.basis} area{open.data.jantri.rate ? ` · ₹${open.data.jantri.rate}/sq ft` : ''}</p>}
      <h3>Charges</h3><table className="tbl"><tbody>{(open.data.charges ?? []).map((c: any) => <tr key={c.name}><td><b>{c.name}</b>{c.optional ? ' (optional)' : ''}</td><td className="small">{rateText(c)}</td><td className="small">{c.applies_to ?? 'All units'}</td></tr>)}</tbody></table>
      <h3 className="mt">Payment plans</h3>{(open.data.plans ?? []).map((p: any) => <div key={p.name} className="small"><b>{p.name}</b>: {p.stages.map((s: any) => `${s.name} ${s.pct}%`).join(' · ')}</div>)}
      <h3 className="mt">Amenities</h3><div className="small">{(open.data.amenities ?? []).map((a: any) => a.name).join(', ') || '—'}</div>
      <h3 className="mt">Sections & documents</h3><div className="small">{[...(open.data.custom_sections ?? []).map((s: any) => s.title), ...(open.data.about_sections ?? [])].join(', ') || '—'}<br />Document categories: {(open.data.doc_categories ?? []).join(', ') || '—'}</div></Modal>}</>;
}
export default function Page() { return <AdminPage><Templates /></AdminPage>; }
