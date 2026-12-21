'use client';
// One button pair for any list: "Excel download" gives the current rows; change them in Excel; "Excel upload" shows a
// preview of every change (old → new) and saves only after "Apply". Uses /…/sheets/<name> endpoints (core/sheet-sync).
import { useRef, useState } from 'react';
import * as I from 'lucide-react';
import { download, post, upload } from '@/lib/api';
import { Modal, useToast } from './ui';

type Preview = { title: string; changes: { id: number; line: number; label: string; set: Record<string, { from: any; to: any }> }[]; adds: { line: number; values: Record<string, any> }[]; errors: { line: number; message: string }[]; unchanged: number; rows: number };
const show = (v: any) => v === null || v === undefined || v === '' ? '—' : v === true ? 'Yes' : v === false ? 'No' : String(v);

export function ExcelSync({ base, name, labels = {}, onDone }: { base: string; name: string; labels?: Record<string, string>; onDone?: () => void }) {
  const toast = useToast(); const inp = useRef<HTMLInputElement>(null);
  const [pv, setPv] = useState<Preview | null>(null); const [busy, setBusy] = useState(false); const [res, setRes] = useState<any>(null); const [err, setErr] = useState('');
  const pick = async (f?: File) => { if (!f) return; setBusy(true); setErr(''); setRes(null);
    try { setPv(await upload(`${base}/preview`, f)); } catch (e: any) { setErr(e.message ?? String(e)); setPv({ title: name, changes: [], adds: [], errors: [], unchanged: 0, rows: 0 }); } finally { setBusy(false); if (inp.current) inp.current.value = ''; } };
  const apply = async () => { if (!pv) return; setBusy(true);
    try { const r = await post(`${base}/apply`, { changes: pv.changes, adds: pv.adds }); setRes(r); toast(`${r.updated} updated${r.added ? `, ${r.added} added` : ''}`); } catch (e: any) { setErr(e.message ?? String(e)); } finally { setBusy(false); } };
  const lbl = (k: string) => labels[k] ?? k.replace(/_id$/, '').replace(/_/g, ' ').replace(/^./, c => c.toUpperCase());
  return <>
    <button className="btn" type="button" title="Download the list, change it in Excel, upload it again" onClick={() => download(base, `${name}.xlsx`)}><I.FileDown size={16} />Excel download</button>
    <button className="btn" type="button" disabled={busy} onClick={() => inp.current?.click()}><I.FileUp size={16} />{busy && !pv ? 'Reading…' : 'Excel upload'}</button>
    <input ref={inp} type="file" accept=".xlsx" hidden onChange={e => pick(e.target.files?.[0])} />
    {pv && <Modal size="xl" title={`${name} – check before saving`} onClose={() => { if (res) onDone?.(); setPv(null); setRes(null); setErr(''); }}
      footer={res ? <button className="btn primary" onClick={() => { setPv(null); setRes(null); onDone?.(); }}>Close</button> : <>
        <button className="btn" onClick={() => setPv(null)}>Cancel</button>
        <button className="btn primary" disabled={busy || !(pv.changes.length + pv.adds.length)} onClick={apply}><I.Check size={16} />Apply {pv.changes.length + pv.adds.length} change{pv.changes.length + pv.adds.length === 1 ? '' : 's'}</button></>}>
      {err && <div className="err" style={{ marginBottom: 12 }}>{err}</div>}
      {res ? <div>
        <p><b>{res.updated}</b> updated{res.added ? <>, <b>{res.added}</b> added</> : null}.</p>
        {res.skipped?.length > 0 && <><p className="muted">Not saved:</p><table className="table"><tbody>{res.skipped.map((s: any, i: number) => <tr key={i}><td>Row {s.line}</td><td>{s.message}</td></tr>)}</tbody></table></>}
      </div> : <div>
        <div className="row" style={{ gap: 8, flexWrap: 'wrap', marginBottom: 12 }}>
          <span className="badge">{pv.rows} rows read</span><span className="badge b-green">{pv.changes.length} to update</span>
          {pv.adds.length > 0 && <span className="badge b-green">{pv.adds.length} new</span>}<span className="badge">{pv.unchanged} unchanged</span>
          {pv.errors.length > 0 && <span className="badge b-red">{pv.errors.length} with problems (will be skipped)</span>}</div>
        {pv.errors.length > 0 && <table className="table" style={{ marginBottom: 14 }}><thead><tr><th>Row</th><th>Problem</th></tr></thead><tbody>{pv.errors.map((e, i) => <tr key={i}><td>{e.line}</td><td style={{ color: "var(--c-danger)" }}>{e.message}</td></tr>)}</tbody></table>}
        {pv.changes.length > 0 && <table className="table"><thead><tr><th>Row</th><th>Record</th><th>What changes</th></tr></thead><tbody>
          {pv.changes.map(c => <tr key={c.id}><td>{c.line}</td><td>{c.label}</td><td>{Object.entries(c.set).map(([k, v]) => <div key={k}><b>{lbl(k)}:</b> <s className="muted">{show(v.from)}</s> → <b>{show(v.to)}</b></div>)}</td></tr>)}</tbody></table>}
        {pv.adds.length > 0 && <><h4 style={{ margin: '14px 0 6px' }}>New</h4><table className="table"><tbody>{pv.adds.map(a => <tr key={a.line}><td>Row {a.line}</td><td>{Object.entries(a.values).map(([k, v]) => `${lbl(k)}: ${show(v)}`).join(' · ')}</td></tr>)}</tbody></table></>}
        {!pv.changes.length && !pv.adds.length && !err && <div className="empty">No changes found in this file.</div>}
      </div>}
    </Modal>}
  </>;
}
