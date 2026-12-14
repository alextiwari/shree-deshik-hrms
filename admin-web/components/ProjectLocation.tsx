'use client';
// Project location: a map pin button that opens Google Maps, and (for inventory managers) "Set location" –
// tap the map to drop the pin, drag it, or press "Use my current location" while standing at the site (live GPS).
import { useEffect, useRef, useState } from 'react';
import * as I from 'lucide-react';
import { ErrorBox, Modal, useToast } from './ui';
import { patch } from '@/lib/api';

export type ProjLoc = { id: number; name: string; location?: string | null; latitude?: number | null; longitude?: number | null };
export const mapsUrl = (p: ProjLoc) => p.latitude != null && p.longitude != null ? `https://www.google.com/maps?q=${p.latitude},${p.longitude}` : p.location ? (/^https?:\/\//.test(p.location) ? p.location : `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(p.location)}`) : null;

/** Map pin (opens Google Maps) + Set location. */
export function ProjectLocation({ p, canEdit, onSaved, compact }: { p: ProjLoc; canEdit?: boolean; onSaved?: () => void; compact?: boolean }) {
  const [open, setOpen] = useState(false); const url = mapsUrl(p);
  return <span className="ploc">
    {url ? <a className={`ploc-pin${p.latitude != null ? ' exact' : ''}`} href={url} target="_blank" rel="noreferrer" title={p.latitude != null ? `Open in Google Maps (${Number(p.latitude).toFixed(5)}, ${Number(p.longitude).toFixed(5)})` : 'Open in Google Maps'}><I.MapPin size={16} />{!compact && <span>Map</span>}</a>
      : !canEdit ? null : <span className="small muted">No location</span>}
    {canEdit && <button type="button" className="btn sm" onClick={() => setOpen(true)}><I.LocateFixed size={14} />{p.latitude != null ? 'Change location' : 'Set location'}</button>}
    {open && <LocationPicker p={p} onClose={() => setOpen(false)} onSaved={() => { setOpen(false); onSaved?.(); }} />}
  </span>;
}

function LocationPicker({ p, onClose, onSaved }: { p: ProjLoc; onClose: () => void; onSaved: () => void }) {
  const toast = useToast(); const el = useRef<HTMLDivElement>(null); const map = useRef<any>(null); const mk = useRef<any>(null); const Lr = useRef<any>(null);
  const [pt, setPt] = useState<{ lat: number; lng: number } | null>(p.latitude != null && p.longitude != null ? { lat: Number(p.latitude), lng: Number(p.longitude) } : null);
  const [addr, setAddr] = useState(p.location ?? ''); const [err, setErr] = useState<any>(null); const [gps, setGps] = useState(''); const [busy, setBusy] = useState(false);
  const place = (lat: number, lng: number, zoom?: number) => {
    setPt({ lat, lng }); const L = Lr.current; if (!L || !map.current) return;
    if (!mk.current) { mk.current = L.marker([lat, lng], { draggable: true, icon: L.divIcon({ className: '', html: '<div class="ploc-marker"></div>', iconSize: [30, 40], iconAnchor: [15, 38] }) }).addTo(map.current);
      mk.current.on('dragend', () => { const q = mk.current.getLatLng(); setPt({ lat: q.lat, lng: q.lng }); }); } else mk.current.setLatLng([lat, lng]);
    if (zoom) map.current.setView([lat, lng], zoom);
  };
  useEffect(() => { let off = false; (async () => {
    const L = (await import('leaflet')).default; if (off || !el.current || map.current) return; Lr.current = L;
    map.current = L.map(el.current, { zoomControl: true }).setView(pt ? [pt.lat, pt.lng] : [20.3893, 72.9106], pt ? 17 : 11); // default: Vapi
    L.tileLayer('https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png', { maxZoom: 20, subdomains: 'abcd', attribution: '© OpenStreetMap contributors © CARTO' }).addTo(map.current);
    if (pt) place(pt.lat, pt.lng); map.current.on('click', (e: any) => place(e.latlng.lat, e.latlng.lng));
    setTimeout(() => map.current?.invalidateSize(), 200);
  })(); return () => { off = true; map.current?.remove(); map.current = null; mk.current = null; }; /* eslint-disable-next-line */ }, []);
  const live = () => {
    if (!navigator.geolocation) { setGps('This browser cannot read the location'); return; } setGps('Finding your location…');
    navigator.geolocation.getCurrentPosition(r => { place(r.coords.latitude, r.coords.longitude, 18); setGps(`Got it – accuracy ±${Math.round(r.coords.accuracy)} m${r.coords.accuracy > 50 ? ' (go outside for a better fix)' : ''}`); },
      e => setGps(e.code === 1 ? 'Location permission was refused – allow it in the browser and try again' : 'Could not get the location – try again'), { enableHighAccuracy: true, timeout: 20000, maximumAge: 0 });
  };
  return <Modal size="lg" title={`Location · ${p.name}`} onClose={onClose} footer={<>
      {pt && <a className="btn" href={`https://www.google.com/maps?q=${pt.lat},${pt.lng}`} target="_blank" rel="noreferrer" style={{ marginRight: 'auto' }}><I.ExternalLink size={14} />Check in Google Maps</a>}
      <button className="btn" onClick={onClose}>Cancel</button>
      <button className="btn primary" disabled={busy || (!pt && !addr.trim())} onClick={async () => { setBusy(true); try { await patch(`/crm/projects/${p.id}`, { location: addr.trim() || undefined, ...(pt ? { latitude: Math.round(pt.lat * 1e6) / 1e6, longitude: Math.round(pt.lng * 1e6) / 1e6 } : {}) }); toast('Location saved'); onSaved(); } catch (e) { setErr(e); } finally { setBusy(false); } }}><I.Check size={15} />Save location</button></>}>
    <ErrorBox e={err} />
    <div className="row mb" style={{ gap: 8, flexWrap: 'wrap' }}>
      <button className="btn primary" onClick={live}><I.Crosshair size={15} />Use my current location</button>
      <span className="small muted">{gps || 'Stand at the site and press this, or tap the map to drop the pin. Drag the pin to adjust.'}</span></div>
    <div ref={el} className="ploc-map" />
    <div className="form mt"><div className="fld full"><label>Address (shown to customers)</label><input value={addr} onChange={e => setAddr(e.target.value)} placeholder="Namdha, Vapi, Gujarat" /></div></div>
    {pt && <div className="small muted mt">Pin: {pt.lat.toFixed(6)}, {pt.lng.toFixed(6)}</div>}
  </Modal>;
}
