'use client';
/** Small Leaflet wrapper (OpenStreetMap tiles). For production traffic use a tile provider with an agreement or your own tile server. */
import React, { useEffect, useRef } from 'react';
import 'leaflet/dist/leaflet.css';

export type MapMarker = { id: string | number; lat: number; lng: number; label: string; color: string; faded?: boolean; radius?: number };
export type MapCircle = { lat: number; lng: number; radiusM: number; label: string };
export default function GeoMap({ markers = [], line = [], circles = [], highlight, height = 460, fit = true }: { markers?: MapMarker[]; line?: [number, number][]; circles?: MapCircle[]; highlight?: [number, number] | null; height?: number; fit?: boolean }) {
  const box = useRef<HTMLDivElement>(null); const map = useRef<any>(null); const layer = useRef<any>(null); const L = useRef<any>(null); const fitted = useRef(false);
  useEffect(() => {
    let dead = false;
    import('leaflet').then((mod) => {
      if (dead || !box.current || map.current) return;
      L.current = mod.default || mod;
      map.current = L.current.map(box.current, { zoomControl: true, attributionControl: true }).setView([21.17, 72.83], 11);
      L.current.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© OpenStreetMap contributors' }).addTo(map.current);
      layer.current = L.current.layerGroup().addTo(map.current); draw();
    });
    return () => { dead = true; map.current?.remove(); map.current = null; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  function draw() {
    const l = L.current; if (!l || !layer.current) return;
    layer.current.clearLayers(); const pts: [number, number][] = [];
    for (const c of circles) l.circle([c.lat, c.lng], { radius: c.radiusM, color: '#2563EB', weight: 1, fillOpacity: 0.06 }).bindTooltip(c.label).addTo(layer.current);
    if (line.length > 1) { l.polyline(line, { color: getComputedStyle(document.documentElement).getPropertyValue('--brand') || '#E06C37', weight: 4, opacity: 0.85 }).addTo(layer.current); pts.push(...line); }
    for (const m of markers) {
      l.circleMarker([m.lat, m.lng], { radius: m.radius ?? 9, color: '#fff', weight: 2, fillColor: m.color, fillOpacity: m.faded ? 0.35 : 0.95 }).bindTooltip(m.label, { direction: 'top' }).addTo(layer.current);
      pts.push([m.lat, m.lng]);
    }
    if (highlight) l.circleMarker(highlight, { radius: 11, color: '#111827', weight: 3, fillColor: '#FACC15', fillOpacity: 1 }).addTo(layer.current);
    if (fit && pts.length && !fitted.current) { map.current.fitBounds(l.latLngBounds(pts).pad(0.2), { maxZoom: 16 }); fitted.current = true; }
  }
  useEffect(() => { fitted.current = false; }, [line.length, markers.length]);
  useEffect(draw); // redraw on every prop change
  return <div ref={box} style={{ height, borderRadius: 12, overflow: 'hidden', border: '1px solid var(--line)' }} role="img" aria-label="Map" />;
}
