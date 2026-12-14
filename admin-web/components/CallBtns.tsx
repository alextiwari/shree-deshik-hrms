'use client';
// Small shared pieces for sales lists: one-tap Call / WhatsApp buttons and the payment progress bar.
import * as I from 'lucide-react';
import { inr } from '@/lib/api';
const cr = (n: any) => { const x = Number(n || 0); return x >= 1e7 ? `₹${(x / 1e7).toFixed(2)} Cr` : x >= 1e5 ? `₹${(x / 1e5).toFixed(2)} L` : inr(x); };
const p10 = (p: any) => String(p ?? '').replace(/\D/g, '').slice(-10);
/** Call and WhatsApp buttons for a phone number (opens the dialer / WhatsApp chat). */
export function CallBtns({ phone, text }: { phone: string; text?: string }) {
  const p = p10(phone); if (p.length !== 10) return null;
  return <span className="callbtns" onClick={e => e.stopPropagation()}>
    <a className="call" href={`tel:+91${p}`} title="Call" aria-label="Call"><I.Phone size={14} /></a>
    <a className="wa" href={`https://wa.me/91${p}${text ? '?text=' + encodeURIComponent(text) : ''}`} target="_blank" rel="noreferrer" title="WhatsApp" aria-label="WhatsApp"><I.MessageCircle size={14} /></a>
  </span>;
}
/** Payment progress: green = received, red = late, amber = due in the next 30 days, grey = later. */
export function Pbar({ r }: { r: { net: number; received: number; overdue?: number; due_now?: number; due_30?: number } }) {
  const t = Math.max(Number(r.net) || 0, Number(r.received) || 0, 1); const w = (v: any) => `${Math.max(0, Math.min(100, (Number(v) || 0) / t * 100))}%`;
  return <div className="pbar" title={`Received ${cr(r.received)} of ${cr(r.net)}`}><i className="g" style={{ width: w(r.received) }} /><i className="r" style={{ width: w(r.overdue ?? r.due_now) }} /><i className="a" style={{ width: w(r.due_30) }} /></div>;
}

