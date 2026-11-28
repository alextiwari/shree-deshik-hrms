'use client';
import { useState } from 'react';
import { post, setToken } from '@/lib/api';
export default function Setup() {
  const [v, setV] = useState({ first_name: '', last_name: '', email: '', password: '', confirm: '' }); const [err, setErr] = useState<any>(null);
  const submit = async (e: any) => { e.preventDefault(); if (v.password !== v.confirm) return setErr({ message: 'Passwords do not match' });
    try { const r = await post('/setup/initial-admin', v); setToken(r.token); location.href = '/'; } catch (e) { setErr(e); } };
  return <div className="auth" style={{ gridTemplateColumns: '1fr' }}><div className="auth-form"><form onSubmit={submit}>
    <img src="/sdi-logo.png" alt="" style={{ width: 200, alignSelf: 'center' }} />
    <h1>First-time setup</h1><p className="muted" style={{ margin: 0 }}>Create the Super Admin account. There is no default password — choose a strong one and keep it safe.</p>
    {err && <div className="err">{err.message}{err.errors && ': ' + err.errors.join(', ')}</div>}
    {(['first_name', 'last_name', 'email'] as const).map(k => <div className="fld" key={k}><label>{k.replace('_', ' ')}</label><input value={v[k]} onChange={e => setV({ ...v, [k]: e.target.value })} /></div>)}
    <div className="fld"><label>Password</label><input type="password" value={v.password} onChange={e => setV({ ...v, password: e.target.value })} /><div className="hint">Minimum 10 characters with letters and numbers.</div></div>
    <div className="fld"><label>Confirm password</label><input type="password" value={v.confirm} onChange={e => setV({ ...v, confirm: e.target.value })} /></div>
    <button className="btn primary" style={{ justifyContent: 'center', padding: 11 }}>Create Super Admin</button>
  </form></div></div>;
}
