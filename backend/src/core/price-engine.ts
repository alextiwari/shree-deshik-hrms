import { evalFormula } from './charge-engine';

/**
 * Unit price engine. Works out a unit's BASE price (before charges / taxes) from its pricing setup:
 *  - fixed   : the agreed amount. Never recalculated from any area.
 *  - rate    : area (chosen basis, in any area unit) × rate.
 *  - hybrid  : a fixed base + extra parts (fixed ₹ or ₹ per area).
 *  - formula : a safe formula over the unit's areas, floor and number fields.
 * Reverse rates (price ÷ area) are only shown for information; they never change the price.
 * Areas are stored in sq ft; `uoms` gives 1 unit = N sq ft.
 */
export const PRICE_MODES = ['fixed', 'rate', 'hybrid', 'formula'] as const;
export type PriceMode = (typeof PRICE_MODES)[number];
/** Area keys kept in the unit's own columns. Everything else lives in attrs (as sq ft). */
export const AREA_COLUMNS: Record<string, string> = { carpet: 'carpet_sqft', saleable: 'saleable_sqft', plot: 'area_sqft', construction: 'construction_sqft' };
export const AREA_LABEL: Record<string, string> = { carpet: 'Carpet area', saleable: 'Saleable / super built-up area', plot: 'Land / plot area', construction: 'Construction area' };

export type Uoms = Record<string, { name: string; to_sqft: number }>;
export type Component = { name: string; kind: 'fixed' | 'rate'; value: number; basis?: string | null; uom?: string | null };
export type PriceSetup = { mode: PriceMode; fixed_price?: number | null; rate?: number | null; basis?: string | null; uom?: string | null; components?: Component[]; formula?: string | null };
export type UnitLike = { carpet_sqft?: any; saleable_sqft?: any; area_sqft?: any; construction_sqft?: any; floor?: any; attrs?: Record<string, any> | null; label?: string };

const num = (v: any): number | null => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
export const r2 = (n: number) => Math.round(n * 100) / 100;
const inr = (n: number) => `₹${Math.round(n).toLocaleString('en-IN')}`;

/** Area in sq ft for a basis key (carpet / saleable / plot / construction / any area field key). */
export function areaOf(u: UnitLike, basis: string | null | undefined): number | null {
  if (!basis) return null;
  const col = AREA_COLUMNS[basis];
  const v = col ? num((u as any)[col]) : num(u.attrs?.[basis]);
  return v != null && v > 0 ? v : null;
}
/** All areas the unit has, as { key: sqft }. */
export function areasOf(u: UnitLike, extraKeys: string[] = []): Record<string, number> {
  const out: Record<string, number> = {};
  for (const k of [...Object.keys(AREA_COLUMNS), ...extraKeys]) { const a = areaOf(u, k); if (a != null) out[k] = a; }
  return out;
}
export function toSqft(value: number, uom: string | null | undefined, uoms: Uoms) {
  const f = uoms[uom || 'sqft']; if (!f) throw new Error(`Unknown area unit “${uom}”`); return value * f.to_sqft;
}
export function fromSqft(sqft: number, uom: string, uoms: Uoms) {
  const f = uoms[uom]; if (!f) throw new Error(`Unknown area unit “${uom}”`); return sqft / f.to_sqft;
}

/** Checks a setup (used before saving). Returns a cleaned copy or throws a readable message. */
export function cleanSetup(s: any, uoms: Uoms): PriceSetup {
  if (!s || typeof s !== 'object') throw new Error('Pricing setup is missing');
  const mode = String(s.mode ?? '') as PriceMode;
  if (!PRICE_MODES.includes(mode)) throw new Error('Choose a pricing mode: fixed, rate, hybrid or formula');
  const uom = s.uom ? String(s.uom) : 'sqft'; if (!uoms[uom]) throw new Error(`Unknown area unit “${uom}”`);
  const basis = s.basis ? String(s.basis).slice(0, 40) : null;
  if (basis && !/^[a-z][a-z0-9_]{0,39}$/.test(basis)) throw new Error('Area basis is not valid');
  const out: PriceSetup = { mode, uom, basis };
  if (mode === 'fixed') { const p = num(s.fixed_price); if (p == null || p <= 0) throw new Error('Enter the fixed price'); out.fixed_price = r2(p); }
  if (mode === 'rate') { const r = num(s.rate); if (r == null || r <= 0) throw new Error('Enter the rate'); if (!basis) throw new Error('Choose which area the rate is on'); out.rate = r; }
  if (mode === 'hybrid') {
    const p = num(s.fixed_price); if (p == null || p < 0) throw new Error('Enter the base price'); out.fixed_price = r2(p);
    const comps = Array.isArray(s.components) ? s.components.slice(0, 20) : [];
    out.components = comps.map((c: any, i: number) => {
      const name = String(c?.name ?? '').trim().slice(0, 60); if (!name) throw new Error(`Part ${i + 1}: enter a name`);
      const kind = c?.kind === 'rate' ? 'rate' : 'fixed'; const value = num(c?.value); if (value == null) throw new Error(`“${name}”: enter an amount`);
      const cb = c?.basis ? String(c.basis) : null; const cu = c?.uom ? String(c.uom) : 'sqft';
      if (kind === 'rate' && !cb) throw new Error(`“${name}”: choose which area the rate is on`); if (!uoms[cu]) throw new Error(`“${name}”: unknown area unit`);
      return { name, kind, value, basis: cb, uom: cu };
    });
  }
  if (mode === 'formula') { const f = String(s.formula ?? '').trim(); if (!f) throw new Error('Enter the formula'); out.formula = f.slice(0, 300); const r = num(s.rate); if (r != null) { if (r < 0) throw new Error('Rate cannot be negative'); out.rate = r; } }
  return out;
}

export type PriceResult = { price: number; explain: string; parts: { name: string; amount: number; how: string }[] };
/** Works out the base price. Throws a readable message if something needed is missing (e.g. the area). */
export function computePrice(s: PriceSetup, u: UnitLike, uoms: Uoms): PriceResult {
  const parts: PriceResult['parts'] = [];
  const byRate = (name: string, rate: number, basis: string, uom: string) => {
    const sq = areaOf(u, basis); if (sq == null) throw new Error(`${name}: this unit has no ${AREA_LABEL[basis] ?? basis}`);
    const q = fromSqft(sq, uom, uoms); const amt = r2(q * rate);
    parts.push({ name, amount: amt, how: `${+q.toFixed(4)} ${uoms[uom].name} (${AREA_LABEL[basis] ?? basis}) × ₹${rate.toLocaleString('en-IN')}` }); return amt;
  };
  let price = 0;
  if (s.mode === 'fixed') { price = Number(s.fixed_price); parts.push({ name: 'Fixed price', amount: price, how: 'Agreed amount – not worked out from area' }); }
  else if (s.mode === 'rate') price = byRate('Base price', Number(s.rate), s.basis!, s.uom || 'sqft');
  else if (s.mode === 'hybrid') {
    price = Number(s.fixed_price); parts.push({ name: 'Base price (fixed)', amount: price, how: 'Agreed amount' });
    for (const c of s.components ?? []) {
      if (c.kind === 'fixed') { price += c.value; parts.push({ name: c.name, amount: r2(c.value), how: 'Fixed amount' }); }
      else price += byRate(c.name, c.value, c.basis!, c.uom || 'sqft');
    }
  } else {
    const look = (name: string, ref: boolean) => {
      if (ref) throw new Error('A price formula cannot use [charge] names');
      if (name === 'floor') return num(u.floor) ?? 0;
      if (name === 'area') { const a = areaOf(u, s.basis); if (a == null) throw new Error('Formula uses “area” but the area basis is not set on this unit'); return a; }
      if (name === 'rate') { const r = num(s.rate); if (r == null) throw new Error('Formula uses “rate” – enter the rate'); return r; }
      if (AREA_COLUMNS[name]) return areaOf(u, name) ?? 0;
      const v = num(u.attrs?.[name]); if (v == null) { if (u.attrs && typeof u.attrs[name] === 'boolean') return u.attrs[name] ? 1 : 0; throw new Error(`Formula uses “${name}” but this unit has no such number`); }
      return v;
    };
    price = evalFormula(s.formula!, look); parts.push({ name: 'Formula', amount: r2(price), how: s.formula! });
  }
  price = Math.round(price);
  if (!(price > 0)) throw new Error('Price works out to zero or less – check the setup');
  return { price, parts, explain: parts.map(p => `${p.name}: ${p.how} = ${inr(p.amount)}`).join(' · ') };
}

/** Indicative rate per area unit for each area the unit has. Information only. */
export function reverseRates(price: number, u: UnitLike, uoms: Uoms, extra: Record<string, string> = {}, show = ['sqft', 'sqm', 'sqyd', 'guntha', 'acre']) {
  const areas = areasOf(u, Object.keys(extra));
  return Object.entries(areas).map(([basis, sq]) => ({
    basis, label: extra[basis] ?? AREA_LABEL[basis] ?? basis, area_sqft: sq,
    rates: show.filter(c => uoms[c]).map(c => ({ uom: c, name: uoms[c].name, area: +fromSqft(sq, c, uoms).toFixed(4), rate: r2(price / fromSqft(sq, c, uoms)) })),
  }));
}

/** Setup stored on a unit row → PriceSetup. Units saved before this engine are "fixed" at their price. */
export function setupOf(row: any): PriceSetup {
  const mode = (PRICE_MODES as readonly string[]).includes(row.price_mode) ? row.price_mode : 'fixed';
  return { mode, fixed_price: mode === 'fixed' ? (num(row.price_fixed) ?? num(row.rate)) : mode === 'hybrid' ? num(row.price_fixed) : null,
    rate: num(row.price_rate), basis: row.price_basis ?? null, uom: row.price_uom || 'sqft', components: Array.isArray(row.price_components) ? row.price_components : [], formula: row.price_formula ?? null };
}
