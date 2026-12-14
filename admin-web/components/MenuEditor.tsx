'use client';
// "Customize menu": every person can hide menu items they don't use; Super Admin / Admin can also do it for any other person.
// Hiding only tidies the menu – what someone may open is still decided by their rights.
import { useEffect, useMemo, useState } from 'react';
import * as I from 'lucide-react';
import { ErrorBox, Modal, useLoad, useToast } from './ui';
import { get, put } from '@/lib/api';
import { useApp } from '@/lib/ctx';

type G = [string, { href: string; label: string; icon: any }[]];
const nice = (s: string) => { const t = String(s ?? '').replace(/_/g, ' ').trim(); return t ? t[0].toUpperCase() + t.slice(1) : t; };

export function MenuEditor({ groups, onClose }: { groups: G[]; onClose: () => void }) {
  const { me, can, reload } = useApp(); const toast = useToast();
  const admin = !!me && (['super_admin', 'admin'].includes(me.role) || ((me as any).extra_roles ?? []).some((r: string) => ['super_admin', 'admin'].includes(r))) && can('roles.manage');
  const users = useLoad<any[]>(admin ? '/users' : null);
  const [who, setWho] = useState<number | 'me'>('me'); const [hidden, setHidden] = useState<Set<string> | null>(null); const [err, setErr] = useState<any>(null); const [busy, setBusy] = useState(false); const [q, setQ] = useState('');
  useEffect(() => { setHidden(null); setErr(null); get<any>(who === 'me' ? '/me/menu' : `/users/${who}/menu`).then(r => setHidden(new Set(r.hidden ?? []))).catch(setErr); }, [who]);
  const people = useMemo(() => (users.data ?? []).filter(u => u.is_active && u.id !== me?.user_id).filter(u => !q || `${u.email} ${u.employee_code ?? ''} ${u.role_name ?? ''}`.toLowerCase().includes(q.toLowerCase())), [users.data, q, me]);
  const flip = (hrefs: string[], show: boolean) => { const s = new Set(hidden); for (const h of hrefs) show ? s.delete(h) : s.add(h); setHidden(s); };
  const total = groups.reduce((a, [, it]) => a + it.length, 0); const shown = hidden ? total - groups.reduce((a, [, it]) => a + it.filter(i => hidden.has(i.href)).length, 0) : 0;
  return <Modal size="lg" title="Customize menu" onClose={onClose} footer={<><span className="small muted" style={{ marginRight: 'auto' }}>{hidden ? `${shown} of ${total} items shown` : ''}</span>
      <button className="btn" onClick={() => setHidden(new Set())}>Show all</button>
      <button className="btn primary" disabled={!hidden || busy} onClick={async () => { setBusy(true); try { await put(who === 'me' ? '/me/menu' : `/users/${who}/menu`, { hidden: [...hidden!] }); toast('Menu saved'); if (who === 'me') { await reload(); onClose(); } } catch (e) { setErr(e); } finally { setBusy(false); } }}><I.Check size={15} />Save menu</button></>}>
    <p className="muted" style={{ marginTop: 0 }}>Untick what should not show in the menu. Hiding only tidies the menu – rights stay the same (set rights in Users or Permission center).</p>
    {admin && <div className="row mb" style={{ gap: 8, flexWrap: 'wrap' }}>
      <label className="small muted">Menu of</label>
      <select value={String(who)} onChange={e => setWho(e.target.value === 'me' ? 'me' : Number(e.target.value))} style={{ maxWidth: 360 }}>
        <option value="me">Me ({me?.email})</option>{people.map(u => <option key={u.id} value={u.id}>{u.email}{u.employee_code ? ` · ${u.employee_code}` : ''} · {nice(u.role_name ?? u.role)}</option>)}</select>
      <input placeholder="Find a person" value={q} onChange={e => setQ(e.target.value)} style={{ maxWidth: 200 }} /></div>}
    <ErrorBox e={err} />
    {!hidden ? <div className="empty">Loading…</div> : <div className="menu-ed">{groups.map(([g, items]) => { const all = items.every(i => !hidden.has(i.href)); const none = items.every(i => hidden.has(i.href));
      return <div key={g} className="menu-ed-g"><label className="menu-ed-h"><input type="checkbox" checked={all} ref={el => { if (el) el.indeterminate = !all && !none; }} onChange={() => flip(items.map(i => i.href), !all)} /><b>{g}</b><span className="small muted">{items.filter(i => !hidden.has(i.href)).length}/{items.length}</span></label>
        {items.map(i => { const Ic = i.icon; return <label key={g + i.href} className="menu-ed-i"><input type="checkbox" checked={!hidden.has(i.href)} onChange={e => flip([i.href], e.target.checked)} /><Ic size={15} />{i.label}</label>; })}</div>; })}</div>}
    {who !== 'me' && <p className="small muted mb0">Items this person has no right to are never shown, whatever is ticked here.</p>}
  </Modal>;
}
