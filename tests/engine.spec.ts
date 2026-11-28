import { classifyDay, computePayroll, daysOfPeriod, haversineM, localMinutes, Rule, Shift, validateRule } from '../payroll-engine/src';

const rule = (o: Partial<Rule> = {}): Rule => ({ id: 1, name: 'Test', version: 1, dailyRequiredMin: 480, weeklyRequiredMin: 0, monthlyRequiredMin: 0, fullDayMin: 480, halfDayMin: 240,
  lateFreePerMonth: 3, latePenaltyType: 'half_day', latePenaltyAmount: 0, earlyFreePerMonth: 2, earlyPenaltyType: 'none', earlyPenaltyAmount: 0, overtimeEnabled: false,
  overtimeAfterMin: 0, overtimeRate: 1, holidayDutyRate: 1, perDayBasis: 'calendar', maxDeductionPercent: 50, ...o });
const office: Shift = { start: '10:00', end: '19:00', breakMinutes: 60, graceMinutes: 15, weeklyOffs: [0] };
const ist = (date: string, t: string) => new Date(`${date}T${t}:00+05:30`).toISOString();
const ctx = { today: '2026-12-31' };

describe('Engine – working-hour policies (no fixed 8-hour rule)', () => {
  test('8h rule: 7h30 worked is half day, 8h is full day', () => {
    expect(classifyDay({ date: '2026-11-02', punchIn: ist('2026-11-02', '10:00'), punchOut: ist('2026-11-02', '18:30') }, office, rule(), ctx).status).toBe('half_day');
    expect(classifyDay({ date: '2026-11-02', punchIn: ist('2026-11-02', '10:00'), punchOut: ist('2026-11-02', '19:00') }, office, rule(), ctx).status).toBe('present');
  });
  test('4h part-time rule: 4h worked is a full day', () => {
    const pt: Shift = { start: '09:00', end: '13:00', breakMinutes: 0, graceMinutes: 10, weeklyOffs: [0, 6] };
    const r = classifyDay({ date: '2026-11-02', punchIn: ist('2026-11-02', '09:00'), punchOut: ist('2026-11-02', '13:00') }, pt, rule({ dailyRequiredMin: 240, fullDayMin: 225, halfDayMin: 120 }), ctx);
    expect([r.status, r.pay, r.workedMin]).toEqual(['present', 1, 240]);
  });
  test('night shift crossing midnight is measured correctly', () => {
    const night: Shift = { start: '21:00', end: '07:00', breakMinutes: 30, graceMinutes: 10, weeklyOffs: [3] };
    const r = classifyDay({ date: '2026-11-02', punchIn: ist('2026-11-02', '21:05'), punchOut: ist('2026-11-03', '07:00') }, night, rule({ fullDayMin: 540 }), ctx);
    expect(r.workedMin).toBe(565); expect(r.status).toBe('present'); expect(r.lateMin).toBe(0);
  });
  test('late beyond grace is marked; within grace is not', () => {
    expect(classifyDay({ date: '2026-11-02', punchIn: ist('2026-11-02', '10:14'), punchOut: ist('2026-11-02', '19:30') }, office, rule(), ctx).lateMin).toBe(0);
    expect(classifyDay({ date: '2026-11-02', punchIn: ist('2026-11-02', '10:20'), punchOut: ist('2026-11-02', '19:30') }, office, rule(), ctx).status).toBe('late');
  });
  test('missing punch-out on a past day is flagged, never deducted', () => {
    const r = classifyDay({ date: '2026-11-02', punchIn: ist('2026-11-02', '10:00') }, office, rule(), ctx);
    expect([r.status, r.pay]).toEqual(['missed_punch', 1]); expect(r.warning).toBeTruthy();
  });
  test('absent, holiday, weekly off, pending correction', () => {
    expect(classifyDay({ date: '2026-11-03' }, office, rule(), ctx).status).toBe('absent');
    expect(classifyDay({ date: '2026-11-03', holiday: 'Diwali' }, office, rule(), ctx).status).toBe('holiday');
    expect(classifyDay({ date: '2026-11-01' }, office, rule(), ctx).status).toBe('weekly_off');
    expect(classifyDay({ date: '2026-11-03', correctionPending: true }, office, rule(), ctx).pay).toBe(1);
  });
  test('overtime after configured minutes', () => {
    const r = classifyDay({ date: '2026-11-02', punchIn: ist('2026-11-02', '08:30'), punchOut: ist('2026-11-02', '19:30') }, { ...office, start: '08:30', end: '17:30', breakMinutes: 60 }, rule({ overtimeEnabled: true, overtimeAfterMin: 540, overtimeRate: 1.5 }), ctx);
    expect(r.overtimeMin).toBe(60);
  });
});

describe('Engine – payroll', () => {
  const period = '2026-11';
  const mk = (fn: (d: string) => any) => daysOfPeriod(period).map((d) => classifyDay({ date: d, ...fn(d) }, office, rule(), ctx));
  test('full attendance = full salary, every deduction itemised', () => {
    const days = mk((d) => ({ punchIn: ist(d, '10:00'), punchOut: ist(d, '19:05') }));
    const p = computePayroll({ gross: 30000, period, rule: rule(), days });
    expect(p.net).toBe(30000); expect(p.lines).toHaveLength(0);
  });
  test('absent day + half day + late rule', () => {
    const days = mk((d) => (d === '2026-11-03' ? {} : d === '2026-11-04' ? { punchIn: ist(d, '10:00'), punchOut: ist(d, '16:00') }
      : ['2026-11-05', '2026-11-06', '2026-11-07', '2026-11-09', '2026-11-10'].includes(d) ? { punchIn: ist(d, '10:30'), punchOut: ist(d, '19:30') } : { punchIn: ist(d, '10:00'), punchOut: ist(d, '19:00') }));
    const p = computePayroll({ gross: 30000, period, rule: rule(), days });
    // 1 absent (1000) + half day (500) + 5 late, 3 free → 2 × half day (1000)
    expect(p.deductions).toBe(2500); expect(p.net).toBe(27500);
    expect(p.lines.map((l) => l.code).sort()).toEqual(['absent', 'half_day', 'late_rule']);
    expect(p.lines.every((l) => l.rule && l.amount > 0)).toBe(true);
  });
  test('fixed amount late penalty and 26-day basis', () => {
    const days = mk((d) => (['2026-11-05', '2026-11-06'].includes(d) ? { punchIn: ist(d, '10:40'), punchOut: ist(d, '19:40') } : d === '2026-11-03' ? {} : { punchIn: ist(d, '10:00'), punchOut: ist(d, '19:00') }));
    const p = computePayroll({ gross: 26000, period, rule: rule({ lateFreePerMonth: 1, latePenaltyType: 'fixed_amount', latePenaltyAmount: 150, perDayBasis: 'fixed_26' }), days });
    expect(p.deductions).toBe(1150);
  });
  test('rule validation', () => {
    expect(validateRule({ fullDayMin: 240, halfDayMin: 300 })).toContain('Half-day minutes cannot exceed full-day minutes');
    expect(validateRule({ fullDayMin: 480, halfDayMin: 240, overtimeEnabled: true, overtimeRate: 1.5 })).toHaveLength(0);
  });
  test('geo helpers', () => {
    expect(haversineM({ lat: 20.3795, lng: 72.9218 }, { lat: 20.3795, lng: 72.9218 })).toBe(0);
    expect(haversineM({ lat: 20.3795, lng: 72.9218 }, { lat: 20.3805, lng: 72.9218 })).toBeGreaterThan(100);
    expect(localMinutes(ist('2026-11-02', '10:15'), '2026-11-02')).toBe(615);
  });
});

describe('Engine – Module 12 leave & permission integration', () => {
  const ctx2 = { today: '2026-12-31' };
  test('approved late permission waives the late mark; outside window does not', () => {
    const p = [{ kind: 'late_coming' as const, startMin: 600, endMin: 660 }];
    expect(classifyDay({ date: '2026-11-02', punchIn: ist('2026-11-02', '10:50'), punchOut: ist('2026-11-02', '19:30'), permissions: p }, office, rule(), ctx2).lateMin).toBe(0);
    expect(classifyDay({ date: '2026-11-02', punchIn: ist('2026-11-02', '11:20'), punchOut: ist('2026-11-02', '19:30'), permissions: p }, office, rule(), ctx2).lateMin).toBe(80);
  });
  test('permission minutes are credited and excess beyond free limit is deducted hourly', () => {
    const r = rule({ permissionFreeMinMonth: 60, permissionExcessAction: 'deduct_hourly' });
    const days = daysOfPeriod('2026-11').map((d) => classifyDay({ date: d, punchIn: ist(d, d === '2026-11-03' ? '12:00' : '10:00'), punchOut: ist(d, '19:00'),
      permissions: d === '2026-11-03' ? [{ kind: 'late_coming', startMin: 600, endMin: 720 }] : [] }, office, r, ctx2));
    expect(days.find((x) => x.date === '2026-11-03')!.status).toBe('present'); // 6h worked + 2h permission credited
    const p = computePayroll({ gross: 30000, period: '2026-11', rule: r, days });
    expect(p.lines.find((l) => l.code === 'permission_rule')!.amount).toBe(125); // 60 min × (1000/8)
  });
  test('WFH pays the day; unpaid full-day leave deducts; paid leave does not', () => {
    expect(classifyDay({ date: '2026-11-03', wfh: true }, office, rule(), ctx2)).toMatchObject({ status: 'wfh', pay: 1 });
    expect(classifyDay({ date: '2026-11-03', approvedLeave: { fraction: 1, paid: false, name: 'UL' } }, office, rule(), ctx2)).toMatchObject({ status: 'unpaid_leave', pay: 0 });
    expect(classifyDay({ date: '2026-11-03', approvedLeave: { fraction: 1, paid: true, name: 'EL' } }, office, rule(), ctx2)).toMatchObject({ status: 'leave', pay: 1 });
  });
  test('half-day paid leave + half day worked = full pay', () => {
    const r = classifyDay({ date: '2026-11-03', approvedLeave: { fraction: 0.5, paid: true, name: 'CL' }, punchIn: ist('2026-11-03', '13:30'), punchOut: ist('2026-11-03', '19:00') }, office, rule(), ctx2);
    expect(r.pay).toBe(1);
  });
});

// ---------------- Phase 3: allowances, advance recovery, reimbursements ----------------
import { allowanceAmount, applyExtras } from '../payroll-engine/src';
describe('Phase 3 engine – allowances & extras', () => {
  const mk = (statuses: string[]) => ({ days: statuses.map((s, i) => ({ date: `2026-10-${String(i + 1).padStart(2, '0')}`, status: s, pay: s === 'absent' ? 0 : s === 'half_day' ? 0.5 : 1, workedMin: 0, lateMin: 0, earlyMin: 0, overtimeMin: 0, holidayDuty: false })) as any, payableDays: 0, daysInPeriod: statuses.length });
  test('fixed monthly allowance is pro-rated by payable days and by its effective window', () => {
    const p = mk([...Array(9).fill('present'), 'absent']);
    expect(allowanceAmount({ method: 'fixed_monthly', rate: 1000, prorate: true, from: '2026-10-01' }, p).amount).toBe(900);
    expect(allowanceAmount({ method: 'fixed_monthly', rate: 1000, prorate: true, from: '2026-10-06' }, p).amount).toBe(400);
    expect(allowanceAmount({ method: 'fixed_monthly', rate: 1000, prorate: false, from: '2026-10-06' }, p).amount).toBe(1000);
    expect(allowanceAmount({ method: 'fixed_monthly', rate: 1000, prorate: true, from: '2026-11-01' }, p).amount).toBe(0);
  });
  test('per-day allowance counts worked days only (half day = 0.5, weekly off / leave = 0) and respects the cap', () => {
    const p = mk(['present', 'late', 'half_day', 'weekly_off', 'leave', 'absent', 'wfh']);
    expect(allowanceAmount({ method: 'per_present_day', rate: 100, prorate: true, from: '2026-10-01' }, p).amount).toBe(350);
    expect(allowanceAmount({ method: 'per_present_day', rate: 100, cap: 200, prorate: true, from: '2026-10-01' }, p)).toMatchObject({ amount: 200, detail: expect.stringContaining('capped') });
    expect(allowanceAmount({ method: 'per_km', rate: 4, prorate: true, from: '2026-10-01' }, p).amount).toBe(0);
  });
  test('recoveries never push net pay below zero', () => {
    const pay: any = { gross: 1000, earnings: 0, deductions: 900, net: 100, lines: [], warnings: [] };
    const r = applyExtras(pay, { earnings: [{ code: 'allowance', label: 'Allowance: Mobile', detail: '', amount: 200, rule: 'x' }], recoveries: [{ code: 'advance_recovery', label: 'Advance recovery #1', detail: '', amount: 2000, rule: 'x', refId: 1 }] });
    expect(r).toMatchObject({ earnings: 200, deductions: 1200, net: 0 });
    expect(r.lines.find((l: any) => l.code === 'advance_recovery')).toMatchObject({ amount: 300, refId: 1 });
    expect(r.warnings[0]).toMatch(/only ₹300 of ₹2000/);
  });
});
