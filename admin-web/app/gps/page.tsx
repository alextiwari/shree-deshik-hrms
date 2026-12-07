'use client';
import { useEffect, useRef, useState } from 'react';
import * as I from 'lucide-react';
import { AdminPage } from '@/components/AdminPage';
import { Badge, PageHead, Person, useLoad } from '@/components/ui';
import { fmtDT, today } from '@/lib/api';

const COLORS: Record<string, string> = { live: '#16834A', recent: '#B26A00', stale: '#C0362C', unavailable: '#8A94A6' };
function GpsMap() {
  const live = useLoad<any[]>('/gps/live'); const sites = useLoad<any[]>('/m/sites');
  const mapEl = useRef<HTMLDivElement>(null); const map = useRef<any>(null); const L = useRef<any>(null); const layer = useRef<any>(null);
  const [sel, setSel] = useState<any>(null); const [date, setDate] = useState(today()); const [route, setRoute] = useState<any>(null);
  useEffect(() => { const t = setInterval(() => live.reload(), 30000); return () => clearInterval(t); }, []);
  useEffect(() => { (async () => {
    if (!mapEl.current || map.current) return; const Lf = (await import('leaflet')).default; L.current = Lf;
    map.current = Lf.map(mapEl.current, { zoomControl: true }).setView([26.785, 82.2], 12);
    Lf.tileLayer('https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png', { maxZoom: 20, subdomains: 'abcd', attribution: '© OpenStreetMap contributors © CARTO' }).addTo(map.current);
    layer.current = Lf.layerGroup().addTo(map.current);
  })(); }, []);
  useEffect(() => { const Lf = L.current; if (!Lf || !layer.current || !live.data || !sites.data) return; layer.current.clearLayers();
    for (const s of sites.data) if (s.latitude) { Lf.circle([s.latitude, s.longitude], { radius: s.geofence_radius_m, color: '#14264B', weight: 1.5, fillColor: '#14264B', fillOpacity: .08, dashArray: '4 4' }).addTo(layer.current).bindTooltip(`${s.name} · ${s.geofence_radius_m} m`); }
    const pts: any[] = [];
    for (const e of live.data) if (e.latitude != null && e.tracking === 'active') { pts.push([e.latitude, e.longitude]);
      const ini = e.name.split(' ').map((x: string) => x[0]).join('').slice(0, 2);
      Lf.marker([e.latitude, e.longitude], { icon: Lf.divIcon({ className: '', html: `<div class="pin" style="background:${COLORS[e.freshness]}"><span>${ini}</span></div>`, iconSize: [30, 30], iconAnchor: [15, 30] }) }).addTo(layer.current)
        .bindPopup(`<b>${e.name}</b><br/>${e.employee_code} · ${e.site ?? ''}<br/>Accuracy ±${Math.round(e.accuracy_m ?? 0)} m<br/>Updated ${new Date(e.recorded_at).toLocaleTimeString()}`);
      if (e.accuracy_m) Lf.circle([e.latitude, e.longitude], { radius: e.accuracy_m, color: COLORS[e.freshness], weight: 0, fillOpacity: .15 }).addTo(layer.current); }
    if (route?.points?.length) { const line = route.points.map((p: any) => [Number(p.latitude), Number(p.longitude)]); Lf.polyline(line, { color: '#E06A37', weight: 4 }).addTo(layer.current); Lf.circleMarker(line[0], { radius: 6, color: '#16834A', fillOpacity: 1 }).addTo(layer.current); map.current.fitBounds(line, { padding: [40, 40] }); }
    if (route?.punches?.length) { const pp: any[] = [];
      for (const x of route.punches) for (const [k, la, ln, at, acc] of [['in', x.in_lat, x.in_lng, x.in_at, x.in_accuracy_m], ['out', x.out_lat, x.out_lng, x.out_at, x.out_accuracy_m]] as any[]) if (la != null && at) { pp.push([la, ln]);
        Lf.marker([la, ln], { icon: Lf.divIcon({ className: '', html: `<div class="pin" style="background:${k === 'in' ? '#16834A' : '#C0362C'}"><span>${k === 'in' ? 'IN' : 'OUT'}</span></div>`, iconSize: [30, 30], iconAnchor: [15, 30] }) }).addTo(layer.current)
          .bindPopup(`<b>Punch ${k}</b> ${new Date(at).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}<br/>Accuracy ±${Math.round(acc ?? 0)} m<br/><a href="https://www.google.com/maps?q=${la},${ln}" target="_blank" rel="noreferrer">Open in Google Maps</a>`); }
      if (pp.length && !route.points?.length) map.current.fitBounds(pp, { padding: [60, 60], maxZoom: 16 }); }
    else if (pts.length) map.current.fitBounds(pts, { padding: [60, 60], maxZoom: 14 });
  }, [live.data, sites.data, route]);
  useEffect(() => { if (!sel) { setRoute(null); return; } import('@/lib/api').then(({ get }) => get(`/gps/route?employee_id=${sel.employee_id}&date=${date}`).then(setRoute)); }, [sel, date]);
  const rows = live.data ?? []; const active = rows.filter(r => r.tracking === 'active');
  return <>
    <PageHead title="GPS Live Map" sub="Authorized work-session tracking only (after consent, between punch-in and punch-out). Stale or missing data is shown honestly — never as live.">
      <input type="date" className="btn" value={date} onChange={e => setDate(e.target.value)} /><button className="btn" onClick={() => live.reload()}><I.RefreshCw size={15} />Refresh</button></PageHead>
    <div className="grid" style={{ gridTemplateColumns: '1fr 360px' }}>
      <div className="card"><div className="card-h"><h3>{sel ? `Route – ${sel.name}` : 'Live positions'}</h3><div className="row right small">{Object.entries(COLORS).map(([k, c]) => <span key={k} className="row" style={{ gap: 4 }}><span style={{ width: 9, height: 9, borderRadius: 5, background: c }} />{k}</span>)}</div></div>
        <div ref={mapEl} className="map" />
        {route && <div className="card-b row wrap">{(route.punches ?? []).map((x: any) => <span key={x.seq} className="row" style={{ gap: 4 }}>{x.in_lat != null && <a className="btn sm" href={`https://www.google.com/maps?q=${x.in_lat},${x.in_lng}`} target="_blank" rel="noreferrer">📍 In {fmtDT(x.in_at)}</a>}{x.out_lat != null && <a className="btn sm" href={`https://www.google.com/maps?q=${x.out_lat},${x.out_lng}`} target="_blank" rel="noreferrer">🏁 Out {fmtDT(x.out_at)}</a>}{!x.out_at && <Badge c="b-green">working – live</Badge>}</span>)}<Badge c="b-navy">{(route.distance_m / 1000).toFixed(2)} km travelled</Badge><Badge c="plain">{route.points.length} GPS points</Badge>{route.site_visits.map((v: any, i: number) => <Badge key={i} c="b-orange">Visited {v.site_name} {new Date(v.arrived_at).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}</Badge>)}<button className="btn sm right" onClick={() => setSel(null)}>Clear route</button></div>}</div>
      <div className="card" style={{ maxHeight: 650, overflowY: 'auto' }}><div className="card-h"><h3>Field team</h3><span className="muted small">{active.length} tracking now</span></div>
        {rows.map(r => <div key={r.employee_id} onClick={() => setSel(r)} style={{ padding: '11px 16px', borderBottom: '1px solid var(--c-border)', cursor: 'pointer', background: sel?.employee_id === r.employee_id ? 'var(--tint)' : undefined }}>
          <div className="row"><Person name={r.name} sub={r.site ?? r.employee_code} /><span className="right"><Badge s={r.tracking === 'active' ? r.freshness : r.consent ? 'off' : 'unavailable'}>{r.tracking === 'active' ? r.freshness : r.consent ? 'not on duty' : 'no consent'}</Badge></span></div>
          {r.recorded_at && <div className="small muted" style={{ marginTop: 6, marginLeft: 38 }}>Last update {fmtDT(r.recorded_at)}{r.accuracy_m != null && ` · ±${Math.round(r.accuracy_m)} m`}{r.battery_pct != null && ` · 🔋${r.battery_pct}%`}{r.tracking === 'active' && ` · ${(r.distance_m / 1000).toFixed(1)} km`}</div>}
        </div>)}</div>
    </div>
  </>;
}
export default function Page() { return <AdminPage><GpsMap /></AdminPage>; }
