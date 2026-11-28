'use client';
import React, { useState } from 'react';
import { Plus, Upload, Copy, Rocket, History } from 'lucide-react';
import Shell from '@/components/Shell';
import { Page, Card, Table, Tabs, Modal, Form, Badge, Drawer, toast } from '@/components/ui';
import { Status } from '@/components/status';
import { api, fmtDT } from '@/lib/api';
import { act, useLoad } from '@/lib/hooks';

const KEYS: [string, string][] = [['primary', 'Primary (buttons, highlights)'], ['secondary', 'Secondary (sidebar / header)'], ['accent', 'Accent'], ['background', 'Page background'], ['surface', 'Cards'], ['text', 'Text'], ['muted', 'Muted text'], ['success', 'Success'], ['warning', 'Warning'], ['danger', 'Danger']];
const FONTS = ['Inter', 'Poppins', 'Noto Sans', 'Mukta', 'Roboto', 'system-ui'];
const lum = (h: string) => { const c = [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; };
const ratio = (a: string, b: string) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return Math.round(((x + 0.05) / (y + 0.05)) * 10) / 10; };
const checks = (t: any) => [['Text on background', t.text, t.background], ['Text on cards', t.text, t.surface], ['White on primary buttons', '#FFFFFF', t.primary], ['Muted text on cards', t.muted, t.surface]].map(([l, a, b]) => ({ l, r: ratio(a, b) }));

export default function Branding() {
  const [target, setTarget] = useState('admin');
  const [themes, rThemes] = useLoad<any[]>(`/themes?target=${target}`, [target]);
  const [assets, rAssets] = useLoad<any[]>('/branding/assets');
  const [pub, rPub] = useLoad<any>('/branding');
  const [co, setCo] = useState<any>(null); const [up, setUp] = useState<any>(null); const [ed, setEd] = useState<any>(null); const [hist, setHist] = useState<any>(null);
  const url = (id: number | null) => (id ? `/api/v1/branding/assets/${id}` : null);
  const refresh = () => { rThemes(); rPub(); };
  return (
    <Shell title="Branding & Themes">
      <Page title="Branding, Logo & Theme Builder" sub="Module 21 · separate themes for the admin web / Windows app and the employee Android app · publish without a developer · history kept"
        actions={<button className="btn" onClick={() => setCo({ name: pub?.company?.name || '', tagline: pub?.company?.tagline || '', appName: pub?.company?.appName || '', supportPhone: pub?.company?.supportPhone || '', supportEmail: pub?.company?.supportEmail || '' })}>Company name & details</button>}>
        <Card title="Logos & images" right={<button className="btn" onClick={() => setUp({ kind: 'logo' })}><Upload size={16} />Upload</button>}>
          <div className="row wrap">{(assets || []).map((a: any) => <figure key={a.id} className="asset"><img src={url(a.id)!} alt={a.label} /><figcaption className="small"><b>{a.kind.replace('_', ' ')}</b> #{a.id}<br /><span className="muted">{a.label}</span></figcaption></figure>)}
            {assets && !assets.length && <span className="muted">No logos uploaded yet – the built-in Shree Deshik Infra logo is used.</span>}</div>
          <p className="small muted">PNG, JPG, WEBP or ICO only (SVG is not accepted for security). Old files are never deleted, so you can switch back at any time.</p></Card>
        <Tabs value={target} onChange={setTarget} tabs={[['admin', 'Admin web & Windows app'], ['employee', 'Employee Android app']]} />
        <Card right={<button className="btn primary" onClick={() => { const live = (themes || []).find((t: any) => t.status === 'published'); setEd({ name: 'New theme', target, mode: 'light', tokens: { ...(live?.tokens || {}) }, logoAssetId: live?.logo_asset_id || '', logoDarkAssetId: '', faviconAssetId: live?.favicon_asset_id || '', loginBackgroundAssetId: '' }); }}><Plus size={16} />New theme</button>}>
          <Table search={false} rows={themes || []} cols={[{ h: 'Theme', render: (t: any) => <><b>{t.name}</b><div className="row" style={{ gap: 3 }}>{['primary', 'secondary', 'accent', 'background', 'surface'].map((k) => <span key={k} className="swatch" style={{ background: t.tokens[k] }} title={k} />)}</div></> },
            { h: 'Mode', key: 'mode' }, { h: 'Status', render: (t: any) => <Status s={t.status === 'published' ? 'active' : t.status === 'draft' ? 'pending' : 'closed'} /> }, { h: 'Published', text: (t: any) => (t.published_at ? `${fmtDT(t.published_at)}${t.published_by_login ? ` · ${t.published_by_login}` : ''}` : '—') },
            { h: '', nosort: true, render: (t: any) => <div className="row nowrap">
              {t.status === 'draft' && <button className="btn sm" onClick={() => setEd({ id: t.id, name: t.name, target: t.target, mode: t.mode, tokens: { ...t.tokens }, logoAssetId: t.logo_asset_id || '', logoDarkAssetId: t.logo_dark_asset_id || '', faviconAssetId: t.favicon_asset_id || '', loginBackgroundAssetId: t.login_background_asset_id || '' })}>Edit</button>}
              {t.status !== 'published' && <button className="btn ok sm" onClick={() => act(() => api(`/themes/${t.id}/publish`, { body: {} }), `Published – ${target === 'admin' ? 'refresh the page to see it' : 'phones pick it up on next start'}`, toast, refresh)}><Rocket size={14} />Publish</button>}
              <button className="btn sm" onClick={() => act(() => api(`/themes/${t.id}/duplicate`, { body: {} }), 'Copied as a draft', toast, rThemes)}><Copy size={14} /></button>
              <button className="btn sm" onClick={async () => setHist({ t, rows: await api(`/themes/${t.id}/history`) })}><History size={14} /></button></div> }]} />
          <p className="small muted mt">Publishing replaces the current theme of this app; the old one is archived and can be published again (rollback).</p></Card>
        {ed && <Editor ed={ed} setEd={setEd} assets={assets || []} url={url} onSaved={() => { setEd(null); rThemes(); }} />}
        {co && <Modal title="Company name & details" onClose={() => setCo(null)} footer={<button className="btn primary" onClick={async () => { if (await act(() => api('/branding/company', { method: 'PUT', body: co }), 'Saved', toast, rPub)) setCo(null); }}>Save</button>}>
          <Form value={co} onChange={setCo} fields={[{ k: 'name', label: 'Company name', req: true, full: true }, { k: 'tagline', label: 'Tagline', full: true }, { k: 'appName', label: 'App name (on phones)' }, { k: 'supportPhone', label: 'Support phone' }, { k: 'supportEmail', label: 'Support email' }]} /></Modal>}
        {up && <Modal title="Upload logo / image" onClose={() => setUp(null)} footer={<button className="btn primary" onClick={async () => { if (!up.file) return toast('Choose a file', 'bad'); const fd = new FormData(); fd.append('kind', up.kind); if (up.label) fd.append('label', up.label); fd.append('file', up.file); if (await act(() => api('/branding/assets', { form: fd }), 'Uploaded', toast, rAssets)) setUp(null); }}>Upload</button>}>
          <Form value={up} onChange={setUp} fields={[{ k: 'kind', label: 'Type', type: 'select', empty: false, options: [['logo', 'Logo'], ['logo_dark', 'Logo for dark mode'], ['favicon', 'Browser icon (favicon)'], ['app_icon', 'App icon'], ['login_background', 'Login background']] }, { k: 'label', label: 'Label' }]} />
          <input type="file" accept="image/png,image/jpeg,image/webp,image/x-icon" onChange={(e) => setUp({ ...up, file: e.target.files?.[0] })} aria-label="File" />
          <p className="small muted">Logo: transparent PNG, about 512 px wide. App icon: square PNG 1024×1024 (used in the next Android build).</p></Modal>}
        {hist && <Drawer title={hist.t.name} sub="History" onClose={() => setHist(null)}><ul className="chain">{hist.rows.map((h: any) => <li key={h.id} className="approved"><b>{h.action}</b> · {h.login || 'system'} · <span className="small muted">{fmtDT(h.at)}</span>
          <div className="row" style={{ gap: 3 }}>{h.tokens && ['primary', 'secondary', 'background', 'text'].map((k) => <span key={k} className="swatch" style={{ background: h.tokens[k] }} />)}</div></li>)}</ul></Drawer>}
      </Page>
    </Shell>
  );
}

function Editor({ ed, setEd, assets, url, onSaved }: any) {
  const t = ed.tokens; const set = (k: string, v: any) => setEd({ ...ed, tokens: { ...t, [k]: v } });
  const cs = checks(t); const bad = cs.some((c) => c.r < 3);
  const pick = (kinds: string[]) => assets.filter((a: any) => kinds.includes(a.kind)).map((a: any) => [a.id, `#${a.id} ${a.label}`]);
  const logo = url(Number(ed.logoAssetId) || null) || '/brand/mark.png';
  const save = async () => {
    const body = { name: ed.name, target: ed.target, mode: ed.mode, tokens: { ...t, radius: Number(t.radius) }, logoAssetId: Number(ed.logoAssetId) || null, logoDarkAssetId: Number(ed.logoDarkAssetId) || null, faviconAssetId: Number(ed.faviconAssetId) || null, loginBackgroundAssetId: Number(ed.loginBackgroundAssetId) || null };
    await act(() => (ed.id ? api(`/themes/${ed.id}`, { method: 'PUT', body }) : api('/themes', { body })), 'Saved as draft – publish it when ready', toast, onSaved);
  };
  const v = { '--p': t.primary, '--s': t.secondary, '--bg': t.background, '--sf': t.surface, '--tx': t.text, '--mu': t.muted, '--ok': t.success, '--wa': t.warning, '--da': t.danger, '--r': `${t.radius}px`, fontFamily: `${t.font}, system-ui, sans-serif` } as React.CSSProperties;
  return (<Modal wide title={ed.id ? `Edit “${ed.name}”` : 'New theme'} onClose={() => setEd(null)} footer={<>{bad && <span className="small bad-t">Fix hard-to-read colours before publishing</span>}<button className="btn primary" onClick={save}>Save draft</button></>}>
    <div className="grid g2" style={{ gridTemplateColumns: 'minmax(0,1fr) minmax(0,1fr)' }}>
      <div>
        <Form value={ed} onChange={setEd} cols={2} fields={[{ k: 'name', label: 'Theme name', req: true }, { k: 'mode', label: 'Mode', type: 'select', empty: false, options: [['light', 'Light'], ['dark', 'Dark'], ['system', 'Follow device']] },
          { k: 'logoAssetId', label: 'Logo', type: 'select', options: pick(['logo', 'logo_dark']) }, { k: 'logoDarkAssetId', label: 'Logo (dark mode)', type: 'select', options: pick(['logo', 'logo_dark']) },
          { k: 'faviconAssetId', label: 'Icon', type: 'select', options: pick(['favicon', 'app_icon']) }, { k: 'loginBackgroundAssetId', label: 'Login background', type: 'select', options: pick(['login_background']) }]} />
        <div className="form g2">{KEYS.map(([k, l]) => <div className="field" key={k}><label className="lbl" htmlFor={`c${k}`}>{l}</label><div className="row nowrap"><input id={`c${k}`} type="color" value={t[k] || '#000000'} onChange={(e) => set(k, e.target.value.toUpperCase())} style={{ width: 44, height: 34, padding: 0, border: 0 }} />
          <input className="inp sm" value={t[k] || ''} onChange={(e) => set(k, e.target.value)} aria-label={`${l} hex`} /></div></div>)}
          <div className="field"><label className="lbl" htmlFor="crad">Corner roundness {t.radius}px</label><input id="crad" type="range" min={0} max={28} value={t.radius} onChange={(e) => set('radius', Number(e.target.value))} /></div>
          <div className="field"><label className="lbl" htmlFor="cfont">Font</label><select id="cfont" className="inp" value={t.font} onChange={(e) => set('font', e.target.value)}>{FONTS.map((f) => <option key={f}>{f}</option>)}</select></div></div>
        <h3 className="mt">Readability (WCAG)</h3>
        {cs.map((c) => <div key={c.l} className="row between small"><span>{c.l}</span><Badge tone={c.r >= 4.5 ? 'ok' : c.r >= 3 ? 'warn' : 'bad'}>{c.r}:1 {c.r >= 4.5 ? 'good' : c.r >= 3 ? 'large text only' : 'too low'}</Badge></div>)}
      </div>
      <div className="preview-theme" style={v}>
        {ed.target === 'admin' ? <div className="pv-admin">
          <div className="pv-side"><img src={logo} alt="" /><span className="on">Dashboard</span><span>Attendance</span><span>Leave</span><span>Payroll</span></div>
          <div className="pv-main"><b className="pv-h">Overview Dashboard</b><div className="pv-cards"><div className="pv-card"><b>42</b><small>Present today</small></div><div className="pv-card"><b style={{ color: t.danger }}>3</b><small>Absent</small></div></div>
            <div className="pv-card"><small>Pending approvals</small><div className="row" style={{ marginTop: 8 }}><span className="pv-btn">Approve</span><span className="pv-badge" style={{ background: t.warning }}>Pending</span><span className="pv-badge" style={{ background: t.success }}>Approved</span></div></div></div></div>
          : <div className="pv-phone"><div className="pv-bar"><img src={logo} alt="" /><b>Namaste, Rahul</b></div>
            <div className="pv-card"><small>Shift 09:00 – 18:00 · Ayodhya Villa</small><div className="pv-punch">Punch in</div></div>
            <div className="pv-card row between"><span>Leave balance</span><b>8.5</b></div><div className="pv-card row between"><span>Pending tasks</span><span className="pv-badge" style={{ background: t.warning }}>2</span></div>
            <div className="pv-nav"><span className="on">Home</span><span>Leave</span><span>Tasks</span><span>More</span></div></div>}
      </div></div></Modal>);
}
