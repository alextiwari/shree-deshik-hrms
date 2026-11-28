'use client';
import { useState } from 'react';
import * as I from 'lucide-react';
import { AdminPage } from '@/components/AdminPage';
import { Badge, Modal, PageHead, ErrorBox, useLoad, useToast } from '@/components/ui';
import { upload, patch, post, del, apiBase, fmtDT } from '@/lib/api';
import { useApp, applyPalette } from '@/lib/ctx';

const KEYS: [string, string][] = [['primary', 'Primary (buttons, highlights)'], ['primaryText', 'Text on primary'], ['secondary', 'Secondary / navy'], ['accent', 'Accent'], ['background', 'Page background'], ['surface', 'Cards'], ['surfaceAlt', 'Alt surface'], ['text', 'Text'], ['textMuted', 'Muted text'], ['border', 'Borders'], ['success', 'Success'], ['warning', 'Warning'], ['danger', 'Danger'], ['sidebar', 'Sidebar'], ['sidebarText', 'Sidebar text']];
function Preview({ p, name }: { p: any; name: string }) {
  return <div style={{ border: `1px solid ${p.border}`, borderRadius: 12, overflow: 'hidden', display: 'grid', gridTemplateColumns: '120px 1fr', height: 210, background: p.background, color: p.text, fontSize: 11 }}>
    <div style={{ background: p.sidebar, color: p.sidebarText, padding: 10 }}><b style={{ fontSize: 10 }}>{name}</b>{['Dashboard', 'Employees', 'Payroll', 'Assets'].map((x, i) => <div key={x} style={{ marginTop: 8, padding: '5px 7px', borderRadius: 6, background: i === 0 ? p.primary : 'transparent', color: i === 0 ? p.primaryText : p.sidebarText }}>{x}</div>)}</div>
    <div style={{ padding: 12 }}><div style={{ display: 'flex', gap: 8 }}>{['Present', 'Absent'].map((x, i) => <div key={x} style={{ flex: 1, background: p.surface, border: `1px solid ${p.border}`, borderRadius: 8, padding: 8 }}><div style={{ fontSize: 16, fontWeight: 700 }}>{i ? 3 : 42}</div><div style={{ color: p.textMuted }}>{x}</div></div>)}</div>
      <div style={{ background: p.surface, border: `1px solid ${p.border}`, borderRadius: 8, padding: 8, marginTop: 8 }}><span style={{ background: p.success + '22', color: p.success, padding: '1px 6px', borderRadius: 8 }}>approved</span> <span style={{ background: p.warning + '22', color: p.warning, padding: '1px 6px', borderRadius: 8 }}>pending</span> <span style={{ background: p.danger + '22', color: p.danger, padding: '1px 6px', borderRadius: 8 }}>rejected</span></div>
      <div style={{ marginTop: 10, display: 'flex', gap: 6 }}><span style={{ background: p.primary, color: p.primaryText, padding: '6px 10px', borderRadius: 7, fontWeight: 600 }}>Primary</span><span style={{ background: p.secondary, color: '#fff', padding: '6px 10px', borderRadius: 7 }}>Secondary</span><span style={{ border: `1px solid ${p.border}`, padding: '6px 10px', borderRadius: 7, background: p.surface }}>Default</span></div></div></div>;
}
function Builder({ t, onClose, onSaved }: any) {
  const [v, setV] = useState<any>(t); const [mode, setMode] = useState<'light' | 'dark'>('light'); const [err, setErr] = useState<any>(null); const [check, setCheck] = useState<any>(null);
  const setC = (k: string, c: string) => setV({ ...v, [mode]: { ...v[mode], [k]: c } });
  const save = async () => { setErr(null); try { const r = await post('/themes/validate', v); setCheck(r); if (r.light.errors.length || r.dark.errors.length) return; if (v.id) await patch(`/themes/${v.id}`, { name: v.name, light: v.light, dark: v.dark, default_mode: v.default_mode, target: v.target }); else await post('/themes', v); onSaved(); } catch (e) { setErr(e); } };
  return <Modal size="xl" title={v.id ? `Edit theme – ${v.name}` : 'Create theme'} onClose={onClose} footer={<><button className="btn" onClick={() => applyPalette(v[mode])}><I.Eye size={14} />Try on this screen</button><button className="btn primary" onClick={save}>Save theme</button></>}>
    <ErrorBox e={err} />{check && [...check.light.warnings, ...check.dark.warnings].length > 0 && <div className="warn mb">{[...check.light.warnings, ...check.dark.warnings].map((w: string) => <div key={w}>{w}</div>)}</div>}
    <div className="grid" style={{ gridTemplateColumns: '1fr 1fr' }}><div>
      <div className="form mb"><div className="fld"><label>Theme name</label><input value={v.name ?? ''} onChange={e => setV({ ...v, name: e.target.value })} /></div><div className="fld"><label>Default mode</label><select value={v.default_mode} onChange={e => setV({ ...v, default_mode: e.target.value })}><option value="light">Light</option><option value="dark">Dark</option><option value="system">Follow device</option></select></div></div>
      <div className="seg mb"><button className={mode === 'light' ? 'on' : ''} onClick={() => setMode('light')}><I.Sun size={12} /> Light palette</button><button className={mode === 'dark' ? 'on' : ''} onClick={() => setMode('dark')}><I.Moon size={12} /> Dark palette</button></div>
      <div className="form">{KEYS.map(([k, l]) => <div key={k} className="fld"><label>{l}</label><div className="row"><input type="color" value={v[mode][k]} onChange={e => setC(k, e.target.value.toUpperCase())} style={{ width: 42, height: 34, padding: 2 }} /><input className="mono" value={v[mode][k]} onChange={e => setC(k, e.target.value)} /></div></div>)}</div></div>
      <div><h3 className="mb">Live preview</h3><Preview p={v[mode]} name={v.name || 'Theme'} /><div className="small muted mt">Contrast is checked on save (WCAG). Activating a theme updates the web dashboard, Windows app and Android app on next load — no code changes.</div></div></div>
  </Modal>;
}
function Branding() {
  const { branding, reload } = useApp(); const toast = useToast(); const themes = useLoad<any[]>('/themes'); const hist = useLoad<any[]>('/branding/history');
  const [b, setB] = useState<any>(null); const [edit, setEdit] = useState<any>(null);
  const cur = b ?? { company_name: branding?.company_name, tagline: branding?.tagline };
  const up = async (kind: string, f?: File) => { if (!f) return; try { await upload(`/branding/${kind}`, f); toast(`${kind} updated`); reload(); hist.reload(); } catch (e: any) { toast(e.message, true); } };
  const act = async (id: number, f: string) => { await post(`/themes/${id}/activate`, { for: f }); toast('Theme activated'); themes.reload(); reload(); };
  return <>
    <PageHead title="Branding & Theme Builder" sub="Logo, favicon, company name, tagline and unlimited themes — applied to all apps without developer involvement" />
    <div className="grid g3">
      <div className="card"><div className="card-h"><h3>Company logo</h3></div><div className="card-b" style={{ textAlign: 'center' }}>
        <div style={{ height: 120, display: 'grid', placeItems: 'center', background: 'var(--c-surface-alt)', borderRadius: 10 }}>{branding?.logo_url ? <img src={apiBase() + branding.logo_url.slice(4)} style={{ maxHeight: 100, maxWidth: '90%' }} alt="logo" /> : <span className="muted">No logo</span>}</div>
        <label className="btn primary mt"><I.Upload size={14} />Upload / replace logo<input hidden type="file" accept="image/png,image/jpeg,image/webp" onChange={e => up('logo', e.target.files?.[0])} /></label><div className="small muted mt">PNG / JPG / WebP, max 2 MB. Square mark recommended.</div></div></div>
      <div className="card"><div className="card-h"><h3>Favicon & identity</h3></div><div className="card-b">
        <div className="row mb"><div style={{ width: 40, height: 40, borderRadius: 8, background: 'var(--c-surface-alt)', display: 'grid', placeItems: 'center' }}>{branding?.favicon_url ? <img src={apiBase() + branding.favicon_url.slice(4)} width={24} alt="" /> : <img src="/favicon.png" width={24} alt="" />}</div><label className="btn sm"><I.Upload size={13} />Upload favicon<input hidden type="file" accept="image/png,image/x-icon" onChange={e => up('favicon', e.target.files?.[0])} /></label></div>
        <div className="fld"><label>Company name</label><input value={cur.company_name ?? ''} onChange={e => setB({ ...cur, company_name: e.target.value })} /></div>
        <div className="fld mt"><label>Tagline</label><input value={cur.tagline ?? ''} onChange={e => setB({ ...cur, tagline: e.target.value })} /></div>
        <button className="btn primary mt" disabled={!b} onClick={async () => { await patch('/branding', b); setB(null); toast('Branding saved'); reload(); hist.reload(); }}>Save</button></div></div>
      <div className="card"><div className="card-h"><h3>Change history</h3></div><div style={{ padding: '4px 16px', maxHeight: 290, overflowY: 'auto' }}>{(hist.data ?? []).map(h => <div key={h.id} className="kv"><span className="small"><b>{h.snapshot.company_name}</b><div className="muted">{h.snapshot.tagline}</div></span><span className="small muted">{fmtDT(h.created_at)}<div>{h.email}</div></span></div>)}{!hist.data?.length && <div className="empty">No changes yet</div>}</div></div>
    </div>
    <div className="row mt mb"><h2>Themes</h2><button className="btn primary right" onClick={() => { const base = themes.data?.find(t => t.is_active_admin) ?? themes.data?.[0]; setEdit({ name: '', target: 'both', default_mode: 'light', light: { ...base?.light }, dark: { ...base?.dark } }); }}><I.Plus size={15} />Create theme</button></div>
    <div className="grid g3">{(themes.data ?? []).map(t => <div key={t.id} className="card"><div className="card-b"><Preview p={t.light} name={t.name} />
      <div className="row mt"><b>{t.name}</b>{t.is_active_admin && <Badge c="b-green">Admin</Badge>}{t.is_active_employee && <Badge c="b-green">Employee app</Badge>}</div>
      <div className="row wrap mt"><button className="btn sm" onClick={() => setEdit(t)}><I.Pencil size={12} />Edit</button><button className="btn sm" onClick={() => act(t.id, 'admin')}>Use for admin</button><button className="btn sm" onClick={() => act(t.id, 'employee')}>Use for employees</button>{!t.is_active_admin && !t.is_active_employee && <button className="btn sm ghost" onClick={async () => { await del(`/themes/${t.id}`); themes.reload(); }}><I.Trash2 size={12} /></button>}</div></div></div>)}</div>
    {edit && <Builder t={edit} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); toast('Theme saved'); themes.reload(); reload(); }} />}
  </>;
}
export default function Page() { return <AdminPage><Branding /></AdminPage>; }
