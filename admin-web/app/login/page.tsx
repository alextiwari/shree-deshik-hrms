'use client';
import { useBranding } from '@/lib/brand';
import React, { useState } from 'react';
import { api, saveSession } from '@/lib/api';

export default function Login() {
  const brand = useBranding();
  const [login, setLogin] = useState(''); const [pw, setPw] = useState(''); const [remember, setRemember] = useState(false);
  const [err, setErr] = useState(''); const [busy, setBusy] = useState(false);
  async function submit(e: React.FormEvent) {
    e.preventDefault(); setErr(''); setBusy(true);
    try {
      const r = await api('/auth/login', { body: { login: login.trim(), password: pw } });
      saveSession(r, remember);
      window.location.href = r.mustChangePassword ? '/me?password=1' : r.user.role === 'employee' ? '/me' : '/';
    } catch (ex: any) { setErr(ex.message); } finally { setBusy(false); }
  }
  return (
    <div className="login">
      <div className="login-hero">
        <span className="chip-logo"><img src={brand?.theme?.logo || '/brand/logo.png'} alt={brand?.company?.name || 'Shree Deshik Infra'} style={{ height: 64 }} /></span>
        <h1>Smart HRMS &amp; Workforce ERP</h1>
        <ul><li>Attendance with GPS &amp; geofence</li><li>Employee-specific working hours &amp; rules</li><li>Smart leave &amp; emergency approvals</li><li>Rule-based payroll with payslips</li></ul>
        <span style={{ color: '#94A3B8' }}>Your Future, Our Foundation</span>
      </div>
      <div className="login-form">
        <form className="card login-box" onSubmit={submit}>
          <div style={{ textAlign: 'center', marginBottom: 16 }}><img src={brand?.theme?.logo || '/brand/mark.png'} alt="" style={{ height: 60 }} /><h2 style={{ marginTop: 8 }}>Sign in</h2><p className="small muted">Employee ID (SDI-0001) or login name</p></div>
          {err && <div className="alert bad">{err}</div>}
          <div className="field"><label className="lbl" htmlFor="login">Login</label><input id="login" className="inp" value={login} onChange={(e) => setLogin(e.target.value)} autoComplete="username" required /></div>
          <div className="field mt"><label className="lbl" htmlFor="pw">Password</label><input id="pw" className="inp" type="password" value={pw} onChange={(e) => setPw(e.target.value)} autoComplete="current-password" required /></div>
          <label className="check mt"><input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} />Keep me signed in on this computer</label>
          <button className="btn primary block-btn mt" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button>
          <p className="small muted center mt">Forgot password? Ask your Super Admin to reset it.</p>
        </form>
      </div>
    </div>
  );
}
