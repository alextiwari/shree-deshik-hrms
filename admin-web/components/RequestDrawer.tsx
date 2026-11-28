'use client';
import React, { useEffect, useState } from 'react';
import { X, Paperclip } from 'lucide-react';
import { Badge, toast } from './ui';
import { Status } from './status';
import { api, download, fmtD, fmtDT, session } from '@/lib/api';

export const durationText = (r: any) => r.duration_type === 'half_day' ? `Half day (${r.half_day_session === 'first_half' ? '1st' : '2nd'} half)`
  : ['hourly', 'custom_time'].includes(r.duration_type) ? `${String(r.start_time).slice(0, 5)}–${String(r.end_time).slice(0, 5)} (${Math.round(r.total_minutes / 6) / 10} h)` : `${Number(r.total_days)} day${Number(r.total_days) === 1 ? '' : 's'}`;

export default function RequestDrawer({ id, onClose, onChanged }: { id: number; onClose: () => void; onChanged: () => void }) {
  const [r, setR] = useState<any>(null); const [comment, setComment] = useState(''); const [busy, setBusy] = useState(false);
  const me = session()!.user;
  const load = () => api(`/leave/requests/${id}`).then(setR).catch((e) => toast(e.message, 'bad'));
  useEffect(() => { load(); }, [id]); // eslint-disable-line
  async function act(path: string, body: any, ok: string) {
    setBusy(true);
    try { setR(await api(`/leave/requests/${id}/${path}`, { body })); setComment(''); toast(ok); onChanged(); } catch (e: any) { toast(e.message, 'bad'); } finally { setBusy(false); }
  }
  if (!r) return <div className="drawer">Loading…</div>;
  const open = ['pending', 'in_review'].includes(r.status);
  const mine = r.approvals.find((a: any) => a.approver_user_id === me.id && a.decision === 'pending' && (r.is_emergency || a.step_order === r.current_step));
  const sa = me.role === 'super_admin' && open && !mine;
  const cancel = (open && (r.employee_id === me.employeeId || ['super_admin', 'hr_manager'].includes(me.role))) || (r.status === 'approved' && ['super_admin', 'hr_manager'].includes(me.role));
  return (
    <>
      <div className="overlay" onClick={onClose} />
      <aside className="drawer" role="dialog" aria-label={r.request_no}>
        <div className="card-head"><h2>{r.request_no}</h2><button className="icon-btn" onClick={onClose} aria-label="Close"><X size={18} /></button></div>
        <div className="row"><span className="dot" style={{ background: r.color }} /><b>{r.type_name}</b><Status s={r.status} emergency={r.is_emergency} /></div>
        <div className="grid g2 tight mt">{[['Employee', `${r.employee_name} (${r.employee_code})`], ['Department', r.department], ['Dates', `${fmtD(r.start_date)}${r.end_date !== r.start_date ? ` → ${fmtD(r.end_date)}` : ''}`], ['Duration', durationText(r)],
          ['Reason', r.reason], ['Submitted', `${fmtDT(r.created_at)} via ${r.submitted_via}`], ['Workflow', r.workflow_name || 'Fallback: Super Admin'],
          ...(r.status === 'approved' && r.category === 'leave' ? [['Salary treatment', `${r.paid_days} paid · ${r.unpaid_days} unpaid`]] : []),
          ...(r.decided_at ? [['Decision', `${r.status} by ${r.decided_by_name || 'Admin'} · ${fmtDT(r.decided_at)}${r.decision_comment ? ` – “${r.decision_comment}”` : ''}`]] : []),
          ...(r.permission ? [['Attendance check', `${r.permission.compliance.replace('_', ' ')}${r.permission.variance_minutes ? ` (+${r.permission.variance_minutes} min)` : ''}`]] : [])]
          .map(([k, v]: any) => <div className="kv" key={k}><span className="small muted">{k}</span><b>{v || '—'}</b></div>)}</div>
        {r.documentation_pending && <div className="alert warn mt">Supporting document is still pending.</div>}
        {r.attachments.length > 0 && <div className="files mt">{r.attachments.map((f: any) => <button key={f.id} className="file" onClick={() => download(`/leave/files/${f.id}`, f.original_name).catch((e) => toast(e.message, 'bad'))}><Paperclip size={16} /><span>{f.original_name}</span><span className="small muted">{Math.round(f.size_bytes / 1024)} KB</span></button>)}</div>}
        <h3 className="mt">Approval chain</h3>
        <ul className="chain">{r.approvals.map((a: any) => <li key={a.id} className={a.decision}><b>{a.is_override ? 'Super Admin – direct decision' : `Stage ${a.step_order}`}</b> · {a.approver_name} <span className="small muted">({a.approver_label}{a.parallel_rule === 'any' ? ', any one' : ''}{a.is_final_authority ? ', final' : ''})</span>
          <div className="small">{a.decision === 'pending' ? (a.step_order === r.current_step || r.is_emergency ? 'Waiting – current stage' : 'Waiting') : `${a.decision.toUpperCase()} ${a.decided_at ? `· ${fmtDT(a.decided_at)}` : ''}`}</div>{a.comment && <div className="small">“{a.comment}”</div>}</li>)}</ul>
        {(mine || sa || cancel) && <div className="card mt" style={{ background: 'var(--soft)' }}>
          <label className="lbl" htmlFor="cmt">Comment {mine || sa ? '(required to reject)' : ''}</label><textarea id="cmt" className="inp" rows={2} value={comment} onChange={(e) => setComment(e.target.value)} />
          <div className="row mt">
            {mine && <><button className="btn ok" disabled={busy} onClick={() => act('approve', { comment }, 'Approved – employee notified')}>Approve</button><button className="btn bad" disabled={busy} onClick={() => act('reject', { comment }, 'Rejected – employee notified')}>Reject</button></>}
            {sa && <><button className="btn primary" disabled={busy} onClick={() => act('approve', { comment, override: true }, 'Approved (direct)')}>Direct approve</button><button className="btn bad" disabled={busy} onClick={() => act('reject', { comment, override: true }, 'Rejected (direct)')}>Direct reject</button></>}
            {cancel && <button className="btn" disabled={busy} onClick={() => act('cancel', { reason: comment || undefined }, r.status === 'approved' ? 'Leave revoked' : 'Request cancelled')}>{r.status === 'approved' ? 'Revoke' : 'Cancel request'}</button>}
          </div>
          {!mine && open && !sa && <p className="small muted">You are informed about this request but are not the approver at this stage.</p>}
        </div>}
        <h3 className="mt">History</h3><ul className="feed">{r.history.map((h: any, i: number) => <li key={i}><b>{h.action.replace(/_/g, ' ')}</b> · {h.login || 'system'}<span className="small muted feed-t">{fmtDT(h.at)}</span></li>)}</ul>
        <Badge tone="muted">Notifications never give approval rights</Badge>
      </aside>
    </>
  );
}
