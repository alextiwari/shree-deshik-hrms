'use client';
import { useEffect, useState } from 'react';
import { LogIn, Server } from 'lucide-react';
import { post, get, setToken, apiBase } from '@/lib/api';
import { AppProvider, useApp } from '@/lib/ctx';

function Login() {
  const { branding } = useApp();
  const [email, setEmail] = useState(''); const [password, setPassword] = useState(''); const [err, setErr] = useState(''); const [busy, setBusy] = useState(false);
  const [server, setServer] = useState(''); const [showServer, setShowServer] = useState(false);
  useEffect(() => { setServer(localStorage.getItem('sdi.server') || ''); get('/setup/status').then(s => s.needs_setup && (location.href = '/setup/')).catch(() => setShowServer(true)); }, []);
  const submit = async (e: any) => {
    e.preventDefault(); setBusy(true); setErr('');
    try { const r = await post('/auth/login', { email, password }); setToken(r.token); const me = await get('/auth/me'); const admin = me.permissions.length > 0; location.href = admin ? '/' : '/m/'; }
    catch (e: any) { setErr(e.message); } finally { setBusy(false); }
  };
  return <div className="auth">
    <div className="auth-art"><div className="grid-bg" />
      <div className="row" style={{ position: 'relative' }}><img src="/sdi-mark.png" alt="" style={{ width: 52, height: 52, background: '#fff', borderRadius: 12, padding: 4 }} /><div><b style={{ fontSize: 17, letterSpacing: '.04em' }}>{(branding?.company_name ?? 'Shree Deshik Infra').toUpperCase()}</b><div style={{ fontSize: 11, letterSpacing: '.16em', opacity: .7 }}>{branding?.tagline ?? 'YOUR FUTURE, OUR FOUNDATION'}</div></div></div>
      <h1>Workforce, payroll &amp; sites —<br /><em>one integrated system.</em></h1>
      <p>Attendance with GPS geofencing, configurable salary rules, multi-level approvals, expenses, assets and payslips — for every employee, from one database.</p>
      <div className="feature-chips"><span>24 integrated modules</span><span>Android employee app</span><span>Windows desktop</span><span>Role-based security</span></div>
      <div style={{ marginTop: 40, fontSize: 11, opacity: .5, position: 'relative' }}>© {new Date().getFullYear()} {branding?.company_name ?? 'Shree Deshik Infra'}</div>
    </div>
    <div className="auth-form"><form onSubmit={submit}>
      <img src="/sdi-logo.png" alt="Shree Deshik Infra" style={{ width: 210, alignSelf: 'center', marginBottom: 8 }} />
      <div><h1>Sign in</h1><p className="muted" style={{ margin: '6px 0 0' }}>Admin, HR, Accounts &amp; Management</p></div>
      {err && <div className="err">{err}</div>}
      <div className="fld"><label>Email or Employee ID</label><input autoFocus value={email} onChange={e => setEmail(e.target.value)} placeholder="name@company.com or SDI-0001" /></div>
      <div className="fld"><label>Password</label><input type="password" value={password} onChange={e => setPassword(e.target.value)} /></div>
      <button className="btn primary" style={{ justifyContent: 'center', padding: 11 }} disabled={busy}><LogIn size={16} />{busy ? 'Signing in…' : 'Sign in'}</button>
      <button type="button" className="btn ghost sm" style={{ alignSelf: 'center' }} onClick={() => setShowServer(s => !s)}><Server size={13} />Server connection</button>
      {showServer && <div className="fld"><label>Server URL (desktop app)</label><input value={server} placeholder="https://hrms.yourcompany.com" onChange={e => setServer(e.target.value)} /><div className="hint">Current API: {apiBase()}</div>
        <button type="button" className="btn sm mt" onClick={() => { server ? localStorage.setItem('sdi.server', server) : localStorage.removeItem('sdi.server'); location.reload(); }}>Save &amp; reconnect</button></div>}
    </form></div>
  </div>;
}
export default function Page() { return <AppProvider><Login /></AppProvider>; }
