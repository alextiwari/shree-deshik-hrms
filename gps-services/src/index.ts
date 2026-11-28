/** GPS services (Module 5): geofencing, route distance, staleness, site-visit detection. No covert tracking: callers must check consent + active session. */
export interface Pt { lat: number; lng: number; accuracy_m?: number | null; at?: Date }
export interface Site { id: number; lat: number; lng: number; radius_m: number }

const R = 6371000;
export function haversineMeters(a: Pt, b: Pt): number {
  const toRad = (x: number) => x * Math.PI / 180;
  const dLat = toRad(b.lat - a.lat), dLng = toRad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Inside if distance ≤ radius. Accuracy is reported, never used to fake a pass; a configurable tolerance may be added. */
export function geofenceCheck(p: Pt, site: Site, accuracyToleranceM = 0) {
  const distance = haversineMeters(p, site);
  const tolerance = Math.min(accuracyToleranceM, p.accuracy_m ?? 0);
  return { site_id: site.id, distance_m: Math.round(distance), within: distance <= site.radius_m + tolerance, accuracy_m: p.accuracy_m ?? null };
}

export function nearestSite(p: Pt, sites: Site[]) {
  let best: { site: Site; distance_m: number } | null = null;
  for (const s of sites) { const d = haversineMeters(p, s); if (!best || d < best.distance_m) best = { site: s, distance_m: Math.round(d) }; }
  return best;
}

/** Route distance, ignoring jitter below minStepM and points with poor accuracy. */
export function routeDistance(points: Pt[], opts: { maxAccuracyM?: number; minStepM?: number; maxSpeedMps?: number } = {}) {
  const maxAcc = opts.maxAccuracyM ?? 100, minStep = opts.minStepM ?? 10, maxSpeed = opts.maxSpeedMps ?? 55;
  let total = 0, used = 0, last: Pt | null = null;
  for (const p of points) {
    if (p.accuracy_m != null && p.accuracy_m > maxAcc) continue;
    if (!last) { last = p; used++; continue; }
    const d = haversineMeters(last, p);
    if (d < minStep) continue;
    if (last.at && p.at) { const dt = (p.at.getTime() - last.at.getTime()) / 1000; if (dt > 0 && d / dt > maxSpeed) continue; }
    total += d; last = p; used++;
  }
  return { distance_m: Math.round(total), points_used: used };
}

export type Freshness = 'live' | 'recent' | 'stale' | 'unavailable';
/** Honest status for the live map — never presents stale data as live. */
export function freshness(lastAt: Date | null | undefined, now = new Date(), liveSec = 180, recentSec = 900): Freshness {
  if (!lastAt) return 'unavailable';
  const age = (now.getTime() - lastAt.getTime()) / 1000;
  return age <= liveSec ? 'live' : age <= recentSec ? 'recent' : 'stale';
}

/** Detect site visits (enter/exit) from an ordered point list. */
export function detectSiteVisits(points: Pt[], sites: Site[], minDwellSec = 120) {
  const visits: { site_id: number; arrived_at: Date; left_at: Date | null }[] = [];
  let cur: { site_id: number; arrived_at: Date; last: Date } | null = null;
  for (const p of points) {
    if (!p.at) continue;
    const inside = sites.find(s => haversineMeters(p, s) <= s.radius_m);
    if (inside && cur && cur.site_id === inside.id) { cur.last = p.at; continue; }
    if (cur && (cur.last.getTime() - cur.arrived_at.getTime()) / 1000 >= minDwellSec) visits.push({ site_id: cur.site_id, arrived_at: cur.arrived_at, left_at: cur.last });
    cur = inside ? { site_id: inside.id, arrived_at: p.at, last: p.at } : null;
  }
  if (cur && (cur.last.getTime() - cur.arrived_at.getTime()) / 1000 >= minDwellSec) visits.push({ site_id: cur.site_id, arrived_at: cur.arrived_at, left_at: null });
  return visits;
}

export function validCoordinate(lat: unknown, lng: unknown): boolean {
  return typeof lat === 'number' && typeof lng === 'number' && isFinite(lat) && isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 && !(lat === 0 && lng === 0);
}
