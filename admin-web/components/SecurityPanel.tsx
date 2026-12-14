'use client';
import { useState } from 'react';
import * as I from 'lucide-react';
import { Badge, Tabs, useLoad, useToast } from '@/components/ui';
import { DataTable } from '@/components/DataTable';
import { post, put, fmtDT } from '@/lib/api';
import { verName } from '@/lib/api';

/** Settings → Security: one phone per employee, fake-GPS / other-phone alerts, login history, letter signatory. */
export function SecurityPanel() {
  const toast = useToast(); const s = useLoad<any>('/security/overview'); const [t, setT] = useState('devices');
  const lt = useLoad<any>('/settings/letters'); const [sig, setSig] = useState<any>(null);
  const lock = s.data?.device_lock ?? {};
  const setLock = async (k: string, v: boolean) => { try { await put('/security/device-lock', { [k]: v }); toast('Saved ✓'); s.reload(); } catch (e: any) { toast(e.message); } };
  const ev: Record<string, string> = { fake_gps: 'Fake GPS app', other_device_punch: 'Punch from another phone' };
  return <>
    <div className="grid g2 mb">
      <div className="card"><div className="card-h"><h3><I.Smartphone size={16} /> One phone per employee</h3></div><div className="card-b">
        <p className="muted small">The first phone an employee punches from is registered. When ON, punching from any other phone is refused (no proxy attendance). Admin can reset a person’s phone below when they change phones.</p>
        <label className="row" style={{ gap: 8 }}><input type="checkbox" checked={!!lock.enabled} onChange={e => setLock('enabled', e.target.checked)} /><b>Block punching from another phone</b></label>
        <label className="row mt" style={{ gap: 8 }}><input type="checkbox" checked={lock.notify_new_device !== false} onChange={e => setLock('notify_new_device', e.target.checked)} />Notify Admin / Founder / Director when someone uses another phone</label>
      </div></div>
      <div className="card"><div className="card-h"><h3><I.FileSignature size={16} /> Letters (offer, appointment, salary certificate)</h3></div><div className="card-b">
        {(() => { const v = sig ?? lt.data ?? {}; return <>
          <div className="form" style={{ gridTemplateColumns: '1fr 1fr' }}>
            <label>Signatory name<input value={v.signatory_name ?? ''} onChange={e => setSig({ ...v, signatory_name: e.target.value })} /></label>
            <label>Signatory title<input value={v.signatory_title ?? ''} onChange={e => setSig({ ...v, signatory_title: e.target.value })} /></label>
            <label style={{ gridColumn: '1 / -1' }}>Company address (letterhead)<input value={v.address ?? ''} onChange={e => setSig({ ...v, address: e.target.value })} /></label>
          </div>
          <button className="btn sm primary mt" onClick={async () => { try { await put('/settings/letters', v); toast('Saved ✓'); lt.reload(); } catch (e: any) { toast(e.message); } }}>Save</button>
          <p className="muted small mt">Print letters from Employees → open a person → Letters.</p></>; })()}
      </div></div>
    </div>
    <Tabs tabs={[['devices', 'Registered phones'], ['alerts', `Alerts (${s.data?.events?.length ?? 0})`], ['logins', 'Login history']]} value={t} onChange={setT} />
    {t === 'devices' && <DataTable rows={s.data?.devices} loading={s.loading} cols={[{ key: 'employee_code', label: 'ID' }, { key: 'name', label: 'Employee' },
      { key: 'bound_device_name', label: 'Registered phone', render: r => r.bound_device_name ?? <span className="muted">— not yet (registers on next punch)</span> }, { key: 'bound_at', label: 'Since', render: r => fmtDT(r.bound_at) },
      { key: 'x', label: '', render: r => r.bound_at && <button className="btn sm" onClick={async () => { if (!confirm(`Reset phone for ${r.name}? Their next punch will register the new phone.`)) return; await post(`/employees/${r.id}/reset-device`); toast('Phone reset ✓'); s.reload(); }}><I.RotateCcw size={13} />Reset phone</button> }]} />}
    {t === 'alerts' && <DataTable rows={s.data?.events} loading={s.loading} empty="No alerts – all good ✓" cols={[{ key: 'at', label: 'When', render: r => fmtDT(r.at) }, { key: 'name', label: 'Employee', render: r => `${r.name ?? '—'} (${r.employee_code ?? ''})` },
      { key: 'kind', label: 'Alert', render: r => <Badge c={r.kind === 'fake_gps' ? 'var(--c-danger)' : 'var(--c-warning)'}>{ev[r.kind] ?? r.kind}</Badge> },
      { key: 'details', label: 'Details', render: r => <span className="small">{r.details?.device_name ?? r.details?.device ?? ''}{r.details?.registered ? ` (registered: ${r.details.registered})` : ''}{r.details?.blocked ? ' · blocked' : ''}{r.details?.action ? ` · ${r.details.action}` : ''}</span> }]} />}
    {t === 'logins' && <DataTable rows={s.data?.logins} loading={s.loading} cols={[{ key: 'at', label: 'When', render: r => fmtDT(r.at) }, { key: 'name', label: 'Who', render: r => r.name?.trim() || r.email || r.identifier },
      { key: 'method', label: 'How' }, { key: 'success', label: 'Result', render: r => <Badge c={r.success ? 'var(--c-success)' : 'var(--c-danger)'}>{r.success ? 'OK' : 'Wrong password'}</Badge> },
      { key: 'device_name', label: 'Phone / browser', render: r => r.device_name ?? (r.user_agent?.includes('Dart') ? 'App' : r.user_agent?.match(/(Chrome|Firefox|Safari|Edg)\/[\d.]+/)?.[0] ?? '—') },
      { key: 'app_build', label: 'App', render: r => r.app_build ? `v${verName(r.app_build)}` : '' }, { key: 'ip', label: 'IP' }]} />}
  </>;
}

/** Which app version each person's phone runs. */
export function PhoneVersions({ latest }: { latest?: number }) {
  const ph = useLoad<any[]>('/updates/phones');
  return <div className="card mt"><div className="card-h"><h3><I.Smartphone size={16} /> App version on each phone</h3><span className="muted small">updates when the person opens the app</span></div>
    <DataTable rows={ph.data} loading={ph.loading} search cols={[{ key: 'name', label: 'Person', render: r => r.name?.trim() || r.email }, { key: 'employee_code', label: 'ID' },
      { key: 'last_app_build', label: 'App version', render: r => !r.last_app_build ? <span className="muted">old app / not opened</span> : <Badge c={latest && r.last_app_build < latest ? 'var(--c-warning)' : 'var(--c-success)'}>v{verName(r.last_app_build)}{latest && r.last_app_build < latest ? ' · update pending' : ' ✓'}</Badge> },
      { key: 'last_device_name', label: 'Phone' }, { key: 'last_seen_at', label: 'Last seen', render: r => fmtDT(r.last_seen_at) }]} />
  </div>;
}
