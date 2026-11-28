import { test } from 'node:test';
import assert from 'node:assert/strict';
import { haversineMeters, geofenceCheck, routeDistance, freshness, detectSiteVisits, validCoordinate } from '../src';
const site = { id: 1, lat: 26.7922, lng: 82.1998, radius_m: 200 };
test('haversine ~111km per degree latitude', () => { assert.ok(Math.abs(haversineMeters({ lat: 0, lng: 0 }, { lat: 1, lng: 0 }) - 111195) < 5); });
test('geofence inside/outside', () => {
  assert.equal(geofenceCheck({ lat: 26.7925, lng: 82.2000, accuracy_m: 12 }, site).within, true);
  assert.equal(geofenceCheck({ lat: 26.8000, lng: 82.2100, accuracy_m: 12 }, site).within, false);
});
test('route distance ignores inaccurate and jitter points', () => {
  const t = (s: number) => new Date(Date.UTC(2026, 10, 2, 5, 0, s));
  const r = routeDistance([{ lat: 26.79, lng: 82.19, at: t(0) }, { lat: 26.79001, lng: 82.19, at: t(10) }, { lat: 26.80, lng: 82.19, at: t(400), accuracy_m: 500 }, { lat: 26.80, lng: 82.19, at: t(600) }]);
  assert.ok(r.distance_m > 1100 && r.distance_m < 1120);
});
test('freshness is honest', () => {
  const now = new Date('2026-11-02T10:00:00Z');
  assert.equal(freshness(null, now), 'unavailable');
  assert.equal(freshness(new Date('2026-11-02T09:59:00Z'), now), 'live');
  assert.equal(freshness(new Date('2026-11-02T09:00:00Z'), now), 'stale');
});
test('site visit detection', () => {
  const t = (m: number) => new Date(Date.UTC(2026, 10, 2, 5, m));
  const v = detectSiteVisits([{ lat: 26.70, lng: 82.1, at: t(0) }, { lat: 26.7922, lng: 82.1998, at: t(10) }, { lat: 26.7923, lng: 82.1998, at: t(30) }, { lat: 26.70, lng: 82.1, at: t(40) }], [site]);
  assert.equal(v.length, 1); assert.equal(v[0].site_id, 1);
});
test('coordinate validation rejects null island', () => { assert.equal(validCoordinate(0, 0), false); assert.equal(validCoordinate(26.7, 82.2), true); });
