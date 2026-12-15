/**
 * Charge engine – works out a unit's charges from the project's list.
 * A charge can be: % of agreement / Jantri / price, fixed ₹, ₹ per sq ft, % of other charges, area slabs, or a formula.
 * Charges may depend on each other (e.g. GST on maintenance, stamp duty on max(agreement, Jantri)); the order is worked out
 * here and loops are refused. Formulas are parsed by a tiny safe parser – no eval.
 */
export const CALC_TYPES = ['pct', 'fixed', 'per_sqft', 'pct_of', 'slab', 'formula'] as const;
export const VARS: Record<string, string> = {
  agreement: 'Agreement value (price − discount)', jantri: 'Jantri value (area × Jantri rate)', price: 'Unit price before discount', area: 'Main area (sq ft)',
  carpet: 'Carpet area', saleable: 'Saleable area', construction: 'Construction area', plot: 'Plot area', floor: 'Floor number',
};
export type Ctx = { agreement: number; jantri?: number | null; price?: number | null; area?: number | null; carpet?: number | null; saleable?: number | null; construction?: number | null; plot?: number | null; floor?: number | null };
export type ChargeDef = { id?: number; name: string; calc: string; value: any; base?: string | null; of_charges?: string[] | null; slabs?: any[] | null; formula?: string | null; gst_pct?: any; min_amt?: any; max_amt?: any; round_to?: any; paid_to?: string; [k: string]: any };
export type ChargeOut = ChargeDef & { amount: number; base_amount: number; gst_amount: number; explain: string };

const r2 = (n: number) => Math.round(n * 100) / 100;
const num = (v: any) => (v === null || v === undefined || v === '' ? null : Number(v));

/* ---------------- formula parser: numbers, + - * / ( ), min max round ceil floor abs, variables, [Charge name] ---------------- */
type Tok = { t: 'n' | 'id' | 'ref' | 'op'; v: string };
function lex(s: string): Tok[] {
  const out: Tok[] = []; let i = 0;
  while (i < s.length) {
    const c = s[i];
    if (/\s/.test(c)) { i++; continue; }
    if (/[0-9.]/.test(c)) { let j = i; while (j < s.length && /[0-9.]/.test(s[j])) j++; out.push({ t: 'n', v: s.slice(i, j) }); i = j; continue; }
    if (/[a-zA-Z_]/.test(c)) { let j = i; while (j < s.length && /[a-zA-Z_0-9]/.test(s[j])) j++; out.push({ t: 'id', v: s.slice(i, j).toLowerCase() }); i = j; continue; }
    if (c === '[') { const j = s.indexOf(']', i); if (j < 0) throw new Error('A [charge name] is not closed'); out.push({ t: 'ref', v: s.slice(i + 1, j).trim().toLowerCase() }); i = j + 1; continue; }
    if ('+-*/(),%'.includes(c)) { out.push({ t: 'op', v: c }); i++; continue; }
    throw new Error(`“${c}” is not allowed in a formula`);
  }
  return out;
}
const FN: Record<string, (a: number[]) => number> = { min: a => Math.min(...a), max: a => Math.max(...a), round: a => a.length > 1 ? Math.round(a[0] / a[1]) * a[1] : Math.round(a[0]), ceil: a => a.length > 1 ? Math.ceil(a[0] / a[1]) * a[1] : Math.ceil(a[0]), floor: a => a.length > 1 ? Math.floor(a[0] / a[1]) * a[1] : Math.floor(a[0]), abs: a => Math.abs(a[0]) };
/** Parses and evaluates; `look(name, isRef)` gives a variable or a charge's amount. Returns the value and the names it used. */
export function evalFormula(src: string, look: (name: string, ref: boolean) => number): number {
  if (src.length > 300) throw new Error('Formula is too long');
  const tk = lex(src); let p = 0;
  const peek = () => tk[p]; const eat = (v?: string) => { const x = tk[p]; if (!x || (v && x.v !== v)) throw new Error(`Formula: expected “${v ?? 'value'}”`); p++; return x; };
  const expr = (): number => { let a = term(); while (peek()?.t === 'op' && (peek().v === '+' || peek().v === '-')) { const o = eat().v; const b = term(); a = o === '+' ? a + b : a - b; } return a; };
  const term = (): number => { let a = unary(); while (peek()?.t === 'op' && (peek().v === '*' || peek().v === '/')) { const o = eat().v; const b = unary(); a = o === '*' ? a * b : (b === 0 ? 0 : a / b); } return a; };
  const unary = (): number => { if (peek()?.t === 'op' && peek().v === '-') { eat(); return -unary(); } let a = atom(); if (peek()?.t === 'op' && peek().v === '%') { eat(); a = a / 100; } return a; };
  const atom = (): number => {
    const x = peek(); if (!x) throw new Error('Formula ends too early');
    if (x.t === 'n') { eat(); const n = Number(x.v); if (!Number.isFinite(n)) throw new Error(`Bad number ${x.v}`); return n; }
    if (x.t === 'ref') { eat(); return look(x.v, true); }
    if (x.t === 'op' && x.v === '(') { eat('('); const v = expr(); eat(')'); return v; }
    if (x.t === 'id') {
      eat();
      if (FN[x.v] && peek()?.v === '(') { eat('('); const args = [expr()]; while (peek()?.v === ',') { eat(','); args.push(expr()); } eat(')'); return FN[x.v](args); }
      return look(x.v, false);
    }
    throw new Error(`Formula: “${x.v}” is in the wrong place`);
  };
  const v = expr(); if (p < tk.length) throw new Error(`Formula: “${tk[p].v}” is extra`);
  return Number.isFinite(v) ? v : 0;
}

/** Checks one charge's settings (used when saving). Returns a cleaned copy. */
export function cleanCharge(x: any, i: number) {
  const name = String(x?.name ?? '').trim().slice(0, 80); if (!name) throw new Error(`Row ${i + 1}: name is required`);
  if (/[\[\]]/.test(name)) throw new Error(`${name}: [ ] are not allowed in a charge name`);
  if (!CALC_TYPES.includes(x?.calc)) throw new Error(`${name}: choose how it is worked out`);
  const value = Number(x?.value ?? 0); if (!(value >= 0) || ((x.calc === 'pct' || x.calc === 'pct_of') && value > 100) || value > 1e9) throw new Error(`${name}: wrong value`);
  const base = ['agreement', 'jantri', 'price', 'max_agreement_jantri'].includes(x?.base) ? x.base : 'agreement';
  const of_charges = x.calc === 'pct_of' ? (Array.isArray(x?.of_charges) ? x.of_charges.map((s: any) => String(s).trim()).filter(Boolean).slice(0, 20) : []) : null;
  if (x.calc === 'pct_of' && !of_charges!.length) throw new Error(`${name}: choose which charges it is a % of`);
  let slabs: any[] | null = null;
  if (x.calc === 'slab') {
    const sl = (Array.isArray(x?.slabs) ? x.slabs : []).slice(0, 20).map((s: any) => ({ upto: num(s?.upto), amount: Number(s?.amount ?? 0), per: ['fixed', 'per_sqft', 'pct'].includes(s?.per) ? s.per : 'fixed' }));
    if (!sl.length) throw new Error(`${name}: add at least one slab`);
    if (sl.some((s: any) => !(s.amount >= 0))) throw new Error(`${name}: slab amount is wrong`);
    sl.sort((a: any, b: any) => (a.upto ?? Infinity) - (b.upto ?? Infinity)); slabs = sl;
  }
  const formula = x.calc === 'formula' ? String(x?.formula ?? '').trim().slice(0, 300) : null;
  if (x.calc === 'formula') { if (!formula) throw new Error(`${name}: write the formula`); try { evalFormula(formula, () => 1); } catch (e: any) { throw new Error(`${name}: ${e.message}`); } }
  const gst = num(x?.gst_pct); if (gst !== null && !(gst >= 0 && gst <= 50)) throw new Error(`${name}: GST % is wrong`);
  const mn = num(x?.min_amt), mx = num(x?.max_amt); if ((mn !== null && mn < 0) || (mx !== null && mx < 0) || (mn !== null && mx !== null && mn > mx)) throw new Error(`${name}: minimum / maximum is wrong`);
  const rt = num(x?.round_to); if (rt !== null && ![1, 10, 100, 1000].includes(rt)) throw new Error(`${name}: round to 1, 10, 100 or 1000`);
  return { name, calc: x.calc, value, base, of_charges, slabs, formula, gst_pct: gst || null, min_amt: mn, max_amt: mx, round_to: rt };
}

/** Works out every charge. Charges not in `list` (inactive / not for this unit / optional not chosen) count as 0 when referred to. */
export function computeCharges(list: ChargeDef[], ctx: Ctx): ChargeOut[] {
  const byName = new Map(list.map(c => [c.name.trim().toLowerCase(), c]));
  const done = new Map<string, ChargeOut>(); const busy = new Set<string>();
  const jantri = ctx.jantri && ctx.jantri > 0 ? ctx.jantri : ctx.agreement;
  const vars: Record<string, number> = { agreement: ctx.agreement, jantri, price: ctx.price ?? ctx.agreement, area: ctx.area ?? 0, carpet: ctx.carpet ?? 0, saleable: ctx.saleable ?? ctx.area ?? 0, construction: ctx.construction ?? 0, plot: ctx.plot ?? ctx.area ?? 0, floor: ctx.floor ?? 0 };
  const baseOf = (b?: string | null) => b === 'jantri' ? jantri : b === 'price' ? vars.price : b === 'max_agreement_jantri' ? Math.max(ctx.agreement, jantri) : ctx.agreement;
  const BASE_NAME: Record<string, string> = { agreement: 'agreement value', jantri: 'Jantri value', price: 'price', max_agreement_jantri: 'higher of agreement / Jantri' };
  const solve = (key: string): number => {
    const c = byName.get(key); if (!c) return 0;
    if (done.has(key)) return done.get(key)!.amount;
    if (busy.has(key)) throw new Error(`Charges refer to each other in a loop (${c.name})`);
    busy.add(key);
    const v = Number(c.value) || 0; let amt = 0; let ex = '';
    if (c.calc === 'pct') { const b = baseOf(c.base); amt = b * v / 100; ex = `${v}% of ${BASE_NAME[c.base ?? 'agreement']}`; }
    else if (c.calc === 'fixed') { amt = v; ex = 'fixed'; }
    else if (c.calc === 'per_sqft') { amt = v * vars.area; ex = `₹${v} × ${vars.area} sq ft`; }
    else if (c.calc === 'pct_of') { const names = c.of_charges ?? []; const b = names.reduce((a, n) => a + (n.toLowerCase() === 'agreement value' ? ctx.agreement : solve(n.trim().toLowerCase())), 0); amt = b * v / 100; ex = `${v}% of ${names.join(' + ')}`; }
    else if (c.calc === 'slab') { const s = (c.slabs ?? []).find((s: any) => s.upto === null || s.upto === undefined || vars.area <= Number(s.upto)) ?? (c.slabs ?? []).slice(-1)[0];
      if (s) { amt = s.per === 'per_sqft' ? s.amount * vars.area : s.per === 'pct' ? ctx.agreement * s.amount / 100 : s.amount; ex = `slab ${s.upto ? `up to ${s.upto} sq ft` : 'above'}`; } }
    else if (c.calc === 'formula') { amt = evalFormula(c.formula ?? '0', (n, ref) => { if (ref) return solve(n); if (n in vars) return vars[n]; throw new Error(`${c.name}: “${n}” is not known`); }); ex = c.formula ?? ''; }
    if (c.min_amt !== null && c.min_amt !== undefined && c.min_amt !== '' && amt < Number(c.min_amt)) amt = Number(c.min_amt);
    if (c.max_amt !== null && c.max_amt !== undefined && c.max_amt !== '' && amt > Number(c.max_amt)) amt = Number(c.max_amt);
    const rt = Number(c.round_to) || 0; amt = rt > 1 ? Math.round(amt / rt) * rt : r2(amt);
    const gst = Number(c.gst_pct) || 0; const g = gst ? r2(amt * gst / 100) : 0;
    const out: ChargeOut = { ...c, base_amount: amt, gst_amount: g, amount: r2(amt + g), explain: ex + (gst ? ` + ${gst}% GST` : '') };
    busy.delete(key); done.set(key, out); return out.amount;
  };
  for (const c of list) solve(c.name.trim().toLowerCase());
  return list.map(c => done.get(c.name.trim().toLowerCase())!).filter(Boolean);
}
