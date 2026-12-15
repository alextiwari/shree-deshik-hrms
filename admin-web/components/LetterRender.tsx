'use client';
// Renders a company letter format: {placeholders} filled from the booking, **bold**, blank line = new paragraph, {due_table} = table of dues.
import { Fragment, ReactNode } from 'react';
import { fmtDate, inr } from '@/lib/api';

export const words = (n: number): string => { // Indian numbering in words (rupees)
  const a = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
  const t = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];
  const two = (x: number) => x < 20 ? a[x] : `${t[Math.floor(x / 10)]}${x % 10 ? ' ' + a[x % 10] : ''}`;
  const three = (x: number) => `${x >= 100 ? a[Math.floor(x / 100)] + ' Hundred' + (x % 100 ? ' ' : '') : ''}${x % 100 ? two(x % 100) : ''}`;
  n = Math.round(Math.abs(n)); if (!n) return 'Zero'; const parts: string[] = [];
  const cr = Math.floor(n / 1e7), l = Math.floor((n % 1e7) / 1e5), th = Math.floor((n % 1e5) / 1e3), rest = n % 1e3;
  if (cr) parts.push(`${words(cr)} Crore`); if (l) parts.push(`${two(l)} Lakh`); if (th) parts.push(`${two(th)} Thousand`); if (rest) parts.push(three(rest)); return parts.join(' ');
};

/** Values for every placeholder from a booking (+ post-sales schedule, chosen receipt). */
export function letterValues(b: any, ps: any, rc: any, company: string, extra: Record<string, string> = {}) {
  const due = (ps?.schedule ?? []).filter((s: any) => ['due', 'overdue', 'part'].includes(s.state)); const dueTotal = due.reduce((a: number, s: any) => a + Number(s.balance || 0), 0);
  const v: Record<string, string> = {
    buyer_name: b.buyer_name ?? '', co_buyer: b.co_applicant ?? '', phone: b.phone ?? '', email: b.buyer_email ?? b.email ?? '', address: b.buyer_address ?? '', unit: b.unit ?? '', config: b.config ?? '', area: b.area_sqft ? String(b.area_sqft) : '',
    project: b.project ?? '', project_location: b.location ?? '', rera: b.rera ?? '', booked_on: b.booked_on ? fmtDate(b.booked_on) : '', agreement_value: inr(b.net ?? 0), agreement_value_words: words(b.net ?? 0),
    received: inr(b.received ?? 0), balance: inr((b.net ?? 0) - (b.received ?? 0)), plan: b.plan ?? '', due_total: inr(dueTotal), due_total_words: words(dueTotal),
    receipt_no: rc ? String(rc.receipt_no ?? rc.id) : '', receipt_amount: rc ? inr(rc.amount) : '', receipt_amount_words: rc ? words(Number(rc.amount)) : '', receipt_mode: rc?.mode ?? '', receipt_date: rc ? fmtDate(rc.paid_on) : '', receipt_ref: rc?.reference ?? '—',
    loan_bank: b.loan_bank ?? 'the bank', possession_date: fmtDate(new Date().toISOString()), today: fmtDate(new Date().toISOString()), company, sales_person: b.owner_name ?? '',
    ref_no: `SDI/${(b.project ?? '').split(' ').map((w: string) => w[0]).join('')}/${b.id ?? ''}${rc ? `/${rc.receipt_no ?? rc.id}` : ''}`, ...extra,
  };
  return { v, due, dueTotal };
}

function inline(s: string, key: string): ReactNode[] { return s.split(/(\*\*[^*]+\*\*)/g).map((x, i) => x.startsWith('**') && x.endsWith('**') ? <b key={`${key}-${i}`}>{x.slice(2, -2)}</b> : <Fragment key={`${key}-${i}`}>{x}</Fragment>); }
export function LetterBody({ body, v, due }: { body: string; v: Record<string, string>; due: any[] }) {
  const fill = (s: string) => s.replace(/\{([a-z_]+)\}/g, (m, k) => k === 'due_table' ? m : (v[k] ?? m));
  return <>{body.replace(/\r/g, '').split(/\n\s*\n/).map((para, i) => {
    if (para.trim() === '{due_table}') return <table key={i} className="cs-tbl"><thead><tr><th>Stage</th><th>Due date</th><th style={{ textAlign: 'right' }}>Amount</th><th style={{ textAlign: 'right' }}>Balance</th></tr></thead><tbody>
      {due.map((s: any, j: number) => <tr key={j}><td>{s.stage}</td><td>{fmtDate(s.due_date)}</td><td style={{ textAlign: 'right' }}>{inr(s.amount)}</td><td style={{ textAlign: 'right' }}><b>{inr(s.balance)}</b></td></tr>)}
      {!due.length && <tr><td colSpan={4}>Nothing is due right now.</td></tr>}
      <tr className="cs-total"><td colSpan={3}>TOTAL DUE</td><td style={{ textAlign: 'right' }}>{v.due_total}</td></tr></tbody></table>;
    const lines = fill(para).split('\n'); return <p key={i}>{lines.map((l, j) => <Fragment key={j}>{j > 0 && <br />}{inline(l, `${i}-${j}`)}</Fragment>)}</p>;
  })}</>;
}
