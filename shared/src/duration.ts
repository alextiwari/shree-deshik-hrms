/** Flexible duration (Module 11): multiple days, one day, half day, 1/2/3/custom hours, custom start–end time. Holidays & weekly offs never count. */
export interface DurationIn {
  durationType: 'multi_day' | 'full_day' | 'half_day' | 'hourly' | 'custom_time';
  startDate: string; endDate?: string; halfDaySession?: 'first_half' | 'second_half'; startTime?: string; endTime?: string; hours?: number;
  isOff: (date: string) => boolean; fullDayMinutes: number; category: 'leave' | 'permission' | 'wfh';
}
export interface DurationOut { days: { date: string; fraction: number; minutes: number }[]; totalDays: number; totalMinutes: number; startDate: string; endDate: string; startTime?: string; endTime?: string }
const toMin = (t: string) => { const [h, m] = t.split(':').map(Number); return h * 60 + (m || 0); };
const fmt = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
function each(a: string, b: string) { const out: string[] = []; for (let t = Date.parse(`${a}T00:00:00Z`); t <= Date.parse(`${b}T00:00:00Z`); t += 864e5) out.push(new Date(t).toISOString().slice(0, 10)); return out; }

export function computeDuration(i: DurationIn): DurationOut {
  const end = i.endDate || i.startDate;
  if (end < i.startDate) throw new Error('End date cannot be before start date');
  const days: DurationOut['days'] = [];
  if (i.durationType === 'multi_day' || i.durationType === 'full_day') {
    if (i.durationType === 'full_day' && end !== i.startDate) throw new Error('One-day leave must be a single date');
    if (each(i.startDate, end).length > 62) throw new Error('A single request can cover at most 62 days');
    for (const d of each(i.startDate, end)) if (!i.isOff(d)) days.push({ date: d, fraction: 1, minutes: i.fullDayMinutes });
    if (!days.length) throw new Error('Selected dates are holidays / weekly offs');
    return { days, totalDays: days.length, totalMinutes: days.length * i.fullDayMinutes, startDate: i.startDate, endDate: end };
  }
  if (end !== i.startDate) throw new Error('Half-day and hourly requests must be within one date');
  if (i.durationType === 'half_day') {
    if (!i.halfDaySession) throw new Error('Choose first half or second half');
    if (i.isOff(i.startDate)) throw new Error('Selected date is a holiday / weekly off');
    const m = Math.round(i.fullDayMinutes / 2);
    return { days: [{ date: i.startDate, fraction: 0.5, minutes: m }], totalDays: 0.5, totalMinutes: m, startDate: i.startDate, endDate: end };
  }
  if (!i.startTime) throw new Error('Start time is required');
  const s = toMin(i.startTime);
  let e = i.endTime ? toMin(i.endTime) : NaN;
  if (i.durationType === 'hourly') { if (!i.hours || i.hours <= 0) throw new Error('Choose hours'); e = s + Math.round(i.hours * 60); }
  if (Number.isNaN(e) || e <= s) throw new Error('End time must be after start time');
  if (e > 1440) throw new Error('Time window cannot pass midnight');
  const minutes = e - s;
  if (minutes >= i.fullDayMinutes) throw new Error('This is a full day or more – apply for a full day instead');
  if (i.category !== 'permission' && i.isOff(i.startDate)) throw new Error('Selected date is a holiday / weekly off');
  const fraction = Math.round((minutes / i.fullDayMinutes) * 1000) / 1000;
  return { days: [{ date: i.startDate, fraction, minutes }], totalDays: i.category === 'leave' ? fraction : 0, totalMinutes: minutes, startDate: i.startDate, endDate: end, startTime: fmt(s), endTime: fmt(e) };
}
