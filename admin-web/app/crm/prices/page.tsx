'use client';
// Price list approvals: changes by sales / inventory staff wait here; the approver approves or rejects with one click (or all at once).
import { useState } from 'react';
import * as I from 'lucide-react';
import { AdminPage } from '@/components/AdminPage';
import { DataTable } from '@/components/DataTable';
import { Badge, PageHead, Tabs, useLoad, useToast } from '@/components/ui';
import { fmtDT, inr, post } from '@/lib/api';
import { useApp } from '@/lib/ctx';

function Prices() {
  const [st, setSt] = useState('pending'); const D = useLoad<any[]>(`/crm/price-requests?status=${st}`, [st]); const { can } = useApp(); const toast = useToast(); const [sel, setSel] = useState<number[]>([]);
  const ok = can('crm.price.approve'); const rows = D.data ?? [];
  const go = async (decision: 'approve' | 'reject', ids: number[]) => { const note = decision === 'reject' ? prompt('Reason (optional)') ?? undefined : undefined; try { const r = await post('/crm/price-requests/decide', { ids, decision, note }); toast(`${r.done} ${decision === 'approve' ? 'approved – new price is live' : 'rejected'}`); setSel([]); D.reload(); } catch (e: any) { toast(e.message, true); } };
  return <><PageHead title="Price approvals" sub="Only approved prices reach the price list, the app and WhatsApp shares. Others' changes wait here." />
    <Tabs tabs={[['pending', 'Waiting'], ['approved', 'Approved'], ['rejected', 'Rejected']]} value={st} onChange={v => { setSt(v); setSel([]); }} />
    {st === 'pending' && ok && rows.length > 0 && <div className="card mb mt"><div className="toolbar" style={{ gap: 8 }}><label className="check"><input type="checkbox" checked={sel.length === rows.length} onChange={e => setSel(e.target.checked ? rows.map(r => r.id) : [])} /> Select all</label>
      {sel.length > 0 && <><button className="btn success" onClick={() => go('approve', sel)}><I.CheckCheck size={15} />Approve {sel.length}</button><button className="btn" onClick={() => go('reject', sel)}><I.X size={15} />Reject {sel.length}</button></>}</div></div>}
    <div className="card mt"><DataTable rows={rows} loading={D.loading} cols={[
      ...(st === 'pending' && ok ? [{ key: 's', label: '', sort: false, render: (r: any) => <input type="checkbox" checked={sel.includes(r.id)} onChange={e => setSel(e.target.checked ? [...sel, r.id] : sel.filter(x => x !== r.id))} /> }] : []),
      { key: 'unit', label: 'Project · unit', render: r => <div><b>{r.unit}</b> {r.config ?? ''}<div className="small muted">{r.project}</div></div> },
      { key: 'old_rate', label: 'Old price', num: true, render: r => r.old_rate == null ? '—' : inr(r.old_rate) }, { key: 'new_rate', label: 'New price', num: true, render: r => <b>{inr(r.new_rate)}</b> },
      { key: 'chg', label: 'Change', num: true, render: r => r.old_rate ? <Badge c={r.new_rate >= r.old_rate ? 'b-green' : 'b-red'}>{((r.new_rate - r.old_rate) / r.old_rate * 100).toFixed(1)}%</Badge> : 'new' },
      { key: 'requested_by_name', label: 'Asked by', render: r => <div>{r.requested_by_name}<div className="small muted">{fmtDT(r.created_at)}{r.reason ? ` · ${r.reason}` : ''}</div></div> },
      ...(st === 'pending' && ok ? [{ key: 'a', label: '', sort: false, render: (r: any) => <span className="row" style={{ gap: 4 }}><button className="btn sm success" onClick={() => go('approve', [r.id])}><I.Check size={13} />Approve</button><button className="btn sm" onClick={() => go('reject', [r.id])}>Reject</button></span> }] : [{ key: 'note', label: 'Note' }])]} /></div></>;
}
export default function Page() { return <AdminPage><Prices /></AdminPage>; }
