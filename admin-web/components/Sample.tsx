'use client';
import * as I from 'lucide-react';
import { download } from '@/lib/api';
/** "Download sample" – a ready Excel with the right columns, one example row and a "How to fill" sheet. */
export function SampleBtn({ kind, label = 'Sample Excel' }: { kind: 'employees' | 'leads' | 'bookings' | 'partners' | 'units' | 'loans'; label?: string }) {
  return <button type="button" className="btn" onClick={() => download(`/samples/${kind}`, `SDIHRMS-sample-${kind}.xlsx`)}><I.FileDown size={15} />{label}</button>;
}
