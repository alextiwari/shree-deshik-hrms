'use client';
import { useEffect, useState } from 'react';
import { Eye, EyeOff, LogIn, Server } from 'lucide-react';
import { post, get, setToken, apiBase } from '@/lib/api';
import { AppProvider, useApp } from '@/lib/ctx';

const VALUES = ['Discipline', 'Transparency', 'Safety', 'Quality', 'Growth'];

function Login() {
  const { branding } = useApp();
  const company = branding?.company_name ?? 'Shree Deshik Infra';
  const [email, setEmail] = useState(''); const [password, setPassword] = useState(''); const [show, setShow] = useState(false);
  const [err, setErr] = useState(''); const [busy, setBusy] = useState(false); const [forgot, setForgot] = useState(false);
  // server address is only needed in the Windows desktop app, or when the server can't be reached
  const [server, setServer] = useState(''); const [desktop, setDesktop] = useState(false); const [offline, setOffline] = useState(false); const [showServer, setShowServer] = useState(false);
  useEffect(() => {
    setServer(localStorage.getItem('sdi.server') || '');
    setDesktop(location.protocol === 'tauri:' || location.hostname === 'tauri.localhost');
    get('/setup/status').then(s => s.needs_setup && (location.href = '/setup/')).catch(() => { setOffline(true); setShowServer(true); });
  }, []);
  const submit = async (e: any) => {
    e.preventDefault(); setBusy(true); setErr('');
    try { const r = await post('/auth/login', { email, password }); setToken(r.token); const me = await get('/auth/me'); const admin = me.permissions.length > 0; location.href = admin ? '/' : '/m/'; }
    catch (e: any) { setErr(e.message); } finally { setBusy(false); }
  };
  return <div className="auth">
    <div className="auth-art">
      <div className="aurora"><i /><i /><i /><i /></div>
      <div className="ring" aria-hidden="true">
        <svg viewBox="0 0 300 300"><defs><path id="ringPath" d="M150,150 m-120,0 a120,120 0 1,1 240,0 a120,120 0 1,1 -240,0" /></defs>
          <text><textPath href="#ringPath">{VALUES.map(v => v.toUpperCase()).join(' • ')} • </textPath></text></svg>
      </div>
      <div className="brand-row rise" style={{ ['--d' as any]: '0s' }}>
        <img src="/sdi-mark.png" alt="" />
        <div><b>{company.toUpperCase()}</b><small>{branding?.tagline ?? 'YOUR FUTURE, OUR FOUNDATION'}</small></div>
      </div>
      <div className="hero">
        <div className="welcome rise" style={{ ['--d' as any]: '.15s' }}>Welcome to</div>
        <div className="hero-title rise" style={{ ['--d' as any]: '.3s' }}><em>Smart</em>HRMS</div>
        <div className="lines">
          <div className="rise l1" style={{ ['--d' as any]: '.5s' }}>Smart Attendance</div>
          <div className="rise l2" style={{ ['--d' as any]: '.65s' }}>Fair Payroll</div>
          <div className="rise l3" style={{ ['--d' as any]: '.8s' }}>Strong Teams</div>
        </div>
        <div className="sweep" />
        <div className="chips rise" style={{ ['--d' as any]: '1s' }}>{VALUES.map(v => <span key={v}>{v.toUpperCase()}</span>)}</div>
      </div>
      <div className="art-foot">© {new Date().getFullYear()} {company}</div>
    </div>

    <div className="auth-form">
      <form onSubmit={submit} className="card-in">
        <img src="/sdi-logo.png" alt={company} className="form-logo" />
        <div><div className="eyebrow">SIGN IN</div><h1>Welcome back</h1><p className="muted" style={{ margin: '4px 0 0' }}>Use your email or Employee ID</p></div>
        {err && <div className="err">{err}</div>}
        <div className="fld"><label>Email or Employee ID</label><input autoFocus autoComplete="username" value={email} onChange={e => setEmail(e.target.value)} placeholder="name@company.com or SDI-0001" /></div>
        <div className="fld"><label>Password</label>
          <div className="pw"><input type={show ? 'text' : 'password'} autoComplete="current-password" value={password} onChange={e => setPassword(e.target.value)} />
            <button type="button" className="eye" onClick={() => setShow(s => !s)} aria-label={show ? 'Hide password' : 'Show password'}>{show ? <EyeOff size={17} /> : <Eye size={17} />}</button></div>
        </div>
        <button type="button" className="link-btn" onClick={() => setForgot(f => !f)}>Forgot password?</button>
        {forgot && <div className="hint-box">Please contact HR or your administrator – they can reset your password from <b>Users</b>. You will set a new one at your next sign-in.</div>}
        <button className="btn primary signin" disabled={busy}><LogIn size={16} />{busy ? 'Signing in…' : 'Log in'}</button>
        {(desktop || offline) && <button type="button" className="btn ghost sm" style={{ alignSelf: 'center' }} onClick={() => setShowServer(s => !s)}><Server size={13} />Server connection</button>}
        {(desktop || offline) && showServer && <div className="fld"><label>Server URL</label><input value={server} placeholder="https://sdihrms.com" onChange={e => setServer(e.target.value)} /><div className="hint">{offline ? 'Server not reachable – check the address. ' : ''}Current: {apiBase()}</div>
          <button type="button" className="btn sm mt" onClick={() => { server ? localStorage.setItem('sdi.server', server) : localStorage.removeItem('sdi.server'); location.reload(); }}>Save &amp; reconnect</button></div>}
        <p className="legal">For authorised {company} staff only. Activity is recorded for security.</p>
      </form>
    </div>
  </div>;
}
export default function Page() { return <AppProvider><Login /></AppProvider>; }
