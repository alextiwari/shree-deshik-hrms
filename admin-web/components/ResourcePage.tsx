'use client';
import { ReactNode, useState } from 'react';
import { Plus, Pencil, Trash2 } from 'lucide-react';
import { del, patch, post } from '@/lib/api';
import { useApp } from '@/lib/ctx';
import { DataTable, Col } from './DataTable';
import { FieldDef, FormFields, payload, clearOptionCache } from './Form';
import { Modal, ErrorBox, useLoad, useToast } from './ui';

/** Generic CRUD page for configuration masters served by /api/m/:resource. */
export function ResourceTable({ resource, title, cols, fields, writePerm, defaults, query = '', extraActions, rowActions, canDelete = true }: {
  resource: string; title: string; cols: Col[]; fields: FieldDef[]; writePerm: string[]; defaults?: any; query?: string; extraActions?: ReactNode; rowActions?: (r: any, reload: () => void) => ReactNode; canDelete?: boolean;
}) {
  const { can } = useApp(); const toast = useToast();
  const { data, reload, loading } = useLoad<any[]>(`/m/${resource}${query}`);
  const [edit, setEdit] = useState<any>(null); const [err, setErr] = useState<any>(null); const [busy, setBusy] = useState(false);
  const w = can(...writePerm);
  const save = async () => {
    setBusy(true); setErr(null);
    try { const p = payload(fields, edit); if (edit.id) await patch(`/m/${resource}/${edit.id}`, p); else await post(`/m/${resource}`, p); clearOptionCache(); toast(`${title} saved`); setEdit(null); reload(); }
    catch (e) { setErr(e); } finally { setBusy(false); }
  };
  const remove = async (r: any) => { if (!confirm(`Remove this ${title.toLowerCase()}?`)) return; try { await del(`/m/${resource}/${r.id}`); clearOptionCache(); toast('Removed'); reload(); } catch (e: any) { toast(e.message, true); } };
  const allCols: Col[] = w || rowActions ? [...cols, { key: '_a', label: '', sort: false, width: 1, render: r => <div className="row" onClick={e => e.stopPropagation()} style={{ justifyContent: 'flex-end' }}>{rowActions?.(r, reload)}{w && <button className="btn sm ghost" onClick={() => { setErr(null); setEdit({ ...r }); }}><Pencil size={13} /></button>}{w && canDelete && <button className="btn sm ghost" onClick={() => remove(r)}><Trash2 size={13} /></button>}</div> }] : cols;
  return <div className="card">
    <DataTable rows={data} loading={loading} cols={allCols} exportName={resource} actions={<>{extraActions}{w && <button className="btn primary sm" onClick={() => { setErr(null); setEdit({ ...(defaults ?? {}) }); }}><Plus size={14} />Add {title}</button>}</>} />
    {edit && <Modal title={`${edit.id ? 'Edit' : 'New'} ${title}`} onClose={() => setEdit(null)} footer={<><button className="btn" onClick={() => setEdit(null)}>Cancel</button><button className="btn primary" disabled={busy} onClick={save}>Save</button></>}>
      <ErrorBox e={err} /><div className={err ? 'mt' : ''}><FormFields fields={fields} value={edit} onChange={setEdit} /></div></Modal>}
  </div>;
}
