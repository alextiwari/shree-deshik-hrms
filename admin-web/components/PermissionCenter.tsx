'use client';
/** Permission Center: role matrix + field rights, user preview & temporary access, templates, bulk, approvals, history. Same engine as before. */
import { useMemo, useState } from 'react';
import * as I from 'lucide-react';
import { Badge, ErrorBox, Modal, PageHead, Tabs, useLoad, useToast } from '@/components/ui';
import { fmtDT, post, put } from '@/lib/api';

const ACT: Record<string, string> = { view: 'View', add: 'Add', edit: 'Edit', delete: 'Delete', approve: 'Approve', export: 'Export', assign: 'Assign', manage: 'Manage' };

export function PermissionCenterPage() {
  const meta = useLoad<any>('/permission-center/meta'); const [tab, setTab] = useState('roles'); const m = meta.data;
  return <>
    <PageHead title="Permission Center" sub="Who can see, add, change, approve and export what – by role, by field and by person. Rights given here are checked by the server on every request." />
    <ErrorBox e={meta.error} />
    {m && <><Tabs tabs={[['roles', 'Role permissions'], ['users', 'Users & preview'], ['templates', 'Templates'], ['bulk', 'Bulk assign'], ['requests', 'Approvals'], ['history', 'History']]} value={tab} onChange={setTab} />
      <div className="mt">{tab === 'roles' ? <RoleMatrix m={m} reload={meta.reload} /> : tab === 'users' ? <UsersPreview m={m} /> : tab === 'templates' ? <Templates m={m} /> : tab === 'bulk' ? <Bulk m={m} /> : tab === 'requests' ? <Requests m={m} /> : <History />}</div></>}
  </>;
}

function Check({ on, dis, onChange, title }: { on: boolean; dis?: boolean; onChange?: () => void; title?: string }) {
  return <input type="checkbox" checked={on} disabled={dis} title={title} onChange={onChange} />;
}

function RoleMatrix({ m, reload }: { m: any; reload: () => void }) {
  const toast = useToast(); const [rid, setRid] = useState<number>(m.roles.find((r: any) => r.key === 'sales_manager')?.id ?? m.roles[0]?.id); const [draft, setDraft] = useState<string[] | null>(null); const [reason, setReason] = useState('');
  const role = m.roles.find((r: any) => r.id === rid); const perms: string[] = draft ?? role?.permissions ?? []; const all = perms.includes('*');
  const ro = !m.me.can_manage || role?.follows_code; const mine = (p: string) => m.me.super || m.me.permissions.includes(p);
  const toggle = (p?: string) => { if (!p || ro) return; if (!mine(p)) { toast('You cannot give a right you do not have yourself', true); return; } setDraft(perms.includes(p) ? perms.filter(x => x !== p) : [...perms, p]); };
  const has = (p?: string) => !!p && (all || perms.includes(p));
  const save = async () => { try { const r = await put(`/permission-center/roles/${rid}`, { permissions: perms, reason: reason || undefined }); toast(r.status === 'requested' ? 'Sent to the Super Admin for approval (high-risk right)' : `Saved: ${r.added.length} added, ${r.removed.length} removed`); setDraft(null); setReason(''); reload(); } catch (e: any) { toast(e.message, true); } };
  const reset = async () => { if (!confirm(`Reset ${role.name} to its default rights? Changes made to this role are lost.`)) return; try { await post(`/permission-center/roles/${rid}/reset`, { confirm: true }); toast('Reset to default'); setDraft(null); reload(); } catch (e: any) { toast(e.message, true); } };
  const groups = useMemo(() => [...new Set(m.matrix.map((x: any) => x.group))] as string[], [m]);
  const can = m.matrix.filter((x: any) => Object.values(x.actions).some((p: any) => has(p))).map((x: any) => `${x.module}: ${Object.entries(x.actions).filter(([, p]: any) => has(p)).map(([a]) => ACT[a].toLowerCase()).join(', ')}`);
  return <div className="grid" style={{ gridTemplateColumns: 'minmax(0,1fr) 300px', gap: 14 }}>
    <div className="card"><div className="card-b">
      <div className="row wrap mb" style={{ gap: 8 }}><b>Role</b><select value={rid} onChange={e => { setRid(Number(e.target.value)); setDraft(null); }}>{m.roles.map((r: any) => <option key={r.id} value={r.id}>{`${r.name} (${r.users + r.extra_users} people)`}</option>)}</select>
        {role?.follows_code && <Badge c="b-gray">Fixed rights – limit a person in Users & preview</Badge>}{draft && <Badge c="b-yellow">Not saved</Badge>}</div>
      <div className="tbl-wrap"><table className="tbl"><thead><tr><th>Module</th>{m.actions.map((a: string) => <th key={a} style={{ textAlign: 'center' }}>{ACT[a]}</th>)}</tr></thead><tbody>
        {groups.map(g => [<tr key={g}><td colSpan={m.actions.length + 1} className="small" style={{ background: 'var(--tint)', fontWeight: 700 }}>{g}</td></tr>,
          ...m.matrix.filter((x: any) => x.group === g).map((x: any) => <tr key={x.module}><td>{x.module}</td>{m.actions.map((a: string) => { const p = x.actions[a]; return <td key={a} style={{ textAlign: 'center' }}>{p ? <Check on={has(p)} dis={ro || all} title={p} onChange={() => toggle(p)} /> : <span className="muted">–</span>}</td>; })}</tr>)])}
      </tbody></table></div>
      <h4 className="mt">Field-level permissions</h4>
      <div className="tbl-wrap"><table className="tbl"><thead><tr><th>Field</th><th style={{ textAlign: 'center' }}>View</th><th style={{ textAlign: 'center' }}>Edit</th></tr></thead><tbody>
        {m.fields.map((f: any) => <tr key={f.field}><td>{f.field}</td><td style={{ textAlign: 'center' }}>{f.view ? <Check on={has(f.view)} dis={ro || all} title={f.view} onChange={() => toggle(f.view)} /> : '–'}</td><td style={{ textAlign: 'center' }}>{f.edit ? <Check on={has(f.edit)} dis={ro || all} title={f.edit} onChange={() => toggle(f.edit)} /> : '–'}</td></tr>)}
      </tbody></table></div>
      <div className="small muted mt">One right can control more than one box (for example “Sales CRM: own leads” is view, add and edit of leads); ticking it ticks all of them. Hover a box to see the right’s name.</div>
    </div></div>
    <div className="card"><div className="card-h"><h3>What this role can do</h3></div><div className="card-b">
      <div className="row mb" style={{ gap: 6, fontSize: 12 }}><Badge c="b-blue">Super Admin</Badge>→<Badge c="b-gray">Admin</Badge>→<Badge c="b-yellow">{role?.name}</Badge></div>
      {all ? <div>Everything.</div> : can.length ? <ul className="small" style={{ paddingLeft: 16 }}>{can.map((x: string) => <li key={x}>{x}</li>)}</ul> : <div className="muted small">Nothing in the matrix.</div>}
      {!ro && <><label className="mt">Reason (kept in history)</label><input value={reason} onChange={e => setReason(e.target.value)} />
        <div className="row mt" style={{ gap: 6 }}><button className="btn primary" disabled={!draft} onClick={save}><I.Check size={14} />Save changes</button>{role?.has_default && <button className="btn" onClick={reset}><I.RotateCcw size={14} />Reset to default</button>}</div>
        <div className="small muted mt">High-risk rights ({m.high_risk.join(', ')}) given by anyone other than the Super Admin wait for the Super Admin’s approval.</div></>}
    </div></div>
  </div>;
}

function UsersPreview({ m }: { m: any }) {
  const toast = useToast(); const users = useLoad<any[]>('/users'); const [q, setQ] = useState(''); const [uid, setUid] = useState<number | null>(null);
  const pv = useLoad<any>(uid ? `/permission-center/users/${uid}/preview` : null, [uid]); const [f, setF] = useState<any>(null); const [only, setOnly] = useState(false);
  const list = (users.data ?? []).filter(u => !q || `${u.email} ${u.employee_code ?? ''} ${u.role_name}`.toLowerCase().includes(q.toLowerCase())).slice(0, 80);
  const change = async () => { try { const r = await post(`/permission-center/users/${uid}/permission`, { permission: f.permission, mode: f.mode, starts_at: f.starts_at || undefined, expires_at: f.expires_at || undefined, reason: f.reason || undefined }); toast(r.status === 'requested' ? 'Sent to the Super Admin for approval' : 'Saved'); setF(null); pv.reload(); } catch (e: any) { toast(e.message, true); } };
  const p = pv.data;
  return <div className="grid" style={{ gridTemplateColumns: '280px minmax(0,1fr)', gap: 14 }}>
    <div className="card"><div className="card-b"><input placeholder="Search name, email, role…" value={q} onChange={e => setQ(e.target.value)} style={{ width: '100%' }} />
      <div style={{ maxHeight: 520, overflow: 'auto' }} className="mt">{list.map(u => <div key={u.id} className="kv" style={{ cursor: 'pointer', background: uid === u.id ? 'var(--tint)' : undefined }} onClick={() => setUid(u.id)}><span className="small"><b>{u.email}</b><br />{u.role_name}{u.is_active ? '' : ' · inactive'}</span></div>)}</div></div></div>
    <div>{!uid ? <div className="card"><div className="card-b muted">Choose a person to see exactly what they can do, and why.</div></div> : <>
      <ErrorBox e={pv.error} />
      {p && <><div className="card mb"><div className="card-b"><div className="row wrap" style={{ gap: 8 }}><b>{p.user.name || p.user.email}</b><Badge c="b-blue">{p.user.role_name}</Badge>{p.extra_roles.map((x: any) => <Badge key={x.key} c="b-gray">{`+ ${x.name}`}</Badge>)}
        {!p.user.super && m.me.can_manage && <button className="btn sm primary right" onClick={() => setF({ mode: 'grant', permission: '' })}><I.Plus size={13} />Give / take a right</button>}</div>
        {p.user.super && <div className="note mt">Super Admin always has every right. Nobody can reduce it.</div>}
        {p.overrides.length > 0 && <div className="mt">{p.overrides.map((o: any) => <div key={o.permission} className="kv small"><span><Badge c={o.mode === 'grant' ? 'b-green' : 'b-red'}>{o.mode === 'grant' ? 'given' : 'switched off'}</Badge> {m.permissions[o.permission] ?? o.permission}{o.note ? ` – ${o.note}` : ''}</span>
          <span>{o.scheduled ? <Badge c="b-yellow">{`from ${fmtDT(o.starts_at)}`}</Badge> : o.active ? '' : <Badge c="b-gray">ended</Badge>}{o.expires_at ? ` until ${fmtDT(o.expires_at)}` : ''} {m.me.can_manage && <button className="btn sm" onClick={async () => { try { await post(`/permission-center/users/${uid}/permission`, { permission: o.permission, mode: 'inherit' }); pv.reload(); } catch (e: any) { toast(e.message, true); } }}>Remove</button>}</span></div>)}</div>}
      </div></div>
      <div className="card mb"><div className="card-b"><div className="tbl-wrap"><table className="tbl"><thead><tr><th>Module</th>{m.actions.map((a: string) => <th key={a} style={{ textAlign: 'center' }}>{ACT[a]}</th>)}</tr></thead><tbody>
        {p.matrix.map((x: any) => <tr key={x.module}><td>{x.module}</td>{m.actions.map((a: string) => <td key={a} style={{ textAlign: 'center' }}>{x.actions[a] == null ? <span className="muted">–</span> : x.actions[a] ? <I.Check size={14} color="var(--c-success)" /> : <I.X size={14} color="#bbb" />}</td>)}</tr>)}
        {p.fields.map((f: any) => <tr key={f.field}><td className="small">{`Field: ${f.field}`}</td><td style={{ textAlign: 'center' }}>{f.view == null ? '–' : f.view ? <I.Check size={14} color="var(--c-success)" /> : <I.X size={14} color="#bbb" />}</td><td style={{ textAlign: 'center' }}>{f.edit == null ? '–' : f.edit ? <I.Check size={14} color="var(--c-success)" /> : <I.X size={14} color="#bbb" />}</td><td colSpan={m.actions.length - 2} /></tr>)}
      </tbody></table></div></div></div>
      <div className="card"><div className="card-b"><label className="row" style={{ gap: 6 }}><input type="checkbox" checked={only} onChange={e => setOnly(e.target.checked)} />Only rights this person has</label>
        <div className="tbl-wrap mt"><table className="tbl"><thead><tr><th>Right</th><th>Has it</th><th>Because of</th></tr></thead><tbody>
          {p.rights.filter((r: any) => !only || r.has).map((r: any) => <tr key={r.permission}><td className="small"><b>{r.label}</b><div className="muted mono">{r.permission}</div></td><td>{r.has ? <Badge c="b-green">Yes</Badge> : <Badge c="b-gray">No</Badge>}</td><td className="small">{r.source ?? ''}</td></tr>)}
        </tbody></table></div></div></div></>}
    </>}</div>
    {f && <Modal title="Give or take a right" onClose={() => setF(null)} footer={<button className="btn primary" disabled={!f.permission} onClick={change}>Save</button>}>
      <div className="form">
        <div className="fld full"><label>Right</label><select value={f.permission} onChange={e => setF({ ...f, permission: e.target.value })}><option value="">Choose…</option>{Object.entries(m.permissions).filter(([k]) => !m.portal.includes(k) && (m.me.super || m.me.permissions.includes(k))).map(([k, v]: any) => <option key={k} value={k}>{v}</option>)}</select></div>
        <div className="fld"><label>Action</label><select value={f.mode} onChange={e => setF({ ...f, mode: e.target.value })}><option value="grant">Give this right</option><option value="revoke">Switch it off for this person</option></select></div>
        <div className="fld"><label>From (optional)</label><input type="datetime-local" value={f.starts_at ?? ''} onChange={e => setF({ ...f, starts_at: e.target.value })} /></div>
        <div className="fld"><label>Until (optional)</label><input type="datetime-local" value={f.expires_at ?? ''} onChange={e => setF({ ...f, expires_at: e.target.value })} /></div>
        <div className="fld full"><label>Reason</label><input value={f.reason ?? ''} onChange={e => setF({ ...f, reason: e.target.value })} /></div>
      </div><div className="small muted mt">You can only give rights you have yourself. Leave dates empty for permanent.</div></Modal>}
  </div>;
}

function PermPicker({ m, value, onChange }: { m: any; value: string[]; onChange: (v: string[]) => void }) {
  const [q, setQ] = useState('');
  return <div><input placeholder="Search rights…" value={q} onChange={e => setQ(e.target.value)} style={{ width: '100%' }} />
    <div style={{ maxHeight: 260, overflow: 'auto', border: '1px solid var(--c-border)', borderRadius: 8, padding: 6 }} className="mt">
      {Object.entries(m.permissions).filter(([k, v]: any) => !m.portal.includes(k) && (!q || `${k} ${v}`.toLowerCase().includes(q.toLowerCase()))).map(([k, v]: any) => { const mine = m.me.super || m.me.permissions.includes(k);
        return <label key={k} className="row small" style={{ gap: 6, opacity: mine ? 1 : .45 }}><input type="checkbox" disabled={!mine} checked={value.includes(k)} onChange={e => onChange(e.target.checked ? [...value, k] : value.filter(x => x !== k))} />{v}{m.high_risk.includes(k) && <Badge c="b-red">high risk</Badge>}</label>; })}</div></div>;
}

function Templates({ m }: { m: any }) {
  const toast = useToast(); const l = useLoad<any[]>('/permission-center/templates'); const users = useLoad<any[]>('/users'); const [ed, setEd] = useState<any>(null); const [ap, setAp] = useState<any>(null);
  const save = async () => { try { await post('/permission-center/templates', ed); toast('Template saved'); setEd(null); l.reload(); } catch (e: any) { toast(e.message, true); } };
  const apply = async () => { try { const r = await post(`/permission-center/templates/${ap.t.id}/apply`, { to: ap.to, role_id: ap.role_id ? Number(ap.role_id) : undefined, user_ids: ap.user_ids, starts_at: ap.starts_at || undefined, expires_at: ap.expires_at || undefined });
    toast(r.status === 'requested' ? 'Sent to the Super Admin for approval' : r.applied != null ? `${r.applied} given, ${r.requested} waiting, ${r.failed.length} failed` : 'Applied'); setAp(null); } catch (e: any) { toast(e.message, true); } };
  return <div className="card"><div className="card-b">
    {m.me.can_manage && <div className="row mb" style={{ gap: 6 }}><button className="btn primary" onClick={() => setEd({ name: '', permissions: [] })}><I.Plus size={14} />New template</button>
      <select value="" onChange={e => { const r = m.roles.find((x: any) => x.id === Number(e.target.value)); if (r) setEd({ name: `${r.name} copy`, permissions: r.permissions.filter((p: string) => p !== '*') }); }}><option value="">Start from a role…</option>{m.roles.filter((r: any) => !r.permissions.includes('*')).map((r: any) => <option key={r.id} value={r.id}>{r.name}</option>)}</select></div>}
    <ErrorBox e={l.error} />
    {(l.data ?? []).map(t => <div key={t.id} className="kv"><span><b>{t.name}</b> <span className="small muted">{`${t.permissions.length} rights${t.description ? ' · ' + t.description : ''}`}</span></span>
      {m.me.can_manage && <span className="row" style={{ gap: 6 }}><button className="btn sm" onClick={() => setAp({ t, to: 'users', user_ids: [] })}>Apply</button><button className="btn sm" onClick={() => setEd({ ...t })}><I.Pencil size={13} /></button>
        <button className="btn sm" onClick={async () => { if (!confirm('Delete this template?')) return; await post(`/permission-center/templates/${t.id}/delete`); l.reload(); }}><I.Trash2 size={13} /></button></span>}</div>)}
    {l.data && !l.data.length && <div className="muted">No templates yet – e.g. “Site sales desk”, “Accounts – collections only”.</div>}
    {ed && <Modal size="lg" title={ed.id ? 'Edit template' : 'New template'} onClose={() => setEd(null)} footer={<button className="btn primary" disabled={!ed.name || !ed.permissions.length} onClick={save}>Save</button>}>
      <div className="form"><div className="fld"><label>Name</label><input value={ed.name} onChange={e => setEd({ ...ed, name: e.target.value })} /></div><div className="fld"><label>Description</label><input value={ed.description ?? ''} onChange={e => setEd({ ...ed, description: e.target.value })} /></div></div>
      <div className="mt"><PermPicker m={m} value={ed.permissions} onChange={v => setEd({ ...ed, permissions: v })} /></div></Modal>}
    {ap && <Modal title={`Apply “${ap.t.name}”`} onClose={() => setAp(null)} footer={<button className="btn primary" onClick={apply}>Apply</button>}>
      <div className="fld"><label>Apply to</label><select value={ap.to} onChange={e => setAp({ ...ap, to: e.target.value })}><option value="users">People (given on top of their role)</option><option value="role">A role (replaces its rights)</option></select></div>
      {ap.to === 'role' ? <div className="fld mt"><label>Role</label><select value={ap.role_id ?? ''} onChange={e => setAp({ ...ap, role_id: e.target.value })}><option value="">Choose…</option>{m.roles.filter((r: any) => !r.follows_code).map((r: any) => <option key={r.id} value={r.id}>{r.name}</option>)}</select></div>
        : <><div className="form mt"><div className="fld"><label>From (optional)</label><input type="datetime-local" value={ap.starts_at ?? ''} onChange={e => setAp({ ...ap, starts_at: e.target.value })} /></div><div className="fld"><label>Until (optional)</label><input type="datetime-local" value={ap.expires_at ?? ''} onChange={e => setAp({ ...ap, expires_at: e.target.value })} /></div></div>
          <UserPick users={users.data ?? []} value={ap.user_ids} onChange={v => setAp({ ...ap, user_ids: v })} /></>}
    </Modal>}
  </div></div>;
}

function UserPick({ users, value, onChange }: { users: any[]; value: number[]; onChange: (v: number[]) => void }) {
  const [q, setQ] = useState('');
  return <div className="mt"><label>People</label><input placeholder="Search…" value={q} onChange={e => setQ(e.target.value)} style={{ width: '100%' }} />
    <div style={{ maxHeight: 220, overflow: 'auto', border: '1px solid var(--c-border)', borderRadius: 8, padding: 6 }} className="mt">
      {users.filter(u => u.is_active && u.role !== 'super_admin' && (!q || `${u.email} ${u.role_name}`.toLowerCase().includes(q.toLowerCase()))).map(u => <label key={u.id} className="row small" style={{ gap: 6 }}><input type="checkbox" checked={value.includes(u.id)} onChange={e => onChange(e.target.checked ? [...value, u.id] : value.filter(x => x !== u.id))} />{`${u.email} · ${u.role_name}`}</label>)}</div>
    <div className="small muted">{`${value.length} chosen`}</div></div>;
}

function Bulk({ m }: { m: any }) {
  const toast = useToast(); const users = useLoad<any[]>('/users'); const [v, setV] = useState<any>({ user_ids: [], permissions: [], mode: 'grant' }); const [res, setRes] = useState<any>(null);
  const go = async () => { try { const r = await post('/permission-center/bulk', { ...v, starts_at: v.starts_at || undefined, expires_at: v.expires_at || undefined, reason: v.reason || undefined }); setRes(r); toast('Done'); } catch (e: any) { toast(e.message, true); } };
  if (!m.me.can_manage) return <div className="muted">Only people who manage users can do this.</div>;
  return <div className="grid g2">
    <div className="card"><div className="card-b"><div className="form"><div className="fld"><label>Action</label><select value={v.mode} onChange={e => setV({ ...v, mode: e.target.value })}><option value="grant">Give these rights</option><option value="revoke">Switch these rights off</option><option value="inherit">Back to the role’s normal rights</option></select></div>
      <div className="fld"><label>Reason</label><input value={v.reason ?? ''} onChange={e => setV({ ...v, reason: e.target.value })} /></div>
      <div className="fld"><label>From (optional)</label><input type="datetime-local" value={v.starts_at ?? ''} onChange={e => setV({ ...v, starts_at: e.target.value })} /></div><div className="fld"><label>Until (optional)</label><input type="datetime-local" value={v.expires_at ?? ''} onChange={e => setV({ ...v, expires_at: e.target.value })} /></div></div>
      <div className="mt"><PermPicker m={m} value={v.permissions} onChange={p => setV({ ...v, permissions: p })} /></div></div></div>
    <div className="card"><div className="card-b"><UserPick users={users.data ?? []} value={v.user_ids} onChange={u => setV({ ...v, user_ids: u })} />
      <button className="btn primary mt" disabled={!v.user_ids.length || !v.permissions.length} onClick={go}>{`Apply to ${v.user_ids.length} people`}</button>
      {res && <div className="note mt">{`${res.applied} done · ${res.requested} waiting for Super Admin · ${res.failed.length} not allowed`}{res.failed.slice(0, 5).map((f: any, i: number) => <div key={i} className="small">{`#${f.user_id} ${f.permission}: ${f.error}`}</div>)}</div>}</div></div>
  </div>;
}

function Requests({ m }: { m: any }) {
  const toast = useToast(); const [all, setAll] = useState(false); const l = useLoad<any[]>(`/permission-center/requests${all ? '?status=all' : ''}`, [all]);
  const decide = async (id: number, decision: string) => { const note = decision === 'rejected' ? prompt('Why not?') ?? '' : ''; try { await post(`/permission-center/requests/${id}/decide`, { decision, note: note || undefined }); toast('Saved'); l.reload(); } catch (e: any) { toast(e.message, true); } };
  return <div className="card"><div className="card-b"><label className="row mb" style={{ gap: 6 }}><input type="checkbox" checked={all} onChange={e => setAll(e.target.checked)} />Show decided too</label>
    {(l.data ?? []).map(q => <div key={q.id} className="kv"><span className="small"><b>{q.kind === 'user_permission' ? `Give “${m.permissions[q.payload.permission] ?? q.payload.permission}” to ${q.target}` : `Change role ${q.target}: + ${(q.payload.added ?? []).join(', ')}`}</b><br />{`by ${q.requested_by_email} · ${fmtDT(q.requested_at)}${q.reason ? ' · ' + q.reason : ''}`}</span>
      <span>{q.status === 'pending' ? (m.me.super ? <span className="row" style={{ gap: 6 }}><button className="btn sm primary" onClick={() => decide(q.id, 'approved')}>Approve</button><button className="btn sm" onClick={() => decide(q.id, 'rejected')}>Reject</button></span> : <Badge c="b-yellow">Waiting for Super Admin</Badge>) : <Badge s={q.status} />}</span></div>)}
    {l.data && !l.data.length && <div className="muted">Nothing waiting.</div>}</div></div>;
}

function History() {
  const l = useLoad<any[]>('/permission-center/history');
  const show = (v: any) => v == null ? '' : typeof v === 'string' ? v : JSON.stringify(v).slice(0, 220);
  return <div className="card"><div className="card-b"><div className="tbl-wrap"><table className="tbl"><thead><tr><th>When</th><th>Who</th><th>What</th><th>Before</th><th>After</th></tr></thead><tbody>
    {(l.data ?? []).map(a => <tr key={a.id}><td className="small">{fmtDT(a.created_at)}</td><td className="small">{a.actor}</td><td className="small"><b>{a.action}</b><div className="muted">{`${a.entity} #${a.entity_id ?? ''}`}</div></td><td className="small mono">{show(a.old_value)}</td><td className="small mono">{show(a.new_value)}</td></tr>)}
    {l.data && !l.data.length && <tr><td colSpan={5} className="muted">No changes yet.</td></tr>}
  </tbody></table></div></div></div>;
}
