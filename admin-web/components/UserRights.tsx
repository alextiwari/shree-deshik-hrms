'use client';
import { useState } from 'react';
import { WaIcon } from '@/components/CallBtns';
import * as I from 'lucide-react';
import { Badge, ErrorBox, Modal, useLoad, useToast } from '@/components/ui';
import { post, fmtDT } from '@/lib/api';
import { useApp } from '@/lib/ctx';

/** (86) Per-person rights: every permission with an ON / OFF switch; "Role default" removes the personal override. Optional end date. */
export function UserRights({ user, onClose }: { user: any; onClose: () => void }) {
  const { can } = useApp(); const toast = useToast(); const d = useLoad<any>(`/users/${user.id}/permissions`); const [err, setErr] = useState<any>(null); const [until, setUntil] = useState('');
  const edit = can('roles.manage') && !d.data?.locked;
  const set = async (permission: string, mode: 'grant' | 'revoke' | 'inherit') => {
    try { d.setData(await post(`/users/${user.id}/permissions`, { permission, mode, expires_at: mode !== 'inherit' && until ? new Date(until + 'T23:59:59+05:30').toISOString() : undefined })); toast('Rights updated – applies immediately (web & mobile)'); setErr(null); } catch (e) { setErr(e); }
  };
  const x = d.data; const eff = new Set<string>(x?.effective ?? []); const role = new Set<string>(x?.role_permissions ?? []); const ov = new Map<string, any>((x?.overrides ?? []).map((o: any) => [o.permission, o]));
  const groups: Record<string, string[]> = {};
  Object.keys(x?.all ?? {}).forEach(k => { const g = k.split('.')[0]; (groups[g] ??= []).push(k); });
  return <Modal size="xl" title={<>Rights · {user.employee_name?.trim() || user.email} <span className="muted" style={{ fontWeight: 500 }}>({x?.role_name ?? user.role_name})</span></>} onClose={onClose} footer={<button className="btn primary" onClick={onClose}>Done</button>}>
    <ErrorBox e={err} />
    {x?.locked ? <div className="note">Super Admin always has every right – it cannot be reduced.</div> : <>
      <div className="note small mb">Switch any right ON or OFF for this person only. <b>Role default</b> = follow the role ({x?.role_name}). Changes apply immediately on web and mobile and are recorded in the audit log.
        {edit && <span> &nbsp;Give it only until: <input type="date" value={until} onChange={e => setUntil(e.target.value)} style={{ padding: '2px 6px' }} /> {until && <button className="btn sm ghost" onClick={() => setUntil('')}>no end date</button>}</span>}</div>
      <div className="grid g2">{Object.entries(groups).map(([g, keys]) => <div key={g} className="card"><div className="card-h"><h3 style={{ textTransform: 'capitalize' }}>{g}</h3></div><div className="card-b">
        {keys.map(k => { const o = ov.get(k); const on = eff.has(k); return <div key={k} className="kv" style={{ alignItems: 'center' }}>
          <span><span style={{ color: on ? 'var(--c-success)' : 'var(--c-text-muted)' }}>{on ? <I.CheckCircle2 size={14} style={{ verticalAlign: -2 }} /> : <I.Circle size={14} style={{ verticalAlign: -2 }} />}</span> {x.all[k]}
            {o && <div className="small muted">{o.mode === 'grant' ? 'given personally' : 'removed personally'}{o.expires_at ? ` · until ${fmtDT(o.expires_at)}` : ''}{o.granted_by_email ? ` · by ${o.granted_by_email}` : ''}</div>}
            {!o && <div className="small muted">{role.has(k) ? 'from role' : 'not in role'}</div>}</span>
          {edit ? <div className="row" style={{ gap: 4 }}>
            <button className={`btn sm ${o?.mode === 'grant' ? 'primary' : ''}`} onClick={() => set(k, 'grant')}>ON</button>
            <button className={`btn sm ${o?.mode === 'revoke' ? 'danger' : ''}`} onClick={() => set(k, 'revoke')}>OFF</button>
            <button className="btn sm ghost" disabled={!o} onClick={() => set(k, 'inherit')} title="Follow the role again">Role default</button></div>
            : <Badge c={on ? 'b-green' : 'plain'}>{on ? 'ON' : 'OFF'}</Badge>}
        </div>; })}</div></div>)}</div></>}
  </Modal>;
}

/** (12) Create logins for all employees who don't have one; show ID + temporary password with WhatsApp send links. */
export function BulkLogins({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const toast = useToast(); const [res, setRes] = useState<any>(null); const [err, setErr] = useState<any>(null); const [busy, setBusy] = useState(false);
  const appLink = typeof window !== 'undefined' ? `${location.origin}/download/SDI-Employee.apk` : '';
  const msg = (u: any) => `Namaste ${u.name},\nSDI HRMS app: ${appLink}\nLogin ID: ${u.login}\nTemporary password: ${u.temporary_password}\nपहली बार login पर अपना नया password बनाइए।`;
  const csv = () => { const rows = [['Name', 'Employee ID', 'Phone', 'Temporary password'], ...res.users.map((u: any) => [u.name, u.login, u.phone ?? '', u.temporary_password])]; const b = new Blob([rows.map(r => r.map((c: any) => `"${String(c).replace(/"/g, '""')}"`).join(',')).join('\n')], { type: 'text/csv' }); const a = document.createElement('a'); a.href = URL.createObjectURL(b); a.download = 'new-logins.csv'; a.click(); };
  return <Modal size="xl" title="Logins for all employees" onClose={onClose} footer={res ? <><button className="btn" onClick={csv}><I.Download size={14} />Download list</button><button className="btn primary" onClick={() => { onDone(); onClose(); }}>Done</button></> : <><button className="btn" onClick={onClose}>Cancel</button>
    <button className="btn primary" disabled={busy} onClick={async () => { setBusy(true); try { setRes(await post('/users/bulk-create', {})); toast('Logins created'); } catch (e) { setErr(e); } finally { setBusy(false); } }}><I.UserPlus size={15} />{busy ? 'Creating…' : 'Create logins now'}</button></>}>
    <ErrorBox e={err} />
    {!res ? <p>Every active employee <b>without a login</b> gets one (role <b>Employee</b>). They log in with their <b>Employee ID</b> and a temporary password, and set their own password at first login. You can change anyone’s role or rights afterwards.</p>
      : res.created === 0 ? <div className="empty">Everyone already has a login.</div>
      : <><div className="note mb small">⚠️ Passwords are shown only now. Send each person their own message (not in a group).</div>
        <div className="tbl-wrap"><table className="tbl"><thead><tr><th>Name</th><th>Login ID</th><th>Temporary password</th><th>Phone</th><th /></tr></thead><tbody>
          {res.users.map((u: any) => <tr key={u.employee_id}><td><b>{u.name}</b></td><td className="mono">{u.login}</td><td className="mono">{u.temporary_password}</td><td>{u.phone ?? '—'}</td>
            <td>{u.phone ? <a className="btn sm" style={{ background: '#25D366', color: '#fff', borderColor: '#25D366' }} target="_blank" rel="noreferrer" href={`https://wa.me/${String(u.phone).replace(/\D/g, '').replace(/^(\d{10})$/, '91$1')}?text=${encodeURIComponent(msg(u))}`}><WaIcon size={13} />WhatsApp</a> : <span className="muted small">no phone</span>}</td></tr>)}</tbody></table></div></>}
  </Modal>;
}
