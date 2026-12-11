'use client';
import { useEffect, useState } from 'react';
import { Eye, EyeOff, LogIn, Server } from 'lucide-react';
import { post, get, setToken, apiBase } from '@/lib/api';
import { AppProvider, useApp } from '@/lib/ctx';

function Forgot({ login }: { login: string }) {
  const [who, setWho] = useState(login); const [step, setStep] = useState<'ask' | 'code' | 'hr' | 'done'>('ask'); const [msg, setMsg] = useState(''); const [err, setErr] = useState('');
  const [code, setCode] = useState(''); const [p1, setP1] = useState(''); const [p2, setP2] = useState(''); const [busy, setBusy] = useState(false);
  const send = async () => { setErr(''); setBusy(true); try { const r = await post('/auth/forgot-password', { login: who }); setMsg(r.message); setStep(r.channel === 'email' ? 'code' : 'hr'); } catch (e: any) { setErr(e.message); } finally { setBusy(false); } };
  const reset = async () => { setErr(''); if (p1 !== p2) return setErr('Both passwords must match'); setBusy(true); try { await post('/auth/reset-with-code', { login: who, code, new_password: p1 }); setStep('done'); } catch (e: any) { setErr(e.message); } finally { setBusy(false); } };
  return <div className="hint-box" style={{ display: 'grid', gap: 8 }}>
    {err && <div className="err">{err}</div>}
    {step === 'ask' && <><span>Enter your email / mobile / Employee ID. A 6-digit code will be sent to your registered email.</span>
      <input value={who} onChange={e => setWho(e.target.value)} placeholder="SDI-0001 or email" /><button type="button" className="btn sm primary" disabled={busy || !who.trim()} onClick={send}>Send code</button></>}
    {step === 'code' && <><span>{msg}. Enter the code and your new password (10+ characters, letters and numbers).</span>
      <input value={code} onChange={e => setCode(e.target.value)} placeholder="6-digit code" inputMode="numeric" maxLength={6} />
      <input type="password" value={p1} onChange={e => setP1(e.target.value)} placeholder="New password" autoComplete="new-password" />
      <input type="password" value={p2} onChange={e => setP2(e.target.value)} placeholder="New password again" autoComplete="new-password" />
      <button type="button" className="btn sm primary" disabled={busy || code.length < 6 || !p1} onClick={reset}>Set new password</button>
      <button type="button" className="link-btn" onClick={send}>Send the code again</button></>}
    {step === 'hr' && <span>{msg || 'Request sent to HR.'} (No email on your record – ask HR to add your email so you can reset it yourself next time.)</span>}
    {step === 'done' && <span>✓ Password changed. Log in with the new password.</span>}
  </div>;
}

const VALUES = ['Discipline', 'Transparency', 'Safety', 'Quality', 'Growth'];

function Login() {
  const { branding } = useApp();
  const company = branding?.company_name ?? 'Shree Deshik Infra';
  const [email, setEmail] = useState(''); const [password, setPassword] = useState(''); const [show, setShow] = useState(false);
  const [err, setErr] = useState(''); const [busy, setBusy] = useState(false); const [forgot, setForgot] = useState(false); const [otp, setOtp] = useState<string | null>(null);
  // server address is only needed in the Windows desktop app, or when the server can't be reached
  const [help, setHelp] = useState<{ phone: string | null; tel: string | null } | null>(null);
  const [server, setServer] = useState(''); const [desktop, setDesktop] = useState(false); const [offline, setOffline] = useState(false); const [showServer, setShowServer] = useState(false);
  useEffect(() => {
    const u = new URLSearchParams(location.search).get('u'); if (u) setEmail(u.replace(/[^\d@.\w-]/g, '').slice(0, 80));
    setServer(localStorage.getItem('sdi.server') || '');
    setDesktop(location.protocol === 'tauri:' || location.hostname === 'tauri.localhost');
    get('/public/login-support').then(setHelp).catch(() => {});
    get('/setup/status').then(s => s.needs_setup && (location.href = '/setup/')).catch(() => { setOffline(true); setShowServer(true); });
  }, []);
  const submit = async (e: any) => {
    e.preventDefault(); setBusy(true); setErr('');
    try { const r = await post('/auth/login', { email, password, ...(otp ? { otp } : {}) }); setToken(r.token); const me = await get('/auth/me'); const admin = me.permissions.length > 0; location.href = admin ? '/' : '/m/'; }
    catch (e: any) { if (/authenticator/.test(e.message) && otp === null) { setOtp(''); setErr('Two-step login is on: enter the 6-digit code from your authenticator app'); } else setErr(e.message); } finally { setBusy(false); }
  };
  return <div className="auth">
    <div className="auth-art">
      <div className="art-photo" aria-hidden="true" />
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
        <div className="sub-line rise" style={{ ['--d' as any]: '.42s' }}>HR · Sales CRM · Accounts · Construction — one login</div>
        <div className="rot rise" style={{ ['--d' as any]: '.55s' }}><div>{['Smart Attendance', 'Fair Payroll', 'Connected Sales', 'Live Construction', 'Smart Attendance'].map((t, i) => <span key={i} className={'r' + (i % 4)}>{t}</span>)}</div></div>
        <div className="sweep" />
        <div className="chips rise" style={{ ['--d' as any]: '1s' }}>{VALUES.map(v => <span key={v}>{v.toUpperCase()}</span>)}</div>
      </div>
      <div className="art-foot">© {new Date().getFullYear()} {company}</div>
    </div>

    <div className="auth-form">
      <form onSubmit={submit} className="card-in">
        <img src="/sdi-logo.png" alt={company} className="form-logo" />
        <div><div className="eyebrow">SIGN IN</div><h1>Welcome back</h1><p className="muted" style={{ margin: '4px 0 0' }}>Email, mobile, Employee ID, name or nickname</p></div>
        {err && <div className="err">{err}</div>}
        <div className="fld"><label>Email / Mobile / Employee ID / Name</label><input autoFocus autoComplete="username" value={email} onChange={e => setEmail(e.target.value)} placeholder="SDI-0001, 98xxxxxxxx or your name" /></div>
        <div className="fld"><label>Password</label>
          <div className="pw"><input type={show ? 'text' : 'password'} autoComplete="current-password" value={password} onChange={e => setPassword(e.target.value)} />
            <button type="button" className="eye" onClick={() => setShow(s => !s)} aria-label={show ? 'Hide password' : 'Show password'}>{show ? <EyeOff size={17} /> : <Eye size={17} />}</button></div>
        </div>
        {otp !== null && <div className="fld"><label>6-digit code (authenticator app)</label><input inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={otp} onChange={e => setOtp(e.target.value.replace(/\D/g, ''))} autoFocus /></div>}
        <button type="button" className="link-btn" onClick={() => setForgot(f => !f)}>Forgot password?</button>
        {forgot && <Forgot login={email} />}
        <button className="btn primary signin" disabled={busy}><LogIn size={16} />{busy ? 'Signing in…' : 'Log in'}</button>
        {(desktop || offline) && <button type="button" className="btn ghost sm" style={{ alignSelf: 'center' }} onClick={() => setShowServer(s => !s)}><Server size={13} />Server connection</button>}
        {(desktop || offline) && showServer && <div className="fld"><label>Server URL</label><input value={server} placeholder="https://sdihrms.com" onChange={e => setServer(e.target.value)} /><div className="hint">{offline ? 'Server not reachable – check the address. ' : ''}Current: {apiBase()}</div>
          <button type="button" className="btn sm mt" onClick={() => { server ? localStorage.setItem('sdi.server', server) : localStorage.removeItem('sdi.server'); location.reload(); }}>Save &amp; reconnect</button></div>}
        {help?.phone && <p className="legal" style={{ fontSize: 14 }}>Login me dikkat? Call karein: <a href={`tel:${help.tel}`} style={{ fontWeight: 700 }}>{help.phone}</a></p>}
        <p className="legal">For authorised {company} staff, channel partners and buyers. Activity is recorded for security.</p>
      </form>
    </div>
  </div>;
}
export default function Page() { return <AppProvider><Login /></AppProvider>; }
