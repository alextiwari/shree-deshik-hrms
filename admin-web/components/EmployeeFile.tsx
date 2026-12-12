'use client';
/** Issue #37 — complete employee file: readiness check, then one combined PDF (preview / download / print). HR only. */
import { useState } from 'react';
import * as I from 'lucide-react';
import { Badge, ErrorBox, Modal, useLoad, useToast } from '@/components/ui';
import { ApiError, apiBase, put, token } from '@/lib/api';

const ST: Record<string, [string, string]> = { done: ['b-green', 'Done'], verified: ['b-green', 'Verified'], pending: ['b-amber', 'Waiting'], rejected: ['b-red', 'Rejected'], missing: ['b-gray', 'Missing'] };

async function fetchPdf(id: number, action: string) {
  let lang = 'en'; try { lang = localStorage.getItem('sdi.lang') || 'en'; } catch { /* private mode */ }
  const r = await fetch(`${apiBase()}/employees/${id}/file.pdf?action=${action}`, { headers: { Authorization: `Bearer ${token()}`, 'X-Lang': lang } });
  if (!r.ok) { let b: any = {}; try { b = await r.json(); } catch { /* not json */ } throw new ApiError(r.status, b.message ?? 'Could not make the file', b.errors); }
  return URL.createObjectURL(await r.blob());
}

function RequiredDocs({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const s = useLoad<any>('/settings/employee-file'); const toast = useToast(); const [v, setV] = useState<string[] | null>(null); const [err, setErr] = useState<any>(null);
  const cur = v ?? s.data?.required_docs ?? [];
  const save = async () => { setErr(null); try { await put('/settings/employee-file', { required_docs: cur }); toast('Saved ✓'); onSaved(); onClose(); } catch (e) { setErr(e); } };
  return <Modal title="Required documents (all employees)" onClose={onClose} footer={<button className="btn primary" onClick={save}><I.Save size={14} />Save</button>}>
    <ErrorBox e={err || s.error} />
    <div className="small muted mb">These must be uploaded and verified before the employee file can be made. Other documents are added when they are verified.</div>
    {s.data?.kinds.map((k: any) => <label key={k.key} className="row mb" style={{ gap: 8 }}><input type="checkbox" checked={cur.includes(k.key)} onChange={() => setV(cur.includes(k.key) ? cur.filter((x: string) => x !== k.key) : [...cur, k.key])} />{k.label}<span className="small muted">· {k.section}</span></label>)}
  </Modal>;
}

export function EmployeeFile({ id }: { id: number }) {
  const s = useLoad<any>(`/employees/${id}/file-status`, [id]); const toast = useToast(); const [err, setErr] = useState<any>(null); const [busy, setBusy] = useState(''); const [cfg, setCfg] = useState(false);
  const run = async (action: 'preview' | 'download' | 'print') => {
    setErr(null); setBusy(action);
    try {
      const url = await fetchPdf(id, action);
      if (action === 'download') { const a = document.createElement('a'); a.href = url; a.download = `Employee-file-${id}.pdf`; a.click(); }
      else if (action === 'preview') window.open(url, '_blank');
      else { const f = document.createElement('iframe'); f.style.display = 'none'; f.src = url; document.body.appendChild(f); f.onload = () => { try { f.contentWindow?.print(); } catch { window.open(url, '_blank'); } }; }
      setTimeout(() => URL.revokeObjectURL(url), 120000); toast(action === 'print' ? 'Opening print…' : 'Ready ✓');
    } catch (e) { setErr(e); } finally { setBusy(''); }
  };
  if (s.error) return <ErrorBox e={s.error} />; const x = s.data; if (!x) return null;
  return <>
    <div className="row mb" style={{ gap: 10 }}>
      <b>Profile {x.profile_percent}%</b>
      {x.eligible ? <Badge c="b-green">Ready</Badge> : <Badge c="b-amber">Not ready</Badge>}
      <span className="right" /><button className="btn sm" onClick={() => setCfg(true)}><I.Settings2 size={13} />Required documents</button>
    </div>
    <ErrorBox e={err} />
    {!x.eligible && <div className="warn mb"><b>Pending before the file can be made:</b><ul style={{ margin: '6px 0 0 18px' }}>{x.reasons.map((r: string) => <li key={r}>{r}</li>)}</ul></div>}
    <div className="grid g2 mb">
      <div className="card"><div className="card-b"><b>Profile</b>{x.profile.map((i: any) => <div key={i.key} className="row mt"><span>{i.en}</span><span className="right"><Badge c={ST[i.status][0]}>{ST[i.status][1]}</Badge></span></div>)}</div></div>
      <div className="card"><div className="card-b"><b>Required documents</b>{x.required.map((r: any) => <div key={r.key} className="row mt"><span>{r.label}</span><span className="right"><Badge c={ST[r.status][0]}>{ST[r.status][1]}</Badge></span></div>)}
        {!x.required.length && <div className="small muted mt">None set.</div>}
        <div className="small muted mt">Verified documents in the file: {x.documents.filter((d: any) => d.status === 'verified').length}</div></div></div>
    </div>
    <div className="row" style={{ gap: 8 }}>
      <button className="btn" disabled={!x.eligible || !!busy} onClick={() => run('preview')}><I.Eye size={14} />Preview</button>
      <button className="btn" disabled={!x.eligible || !!busy} onClick={() => run('download')}><I.Download size={14} />Download</button>
      <button className="btn primary" disabled={!x.eligible || !!busy} onClick={() => run('print')}><I.Printer size={14} />{busy ? 'Making…' : 'Generate & print'}</button>
    </div>
    <div className="small muted mt">ID and bank numbers are masked in the summary page. Every preview, download and print is recorded in the audit log.</div>
    {cfg && <RequiredDocs onClose={() => setCfg(false)} onSaved={s.reload} />}
  </>;
}
