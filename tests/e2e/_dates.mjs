// Date helpers for the e2e tests: pick dates relative to "today" (India time) so the suite does not break on a
// particular calendar day. Not a test file itself (node --test only runs *.test.mjs).
export const istToday = () => new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);
export const addDays = (d, n) => { const x = new Date(d + 'T00:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
export const weekday = d => new Date(d + 'T00:00:00Z').getUTCDay();
export const yearOf = d => Number(d.slice(0, 4));
// first date on/after `from` that is not a weekly off (`offs`, 0 = Sunday) and not in the holiday set
export function workDayFrom(from, offs = [0], hol = new Set()) { let d = from; for (let i = 0; i < 60 && (offs.includes(weekday(d)) || hol.has(d)); i++) d = addDays(d, 1); return d; }
// first date on/after `from` whose next `len` days (inclusive) are all working days
export function workRunFrom(from, len, offs = [0], hol = new Set()) {
  let d = workDayFrom(from, offs, hol);
  for (let i = 0; i < 60; i++) { let okRun = true; for (let k = 0; k < len; k++) { const x = addDays(d, k); if (offs.includes(weekday(x)) || hol.has(x)) { okRun = false; break; } } if (okRun) return d; d = workDayFrom(addDays(d, 1), offs, hol); }
  return d;
}
