'use client';
import React, { useEffect, useMemo, useState } from 'react';
import dynamic from 'next/dynamic';
import { RefreshCw, ShieldAlert } from 'lucide-react';
import Shell from '@/components/Shell';
import { Page, Card, Table, Tabs, Form, Badge, KV, toast } from '@/components/ui';
import { api, can, fmtDT, todayIST } from '@/lib/api';
import { act, useLoad } from '@/lib/hooks';
import { live } from '@/lib/live';
const GeoMap = dynamic(() => import('@/components/Map'), { ssr: false, loading: () => <div className="empty">Loading map…</div> });

const ST: Record<string, [string, string, string]> = { live: ['Live', 'ok', '#16A34A'], stale: ['Stale', 'warn', '#D97706'], no_signal_yet: ['No signal yet', 'muted', '#94A3B8'], not_tracking: ['Not tracking', 'bad', '#DC2626'] };
const Q: Record<string, string> = { ok: '#16A34A', low_accuracy: '#D97706', mocked: '#DC2626', jump: '#7C3AED' };
const ago = (m: number | null) => (m == null ? '—' : m < 1 ? 'just now' : m < 60 ? `${m} min ago` : `${Math.floor(m / 60)} h ${m % 60} min ago`);

export default function Gps() {
  const [tab, setTab] = useState('live');
  const [data, reload] = useLoad<any>('/gps/live');
  const [sites] = useLoad<any[]>('/sites');
  const [people, setPeople] = useState<any[]>([]);
  useEffect(() => { if (data) setPeople(data.people); }, [data]);
  useEffect(() => { const t = setInterval(reload, 60_000); return () => clearInterval(t); }, [reload]);
  // live updates for the people shown (the server only allows your own team)
  useEffect(() => {
    const so = live(); if (!so || !data) return;
    so.emit('watch', data.people.map((p: any) => p.employee_id));
    const on = (g: any) => setPeople((ps) => ps.map((p) => (p.employee_id !== g.employeeId ? p : g.ended ? { ...p, status: 'not_tracking' } : { ...p, lat: g.lat, lng: g.lng, accuracy_m: g.accuracyM, quality: g.quality, last_seen_at: g.at, ageMin: 0, status: 'live' })));
    so.on('gps', on); return () => { so.off('gps', on); };
  }, [data]);
  const circles = useMemo(() => (sites || []).filter((s: any) => s.is_active !== false).map((s: any) => ({ lat: Number(s.latitude), lng: Number(s.longitude), radiusM: s.radius_m, label: `${s.name} (${s.radius_m} m)` })), [sites]);
  const count = (k: string) => people.filter((p) => p.status === k).length;
  return (
    <Shell title="GPS Live & Routes">
      <Page title="GPS Live Tracking & Route History" sub="Module 5 · only people on duty who gave consent · tracking stops at punch-out · stale or missing data is shown as it is"
        actions={<button className="btn" onClick={reload}><RefreshCw size={16} />Refresh</button>}>
        <Tabs value={tab} onChange={setTab} tabs={[['live', 'Live map'], ['route', 'Route playback'], ['report', 'Daily report'], ...(can('gps.settings') ? [['settings', 'Settings & retention']] : [])]} />
        {tab === 'live' && <>
          <div className="kpis k4">{(['live', 'stale', 'no_signal_yet', 'not_tracking'] as const).map((k) => <div key={k} className="kpi"><b style={{ color: ST[k][2] }}>{count(k)}</b><span className="small muted">{ST[k][0]}</span></div>)}</div>
          <div className="grid g2" style={{ gridTemplateColumns: 'minmax(0,2fr) minmax(280px,1fr)' }}>
            <Card pad={false}><GeoMap circles={circles} markers={people.filter((p) => p.lat != null).map((p) => ({ id: p.employee_id, lat: p.lat, lng: p.lng, color: ST[p.status][2], faded: p.status !== 'live', label: `${p.full_name} – ${ST[p.status][0]}, ${ago(p.ageMin)} (±${p.accuracy_m} m)` }))} /></Card>
            <Card title={`On duty now (${people.length})`}>
              {people.map((p) => <div key={p.employee_id} className="row between" style={{ padding: '8px 0', borderBottom: '1px solid var(--line)' }}>
                <div><b>{p.full_name}</b><div className="small muted">{p.site_name || p.department || ''} · in {fmtDT(p.punch_in_at).split(', ')[1] || ''}</div>
                  <div className="small">{p.status === 'not_tracking' ? (p.gps_consent ? 'Tracking session not running' : 'No GPS consent') : `Last fix ${ago(p.ageMin)}${p.accuracy_m ? ` · ±${p.accuracy_m} m` : ''}${p.battery_pct != null ? ` · 🔋${p.battery_pct}%` : ''}`}
                    {p.quality && p.quality !== 'ok' && <Badge tone="bad">{p.quality.replace('_', ' ')}</Badge>}</div></div>
                <Badge tone={ST[p.status][1]}>{ST[p.status][0]}</Badge></div>)}
              {!people.length && <div className="empty">Nobody in your team is on duty right now.</div>}
              <p className="small muted mt">“Stale” = no update for more than {data?.staleAfterMin ?? 15} minutes (phone off, no network, battery saver or app closed). The last known position is shown faded – it is not where the person is now.</p>
            </Card></div></>}
        {tab === 'route' && <Route circles={circles} />}
        {tab === 'report' && <Report />}
        {tab === 'settings' && <Settings />}
      </Page>
    </Shell>
  );
}

function Route({ circles }: { circles: any[] }) {
  const [emps] = useLoad<any>('/employees?pageSize=200');
  const [q, setQ] = useState<any>({ employeeId: '', date: todayIST() });
  const [r, setR] = useState<any>(null); const [pos, setPos] = useState(0);
  const load = () => q.employeeId && api(`/gps/route?employeeId=${q.employeeId}&date=${q.date}`).then((x) => { setR(x); setPos(x.points.length ? x.points.length - 1 : 0); }).catch((e) => toast(e.message, 'bad'));
  const ok = r?.points.filter((p: any) => p.quality === 'ok') || [];
  const cur = r?.points[pos];
  return (<>
    <div className="row mb"><select className="inp" value={q.employeeId} onChange={(e) => setQ({ ...q, employeeId: e.target.value })} aria-label="Employee"><option value="">Employee…</option>{(emps?.rows || []).map((e: any) => <option key={e.id} value={e.id}>{e.full_name} ({e.code})</option>)}</select>
      <input className="inp" type="date" value={q.date} max={todayIST()} onChange={(e) => setQ({ ...q, date: e.target.value })} aria-label="Date" /><button className="btn primary" disabled={!q.employeeId} onClick={load}>Show route</button></div>
    {r && <div className="grid g2" style={{ gridTemplateColumns: 'minmax(0,2fr) minmax(280px,1fr)' }}>
      <Card pad={false}><GeoMap circles={circles} line={ok.map((p: any) => [p.lat, p.lng])} highlight={cur ? [cur.lat, cur.lng] : null}
        markers={r.points.filter((p: any) => p.quality !== 'ok').map((p: any, i: number) => ({ id: `q${i}`, lat: p.lat, lng: p.lng, color: Q[p.quality], radius: 5, label: `${p.quality.replace('_', ' ')} · ±${p.accuracy_m} m · ${fmtDT(p.recorded_at)}` }))} />
        {r.points.length > 0 && <div className="pad"><input type="range" min={0} max={r.points.length - 1} value={pos} onChange={(e) => setPos(Number(e.target.value))} style={{ width: '100%' }} aria-label="Playback" />
          <div className="small">{fmtDT(cur.recorded_at)} · ±{cur.accuracy_m} m · {cur.quality.replace('_', ' ')}{cur.speed_mps != null ? ` · ${Math.round(cur.speed_mps * 3.6)} km/h` : ''}</div></div>}</Card>
      <Card title={`${r.employee.full_name} · ${r.date}`}>
        {!r.sessions.length && <div className="alert info">No tracking on this day (not on duty, no consent, or data older than the retention period).</div>}
        <KV cols={2} items={[['Distance (good fixes only)', `${(r.distanceM / 1000).toFixed(2)} km`], ['Points', `${r.quality.total} (${r.quality.ok} good)`], ['Low accuracy', r.quality.lowAccuracy], ['Mock location', r.quality.mocked], ['Impossible jumps', r.quality.jumps],
          ['Tracking', r.sessions.map((s: any) => `${fmtDT(s.started_at).split(', ')[1]} – ${s.ended_at ? `${fmtDT(s.ended_at).split(', ')[1]} (${s.end_reason.replace('_', ' ')})` : 'now'}`).join('; ') || '—']]} />
        {r.quality.mocked > 0 && <div className="alert bad mt"><ShieldAlert size={16} />The phone reported a mock-location app for {r.quality.mocked} point(s).</div>}
        <h3 className="mt">Site visits</h3>
        <Table search={false} rows={r.visits} empty="No geofenced site visited" cols={[{ h: 'Site', key: 'site_name' }, { h: 'In', text: (v: any) => fmtDT(v.entered_at).split(', ')[1] }, { h: 'Out', text: (v: any) => (v.left_at ? fmtDT(v.left_at).split(', ')[1] : '—') }]} />
        <h3 className="mt">Gaps (no data)</h3>
        <Table search={false} rows={r.gaps.map((g: any, i: number) => ({ ...g, id: i }))} empty="No gaps" cols={[{ h: 'From', text: (g: any) => fmtDT(g.from).split(', ')[1] }, { h: 'To', text: (g: any) => fmtDT(g.to).split(', ')[1] }, { h: 'Minutes', right: true, key: 'minutes' }]} />
        <p className="small muted mt">Viewing a route is recorded in the audit log.</p>
      </Card></div>}
  </>);
}

function Report() {
  const [date, setDate] = useState(todayIST()); const [rows] = useLoad<any[]>(`/gps/report?date=${date}`, [date]);
  return (<Card title="Daily tracking report" right={<input className="inp sm" type="date" value={date} max={todayIST()} onChange={(e) => setDate(e.target.value)} aria-label="Date" />}>
    <Table rows={(rows || []).map((r: any) => ({ ...r, id: r.employee_id }))} empty="No tracking on this day" cols={[{ h: 'Employee', text: (r: any) => `${r.full_name} (${r.code})` },
      { h: 'From', text: (r: any) => fmtDT(r.started_at).split(', ')[1] }, { h: 'Until', text: (r: any) => (r.ended_at ? `${fmtDT(r.ended_at).split(', ')[1]} · ${r.end_reason.replace('_', ' ')}` : 'on duty') },
      { h: 'Km', right: true, text: (r: any) => (Number(r.distance_m) / 1000).toFixed(2) }, { h: 'Points', right: true, key: 'points' }, { h: 'Site visits', right: true, key: 'site_visits' },
      { h: 'Checks', render: (r: any) => <>{r.mocked_points > 0 && <Badge tone="bad">{r.mocked_points} mock</Badge>}{r.low_accuracy_points > 0 && <Badge tone="warn">{r.low_accuracy_points} low acc.</Badge>}{(r.in_inside_geofence === false || r.out_inside_geofence === false) && <Badge tone="warn">punch outside site</Badge>}</> }]} />
    <p className="small muted mt">Export this report as Excel / PDF from Reports & Exports → “GPS daily tracking”.</p></Card>);
}

function Settings() {
  const [s, reload] = useLoad<any>('/gps/settings'); const [f, setF] = useState<any>(null);
  useEffect(() => { if (s) setF({ pingIntervalSec: s.ping_interval_sec, staleAfterMin: s.stale_after_min, minAccuracyM: s.min_accuracy_m, retentionDays: s.retention_days, maxSessionHours: s.max_session_hours }); }, [s]);
  if (!f) return null;
  return (<Card title="Tracking settings" right={<button className="btn primary" onClick={() => act(() => api('/gps/settings', { method: 'PUT', body: Object.fromEntries(Object.entries(f).map(([k, v]) => [k, Number(v)])) }), 'Saved – phones use the new interval from their next update', toast, reload)}>Save</button>}>
    <Form value={f} onChange={setF} cols={3} fields={[{ k: 'pingIntervalSec', label: 'Send location every (seconds, 30–3600)', type: 'number' }, { k: 'staleAfterMin', label: 'Mark “stale” after (minutes)', type: 'number' },
      { k: 'minAccuracyM', label: 'Ignore fixes worse than (metres) for distance', type: 'number' }, { k: 'retentionDays', label: 'Delete location history after (days, 7–730)', type: 'number' }, { k: 'maxSessionHours', label: 'Stop tracking after (hours) if no punch-out', type: 'number' }]} />
    <p className="small muted">Shorter intervals use more battery and mobile data. Keep the retention period as short as your HR policy allows; deleted history cannot be recovered. Changes are recorded in the audit log.</p></Card>);
}
